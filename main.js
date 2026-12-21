// Processo principal do Electron: janela, diálogos e caminhos.
const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const path = require("path");
const { Bridge } = require("./core/bridge.js");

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

app.whenReady().then(() => {
  bridge = new Bridge({ mailbox: path.join(app.getPath("appData"), "AutoEdit", "ponte") }).start();
  bridge.on("status", (st) => mainWin && !mainWin.isDestroyed() && mainWin.webContents.send("bridge:status", st));
  bridge.on("log", (m) => mainWin && !mainWin.isDestroyed() && mainWin.webContents.send("bridge:log", m));
  createWindow();
});
app.on("window-all-closed", () => app.quit());
