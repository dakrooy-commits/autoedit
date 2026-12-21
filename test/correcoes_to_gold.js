// Transforma as correções do usuário (correcoes.jsonl) em casos de gabarito
// extras e confere a decupagem atual contra eles.
//
// Uso:
//   node test/correcoes_to_gold.js <correcoes.jsonl> [saida.json]
//   node test/correcoes_to_gold.js --check <casos.json>
//
// Cada caso: a frase corrigida com as vizinhas (texto + tempos) e a decisão do
// usuário. Para conferir, refaz as palavras (tempo dividido pelo tamanho, como
// no SRT), roda a decupagem e vê se a frase ficou/saiu como o usuário quis.
const fs = require("fs");
const dec = require("../core/decupagem.js");
const apr = require("../core/aprender.js");

function toCases(records) {
  return apr.finalDecisions(records)
    .filter((r) => (r.parte || "frase") === "frase")
    .map((r) => ({
      video: r.video,
      regra: r.regra,
      esperado: r.usuario,
      frases: [...(r.antes || []).filter(Boolean), { ...r.frase, alvo: true }, ...(r.depois || []).filter(Boolean)],
    }));
}

function wordsOf(frases) {
  const words = [];
  for (const f of frases) {
    const toks = String(f.text).split(/\s+/).filter(Boolean);
    const total = toks.reduce((s, w) => s + w.length + 1, 0);
    let t = f.start;
    for (const w of toks) {
      const d = ((w.length + 1) / total) * (f.end - f.start);
      words.push({ text: w, start: t, end: t + d, alvo: !!f.alvo });
      t += d;
    }
  }
  return words;
}

// Roda um caso: true se a decupagem decide igual ao usuário.
function check(c, opts = {}) {
  const words = wordsOf(c.frases);
  const phrases = dec.markCuts(dec.buildPhrases(words, opts), opts);
  let keep = 0, total = 0;
  for (const p of phrases) for (const w of p.words) if (w.alvo) { total++; if (p.keep) keep++; }
  const got = keep * 2 >= total ? "fica" : "sai";
  return { ok: got === c.esperado, got };
}

function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--check") {
    const cases = JSON.parse(fs.readFileSync(args[1], "utf8"));
    let ok = 0;
    for (const c of cases) {
      const r = check(c);
      if (r.ok) ok++;
      else console.log(`✘ [${c.regra}] usuário: ${c.esperado}, decupagem: ${r.got} — ${c.frases.find((f) => f.alvo).text.slice(0, 90)}`);
    }
    console.log(`${ok}/${cases.length} correções batem com a decupagem atual`);
    return;
  }
  if (!args[0]) { console.log("uso: node test/correcoes_to_gold.js <correcoes.jsonl> [saida.json]"); process.exit(2); }
  const records = fs.readFileSync(args[0], "utf8").split("\n").filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
  const cases = toCases(records);
  const out = args[1] || "test/gold_correcoes.json";
  fs.writeFileSync(out, JSON.stringify(cases, null, 2));
  const res = cases.map((c) => check(c));
  console.log(`${cases.length} casos salvos em ${out}; hoje ${res.filter((r) => r.ok).length} batem com a decupagem.`);
}

if (require.main === module) main();
module.exports = { toCases, wordsOf, check };
