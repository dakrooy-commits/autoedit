// AutoEdit — central de etapas que aplica tudo direto no Premiere.
const { ipcRenderer } = require("electron");
const fs = require("fs");
const path = require("path");
const core = (f) => require(path.join(__dirname, "..", "core", f));
const media = core("media.js");
const pl = core("pipeline.js");
const ai = core("ai.js");
const { buildXmeml } = core("fcpxml.js");
const { Whisper } = core("whisper.js");
const { parseSubtitles, mapWordsToSequence } = core("transcript.js");
const captions = core("captions.js");
const publish = core("publish.js");
const vocab = core("vocab.js");
const aprender = core("aprender.js");
const roteiro = core("roteiro.js");
const autoDir = () => path.join(S.paths.documents, "AutoEdit"); // vocabulário, correções e ajustes
const fixWords = (ws) => { try { return vocab.applyReplacements(ws, vocab.load(autoDir())); } catch (_) { return ws; } };

const $ = (id) => document.getElementById(id);
const S = { paths: null, bridge: { connected: false }, v: null, step: 0, busy: false, onlyCut: false, env: null };
// ganchos para os módulos extras (relatorio.js, checar.js, legendas-editor.js...): hooks.log.push(fn)
const hooks = { log: [], alert: [], panel: [], stepError: [], page: [] };
const callHooks = (k, ...a) => hooks[k].forEach((f) => { try { f(...a); } catch (e) { console.error(e); } });

