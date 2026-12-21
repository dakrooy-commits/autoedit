// Gaguejos e repetições dentro da frase: casos positivos (sai) e negativos (fica).
// Uso: node test/repeticoes_test.js
const assert = require("assert");
const rep = require("../core/repeticoes.js");
const dec = require("../core/decupagem.js");

// Mini-linguagem: palavras separadas por espaço; "~" = pausa de 0,4 s;
// "palavra:0.1" = duração 0,1 s (padrão 0,25 s, 0,05 s entre palavras).
function W(s) {
  const out = [];
  let t = 0;
  for (const tok of s.split(/\s+/).filter(Boolean)) {
    if (tok === "~") { t += 0.4; continue; }
    const m = tok.match(/^(.*?):([\d.]+)$/);
    const text = m ? m[1] : tok, d = m ? Number(m[2]) : 0.25;
    out.push({ text, start: t, end: t + d });
    t += d + 0.05;
  }
  return out;
}
function kept(s, opts) {
  const words = W(s);
  const { ranges } = rep.findStutters(words, opts);
  const out = new Set();
  for (const [a, b] of ranges) for (let i = a; i <= b; i++) out.add(i);
  return words.filter((_, i) => !out.has(i)).map((w) => w.text).join(" ");
}

let n = 0, fail = 0;
function eq(input, expected, opts) {
  n++;
  const got = kept(input, opts);
  if (got !== expected) { fail++; console.log(`✘ "${input}"\n    esperado: "${expected}"\n    veio:     "${got}"`); }
}
const same = (input, opts) => eq(input, W(input).map((w) => w.text).join(" "), opts);

// ---------- SAI (gaguejo / repetição)
eq("eu eu eu acho que", "eu acho que");
eq("eu eu acho que sim", "eu acho que sim");
eq("Eu, eu acho que é isso", "eu acho que é isso");
eq("a gen- a gente vai", "a gente vai");
eq("gen- gente boa", "gente boa");
eq("a gen a gente vai", "a gente vai");
eq("que é, que é o problema", "que é o problema");
eq("então, então a ideia é essa", "então a ideia é essa");
eq("o o vídeo de hoje", "o vídeo de hoje");
eq("de de manhã cedo", "de manhã cedo");
eq("eu acho que eu acho que vale", "eu acho que vale");
eq("a gente a gente sempre faz", "a gente sempre faz");
eq("e e por isso", "e por isso");
eq("na na escola", "na escola");
eq("você, hã, você precisa", "você precisa");
eq("eu hã acho que", "eu acho que");
eq("isso foi hum muito bom", "isso foi muito bom");
eq("é é isso aí", "é isso aí");
eq("pro- projeto novo", "projeto novo");
eq("com com certeza", "com certeza");
eq("porque porque eu quis", "porque eu quis");
eq("o pro o projeto", "o projeto");
eq("uma uma coisa", "uma coisa");
eq("meu meu canal", "meu canal");
eq("vou vou falar", "vou falar");
eq("tinha tinha medo", "tinha medo");
// palavra de conteúdo: só com sinal no tempo
eq("jogo ~ jogo bom", "jogo bom");
eq("canal:0.1 canal:0.35 novo", "canal novo");
eq("Premiere- Premiere é bom", "Premiere é bom");
eq("sei lá, sei lá o que", "sei lá o que");
eq("foi muito, foi muito bom", "foi muito bom");

// ---------- FICA (intencional)
same("muito muito bom");
same("não, não, não");
same("Não não não, calma");
same("corre corre");
same("o que que tava acontecendo");
same("por que que você fez isso");
same("e é óbvio que sim");          // "e" ≠ "é"
same("é e não é");
same("bem bem longe");
same("vai, vai, vai!");
same("Corre! Corre!");
same("sim sim, claro");
same("olha só, olha só");
same("logo logo sai vídeo");
same("pouco a pouco");
same("dia a dia");
same("cara a cara");
same("mais e mais");
same("blá blá blá");
same("bom, bom, bom");              // conteúdo sem sinal no tempo
same("legal legal");
same("o que é que é isso");
same("fazê-lo agora");
same("guarda-roupa novo");
same("um, dois, três");
eq("um um", "um");
same("eu");
same("Nada de produtivo, nada de útil");
same("tá tá bom");
same("isso isso isso");
same("nunca nunca mais");
same("haha haha");
same("de novo");
same("que que");

// ---------- mais rígido (stutterNeedsEvidence): funcional colado sem pausa fica
same("eu eu acho que", { stutterNeedsEvidence: true });
eq("eu ~ eu acho que", "eu acho que", { stutterNeedsEvidence: true });
eq("eu:0.08 eu acho que", "eu acho que", { stutterNeedsEvidence: true });

console.log(`${n - fail}/${n} casos de gaguejo ok`);
if (fail) process.exit(1);

// ---------- integração: markCuts + keepSegments cortam dentro da frase
{
  const words = W("Na época eu eu eu sempre ficava esperando as férias.");
  const phrases = dec.markCuts(dec.buildPhrases(words, {}), {});
  assert.strictEqual(phrases.length, 1);
  assert.deepStrictEqual(phrases[0].wordCuts, [[2, 3]]);
  const segs = dec.keepSegments(phrases, {});
  assert.strictEqual(segs.length, 2, "dois trechos: antes e depois do gaguejo");
  assert.ok(Math.abs(segs[0].end - words[2].start) < 1e-9, "primeiro trecho acaba onde o gaguejo começa");
  assert.ok(Math.abs(segs[1].start - words[4].start) < 1e-9, "segundo trecho começa na palavra que fica");
  // gaguejo no começo da frase: o respiro antes não volta para dentro do corte
  const w2 = W("eu eu acho que sim.");
  const p2 = dec.markCuts(dec.buildPhrases(w2, {}), {});
  const s2 = dec.keepSegments(p2, {});
  assert.strictEqual(s2.length, 1);
  assert.ok(Math.abs(s2[0].start - w2[1].start) < 1e-9);
  // sem gaguejo: nada muda
  const p3 = dec.markCuts(dec.buildPhrases(W("muito muito bom."), {}), {});
  assert.ok(!p3[0].wordCuts);
  // desligado
  const p4 = dec.markCuts(dec.buildPhrases(W("eu eu acho."), {}), { stutters: false });
  assert.ok(!p4[0].wordCuts);
  // frase só com cópias ("eu eu") não some inteira
  const p5 = dec.markCuts(dec.buildPhrases(W("eu eu."), {}), {});
  assert.deepStrictEqual(p5[0].wordCuts, [[0, 0]]);
  // frase "light" (sem words, como salva no estado do app) usa cutSpans
  const light = phrases.map((p) => ({ id: p.id, start: p.start, end: p.end, keep: p.keep, cutSpans: p.cutSpans }));
  assert.deepStrictEqual(dec.keepSegments(light, {}), segs);
  console.log("integração com os trechos ✔");
}
