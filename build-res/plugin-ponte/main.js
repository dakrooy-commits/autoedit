// AutoEdit Ponte: recebe comandos do programa AutoEdit e executa no Premiere.
const ppro = require("premierepro");
const uxp = require("uxp");
const VERSION = "2.2.1";
const PORT = 39217;

const $ = (id) => document.getElementById(id);
function log(msg) {
  const el = $("log");
  el.textContent = (`[${new Date().toLocaleTimeString()}] ${msg}\n` + el.textContent).slice(0, 6000);
}
function setStatus(on, text) {
  $("dot").className = "dot" + (on ? " on" : "");
  $("status").textContent = text;
}

// ---------------------------------------------------------------- leitura da sequência
const C = ppro.Constants || {};
const TI_CLIP = (C.TrackItemType && C.TrackItemType.CLIP) !== undefined ? C.TrackItemType.CLIP : 1;
function mediaTypes(re) {
  const out = [];
  if (C.MediaType) for (const k of Object.keys(C.MediaType)) if (re.test(k)) out.push(C.MediaType[k]);
  return out;
}
async function listClips(track) {
  if (!track) return [];
  const types = [];
  if (C.TrackItemType) for (const k of ["CLIP", "Clip", "clip"]) if (C.TrackItemType[k] !== undefined) types.push(C.TrackItemType[k]);
  types.push(1, "CLIP");
  for (const t of [...new Set(types)]) {
    try { const r = await track.getTrackItems(t, false); const arr = r ? Array.from(r) : []; if (arr.length) return arr; } catch (_) {}
  }
  for (const t of [...new Set(types)]) {
    try {
      const r = await track.getTrackItems(t, true); const arr = [];
      for (const it of r ? Array.from(r) : []) { try { if (await it.getProjectItem()) arr.push(it); } catch (_) {} }
      if (arr.length) return arr;
    } catch (_) {}
  }
  return [];
}
async function clipDuration(clip) {
  try {
    const m = await clip.getMedia();
    if (m) {
      let d = null;
      if (typeof m.getDuration === "function") d = await m.getDuration();
      if ((!d || !(d.seconds > 0)) && m.duration) d = await m.duration;
      if (d && d.seconds > 0) return d.seconds;
    }
  } catch (_) {}
  for (const mt of [...mediaTypes(/video/i), ...mediaTypes(/audio/i)]) {
    try { const i = await clip.getInPoint(mt), o = await clip.getOutPoint(mt); if (o.seconds - i.seconds > 0) return o.seconds - i.seconds; } catch (_) {}
  }
  return 0;
}
async function seqInfo(sequence) {
  let fps = 30, width = 1920, height = 1080;
  try {
    const st = await sequence.getSettings();
    const fr = st.getVideoFrameRate();
    const v = fr && (fr.value || (fr.ticksPerFrame ? 254016000000 / Number(fr.ticksPerFrame) : 0));
    if (v) fps = v;
    const rect = await st.getVideoFrameRect();
    if (rect && rect.width) { width = rect.width; height = rect.height; }
  } catch (_) {
    try { const rect = await sequence.getFrameSize(); if (rect && rect.width) { width = rect.width; height = rect.height; } } catch (_) {}
  }
  return { fps, width, height };
}

