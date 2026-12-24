// Ponte com o Estúdio do canal (core/estudio.js), numa pasta temporária. Uso: node test/estudio_test.js
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ponte-ae-"));
process.env.DAKROOY_PONTE = path.join(tmp, "ponte");
const est = require("../core/estudio.js");
let n = 0;
const ok = (m) => { n++; console.log("✔", m); };
const dir = est.ponteDir("/nao/usado");
assert.strictEqual(dir, process.env.DAKROOY_PONTE); ok("DAKROOY_PONTE troca a pasta");
delete process.env.DAKROOY_PONTE;
assert.strictEqual(est.ponteDir("C:/AppData"), path.join("C:/AppData", "dakrooy", "ponte"));
process.env.DAKROOY_PONTE = dir; ok("pasta padrão em appData/dakrooy/ponte");

// gravação atômica: nada de .tmp sobrando
est.writeJsonAtomic(path.join(dir, "x.json"), { a: 1 });
est.writeJsonAtomic(path.join(dir, "x.json"), { a: 2 });
assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, "x.json"), "utf8")), { a: 2 });
assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith(".tmp"))); ok("gravação atômica");

// leitor guarda a última cópia boa
const f = path.join(dir, "estudio.json");
const read = est.jsonReader(f);
assert.strictEqual(read(), null);
fs.writeFileSync(f, JSON.stringify({ posts: [{ id: "a" }] }));
assert.strictEqual(read().posts[0].id, "a");
fs.writeFileSync(f, "{quebrado"); fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
assert.strictEqual(read().posts[0].id, "a"); ok("arquivo quebrado não apaga a última cópia boa");

// vídeos salvos
const videos = path.join(tmp, "Documentos", "AutoEdit");
const mk = (name, v) => { fs.mkdirSync(path.join(videos, name), { recursive: true }); fs.writeFileSync(path.join(videos, name, "estado.json"), JSON.stringify(v)); return path.join(videos, name); };
fs.mkdirSync(path.join(videos, "plugin-ponte"), { recursive: true }); // pasta sem estado.json é ignorada
const d1 = mk("Minhas férias 2026-12-20", {
  name: "Minhas férias", postId: "p1", updatedAt: Date.parse("2026-12-20T10:00:00Z"),
  done: { entender: true, decupar: true, montagem: true, legendas: false }, stepErr: { legendas: "sem sequência" },
  montage: { total: 612.43 }, publish: null,
});
mk("Outro 2026-12-19", { name: "Outro", updatedAt: Date.parse("2026-12-19T10:00:00Z"), done: {} });
fs.writeFileSync(path.join(videos, "lixo.txt"), "x");
const scan = est.videoScanner(videos);
const vs = scan();
assert.strictEqual(vs.length, 2);
assert.strictEqual(vs[0].id, "Minhas férias 2026-12-20");
assert.deepStrictEqual(vs[0].steps, { entender: "feito", decupar: "feito", montagem: "feito", blocos: "pendente", legendas: "erro", publicacao: "pendente" });
assert.strictEqual(vs[0].progress, 0.5);
assert.strictEqual(vs[0].durationFinal, 612.4);
assert.strictEqual(vs[0].postId, "p1");
assert.strictEqual(vs[1].postId, null); ok("estado.json vira item de autoedit.json (etapas, progresso, duração)");

// publicação vira texto de capítulos
const r = est.videoResumo(d1, { name: "x", done: { publicacao: true }, publish: { titulos: ["A", "B"], descricao: "desc", capitulos: [{ tempo: "0:00", titulo: "Intro" }, { tempo: "1:10", titulo: "Meio" }] } });
assert.deepStrictEqual(r.publicacao, { titulos: ["A", "B"], descricao: "desc", capitulos: "0:00 Intro\n1:10 Meio" }); ok("publicação com capítulos em texto");

