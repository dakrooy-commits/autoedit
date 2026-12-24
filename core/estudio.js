// Ponte dakrooy: AutoEdit ↔ Estúdio do canal, por arquivos numa pasta compartilhada.
// Contrato em PONTE-DAKROOY.md. Sem Electron aqui: o main.js passa os caminhos.
const fs = require("fs");
const path = require("path");

const STEP_KEYS = ["entender", "decupar", "montagem", "blocos", "legendas", "publicacao"];
const ONLINE_MS = 15000; // heartbeat do outro programa mais velho que isso = fechado

function ponteDir(appData) {
  return process.env.DAKROOY_PONTE || path.join(appData || "", "dakrooy", "ponte");
}

// grava <arquivo>.tmp e troca: quem lê nunca vê arquivo pela metade
function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1), "utf8");
  // Windows às vezes nega o rename por um instante (antivírus, outro leitor): tenta de novo
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; }
    catch (e) {
      if (i >= 5 || !["EPERM", "EBUSY", "EACCES"].includes(e.code)) { try { fs.unlinkSync(tmp); } catch (_) {} throw e; }
      const t0 = Date.now();
      while (Date.now() - t0 < 30) { /* espera curta */ }
    }
  }
}

// Leitor que guarda a última cópia boa (arquivo corrompido ou ausente não apaga o que já se sabia).
function jsonReader(file) {
  let last = null, lastMtime = 0;
  return () => {
    try {
      const st = fs.statSync(file);
      if (last && st.mtimeMs === lastMtime) return last;
      const j = JSON.parse(fs.readFileSync(file, "utf8"));
      last = j; lastMtime = st.mtimeMs;
    } catch (_) { /* fica com a última boa */ }
    return last;
  };
}

const isOnline = (updatedAt, now = Date.now()) => !!updatedAt && now - Date.parse(updatedAt) < ONLINE_MS;

// ---------------------------------------------------------------- vídeos salvos
// estado.json do vídeo → item de autoedit.json
function videoResumo(dir, v) {
  const done = v.done || {}, err = v.stepErr || {};
  const steps = {};
  for (const k of STEP_KEYS) steps[k] = done[k] ? "feito" : err[k] ? "erro" : "pendente";
  const feitos = STEP_KEYS.filter((k) => done[k]).length;
  const pub = v.publish;
  return {
    id: path.basename(dir),
    name: v.name || path.basename(dir),
    postId: v.postId || null,
    steps,
    progress: Math.round((feitos / STEP_KEYS.length) * 100) / 100,
    durationFinal: v.montage && v.montage.total ? Math.round(v.montage.total * 10) / 10 : null,
    updatedAt: new Date(v.updatedAt || v.createdAt || Date.now()).toISOString(),
    publicacao: pub ? {
      titulos: pub.titulos || [],
      descricao: pub.descricao || "",
      capitulos: (pub.capitulos || []).map((c) => `${c.tempo} ${c.titulo}`).join("\n"),
    } : null,
  };
}

// Varre Documentos\AutoEdit\*\estado.json. Guarda por data de modificação para não reler tudo a cada 5 s.
function videoScanner(root) {
  const cache = new Map(); // dir -> { mtime, item }
  return () => {
    let dirs = [];
    try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(root, d.name)); } catch (_) { return []; }
    const out = [];
    for (const dir of dirs) {
      const f = path.join(dir, "estado.json");
      let st;
      try { st = fs.statSync(f); } catch (_) { continue; }
      const c = cache.get(dir);
      if (c && c.mtime === st.mtimeMs) { out.push(c.item); continue; }
      try {
        const v = JSON.parse(fs.readFileSync(f, "utf8"));
        const item = { ...videoResumo(dir, v), dir };
        cache.set(dir, { mtime: st.mtimeMs, item });
        out.push(item);
      } catch (_) { if (c) out.push(c.item); }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  };
}