// Todas as trilhas da sequência ativa (para cortar tudo junto) + qual é a voz.
async function getActiveSequence() {
  const p = await project();
  const sequence = await p.getActiveSequence();
  if (!sequence) throw new Error("nenhuma sequência aberta no Premiere");
  const layers = [];
  const durCache = new Map();
  const streamIdx = new Map();
  let voiceTrack = -1;
  for (const type of ["video", "audio"]) {
    const count = type === "video" ? await sequence.getVideoTrackCount() : await sequence.getAudioTrackCount();
    for (let ti = 0; ti < count; ti++) {
      const track = type === "video" ? await sequence.getVideoTrack(ti) : await sequence.getAudioTrack(ti);
      for (const it of await listClips(track)) {
        let clip, path;
        try { clip = ppro.ClipProjectItem.cast(await it.getProjectItem()); path = await clip.getMediaFilePath(); } catch (_) {}
        if (!path) continue;
        if (!durCache.has(path)) durCache.set(path, await clipDuration(clip));
        let sourceTrack = 1;
        if (type === "audio") {
          if (voiceTrack < 0) voiceTrack = ti;
          const m = streamIdx.get(path) || new Map();
          if (!m.has(ti)) m.set(ti, m.size + 1);
          streamIdx.set(path, m);
          sourceTrack = m.get(ti);
        }
        layers.push({
          type, track: ti, path, duration: durCache.get(path), sourceTrack,
          seqStart: (await it.getStartTime()).seconds, seqEnd: (await it.getEndTime()).seconds, srcIn: (await it.getInPoint()).seconds,
        });
      }
    }
  }
  if (!layers.length) throw new Error(`a sequência "${sequence.name}" está vazia`);
  const voice = layers.filter((l) => l.type === "audio" && l.track === voiceTrack)
    .map((l) => ({ path: l.path, start: l.seqStart, end: l.seqEnd, in: l.srcIn })).sort((a, b) => a.start - b.start);
  return {
    name: sequence.name, ...(await seqInfo(sequence)), voiceTrack: voiceTrack + 1, voice, layers,
    duration: Math.max(...layers.map((l) => l.seqEnd)),
  };
}

async function seek({ seconds, sequenceName }) {
  const p = await project();
  let seq = await p.getActiveSequence();
  if (sequenceName && (!seq || seq.name !== sequenceName)) {
    const all = await p.getSequences();
    const s = all.filter((x) => x.name === sequenceName).pop();
    if (s) { try { if (typeof p.setActiveSequence === "function") await p.setActiveSequence(s); } catch (_) {} seq = s; }
  }
  if (!seq) throw new Error("nenhuma sequência aberta");
  await seq.setPlayerPosition(ppro.TickTime.createWithSeconds(Math.max(0, seconds)));
  return { ok: true };
}

// ---------------------------------------------------------------- comandos
async function project() {
  const p = await ppro.Project.getActiveProject();
  if (!p) throw new Error("nenhum projeto aberto no Premiere");
  return p;
}

async function info() {
  let projectName = null, sequence = null, caps = null;
  try {
    const p = await project(); projectName = p.name;
    const s = await p.getActiveSequence(); sequence = s ? s.name : null;
    caps = await capabilities(p);
  } catch (_) {}
  return { app: "Premiere Pro", plugin: VERSION, project: projectName, sequence, caps: caps || baseCaps() };
}

// O que esta versão do Premiere deixa fazer (o programa se adapta).
function baseCaps() {
  return { listSequences: false, moveToBin: false, renameSequence: false, deleteSequence: false, closeSequence: false,
    reload: typeof location !== "undefined" && !!location && typeof location.reload === "function" };
}
let capsCache = null;
async function capabilities(p) {
  if (capsCache && capsCache.project === p.name) return capsCache.caps;
  const caps = baseCaps();
  const fn = (o, k) => !!o && typeof o[k] === "function";
  caps.listSequences = fn(p, "getSequences");
  caps.deleteSequence = fn(p, "deleteSequence");
  caps.closeSequence = fn(p, "closeSequence");
  try {
    const root = await p.getRootItem();
    const tx = fn(p, "executeTransaction") && fn(p, "lockedAccess");
    caps.moveToBin = tx && fn(root, "createMoveItemAction") && fn(root, "createBinAction");
    const md = ppro.Metadata && fn(ppro.Metadata, "createSetProjectMetadataAction");
    caps.renameSequence = tx && (fn(root, "createSetNameAction") || !!md);
  } catch (_) {}
  capsCache = { project: p.name, caps };
  return caps;
}

