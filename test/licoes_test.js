const assert = require("assert");
const L = require("../core/licoes.js");
const os = require("os"), fs = require("fs"), path = require("path");
// voz original: 2 arquivos; a.wav cobre 0–10 s da sequência, b.wav (a partir do 5 s dele) cobre 10–20 s
const orig = [{ path: "a.wav", start: 0, end: 10, in: 0 }, { path: "b.wav", start: 10, end: 20, in: 5 }];
// edição final: a.wav 0–4 em 3 s da sequência final, b.wav src 7–15 (= original 12–20) — e clipes que não são voz
const fin = [
  { type: "audio", path: "a.wav", srcIn: 0, seqStart: 3, seqEnd: 7 },
  { type: "audio", path: "b.wav", srcIn: 7, seqStart: 7, seqEnd: 15 },
  { type: "audio", path: "score_tally.wav", srcIn: 0, seqStart: 0, seqEnd: 0.5 },
  { type: "video", path: "a.wav", srcIn: 0, seqStart: 0, seqEnd: 30 },
];
assert.deepStrictEqual(L.finalToOriginal(orig, fin), [[0, 4], [12, 20]]);
// palavras a cada 0,5 s; o AutoEdit tinha deixado 0–6 e 14–20
const words = []; for (let t = 0; t < 20; t += 0.5) words.push({ text: "p" + t, start: t, end: t + 0.4 });
const r = L.compare({ words, ours: [{ start: 0, end: 6 }, { start: 14, end: 20 }], finalIv: [[0, 4], [12, 20]], phrases: [] });
const c = r.spans.find((s) => s.tipo === "cortou"), re = r.spans.find((s) => s.tipo === "recolocou");
assert(c && c.texto.startsWith("p4") && c.palavras === 4, JSON.stringify(c));      // 4–6 s: ele cortou
assert(re && re.texto.startsWith("p12") && re.palavras === 4, JSON.stringify(re)); // 12–14 s: ele recolocou
// lições: salvar, refazer o mesmo vídeo substitui, e vão pro prompt
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lic-"));
L.save(dir, "Video A", r.spans); L.save(dir, "Video A", r.spans.slice(0, 1)); L.save(dir, "Video B", r.spans.slice(1));
const all = L.load(dir);
assert.strictEqual(all.length, 2);
const sec = L.promptSection(all);
assert(/Eu CORTEI/.test(sec) && /Eu RECOLOQUEI/.test(sec));
const reg = require("../core/registro.js");
assert(/CORREÇÕES QUE EU FIZ/.test(reg.buildPrompt([{ n: 1, start: 0, text: "oi" }], { licoes: sec })));
assert(/eu cortei mais 4 palavras/.test(L.analysisPrompt("X", r)));
console.log("licoes_test ok");
