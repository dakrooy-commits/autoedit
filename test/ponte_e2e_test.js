// Ponta a ponta: o lado do AutoEdit (core/estudio.js) e o do Estúdio (electron/ponte.cjs) na MESMA pasta temporária.
// Uso: node test/ponte_e2e_test.js [caminho do repositório do Estúdio]   (padrão: /home/claude/dakrooystudio)
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const repo = process.argv[2] || process.env.ESTUDIO_REPO || "/home/claude/dakrooystudio";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ponte-e2e-"));
process.env.DAKROOY_PONTE = path.join(tmp, "ponte");
const ae = require("../core/estudio.js");
const es = require(path.join(repo, "electron", "ponte.cjs"));
const dir = ae.ponteDir("x");
assert.strictEqual(es.ponteDir("y"), dir);
let n = 0; const ok = (m) => { n++; console.log("✔", m); };

// 1. o Estúdio publica as postagens; o AutoEdit lê
const ROT = "Na época da escola eu contava os dias.";
const posts = [
  { id: "p1", title: "Minhas férias", stage: "fazendo", format: "longo", notes: ROT + "\n\n## Publicação\n\nvelha", tema: "vlog", updatedAt: "2026-12-20" },
  { id: "p2", title: "Agendado", stage: "agendado", format: "longo", notes: "", tema: "", date: "2026-12-30T21:00:00Z", updatedAt: "2026-12-19" },
  { id: "p3", title: "Ideia", stage: "ideia", format: "", notes: "", tema: "", updatedAt: "2026-12-18" },
];
es.escreverEstudio(dir, posts, { version: "2.2.0", exe: "/opt/estudio" });
const videos = path.join(tmp, "Documentos", "AutoEdit");
const lado = new ae.PonteAutoEdit({ dir, videosRoot: videos, version: "3.1.0", exe: "/opt/autoedit" });
const e = lado.estudio();
assert.ok(e.ok && e.online && e.exe === "/opt/estudio");
assert.deepStrictEqual(ae.ordenarPosts(e.posts).map((p) => p.id), ["p1", "p2", "p3"]);
assert.strictEqual(lado.post("p1").roteiro, ROT, "roteiro chega sem a seção Publicação");
ok("Estúdio → estudio.json → AutoEdit lê os posts e o roteiro");

// 2. o AutoEdit edita um vídeo ligado ao p1; o Estúdio vê o progresso
const vdir = path.join(videos, "Minhas férias 2026-12-21");
fs.mkdirSync(vdir, { recursive: true });
const estado = { name: "Minhas férias", postId: "p1", updatedAt: Date.now(), done: { entender: true, decupar: true }, stepErr: { montagem: "Premiere fechado" } };
fs.writeFileSync(path.join(vdir, "estado.json"), JSON.stringify(estado));
lado.publicar(); lado.sincronizarRoteiros();
assert.strictEqual(fs.readFileSync(path.join(vdir, "roteiro.txt"), "utf8"), ROT);
const leitor = es.jsonReader(path.join(dir, "autoedit.json"));
let a = es.lerAutoedit(leitor);
assert.ok(a.instalado && a.online && a.exe === "/opt/autoedit");
assert.strictEqual(a.videos[0].postId, "p1");
assert.deepStrictEqual(a.videos[0].steps, { entender: "feito", decupar: "feito", montagem: "erro", blocos: "pendente", legendas: "pendente", publicacao: "pendente" });
assert.strictEqual(a.videos[0].progress, 0.33);
ok("AutoEdit → autoedit.json → Estúdio vê 2 de 6 etapas e o erro na Montagem");