// ---------------------------------------------------------------- pedidos
let pedidoSeq = 0;
function escreverPedido(dir, para, acao, dados) {
  const pd = path.join(dir, "pedidos");
  const name = `${Date.now()}-${process.pid}${String(pedidoSeq++ % 1000).padStart(3, "0")}-${para}.json`;
  writeJsonAtomic(path.join(pd, name), { para, acao, dados });
  return name;
}
// Lê (e apaga) os pedidos para `para`, mais antigos primeiro. Arquivo que não abre fica para a próxima.
function lerPedidos(dir, para) {
  const pd = path.join(dir, "pedidos");
  let names = [];
  try { names = fs.readdirSync(pd).filter((n) => n.endsWith(`-${para}.json`)).sort(); } catch (_) { return []; }
  const out = [];
  for (const n of names) {
    const f = path.join(pd, n);
    let j;
    try { j = JSON.parse(fs.readFileSync(f, "utf8")); } catch (_) {
      // arquivo quebrado e velho (>1 min): joga fora; novo: talvez ainda esteja sendo escrito
      try { if (Date.now() - fs.statSync(f).mtimeMs > 60000) fs.unlinkSync(f); } catch (_) {}
      continue;
    }
    try { fs.unlinkSync(f); } catch (_) { continue; } // outro leitor pegou antes
    if (j && j.para === para && typeof j.acao === "string") out.push({ ...j, arquivo: n });
  }
  return out;
}
function watchPedidos(dir, para, cb, ms = 1000) {
  const pd = path.join(dir, "pedidos");
  try { fs.mkdirSync(pd, { recursive: true }); } catch (_) {}
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    try { for (const p of lerPedidos(dir, para)) { try { cb(p); } catch (_) {} } }
    finally { busy = false; }
  };
  const timer = setInterval(tick, ms);
  let watcher = null;
  try { watcher = fs.watch(pd, () => setTimeout(tick, 60)); } catch (_) {}
  tick();
  return () => { clearInterval(timer); if (watcher) try { watcher.close(); } catch (_) {} };
}

// ---------------------------------------------------------------- a ponte do lado do AutoEdit
class PonteAutoEdit {
  constructor({ dir, videosRoot, version, exe, args } = {}) {
    this.dir = dir;
    this.version = version || "";
    this.exe = exe || null;
    this.args = args || null;
    this.scan = videoScanner(videosRoot);
    this.readEstudio = jsonReader(path.join(dir, "estudio.json"));
    this.timers = [];
  }
  estudio() {
    const j = this.readEstudio();
    if (!j || !Array.isArray(j.posts)) return { ok: false, online: false, posts: [] };
    return { ok: true, online: isOnline(j.updatedAt), version: j.version || "", updatedAt: j.updatedAt, exe: j.exe || null,
      args: Array.isArray(j.args) ? j.args.filter((a) => typeof a === "string") : null, posts: j.posts.filter((p) => p && p.id) };
  }
  post(id) { return this.estudio().posts.find((p) => p.id === id) || null; }
  videos() { return this.scan(); }
  // reescreve autoedit.json (também serve de heartbeat)
  publicar() {
    const videos = this.scan().map(({ dir, ...v }) => v);
    const j = { app: "autoedit", version: this.version, updatedAt: new Date().toISOString(), exe: this.exe, videos };
    if (this.args) j.args = this.args;
    writeJsonAtomic(path.join(this.dir, "autoedit.json"), j);
    return j;
  }
  // roteiro.txt na pasta de cada vídeo ligado, sempre igual ao roteiro do post no Estúdio
  sincronizarRoteiros() {
    const est = this.estudio();
    if (!est.ok) return 0;
    let n = 0;
    for (const v of this.scan()) {
      if (!v.postId) continue;
      const p = est.posts.find((x) => x.id === v.postId);
      if (p && salvarRoteiro(v.dir, p.roteiro)) n++;
    }
    return n;
  }
  pedir(acao, dados) { return escreverPedido(this.dir, "estudio", acao, dados); }
  start(onPedido, { heartbeatMs = 5000 } = {}) {
    fs.mkdirSync(path.join(this.dir, "pedidos"), { recursive: true });
    const beat = () => { try { this.publicar(); this.sincronizarRoteiros(); } catch (_) {} };
    beat();
    this.timers.push(setInterval(beat, heartbeatMs));
    if (onPedido) this.stopWatch = watchPedidos(this.dir, "autoedit", onPedido);
    return this;
  }
  stop() {
    this.timers.forEach(clearInterval); this.timers = [];
    if (this.stopWatch) this.stopWatch();
  }
}

// Só grava se mudou. Devolve true quando escreveu.
function salvarRoteiro(dir, texto) {
  if (typeof texto !== "string" || !texto.trim()) return false;
  const f = path.join(dir, "roteiro.txt");
  try { if (fs.readFileSync(f, "utf8") === texto) return false; } catch (_) {}
  fs.writeFileSync(f, texto, "utf8");
  return true;
}

// Posts do Estúdio para escolher: fazendo/agendado primeiro, depois o resto, mais novo antes.
function ordenarPosts(posts) {
  const peso = (p) => (p.stage === "fazendo" ? 0 : p.stage === "agendado" ? 1 : 2);
  return [...posts].sort((a, b) => peso(a) - peso(b) || String(a.date || "9").localeCompare(String(b.date || "9")));
}

module.exports = {
  STEP_KEYS, ONLINE_MS, ponteDir, writeJsonAtomic, jsonReader, isOnline, videoResumo, videoScanner,
  escreverPedido, lerPedidos, watchPedidos, PonteAutoEdit, salvarRoteiro, ordenarPosts,
};
