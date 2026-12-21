// Retomadas dentro da fala corrida.
// O Whisper às vezes entrega blocos longos sem pontuação, e o retake fica no meio
// do bloco: "Desde pequeno eu sempre tive meu próprio comum Desde pequeno eu sempre
// tive meu próprio computador". Aqui a gente olha a sequência de palavras que ficaram
// (atravessando as frases) e corta a tentativa anterior quando o mesmo começo volta logo depois.
const rep = require("./repeticoes.js");

const DEFAULTS = {
  retomadaMinK: 3,         // tamanho mínimo do trecho que se repete (palavras)
  retomadaMaxK: 7,
  retomadaMaxSegundos: 40, // a 2ª tentativa tem que vir até X s depois da 1ª
  retomadaMaxCorte: 25,    // nunca corta mais que X s de uma vez
};

// Quantas palavras a 1ª tentativa pode ter seguido antes de recomeçar, conforme o tamanho da repetição.
function maxContinue(k) {
  if (k >= 5) return 12;
  if (k === 4) return 6;
  return 2;
}

const STARTERS = new Set(["e", "ou", "mas", "entao", "então", "porque", "tipo", "aí", "ai", "só", "so"]);
const ENDS_CLAUSE = /[.!?;,:…]["”')\]]*$/;

function findRetomadas(words, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const keys = words.map((w) => rep.key(w.text));
  const n = words.length;
  const cut = new Array(n).fill(false);
  const found = [];
  for (let i = 0; i < n; i++) {
    if (!keys[i]) continue;
    let hit = null;
    for (let k = Math.min(o.retomadaMaxK, n - i); k >= o.retomadaMinK && !hit; k--) {
      const gram = keys.slice(i, i + k);
      if (gram.some((x) => !x)) continue;
      const content = gram.filter((x) => !rep.FUNCTION.has(x)).length;
      if (content < (k >= 4 ? 1 : 2)) continue;
      const lim = maxContinue(k);
      for (let j = i + k; j <= i + k + lim && j + k <= n; j++) {
        if (words[j].start - words[i].start > o.retomadaMaxSegundos) break;
        let same = true;
        for (let t = 0; t < k; t++) if (keys[i + t] !== keys[j + t]) { same = false; break; }
        if (!same) continue;
        const c = j - i - k;
        // Pontuação dentro da 1ª tentativa = ela terminou uma ideia; é paralelismo de propósito
        // ("gostei muito de desenhar, sempre gostei muito de fazer música"). Retake de verdade sai corrido.
        let closed = false;
        for (let t = i; t < j; t++) if (ENDS_CLAUSE.test(words[t].text)) { closed = true; break; }
        if (closed) continue;
        // Repetição curta (3–4 palavras) só é retake se o que veio depois na 1ª tentativa
        // também aparece (ou começa a aparecer) na 2ª: "eu sempre tive meu | eu sempre tive meu próprio".
        // "eu sempre tive celular eu sempre tive acesso" é enumeração, fica.
        if (k <= 4 && c > 0) {
          const after = keys.slice(j + k, j + k + c + 3);
          const hits = keys.slice(i + k, j).filter((x) => after.some((y) => y === x || (x.length >= 2 && y.startsWith(x)))).length;
          if (hits < Math.ceil(c / 2)) continue;
        }
        if (words[j].start - words[i].start > o.retomadaMaxCorte) continue;
        hit = { i, j, k };
        break;
      }
    }
    if (hit) {
      // A 2ª tentativa costuma começar com 1–2 palavrinhas antes do trecho repetido ("E na época…"):
      // elas ficam. E se a tentativa velha também abria com um conectivo ("Ou até…"), ele sai.
      let lead = 0;
      while (lead < 2 && hit.j - lead - 1 > hit.i + hit.k - 1 && rep.FUNCTION.has(keys[hit.j - lead - 1])) lead++;
      hit.end = hit.j - lead;
      if (lead > 0 && hit.i > 0 && !cut[hit.i - 1] && STARTERS.has(keys[hit.i - 1]) && STARTERS.has(keys[hit.end]) && !ENDS_CLAUSE.test(words[hit.i - 1].text)) hit.i -= 1;
    }
    if (hit) {
      for (let t = hit.i; t < (hit.end ?? hit.j); t++) cut[t] = true;
      found.push(hit);
      i = hit.j - 1; // continua procurando a partir da tentativa que ficou
    }
  }
  return { cut, found };
}

module.exports = { findRetomadas, DEFAULTS };
