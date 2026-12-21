// Atualização pelo GitHub Releases (igual ao Estúdio do canal, mas o AutoEdit vem num .zip).
// Fluxo: consulta releases/latest -> baixa o .zip ao lado da pasta do programa -> confere tamanho e SHA-256
// -> extrai numa pasta nova ao lado -> um .cmd pequeno espera o programa fechar, troca as pastas e abre de novo.
// Não envia nenhum dado do usuário: só um GET público.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");

const DEFAULT_REPO = "dakrooy-commits/autoedit";

// No Electron o fs enxerga "app.asar" como pasta; para apagar/extrair cópias do programa, desliga isso.
function noAsar(fn) {
  const had = process.noAsar;
  process.noAsar = true;
  try { return fn(); } finally { process.noAsar = had; }
}
const rmDir = (d) => noAsar(() => fs.rmSync(d, { recursive: true, force: true }));

const parts = (v) => String(v).replace(/^v/i, "").split(/[.-]/).map((x) => parseInt(x, 10) || 0);
function newer(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

// SHA-256 do arquivo: campo "digest" do GitHub ("sha256:...") ou uma linha nas notas da release.
function expectedSha(asset, body) {
  const d = String((asset && asset.digest) || "");
  if (/^sha256:[a-f0-9]{64}$/i.test(d)) return d.slice(7).toLowerCase();
  const text = String(body || "");
  const name = asset && asset.name ? asset.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : null;
  if (name) {
    const m = new RegExp(`([a-f0-9]{64})\\s+\\*?${name}|${name}[^\\n]*?([a-f0-9]{64})`, "i").exec(text);
    if (m) return (m[1] || m[2]).toLowerCase();
  }
  const m2 = /sha-?256[^a-f0-9\n]{0,20}([a-f0-9]{64})/i.exec(text);
  return m2 ? m2[1].toLowerCase() : null;
}

class Updater {
  /**
   * opts: { version, repo, apiBase, installDir, exeName, userData, fetch, log, platform }
   *  - installDir: pasta onde está o AutoEdit.exe (null = não instala sozinho, ex.: rodando pelo npm start)
   *  - apiBase: https://api.github.com (env AUTOEDIT_UPDATES_API nos testes)
   */
  constructor(opts = {}) {
    this.version = opts.version;
    this.repo = opts.repo || DEFAULT_REPO;
    this.apiBase = (opts.apiBase || "https://api.github.com").replace(/\/+$/, "");
    this.test = !!opts.apiBase && !/^https:\/\/api\.github\.com$/.test(this.apiBase);
    this.installDir = opts.installDir || null;
    this.exeName = opts.exeName || "AutoEdit.exe";
    this.userData = opts.userData || null;
    this.fetch = opts.fetch || globalThis.fetch;
    this.log = opts.log || (() => {});
    this.platform = opts.platform || process.platform;
    this.last = null;
    this.busy = false;
  }

  get url() { return `${this.apiBase}/repos/${this.repo}/releases/latest`; }
  trusted(u) {
    if (this.test) return /^http:\/\/127\.0\.0\.1:\d+\//.test(u);
    return String(u).startsWith(`https://github.com/${this.repo}/releases/download/`);
  }
  canInstall() { return !!this.installDir && this.platform === "win32"; }

  async check() {
    const current = this.version;
    try {
      const r = await this.fetch(this.url, { headers: { accept: "application/vnd.github+json", "user-agent": "autoedit" } });
      if (r.status === 404) return { current, configured: true, latest: null, available: false };
      if (!r.ok) return { current, configured: true, available: false, error: `O GitHub respondeu com erro ${r.status}.` };
      const j = await r.json();
      const latest = String(j.tag_name || "").replace(/^v/i, "");
      const asset = (j.assets || []).find((a) => /\.zip$/i.test(a.name || "") && /win/i.test(a.name || "") && this.trusted(a.browser_download_url || ""))
        || (j.assets || []).find((a) => /\.zip$/i.test(a.name || "") && this.trusted(a.browser_download_url || ""));
      this.last = { latest, asset, body: String(j.body || "") };
      return {
        current, configured: true, latest,
        available: !!latest && newer(latest, current),
        notes: String(j.body || "").slice(0, 4000),
        page: /^https:\/\/github\.com\//.test(j.html_url || "") ? j.html_url : undefined,
        download: asset ? asset.browser_download_url : undefined,
        size: asset ? asset.size : undefined,
        canInstall: !!asset && this.canInstall(),
        date: j.published_at,
      };
    } catch (_) {
      return { current, configured: true, available: false, error: "Sem conexão com o GitHub agora." };
    }
  }

  // Baixa o zip para `dest`, conferindo tamanho e hash. onProgress(0..1).
  async download(asset, dest, onProgress = () => {}) {
    const tmp = dest + ".baixando";
    try {
      const r = await this.fetch(asset.browser_download_url, { headers: { "user-agent": "autoedit", accept: "application/octet-stream" } });
      if (!r.ok || !r.body) throw new Error(`download ${r.status}`);
      const total = asset.size || Number(r.headers.get("content-length")) || 0;
      const hash = crypto.createHash("sha256");
      const out = fs.createWriteStream(tmp);
      let got = 0, shown = -1;
      for await (const chunk of r.body) {
        const b = Buffer.from(chunk);
        hash.update(b); got += b.length;
        if (!out.write(b)) await new Promise((ok) => out.once("drain", ok));
        const pct = total ? Math.floor((got / total) * 100) : 0;
        if (pct !== shown) { shown = pct; onProgress(pct / 100); }
      }
      await new Promise((ok, no) => out.end((e) => (e ? no(e) : ok())));
      if (asset.size && got !== asset.size) throw Object.assign(new Error("tamanho"), { code: "TAMANHO" });
      const want = expectedSha(asset, this.last && this.last.body);
      const have = hash.digest("hex");
      if (want && want !== have) throw Object.assign(new Error("hash"), { code: "HASH" });
      fs.renameSync(tmp, dest);
      return { file: dest, sha256: have, verified: !!want };
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch (_) {}
      throw e;
    }
  }

  // Extrai o zip numa pasta nova e devolve a pasta que tem o .exe (o zip pode ter ou não uma pasta dentro).
  async extract(zipFile, destDir) {
    const extract = require("extract-zip");
    rmDir(destDir);
    fs.mkdirSync(destDir, { recursive: true });
    // Dentro do Electron, o fs trata "app.asar" como pasta: desliga isso enquanto extrai.
    const had = process.noAsar;
    process.noAsar = true;
    try {
      await extract(zipFile, { dir: path.resolve(destDir) });
      const find = (d, depth) => {
        if (fs.existsSync(path.join(d, this.exeName))) return d;
        if (depth <= 0) return null;
        for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) { const r = find(path.join(d, e.name), depth - 1); if (r) return r; }
        return null;
      };
      const appDir = find(destDir, 2);
      if (!appDir) throw Object.assign(new Error(`o zip não tem ${this.exeName}`), { code: "ZIP" });
      if (!fs.existsSync(path.join(appDir, "resources"))) throw Object.assign(new Error("o zip não tem a pasta resources"), { code: "ZIP" });
      return appDir;
    } finally { process.noAsar = had; }
  }

  paths(latest) {
    const dir = path.resolve(this.installDir);
    const parent = path.dirname(dir);
    const base = path.basename(dir);
    return {
      dir, parent, base,
      // o zip vai para a pasta de dados (na raiz C:\ um usuário comum não cria arquivos, só pastas)
      zip: path.join(this.userData || parent, `${base}-${latest}.zip`),
      staging: path.join(parent, `${base}-${latest}-novo`),
      backup: path.join(parent, `${base}-antigo-${this.version}`),
      script: path.join(this.userData || parent, "atualizar-autoedit.cmd"),
      logFile: path.join(this.userData || parent, "atualizacao.log"),
      marker: path.join(this.userData || parent, "atualizacao.json"),
    };
  }

  // Baixa, confere, extrai e prepara o .cmd. Não fecha o programa: quem chama decide (launch()).
  async prepare(onProgress = () => {}) {
    const L = this.last;
    if (!this.canInstall() || !L || !L.asset) throw Object.assign(new Error("Não dá para atualizar sozinho daqui."), { code: "MANUAL" });
    if (!newer(L.latest, this.version)) throw Object.assign(new Error("Já está na versão mais nova."), { code: "ATUAL" });
    if (this.busy) throw Object.assign(new Error("A atualização já está em andamento."), { code: "BUSY" });
    this.busy = true;
    const P = this.paths(L.latest);
    try {
      // confere antes de baixar se dá para criar a pasta nova ao lado do programa
      try { fs.mkdirSync(P.staging, { recursive: true }); fs.mkdirSync(path.dirname(P.zip), { recursive: true }); }
      catch (e) { throw Object.assign(new Error("Sem permissão para criar " + P.staging), { code: "PERM" }); }
      onProgress(0, "baixando");
      const dl = await this.download(L.asset, P.zip, (f) => onProgress(f * 0.85, "baixando"));
      onProgress(0.88, "extraindo");
      const appDir = await this.extract(P.zip, P.staging);
      try { fs.rmSync(P.zip, { force: true }); } catch (_) {}
      fs.mkdirSync(path.dirname(P.script), { recursive: true });
      fs.writeFileSync(P.script, updaterScript(), "ascii");
      fs.writeFileSync(P.marker, JSON.stringify({ from: this.version, to: L.latest, staging: P.staging, appDir, backup: P.backup, dir: P.dir, at: Date.now() }));
      onProgress(1, "pronto");
      return { ...P, appDir, latest: L.latest, sha256: dl.sha256, verified: dl.verified };
    } catch (e) {
      try { fs.rmSync(P.zip + ".baixando", { force: true }); } catch (_) {}
      try { rmDir(P.staging); } catch (_) {}
      throw e;
    } finally { this.busy = false; }
  }

  // Dispara o .cmd destacado. Ele espera este processo (pid) fechar antes de mexer nas pastas.
  launch(prep, pid = process.pid) {
    const env = {
      ...process.env,
      AE_PID: String(pid), AE_DIR: prep.dir, AE_NEW: prep.appDir, AE_STAGING: prep.staging, AE_BACKUP: prep.backup,
      AE_EXE: this.exeName, AE_LOG: prep.logFile,
    };
    const comspec = process.env.ComSpec || "cmd.exe";
    const child = spawn(comspec, ["/d", "/s", "/c", `"${prep.script}"`], {
      detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true, env, cwd: path.dirname(prep.script),
    });
    child.unref();
    return child.pid;
  }
}