// Acha (ou cria) um bin. Aceita caminho: "AutoEdit/versões antigas".
async function childBin(p, parent, name, create) {
  const find = async () => {
    for (const it of await parent.getItems()) {
      try { if (it.name === name) { const f = ppro.FolderItem.cast(it); if (f) return f; } } catch (_) {}
    }
    return null;
  };
  let f = await find();
  if (f || !create) return f;
  try {
    p.lockedAccess(() => p.executeTransaction((ca) => { ca.addAction(parent.createBinAction(name, true)); }, "Criar bin AutoEdit"));
  } catch (_) {}
  return find();
}
async function findBin(p, name, create = true) {
  const root = await p.getRootItem();
  let cur = root;
  for (const part of String(name).split(/[\\/]/).filter(Boolean)) {
    const next = await childBin(p, cur, part, create);
    if (!next) return create ? cur : null;
    cur = next;
  }
  return cur;
}

async function importFiles({ paths, bin = "AutoEdit" }) {
  const p = await project();
  const target = await findBin(p, bin);
  const ok = await p.importFiles(paths, true, target, false);
  return { ok: !!ok, count: paths.length };
}

async function openSequenceNamed(p, name) {
  try {
    const seqs = await p.getSequences();
    const s = seqs.filter((x) => x.name === name).pop();
    if (!s) return false;
    if (typeof p.setActiveSequence === "function") await p.setActiveSequence(s);
    else if (typeof p.openSequence === "function") await p.openSequence(s);
    return true;
  } catch (_) { return false; }
}

async function importXml({ path, sequenceName, bin = "AutoEdit" }) {
  const r = await importFiles({ paths: [path], bin });
  const opened = sequenceName ? await openSequenceNamed(await project(), sequenceName) : false;
  return { ...r, opened };
}

// ---------------------------------------------------------------- versões da montagem
// Só mexe em sequências criadas pelo AutoEdit (nome com " - AutoEdit"). A sequência original nunca é tocada.
const AUTOEDIT_RE = / - AutoEdit( v\d+)?$/;
function guardAutoEdit(name, protect) {
  if (!name || !AUTOEDIT_RE.test(name)) throw new Error(`por segurança só mexo em sequências do AutoEdit ("${name}")`);
  if (Array.isArray(protect) && protect.includes(name)) throw new Error(`a sequência "${name}" é protegida`);
}
async function findSequence(p, { name, guid }) {
  const all = await p.getSequences();
  if (guid) { const g = all.find((s) => s.guid && String(s.guid.toString ? s.guid.toString() : s.guid) === guid); if (g) return g; }
  return all.filter((s) => s.name === name).pop() || null;
}
const guidStr = (s) => { try { return s.guid ? String(s.guid.toString ? s.guid.toString() : s.guid) : null; } catch (_) { return null; } };

async function listSequences() {
  const p = await project();
  if (typeof p.getSequences !== "function") throw new Error("esta versão do Premiere não lista sequências");
  const active = await p.getActiveSequence();
  const out = [];
  for (const s of await p.getSequences()) {
    let bin = null;
    try { const it = await s.getProjectItem(); const pb = it && it.getParentBin ? await it.getParentBin() : null; bin = pb ? pb.name : null; } catch (_) {}
    out.push({ name: s.name, guid: guidStr(s), active: !!active && (active === s || (guidStr(active) && guidStr(active) === guidStr(s)) || active.name === s.name), bin });
  }
  return out;
}

async function moveToBin({ name, guid, bin = "AutoEdit/versões antigas", protect, withParentBin = true }) {
  guardAutoEdit(name, protect);
  const p = await project();
  const seq = await findSequence(p, { name, guid });
  if (!seq) throw new Error(`não achei a sequência "${name}"`);
  const target = await findBin(p, bin, true);
  const root = await p.getRootItem();
  const item = await seq.getProjectItem();
  if (!item) throw new Error("a sequência não tem item no projeto");
  // O Premiere cria um bin com o nome do .xml importado; se for só desta versão, leva o bin junto.
  let moving = item;
  try {
    const parent = item.getParentBin ? await item.getParentBin() : null;
    const base = name.replace(AUTOEDIT_RE, "");
    if (withParentBin && parent && parent.name && parent.name !== "AutoEdit" && parent.name !== target.name &&
        parent.name.startsWith(base) && / - AutoEdit/.test(parent.name) &&
        !(await parent.getItems()).some((c) => c.name !== name && AUTOEDIT_RE.test(String(c.name).replace(/\.xml$/i, "")))) moving = ppro.ProjectItem && ppro.ProjectItem.cast ? (ppro.ProjectItem.cast(parent) || parent) : parent;
  } catch (_) {}
  let ok = false;
  p.lockedAccess(() => {
    ok = p.executeTransaction((ca) => { ca.addAction(root.createMoveItemAction(moving, target)); }, "AutoEdit: guardar versão antiga");
  });
  return { ok: ok !== false, bin, movedBin: moving !== item };
}