// ---------------------------------------------------------------- ícones
const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  cut: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.1 8.1 20 20M8.1 15.9 20 4"/>',
  gear: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="m7 4 13 8-13 8z"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  doc: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
};
function paintIcons(root = document) {
  root.querySelectorAll("i.ic").forEach((el) => {
    if (el.dataset.done) return;
    const name = [...el.classList].find((c) => ICONS[c]);
    if (name) { el.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`; el.dataset.done = "1"; }
  });
}
const ic = (name) => `<i class="ic ${name}"><svg viewBox="0 0 24 24">${ICONS[name]}</svg></i>`;

// ---------------------------------------------------------------- utilidades
const baseName = (p) => String(p).split(/[\\/]/).pop();
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function fmt(t) { t = Math.max(0, t); const m = Math.floor(t / 60); return `${m}:${String(Math.floor(t % 60)).padStart(2, "0")}`; }
function log(msg) {
  const el = $("log");
  el.textContent += `[${new Date().toLocaleTimeString()}] ${msg}\n`;
  el.scrollTop = el.scrollHeight;
  callHooks("log", msg);
}
function progress(f, label) {
  const p = $("progress");
  if (f === null) { p.classList.add("hidden"); return; }
  p.classList.remove("hidden");
  p.querySelector(".bar").style.width = `${Math.round(Math.max(0.03, Math.min(1, f)) * 100)}%`;
  if (label) p.querySelector(".label").textContent = label + (f > 0 && f < 1 ? ` · ${Math.round(f * 100)}%` : "");
}
const pref = {
  get: (k, d) => { const v = localStorage.getItem("ae." + k); return v === null ? d : v; },
  set: (k, v) => localStorage.setItem("ae." + k, v),
};
async function openFiles(filters, multi = false) {
  const r = await ipcRenderer.invoke("dialog:open", { properties: multi ? ["openFile", "multiSelections"] : ["openFile"], filters });
  return r.canceled ? [] : r.filePaths;
}
const bridge = (cmd, args, timeout) => ipcRenderer.invoke("bridge:request", cmd, args, timeout);

// ---------------------------------------------------------------- vídeo (estado salvo)
const DEFAULTS = {
  autoSrt: true, detectRetakes: true, useAI: false, refineAudio: true, dropBlips: true, capMaxWords: 3,
  breathDb: 20, minPause: 0.3, padIn: 0.10, padOut: 0.18, gapSplit: 0.55, markerWords: "corta",
  intro: true, outro: true, overlay: true, overlayAll: false, sfx: true, sfxDb: 0, contentOffset: 1.5,
  alternate: true, overlap: 0.12, bgOn: true, bgPath: null, bgDuration: 0,
  capMaxChars: 32, capUpper: false, capStripEllipsis: true,
};
const STEP_KEYS = ["entender", "decupar", "montagem", "blocos", "legendas", "publicacao"];

function newVideo(seq, source = "premiere") {
  const safe = (seq.name || "Video").replace(/[^\wÀ-ú\- ]+/g, "").trim() || "Video";
  const stamp = new Date().toISOString().slice(0, 10);
  const dir = path.join(S.paths.documents, "AutoEdit", `${safe} ${stamp}`);
  fs.mkdirSync(path.join(dir, "cache"), { recursive: true });
  return { name: seq.name, dir, source, seq, project: S.bridge.info && S.bridge.info.project, settings: { ...DEFAULTS, ...lastSettings() }, done: {}, phrases: [], createdAt: Date.now() };
}
function lastSettings() {
  // gameplay e escolhas de montagem do último vídeo viram padrão do próximo
  try { const o = JSON.parse(pref.get("lastSettings", "{}")); return o; } catch (_) { return {}; }
}
// grava sem corromper e aguenta o OneDrive segurando o arquivo por um instante
function writeSafe(file, text) {
  const tmp = file + ".tmp";
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); return; }
    catch (e) {
      if (i >= 8 || !/EBUSY|EPERM|EACCES/.test(e.code || "")) throw e;
      const t = Date.now() + 60 * (i + 1); while (Date.now() < t) {} // espera curta e tenta de novo
    }
  }
}
function saveVideo() {
  const v = S.v;
  if (!v) return;
  v.updatedAt = Date.now();
  const slim = { ...v, words: undefined };
  writeSafe(path.join(v.dir, "estado.json"), JSON.stringify(slim));
  if (v.words) writeSafe(path.join(v.dir, "cache", "palavras.json"), JSON.stringify(v.words));
  const keep = ["intro", "outro", "overlay", "overlayAll", "sfx", "sfxDb", "alternate", "overlap", "bgOn", "bgPath", "bgDuration", "contentOffset", "capMaxChars", "capUpper", "capStripEllipsis", "autoSrt", "detectRetakes", "useAI", "breathDb", "minPause"];
  pref.set("lastSettings", JSON.stringify(Object.fromEntries(keep.map((k) => [k, v.settings[k]]))));
  const rec = recentList().filter((r) => r.dir !== v.dir);
  rec.unshift({ dir: v.dir, name: v.name, seq: v.seq && v.seq.name, updatedAt: v.updatedAt, done: STEP_KEYS.filter((k) => v.done[k]).length });
  pref.set("recent", JSON.stringify(rec.slice(0, 12)));
  Ponte.salvou(); // progresso para o Estúdio (renderer/ponte.js)
}
function recentList() {
  let rec = [];
  try { rec = JSON.parse(pref.get("recent", "[]")); } catch (_) {}
  // também os projetos que estão na pasta e saíram da lista (antes só apareciam os 12 últimos)
  try {
    const base = autoDir();
    for (const d of fs.readdirSync(base)) {
      const dir = path.join(base, d), f = path.join(dir, "estado.json");
      if (rec.some((r) => r.dir === dir) || !fs.existsSync(f)) continue;
      try { const v = JSON.parse(fs.readFileSync(f, "utf8")); rec.push({ dir, name: v.name || d, seq: v.seq && v.seq.name, updatedAt: v.updatedAt || fs.statSync(f).mtimeMs, done: STEP_KEYS.filter((k) => v.done && v.done[k]).length }); } catch (_) {}
    }
  } catch (_) {}
  return rec.filter((r) => fs.existsSync(path.join(r.dir, "estado.json"))).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
function loadVideo(dir) {
  const v = JSON.parse(fs.readFileSync(path.join(dir, "estado.json"), "utf8"));
  v.settings = { ...DEFAULTS, ...v.settings };
  const wf = path.join(dir, "cache", "palavras.json");
  v.words = fs.existsSync(wf) ? JSON.parse(fs.readFileSync(wf, "utf8")) : null;
  S.v = v; S.env = null;
  return v;
}
function envelope() {
  if (S.env) return S.env;
  const v = S.v;
  if (v && v.voice && fs.existsSync(v.voice.voice16k)) S.env = pl.loadEnvelope(v.voice.voice16k);
  return S.env;
}
function assets() {
  const a = S.paths.assets, o = (k) => pref.get("asset." + k, "");
  return {
    intro: o("intro") || path.join(a, "Intro.mov"),
    sfx: o("sfx") || path.join(a, "score_tally.wav"),
    overlay: o("overlay") || path.join(a, "overlay.png"),
  };
}

// ---------------------------------------------------------------- navegação
function showPage(id) {
  document.querySelectorAll("#side nav a").forEach((a) => a.classList.toggle("active", a.dataset.page === id));
  document.querySelectorAll(".page").forEach((p) => p.classList.toggle("active", p.id === id));
  if (id === "pHome") renderHome();
  if (id === "pEdit") renderEdit();
  if (id === "pSettings") renderSettings();
  callHooks("page", id);
}
document.querySelectorAll("#side nav a").forEach((a) => (a.onclick = () => showPage(a.dataset.page)));
$("crumbBack").onclick = () => showPage("pHome");

// ---------------------------------------------------------------- Premiere
function setBridge(st) {
  S.bridge = st || { connected: false };
  const on = !!S.bridge.connected;
  $("conn").className = "conn " + (on ? "on" : "off");
  $("connText").textContent = on ? "Premiere conectado" : "Premiere desconectado";
  $("conn").title = on && S.bridge.info ? `${S.bridge.info.project || ""}${S.bridge.info.sequence ? " · " + S.bridge.info.sequence : ""}` : "Abra o painel AutoEdit Ponte no Premiere";
  if ($("pHome").classList.contains("active")) renderHome();
}
ipcRenderer.on("bridge:status", (e, st) => { const was = S.bridge.connected; setBridge(st); if (was !== st.connected) log(st.connected ? "Premiere conectado." : "Premiere desconectado."); });
ipcRenderer.on("bridge:log", (e, m) => log(m));
setInterval(async () => {
  if (!S.bridge.connected) return;
  try {
    const info = await bridge("ping", {}, 4000);
    const changed = !S.bridge.info || S.bridge.info.sequence !== info.sequence;
    S.bridge.info = info;
    if (changed) setBridge(S.bridge);
  } catch (_) {}
}, 3000);

// ---------------------------------------------------------------- INÍCIO
function renderHome() {
  const d = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  $("today").textContent = d.charAt(0).toUpperCase() + d.slice(1);
  const info = S.bridge.info;
  if (S.bridge.connected && info && info.sequence) {
    $("heroTitle").textContent = "BORA EDITAR?";
    $("heroSub").textContent = `Sequência ativa: ${info.sequence}${info.project ? " · " + info.project.replace(/\.prproj$/i, "") : ""}`;
    $("heroBtn").textContent = `Editar "${info.sequence}"`;
    $("heroBtn").onclick = () => startFromPremiere();
  } else if (S.bridge.connected) {
    $("heroTitle").textContent = "ABRE UMA SEQUÊNCIA";
    $("heroSub").textContent = "Abra a sequência com a gravação bruta no Premiere.";
    $("heroBtn").textContent = "Usar arquivos de áudio";
    $("heroBtn").onclick = () => startFromFiles();
  } else {
    $("heroTitle").textContent = "ABRE O PREMIERE";
    $("heroSub").textContent = "E carregue o AutoEdit Ponte pelo UXP Developer Tool.";
    $("heroBtn").textContent = "Como conectar";
    $("heroBtn").onclick = () => showPage("pSettings");
  }
  const box = $("recent");
  const rec = recentList();
  box.innerHTML = rec.length ? "" : `<div class="empty">Nenhum vídeo ainda. Abra a sequência no Premiere e clique em "Editar".</div>`;
  for (const r of rec) {
    const el = document.createElement("div");
    el.className = "item";
    el.innerHTML = `<div class="thumb">${ic("doc")}</div><div class="grow"><div class="t">${esc(r.name)}</div><div class="s">${r.seq ? "Sequência · " + esc(r.seq) + " · " : ""}${r.done} de ${STEPS.length} etapas · ${new Date(r.updatedAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</div></div><button class="btn sm del" title="Excluir este projeto" aria-label="Excluir ${esc(r.name)}">Excluir</button>${ic("chev")}`;
    el.onclick = () => { loadVideo(r.dir); S.step = Math.min(STEPS.length - 1, r.done); showPage("pEdit"); };
    el.querySelector(".del").onclick = (e) => { e.stopPropagation(); excluirProjeto(r); };
    box.append(el);
  }
  Ponte.renderHome(); // posts do Estúdio (renderer/ponte.js)
}

// Excluir projeto: a pasta vai pra Lixeira do Windows (dá pra recuperar) e sai da lista.
async function excluirProjeto(r) {
  if (S.busy) { alertLog("Espere a etapa que está rodando terminar."); return; }
  const sim = window.__fluxo && window.__fluxo.autoConfirm != null ? window.__fluxo.autoConfirm
    : await require("electron").ipcRenderer.invoke("dialog:confirm", `Excluir o projeto "${r.name}"?\n\nA pasta dele vai para a Lixeira. As sequências no Premiere não são mexidas.`);
  if (!sim) return;
  try { if (fs.existsSync(r.dir)) await require("electron").shell.trashItem(r.dir); }
  catch (e) { alertLog("Não consegui mandar pra Lixeira: " + e.message + ". Feche o que estiver usando a pasta e tente de novo."); return; }
  pref.set("recent", JSON.stringify(recentList().filter((x) => x.dir !== r.dir)));
  if (S.v && S.v.dir === r.dir) S.v = null;
  log(`Projeto "${r.name}" foi pra Lixeira.`);
  renderHome();
}

async function startFromPremiere() {
  if (S.busy) { alertLog("Espere a etapa que está rodando terminar."); return; }
  try {
    const seq = await bridge("getActiveSequence", {}, 30000);
    const existing = recentList().find((r) => r.seq === seq.name);
    if (existing) { loadVideo(existing.dir); S.v.seq = seq; }
    else S.v = newVideo(seq, "premiere");
    S.env = null;
    S.step = 0; saveVideo(); showPage("pEdit");
  } catch (e) { alertLog("Não consegui ler a sequência: " + e.message); }
}

async function startFromFiles() {
  if (S.busy) { alertLog("Espere a etapa que está rodando terminar."); return; }
  const files = await openFiles([{ name: "Áudio", extensions: ["wav", "mp3", "m4a", "aac", "flac", "ogg", "mp4", "mov"] }], true);
  if (!files.length) return;
  files.sort((a, b) => baseName(a).localeCompare(baseName(b), "pt", { numeric: true }));
  let t = 0;
  const voice = [], layers = [];
  for (const f of files) {
    const d = (await media.probe(f)).duration;
    voice.push({ path: f, start: t, end: t + d, in: 0 });
    layers.push({ type: "audio", track: 0, path: f, duration: d, seqStart: t, seqEnd: t + d, srcIn: 0, sourceTrack: 1 });
    t += d;
  }
  const name = baseName(files[0]).replace(/\.[^.]+$/, "");
  S.v = newVideo({ name, fps: 30, width: 1920, height: 1080, voiceTrack: 1, voice, layers, duration: t }, "arquivos");
  S.env = null; S.step = 0; saveVideo(); showPage("pEdit");
}

$("btnNewVideo").onclick = () => (S.bridge.connected && S.bridge.info && S.bridge.info.sequence ? startFromPremiere() : startFromFiles());

function alertLog(msg) { log(msg); progress(null); callHooks("alert", msg); const p = $("stepPanel"); if (p) { const d = document.createElement("div"); d.className = "result"; d.innerHTML = `⚠️ ${esc(msg)}`; p.append(d); } }

// ---------------------------------------------------------------- EDITAR
const STEPS = [
  { key: "entender", name: "Entender o vídeo", desc: "Junta a voz da sequência e transcreve cada palavra com o tempo dela.", action: "Analisar vídeo", run: runEntender, body: bodyEntender },
  { key: "decupar", name: "Decupar", desc: "Tira retakes, começos falsos, erros e comentários fora do roteiro. Você revisa frase por frase.", get action() { return window.Registro && Registro.ativo() ? "Copiar transcrição" : "Decupar"; }, run: runDecupar, body: bodyDecupar },
  { key: "montagem", name: "Montagem", desc: "Cria uma sequência nova no Premiere com os cortes, intro, final, overlay, efeito e gameplay de fundo.", action: "Montar no Premiere", run: runMontagem, body: bodyMontagem },
  { key: "blocos", name: "Blocos e inserts", desc: "Acha as trocas de bloco no vídeo montado, você revisa nome e frase, e as telas de título entram direto na timeline.", get action() { return S.v && S.v.blocos && S.v.blocos.length ? "Gerar inserts" : "Copiar roteiro"; }, run: () => window.Blocos.run(), body: (b) => window.Blocos.body(b) },
  { key: "legendas", name: "Legendas", desc: "Gera as legendas alinhadas com o vídeo cortado. Você revisa aqui e importa no Premiere.", action: "Gerar legendas", run: runLegendas, body: bodyLegendas },
  { key: "publicacao", name: "Publicação", desc: "Capítulos com os tempos reais do vídeo final, títulos e descrição.", get action() { return pubUsaApi() ? "Gerar" : "Copiar prompt"; }, run: runPublicacao, body: bodyPublicacao },
];

function renderEdit() {
  const v = S.v;
  $("vidName").textContent = v ? v.name : "Sem vídeo";
  $("crumbName").textContent = v ? v.name : "—";
  $("vidSeq").innerHTML = `${ic("film")} <span>${v ? (v.source === "premiere" ? esc(v.seq.name) : "Arquivos de áudio") : "abra uma sequência no Início"}</span>`;
  $("btnRunAll").disabled = !v || S.busy;
  const list = $("stepList");
  list.innerHTML = "";
  STEPS.forEach((st, i) => {
    const li = document.createElement("li");
    const done = v && v.done[st.key];
    li.className = (i === S.step ? "active " : "") + (done ? "done" : "");
    li.innerHTML = `<span class="n">${done ? ic("check") : i + 1}</span>${st.name}${ic("chev")}`;
    li.onclick = () => { S.step = i; renderEdit(); };
    list.append(li);
  });
  $("stepsCount").textContent = `${v ? STEP_KEYS.filter((k) => v.done[k]).length : 0} de ${STEPS.length} prontas`;
  Ponte.renderLink(); // post do Estúdio (renderer/ponte.js)
  renderPanel();
}

function renderPanel() {
  const st = STEPS[S.step], v = S.v;
  const p = $("stepPanel");
  if (!v) { p.innerHTML = `<div class="empty">Abra a sequência com a gravação bruta no Premiere e clique em <b>Editar</b> no Início (ou use arquivos de áudio).</div>`; return; }
  p.innerHTML = `<div class="panel-head"><div class="grow"><h2>${st.name}</h2><p>${st.desc}</p></div><button class="btn pink" id="stepRun" ${S.busy ? "disabled" : ""}>${ic("play")} ${st.action}</button></div><div id="stepBody"></div>`;
  $("stepRun").onclick = () => runStep(S.step);
  st.body($("stepBody"));
  callHooks("panel", st, $("stepBody"));
}

// opções (toggle / número / texto) ligadas ao S.v.settings
function opt(container, kind, key, label, sub = "", extra = {}) {
  const s = S.v.settings;
  const row = document.createElement("div");
  row.className = "opt";
  let input;
  if (kind === "toggle") input = `<input type="checkbox" class="toggle" ${s[key] ? "checked" : ""}>`;
  else if (kind === "number") input = `<input type="number" step="${extra.step || 1}" value="${s[key]}">`;
  else input = `<input type="text" value="${esc(s[key])}">`;
  row.innerHTML = `<div class="txt">${label}${sub ? `<div class="sub">${sub}</div>` : ""}</div>${input}`;
  const el = row.querySelector("input");
  el.onchange = () => {
    s[key] = kind === "toggle" ? el.checked : kind === "number" ? Number(el.value) : el.value;
    if (extra.onChange) extra.onChange();
    saveVideo();
  };
  container.append(row);
  return row;
}
function adv(container, fill) {
  const d = document.createElement("details");
  d.className = "adv";
  d.innerHTML = "<summary>Avançado</summary>";
  container.append(d);
  fill(d);
}
function result(container, html) { const d = document.createElement("div"); d.className = "result"; d.innerHTML = html; container.append(d); }

async function runStep(i) {
  if (S.busy) return;
  S.busy = true; S.lastError = null; renderEdit();
  try { const r = await STEPS[i].run(); if (r !== "pendente") { S.v.done[STEPS[i].key] = true; Ponte.etapa(STEPS[i].key, true); } saveVideo(); }
  catch (e) { S.lastError = { step: STEPS[i].key, name: STEPS[i].name, message: e.message, stack: e.stack, at: Date.now() }; Ponte.etapa(STEPS[i].key, false, e); log("✖ " + STEPS[i].name + ": " + e.message); progress(null); callHooks("stepError", S.lastError); S.busy = false; renderEdit(); return false; }
  progress(null);
  S.busy = false; renderEdit();
  return true;
}

$("btnRunAll").onclick = async () => {
  if (S.busy || !S.v) return;
  const t0 = Date.now();
  S.runAll = true;
  try {
    for (let i = 0; i < STEPS.length; i++) {
      if (STEPS[i].key === "publicacao" && pubUsaApi() && !pref.get("apiKey", "")) continue;
      if (STEPS[i].key === "entender" && S.v.done.entender && S.v.words) continue; // já transcrito
      S.step = i; renderEdit();
      if (!(await runStep(i))) return;
    }
  } finally { S.runAll = false; }
  log(`⚡ Tudo pronto em ${Math.round((Date.now() - t0) / 1000)} s.`);
  S.step = 1; renderEdit();
};

// ---------- 1. Entender
function bodyEntender(b) {
  const v = S.v;
  Transcrever.body(b); // TurboScribe (exportar voz → importar .srt) ou Whisper
  adv(b, (d) => {
    const r2 = document.createElement("div");
    r2.className = "opt";
    r2.innerHTML = `<div class="txt">Transcrever de novo<div class="sub">Descarta a transcrição atual.</div></div><button class="btn sm">Refazer</button>`;
    r2.querySelector("button").onclick = () => { v.words = null; v.done.entender = false; v.srtPath = null; v.srtVoz = null; saveVideo(); renderEdit(); };
    d.append(r2);
  });
  if (v.words) result(b, `<b>${fmt(v.voice.duration)}</b> de áudio · <b>${v.words.length}</b> palavras · fonte: <b>${esc(v.wordsSource || "—")}</b>`);
  else result(b, `Voz na trilha <b>A${v.seq.voiceTrack || 1}</b> · ${v.seq.voice.length} clipe(s) · ${fmt(v.seq.duration)}`);
}

function findSrt(v) {
  if (v.srtPath && fs.existsSync(v.srtPath)) return v.srtPath;
  if (!v.settings.autoSrt) return null;
  const files = [...new Set(v.seq.voice.map((i) => i.path))];
  const norm = (f) => path.parse(f).name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const bases = files.map(norm);
  const found = [];
  for (const d of new Set(files.map((f) => path.dirname(f)))) {
    let list = [];
    try { list = fs.readdirSync(d); } catch (_) {}
    for (const f of list) if (/\.(srt|vtt)$/i.test(f)) found.push(path.join(d, f));
  }
  const byName = found.find((f) => bases.some((b) => norm(f).includes(b) || b.includes(norm(f))));
  if (byName) return byName;
  return found.length === 1 && files.length === 1 ? found[0] : null;
}

async function runEntender() {
  const v = S.v;
  await Transcrever.garantirVoz(v); // relê a sequência e junta a voz de novo se a timeline mudou (renderer/transcrever.js)
  const r = v.voice;
  const env = envelope();
  let words = null;
  let srt = null;
  if (Transcrever.fonte() === "turboscribe") {
    const raw = Transcrever.palavrasDoSrt(v);
    if (!raw) {
      if (!v.vozExport || v.vozExport.sig !== v.voiceSig) await Transcrever.exportarVoz();
      log("Agora transcreva o mp3 da voz no TurboScribe e importe o .srt dele (passo 2).");
      return "pendente";
    }
    words = raw;
    v.wordsSource = "TurboScribe (" + baseName(v.srtVoz.path) + ")";
    log(`Legenda da voz exportada: ${baseName(v.srtVoz.path)} · ${raw.length} palavras.`);
  } else if (v.settings.fonte !== "whisper") srt = findSrt(v); // vídeos antigos (antes da 3.3)
  if (words) { /* já veio da voz exportada */ }
  else if (srt) {
    const raw = parseSubtitles(fs.readFileSync(srt, "utf8"));
    // a legenda é de UM arquivo: leva para o tempo da sequência
    const files = [...new Set(v.seq.voice.map((i) => i.path))];
    const nm = (f) => path.parse(f).name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const byName = files.find((f) => nm(f).includes(nm(srt)) || nm(srt).includes(nm(f)));
    const srtEnd = raw.length ? raw[raw.length - 1].end : 0;
    const seqEnd = Math.max(0, ...v.seq.voice.map((i) => i.end));
    // De qual áudio é a legenda? Arquivo com o mesmo nome > único arquivo > a voz da sequência inteira (SRT exportado da timeline)
    const target = byName || (files.length === 1 ? files[0] : null);
    let mapped = target ? mapWordsToSequence(raw, v.seq.voice.filter((i) => i.path === target)) : null;
    if (!mapped || (mapped.length < raw.length * 0.6 && srtEnd <= seqEnd + 10)) {
      // não encaixou num arquivo: a legenda é da voz já montada na sequência (mesmo tempo da timeline)
      mapped = raw;
      log(`A legenda cobre ${fmt(srtEnd)} e a voz na sequência ${fmt(seqEnd)}: usando os tempos da própria sequência.`);
    }
    words = mapped;
    if (words.length < raw.length * 0.9) log(`⚠ Só ${words.length} de ${raw.length} palavras da legenda caíram em cima da voz da sequência. Confira se o .srt é deste áudio.`);
    v.wordsSource = "TurboScribe (" + baseName(srt) + ")";
    log(`Legenda encontrada: ${baseName(srt)}.`);
  } else {
    // >>> premiere: reaproveita a transcrição por arquivo (pasta vigiada) e só transcreve o que faltar
    const pv = window.__premiere && window.__premiere.cachedVoice ? await window.__premiere.cachedVoice(v, (f, what) => progress(0.2 + f * 0.8, what === "transcrição" || !what ? "Transcrevendo" : `Baixando o ${what} (só na 1ª vez)`)) : null;
    if (pv) { words = pv.words; v.wordsSource = pv.source; } else {
    // <<< premiere
    const w = new Whisper(path.join(S.paths.userData, "whisper"), log);
    const voc = vocab.load(autoDir());
    words = await core("watch.js").exclusive(() => w.transcribe(r.voice16k, path.join(v.dir, "cache", "whisper"), {
      model: pref.get("whisperModel", "large-v3-turbo"), prompt: voc.dicaWhisper ? vocab.promptText(voc) : "", modo: pref.get("whisperModo", "normal"),
      onProgress: (f, what, d) => progress(0.2 + f * 0.8, what === "transcrição" ? "Transcrevendo" : `Baixando o ${what} (só na 1ª vez)${d && d.total ? ` · ${Math.round(d.got / 2 ** 20)} de ${Math.round(d.total / 2 ** 20)} MB` : ""}`),
    }));
    v.wordsSource = "Whisper";
    } // premiere
  }
  let clean = fixWords(pl.cleanWords(words, env, v.settings));
  if (v.wordsSource === "Whisper" && env && v.settings.realinhar !== false) { // palavras espremidas → em cima da fala real (core/realinhar.js)
    const r = core("realinhar.js").realinhar(clean, env);
    if (r.mexidas) log(`Tempo das palavras ajustado em ${r.mexidas} trecho(s) onde o Whisper tinha espremido a fala.`);
    clean = r.words;
  }
  if (clean.length < words.length) log(`${words.length - clean.length} palavra(s) inventada(s) no silêncio removida(s).`);
  v.words = clean;
  v.sync = Transcrever.conferir(clean, env);
  if (v.sync && v.sync.nivel === "ruim") log(`⚠ O texto não bate com o áudio: ${v.sync.noSilencio}% das palavras caem em silêncio. Confira antes de decupar.`);
  v.done.decupar = v.done.montagem = v.done.legendas = v.done.publicacao = false;
  log(`Entendido: ${clean.length} palavras (${v.wordsSource}).`);
}

// ---------- 2. Decupar
function decOpts() {
  const s = S.v.settings;
  return { ...aprender.loadAjustes(autoDir()), gapSplit: s.gapSplit, padIn: s.padIn, padOut: s.padOut, retakeMinWords: s.detectRetakes ? 3 : 999,
    markerWords: String(s.markerWords || "").split(",").map((x) => x.trim()).filter(Boolean),
    roteiro: roteiro.load(S.v.dir) };
}
function segments() {
  const v = S.v;
  // decupagem pelo registro do Claude: fica tudo menos o que o registro tirou (buraco na transcrição não vira corte)
  if (v.settings.decModo === "registro" && v.phrases.length && v.phrases[0].linha) return pl.segmentsFromCuts(v.phrases, envelope(), v.voice.duration, { ...v.settings, ...decOpts() });
  return pl.segmentsFor(v.phrases, envelope(), v.voice.duration, { ...v.settings, ...decOpts() });
}
function bodyDecupar(b) {
  const v = S.v;
  const porRegistro = window.Registro && Registro.tabs(b); // renderer/registro.js
  if (porRegistro) Registro.body(b);
  else opt(b, "toggle", "detectRetakes", "Detectar repetições e falas com erro", "Fica só a última tentativa de cada frase ou bloco.");
  opt(b, "toggle", "refineAudio", "Cortar silêncios e respirações pelo áudio");
  if (porRegistro) opt(b, "toggle", "dropBlips", "Tirar pedacinhos soltos", "Gaguejos curtos que a legenda não escreve (menos de meio segundo, com pausa dos dois lados).");
  if (!porRegistro) opt(b, "toggle", "useAI", "Refinar com IA (Claude)", pref.get("apiKey", "") ? "Entende regravações com outras palavras e comentários fora do roteiro." : "Coloque a chave da API em Ajustes.");
  adv(b, (d) => {
    opt(d, "number", "breathDb", "Respiração: dB abaixo da voz", "Menor corta mais respiração; maior protege o fim das palavras.");
    opt(d, "number", "minPause", "Pausa máxima dentro da frase (s)", "", { step: 0.05 });
    opt(d, "number", "padIn", "Respiro antes da fala (s)", "", { step: 0.01 });
    opt(d, "number", "padOut", "Respiro depois da fala (s)", "", { step: 0.01 });
    opt(d, "text", "markerWords", "Palavra-marcador de erro", "Fala na gravação para marcar o erro (ex.: corta).");
  });
  if (!v.phrases.length) return;
  const segs = segments();
  const final = segs.reduce((a, s) => a + s.end - s.start, 0);
  const cut = v.phrases.filter((p) => !p.keep && !p.isMarker).length;
  const stats = document.createElement("div");
  stats.className = "stats";
  stats.innerHTML = `<div class="stat"><div class="v">${fmt(v.voice.duration)}</div><div class="l">gravação bruta</div></div><div class="stat"><div class="v">${fmt(final)}</div><div class="l">vídeo final</div></div><div class="stat"><div class="v">${cut}</div><div class="l">frases cortadas</div></div><div class="stat"><div class="v">${segs.length}</div><div class="l">cortes</div></div>`;
  b.append(stats);
  const f = document.createElement("div");
  f.className = "filters";
  f.innerHTML = `<button class="btn sm ${S.onlyCut ? "" : "on"}" data-f="0">Todas</button><button class="btn sm ${S.onlyCut ? "on" : ""}" data-f="1">Só o que sai</button><span class="grow"></span><span class="muted" style="font-size:12px">Clique no horário para ouvir no Premiere</span>`;
  f.querySelectorAll("button").forEach((x) => (x.onclick = () => { S.onlyCut = x.dataset.f === "1"; renderPanel(); }));
  b.append(f);
  const box = document.createElement("div");
  box.className = "phrases";
  for (const p of v.phrases) {
    if (S.onlyCut && p.keep) continue;
    const row = document.createElement("div");
    row.className = "ph" + (p.keep ? "" : " cut");
    row.innerHTML = `<input type="checkbox" ${p.keep ? "checked" : ""}><span class="tm">${fmt(p.start)}</span><span class="tx">${phraseHtml(p)}</span>${p.offScript ? `<span class="tag fora" title="Não bate com o roteiro.txt. Não foi cortada: você decide.">fora do roteiro</span>` : ""}${p.reason ? `<span class="tag" title="${esc(p.reason)}">${esc(p.reason)}</span>` : ""}`;
    row.querySelector("input").onchange = (e) => {
      logCorrection(p, e.target.checked);
      p.keep = e.target.checked; p.reason = p.keep ? null : p.reason || "manual";
      v.done.montagem = v.done.legendas = v.done.publicacao = false;
      saveVideo(); renderEdit();
    };
    const go = () => seekPremiere(p.start);
    row.querySelector(".tm").onclick = go;
    row.querySelector(".tx").onclick = (e) => {
      // clicar num gaguejo riscado devolve a frase inteira (sem corte palavra a palavra)
      if (e.target.tagName === "S" && p.cutSpans) { restoreStutters(p); return; }
      go();
    };
    box.append(row);
  }
  b.append(box);
}
// texto com os gaguejos cortados riscados
function phraseHtml(p) {
  if (!p.wordCuts || !p.wordCuts.length) return esc(p.text);
  const toks = p.text.split(" ");
  const out = new Set();
  for (const [a, b] of p.wordCuts) for (let i = a; i <= b; i++) out.add(i);
  return toks.map((t, i) => (out.has(i) ? `<s title="Gaguejo/repetição: sai. Clique para manter.">${esc(t)}</s>` : esc(t))).join(" ");
}
function logCorrection(p, userKeep, part = "frase") {
  try {
    const v = S.v, i = v.phrases.indexOf(p);
    const autoKeep = part === "frase" ? (p.autoKeep ?? p.keep) : false;
    const rule = part === "frase" ? (autoKeep ? "mantida" : p.autoReason || p.reason) : (p.wordCutKinds || ["repetição"])[0];
    aprender.record(autoDir(), aprender.makeRecord(v.phrases, i, { video: path.basename(v.dir), userKeep, rule, autoKeep, part }));
  } catch (e) { log("Não consegui registrar a correção: " + e.message); }
}
function restoreStutters(p) {
  logCorrection(p, true, "gaguejo");
  delete p.wordCuts; delete p.cutSpans; delete p.wordCutKinds;
  S.v.done.montagem = S.v.done.legendas = S.v.done.publicacao = false;
  saveVideo(); renderEdit();
}
async function seekPremiere(t) {
  if (!S.bridge.connected || S.v.source !== "premiere") { log("Para ouvir, abra a sequência original no Premiere."); return; }
  try { await bridge("seek", { seconds: Math.max(0, t - 0.2), sequenceName: S.v.seq.name }, 8000); }
  catch (e) { log("Não consegui mover o playhead: " + e.message); }
}
async function runDecupar() {
  if (window.Registro && Registro.ativo()) return Registro.run(); // decupagem pelo registro do Claude
  const v = S.v;
  if (!v.words) throw new Error("Faça a etapa 1 (Entender o vídeo) primeiro.");
  progress(0.3, "Decupando");
  const aj = aprender.relearn(autoDir());
  if (aj.motivos.length) log("Aprendido com suas correções: " + aj.motivos.join("; "));
  const opts = decOpts();
  if (opts.roteiro) log(`Roteiro encontrado (${opts.roteiro.lines.length} linhas): frases fora dele ganham uma etiqueta.`);
  const phrases = pl.analyzePhrases(v.words, opts);
  log(`Regras: ${phrases.filter((p) => !p.keep).length} de ${phrases.length} frases saem.`);
  const key = pref.get("apiKey", "");
  if (v.settings.useAI && key) {
    progress(0.6, "IA analisando o roteiro");
    try {
      const d = await ai.decideWithClaude(phrases, key, { model: pref.get("aiModel", "claude-sonnet-5-5") });
      const ch = ai.applyDecision(phrases, d);
      log(`IA: ${phrases.filter((p) => !p.keep).length} frases saem (${ch} decisões mudaram).`);
    } catch (e) { log("IA falhou, ficando com as regras: " + e.message); }
  }
  v.phrases = phrases.map((p) => ({ id: p.id, start: p.start, end: p.end, text: p.text, keep: p.keep, reason: p.reason, isMarker: p.isMarker,
    autoKeep: p.keep, autoReason: p.reason, ...(p.keep && p.cutSpans ? { wordCuts: p.wordCuts, cutSpans: p.cutSpans, wordCutKinds: p.wordCutKinds } : {}),
    ...(p.offScript ? { offScript: true } : {}), ...(p.script ? { script: p.script } : {}) }));
  try { aprender.record(autoDir(), aprender.summaryRecord(v.phrases, path.basename(v.dir))); } catch (_) {}
  const nStut = v.phrases.filter((p) => p.keep && p.wordCuts).length;
  if (nStut) log(`Gaguejos/repetições cortados dentro de ${nStut} frase(s).`);
  v.done.montagem = v.done.legendas = v.done.publicacao = false;
}

// ---------- 3. Montagem
function bodyMontagem(b) {
  const v = S.v, s = v.settings;
  opt(b, "toggle", "intro", "Intro no começo", `${baseName(assets().intro)} por cima do início, com o efeito sonoro`);
  opt(b, "toggle", "outro", "A mesma intro no final");
  opt(b, "toggle", "overlay", "Overlay durante o vídeo", baseName(assets().overlay));
  opt(b, "toggle", "sfx", "Efeito sonoro na intro e no final", baseName(assets().sfx));
  opt(b, "toggle", "alternate", "Cortes alternados em 2 trilhas, sobrepondo", "Deixa o ritmo mais dinâmico.");
  const bgRow = opt(b, "toggle", "bgOn", "Gameplay de fundo", s.bgPath ? `${baseName(s.bgPath)} · em loop, sem som, sem cortes` : "Nenhum vídeo escolhido");
  const pick = document.createElement("button");
  pick.className = "btn sm"; pick.textContent = s.bgPath ? "Trocar" : "Escolher";
  pick.onclick = async () => {
    const [f] = await openFiles([{ name: "Vídeo", extensions: ["mp4", "mov", "mkv", "webm"] }]);
    if (!f) return;
    s.bgPath = f; s.bgDuration = (await media.probe(f)).duration; s.bgOn = true; saveVideo(); renderPanel();
  };
  bgRow.insertBefore(pick, bgRow.lastChild);
  adv(b, (d) => {
    opt(d, "number", "overlap", "Sobreposição entre cortes (s)", "", { step: 0.01 });
    opt(d, "number", "contentOffset", "Vídeo começa em (s)", "Quando a intro termina de revelar.", { step: 0.05 });
    opt(d, "number", "sfxDb", "Volume do efeito (dB)");
    opt(d, "toggle", "overlayAll", "Overlay também em cima da intro e do final");
  });
  if (v.montage) result(b, `Última montagem: sequência <b>${esc(v.montage.seqName)}</b> · ${fmt(v.montage.total)} · ${v.montage.cuts} cortes`);
  if (window.__premiere && window.__premiere.versionsCard) window.__premiere.versionsCard(b, v); // >>> premiere
  if (window.Licoes) Licoes.card(b, v); // aprender com a edição à mão (renderer/licoes-ui.js)
}
async function runMontagem() {
  const v = S.v, s = v.settings;
  if (!v.phrases.length) throw new Error("Faça a etapa 2 (Decupar) primeiro.");
  progress(0.2, "Montando a sequência");
  const keep = segments();
  const a = assets();
  const probeOr = async (f, d) => { try { const p = await media.probe(f); return p; } catch (_) { return { duration: d, hasAudio: true }; } };
  const intro = s.intro ? await probeOr(a.intro, 3) : null;
  const sfx = s.sfx ? await probeOr(a.sfx, 0.51) : null;
  // >>> premiere: versões (v2, v3...) em vez de sempre "<nome> - AutoEdit"
  const versoes = core("versoes.js");
  const plan = await versoes.planName(v, { bridge, bridgeState: S.bridge });
  const seqName = plan.seqName;
  // <<< premiere
  const introObj = intro ? { path: a.intro, duration: intro.duration, hasAudio: intro.hasAudio } : null;
  const { xml, frames, fps, ranges } = buildXmeml({
    name: seqName, fps: v.seq.fps, width: v.seq.width, height: v.seq.height,
    layers: v.seq.layers, keep,
    contentOffset: intro ? s.contentOffset : 0,
    intro: introObj, outro: s.outro ? introObj : null,
    sfx: sfx ? { path: a.sfx, duration: sfx.duration } : null, sfxDb: s.sfxDb,
    overlay: s.overlay ? { path: a.overlay, scope: s.overlayAll ? "tudo" : "conteudo" } : null,
    alternate: s.alternate, overlap: s.overlap,
    background: s.bgOn && s.bgPath ? { path: s.bgPath, duration: s.bgDuration } : null,
  });
  const file = path.join(v.dir, `${seqName.replace(/[^\wÀ-ú\- ]+/g, "")}.xml`);
  fs.writeFileSync(file, xml);
  const prevMontage = v.montage;
  v.montage = { seqName, total: frames.total / fps, cuts: ranges.length, ranges, xml: file, createdAt: Date.now(), keep: keep.map((k) => [k.start, k.end]) };
  const vctx = { bridge, bridgeState: S.bridge, deleteOld: pref.get("deleteOldVersions", "0") === "1" };
  if (!S.bridge.connected) {
    log("Premiere desconectado: importe à mão (Arquivo > Importar) " + file);
    const tmp0 = { ...v, montage: prevMontage };
    await versoes.afterImport(tmp0, { n: plan.n, seqName, xml: file }, { ...vctx, connected: false });
    v.versions = tmp0.versions;
    ipcRenderer.invoke("shell:show", file);
    return;
  }
  progress(0.7, "Criando a sequência no Premiere");
  const r = await bridge("importXml", { path: file, sequenceName: seqName }, 120000);
  log(`Sequência "${seqName}" criada no Premiere${r.opened ? " e aberta" : ""} (pasta AutoEdit).`);
  // >>> premiere: guarda (ou apaga) as versões antigas
  const tmp = { ...v, montage: prevMontage };
  for (const m of await versoes.afterImport(tmp, { n: plan.n, seqName, xml: file }, vctx)) log(m);
  v.versions = tmp.versions;
  // <<< premiere
}

// ---------- 4. Legendas
function voiceClips() { return (S.v.montage ? S.v.montage.ranges : []).map((r) => ({ track: r.track || "voiceA", start: r.start, in: r.in, dur: r.dur })); }
function bodyLegendas(b) {
  if (window.LegendaFinal) LegendaFinal.body(b); // texto da transcrição do projeto ou TurboScribe da montagem
  if (S.v.settings.capMaxWords == null) S.v.settings.capMaxWords = 3;
  opt(b, "number", "capMaxWords", "Máximo de palavras por legenda", "0 = sem limite (só pelos caracteres).");
  opt(b, "number", "capMaxChars", "Máximo de caracteres por legenda");
  opt(b, "toggle", "capUpper", "TUDO EM MAIÚSCULAS");
  opt(b, "toggle", "capStripEllipsis", "Tirar os \"...\" do fim das frases");
  legendasEditor(b); // legendas-editor.js: lista editável + Importar no Premiere
}
async function runLegendas() {
  const v = S.v, s = v.settings;
  if (!v.montage) throw new Error("Faça a etapa 3 (Montagem) primeiro.");
  const capOpts = { maxChars: s.capMaxChars, maxWords: s.capMaxWords ?? 3, upper: s.capUpper, stripEllipsis: s.capStripEllipsis };
  let lines;
  if (s.capFonte === "turbo") { // .srt do TurboScribe feito do áudio da montagem final (renderer/legenda-final.js)
    if (!v.capWords) { log("Exporte o áudio da sequência montada, passe no TurboScribe e importe o .srt dele."); return "pendente"; }
    lines = captions.buildCaptions(fixWords(v.capWords), [{ track: "voiceA", start: 0, in: 0, dur: 1e9 }], capOpts);
  } else lines = captions.buildCaptions(fixWords(v.words), voiceClips(), capOpts);
  if (!(await legendasDefinir(lines))) return "pendente"; // legendas-editor.js
  log(`Legendas geradas: ${lines.length} linhas. Revise e clique em "Importar no Premiere".`);
  if (S.runAll) await legendasImportar();
}

// ---------- 5. Publicação
function bodyPublicacao(b) {
  if (!pubUsaApi()) return pubPromptBody(b); // publicacao-prompt.js
  pubModoToggle(b);
  const r = S.v.publish;
  if (!pref.get("apiKey", "")) result(b, `Precisa da chave da API do Claude. Coloque em <a id="goSet">Ajustes</a>.`);
  const g = b.querySelector("#goSet"); if (g) g.onclick = () => showPage("pSettings");
  if (!r) return;
  const t = document.createElement("div");
  t.innerHTML = `<h3>Títulos</h3>` + r.titulos.map((x, i) => `<div class="pubtitle"><span>${esc(x)}</span><button class="btn sm" data-i="${i}">Copiar</button></div>`).join("") +
    `<h3>Descrição + capítulos <button class="btn sm" id="cpDesc">Copiar</button></h3><textarea id="pubDesc" rows="12">${esc(publish.descriptionText(r))}</textarea>` +
    `<h3>Tags <button class="btn sm" id="cpTags">Copiar</button></h3><textarea id="pubTags" rows="2">${esc(r.tags.join(", "))}</textarea>`;
  b.append(t);
  t.querySelectorAll(".pubtitle button").forEach((x) => (x.onclick = () => { navigator.clipboard.writeText(r.titulos[x.dataset.i]); x.textContent = "Copiado!"; }));
  $("cpDesc").onclick = (e) => { navigator.clipboard.writeText($("pubDesc").value); e.target.textContent = "Copiado!"; };
  $("cpTags").onclick = (e) => { navigator.clipboard.writeText($("pubTags").value); e.target.textContent = "Copiado!"; };
}
async function runPublicacao() {
  if (!pubUsaApi()) return pubPromptRun(); // publicacao-prompt.js
  const v = S.v, key = pref.get("apiKey", "");
  if (!key) throw new Error("Coloque a chave da API do Claude em Ajustes.");
  if (!v.montage) throw new Error("Faça a etapa 3 (Montagem) primeiro.");
  progress(0.5, "Gerando capítulos, títulos e descrição");
  v.publish = await publish.generate(fixWords(v.words), voiceClips(), key, { model: pref.get("aiModel", "claude-sonnet-5-5") });
  log(`Publicação: ${v.publish.capitulos.length} capítulos, ${v.publish.titulos.length} títulos.`);
}

// ---------------------------------------------------------------- AJUSTES
// ---------- Vocabulário pessoal (Ajustes)
function renderVocab() {
  let card = $("vocabCard");
  if (!card) {
    card = document.createElement("div");
    card.id = "vocabCard"; card.className = "card form";
    $("pSettings").append(card);
  }
  const v = vocab.load(autoDir());
  const save = (nv) => { vocab.save(autoDir(), nv); renderVocab(); };
  card.innerHTML = `<h3>Vocabulário pessoal</h3><p class="muted">Palavras do canal e como o Whisper costuma errar. As trocas valem na lista do Decupar (ao analisar de novo), nas legendas e na publicação.</p>
    <div class="vocab-list" id="vTermos"></div><div class="vocab-add"><input type="text" id="vTermo" placeholder="novo termo (ex.: CS2)"><button class="btn sm" id="vTermoAdd">Adicionar</button></div>
    <h3>Trocas</h3><div class="vocab-list" id="vTrocas"></div>
    <div class="vocab-add"><input type="text" id="vDe" placeholder="o Whisper escreve (ex.: Dacrói)"><input type="text" id="vPara" placeholder="trocar por (ex.: dakrooy)"><button class="btn sm" id="vTrocaAdd">Adicionar</button></div>
    <div class="opt"><div class="txt">Mandar os termos para o Whisper como dica<div class="sub">Experimental: o Whisper passa a se guiar pelo texto anterior e pode "limpar" retakes.</div></div><input type="checkbox" class="toggle" id="vDica" ${v.dicaWhisper ? "checked" : ""}></div>`;
  const chip = (label, onRemove) => { const d = document.createElement("span"); d.className = "vchip"; d.innerHTML = `${esc(label)} <button class="btn sm" title="Remover">×</button>`; d.querySelector("button").onclick = onRemove; return d; };
  v.termos.forEach((t, i) => $("vTermos").append(chip(t, () => save({ ...v, termos: v.termos.filter((_, k) => k !== i) }))));
  v.trocas.forEach((t, i) => $("vTrocas").append(chip(`${t.de} → ${t.para}`, () => save({ ...v, trocas: v.trocas.filter((_, k) => k !== i) }))));
  $("vTermoAdd").onclick = () => { const t = $("vTermo").value.trim(); if (t) save({ ...v, termos: [...v.termos, t] }); };
  $("vTrocaAdd").onclick = () => { const de = $("vDe").value.trim(), para = $("vPara").value.trim(); if (de && para) save({ ...v, trocas: [...v.trocas, { de, para }] }); };
  $("vDica").onchange = (e) => save({ ...v, dicaWhisper: e.target.checked });
}

async function renderSettings() {
  try { renderVocab(); } catch (e) { log("Vocabulário: " + e.message); }
  try { $("pluginPath").textContent = (await ipcRenderer.invoke("plugin:prepare")).manifest; } catch (e) { $("pluginPath").textContent = "erro: " + e.message; }
  $("g_whisperModel").value = pref.get("whisperModel", "large-v3-turbo");
  $("g_apiKey").value = pref.get("apiKey", "");
  $("g_aiModel").value = pref.get("aiModel", "claude-sonnet-5-5");
  const a = assets();
  document.querySelectorAll(".asset").forEach((row) => {
    const k = row.dataset.asset;
    row.querySelector("small").textContent = baseName(a[k]) + (pref.get("asset." + k, "") ? "" : " (padrão)");
    row.querySelector("button").onclick = async () => {
      const ext = { intro: ["mov", "mp4", "webm"], sfx: ["wav", "mp3", "m4a"], overlay: ["png"] }[k];
      const [f] = await openFiles([{ name: "Arquivo", extensions: ext }]);
      if (f) { pref.set("asset." + k, f); renderSettings(); }
    };
  });
}
$("g_whisperModel").onchange = (e) => pref.set("whisperModel", e.target.value);
$("g_apiKey").onchange = (e) => pref.set("apiKey", e.target.value.trim());
$("g_aiModel").onchange = (e) => pref.set("aiModel", e.target.value);
$("btnResetAssets").onclick = () => { for (const k of ["intro", "sfx", "overlay"]) localStorage.removeItem("ae.asset." + k); renderSettings(); };
$("btnCopyPath").onclick = async (e) => { const r = await ipcRenderer.invoke("plugin:prepare"); navigator.clipboard.writeText(r.manifest); e.target.textContent = "Copiado!"; setTimeout(() => (e.target.textContent = "Copiar caminho"), 1500); };
$("btnOpenPlugin").onclick = () => ipcRenderer.invoke("plugin:folder");

// ---------------------------------------------------------------- início
ipcRenderer.on("app:before-close", () => { try { saveVideo(); } catch (_) {} ipcRenderer.send("app:closed-ok"); });
(async function init() {
  S.paths = await ipcRenderer.invoke("app:paths");
  paintIcons();
  setBridge(await ipcRenderer.invoke("bridge:status"));
  renderHome();
  log(`AutoEdit ${S.paths.version} pronto.`);
  await Ponte.init(); // Estúdio do canal (renderer/ponte.js)
  window.__S = S;
  window.__api = { showPage, runStep, startFromPremiere, startFromFiles, loadVideo, renderEdit, seekPremiere, saveVideo, segments, excluirProjeto, renderHome };
  if (process.env.AUTOEDIT_SELFTEST) {
    try { await require(process.env.AUTOEDIT_SELFTEST)(S, window.__api, log); }
    catch (e) { log("AUTOTESTE FALHOU: " + e.stack); }
  }
})();