estado.done = { entender: true, decupar: true, montagem: true, blocos: true, legendas: true, publicacao: true }; estado.stepErr = {};
estado.montage = { total: 612.4 }; estado.publish = { titulos: ["T1", "T2"], descricao: "Desc", capitulos: [{ tempo: "0:00", titulo: "Intro" }, { tempo: "1:30", titulo: "Meio" }] };
fs.writeFileSync(path.join(vdir, "estado.json"), JSON.stringify(estado));
fs.utimesSync(path.join(vdir, "estado.json"), new Date(), new Date(Date.now() + 2000));
lado.publicar();
fs.utimesSync(path.join(dir, "autoedit.json"), new Date(), new Date(Date.now() + 2000));
a = es.lerAutoedit(leitor);
assert.strictEqual(a.videos[0].progress, 1); assert.strictEqual(a.videos[0].durationFinal, 612.4);
assert.strictEqual(a.videos[0].publicacao.capitulos, "0:00 Intro\n1:30 Meio");
ok("progresso completo, duração final e publicação chegam no Estúdio");

// 3. pedido atualizarPost: AutoEdit → Estúdio
lado.pedir("atualizarPost", { postId: "p1", titulo: "T1", titulos: ["T1", "T2"], descricao: "Desc", capitulos: "0:00 Intro\n1:30 Meio" });
const ps = es.listarPedidos(dir, "estudio");
assert.strictEqual(ps.length, 1);
assert.deepStrictEqual(es.validarAtualizar(ps[0].dados), { postId: "p1", titulos: ["T1", "T2"], descricao: "Desc", capitulos: "0:00 Intro\n1:30 Meio" });
assert.ok(es.apagarPedido(dir, "estudio", ps[0].arquivo));
assert.strictEqual(fs.readdirSync(path.join(dir, "pedidos")).length, 0);
ok("atualizarPost vai do AutoEdit para o Estúdio e é apagado depois");

// 4. pedido abrirPost: Estúdio → AutoEdit (aberto: não abre outro programa)
let spawned = 0;
const r = es.abrirNoAutoEdit(dir, { id: "p1", title: "Minhas férias", notes: ROT + "\nNovo." }, es.lerAutoedit(leitor), { spawnFn: () => { spawned++; return { unref() {} }; } });
assert.deepStrictEqual(r, { ok: true, abriu: false }); assert.strictEqual(spawned, 0);
(async () => {
  const got = [];
  lado.start((p) => got.push(p), { heartbeatMs: 200 });
  await new Promise((res) => setTimeout(res, 1200));
  assert.strictEqual(got.length, 1);
  assert.deepStrictEqual(got[0].dados, { postId: "p1", title: "Minhas férias", roteiro: ROT + "\nNovo." });
  assert.ok(!fs.readdirSync(path.join(dir, "pedidos")).length, "pedido consumido");
  ok("abrirPost vai do Estúdio para o AutoEdit (vigia de pedidos) e é consumido");

  // 5. AutoEdit fechado (heartbeat velho): o Estúdio abre o programa
  lado.stop();
  const j = JSON.parse(fs.readFileSync(path.join(dir, "autoedit.json"), "utf8"));
  j.updatedAt = new Date(Date.now() - 30000).toISOString(); j.exe = process.execPath;
  fs.writeFileSync(path.join(dir, "autoedit.json"), JSON.stringify(j)); fs.utimesSync(path.join(dir, "autoedit.json"), new Date(), new Date(Date.now() + 9000));
  const st = es.lerAutoedit(leitor);
  assert.strictEqual(st.online, false);
  const r2 = es.abrirNoAutoEdit(dir, { id: "p2", title: "Agendado", notes: "" }, st, { spawnFn: (exe) => { spawned++; assert.strictEqual(exe, process.execPath); return { unref() {} }; }, plataforma: "linux" });
  assert.deepStrictEqual(r2, { ok: true, abriu: true }); assert.strictEqual(spawned, 1);
  assert.strictEqual(ae.lerPedidos(dir, "autoedit")[0].dados.postId, "p2");
  ok("AutoEdit fechado: o Estúdio deixa o pedido e abre o programa");
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\nponte_e2e_test: ${n} ok`);
})().catch((e) => { console.error(e); process.exit(1); });
