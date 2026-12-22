const assert = require("assert");
const reg = require("../core/registro.js");
const dec = require("../core/decupagem.js");
const txt = "apresentar um pouquinho De como que eu era quando eu era criança Desde pequeno eu sempre tive Meu próprio comum Desde pequeno Eu sempre tive meu próprio computador Eu sempre tive celular, eu sempre tive acesso A tudo isso de uma maneira muito eu. fui totalmente online E época que chegou a pandemia Isso tudo E que chegou essa E na época que chegou a pandemia Essa rotina que eu tinha intensificou pra caramba";
const words = txt.split(" ").map((w, i) => ({ text: w, start: i * 0.32, end: i * 0.32 + 0.3 }));
const lines = reg.buildLines(words);
assert(lines.length >= 3, "quebra em linhas curtas");
assert(lines.every((l) => l.words.length <= 30));
const p = reg.buildPrompt(lines, { titulo: "Teste" });
assert(/L1 \[0:00\]/.test(p) && /"cortes"/.test(p));
const L = (re) => lines.find((l) => re.test(l.text)).n;
const lA = L(/Meu próprio comum/), lB = L(/Isso tudo/);
const answer = `Cortei os retakes.\n\`\`\`json\n{ "cortes": [ { "linha": ${lA}, "trecho": "Desde pequeno eu sempre tive meu próprio comum" }, { "linha": "L${lB}", "trecho": "época que chegou a pandemia isso tudo e" }, { "linha": 999, "tudo": true }, { "linha": ${lA}, "trecho": "frase que não existe aqui de jeito nenhum" } ] }\n\`\`\``;
const r = reg.applyRegistro(answer, lines);
assert.strictEqual(r.phrases.length, lines.length);
assert.strictEqual(r.avisos.length, 2, "avisa linha inexistente e trecho não achado: " + r.avisos);
const kept = [];
for (const ph of r.phrases) {
  if (!ph.keep) continue;
  const l = lines[ph.linha - 1];
  const gone = new Set(); for (const [a, b] of ph.wordCuts || []) for (let i = a; i <= b; i++) gone.add(i);
  l.words.forEach((w, i) => { if (!gone.has(i)) kept.push(w.text); });
}
const out = kept.join(" ");
assert(!/Meu próprio comum/.test(out) && /Desde pequeno Eu sempre tive meu próprio computador/.test(out), out);
assert(!/Isso tudo/.test(out) && /na época que chegou a pandemia Essa rotina/.test(out), out);
// trecho parecido (Claude mudou uma palavra) ainda acha
assert.deepStrictEqual(reg.locate(lines[lA - 1].words, "Desde pequeno eu sempre tive meu proprio comun"), reg.locate(lines[lA - 1].words, "Desde pequeno eu sempre tive Meu próprio comum"));
// as frases funcionam com os segmentos do app
const segs = dec.keepSegments(r.phrases, {});
assert(segs.length > 1);
for (const s of segs) for (const ph of r.phrases) for (const [a, b] of ph.cutSpans || []) assert(!(s.start < b - 0.01 && s.end > a + 0.01 && s.start >= a - 0.01 && s.end <= b + 0.01));
// JSON quebrado dá mensagem amigável
assert.throws(() => reg.applyRegistro("sem json aqui", lines), /Não achei o JSON/);
console.log("registro_test ok (" + lines.length + " linhas, " + r.resumo + ")");
// modo registro: buraco na transcrição (sem palavras) continua no vídeo; só sai o que o registro mandou
{
  const pl = require("../core/pipeline.js");
  const ph = [
    { id: 0, linha: 1, start: 0, end: 2, keep: true },
    { id: 1, linha: 2, start: 9, end: 11, keep: false },           // tirada inteira: sai de 9 até 12 (começo da próxima)
    { id: 2, linha: 3, start: 12, end: 15, keep: true, cutSpans: [[14, 15]] }, // fim da linha: vai até o começo da L4
    { id: 3, linha: 4, start: 20, end: 22, keep: true },
  ];
  const segs = pl.segmentsFromCuts(ph, null, 25, {});
  assert.deepStrictEqual(segs.map((s) => [s.start, s.end]), [[0, 9], [12, 14], [20, 25]], JSON.stringify(segs));
  console.log("segmentsFromCuts ok (buraco 2–9 s ficou)");
}
{
  const pl = require("../core/pipeline.js");
  // sem envelope não refina; testa o filtro direto pelos segmentos de um registro com pedacinho solto
  const ph = [{ id: 0, linha: 1, start: 0, end: 30, keep: true, cutSpans: [[5, 5.6], [5.9, 7]] }];
  const segs = pl.segmentsFromCuts(ph, null, 30, {});
  assert.deepStrictEqual(segs.map((s) => [s.start, s.end]), [[0, 5], [5.6, 5.9], [7, 30]]);
  console.log("pedacinho só sai quando o áudio é refinado (com envelope)");
}
{
  // fala sem texto vira linha própria, e "tudo" nela tira só aquele trecho
  const w = (t, a) => ({ text: t, start: a, end: a + 0.3 });
  const words = [w("Eu", 0), w("vou", 0.35), w("contar.", 0.7), w("E", 12), w("nesse", 12.35), w("vídeo.", 12.7)];
  const speechIn = (a, b) => (a >= 1 && b <= 12.1 ? 8 : 0); // 8 s de voz entre 1 s e 12 s
  const ls = reg.buildLines(words, { speechIn, duration: 13 });
  const g = ls.find((l) => l.gap);
  assert(g && /fala sem texto: 8\.0 s/.test(g.text) && g.n === 2, JSON.stringify(ls.map((l) => l.text)));
  assert(/fala sem texto/.test(reg.buildPrompt(ls)));
  const r = reg.applyRegistro('```json\n{"cortes":[{"linha":2,"tudo":true}]}\n```', ls);
  const pl = require("../core/pipeline.js");
  const segs = pl.segmentsFromCuts(r.phrases, null, 13, {});
  assert.deepStrictEqual(segs.map((s) => [+s.start.toFixed(2), +s.end.toFixed(2)]), [[0, 1], [12, 13]], JSON.stringify(segs));
  console.log("linha de fala sem texto ok");
}
