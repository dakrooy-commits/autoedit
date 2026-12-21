// AutoEdit Ponte: recebe comandos do programa AutoEdit e executa no Premiere.
const ppro = require("premierepro");
const uxp = require("uxp");
const VERSION = "2.0.0";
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
  let projectName = null, sequence = null;
  try { const p = await project(); projectName = p.name; const s = await p.getActiveSequence(); sequence = s ? s.name : null; } catch (_) {}
  return { app: "Premiere Pro", plugin: VERSION, project: projectName, sequence };
}

async function findBin(p, name) {
  const root = await p.getRootItem();
  const items = await root.getItems();
  for (const it of items) {
    try { if (it.name === name) { const f = ppro.FolderItem.cast(it); if (f) return f; } } catch (_) {}
  }
  try {
    let created = null;
    p.lockedAccess(() => p.executeTransaction((ca) => { ca.addAction(root.createBinAction(name, true)); }, "Criar bin AutoEdit"));
    const again = await root.getItems();
    for (const it of again) if (it.name === name) { created = ppro.FolderItem.cast(it); break; }
    return created || root;
  } catch (_) {
    return root;
  }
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

const COMMANDS = {
  ping: info,
  getActiveSequence,
  seek,
  importFiles,
  importXml,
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
