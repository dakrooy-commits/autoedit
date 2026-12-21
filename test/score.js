// Mede a decupagem contra o gabarito, palavra por palavra.
// Uso: node test/score.js [--verbose]
const fs = require("fs");
const { parseSubtitles } = require("../core/transcript.js");
const dec = require("../core/decupagem.js");
const { gold } = require("./gabarito_audio_teste.js");

const words = parseSubtitles(fs.readFileSync(__dirname + "/audio_teste.srt", "utf8"));
const raw = dec.buildPhrases(words, {});
const shouldKeep = new Map();
for (const p of raw) {
  const g = gold(p.id);
  if (g === "C" || g === "K") { for (const w of p.words) shouldKeep.set(w, g === "K"); continue; }
  const tail = g.keepUntil.split(" ").map(dec.normalizeWord).filter(Boolean);
  const norm = p.words.map((w) => dec.normalizeWord(w.text));
  let at = -1;
  for (let i = norm.length - 1; i >= 0 && at < 0; i--) if (tail.every((t, q) => norm[i + q] === t)) at = i;
  if (at < 0) throw new Error("gabarito: não achei '" + g.keepUntil + "' na frase " + p.id);
  p.words.forEach((w, i) => shouldKeep.set(w, i < at));
}

const { phrases } = dec.analyze(words, {});
const kept = new Set();
for (const p of phrases) if (p.keep) p.words.forEach((w) => kept.add(w));

let wrongKeep = 0, wrongCut = 0, total = 0;
const issues = [];
for (const p of raw) {
  let wk = 0, wc = 0;
  for (const w of p.words) {
    total++;
    const s = shouldKeep.get(w), k = kept.has(w);
    if (k && !s) wk++;
    if (!k && s) wc++;
  }
  wrongKeep += wk; wrongCut += wc;
  if (wk || wc) issues.push({ id: p.id, wk, wc, text: p.text });
}
const acc = (100 * (total - wrongKeep - wrongCut)) / total;
console.log(`Acerto: ${acc.toFixed(1)}% das palavras · ficou e devia sair: ${wrongKeep} · saiu e devia ficar: ${wrongCut} · frases com erro: ${issues.length}`);
if (process.argv.includes("--verbose"))
  for (const i of issues) {
    const why = phrases.filter((p) => p.words.some((w) => raw[i.id].words.includes(w))).map((p) => (p.keep ? "✔" : "✘ " + p.reason)).join(" | ");
    console.log(`  #${i.id} ${i.wk ? "+" + i.wk + " ficou" : ""}${i.wc ? " -" + i.wc + " saiu" : ""}  [${why}]  ${i.text.slice(0, 110)}`);
  }
module.exports = { acc };
