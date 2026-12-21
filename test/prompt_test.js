// Publicação por prompt: monta o prompt e lê respostas coladas (limpa e bagunçada).
// Uso: node test/prompt_test.js
const assert = require("assert");
const { buildPrompt, parseAnswer } = require("../core/prompt.js");

// roteiro mínimo: 2 cortes de voz, o segundo começando em 30 s na timeline
const words = [];
for (let i = 0; i < 120; i++) words.push({ text: i % 12 === 11 ? "fim." : "palavra" + i, start: i * 0.5, end: i * 0.5 + 0.4 });
const clips = [{ track: "voiceA", start: 1.5, in: 0, dur: 30 }, { track: "voiceB", start: 31.5, in: 30, dur: 30 }];
const total = 61.5;

const p = buildPrompt(words, clips, { titulo: "Minhas férias" });
assert.ok(p.includes("dakrooy") && p.includes("```json") && p.includes('"capitulos"'), "prompt com canal e formato");
assert.ok(/\[0:0\d\] palavra0/.test(p), "roteiro com tempos do vídeo final");
assert.ok(p.includes("[0:31]") || p.includes("[0:32]"), "segundo corte no tempo da timeline");
assert.ok(p.includes("Título provisório: Minhas férias") && p.includes("Duração do vídeo final: 1:02"));
assert.ok(p.includes("0:00") && p.includes("10 segundos") && p.includes("no mínimo 3"), "regras dos capítulos");
console.log(`✔ prompt montado (${p.length} caracteres)`);

// 1) resposta limpa
const clean = JSON.stringify({ titulos: ["A", "B"], descricao: "Oi\n\nTchau", capitulos: [{ tempo: "0:00", titulo: "Começo" }, { tempo: "0:20", titulo: "Meio" }, { tempo: "0:40", titulo: "Fim" }], tags: ["x", "#y"] });
let r = parseAnswer(clean, total);
assert.deepStrictEqual(r.titulos, ["A", "B"]);
assert.strictEqual(r.capitulos.length, 3);
assert.deepStrictEqual(r.tags, ["x", "y"]);
assert.strictEqual(r.avisos.length, 0);
console.log("✔ resposta limpa");

// 2) resposta bagunçada: texto antes/depois, cerca ```json, aspas curvas, vírgula sobrando,
//    capítulo que não começa em 0:00, um colado no outro e outro depois do fim do vídeo
const messy = `Claro! Aqui está o que você pediu 😊

\`\`\`json
{
  “titulos”: ["1. 3 regras que mudaram minhas férias", "Eu parei de desperdiçar as férias",],
  "descricao": "Primeiro parágrafo {com chaves} e \\"aspas\\".

Segundo parágrafo.",
  "capitulos": [
    {"tempo": "0:03", "titulo": "Intro"},
    {"tempo": "0:08", "titulo": "Colado demais"},
    {"tempo": "0:20", "titulo": "O desafio"},
    {"tempo": "0:45", "titulo": "Conclusão"},
    {"tempo": "5:00", "titulo": "Depois do fim"},
  ],
  "tags": "férias, produtividade, desafio"
}
\`\`\`

Se quiser, posso ajustar os títulos!`;
r = parseAnswer(messy, total);
assert.deepStrictEqual(r.titulos, ["3 regras que mudaram minhas férias", "Eu parei de desperdiçar as férias"], JSON.stringify(r.titulos));
assert.ok(r.descricao.includes("{com chaves}") && r.descricao.includes("\n"), "descrição inteira, com quebra de linha");
assert.deepStrictEqual(r.capitulos.map((c) => c.tempo), ["0:00", "0:20", "0:45"], JSON.stringify(r.capitulos));
assert.deepStrictEqual(r.tags, ["férias", "produtividade", "desafio"]);
assert.ok(r.avisos.some((a) => /0:00/.test(a)) && r.avisos.some((a) => /tirado/.test(a)), r.avisos.join(" | "));
console.log("✔ resposta bagunçada lida e capítulos consertados:", r.capitulos.map((c) => c.tempo + " " + c.titulo).join(", "));

// 3) sem cerca, JSON no meio do texto + capítulos como texto
r = parseAnswer(`Segue: {"titulos":["X"],"descricao":"D","capitulos":"0:00 Abertura\\n0:15 - Parte 2\\n0:35 Final","tags":[]} valeu`, total);
assert.deepStrictEqual(r.capitulos.map((c) => c.titulo), ["Abertura", "Parte 2", "Final"]);
console.log("✔ JSON no meio do texto, capítulos em texto");

// 4) poucos capítulos: avisa
r = parseAnswer(`{"titulos":["X"],"descricao":"D","capitulos":[{"tempo":"0:00","titulo":"Só um"}]}`, total);
assert.strictEqual(r.capitulos.length, 0);
assert.ok(r.avisos.some((a) => /regras do YouTube/.test(a)));
console.log("✔ menos de 3 capítulos: avisa");

// 5) lixo: erro amigável
assert.throws(() => parseAnswer("não sei", total), /Não achei o JSON/);
assert.throws(() => parseAnswer("{ titulos: [ }", total), /quebrado/);
console.log("prompt da publicação ✔");
