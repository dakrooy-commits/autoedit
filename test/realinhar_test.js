const assert = require("assert");
const { realinhar } = require("../core/realinhar.js");
// envelope falso: voz de 0–2 s, silêncio 2–3, voz 3–6 s (a frase de verdade), silêncio, voz 8–10
const hop = 0.01, n = 1100, db = new Float32Array(n).fill(-70);
const voz = (a, b) => { for (let i = Math.round(a / hop); i < Math.round(b / hop); i++) db[i] = -20; };
voz(0, 2); voz(3, 6); voz(8, 10);
const env = { hop, db, voiceDb: -20 };
const W = (t, a, b) => { const ws = t.split(" "); return ws.map((x, i) => ({ text: x, start: a + (i * (b - a)) / ws.length, end: a + ((i + 1) * (b - a)) / ws.length })); };
// L1 normal (0–2); L2 espremida em 3,0–3,5 s mas a fala vai até 6 s; L3 normal (8–10)
const words = [...W("oi tudo bem.", 0, 2), ...W("E eu vou ser sincero eu ainda caio", 3, 3.5), ...W("na mesma armadilha.", 8, 10)];
const r = realinhar(words, env);
assert.strictEqual(r.mexidas, 1, "só a linha espremida mexe");
const l2 = r.words.slice(3, 11);
assert(l2[0].start >= 2.99 && l2[l2.length - 1].end >= 5.9 && l2[l2.length - 1].end <= 6.01, JSON.stringify(l2.map((w) => [w.text, +w.start.toFixed(2), +w.end.toFixed(2)])));
assert.deepStrictEqual(r.words.slice(0, 3).map((w) => w.start), words.slice(0, 3).map((w) => w.start), "linha boa fica igual");
assert.deepStrictEqual(r.words.map((w) => w.text), words.map((w) => w.text), "não perde palavra");
for (let i = 1; i < r.words.length; i++) assert(r.words[i].start >= r.words[i - 1].start - 1e-9, "ordem mantida");
console.log("realinhar_test ok");
