// Pasta vigiada: o João grava em pedaços e solta os áudios numa pasta. O AutoEdit percebe cada arquivo novo,
// espera ele parar de crescer e já transcreve em segundo plano (Whisper), guardando as palavras por arquivo em
// Documentos\AutoEdit\cache-transcricao\. Depois, no "Entender", cada clipe da sequência reaproveita a transcrição
// do seu arquivo (levando in/out para o tempo da sequência) e só transcreve o que faltar.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { EventEmitter } = require("events");
const { mapWordsToSequence } = require("./transcript.js");

const MEDIA_RE = /\.(wav|mp3|m4a|aac|flac|ogg|opus|wma|aif|aiff|mp4|mov|mkv)$/i;
const CACHE_VERSION = 1;

function cacheDirFor(documents) { return path.join(documents, "AutoEdit", "cache-transcricao"); }
const normPath = (p) => { const r = path.resolve(String(p)); return process.platform === "win32" || /^[a-z]:\\/i.test(r) ? r.toLowerCase() : r; };

// ---------------------------------------------------------------- cache por arquivo (caminho + tamanho + data)
class TranscriptCache {
  constructor(dir) { this.dir = dir; fs.mkdirSync(dir, { recursive: true }); }
  id(file) {
    let st;
    try { st = fs.statSync(file); } catch (_) { return null; }
    const key = `${normPath(file)}|${st.size}|${Math.round(st.mtimeMs)}`;
    return { key, size: st.size, mtimeMs: Math.round(st.mtimeMs), hash: crypto.createHash("sha1").update(key).digest("hex").slice(0, 20) };
  }
  fileFor(id) { return path.join(this.dir, id.hash + ".json"); }
  get(file) {
    const id = this.id(file);
    if (!id) return null;
    try {
      const j = JSON.parse(fs.readFileSync(this.fileFor(id), "utf8"));
      return j.v === CACHE_VERSION && j.key === id.key && Array.isArray(j.words) ? j : null;
    } catch (_) { return null; }
  }
  has(file) { return !!this.get(file); }
  put(file, words, meta = {}) {
    const id = this.id(file);
    if (!id) throw new Error("arquivo sumiu: " + file);
    const j = { v: CACHE_VERSION, key: id.key, path: file, size: id.size, mtimeMs: id.mtimeMs, createdAt: Date.now(), ...meta, words };
    const out = this.fileFor(id);
    fs.writeFileSync(out + ".tmp", JSON.stringify(j));
    fs.renameSync(out + ".tmp", out);
    return j;
  }
}

