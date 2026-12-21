// Gaguejos e repetições DENTRO de uma frase que fica:
//   "eu eu eu acho que"   -> "eu acho que"
//   "a gen- a gente"      -> "a gente"
//   "que é, que é o"      -> "que é o"
//   "eu, hã, eu acho"     -> "eu acho"
// Devolve faixas de índices de palavras [i0, i1] (inclusive) que saem.
//
// Conservador: repetição intencional fica ("muito muito bom", "não, não, não",
// "corre corre", "o que que tava"). Palavra de conteúdo repetida só sai com
// sinal de gaguejo no tempo (pausa entre as cópias ou a primeira bem mais curta).

const STUTTER_DEFAULTS = {
  stutterMaxSpan: 3,        // repetições de até 3 palavras ("que é, que é")
  stutterNeedsEvidence: false, // true = até palavra funcional exige sinal no tempo (mais rígido)
  stutterGap: 0.3,          // pausa (s) entre as cópias que indica gaguejo
  stutterShortRatio: 0.6,   // primeira cópia com menos de 60% da duração da segunda = gaguejo
  innerFillers: true,       // tira "hã", "hum"... no meio da frase
};

// Repetição que a pessoa faz de propósito (ênfase, ritmo, coloquial).
const EMPHATIC = new Set([
  "não", "sim", "muito", "nunca", "já", "vai", "corre", "anda", "bem", "mais", "tão", "logo", "olha", "calma",
  "tá", "isso", "nada", "nossa", "sempre", "bora", "pera", "aí", "lá", "só", "hein", "menos", "pouco", "longe",
  "perto", "devagar", "rápido", "cada", "que", "ha", "haha", "kkk", "rs", "tchau", "oi", "alô", "vem", "vamos",
  "foco", "força", "obrigado", "valeu", "parabéns", "sério", "demais", "mesmo", "agora", "toma", "pronto",
  "beleza", "fala", "blá", "bla",
]);

// Palavras curtas/funcionais: repetidas colado quase sempre é gaguejo.
const FUNCTION = new Set([
  "eu", "a", "o", "as", "os", "e", "é", "de", "da", "do", "das", "dos", "em", "na", "no", "nas", "nos", "um", "uma",
  "uns", "umas", "se", "me", "te", "lhe", "com", "pra", "pro", "pras", "pros", "por", "para", "mas", "ou", "porque",
  "então", "você", "vocês", "ele", "ela", "eles", "elas", "esse", "essa", "este", "esta", "meu", "minha",
  "seu", "sua", "ao", "à", "aos", "foi", "era", "tem", "tinha", "vou", "ia", "também", "quando", "como", "onde",
  "nesse", "nessa", "num", "numa", "pela", "pelo", "the", "tô", "tava", "estava", "estou", "acho", "gente",
]);

// Muletas que podem sair do meio da frase (NÃO inclui "um", "é", "ah": são palavras de verdade também).
const INNER_FILLERS = new Set(["hã", "ãh", "ahn", "hum", "humm", "hmm", "uh", "éé", "ééé", "hãã", "ããh", "ehh", "eeh", "hmmm"]);

const key = (t) => String(t).toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");
const isTrunc = (t) => /[\p{L}](-|–|—)[,;:]?$/u.test(String(t).trim()); // "gen-"
const dur = (w) => Math.max(0.001, w.end - w.start);

// Palavra cortada no meio (com hífen) e completada logo depois.
function truncPrefix(aw, bk) {
  const a = key(aw.text);
  return isTrunc(aw.text) && a.length >= 1 && bk.length > a.length && bk.startsWith(a);
}