// Depois que a versão nova abre: lê o resultado da troca e limpa a pasta antiga.
function finishPending(userData, currentVersion, installDir) {
  const marker = path.join(userData, "atualizacao.json");
  const logFile = path.join(userData, "atualizacao.log");
  if (!fs.existsSync(marker)) return null;
  let m = null;
  try { m = JSON.parse(fs.readFileSync(marker, "utf8")); } catch (_) {}
  const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "";
  const ok = !!m && m.to === currentVersion;
  const res = { ok, from: m && m.from, to: m && m.to, log: log.slice(-2000) };
  if (ok) {
    // a pasta antiga fica como backup até a nova abrir; agora pode sair
    const dirs = [m.backup, m.staging];
    if (m.dir) {
      // backups com sufixo (quando a pasta antiga ainda estava presa)
      const parent = path.dirname(m.dir), base = path.basename(m.dir);
      try { for (const e of fs.readdirSync(parent)) if (e.startsWith(base + "-antigo-")) dirs.push(path.join(parent, e)); } catch (_) {}
    }
    for (const d of dirs) {
      if (!d || (installDir && path.resolve(d) === path.resolve(installDir))) continue;
      try { rmDir(d); } catch (_) {}
    }
  } else if (m && Date.now() - (m.at || 0) < 10 * 60 * 1000 && !/FALHOU/.test(log)) {
    return null; // ainda pode estar no meio da troca
  }
  try { fs.rmSync(marker, { force: true }); } catch (_) {}
  try { fs.rmSync(logFile, { force: true }); } catch (_) {}
  return res;
}