// ---------------------------------------------------------------- um Whisper por vez (pasta vigiada x Entender)
let chain = Promise.resolve();
function exclusive(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

// Transcritor real: converte para WAV 16 kHz mono e roda o Whisper. Nos testes, AUTOEDIT_FAKE_WHISPER aponta para
// um módulo que exporta async (arquivo) => palavras.
function makeTranscriber({ userData, log = () => {}, model = "large-v3-turbo", tmpDir, prompt = "", modo = "normal" } = {}) {
  if (process.env.AUTOEDIT_FAKE_WHISPER) {
    const fake = require(process.env.AUTOEDIT_FAKE_WHISPER);
    return (file, onProgress) => fake(file, onProgress);
  }
  const { Whisper } = require("./whisper.js");
  const media = require("./media.js");
  const w = new Whisper(path.join(userData, "whisper"), log);
  const tmp = tmpDir || path.join(userData, "whisper", "tmp");
  return async (file, onProgress = () => {}) => {
    fs.mkdirSync(tmp, { recursive: true });
    const base = path.join(tmp, crypto.createHash("sha1").update(normPath(file)).digest("hex").slice(0, 12));
    const wav = base + "_16k.wav";
    try {
      await media.runFfmpeg(["-i", file, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav]);
      return await w.transcribe(wav, base, { model, prompt, modo, onProgress: (f, what) => onProgress(f, what) });
    } finally {
      for (const f of [wav, base + ".json", base + "-frases.json"]) { try { fs.rmSync(f, { force: true }); } catch (_) {} }
    }
  };
}

// ---------------------------------------------------------------- vigia
class FolderWatcher extends EventEmitter {
  /** opts: { dir, cache, transcribe(file, onProgress), stableMs, pollMs, log } */
  constructor(opts) {
    super();
    this.dir = opts.dir;
    this.cache = opts.cache;
    this.transcribe = opts.transcribe;
    this.stableMs = opts.stableMs ?? 4000;
    this.pollMs = opts.pollMs ?? 5000;
    this.log = opts.log || (() => {});
    this.files = new Map(); // caminho -> { size, mtimeMs, since, state: esperando|na fila|transcrevendo|pronto|erro, error, progress }
    this.queue = [];
    this.working = false;
    this.timer = null;
    this.watcher = null;
    this.stopped = true;
  }

  start() {
    if (!this.dir || !fs.existsSync(this.dir)) throw new Error("a pasta vigiada não existe: " + this.dir);
    this.stopped = false;
    try {
      this.watcher = fs.watch(this.dir, { persistent: false }, () => this._soon());
      this.watcher.on("error", () => { try { this.watcher.close(); } catch (_) {} this.watcher = null; }); // fica só o polling
    } catch (_) { this.watcher = null; }
    this.timer = setInterval(() => this.scan(), this.pollMs);
    this.scan();
    return this;
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer); clearTimeout(this.soonTimer);
    try { this.watcher && this.watcher.close(); } catch (_) {}
    this.watcher = null;
    this.queue = [];
  }

  // eventos do fs.watch chegam em rajadas: junta tudo numa varredura
  _soon() { clearTimeout(this.soonTimer); this.soonTimer = setTimeout(() => this.scan(), 400); }

  scan() {
    if (this.stopped) return;
    let names = [];
    try { names = fs.readdirSync(this.dir); } catch (_) { return; }
    const now = Date.now();
    const seen = new Set();
    let changed = false;
    for (const n of names) {
      if (!MEDIA_RE.test(n) || n.startsWith(".") || n.startsWith("~")) continue;
      const file = path.join(this.dir, n);
      let st;
      try { st = fs.statSync(file); } catch (_) { continue; }
      if (!st.isFile()) continue;
      seen.add(file);
      let f = this.files.get(file);
      const mt = Math.round(st.mtimeMs);
      if (!f || f.size !== st.size || f.mtimeMs !== mt) {
        // novo ou ainda crescendo: (re)começa a contar
        const wasDone = f && f.state === "pronto";
        f = { size: st.size, mtimeMs: mt, since: now, state: "esperando" };
        this.files.set(file, f);
        if (this.cache.has(file)) f.state = "pronto";
        else this.queue = this.queue.filter((q) => q !== file);
        changed = changed || !wasDone || f.state !== "pronto";
        continue;
      }
      if (f.state === "esperando" && st.size > 0 && now - f.since >= this.stableMs && !this._locked(file)) {
        f.state = "na fila"; this.queue.push(file); changed = true;
      }
    }
    for (const file of [...this.files.keys()]) if (!seen.has(file)) { this.files.delete(file); this.queue = this.queue.filter((q) => q !== file); changed = true; }
    if (changed) this.emit("change", this.status());
    this._pump();
  }

  // No Windows, o gravador costuma segurar o arquivo aberto: se nem abrir para escrita dá, ainda está gravando.
  _locked(file) {
    if (process.platform !== "win32") return false;
    try { fs.closeSync(fs.openSync(file, "r+")); return false; } catch (e) { return e.code === "EBUSY"; }
  }

  async _pump() {
    if (this.working || this.stopped) return;
    const file = this.queue.shift();
    if (!file) return;
    const f = this.files.get(file);
    if (!f) return this._pump();
    this.working = true;
    f.state = "transcrevendo"; f.progress = 0;
    this.emit("change", this.status());
    try {
      const before = this.cache.id(file);
      const words = await exclusive(() => this.transcribe(file, (p) => { f.progress = p; this.emit("progress", { file, progress: p }); }));
      const after = this.cache.id(file);
      if (!before || !after || before.key !== after.key) { f.state = "esperando"; f.since = Date.now(); } // mudou no meio: refaz
      else { this.cache.put(file, words, { source: "pasta vigiada" }); f.state = "pronto"; this.log(`Pasta vigiada: ${path.basename(file)} transcrito (${words.length} palavras).`); }
    } catch (e) {
      f.state = "erro"; f.error = e.message;
      this.log(`Pasta vigiada: falhou em ${path.basename(file)}: ${e.message}`);
    }
    this.working = false;
    this.emit("change", this.status());
    this._pump();
  }

  status() {
    const files = [...this.files.entries()].map(([file, f]) => ({ file, name: path.basename(file), state: f.state, error: f.error, progress: f.progress, size: f.size }))
      .sort((a, b) => a.name.localeCompare(b.name, "pt", { numeric: true }));
    const count = (s) => files.filter((f) => f.state === s).length;
    return { dir: this.dir, files, ready: count("pronto"), working: count("transcrevendo"), waiting: count("esperando") + count("na fila"), errors: count("erro") };
  }
}

// ---------------------------------------------------------------- Entender reaproveitando o cache
// voice: [{ path, start, end, in }] (clipes da voz na sequência). Devolve null se não valer a pena ir por arquivo.
async function transcribeVoice(voice, { cache, transcribe, perFile = false, onProgress = () => {}, log = () => {} }) {
  const files = [...new Set(voice.map((i) => i.path))];
  const have = new Map();
  for (const f of files) { const c = cache.get(f); if (c) have.set(f, c.words); }
  if (!have.size && !perFile) return null;
  const missing = files.filter((f) => !have.has(f));
  for (let i = 0; i < missing.length; i++) {
    const f = missing[i];
    if (!fs.existsSync(f)) throw new Error("não achei o arquivo da voz: " + f);
    log(`Transcrevendo ${path.basename(f)} (${i + 1} de ${missing.length})...`);
    const words = await exclusive(() => transcribe(f, (p, what) => onProgress((i + (p || 0)) / missing.length, what)));
    cache.put(f, words, { source: "entender" });
    have.set(f, words);
  }
  const words = [];
  for (const f of files) words.push(...mapWordsToSequence(have.get(f), voice.filter((i) => i.path === f)));
  words.sort((a, b) => a.start - b.start);
  return { words, total: files.length, cached: files.length - missing.length, transcribed: missing.length };
}

// Os arquivos estão todos dentro da pasta vigiada?
function insideDir(files, dir) {
  if (!dir) return false;
  const d = normPath(dir) + path.sep;
  return files.length > 0 && files.every((f) => normPath(f).startsWith(d));
}

module.exports = { TranscriptCache, FolderWatcher, transcribeVoice, makeTranscriber, exclusive, cacheDirFor, insideDir, MEDIA_RE };
