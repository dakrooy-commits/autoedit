// Núcleo da decupagem: palavras -> frases -> marca retakes, começos falsos,
// correções no meio da frase, marcador ("corta") e muletas -> segmentos.
// Tempos em segundos da SEQUÊNCIA.
//
// Estas são as regras "offline". A interpretação mais fina (blocos inteiros
// regravados com outras palavras, comentários fora do roteiro) fica com a IA
// (ver ai.js), que trabalha em cima destas frases.

const rep = require("./repeticoes.js");
const ret = require("./retomadas.js");
const roteiro = require("./roteiro.js");

const DEFAULTS = {
  gapSplit: 0.55,        // pausa (s) que separa uma frase da outra
  padIn: 0.10,
  padOut: 0.18,
  mergeGap: 0.30,
  retakeLookahead: 6,    // quantas frases à frente procurar a nova tentativa
  retakeWindow: 60,      // recomeço "perto": até 60 s
  longRetakeWindow: 300, // bloco regravado: até 5 min depois (exige abertura bem parecida)
  abandonPause: 10,      // frase interrompida + pausa maior que isso = abandonada
  retakeMinWords: 3,     // palavras iniciais parecidas para contar como retake
  retakeSimilarity: 0.6,
  // limites ajustáveis pelo "aprender" (correções do usuário); estes são os padrões
  restartMinWords: 3,    // palavras iguais para achar um recomeço no meio da frase
  falseStartMaxWords: 5, // tamanho máximo de um começo falso
  retakeRatio: 0.75,     // fração do começo que precisa bater (retake perto)
  longRetakeRatio: 0.8,  // idem para bloco regravado longe
  stutters: true,        // corta gaguejos/repetições dentro da frase (palavra a palavra)
  markerWords: ["corta"],
  fillerWords: ["hã", "ãh", "ahn", "hum", "humm", "hmm", "eh", "éé", "ah", "uh", "um"],
};

function normalizeWord(w) {
  return String(w)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function normList(list) {
  return new Set((list || []).map(normalizeWord).filter(Boolean));
}

// Palavras "iguais" com tolerância (da/das, tava/estava não, mas typo sim).
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}
function same(a, b) {
  if (a === b) return true;
  if (a.length < 2 || b.length < 2) return false;
  return lev(a, b) <= 1;
}

