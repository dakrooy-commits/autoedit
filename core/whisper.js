// Transcrição local com whisper.cpp (Windows, CUDA na placa NVIDIA; cai para CPU se precisar).
// Na primeira vez baixa o motor (~420 MB com CUDA) e o modelo (~1,6 GB).
const https = require("https");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const ENGINES = {
  cuda: { url: "https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.6/whisper-cublas-12.4.0-bin-x64.zip", dir: "cuda" },
  cpu: { url: "https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.6/whisper-blas-bin-x64.zip", dir: "cpu" },
};
const MODELS = {
  "large-v3-turbo": { url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin", size: 1624555275 },
  medium: { url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.bin", size: 1533763059 },
  small: { url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin", size: 487601967 },
};

// Baixa url -> dest com progresso, cancelamento e retomada.
// onProgress(fração, baixados, total, { speed }) — speed em bytes/s.
// opts: { signal (AbortSignal), resume (padrão true: continua do .part) }.
// Se cancelar, o .part fica no disco e o próximo download continua de onde parou.
function download(url, dest, onProgress, opts = {}) {
  if (typeof opts === "number") opts = { redirects: opts }; // compatibilidade
  const redirects = opts.redirects || 0;
  const http = url.startsWith("http:") ? require("http") : https;
  return new Promise((resolve, reject) => {
    if (redirects > 8) return reject(new Error("redirecionamentos demais"));
    if (opts.signal && opts.signal.aborted) return reject(abortError());
    const tmp = dest + ".part";
    let start = 0;
    if (opts.resume !== false && redirects === 0) { try { start = fs.statSync(tmp).size; } catch (_) {} }
    if (redirects > 0 && opts._start) start = opts._start;
    const headers = { "User-Agent": "AutoEdit" };
    if (start > 0) headers.Range = `bytes=${start}-`;
    let req;
    const onAbort = () => { if (req) req.destroy(abortError()); };
    if (opts.signal) opts.signal.addEventListener("abort", onAbort, { once: true });
    const done = (fn, v) => { if (opts.signal) opts.signal.removeEventListener("abort", onAbort); fn(v); };
    req = http.get(url, { headers }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return done(resolve, download(next, dest, onProgress, { ...opts, redirects: redirects + 1, _start: start }));
      }
      if (res.statusCode === 416 && start > 0) {
        // o .part já está completo (ou é lixo): começa de novo do zero
        res.resume();
        try { fs.unlinkSync(tmp); } catch (_) {}
        return done(resolve, download(url, dest, onProgress, { ...opts, resume: false, redirects }));
      }
      if (res.statusCode !== 200 && res.statusCode !== 206) { res.resume(); return done(reject, new Error(`download falhou (${res.statusCode}): ${url}`)); }
      const partial = res.statusCode === 206;
      if (!partial) start = 0; // servidor ignorou o Range: recomeça
      const len = Number(res.headers["content-length"]) || 0;
      const total = len ? start + len : 0;
      let got = start;
      const samples = [[Date.now(), got]];
      const out = fs.createWriteStream(tmp, { flags: partial ? "a" : "w" });
      let failed = false;
      const fail = (e) => { if (failed) return; failed = true; res.unpipe(out); out.end(() => done(reject, e)); };
      res.on("data", (c) => {
        got += c.length;
        if (!onProgress) return;
        const now = Date.now();
        samples.push([now, got]);
        while (samples.length > 2 && now - samples[0][0] > 3000) samples.shift();
        const dt = (now - samples[0][0]) / 1000;
        const speed = dt >= 0.1 ? (got - samples[0][1]) / dt : 0;
        onProgress(total ? got / total : 0, got, total, { speed });
      });
      res.on("aborted", () => fail(new Error("conexão caiu no meio do download")));
      res.on("error", fail);
      req.on("error", fail);
      out.on("error", fail);
      res.pipe(out);
      out.on("finish", () => {
        if (failed) return;
        out.close(() => {
          if (total && got < total) return done(reject, new Error(`download incompleto (${got} de ${total} bytes)`));
          try { fs.renameSync(tmp, dest); } catch (e) { return done(reject, e); }
          done(resolve, dest);
        });
      });
    });
    // erro antes da resposta (depois dela, quem trata é o fail, que espera o .part ser gravado)
    req.on("error", (e) => { if (!req.res) done(reject, e); });
  });
}
function abortError() { const e = new Error("download cancelado"); e.code = "ABORT"; return e; }

// Um download por arquivo de cada vez: se o Ajustes já está baixando o modelo e o
// Entender pede o mesmo, o segundo espera o primeiro (e recebe o progresso também).
const inflight = new Map();
function shared(key, run, onProgress) {
  let job = inflight.get(key);
  if (!job) {
    job = { listeners: new Set() };
    job.promise = run((...a) => job.listeners.forEach((f) => { try { f(...a); } catch (_) {} }))
      .finally(() => inflight.delete(key));
    inflight.set(key, job);
  }
  if (onProgress) job.listeners.add(onProgress);
  return job.promise;
}
const busy = (key) => inflight.has(key);

function dirSize(p) {
  try {
    const st = fs.statSync(p);
    if (st.isFile()) return st.size;
    return fs.readdirSync(p).reduce((a, f) => a + dirSize(path.join(p, f)), 0);
  } catch (_) { return 0; }
}
const fileSize = (p) => { try { return fs.statSync(p).size; } catch (_) { return 0; } };

async function unzip(zipFile, destDir) {
  const extract = require("extract-zip");
  await extract(zipFile, { dir: path.resolve(destDir) });
}

function findFile(dir, name) {
  if (!fs.existsSync(dir)) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) return p;
    if (e.isDirectory()) { const r = findFile(p, name); if (r) return r; }
  }
  return null;
}

