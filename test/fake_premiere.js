// "Premiere falso": roda o código REAL do plugin ponte, com uma sequência simulada (voz na A2).
const Module = require("module"), fs = require("fs");
const OUT = process.env.FAKE_PREMIERE_OUT || "/tmp/apptest/fake_imported.json";
const state = { imported: [], active: "Sequência 01", seeks: [] };
const dump = () => fs.writeFileSync(OUT, JSON.stringify(state));
const el = () => ({ textContent: "", className: "" });
const els = { dot: el(), status: el(), log: el() };
global.document = { getElementById: (id) => els[id] };
global.WebSocket = require("/home/claude/autoedit-app/node_modules/ws");
const T = (s) => ({ seconds: s });
const voz = { getMediaFilePath: async () => "/tmp/apptest/voz_bruta.wav", getMedia: async () => ({ getDuration: async () => T(1031) }) };
const item = (st, en, inn) => ({ getProjectItem: async () => voz, getStartTime: async () => T(st), getEndTime: async () => T(en), getInPoint: async () => T(inn) });
const track = (items) => ({ getTrackItems: async (t) => (t === 1 ? items : []) });
const A = [track([]), track([item(0, 1031, 0)]), track([])];
const V = [track([]), track([])];
const seq = { name: "Sequência 01", getVideoTrackCount: async () => V.length, getAudioTrackCount: async () => A.length,
  getVideoTrack: async (i) => V[i], getAudioTrack: async (i) => A[i],
  getSettings: async () => ({ getVideoFrameRate: () => ({ value: 30 }), getVideoFrameRect: async () => ({ width: 1920, height: 1080 }) }),
  setPlayerPosition: async (t) => { state.seeks.push(t.seconds); dump(); return true; } };
const montada = { name: "Minhas férias - AutoEdit", setPlayerPosition: async () => true };
const root = { getItems: async () => [], createBinAction: () => ({}) };
const project = { name: "Canal dakrooy.prproj", getRootItem: async () => root, getActiveSequence: async () => (state.active === seq.name ? seq : montada),
  importFiles: async (paths) => { state.imported.push(...paths); dump(); return true; },
  getSequences: async () => [seq, montada], setActiveSequence: async (s) => { state.active = s.name; dump(); return true; },
  lockedAccess: (f) => f(), executeTransaction: () => true };
const ppro = { Project: { getActiveProject: async () => project }, FolderItem: { cast: () => null }, ClipProjectItem: { cast: (x) => x },
  TickTime: { createWithSeconds: (s) => T(s) }, Constants: { TrackItemType: { EMPTY: 0, CLIP: 1 }, MediaType: { VIDEO: "V", AUDIO: "A" } } };
const orig = Module._load;
Module._load = function (req, ...a) {
  if (req === "premierepro") return ppro;
  if (req === "uxp") return { storage: {} };
  if (req === "os") return { homedir: () => "/tmp/naoexiste", platform: () => "linux" };
  return orig.call(this, req, ...a);
};
dump();
require("/home/claude/autoedit-ponte/main.js");
setTimeout(() => process.exit(0), 120000);