const ENDS_SENTENCE = /[.!?…]["')\]]*$/;
const ABANDONED = /(\.\.\.|…)["')\]]*$/;

// 1) Agrupa palavras em frases: quebra em pausa ou pontuação final.
//    "..." no fim indica frase abandonada (tentativa interrompida).
function buildPhrases(words, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const markers = normList(o.markerWords);
  const phrases = [];
  let cur = [];
  const flush = (isMarker = false) => {
    if (!cur.length) return;
    phrases.push(makePhrase(phrases.length, cur, isMarker));
    cur = [];
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = words[i - 1];
    if (markers.has(normalizeWord(w.text))) {
      flush();
      cur = [w];
      flush(true);
      continue;
    }
    if (prev && cur.length && w.start - prev.end > o.gapSplit) flush();
    cur.push(w);
    if (ENDS_SENTENCE.test(w.text)) flush();
  }
  flush();
  return phrases;
}

function makePhrase(id, words, isMarker) {
  const text = words.map((w) => w.text).join(" ");
  return {
    id,
    words,
    start: words[0].start,
    end: words[words.length - 1].end,
    text,
    norm: words.map((w) => normalizeWord(w.text)).filter(Boolean),
    abandoned: ABANDONED.test(text),
    keep: !isMarker,
    reason: isMarker ? "marcador" : null,
    isMarker: !!isMarker,
  };
}

function renumber(phrases) {
  phrases.forEach((p, i) => (p.id = i));
  return phrases;
}

// Similaridade entre o começo de duas frases (LCS com palavras "iguais").
function prefixMatches(a, b, k) {
  const A = a.slice(0, k), B = b.slice(0, k);
  const dp = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
  for (let i = 1; i <= A.length; i++)
    for (let j = 1; j <= B.length; j++)
      dp[i][j] = same(A[i - 1], B[j - 1]) ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[A.length][B.length];
}
function prefixSimilarity(a, b, k) {
  return prefixMatches(a, b, k) / Math.max(1, Math.min(a.length, b.length, k));
}

// Onde as primeiras `m` palavras de b aparecem dentro de a (a partir de 1).
function findRestart(a, b, m) {
  if (b.length < m || a.length <= m) return -1;
  for (let p = a.length - m; p >= 1; p--) {
    let ok = true;
    for (let q = 0; q < m && ok; q++) ok = same(a[p + q], b[q]);
    if (ok) return p;
  }
  return -1;
}

// Divide uma frase em duas (para cortar só o final dela).
function splitPhrase(p, normIndex) {
  // normIndex conta só palavras com texto normalizado; mapeia para índice real.
  let real = -1, seen = -1;
  for (let i = 0; i < p.words.length; i++) {
    if (normalizeWord(p.words[i].text)) seen++;
    if (seen === normIndex) { real = i; break; }
  }
  if (real <= 0) return null;
  const head = makePhrase(p.id, p.words.slice(0, real), false);
  const tail = makePhrase(p.id, p.words.slice(real), false);
  return [head, tail];
}

// Comentários fora do roteiro (falar consigo mesmo durante a gravação).
const ASIDES = ["calma ai", "pera ai", "perai", "espera ai", "vou de novo", "vou repetir", "deixa eu repetir",
  "deixa eu falar de novo", "errei", "de novo de novo", "comeca de novo", "vamos de novo"];

// Palavra cortada no meio ("can..." de "canais", "perfecci..." de "perfeccionismo").
function sameOrTruncated(a, b) {
  return same(a, b) || (a.length >= 3 && b.startsWith(a)) || (b.length >= 3 && a.startsWith(b));
}

// Quantas palavras de `a` (todas) aparecem, em ordem, no começo de `b`.
function lcsCount(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = sameOrTruncated(a[i - 1], b[j - 1]) ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[a.length][b.length];
}

// b é um recomeço de a? (mesma abertura de frase)
function isRestartOf(a, b, distance, o) {
  if (!a.norm.length || !b.norm.length) return false;
  const k = Math.min(a.norm.length, b.norm.length, 8);
  const startsAlike = a.norm.slice(0, 2).some((w) => b.norm.slice(0, 2).some((x) => sameOrTruncated(w, x)));
  if (!startsAlike) return false;
  // Um fragmento curto não "refaz" uma frase longa.
  if (a.norm.length >= o.retakeMinWords && b.norm.length < Math.min(3, a.norm.length)) return false;
  const m = lcsCount(a.norm.slice(0, k), b.norm.slice(0, k));
  // Frase curta (até 3 palavras): tem que ser exatamente o começo da outra.
  if (a.norm.length < o.retakeMinWords)
    return b.norm.length > a.norm.length && a.norm.every((w, q) => sameOrTruncated(w, b.norm[q]));
  if (distance <= o.retakeWindow) return m >= (k >= 5 ? 4 : Math.max(2, k - 1)) && m / k >= o.retakeRatio;
  // Longe (bloco regravado minutos depois): exige abertura bem parecida.
  return m >= 5 && m / k >= o.longRetakeRatio;
}

// Lista intencional: "Nada de produtivo... Nada de útil..." (só a última palavra muda).
function isParallel(a, b) {
  const n = a.norm.length;
  if (n < 3 || n > 6 || b.norm.length < n || b.norm.length - n > 2) return false;
  for (let i = 0; i < n - 1; i++) if (!same(a.norm[i], b.norm[i])) return false;
  const x = a.norm[n - 1], y = b.norm[n - 1];
  return !sameOrTruncated(x, y) && x.length >= 4 && y.length >= 4;
}

// 2) Marca o que sai.
function markCuts(phrasesIn, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const fillers = normList(o.fillerWords);
  const rules = o.retakeMinWords < 99;
  let phrases = phrasesIn;
  const cutP = (p, reason, extra) => { if (p.keep) { p.keep = false; p.reason = reason; Object.assign(p, extra || {}); } };

  // a) Recomeço no meio da frase: corta só o final da anterior.
  if (rules) {
    const out = [];
    for (let i = 0; i < phrases.length; i++) {
      const a = phrases[i], b = phrases[i + 1];
      if (b && !a.isMarker && !b.isMarker && b.start - a.end < 4) {
        let p = findRestart(a.norm, b.norm, o.restartMinWords);
        if (p <= 0 && a.abandoned) p = findRestart(a.norm, b.norm, 2);
        const parts = p > 0 ? splitPhrase(a, p) : null;
        if (parts) {
          const [head, tail] = parts;
          tail.keep = false;
          tail.reason = "refeito na frase seguinte";
          tail.redoneBy = b;
          tail.head = head;
          // Se o que sobra é só um começo falso do recomeço ("E é por isso," -> "E é exatamente por isso"), sai também.
          if (head.norm.length <= 5 && lcsCount(head.norm, b.norm.slice(0, head.norm.length + 2)) >= head.norm.length - (head.norm.length >= 4 ? 1 : 0)) {
            head.keep = false;
            head.reason = "começo falso";
          }
          out.push(head, tail);
          continue;
        }
      }
      out.push(a);
    }
    phrases = renumber(out);
  }

  // Roteiro (se houver): quanto cada frase bate com ele; marca "fora do roteiro" (só marca).
  if (o.roteiro) roteiro.annotate(phrases, o.roteiro, o);

  // b) Marcador ("corta"): sai junto com a frase anterior.
  phrases.forEach((p, i) => {
    if (!p.isMarker) return;
    for (let j = i - 1; j >= 0; j--) {
      if (phrases[j].isMarker) break;
      if (phrases[j].keep) { cutP(phrases[j], "antes do marcador"); break; }
    }
  });

  // c) Muletas e comentários fora do roteiro.
  for (const p of phrases) {
    if (!p.keep || !p.norm.length) continue;
    if (p.norm.every((w) => fillers.has(w))) { cutP(p, "muleta"); continue; }
    const t = " " + p.norm.join(" ") + " ";
    if (ASIDES.some((x) => t.includes(" " + x + " "))) cutP(p, "comentário fora do roteiro");
  }

  if (!rules) return phrases;

  // d) Recomeço: ao voltar para uma frase já dita, sai TUDO desde a versão
  //    anterior até o recomeço (inclusive o que veio depois dela).
  for (let j = 1; j < phrases.length; j++) {
    const b = phrases[j];
    if (b.isMarker || !b.norm.length) continue;
    let first = -1;
    for (let i = j - 1; i >= 0; i--) {
      const a = phrases[i];
      const distance = b.start - a.end;
      if (distance > o.longRetakeWindow) break;
      if (!a.keep || a.isMarker) continue;
      if (isParallel(a, b)) continue;
      if (isRestartOf(a, b, distance, o)) first = i; // continua procurando a versão mais antiga
    }
    if (first >= 0 && first === j - 1 && o.roteiro && closerToScript(phrases[first], b)) {
      // a tentativa anterior é a do roteiro e a nova fugiu dele: fica a anterior
      cutP(b, "retake (mais longe do roteiro)", { retakeOf: phrases[first].id });
      continue;
    }
    if (first >= 0) {
      const a = phrases[first];
      const distance = b.start - a.end;
      for (let x = first; x < j; x++)
        cutP(phrases[x], x === first ? (a.abandoned ? "tentativa interrompida" : "retake") : "parte da tentativa anterior", { retakeOf: b.id });
      if (first < j - 1 || distance > o.retakeWindow) a.reason += ` (refeito em ${fmt(b.start)})`;
    }
  }

  // e) Começos falsos: frase interrompida curta cujas palavras reaparecem logo depois.
  for (let i = 0; i < phrases.length; i++) {
    const a = phrases[i];
    if (!a.keep || !a.abandoned || a.norm.length > o.falseStartMaxWords) continue;
    const next = phrases.slice(i + 1, i + 3).filter((p) => !p.isMarker);
    if (!next.length || next[0].start - a.end > 5) continue;
    if (isParallel(a, next[0])) continue;
    const overlap = (b) => a.norm.filter((w) => b.norm.slice(0, 12).some((x) => sameOrTruncated(w, x))).length;
    if (a.norm.length <= 2 || next.some((b) => overlap(b) >= 2)) cutP(a, "começo falso");
  }

  // f) Frase interrompida seguida de pausa longa: a pessoa parou e mudou de rumo.
  for (let i = 0; i < phrases.length - 1; i++) {
    const a = phrases[i];
    if (a.keep && a.abandoned && phrases[i + 1].start - a.end >= o.abandonPause) cutP(a, "tentativa abandonada");
  }

  // g) Tentativa interrompida que não leva a nada (só vem corte depois, até o fim
  //    ou até um comentário fora do roteiro).
  for (let i = phrases.length - 1; i >= 0; i--) {
    const a = phrases[i];
    if (!a.keep || !a.abandoned) continue;
    let deadEnd = true;
    for (let j = i + 1; j < phrases.length; j++) {
      if (phrases[j].reason === "comentário fora do roteiro") break;
      if (phrases[j].keep) { deadEnd = false; break; }
    }
    if (deadEnd) cutP(a, "tentativa que não continua");
  }

  // h) Se o recomeço de um final foi descartado por não levar a nada (e não
  //    porque foi refeito de novo depois), o final original volta.
  const deadReasons = ["tentativa que não continua", "comentário fora do roteiro", "tentativa abandonada"];
  for (const p of phrases) {
    if (!p.keep && p.redoneBy && !p.redoneBy.keep && p.reason === "refeito na frase seguinte" &&
        p.head && p.head.keep && deadReasons.includes(p.redoneBy.reason)) {
      p.keep = true;
      p.reason = null;
    }
  }

  // i) Gaguejos e repetições dentro das frases que ficam (corte palavra a palavra).
  if (o.stutters) applyStutters(phrases, o);
  // j) Retomadas no meio da fala corrida (blocos longos do Whisper), atravessando as frases.
  if (o.retomadas !== false) applyRetomadas(phrases, o);
  return phrases;
}

function applyRetomadas(phrases, o) {
  const flat = [];
  for (const p of phrases) {
    if (!p.keep || p.isMarker || !p.words) continue;
    const already = new Set();
    for (const [a, b] of p.wordCuts || []) for (let t = a; t <= b; t++) already.add(t);
    p.words.forEach((w, idx) => { if (!already.has(idx)) flat.push({ w, p, idx }); });
  }
  if (flat.length < 6) return;
  const { cut } = ret.findRetomadas(flat.map((x) => x.w), o);
  const byPhrase = new Map();
  flat.forEach((x, t) => { if (cut[t]) { if (!byPhrase.has(x.p)) byPhrase.set(x.p, new Set()); byPhrase.get(x.p).add(x.idx); } });
  for (const [p, set] of byPhrase) {
    const prev = new Set();
    for (const [a, b] of p.wordCuts || []) for (let t = a; t <= b; t++) prev.add(t);
    const all = new Set([...prev, ...set]);
    if (all.size >= p.words.length) { // a frase inteira era tentativa
      p.keep = false; p.reason = "refeito logo em seguida";
      delete p.wordCuts; delete p.cutSpans; delete p.wordCutKinds;
      continue;
    }
    const flags = p.words.map((_, t) => all.has(t));
    const ranges = [];
    for (let t = 0; t < flags.length; t++) {
      if (!flags[t]) continue;
      let u = t; while (u + 1 < flags.length && flags[u + 1]) u++;
      ranges.push([t, u]); t = u;
    }
    const oldKinds = new Map((p.wordCuts || []).map((r, q) => [r[0] + ":" + r[1], (p.wordCutKinds || [])[q]]));
    p.wordCuts = ranges;
    p.cutSpans = rep.cutSpans(p.words, ranges);
    p.wordCutKinds = ranges.map((r) => oldKinds.get(r[0] + ":" + r[1]) || "retomada");
  }
}

function applyStutters(phrases, o) {
  for (const p of phrases) {
    delete p.wordCuts; delete p.cutSpans;
    if (!p.keep || p.isMarker || !p.words || p.words.length < 2) continue;
    const { ranges, kinds } = rep.findStutters(p.words, o);
    if (!ranges.length) continue;
    p.wordCuts = ranges;
    p.cutSpans = rep.cutSpans(p.words, ranges);
    p.wordCutKinds = kinds.map((x) => x.kind);
  }
}

// Entre duas tentativas seguidas, a anterior só ganha se for claramente a do
// roteiro (quase idêntica) e a nova tiver fugido dele. Na dúvida, fica a última.
function closerToScript(a, b) {
  if (!a.script || !b.script || a.abandoned) return false;
  if (a.norm.length < 0.6 * b.norm.length) return false;
  return a.script.score >= 0.9 && b.script.score < 0.6;
}

function fmt(s) {
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

// Pedaços de uma frase que ficam, descontando os cortes palavra a palavra.
// Cada pedaço: { s, e, cutBefore, cutAfter } (cutX = encosta num gaguejo cortado).
function phrasePieces(p) {
  const spans = (p.cutSpans || []).filter((c) => c[1] > c[0]).sort((a, b) => a[0] - b[0]);
  if (!spans.length) return [{ s: p.start, e: p.end, cutBefore: false, cutAfter: false }];
  const out = [];
  let t = p.start, cb = false;
  for (const [a, b] of spans) {
    if (a > t + 1e-6) out.push({ s: t, e: a, cutBefore: cb, cutAfter: true });
    t = Math.max(t, b);
    cb = true;
  }
  if (p.end > t + 1e-6) out.push({ s: t, e: p.end, cutBefore: cb, cutAfter: false });
  return out;
}

// 3) Frases mantidas -> segmentos [start, end] com respiros.
function keepSegments(phrases, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const segs = [];
  phrases.forEach((p, idx) => {
    if (!p.keep) return;
    const prevAny = phrases[idx - 1];
    const nextAny = phrases[idx + 1];
    const pieces = phrasePieces(p);
    pieces.forEach((pc, k) => {
      // dentro da frase, colado no gaguejo cortado: sem respiro (o corte é exato)
      let s = pc.cutBefore ? pc.s : pc.s - o.padIn;
      let e = pc.cutAfter ? pc.e : pc.e + o.padOut;
      if (k === 0) {
        if (prevAny && !prevAny.keep) s = Math.max(s, (prevAny.end + p.start) / 2);
        if (prevAny && prevAny.keep) s = Math.max(s, prevAny.end);
      }
      if (k === pieces.length - 1 && nextAny && !nextAny.keep) e = Math.min(e, (p.end + nextAny.start) / 2);
      s = Math.max(0, s);
      if (o.mediaDuration) e = Math.min(e, o.mediaDuration);
      if (e > s) segs.push({ start: s, end: e, phrases: [p.id], cutBefore: pc.cutBefore });
    });
  });
  const merged = [];
  for (const sg of segs) {
    const last = merged[merged.length - 1];
    if (last && !sg.cutBefore && sg.start - last.end <= o.mergeGap) {
      last.end = Math.max(last.end, sg.end);
      for (const id of sg.phrases) if (!last.phrases.includes(id)) last.phrases.push(id);
    } else merged.push({ start: sg.start, end: sg.end, phrases: [...sg.phrases] });
  }
  return merged;
}

function analyze(words, opts = {}) {
  const phrases = markCuts(buildPhrases(words, opts), opts);
  return { phrases, segments: keepSegments(phrases, opts) };
}

function summarize(phrases, segments, mediaDuration) {
  const kept = segments.reduce((s, g) => s + (g.end - g.start), 0);
  const cut = phrases.filter((p) => !p.keep && !p.isMarker).length;
  return {
    original: mediaDuration || (phrases.length ? phrases[phrases.length - 1].end : 0),
    final: kept,
    cuts: segments.length,
    removidas: cut,
    marcadores: phrases.filter((p) => p.isMarker).length,
  };
}

module.exports = {
  DEFAULTS, normalizeWord, buildPhrases, markCuts, keepSegments, phrasePieces, analyze, summarize, prefixSimilarity, same,
};
