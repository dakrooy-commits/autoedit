// "Premiere falso": roda o código REAL do plugin ponte, com uma sequência simulada (voz na A2).
// Simula também o projeto (bins, sequências importadas do XML, mover/renomear/apagar) para testar as versões.
// Variáveis de ambiente (todas opcionais):
//   FAKE_OUT         arquivo de estado (padrão /tmp/apptest/fake_imported.json)
//   AUTOEDIT_PORT    porta da ponte (padrão 39217)
//   FAKE_PLUGIN_DIR  pasta do plugin a carregar (padrão build-res/plugin-ponte); "reload" relê dali
//   FAKE_CAPS        ex.: "-deleteSequence,-moveToBin" tira funções da API simulada
//   FAKE_VOICE       caminho do áudio da voz (padrão /tmp/apptest/voz_bruta.wav)
const Module = require("module"), fs = require("fs"), path = require("path");
const OUT = process.env.FAKE_OUT || process.env.FAKE_PREMIERE_OUT || "/tmp/apptest/fake_imported.json";
const PORT = Number(process.env.AUTOEDIT_PORT || 39217);
const PLUGIN_DIR = process.env.FAKE_PLUGIN_DIR || path.join(__dirname, "..", "build-res", "plugin-ponte");
const VOICE = process.env.FAKE_VOICE || "/tmp/apptest/voz_bruta.wav";
const NO = new Set(String(process.env.FAKE_CAPS || "").split(",").filter((x) => x.startsWith("-")).map((x) => x.slice(1)));
const state = { placed: [], imported: [], active: "Sequência 01", seeks: [], sequences: [], bins: {}, moved: [], deleted: [], renamed: [], reloads: 0, plugin: null };
fs.mkdirSync(path.dirname(OUT), { recursive: true });

const el = () => ({ textContent: "", className: "" });
const els = { dot: el(), status: el(), log: el() };
global.document = { getElementById: (id) => els[id] };
const WS = require("ws");
global.WebSocket = class extends WS { constructor(url, ...a) { super(String(url).replace(/:39217\b/, ":" + PORT), ...a); } };
const T = (s) => ({ seconds: s });

// ---------------------------------------------------------------- projeto (bins e itens)
let guidN = 0;
class Folder {
  constructor(name, parent = null) { this.name = name; this.parent = parent; this.items = []; }
  async getItems() { return this.items.slice(); }
  getParentBin() { return this.parent; }
  createBinAction(name) { return () => { const f = new Folder(name, this); this.items.push(f); return f; }; }
  createMoveItemAction(item, newParent) {
    return () => {
      if (!(newParent instanceof Folder)) throw new Error("destino não é bin");
      for (let f = newParent; f; f = f.parent) if (f === item) throw new Error("não dá para mover um bin para dentro dele mesmo");
      const old = item.parent;
      if (old) old.items = old.items.filter((x) => x !== item);
      item.parent = newParent; newParent.items.push(item);
      state.moved.push({ item: item.name, to: binPath(newParent) });
    };
  }
  createSetNameAction(n) { return () => { this.name = n; }; }
}
class SeqItem {
  constructor(seq, parent) { this.seq = seq; this.parent = parent; this.name = seq.name; }
  getParentBin() { return this.parent; }
  createSetNameAction(n) { return () => { state.renamed.push({ from: this.name, to: n }); this.name = n; }; }
}
function binPath(f) { const parts = []; for (; f && f.parent; f = f.parent) parts.unshift(f.name); return parts.join("/"); }
const root = new Folder("root");

function makeSeq(name, parent, extra = {}) {
  const s = {
    guid: "guid-" + ++guidN,
    setPlayerPosition: async (t) => { state.seeks.push(t.seconds); dump(); return true; },
    getProjectItem: async () => s.item,
    ...extra,
  };
  s.item = new SeqItem({ name }, parent);
  Object.defineProperty(s, "name", { get: () => s.item.name, enumerable: true });
  parent.items.push(s.item);
  sequences.push(s);
  return s;
}
const sequences = [];

// sequência bruta com a voz na A2
const voz = { name: path.basename(VOICE), getMediaFilePath: async () => VOICE, getMedia: async () => ({ getDuration: async () => T(1031) }) };
const item = (st, en, inn) => ({ getProjectItem: async () => voz, getStartTime: async () => T(st), getEndTime: async () => T(en), getInPoint: async () => T(inn) });
const track = (items) => ({ getTrackItems: async (t) => (t === 1 ? items : []) });
const A = [track([]), track([item(0, 1031, 0)]), track([])];
const V = [track([]), track([])];
const original = makeSeq("Sequência 01", root, {
  getVideoTrackCount: async () => V.length, getAudioTrackCount: async () => A.length,
  getVideoTrack: async (i) => V[i], getAudioTrack: async (i) => A[i],
  getSettings: async () => ({ getVideoFrameRate: () => ({ value: 30 }), getVideoFrameRect: async () => ({ width: 1920, height: 1080 }) }),
});

function xmlSeqName(file) {
  try {
    const x = fs.readFileSync(file, "utf8");
    const i = x.indexOf("<sequence");
    const m = /<name>([^<]*)<\/name>/.exec(x.slice(i));
    return m ? m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'") : null;
  } catch (_) { return null; }
}