async function renameSequence({ name, guid, newName, protect }) {
  guardAutoEdit(name, protect);
  if (!newName || !AUTOEDIT_RE.test(newName)) throw new Error("nome novo inválido");
  const p = await project();
  const seq = await findSequence(p, { name, guid });
  if (!seq) throw new Error(`não achei a sequência "${name}"`);
  const item = await seq.getProjectItem();
  let ok = false;
  if (typeof item.createSetNameAction === "function") {
    p.lockedAccess(() => { ok = p.executeTransaction((ca) => { ca.addAction(item.createSetNameAction(newName)); }, "AutoEdit: renomear"); });
  } else if (ppro.Metadata && typeof ppro.Metadata.createSetProjectMetadataAction === "function") {
    // plano B (fórum da Adobe): metadado Column.Intrinsic.Name
    const NS = "http://ns.adobe.com/premierePrivateProjectMetaData/1.0/";
    const xmp = require("uxp").xmp;
    const meta = new xmp.XMPMeta(await ppro.Metadata.getProjectMetadata(item));
    meta.setProperty(NS, "Column.Intrinsic.Name", newName);
    const str = meta.serialize();
    p.lockedAccess(() => { ok = p.executeTransaction((ca) => { ca.addAction(ppro.Metadata.createSetProjectMetadataAction(item, str, ["Column.Intrinsic.Name"])); }, "AutoEdit: renomear"); });
  } else throw new Error("esta versão do Premiere não renomeia sequências");
  return { ok: ok !== false, name: newName };
}

async function deleteSequence({ name, guid, protect }) {
  guardAutoEdit(name, protect);
  const p = await project();
  if (typeof p.deleteSequence !== "function") throw new Error("esta versão do Premiere não apaga sequências");
  const seq = await findSequence(p, { name, guid });
  if (!seq) return { ok: true, missing: true };
  const active = await p.getActiveSequence();
  if (active && (active === seq || active.name === seq.name)) throw new Error(`a sequência "${name}" está aberta; não apago`);
  if (typeof p.closeSequence === "function") { try { await p.closeSequence(seq); } catch (_) {} }
  const ok = await p.deleteSequence(seq);
  return { ok: !!ok };
}

