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
// autotestes: foto da janela
if (process.env.AUTOEDIT_SELFTEST) ipcMain.handle("test:capture", async (e, file) => { const img = await e.sender.capturePage(); require("fs").writeFileSync(file, img.toPNG()); return true; });
ipcMain.on("app:closed-ok", (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.destroy(); });

// ---- ponte com o Premiere
ipcMain.handle("bridge:status", () => (bridge ? bridge.status() : { connected: false }));
ipcMain.handle("bridge:request", async (e, cmd, args, timeout) => {
  if (!bridge) throw new Error("ponte desligada");
  return bridge.request(cmd, args, timeout);
});
// Plugin: copia para uma pasta fixa (Documentos\AutoEdit\plugin-ponte) e o UXP Developer Tool carrega de lá.
// (premiere) só reescreve o que mudou e informa a versão empacotada.
let pluginSync = null;
function pluginDir() {
  const { syncPlugin } = require("./core/pluginsync.js");
  pluginSync = syncPlugin(resourcesFile("plugin-ponte"), path.join(app.getPath("documents"), "AutoEdit", "plugin-ponte"));
  return pluginSync.dir;
}
ipcMain.handle("plugin:prepare", () => { const d = pluginDir(); return { dir: d, manifest: path.join(d, "manifest.json"), version: pluginSync.version }; });
ipcMain.handle("plugin:folder", () => shell.openPath(pluginDir()));

// ---- atualização pelo GitHub Releases (premiere)
let updater = null, lastUpdate = null;
function setupUpdater() {
  const { Updater, finishPending } = require("./core/updater.js");
  const pkg = require("./package.json");
  const installDir = process.env.AUTOEDIT_UPDATE_INSTALLDIR || (app.isPackaged && process.platform === "win32" ? path.dirname(process.execPath) : null);
  updater = new Updater({
    version: app.getVersion(), repo: (pkg.updates && pkg.updates.repo) || undefined, apiBase: process.env.AUTOEDIT_UPDATES_API || undefined,
    installDir, exeName: app.isPackaged ? path.basename(process.execPath) : "AutoEdit.exe", userData: app.getPath("userData"),
    platform: process.env.AUTOEDIT_UPDATE_INSTALLDIR ? "win32" : process.platform,
  });
  let done = null;
  try { done = finishPending(app.getPath("userData"), app.getVersion(), installDir); } catch (_) {}
  const send = (ch, x) => mainWin && !mainWin.isDestroyed() && mainWin.webContents.send(ch, x);
  const check = async () => { lastUpdate = await updater.check(); send("update:info", lastUpdate); return lastUpdate; };
  ipcMain.handle("update:check", () => check());
  ipcMain.handle("update:last", () => ({ info: lastUpdate, done }));
  ipcMain.handle("update:install", async () => {
    try {
      const prep = await updater.prepare((f, what) => send("update:progress", { f, what }));
      if (process.env.AUTOEDIT_UPDATE_NO_LAUNCH) return { ok: true, prep };
      updater.launch(prep);
      setTimeout(() => { if (mainWin && !mainWin.isDestroyed()) mainWin.close(); else app.quit(); }, 300);
      return { ok: true };
    } catch (e) {
      const c = e.code;
      const error = c === "TAMANHO" || c === "HASH" ? "O arquivo baixado veio diferente do publicado e foi descartado. Tente de novo."
        : c === "PERM" || /EACCES|EPERM/.test(e.code || "") ? "Sem permissão na pasta do programa. Baixe pelo navegador e descompacte por cima."
        : c === "ZIP" ? "O arquivo da versão nova veio incompleto (" + e.message + "). Tente de novo mais tarde."
        : c === "MANUAL" ? "Daqui não dá para atualizar sozinho. Baixe pelo navegador."
        : c === "ATUAL" || c === "BUSY" ? e.message
        : "O download falhou. Confira a internet e tente de novo. (" + e.message + ")";
      return { ok: false, error };
    }
  });
  if (!process.env.AUTOEDIT_NO_UPDATES) {
    setTimeout(check, Number(process.env.AUTOEDIT_UPDATE_DELAY || 8000));
    setInterval(check, 6 * 3600 * 1000);
  }
}

app.whenReady().then(() => {
  bridge = new Bridge({ port: Number(process.env.AUTOEDIT_PORT) || undefined, mailbox: path.join(app.getPath("appData"), "AutoEdit", "ponte") }).start();
  try { pluginDir(); } catch (_) {} // (premiere) deixa o plugin da pasta Documentos sempre na versão deste programa
  setupUpdater();
  bridge.on("status", (st) => mainWin && !mainWin.isDestroyed() && mainWin.webContents.send("bridge:status", st));
  bridge.on("log", (m) => mainWin && !mainWin.isDestroyed() && mainWin.webContents.send("bridge:log", m));
  createWindow();
});
app.on("window-all-closed", () => app.quit());