// PonteAutoEdit: autoedit.json, estudio.json, roteiro.txt
const p = new est.PonteAutoEdit({ dir, videosRoot: videos, version: "3.1.0", exe: "C:/AutoEdit/AutoEdit.exe" });
const j = p.publicar();
const disk = JSON.parse(fs.readFileSync(path.join(dir, "autoedit.json"), "utf8"));
assert.strictEqual(disk.app, "autoedit"); assert.strictEqual(disk.version, "3.1.0"); assert.strictEqual(disk.exe, "C:/AutoEdit/AutoEdit.exe");
assert.strictEqual(disk.videos.length, 2); assert.ok(!("dir" in disk.videos[0]), "não vaza o caminho da pasta");
assert.ok(est.isOnline(j.updatedAt)); ok("autoedit.json com exe, versão e vídeos");

assert.strictEqual(p.estudio().ok, false); // estudio.json quebrado e nenhuma cópia boa ainda
est.writeJsonAtomic(f, { app: "estudio", version: "2.2.0", updatedAt: new Date(Date.now() - 60000).toISOString(), exe: "C:/E/E.exe",
  posts: [{ id: "p2", title: "Agendado", stage: "agendado", date: "2026-12-30" }, { id: "p1", title: "Férias", stage: "fazendo", roteiro: "Na época da escola..." }, { id: "p3", title: "Velho", stage: "publicado" }] });
const e = p.estudio();
assert.ok(e.ok && !e.online, "heartbeat de 1 min atrás = fechado");
assert.deepStrictEqual(est.ordenarPosts(e.posts).map((x) => x.id), ["p1", "p2", "p3"]); ok("lê estudio.json e ordena fazendo/agendado primeiro");

assert.strictEqual(p.sincronizarRoteiros(), 1);
assert.strictEqual(fs.readFileSync(path.join(d1, "roteiro.txt"), "utf8"), "Na época da escola...");
assert.strictEqual(p.sincronizarRoteiros(), 0, "não regrava se não mudou"); ok("roteiro.txt na pasta do vídeo ligado");
assert.strictEqual(est.salvarRoteiro(d1, "   "), false); ok("roteiro vazio não apaga o roteiro.txt");

// pedidos
const name = est.escreverPedido(dir, "autoedit", "abrirPost", { postId: "p1" });
est.escreverPedido(dir, "estudio", "atualizarPost", { postId: "p1" });
fs.writeFileSync(path.join(dir, "pedidos", "0-quebrado-autoedit.json"), "{");
assert.ok(name.endsWith("-autoedit.json"));
const got = est.lerPedidos(dir, "autoedit");
assert.strictEqual(got.length, 1); assert.strictEqual(got[0].acao, "abrirPost"); assert.strictEqual(got[0].dados.postId, "p1");
assert.ok(!fs.existsSync(path.join(dir, "pedidos", name)), "pedido lido é apagado");
assert.ok(fs.existsSync(path.join(dir, "pedidos", "0-quebrado-autoedit.json")), "quebrado novo fica (pode estar sendo escrito)");
assert.strictEqual(est.lerPedidos(dir, "estudio").length, 1); ok("pedidos: cada lado só lê os seus e apaga depois");

(async () => {
  const seen = [];
  p.start((x) => seen.push(x), { heartbeatMs: 100 });
  const t0 = JSON.parse(fs.readFileSync(path.join(dir, "autoedit.json"), "utf8")).updatedAt;
  est.escreverPedido(dir, "autoedit", "abrirPost", { postId: "p2", title: "Agendado" });
  await new Promise((r) => setTimeout(r, 1300));
  p.stop();
  assert.strictEqual(seen.length, 1); assert.strictEqual(seen[0].dados.postId, "p2");
  const t1 = JSON.parse(fs.readFileSync(path.join(dir, "autoedit.json"), "utf8")).updatedAt;
  assert.ok(t1 > t0, "heartbeat renova updatedAt"); ok("start(): heartbeat e vigia de pedidos");
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\nestudio_test: ${n} ok`);
})().catch((e) => { console.error(e); process.exit(1); });
