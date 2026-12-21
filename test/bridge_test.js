// Roda o código REAL do plugin ponte num Premiere simulado e conecta no código REAL da ponte do programa.
const Module = require("module"), fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
const { Bridge } = require("../core/bridge.js");
const PLUGIN = path.join(__dirname, "..", "build-res", "plugin-ponte", "main.js");

function loadPlugin({ useWs, home }) {
  const imported = [];
  const el = () => ({ textContent: "", className: "" });
  const els = { dot: el(), status: el(), log: el() };
  global.document = { getElementById: (id) => els[id] };
  global.WebSocket = useWs ? require("ws") : class { constructor() { throw new Error("sem ws"); } };
  const root = { getItems: async () => [], createBinAction: () => ({}) };
  const project = { name: "Meu Projeto.prproj", getRootItem: async () => root,
    importFiles: async (paths) => { imported.push(...paths); return true; },
    getSequences: async () => [{ name: "Minhas férias" }], setActiveSequence: async (s) => { project.active = s.name; return true; },
    lockedAccess: (f) => f(), executeTransaction: () => true };
  const ppro = { Project: { getActiveProject: async () => project }, FolderItem: { cast: () => null } };
  const fakeOs = { homedir: () => home, platform: () => "linux" };
  const orig = Module._load;
  Module._load = function (req, ...a) {
    if (req === "premierepro") return ppro;
    if (req === "uxp") return { storage: {} };
    if (req === "os") return fakeOs;
    return orig.call(this, req, ...a);
  };
  delete require.cache[PLUGIN];
  require(PLUGIN);
  Module._load = orig;
  return { imported, els, project };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // 1) WebSocket
  const home1 = fs.mkdtempSync(path.join(os.tmpdir(), "h1-"));
  const b1 = new Bridge({ port: 39301, mailbox: path.join(home1, "Library/Application Support/AutoEdit/ponte") }).start();
  require("ws"); // garante carregado
  // o plugin usa a porta fixa 39217; para o teste, trocamos no código carregado
  const src = fs.readFileSync(PLUGIN, "utf8");
  fs.writeFileSync("/tmp/ponte_test_main.js", src.replace("const PORT = 39217;", "const PORT = 39301;"));
  const ORIG = PLUGIN;
  module.exports = null;
  const p1 = (() => { const s = require("path"); return null; })();
  // carrega a cópia com a porta de teste
  const load = (opts) => { const real = loadPlugin.toString(); return loadPluginAt("/tmp/ponte_test_main.js", opts); };
  function loadPluginAt(file, opts) { const save = PLUGIN; return loadPluginFile(file, opts); }
  function loadPluginFile(file, opts) {
    const imported = [];
    const el = () => ({ textContent: "", className: "" });
    const els = { dot: el(), status: el(), log: el() };
    global.document = { getElementById: (id) => els[id] };
    global.WebSocket = opts.useWs ? require("ws") : class { constructor() { throw new Error("sem ws"); } };
    const root = { getItems: async () => [], createBinAction: () => ({}) };
    const project = { name: "Meu Projeto.prproj", getRootItem: async () => root,
      importFiles: async (paths) => { imported.push(...paths); return true; },
      getSequences: async () => [{ name: "Minhas férias" }], setActiveSequence: async (s) => { project.active = s.name; return true; },
      lockedAccess: (f) => f(), executeTransaction: () => true };
    const ppro = { Project: { getActiveProject: async () => project }, FolderItem: { cast: () => null } };
    const fakeOs = { homedir: () => opts.home, platform: () => "linux" };
    const orig = Module._load;
    Module._load = function (req, ...a) {
      if (req === "premierepro") return ppro;
      if (req === "uxp") return { storage: {} };
      if (req === "os") return fakeOs;
      return orig.call(this, req, ...a);
    };
    delete require.cache[file];
    require(file);
    Module._load = orig;
    return { imported, els, project };
  }

  const pl1 = load({ useWs: true, home: home1 });
  await wait(800);
  assert.strictEqual(b1.status().mode, "ws", "conectou por WebSocket");
  assert.ok(/Conectado/.test(pl1.els.status.textContent), "painel mostra conectado");
  const info = await b1.request("ping");
  assert.strictEqual(info.project, "Meu Projeto.prproj");
  const r = await b1.request("importXml", { path: "C:\\Videos\\Minhas férias.xml", sequenceName: "Minhas férias" });
  assert.ok(r.ok && r.opened && pl1.imported[0].endsWith(".xml") && pl1.project.active === "Minhas férias");
  await b1.request("importFiles", { paths: ["C:\\Videos\\legendas.srt"] });
  assert.ok(pl1.imported.includes("C:\\Videos\\legendas.srt"));
  let err = null; try { await b1.request("naoExiste"); } catch (e) { err = e.message; }
  assert.ok(/desconhecido/.test(err), "comando desconhecido vira erro");
  console.log("WebSocket ✔ (ping, importXml + abrir sequência, importFiles, erro)");
  b1.stop();

  // 2) Pasta (plano B): sem WebSocket no plugin
  const home2 = fs.mkdtempSync(path.join(os.tmpdir(), "h2-"));
  const mbox = path.join(home2, "Library/Application Support/AutoEdit/ponte");
  const b2 = new Bridge({ port: 39302, mailbox: mbox }).start();
  await wait(600);
  const pl2 = load({ useWs: false, home: home2 });
  await wait(1500);
  assert.strictEqual(b2.status().mode, "pasta", "conectou pela pasta");
  const r2 = await b2.request("importFiles", { paths: ["C:\\x.srt"] });
  assert.ok(r2.ok && pl2.imported.includes("C:\\x.srt"));
  console.log("Pasta ✔ (", b2.status().info.project, ")");
  // programa fecha -> plugin percebe
  b2.stop();
  await wait(4000);
  assert.ok(/Procurando/.test(pl2.els.status.textContent), "plugin percebe que o programa fechou: " + pl2.els.status.textContent);
  console.log("Programa fechado detectado ✔");
  process.exit(0);
})().catch((e) => { console.error("FALHOU:", e); process.exit(1); });