const project = {
  name: "Canal dakrooy.prproj",
  getRootItem: async () => root,
  getActiveSequence: async () => sequences.find((s) => s.name === state.active) || null,
  importFiles: async (paths, suppress, target) => {
    state.imported.push(...paths);
    for (const p of paths) {
      if (!/\.xml$/i.test(p)) { (target || root).items.push({ name: path.basename(p.replace(/\\/g, "/")), getMediaFilePath: async () => p }); continue; }
      // como o Premiere: cria um bin com o nome do .xml e a sequência dentro
      const bin = new Folder(path.basename(p.replace(/\\/g, "/")).replace(/\.xml$/i, ""), target || root);
      (target || root).items.push(bin);
      const n = xmlSeqName(p);
      // como a montagem: V1 gameplay inteira, V2 overlay inteiro, V3 vazia (lugar dos inserts)
      const fake = (nm) => ({ name: nm, getMediaFilePath: async () => "/tmp/" + nm });
      const full = (nm) => ({ getProjectItem: async () => fake(nm), getStartTime: async () => T(0), getEndTime: async () => T(600), getInPoint: async () => T(0) });
      const VV = [track([full("gameplay.mp4")]), track([full("overlay.png")]), track([])];
      if (n) makeSeq(n, bin, { V: VV, getVideoTrackCount: async () => VV.length, getVideoTrack: async (i) => VV[i], getAudioTrackCount: async () => 0, getAudioTrack: async () => track([]) });
    }
    dump(); return true;
  },
  getSequences: async () => sequences.slice(),
  setActiveSequence: async (s) => { state.active = s.name; dump(); return true; },
  lockedAccess: (f) => f(),
  executeTransaction: (cb) => {
    const acts = [];
    cb({ addAction: (a) => acts.push(a) });
    for (const a of acts) a();
    dump(); return true;
  },
  deleteSequence: async (s) => {
    const i = sequences.indexOf(s);
    if (i < 0) return false;
    sequences.splice(i, 1);
    if (s.item.parent) s.item.parent.items = s.item.parent.items.filter((x) => x !== s.item);
    state.deleted.push(s.name); dump(); return true;
  },
  closeSequence: async () => true,
};
for (const k of NO) { delete project[k]; if (k === "moveToBin") delete Folder.prototype.createMoveItemAction; if (k === "renameSequence") { delete SeqItem.prototype.createSetNameAction; delete Folder.prototype.createSetNameAction; } }
if (NO.has("deleteSequence")) delete project.deleteSequence;

function dump() {
  state.sequences = sequences.map((s) => ({ name: s.name, bin: binPath(s.item.parent) }));
  const tree = (f) => Object.fromEntries(f.items.map((x) => [x.name, x instanceof Folder ? tree(x) : "seq"]));
  state.bins = tree(root);
  fs.writeFileSync(OUT, JSON.stringify(state));
}

const ppro = {
  Project: { getActiveProject: async () => project },
  FolderItem: { cast: (x) => (x instanceof Folder ? x : null) },
  ProjectItem: { cast: (x) => x },
  ClipProjectItem: { cast: (x) => x },
  TickTime: { createWithSeconds: (s) => T(s) },
  SequenceEditor: { getEditor: (seq) => ({
    createOverwriteItemAction: (clip, t, vi, ai) => { if (process.env.FAKE_REJECT_AUDIO0 && ai === 0) throw new Error("Invalid parameter."); return () => {
      state.placed.push({ seq: seq.name, clip: clip.name, start: t.seconds, track: vi });
      if (seq.V && seq.V[vi]) { seq.V[vi] = track([...(state.placed.filter((x) => x.seq === seq.name && x.track === vi).map((x) => ({ getProjectItem: async () => ({ name: x.clip }), getStartTime: async () => T(x.start), getEndTime: async () => T(x.start + 3.5), getInPoint: async () => T(0) })))]); }
    }; },
  }) },
  Constants: { TrackItemType: { EMPTY: 0, CLIP: 1 }, MediaType: { VIDEO: "V", AUDIO: "A" } },
};
const orig = Module._load;
Module._load = function (req, ...a) {
  if (req === "premierepro") return ppro;
  if (req === "uxp") return { storage: {} };
  if (req === "os") return { homedir: () => "/tmp/naoexiste", platform: () => "linux" };
  return orig.call(this, req, ...a);
};

// "location.reload()" do UXP: relê o main.js da pasta do plugin (como o UXP Developer Tool faz)
function loadPlugin() {
  const file = path.join(PLUGIN_DIR, "main.js");
  delete require.cache[require.resolve(file)];
  const src = fs.readFileSync(file, "utf8");
  state.plugin = (/const VERSION = "([^"]+)"/.exec(src) || [])[1];
  dump();
  require(file);
}
global.location = { reload: () => { state.reloads++; dump(); setTimeout(loadPlugin, 200); } };

dump();
loadPlugin();
setTimeout(() => process.exit(0), Number(process.env.FAKE_TTL || 120000));
