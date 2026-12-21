// Download do Whisper: progresso, cancelar, retomar (Range), redirecionamento e status/remover.
// Uso: node test/whisper_download_test.js
const http = require("http"), fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
const crypto = require("crypto");
const { download, Whisper, MODELS } = require("../core/whisper.js");

const DATA = crypto.randomBytes(3 * 1024 * 1024 + 123);
let ranges = [];
const server = http.createServer((req, res) => {
  if (req.url === "/redir") { res.writeHead(302, { Location: "/file" }); return res.end(); }
  if (req.url === "/404") { res.writeHead(404); return res.end(); }
  let start = 0;
  const m = /bytes=(\d+)-/.exec(req.headers.range || "");
  if (m) start = Number(m[1]);
  ranges.push(start);
  if (start >= DATA.length) { res.writeHead(416); return res.end(); }
  res.writeHead(m ? 206 : 200, { "Content-Length": DATA.length - start, ...(m ? { "Content-Range": `bytes ${start}-${DATA.length - 1}/${DATA.length}` } : {}) });
  // manda devagar, em pedaços, para dar tempo de cancelar
  let pos = start;
  const tick = () => {
    if (res.destroyed) return;
    if (pos >= DATA.length) return res.end();
    const end = Math.min(DATA.length, pos + 64 * 1024);
    res.write(DATA.subarray(pos, end));
    pos = end;
    setTimeout(tick, 8);
  };
  tick();
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wdl-"));
  const dest = path.join(dir, "model.bin");

  // 1) cancela no meio: .part fica no disco
  const ac = new AbortController();
  let last = null;
  const p1 = download(base + "/redir", dest, (f, got, total, x) => { last = { f, got, total, x }; if (got > 1024 * 1024) ac.abort(); }, { signal: ac.signal });
  await assert.rejects(p1, (e) => e.code === "ABORT");
  const partSize = fs.statSync(dest + ".part").size;
  assert.ok(partSize > 0 && partSize < DATA.length, "parte salva: " + partSize);
  assert.ok(!fs.existsSync(dest));
  assert.ok(last.total === DATA.length && last.f > 0 && last.f < 1, "progresso com total");
  console.log(`✔ cancelou em ${(partSize / 1e6).toFixed(2)} MB, .part ficou`);

  // 2) retoma com Range a partir do .part
  ranges = [];
  let speeds = [];
  await download(base + "/redir", dest, (f, got, total, x) => speeds.push(x.speed));
  assert.ok(ranges[0] === partSize, "pediu Range a partir de " + ranges[0]);
  assert.ok(Buffer.compare(fs.readFileSync(dest), DATA) === 0, "arquivo final idêntico");
  assert.ok(!fs.existsSync(dest + ".part"));
  assert.ok(speeds.some((s) => s > 0), "mediu a velocidade");
  console.log(`✔ retomou do byte ${partSize} e o arquivo final bate`);

  // 3) .part maior que o arquivo (lixo) -> 416 -> recomeça do zero
  fs.writeFileSync(dest + ".part", Buffer.alloc(DATA.length + 10));
  fs.unlinkSync(dest);
  await download(base + "/file", dest);
  assert.ok(Buffer.compare(fs.readFileSync(dest), DATA) === 0);
  console.log("✔ .part estragado: recomeçou do zero");

  // 4) erro HTTP vira mensagem clara
  await assert.rejects(download(base + "/404", path.join(dir, "x.bin")), /404/);
  console.log("✔ erro 404 vira mensagem");

  // 5) status / ensureModel / remover
  const w = new Whisper(path.join(dir, "whisper"));
  const old = { ...MODELS.small };
  MODELS.small.url = base + "/file"; MODELS.small.size = DATA.length;
  let st = w.status();
  assert.ok(!st.models.small.installed && !st.engines.cuda.installed);
  const seen = [];
  await w.ensureModel("small", (f, what, d) => seen.push([what, d.got, d.total]));
  assert.ok(seen.length && seen[0][0] === "modelo" && seen.at(-1)[1] === DATA.length);
  st = w.status();
  assert.ok(st.models.small.installed && st.models.small.bytes === DATA.length);
  w.removeModel("small");
  assert.ok(!w.status().models.small.installed);
  Object.assign(MODELS.small, old);
  console.log("✔ status, ensureModel com detalhes e remover modelo");

  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log("download do whisper ✔");
})().catch((e) => { console.error("✘", e); process.exit(1); });
