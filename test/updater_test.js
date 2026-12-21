// Atualização pelo GitHub Releases contra um "GitHub falso" local (node test/updater_test.js).
const http = require("http"), fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const assert = require("assert");
const { execFileSync } = require("child_process");
const { Updater, newer, expectedSha, updaterScript, finishPending } = require("../core/updater.js");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ae-upd-"));
const ok = (m) => console.log("✔ " + m);

// zip igual ao do electron-builder (arquivos na raiz)
const src = path.join(tmp, "build");
fs.mkdirSync(path.join(src, "resources", "plugin-ponte"), { recursive: true });
fs.writeFileSync(path.join(src, "AutoEdit.exe"), "MZ fake exe 3.1.0");
fs.writeFileSync(path.join(src, "resources", "app.asar"), "asar 3.1.0");
fs.writeFileSync(path.join(src, "resources", "plugin-ponte", "manifest.json"), '{"version":"2.1.0"}');
const zip = path.join(tmp, "AutoEdit-3.1.0-win.zip");
execFileSync("zip", ["-qr", zip, "."], { cwd: src });
const zipBuf = fs.readFileSync(zip);
const sha = crypto.createHash("sha256").update(zipBuf).digest("hex");

let mode = "ok"; // ok | 404 | badhash | badsize | nodigest | notes | 500
let downloads = 0;
const server = http.createServer((req, res) => {
  const base = `http://127.0.0.1:${server.address().port}`;
  if (req.url === "/repos/dakrooy-commits/autoedit/releases/latest") {
    if (mode === "404") { res.writeHead(404); return res.end('{"message":"Not Found"}'); }
    if (mode === "500") { res.writeHead(500); return res.end("x"); }
    const asset = { name: "AutoEdit-3.1.0-win.zip", size: mode === "badsize" ? zipBuf.length + 7 : zipBuf.length,
      browser_download_url: `${base}/dl/AutoEdit-3.1.0-win.zip` };
    if (mode === "ok" || mode === "badsize") asset.digest = "sha256:" + sha;
    if (mode === "badhash") asset.digest = "sha256:" + "0".repeat(64);
    const body = mode === "notes" ? `Novidades\n\nSHA256: ${sha}` : "Novidades:\n- versões no Premiere";
    const j = { tag_name: "v3.1.0", body, html_url: "https://github.com/dakrooy-commits/autoedit/releases/tag/v3.1.0", published_at: "2026-12-21T10:00:00Z",
      assets: [{ name: "evil.zip", size: 1, browser_download_url: "https://evil.example/x.zip" }, asset] };
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(j));
  }
  if (req.url.startsWith("/dl/")) { downloads++; res.writeHead(200, { "content-length": zipBuf.length }); return res.end(zipBuf); }
  res.writeHead(404); res.end();
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const api = `http://127.0.0.1:${server.address().port}`;
  const install = path.join(tmp, "Programas", "AutoEdit");
  fs.mkdirSync(path.join(install, "resources"), { recursive: true });
  fs.writeFileSync(path.join(install, "AutoEdit.exe"), "old");
  const userData = path.join(tmp, "userdata");
  const mk = () => new Updater({ version: "3.0.1", apiBase: api, installDir: install, userData, platform: "win32" });

  assert.ok(newer("3.1.0", "3.0.1") && newer("v3.0.10", "3.0.9") && !newer("3.0.1", "3.0.1") && !newer("2.9.9", "3.0.0"));
  ok("comparação de versões");

  // 404: repositório ainda não existe -> silencioso
  mode = "404";
  let u = mk(); let c = await u.check();
  assert.deepStrictEqual([c.available, c.latest, c.error], [false, null, undefined]);
  ok("404 (repo não existe) fica quieto");
  mode = "500"; c = await mk().check(); assert.ok(!c.available && /500/.test(c.error)); ok("erro do GitHub vira mensagem");
  c = await new Updater({ version: "3.0.1", apiBase: "http://127.0.0.1:1" }).check(); assert.ok(/conexão/.test(c.error)); ok("sem internet vira mensagem");

  // ok
  mode = "ok"; u = mk(); c = await u.check();
  assert.ok(c.available && c.latest === "3.1.0" && c.canInstall && /versões/.test(c.notes), JSON.stringify(c));
  assert.ok(c.download.startsWith(api), "ignora asset de outro domínio");
  ok("encontrou a 3.1.0 com notas e asset confiável");
  assert.ok(!new Updater({ version: "3.0.1", apiBase: api, installDir: null }).canInstall(), "sem pasta não instala");
  const prog = [];
  const prep = await u.prepare((f, what) => prog.push(what));
  assert.ok(prep.verified && prep.sha256 === sha, "hash conferido");
  assert.strictEqual(fs.readFileSync(path.join(prep.appDir, "AutoEdit.exe"), "utf8"), "MZ fake exe 3.1.0");
  assert.strictEqual(path.dirname(prep.staging), path.dirname(install), "pasta nova fica ao lado (mesmo disco: renomear é instantâneo)");
  assert.ok(!fs.existsSync(prep.zip) && !fs.existsSync(prep.zip + ".baixando"), "zip apagado depois de extrair");
  assert.ok(prog.includes("baixando") && prog.includes("extraindo") && prog.includes("pronto"));
  const script = fs.readFileSync(prep.script, "latin1");
  assert.ok(/^[\x00-\x7f]*$/.test(script), "o .cmd é só ASCII (caminhos com acento vêm por variável)");
  assert.ok(script.includes("\r\n") && script.includes('tasklist /FI "PID eq %AE_PID%"') && script.includes('move "%AE_DIR%" "%AE_BACKUP%"') &&
    script.includes('move "%AE_NEW%" "%AE_DIR%"') && script.includes('start "" "%AE_DIR%\\%AE_EXE%"') && script.includes(":desfaz"));
  ok("baixou, conferiu SHA-256, extraiu ao lado e escreveu o .cmd");

  // simula o que o .cmd faz e a versão nova abrindo
  fs.renameSync(install, prep.backup); fs.renameSync(prep.appDir, install);
  const fin = finishPending(userData, "3.1.0", install);
  assert.ok(fin && fin.ok && fin.from === "3.0.1" && fin.to === "3.1.0");
  assert.ok(!fs.existsSync(prep.backup) && !fs.existsSync(prep.staging) && fs.existsSync(path.join(install, "AutoEdit.exe")));
  assert.strictEqual(finishPending(userData, "3.1.0", install), null, "só avisa uma vez");
  ok("depois de abrir a 3.1.0: limpa a pasta antiga e avisa uma vez");

  // hash e tamanho errados
  for (const m of ["badhash", "badsize"]) {
    mode = m; u = new Updater({ version: "3.0.1", apiBase: api, installDir: install, userData, platform: "win32" }); await u.check();
    let err = null; try { await u.prepare(); } catch (e) { err = e; }
    assert.ok(err && (err.code === "HASH" || err.code === "TAMANHO"), m + ": " + (err && err.message));
    assert.ok(!fs.readdirSync(path.dirname(install)).some((f) => /novo|baixando/.test(f)), "não sobra lixo");
  }
  ok("hash ou tamanho errado: descarta e não sobra nada");

  // hash nas notas da release (sem digest)
  mode = "notes"; u = mk(); await u.check(); const p2 = await u.prepare(); assert.ok(p2.verified); ok("SHA-256 lido das notas da release");
  mode = "nodigest"; u = mk(); await u.check(); const p3 = await u.prepare(); assert.ok(!p3.verified && fs.existsSync(p3.appDir)); ok("sem hash publicado: confere só o tamanho");

  assert.strictEqual(expectedSha({ name: "a.zip" }, `${sha}  a.zip`), sha);
  assert.strictEqual(expectedSha({ name: "a.zip", digest: "sha256:" + sha.toUpperCase() }, ""), sha);
  ok("formatos de hash (digest do GitHub, sha256sum)");

  // já atualizado / sem permissão
  mode = "ok"; u = new Updater({ version: "3.1.0", apiBase: api, installDir: install, userData, platform: "win32" }); c = await u.check();
  assert.ok(!c.available); let e2 = null; try { await u.prepare(); } catch (e) { e2 = e; } assert.strictEqual(e2.code, "ATUAL");
  ok("já na versão nova: nada a fazer");
  if (process.getuid && process.getuid() !== 0) {
    const ro = path.join(tmp, "ro"); fs.mkdirSync(path.join(ro, "AutoEdit"), { recursive: true }); fs.chmodSync(ro, 0o555);
    u = new Updater({ version: "3.0.1", apiBase: api, installDir: path.join(ro, "AutoEdit"), userData, platform: "win32" }); await u.check();
    let e3 = null; try { await u.prepare(); } catch (e) { e3 = e; } assert.strictEqual(e3.code, "PERM"); ok("pasta sem permissão: avisa antes de baixar");
  }
  server.close();
  console.log("ATUALIZADOR OK");
})().catch((e) => { console.error("FALHOU:", e); process.exit(1); });