class Whisper {
  constructor(baseDir, log = () => {}) {
    this.base = baseDir;
    this.log = log;
    fs.mkdirSync(path.join(baseDir, "models"), { recursive: true });
  }

  exe(kind) {
    return findFile(path.join(this.base, ENGINES[kind].dir), process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli");
  }

  ensureEngine(kind, onProgress, opts = {}) {
    const exe = this.exe(kind);
    if (exe) return Promise.resolve(exe);
    return shared(path.join(this.base, "engine-" + kind), (emit) => this._getEngine(kind, emit, opts), onProgress);
  }

  async _getEngine(kind, onProgress, opts) {
    let exe;
    const zip = path.join(this.base, `engine-${kind}.zip`);
    this.log(`Baixando o motor do Whisper (${kind === "cuda" ? "placa NVIDIA" : "CPU"})...`);
    await download(ENGINES[kind].url, zip, (f, got, total, x) => onProgress && onProgress(f, "motor", { got, total, ...x }), { signal: opts.signal });
    await unzip(zip, path.join(this.base, ENGINES[kind].dir));
    fs.unlinkSync(zip);
    exe = this.exe(kind);
    if (!exe) throw new Error("whisper-cli não encontrado depois de extrair");
    return exe;
  }

  modelFile(name) { return path.join(this.base, "models", `ggml-${name}.bin`); }

  ensureModel(name, onProgress, opts = {}) {
    const m = MODELS[name] || MODELS["large-v3-turbo"];
    const file = this.modelFile(name);
    if (fs.existsSync(file) && fs.statSync(file).size > m.size * 0.95) return Promise.resolve(file);
    return shared(file, (emit) => this._getModel(name, emit, opts), onProgress);
  }

  // está baixando agora? (modelo pelo nome, motor por "engine-cuda"/"engine-cpu")
  downloading(what) { return busy(what.startsWith("engine-") ? path.join(this.base, what) : this.modelFile(what)); }

  async _getModel(name, onProgress, opts) {
    const m = MODELS[name] || MODELS["large-v3-turbo"];
    const file = this.modelFile(name);
    this.log(`Baixando o modelo ${name} (só na primeira vez)...`);
    await download(m.url, file, (f, got, total, x) => onProgress && onProgress(f, "modelo", { got, total, ...x }), { signal: opts.signal });
    if (fileSize(file) < m.size * 0.95) { try { fs.unlinkSync(file); } catch (_) {} throw new Error("o modelo baixado veio incompleto, tente de novo"); }
    return file;
  }

  // O que já está instalado (para a tela de Ajustes e o "Checar tudo").
  status() {
    const engines = {};
    for (const k of Object.keys(ENGINES)) {
      const exe = this.exe(k);
      engines[k] = { installed: !!exe, exe, bytes: exe ? dirSize(path.join(this.base, ENGINES[k].dir)) : 0, partial: fileSize(path.join(this.base, `engine-${k}.zip.part`)) };
    }
    const models = {};
    for (const [k, m] of Object.entries(MODELS)) {
      const f = this.modelFile(k), b = fileSize(f);
      models[k] = { installed: b > m.size * 0.95, bytes: b, expected: m.size, partial: fileSize(f + ".part"), file: f };
    }
    return { engines, models };
  }

  removeModel(name) {
    const f = this.modelFile(name);
    for (const x of [f, f + ".part"]) { try { fs.unlinkSync(x); } catch (_) {} }
  }

  removeEngine(kind) {
    fs.rmSync(path.join(this.base, ENGINES[kind].dir), { recursive: true, force: true });
    try { fs.unlinkSync(path.join(this.base, `engine-${kind}.zip.part`)); } catch (_) {}
  }

  run(exe, model, wav16k, outBase, onProgress, prompt, modo = "normal", dtw = null) {
    return new Promise((resolve, reject) => {
      const threads = Math.max(2, Math.min(8, require("os").cpus().length - 1));
      const args = whisperArgs({ model, wav16k, outBase, threads, prompt, modo, dtw });
      const p = spawn(exe, args, { cwd: path.dirname(exe), windowsHide: true });
      let log = "";
      const onData = (d) => {
        const s = d.toString();
        log = (log + s).slice(-30000);
        const m = /progress\s*=\s*(\d+)%/.exec(s);
        if (m && onProgress) onProgress(Number(m[1]) / 100, "transcrição");
      };
      p.stdout.on("data", onData);
      p.stderr.on("data", onData);
      p.on("error", reject);
      p.on("close", (code) => {
        const json = outBase + ".json";
        if (code === 0 && fs.existsSync(json)) resolve({ json, log, gpu: /CUDA|cuda/.test(log) });
        else reject(new Error(`whisper saiu com código ${code}: ` + log.split("\n").slice(-8).join(" ")));
      });
    });
  }

  // Transcreve e devolve palavras [{text,start,end}].
  // prompt: termos do vocabulário pessoal (opcional; ver vocab.js).
  async transcribe(wav16k, outBase, { model = "large-v3-turbo", onProgress, prompt, modo = "normal" } = {}) {
    const modelFile = await this.ensureModel(model, onProgress);
    let exe = await this.ensureEngine("cuda", onProgress);
    const base = modo === "palavra" ? outBase : outBase + "-frases";
    // tenta com DTW (tempo de palavra mais preciso); se essa versão/modelo não aceitar, roda sem
    const tentar = async (exeX) => {
      const dtw = modo === "normal" ? DTW[model] || null : null;
      try { return await this.run(exeX, modelFile, wav16k, base, onProgress, prompt, modo, dtw); }
      catch (e) { if (!dtw) throw e; this.log("Sem DTW nesta versão (" + e.message.slice(0, 100) + "). Rodando sem."); return await this.run(exeX, modelFile, wav16k, base, onProgress, prompt, modo, null); }
    };
    let res;
    try { res = await tentar(exe); }
    catch (e) {
      this.log("Não rodou na placa de vídeo (" + e.message.slice(0, 160) + "). Tentando pela CPU...");
      exe = await this.ensureEngine("cpu", onProgress);
      res = await tentar(exe);
    }
    this.log(res.gpu ? "Transcrição feita na placa de vídeo." : "Transcrição feita pela CPU.");
    if (modo === "palavra") return parseWhisperJson(JSON.parse(fs.readFileSync(res.json, "utf8")));
    return parseWhisperFull(fs.readFileSync(res.json));
  }
}

// Argumentos do whisper-cli. Sem prompt: -mc 0 (não se guia pelo texto anterior,
// o que evita laços e "limpeza" de retakes). Com prompt: o whisper.cpp 1.7.6 só
// usa o --prompt se --max-context > 0, então abre um contexto pequeno.
//
// Modo "normal" (padrão desde a 3.5): o Whisper transcreve frases inteiras, que é como ele acerta
// mais o texto, e o JSON completo (-ojf) traz o tempo de cada token; com --dtw, um tempo bem mais
// preciso. O modo "palavra" (-ml 1 -sow) é o antigo: tempo por palavra, mas pula e erra mais.
const PROMPT_CONTEXT = 48;
const DTW = { "large-v3-turbo": "large.v3.turbo", "large-v3": "large.v3", medium: "medium", small: "small", base: "base", tiny: "tiny" };
function whisperArgs({ model, wav16k, outBase, threads, prompt, modo = "normal", dtw = null }) {
  const p = String(prompt || "").replace(/\s+/g, " ").trim();
  const ctx = ["-mc", p ? String(PROMPT_CONTEXT) : "0", ...(p ? ["--prompt", p] : [])];
  if (modo === "palavra") return ["-m", model, "-f", wav16k, "-l", "pt", "-ml", "1", "-sow", ...ctx, "-oj", "-of", outBase, "-pp", "-t", String(threads)];
  return ["-m", model, "-f", wav16k, "-l", "pt", ...ctx, ...(dtw ? ["-dtw", dtw] : []), "-ojf", "-of", outBase, "-pp", "-t", String(threads)];
}

// JSON completo (-ojf): segmentos com tokens. Os tokens vêm em pedaços de bytes (um "ç" pode vir
// partido em dois tokens), então o arquivo é lido como latin1 e cada palavra é remontada byte a byte.
const isSpecial = (t) => /^\[_|^<\|/.test(t);
function parseWhisperFull(buf) {
  const j = JSON.parse(Buffer.isBuffer(buf) ? buf.toString("latin1") : buf);
  const segs = j.transcription || [];
  const words = [];
  let cur = null;
  const flush = () => {
    if (!cur) return;
    const text = Buffer.from(cur.bytes, "latin1").toString("utf8").trim();
    if (text) {
      if (/^[\p{P}]+$/u.test(text) && words.length) { words[words.length - 1].text += text; words[words.length - 1].end = Math.max(words[words.length - 1].end, cur.end); }
      else words.push({ text, start: cur.start, end: Math.max(cur.end, cur.start + 0.04) });
    }
    cur = null;
  };
  for (const s of segs) {
    const toks = s.tokens || [];
    for (const t of toks) {
      const raw = String(t.text || "");
      if (!raw || isSpecial(raw)) continue;
      const from = t.offsets ? t.offsets.from / 1000 : s.offsets.from / 1000;
      const to = t.offsets ? t.offsets.to / 1000 : s.offsets.to / 1000;
      const dtw = typeof t.t_dtw === "number" && t.t_dtw >= 0 ? t.t_dtw / 100 : null;
      const startT = dtw != null ? dtw : from;
      // espaço no começo = palavra nova; pontuação sem espaço gruda na anterior
      if (!cur || raw.startsWith(" ")) { flush(); cur = { bytes: raw, start: startT, end: to }; }
      else { cur.bytes += raw; cur.end = Math.max(cur.end, to); }
    }
    flush(); // segmento novo sempre começa palavra nova
  }
  // com DTW o tempo marca o começo de cada palavra: o fim vira o começo da próxima (no máximo +1,2 s)
  for (let i = 0; i < words.length; i++) {
    const w = words[i], nx = words[i + 1];
    if (nx && nx.start > w.start) w.end = Math.min(Math.max(w.end, w.start + 0.08), nx.start, w.start + 1.2);
    if (!(w.end > w.start)) w.end = w.start + 0.08;
  }
  return words;
}

// Saída do whisper-cli -oj com -ml 1 -sow: um segmento por palavra.
function parseWhisperJson(j) {
  const segs = j.transcription || j.segments || [];
  const words = [];
  for (const s of segs) {
    const text = String(s.text || "").trim();
    if (!text) continue;
    let start, end;
    if (s.offsets) { start = s.offsets.from / 1000; end = s.offsets.to / 1000; }
    else { start = Number(s.start); end = Number(s.end); }
    if (!(end >= start)) continue;
    // Pontuação solta gruda na palavra anterior ("..." , "," ".")
    if (/^[\p{P}\s]+$/u.test(text) && words.length) {
      words[words.length - 1].text += text;
      words[words.length - 1].end = Math.max(words[words.length - 1].end, end);
      continue;
    }
    // Pedaço de palavra sem espaço inicial no texto original = continuação
    if (words.length && s.text && !/^\s/.test(s.text) && !/^[\p{P}]/u.test(text)) {
      words[words.length - 1].text += text;
      words[words.length - 1].end = end;
      continue;
    }
    words.push({ text, start, end });
  }
  return words;
}

// Remove "palavras" que o Whisper inventa no silêncio (ex.: "Legendas pela comunidade Amara.org").
function dropHallucinations(words, env, thresholdDb, slack = 0) {
  if (!env) return words;
  return words.filter((w) => {
    const i0 = Math.max(0, Math.floor((w.start - slack) / env.hop));
    const i1 = Math.min(env.db.length, Math.ceil((w.end + slack) / env.hop) + 1);
    let max = -200;
    for (let i = i0; i < i1; i++) if (env.db[i] > max) max = env.db[i];
    return max >= thresholdDb;
  });
}

module.exports = { Whisper, whisperArgs, parseWhisperJson, parseWhisperFull, dropHallucinations, download, dirSize, MODELS, ENGINES };
