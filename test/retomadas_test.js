// Retomadas no meio da fala corrida, do jeito que o Whisper entrega (blocos longos, quase sem pontuação).
// Casos tirados do vídeo real do João (21/12).
const assert = require("assert");
const dec = require("../core/decupagem.js");

function whisperWords(text, t0 = 0) {
  return text.split(/\s+/).filter(Boolean).map((w, i) => ({ text: w, start: t0 + i * 0.32, end: t0 + i * 0.32 + 0.3 }));
}
function result(text) {
  const { phrases } = dec.analyze(whisperWords(text), {});
  const out = [];
  for (const p of phrases) {
    if (!p.keep) continue;
    const gone = new Set();
    for (const [a, b] of p.wordCuts || []) for (let i = a; i <= b; i++) gone.add(i);
    p.words.forEach((w, i) => { if (!gone.has(i)) out.push(w.text); });
  }
  return out.join(" ");
}
let n = 0;
function caso(nome, entrada, esperado) {
  const r = result(entrada);
  try { assert.strictEqual(r, esperado); n++; console.log("✔", nome); }
  catch (e) { console.log("✘", nome, "\n   saiu:     " + r + "\n   esperado: " + esperado); process.exitCode = 1; }
}

caso("retake no meio do bloco (2:29)",
  "apresentar um pouquinho De como que eu era quando eu era criança Desde pequeno eu sempre tive Meu próprio comum Desde pequeno Eu sempre tive meu próprio computador Eu sempre tive celular, eu sempre tive acesso A tudo isso de uma maneira muito eu",
  "apresentar um pouquinho De como que eu era quando eu era criança Desde pequeno Eu sempre tive meu próprio computador Eu sempre tive celular, eu sempre tive acesso A tudo isso de uma maneira muito eu");

caso("retake que atravessa frases (3:47 → 3:51)",
  "fui totalmente online E época que chegou a pandemia Isso tudo E que chegou essa E na época que chegou a pandemia Essa rotina que eu tinha intensificou pra caramba",
  "fui totalmente online E na época que chegou a pandemia Essa rotina que eu tinha intensificou pra caramba");

caso("retake longo com troca de conectivo (4:14)",
  "Viraram totalmente amigos de internet Ou até pessoas que eu conheci desse meio tempo online Viraram meus amigos de vários estados E até pessoas que eu conheci No próprio meio da internet Viraram amigos meus de vários estados do Brasil",
  "Viraram totalmente amigos de internet E até pessoas que eu conheci No próprio meio da internet Viraram amigos meus de vários estados do Brasil");

caso("enumeração sem vírgula fica",
  "eu sempre tive celular eu sempre tive acesso a tudo isso",
  "eu sempre tive celular eu sempre tive acesso a tudo isso");

caso("fala sem retake fica igual",
  "criança curiosa que eu era Que eu até já comentei no primeiro vídeo desse canal Aquele ambiente online Era uma coisa incrível pra mim",
  "criança curiosa que eu era Que eu até já comentei no primeiro vídeo desse canal Aquele ambiente online Era uma coisa incrível pra mim");

caso("paralelismo com vírgula fica",
  "eu sempre gostei muito de desenhar, sempre gostei muito de fazer música",
  "eu sempre gostei muito de desenhar, sempre gostei muito de fazer música");

caso("retomada curta que repete a palavra seguinte",
  "hoje a gente vai ver a gente vai ver como funciona o mercado de skins",
  "hoje a gente vai ver como funciona o mercado de skins");

console.log(n + " casos ok");
