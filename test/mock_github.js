// GitHub falso para os autotestes: node test/mock_github.js <zip> <versão> <arquivo-da-porta>
const http = require("http"), fs = require("fs"), crypto = require("crypto");
const [zip, version, portFile] = process.argv.slice(2);
const buf = fs.readFileSync(zip);
const sha = crypto.createHash("sha256").update(buf).digest("hex");
const s = http.createServer((req, res) => {
  const base = `http://127.0.0.1:${s.address().port}`;
  if (/\/releases\/latest$/.test(req.url)) {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ tag_name: "v" + version, published_at: new Date().toISOString(), html_url: "https://github.com/dakrooy-commits/autoedit/releases/tag/v" + version,
      body: `## Novidades\n- Sequência atualizada (v2, v3…) em vez de criar outra\n- Pasta vigiada: transcreve enquanto você grava\n- Botão Atualizar\n\nSHA256: ${sha}`,
      assets: [{ name: `AutoEdit-${version}-win.zip`, size: buf.length, digest: "sha256:" + sha, browser_download_url: `${base}/dl/AutoEdit-${version}-win.zip` }] }));
  }
  if (req.url.startsWith("/dl/")) { res.writeHead(200, { "content-length": buf.length }); return res.end(buf); }
  res.writeHead(404); res.end();
});
s.listen(0, "127.0.0.1", () => fs.writeFileSync(portFile, String(s.address().port)));
setTimeout(() => process.exit(0), 300000);
