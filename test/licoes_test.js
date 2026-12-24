const assert = require("assert");
const L = require("../core/licoes.js");
const os = require("os"), fs = require("fs"), path = require("path");
// voz original: 2 arquivos; a.wav cobre 0–10 s da sequência, b.wav (a partir do 5 s dele) cobre 10–20 s
const orig = [{ path: "a.wav", start: 0, end: 10, in: 0 }, { path: "b.wav", start: 10, end: 20, in: 5 }];
const fin = [
  { type: "audio", path: "a.wav", srcIn: 0, seqStart: 3, seqEnd: 7 },
  { type: "audio", path: "b.wav", srcIn: 7, seqStart: 7, seqEnd: 15 },
  { type: "audio", path: "score_tally.wav", srcIn: 0, seqStart: 0, seqEnd: 0.5 },
  { type: "video", path: "a.wav", srcIn: 0, seqStart: 0, seqEnd: 30 },
];
assert.deepStrictEqual(L.finalToOriginal(orig, fin), [[0, 4], [12, 20]]);
const W = (t, a, b) => { const ws = t.split(" "); return ws.map((x, i) => ({ text: x, start: a + (i * (b - a)) / ws.length, end: a + ((i + 1) * (b - a)) / ws.length })); };
// 4 linhas. A L2 tem as palavras ESPREMIDAS (2–2,6 s) e a fala real segue como "fala sem texto" (2,6–6 s).
const phrases = [
  { id: 0, linha: 1, start: 0, end: 2, text: "oi tudo bem" },
  { id: 1, linha: 2, start: 2, end: 2.6, text: "E eu vou ser sincero eu ainda caio" },
  { id: 2, linha: 3, start: 2.6, end: 6, text: "(fala sem texto: 3.0 s)", gap: true },
  { id: 3, linha: 4, start: 6, end: 10, text: "na mesma armadilha que você" },
  { id: 4, linha: 5, start: 12, end: 14, text: "isso aqui eu tinha cortado" },
  { id: 5, linha: 6, start: 14, end: 20, text: "e o resto ficou igual" },
];
const words = [...W("oi tudo bem", 0, 2), ...W("E eu vou ser sincero eu ainda caio", 2, 2.6), ...W("na mesma armadilha que você", 6, 10), ...W("isso aqui eu tinha cortado", 12, 14), ...W("e o resto ficou igual", 14, 20)];
// o app entregou 0–10 e 14–20 (L5 cortada). O João manteve a fala real da L2 (2,6–6) e
// cortou a L4 inteira (6–10), recolocou a L5 (12–14), e só aparou bordas (0,2 s) no resto.
const ours = [{ start: 0, end: 10 }, { start: 14, end: 20 }];
const finalIv = [[0.2, 6], [12, 19.8]];
const r = L.compare({ words, ours, finalIv, phrases });
const tipos = r.spans.map((s) => `${s.tipo}:L${s.linha}`);
assert.deepStrictEqual(tipos, ["cortou:L4", "recolocou:L5"], JSON.stringify(r.spans, null, 1));
assert(!r.spans.some((s) => s.linha === 2), "palavras espremidas não viram corte falso");
// lições: salvar, refazer o mesmo vídeo substitui, e vão pro prompt
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lic-"));
L.save(dir, "Video A", r.spans); L.save(dir, "Video A", r.spans.slice(0, 1)); L.save(dir, "Video B", r.spans.slice(1));
const all = L.load(dir);
assert.strictEqual(all.length, 2);
const sec = L.promptSection(all);
assert(/Eu CORTEI/.test(sec) && /Eu RECOLOQUEI/.test(sec));
const reg = require("../core/registro.js");
assert(/CORREÇÕES QUE EU FIZ/.test(reg.buildPrompt([{ n: 1, start: 0, text: "oi" }], { licoes: sec })));
assert(/eu cortei 1 trechos/.test(L.analysisPrompt("X", r)));
console.log("licoes_test ok");