// Recarrega o próprio código do disco (depois que o programa copiou a versão nova).
// Inserts dos blocos: importa os .mov e põe cada um na sequência, no tempo certo, na trilha de vídeo
// MAIS ALTA que estiver livre naquele trecho (a API do Premiere não cria trilha nova).
async function placeInserts({ sequenceName, items, bin = "AutoEdit/inserts" }) {
  const p = await project();
  const seq = sequenceName ? await findSequence(p, { name: sequenceName }) : await p.getActiveSequence();
  if (!seq) throw new Error(`não achei a sequência "${sequenceName}"`);
  if (!ppro.SequenceEditor || typeof ppro.SequenceEditor.getEditor !== "function") throw new Error("este Premiere não deixa colocar clipes pela extensão (precisa do 25.6 ou mais novo)");
  const etapa = async (nome, fn) => { try { return await fn(); } catch (e) { throw new Error(`${nome}: ${e.message || e}`); } };
  const target = await etapa("criar o bin", () => findBin(p, bin, true));
  await etapa("importar os inserts", () => p.importFiles(items.map((i) => i.path), true, target, false));
  const base = (f) => String(f).split(/[\\/]/).pop().replace(/\.[^.]+$/, "");
  const itemsInBin = Array.from(await target.getItems());
  const acha = (f) => itemsInBin.find((it) => base(it.name) === base(f) || it.name === base(f) + ".mov");
  // ocupação de cada trilha de vídeo
  const nV = await seq.getVideoTrackCount();
  const occ = [];
  for (let ti = 0; ti < nV; ti++) {
    const tr = await seq.getVideoTrack(ti);
    const r = [];
    for (const it of await listClips(tr)) { try { r.push([(await it.getStartTime()).seconds, (await it.getEndTime()).seconds]); } catch (_) {} }
    occ.push(r);
  }
  const livre = (ti, a, b) => !occ[ti].some(([x, y]) => x < b - 0.01 && y > a + 0.01);
  const editor = await etapa("abrir o editor da sequência", () => ppro.SequenceEditor.getEditor(seq));
  const nA = typeof seq.getAudioTrackCount === "function" ? await seq.getAudioTrackCount() : 1;
  const contar = async (ti) => { try { return (await listClips(await seq.getVideoTrack(ti))).length; } catch (_) { return -1; } };
  const resultado = [];
  const tentativas = [];
  for (const it of items) {
    const pi = acha(it.path);
    if (!pi) throw new Error("não achei no projeto o arquivo importado " + base(it.path));
    let ti = -1;
    for (let k = nV - 1; k >= 1; k--) if (livre(k, it.start, it.start + it.dur)) { ti = k; break; }
    if (ti < 0) throw new Error(`não tem trilha de vídeo livre em ${it.start.toFixed(1)} s. No Premiere, clique com o direito na área das trilhas › Adicionar trilha (uma vazia no topo) e tente de novo.`);
    // O Premiere às vezes recusa um dos parâmetros ("Invalid parameter"): tenta as combinações
    // (item como ClipProjectItem ou não; trilha de áudio 0, -1 ou a última) e confere na timeline se entrou.
    let cast = null;
    try { cast = ppro.ClipProjectItem && ppro.ClipProjectItem.cast ? ppro.ClipProjectItem.cast(pi) : null; } catch (_) {}
    const quando = await etapa("criar o tempo", () => ppro.TickTime.createWithSeconds(Number(it.start)));
    const variantes = [];
    for (const clip of [cast, pi].filter(Boolean)) for (const ai of [0, -1, Math.max(0, nA - 1), nA]) variantes.push({ clip, ai, nome: `${clip === cast ? "ClipProjectItem" : "ProjectItem"}, áudio ${ai}` });
    const antes = await contar(ti);
    let foi = null;
    for (const va of variantes) {
      try {
        let ok = false;
        p.lockedAccess(() => {
          ok = p.executeTransaction((ca) => { ca.addAction(editor.createOverwriteItemAction(va.clip, quando, ti, va.ai)); }, "AutoEdit: insert do bloco");
        });
        const depois = await contar(ti);
        if (ok === false || (antes >= 0 && depois >= 0 && depois <= antes)) { tentativas.push(`${va.nome}: não entrou`); continue; }
        foi = va.nome; break;
      } catch (e) { tentativas.push(`${va.nome}: ${e.message || e}`); }
    }
    if (!foi) throw new Error("o Premiere não aceitou colocar o insert na timeline. Tentativas: " + tentativas.slice(0, 8).join(" | "));
    log("insert em V" + (ti + 1) + " (" + foi + ")");
    occ[ti].push([it.start, it.start + it.dur]);
    resultado.push({ ti, como: foi });
  }
  return { ok: true, count: resultado.length, tracks: resultado.map((x) => x.ti), como: resultado.map((x) => x.como) };
}

async function reload() {
  if (typeof location === "undefined" || !location || typeof location.reload !== "function") throw new Error("este painel não sabe se recarregar");
  setTimeout(() => {
    try { if (ws) { ws.onclose = null; ws.close(); } } catch (_) {}
    location.reload();
  }, 300);
  return { ok: true, from: VERSION };
}

