// Pasta vigiada + cache de transcrição por arquivo (node test/watch_test.js). O Whisper é simulado.
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
// no Linux do teste o ffmpeg-static só tem o .exe: usa o ffmpeg do sistema
if (!process.env.AUTOEDIT_FFMPEG && process.platform !== "win32") { process.env.AUTOEDIT_FFMPEG = "ffmpeg"; process.env.AUTOEDIT_FFPROBE = "ffprobe"; }
const { execFileSync } = require("child_process");
const media = require("../core/media.js");
const { TranscriptCache, FolderWatcher, transcribeVoice, insideDir, makeTranscriber } = require("../core/watch.js");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ae-watch-"));
const dir = path.join(tmp, "gravações");
fs.mkdirSync(dir);
const cache = new TranscriptCache(path.join(tmp, "cache-transcricao"));
const ok = (m) => console.log("✔ " + m);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sine = (file, sec, f = 440) => execFileSync(media.ffmpegPath(), ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${f}:duration=${sec}`, "-ac", "1", "-ar", "48000", file]);

// "Whisper": uma palavra por segundo, com o nome do arquivo, depois de um tempinho
const calls = [];
let running = 0, maxRunning = 0;
const fakeWhisper = async (file, onProgress) => {
  running++; maxRunning = Math.max(maxRunning, running);
  try { return await fakeWhisper0(file, onProgress); } finally { running--; }
};
const fakeWhisper0 = async (file, onProgress) => {
  calls.push(path.basename(file));
  const dur = (await media.probe(file)).duration;
  onProgress(0.5);
  await wait(150);
  const tag = path.basename(file).replace(/\.\w+$/, "");
  return Array.from({ length: Math.floor(dur) }, (_, i) => ({ text: `${tag}_${i}`, start: i + 0.1, end: i + 0.6 }));
};

(async () => {
  // dois áudios prontos + um "gravando" (crescendo)
  sine(path.join(dir, "parte 1.wav"), 6);
  sine(path.join(dir, "parte 2.wav"), 4, 660);
  fs.writeFileSync(path.join(dir, "notas.txt"), "não é áudio");
  const growing = path.join(dir, "parte 3.wav");
  sine(path.join(tmp, "p3.wav"), 5, 880);
  const p3 = fs.readFileSync(path.join(tmp, "p3.wav"));
  fs.writeFileSync(growing, p3.subarray(0, 20000));

  const events = [];
  const w = new FolderWatcher({ dir, cache, transcribe: fakeWhisper, stableMs: 700, pollMs: 250 });
  w.on("change", (s) => events.push(s));
  w.start();
  // a parte 3 continua crescendo por ~1,5 s
  for (let i = 1; i <= 6; i++) { await wait(250); fs.writeFileSync(growing, p3.subarray(0, Math.min(p3.length, 20000 + i * 80000))); }
  fs.writeFileSync(growing, p3);
  assert.ok(!calls.includes("parte 3.wav"), "não transcreve enquanto o arquivo cresce");
  ok("espera o arquivo parar de crescer");
  for (let i = 0; i < 60 && w.status().ready < 3; i++) await wait(100);
  let st = w.status();
  assert.strictEqual(st.ready, 3, JSON.stringify(st));
  assert.deepStrictEqual(calls.sort(), ["parte 1.wav", "parte 2.wav", "parte 3.wav"], "cada arquivo uma vez, txt ignorado");
  assert.ok(events.some((e) => e.working === 1), "avisou 'transcrevendo'");
  // Entender pedindo o Whisper ao mesmo tempo que a pasta vigiada: espera a vez
  const { exclusive } = require("../core/watch.js");
  await Promise.all([exclusive(() => fakeWhisper(path.join(dir, "parte 2.wav"), () => {})), exclusive(() => fakeWhisper(path.join(dir, "parte 2.wav"), () => {}))]);
  calls.splice(calls.length - 2, 2);
  assert.strictEqual(maxRunning, 1, "nunca dois Whisper juntos");
  ok("3 áudios prontos (txt ignorado), um Whisper por vez");

  // reabrir o programa: nada é transcrito de novo
  w.stop();
  const w2 = new FolderWatcher({ dir, cache, transcribe: fakeWhisper, stableMs: 300, pollMs: 200 }).start();
  await wait(700);
  assert.strictEqual(w2.status().ready, 3); assert.strictEqual(calls.length, 3);
  ok("cache vale entre aberturas (caminho + tamanho + data)");

  // arquivo regravado (mudou) -> transcreve de novo; arquivo apagado some da lista
  await wait(50);
  sine(path.join(dir, "parte 2.wav"), 3, 500);
  fs.rmSync(path.join(dir, "parte 1.wav"));
  for (let i = 0; i < 40 && calls.length < 4; i++) await wait(100);
  for (let i = 0; i < 20 && w2.status().ready < 2; i++) await wait(100);
  st = w2.status();
  assert.strictEqual(calls.length, 4); assert.strictEqual(st.files.length, 2); assert.strictEqual(st.ready, 2);
  ok("arquivo regravado é refeito; apagado sai da lista");
  w2.stop();

  // Entender: sequência com pedaços dos arquivos (in/out) -> palavras no tempo da sequência, sem Whisper novo
  sine(path.join(dir, "parte 1.wav"), 6);
  const p1 = path.join(dir, "parte 1.wav"), p2 = path.join(dir, "parte 2.wav"), p3f = growing;
  const voice = [
    { path: p2, start: 0, end: 2, in: 1 },      // parte 2: 1..3 s do arquivo
    { path: p3f, start: 2, end: 4, in: 0 },     // parte 3: 0..2 s
    { path: p1, start: 10, end: 12, in: 4 },    // parte 1 (nova, sem cache): 4..6 s
  ];
  const before = calls.length;
  const r = await transcribeVoice(voice, { cache, transcribe: fakeWhisper });
  assert.strictEqual(r.cached, 2); assert.strictEqual(r.transcribed, 1); assert.strictEqual(calls.length, before + 1);
  assert.deepStrictEqual(r.words.map((x) => x.text), ["parte 2_1", "parte 2_2", "parte 3_0", "parte 3_1", "parte 1_4", "parte 1_5"]);
  const w21 = r.words[0];
  assert.ok(Math.abs(w21.start - 0.1) < 1e-9 && Math.abs(w21.end - 0.6) < 1e-9, "in point vira tempo da sequência");
  assert.ok(Math.abs(r.words[4].start - 10.1) < 1e-9, "começo do clipe na sequência");
  ok("Entender reaproveita o cache e só transcreve o que falta (in/out → tempo da sequência)");

  const none = new TranscriptCache(path.join(tmp, "vazio"));
  assert.strictEqual(await transcribeVoice(voice, { cache: none, transcribe: fakeWhisper }), null, "sem nada no cache: segue o caminho antigo");
  assert.ok(insideDir([p1, p2], dir) && !insideDir([p1, "/outro/x.wav"], dir));
  ok("sem cache nenhum mantém o caminho antigo; insideDir");

  // gancho dos testes do app
  process.env.AUTOEDIT_FAKE_WHISPER = path.join(__dirname, "fake_whisper.js");
  const t = makeTranscriber({ userData: tmp });
  const fw = await t(p2, () => {});
  assert.ok(Array.isArray(fw) && fw.length > 0);
  ok("AUTOEDIT_FAKE_WHISPER substitui o Whisper");

  // fs.watch indisponível: só o polling resolve
  const orig = fs.watch;
  fs.watch = () => { throw new Error("sem watch"); };
  const d2 = path.join(tmp, "sem-watch"); fs.mkdirSync(d2);
  const w3 = new FolderWatcher({ dir: d2, cache, transcribe: fakeWhisper, stableMs: 200, pollMs: 150 }).start();
  fs.watch = orig;
  sine(path.join(d2, "a.wav"), 2);
  for (let i = 0; i < 40 && w3.status().ready < 1; i++) await wait(100);
  assert.strictEqual(w3.status().ready, 1);
  w3.stop();
  ok("sem fs.watch, o polling acha os arquivos");
  console.log("PASTA VIGIADA OK");
})().catch((e) => { console.error("FALHOU:", e); process.exit(1); });