// .cmd só com ASCII: os caminhos chegam por variáveis de ambiente (o cmd lida bem com acentos
// nelas, ex.: C:\Users\João), então não dependemos da página de código do arquivo.
function updaterScript() {
  return [
    "@echo off",
    "setlocal EnableExtensions",
    "rem AutoEdit: troca a pasta do programa pela versao nova depois que ele fechar.",
    'cd /d "%TEMP%"',
    'echo [%DATE% %TIME%] inicio >> "%AE_LOG%"',
    "set /a N=0",
    ":espera",
    'tasklist /FI "PID eq %AE_PID%" /NH 2>nul | find "%AE_PID%" >nul',
    "if errorlevel 1 goto fechou",
    "set /a N+=1",
    "if %N% GEQ 120 goto falhou_espera",
    "ping -n 2 127.0.0.1 >nul",
    "goto espera",
    ":fechou",
    "rem processos filhos (GPU, crashpad) podem segurar arquivos por alguns segundos",
    "ping -n 3 127.0.0.1 >nul",
    'if exist "%AE_BACKUP%" rd /s /q "%AE_BACKUP%" 2>nul',
    'if exist "%AE_BACKUP%" set "AE_BACKUP=%AE_BACKUP%-%RANDOM%"',
    "set /a N=0",
    ":renomeia",
    'move "%AE_DIR%" "%AE_BACKUP%" >nul 2>&1',
    "if not errorlevel 1 goto trocou",
    "set /a N+=1",
    'echo [%DATE% %TIME%] pasta em uso, tentativa %N% >> "%AE_LOG%"',
    "if %N% GEQ 30 goto falhou_pasta",
    "ping -n 3 127.0.0.1 >nul",
    "goto renomeia",
    ":trocou",
    'move "%AE_NEW%" "%AE_DIR%" >nul 2>&1',
    "if errorlevel 1 goto desfaz",
    'if exist "%AE_STAGING%" rd /s /q "%AE_STAGING%" 2>nul',
    'echo [%DATE% %TIME%] OK >> "%AE_LOG%"',
    'start "" "%AE_DIR%\\%AE_EXE%"',
    "exit /b 0",
    ":desfaz",
    'echo [%DATE% %TIME%] FALHOU ao mover a versao nova, voltando >> "%AE_LOG%"',
    'move "%AE_BACKUP%" "%AE_DIR%" >nul 2>&1',
    'start "" "%AE_DIR%\\%AE_EXE%"',
    "exit /b 1",
    ":falhou_pasta",
    'echo [%DATE% %TIME%] FALHOU: a pasta do programa continua em uso >> "%AE_LOG%"',
    'start "" "%AE_DIR%\\%AE_EXE%"',
    "exit /b 1",
    ":falhou_espera",
    'echo [%DATE% %TIME%] FALHOU: o programa nao fechou >> "%AE_LOG%"',
    "exit /b 1",
    "",
  ].join("\r\n");
}

module.exports = { Updater, newer, expectedSha, updaterScript, finishPending, DEFAULT_REPO };