const COMMANDS = {
  ping: info,
  getActiveSequence,
  seek,
  importFiles,
  importXml,
  listSequences,
  moveToBin,
  renameSequence,
  deleteSequence,
  placeInserts,
  reload,
};

async function handle(msg) {
  const fn = COMMANDS[msg.cmd];
  if (!fn) return { id: msg.id, ok: false, error: "comando desconhecido: " + msg.cmd };
  try {
    log("→ " + msg.cmd);
    const result = await fn(msg.args || {});
    return { id: msg.id, ok: true, result };
  } catch (e) {
    log("✘ " + msg.cmd + ": " + (e.message || e));
    return { id: msg.id, ok: false, error: e.message || String(e) };
  }
}

// ---------------------------------------------------------------- WebSocket
let ws = null, wsOk = false;
function connect() {
  try {
    ws = new WebSocket(`ws://localhost:${PORT}`);
  } catch (e) {
    log("WebSocket indisponível: " + e.message);
    setTimeout(connect, 3000);
    return;
  }
  ws.onopen = async () => {
    wsOk = true;
    setStatus(true, "Conectado ao programa AutoEdit");
    log("Conectado.");
    ws.send(JSON.stringify({ type: "hello", info: await info() }));
  };
  ws.onmessage = async (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (_) { return; }
    const res = await handle(msg);
    try { ws.send(JSON.stringify(res)); } catch (_) {}
  };
  ws.onclose = () => {
    if (wsOk) log("Conexão perdida. Tentando de novo…");
    wsOk = false;
    if (!mailboxOk) setStatus(false, "Procurando o programa AutoEdit…");
    setTimeout(connect, 2000);
  };
  ws.onerror = () => {};
}

// ---------------------------------------------------------------- Plano B: pasta compartilhada
let mailbox = null, mailboxOk = false;
function mailboxDir() {
  try {
    const os = require("os");
    const home = os.homedir();
    const win = os.platform() === "win32" || /^[A-Z]:\\/i.test(home);
    return win ? home + "\\AppData\\Roaming\\AutoEdit\\ponte" : home + "/Library/Application Support/AutoEdit/ponte";
  } catch (_) { return null; }
}

async function mailboxLoop() {
  const fs = require("fs");
  const sep = mailbox.includes("\\") ? "\\" : "/";
  try {
    // só vale se o programa estiver vivo (ele atualiza program_heartbeat.json)
    const pst = fs.lstatSync(mailbox + sep + "program_heartbeat.json");
    const progAlive = Date.now() - new Date(pst.mtime).getTime() < 3000;
    if (!progAlive) throw new Error("programa fechado");
    // batimento (o programa sabe que o painel está aberto)
    fs.writeFileSync(mailbox + sep + "plugin_heartbeat.json", JSON.stringify({ t: Date.now(), info: await info() }));
    if (!mailboxOk) { mailboxOk = true; if (!wsOk) setStatus(true, "Conectado (pela pasta)"); }
    if (!wsOk) {
      const files = fs.readdirSync(mailbox).filter((f) => /^cmd_.*\.json$/.test(f));
      for (const f of files) {
        const full = mailbox + sep + f;
        let msg;
        try { msg = JSON.parse(fs.readFileSync(full, { encoding: "utf-8" })); fs.unlinkSync(full); } catch (_) { continue; }
        const res = await handle(msg);
        fs.writeFileSync(mailbox + sep + "res_" + msg.id + ".json", JSON.stringify(res));
      }
    }
  } catch (e) {
    if (mailboxOk) { log("Pasta da ponte: " + e.message); if (!wsOk) setStatus(false, "Procurando o programa AutoEdit…"); }
    mailboxOk = false;
  }
  setTimeout(mailboxLoop, 500);
}

log(`AutoEdit Ponte ${VERSION}`);
connect();
mailbox = mailboxDir();
if (mailbox) { log("Pasta da ponte: " + mailbox); mailboxLoop(); }
