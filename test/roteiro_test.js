// Comparação com o roteiro: roteiro sintético feito do gabarito (tira algumas
// frases = improvisos na gravação; põe frases que nunca foram faladas).
// Uso: node test/roteiro_test.js
const fs = require("fs"), assert = require("assert");
const { parseSubtitles } = require("../core/transcript.js");
const dec = require("../core/decupagem.js");
const rot = require("../core/roteiro.js");
const { gold } = require("./gabarito_audio_teste.js");

const words = parseSubtitles(fs.readFileSync(__dirname + "/audio_teste.srt", "utf8"));
const raw = dec.buildPhrases(words, {});

// texto que fica, frase a frase (como no gabarito)
const keptText = [];
for (const p of raw) {
  const g = gold(p.id);
  if (g === "C") continue;
  if (g === "K") { keptText.push({ id: p.id, text: p.text }); continue; }
  const tail = g.keepUntil.split(" ").map(dec.normalizeWord);
  const norm = p.words.map((w) => dec.normalizeWord(w.text));
  let at = -1;
  for (let i = norm.length - 1; i >= 0 && at < 0; i--) if (tail.every((t, q) => norm[i + q] === t)) at = i;
  if (at > 0) keptText.push({ id: p.id, text: p.words.slice(0, at).map((w) => w.text).join(" ") });
}

// tira 1 de cada 9 frases com conteúdo (viram "improviso") e inventa 3 linhas
const dropped = new Set();
const lines = [];
keptText.forEach((k, i) => {
  const content = rot.tokens(k.text).length;
  if (i % 9 === 4 && content >= 6) { dropped.add(k.id); return; }
  lines.push(k.text);
  if (i === 10) lines.push("Aqui entra uma frase do roteiro que eu acabei não gravando no vídeo.");
  if (i === 40) lines.push("- Lembrar de mostrar a planilha com as horas da semana");
});
lines.push("Comenta aqui embaixo qual foi a sua férias mais produtiva!");
const script = rot.parse(lines.join("\n"));

// 1) nada muda no que fica/sai
const base = dec.analyze(words, {});
const withScript = dec.analyze(words, { roteiro: script });
const sig = (ph) => ph.map((p) => `${p.start.toFixed(2)}${p.keep ? "K" : "C"}`).join(",");
assert.strictEqual(sig(withScript.phrases), sig(base.phrases), "o roteiro não pode mudar o que fica quando a última tentativa é a do roteiro");
assert.deepStrictEqual(withScript.segments, base.segments);
console.log("roteiro não mexe nos cortes do gabarito ✔");

// 2) frases tiradas do roteiro aparecem como "fora do roteiro"; as outras não
const byStart = new Map(raw.map((p) => [p.start.toFixed(3), p.id]));
let hit = 0, miss = [], falseFlag = [];
for (const p of withScript.phrases) {
  if (!p.keep) continue;
  const id = byStart.get(p.start.toFixed(3));
  if (id === undefined) continue; // pedaço de frase dividida
  if (dropped.has(id)) { if (p.offScript) hit++; else miss.push(p.text); }
  else if (p.offScript) falseFlag.push(p.text);
}
console.log(`fora do roteiro: ${hit}/${dropped.size} improvisos marcados, ${falseFlag.length} frases do roteiro marcadas por engano`);
for (const t of miss) console.log("   não marcou:", t.slice(0, 90));
for (const t of falseFlag) console.log("   marcou por engano:", t.slice(0, 90));
assert.ok(dropped.size >= 5);
assert.ok(hit >= Math.ceil(dropped.size * 0.8), "pelo menos 80% dos improvisos marcados");
assert.strictEqual(falseFlag.length, 0, "frase que está no roteiro não pode ser marcada");
assert.deepStrictEqual(withScript.phrases.map((p) => p.reason), base.phrases.map((p) => p.reason), "marcar fora do roteiro nunca corta nem muda o motivo");

// 3) escolha entre tentativas: a anterior fiel ao roteiro ganha de uma nova que fugiu dele
function W(s, t0 = 0) {
  let t = t0;
  return s.split(" ").map((x) => { const w = { text: x, start: t, end: t + 0.3 }; t += 0.35; return w; });
}
const sc2 = rot.parse("Eu sempre gostei muito de criar coisas novas.\nE isso mudou tudo.");
const a = W("Eu sempre gostei muito de criar coisas novas.");
const b = W("Eu sempre gostei muito de criar umas coisas meio esquisitas, sei lá.", 4);
const c = W("E isso mudou tudo.", 9);
let ph = dec.markCuts(dec.buildPhrases([...a, ...b, ...c], {}), { roteiro: sc2 });
assert.deepStrictEqual(ph.map((p) => p.keep), [true, false, true], "fica a tentativa do roteiro");
assert.strictEqual(ph[1].reason, "retake (mais longe do roteiro)");
assert.ok(ph[1].offScript === undefined || ph[1].offScript === true);
// sem roteiro: fica a última (regra de sempre)
ph = dec.markCuts(dec.buildPhrases([...a, ...b, ...c], {}), {});
assert.deepStrictEqual(ph.map((p) => p.keep), [false, true, true]);
// as duas perto do roteiro: fica a última
const b2 = W("Eu sempre gostei muito de criar coisas novas e diferentes.", 4);
ph = dec.markCuts(dec.buildPhrases([...a, ...b2, ...c], {}), { roteiro: sc2 });
assert.deepStrictEqual(ph.map((p) => p.keep), [false, true, true], "na dúvida, fica a última tentativa");
// tentativa anterior interrompida nunca ganha
const a3 = W("Eu sempre gostei muito de criar coisas...");
ph = dec.markCuts(dec.buildPhrases([...a3, ...b, ...c], {}), { roteiro: sc2 });
assert.strictEqual(ph[0].keep, false);
console.log("escolha da tentativa pelo roteiro ✔");

// 4) leitura do arquivo
const tmp = fs.mkdtempSync("/tmp/rot-");
assert.strictEqual(rot.load(tmp), null, "sem roteiro.txt: null");
fs.writeFileSync(tmp + "/roteiro.txt", "\uFEFF# Título\n\n1. Primeira parte do roteiro aqui. Segunda frase dela!\n• Terceira linha\r\n");
const L = rot.load(tmp);
assert.deepStrictEqual(L.lines, ["Título", "Primeira parte do roteiro aqui.", "Segunda frase dela!", "Terceira linha"]);
console.log("leitura do roteiro.txt ✔");