function findStutters(words, opts = {}) {
  const o = { ...STUTTER_DEFAULTS, ...opts };
  const n = words.length;
  const k = words.map((w) => key(w.text));
  const cut = new Array(n).fill(false);
  const kinds = [];
  const mark = (i0, i1, kind) => {
    for (let i = i0; i <= i1; i++) cut[i] = true;
    kinds.push({ i0, i1, kind });
  };

  // 1) muletas no meio da frase
  if (o.innerFillers) {
    for (let i = 0; i < n; i++) if (INNER_FILLERS.has(k[i]) && n > 1) mark(i, i, "muleta");
  }

  // 2) palavra cortada com hífen: "gen- gente", "a gen- a gente"
  for (let j = 0; j < n; j++) {
    if (cut[j] || !isTrunc(words[j].text) || !k[j]) continue;
    for (let d = 1; d <= 3 && j + d < n; d++) {
      if (!truncPrefix(words[j], k[j + d])) continue;
      // palavras entre o pedaço e a palavra completa = recomeço ("a"); se vieram antes também, saem juntas
      const restart = k.slice(j + 1, j + d);
      let from = j;
      if (restart.length && j - restart.length >= 0 && restart.every((x, q) => x === k[j - restart.length + q])) from = j - restart.length;
      mark(from, j, "palavra cortada");
      break;
    }
  }

  // 3) repetição colada de 1 a 3 palavras (com no máximo uma muleta no meio)
  const isFill = (i) => INNER_FILLERS.has(k[i]);
  let i = 0;
  while (i < n) {
    let found = null;
    for (let span = Math.min(o.stutterMaxSpan, 3); span >= 1 && !found; span--) {
      for (const f of [0, 1]) {
        const b0 = i + span + f; // começo da segunda cópia
        if (b0 + span > n) continue;
        if (f && !isFill(i + span)) continue;
        let ok = true, prefixLast = false;
        for (let q = 0; q < span && ok; q++) {
          const a = k[i + q], b = k[b0 + q];
          if (!a || !b) { ok = false; break; }
          if (a === b) continue;
          // última palavra da primeira cópia ficou pela metade ("a gen a gente")
          if (q === span - 1 && span >= 2 && a.length >= 3 && b.length > a.length && b.startsWith(a)) { prefixLast = true; continue; }
          if (q === span - 1 && truncPrefix(words[i + q], b)) { prefixLast = true; continue; }
          ok = false;
        }
        if (!ok) continue;
        if (!prefixLast && !isStutter(words, k, i, span, b0, o)) continue;
        found = { span, b0 };
        break;
      }
    }
    if (found) {
      mark(i, found.b0 - 1, "repetição");
      i = found.b0; // a segunda cópia pode ser repetida de novo ("eu eu eu")
    } else i++;
  }

  // nunca corta a frase inteira
  if (cut.every(Boolean)) return { ranges: [], kinds: [] };
  return { ranges: toRanges(cut), kinds };
}

// Repetição exata: gaguejo ou intencional?
function isStutter(words, k, i, span, b0, o) {
  const first = k.slice(i, i + span);
  // tudo palavra de ênfase: "não não", "vai lá vai lá", "muito muito"
  if (first.every((x) => EMPHATIC.has(x))) return false;
  // "o que é que é isso?" é coloquial, não gaguejo
  if (span === 2 && first[0] === "que" && first[1] === "é" && k[i - 1] === "o") return false;
  // exclamação na primeira cópia = ênfase ("Corre! Corre!")
  if (/!/.test(words[i + span - 1].text)) return false;
  const gap = words[b0].start - words[i + span - 1].end;
  const d1 = words.slice(i, i + span).reduce((s, w) => s + dur(w), 0);
  const d2 = words.slice(b0, b0 + span).reduce((s, w) => s + dur(w), 0);
  const evidence = gap >= o.stutterGap || d1 < o.stutterShortRatio * d2 || isTrunc(words[i + span - 1].text);
  // ritmo regular em três ou mais cópias ("bom, bom, bom") sem pausa = ênfase
  if (span === 1 && !FUNCTION.has(first[0])) return evidence && !rhythmic(words, k, i);
  if (o.stutterNeedsEvidence) return evidence;
  // palavra funcional ou bloco de 2–3 palavras repetido colado: gaguejo
  return true;
}

function rhythmic(words, k, i) {
  let j = i;
  while (j + 1 < words.length && k[j + 1] === k[i]) j++;
  if (j - i < 2) return false;
  const gaps = [];
  for (let q = i; q < j; q++) gaps.push(words[q + 1].start - words[q].start);
  const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  return gaps.every((g) => Math.abs(g - avg) < 0.25 * avg);
}

function toRanges(cut) {
  const out = [];
  for (let i = 0; i < cut.length; i++) {
    if (!cut[i]) continue;
    let j = i;
    while (j + 1 < cut.length && cut[j + 1]) j++;
    out.push([i, j]);
    i = j;
  }
  return out;
}

// Faixas de índices -> faixas de tempo que saem (do começo da 1ª palavra cortada
// até o começo da próxima palavra que fica).
function cutSpans(words, ranges) {
  return ranges.map(([a, b]) => {
    const s = words[a].start;
    const e = b + 1 < words.length ? words[b + 1].start : words[b].end;
    return [s, Math.max(s, e)];
  });
}

module.exports = { findStutters, cutSpans, STUTTER_DEFAULTS, EMPHATIC, FUNCTION, INNER_FILLERS, key, isTrunc };
