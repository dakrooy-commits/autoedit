// Processo principal do Electron: janela, diálogos e caminhos.
const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const path = require("path");
const { Bridge } = require("./core/bridge.js");
const estudio = require("./core/estudio.js");

let bridge = null;
let mainWin = null;
function resourcesFile(name) {
  return app.isPackaged ? path.join(process.resourcesPath, name) : path.join(__dirname, "build-res", name);
}

function assetsDir() {
  const dev = path.join(__dirname, "assets");
  return app.isPackaged ? dev.replace("app.asar", "app.asar.unpacked") : dev;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1500, height: 920, minWidth: 1100, minHeight: 700,
    backgroundColor: "#2b282f", title: "AutoEdit", icon: path.join(__dirname, "renderer", "img", "mascote.png"),
    webPreferences: { nodeIntegration: true, contextIsolation: false, webSecurity: false, backgroundThrottling: false },
  });
  win.setMenuBarVisibility(false);
  mainWin = win;
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  win.on("close", (e) => {
    // pede para o renderer salvar antes de fechar
    if (!win.__closing) { e.preventDefault(); win.__closing = true; win.webContents.send("app:before-close"); setTimeout(() => win.destroy(), 1500); }
  });
  if (process.env.AUTOEDIT_SCREENSHOT) {
    win.webContents.once("did-finish-load", () => setTimeout(async () => {
      const img = await win.webContents.capturePage();
      require("fs").writeFileSync(process.env.AUTOEDIT_SCREENSHOT, img.toPNG());
      app.exit(0);
    }, Number(process.env.AUTOEDIT_SCREENSHOT_DELAY || 4000)));
  }
}

ipcMain.handle("dialog:open", (e, opts) => dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), opts));
ipcMain.handle("dialog:save", (e, opts) => dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), opts));
ipcMain.handle("dialog:confirm", async (e, message) => {
  const r = await dialog.showMessageBox(BrowserWindow.fromWebContents(e.sender), { type: "question", buttons: ["Sim", "Cancelar"], defaultId: 0, cancelId: 1, message });
  return r.response === 0;
});
ipcMain.handle("app:paths", () => ({
  userData: app.getPath("userData"), documents: app.getPath("documents"), assets: assetsDir(), version: app.getVersion(),
}));
ipcMain.handle("shell:show", (e, p) => shell.showItemInFolder(p));
// autoteste: tira foto da janela numa tela específica (só existe com AUTOEDIT_SELFTEST)
if (process.env.AUTOEDIT_SELFTEST) ipcMain.handle("selftest:shot", async (e, file) => {
  const img = await BrowserWindow.fromWebContents(e.sender).webContents.capturePage();
  require("fs").writeFileSync(file, img.toPNG());
  return file;
});
ipcMain.on("app:closed-ok", (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.destroy(); });

// ---- ponte com o Premiere
ipcMain.handle("bridge:status", () => (bridge ? bridge.status() : { connected: false }));
ipcMain.handle("bridge:request", async (e, cmd, args, timeout) => {
  if (!bridge) throw new Error("ponte desligada");
  return bridge.request(cmd, args, timeout);
});
// Plugin: copia para uma pasta fixa (Documentos\AutoEdit\plugin-ponte) e o UXP Developer Tool carrega de lá.
function pluginDir() {
  const fs = require("fs");
  const dest = path.join(app.getPath("documents"), "AutoEdit", "plugin-ponte");
  const src = resourcesFile("plugin-ponte");
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(dest, f));
  return dest;
}
ipcMain.handle("plugin:prepare", () => { const d = pluginDir(); return { dir: d, manifest: path.join(d, "manifest.json") }; });
ipcMain.handle("plugin:folder", () => shell.openPath(pluginDir()));

// ---- ponte com o Estúdio do canal (PONTE-DAKROOY.md)
let ponte = null;
let ponteFila = [], ponteRendererPronto = false; // pedidos que chegaram antes da tela abrir
function ponteFocar() {
  if (!mainWin || mainWin.isDestroyed()) return;
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  // o Windows não deixa roubar o foco: fica por cima por um instante
  mainWin.setAlwaysOnTop(true); mainWin.focus(); setTimeout(() => mainWin && !mainWin.isDestroyed() && mainWin.setAlwaysOnTop(false), 300);
}
function ponteReceber(p) {
  if (p.acao === "abrirPost") ponteFocar();
  if (ponteRendererPronto && mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("ponte:pedido", p);
  else ponteFila.push(p);
}
function ponteStart() {
  ponte = new estudio.PonteAutoEdit({
    dir: estudio.ponteDir(app.getPath("appData")),
    videosRoot: path.join(app.getPath("documents"), "AutoEdit"),
    version: app.getVersion(),
    exe: process.execPath,
    args: app.isPackaged ? null : [__dirname],
  });
  try { ponte.start(ponteReceber); } catch (e) { console.error("ponte do Estúdio:", e.message); }
}
ipcMain.handle("ponte:pronto", () => { ponteRendererPronto = true; const f = ponteFila; ponteFila = []; return f; });
ipcMain.handle("ponte:estado", () => ({ dir: ponte && ponte.dir, estudio: ponte ? ponte.estudio() : { ok: false, posts: [] }, videos: ponte ? ponte.videos() : [] }));
ipcMain.handle("ponte:publicar", () => { if (ponte) { ponte.publicar(); ponte.sincronizarRoteiros(); } return true; });
ipcMain.handle("ponte:pedir", (e, acao, dados) => (ponte ? ponte.pedir(acao, dados) : null));
ipcMain.handle("ponte:abrirEstudio", () => {
  const est = ponte && ponte.estudio();
  if (!est || !est.ok) return false;
  if (est.online) return true;
  if (!est.exe || !require("fs").existsSync(est.exe)) return false;
  require("child_process").spawn(est.exe, est.args || [], { detached: true, stdio: "ignore" }).unref();
  return true;
});
if (process.env.AUTOEDIT_SELFTEST) ipcMain.handle("test:capture", async (e, file) => { require("fs").writeFileSync(file, (await e.sender.capturePage()).toPNG()); return file; });
// dois cliques no atalho (ou o Estúdio abrindo o AutoEdit) só traz a janela que já está aberta
let ponteSegunda = false;
if (!process.env.AUTOEDIT_SELFTEST && !process.env.AUTOEDIT_SCREENSHOT) {
  if (!app.requestSingleInstanceLock()) { ponteSegunda = true; app.quit(); }
  else app.on("second-instance", () => ponteFocar());
}

app.whenReady().then(() => {
  if (ponteSegunda) return;
  ponteStart();
  bridge = new Bridge({ mailbox: path.join(app.getPath("appData"), "AutoEdit", "ponte") }).start();
  bridge.on("status", (st) => mainWin && !mainWin.isDestroyed() && mainWin.webContents.send("bridge:status", st));
  bridge.on("log", (m) => mainWin && !mainWin.isDestroyed() && mainWin.webContents.send("bridge:log", m));
  createWindow();
});
app.on("window-all-closed", () => app.quit());
