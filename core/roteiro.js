// Compara a fala com o roteiro (roteiro.txt na pasta do vídeo, escrito pelo
// Estúdio). Serve para:
//  a) escolher entre duas tentativas da mesma frase a mais fiel ao roteiro;
//  b) marcar frases que não estão no roteiro ("fora do roteiro") — só marca,
//     NUNCA corta: quem decide é o usuário.
const fs = require("fs");
const path = require("path");

const FILE = "roteiro.txt";

const STOP = new Set(("a o as os e é de da do das dos em na no nas nos um uma uns umas que se me te eu você vocês " +
  "ele ela com pra pro por para mas ou isso esse essa então tipo aí lá já né muito mais foi era ser ter tem " +
  "ao à aos meu minha seu sua sim não the").split(" "));

const normalizeWord = (w) => String(w).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
const tokens = (s) => String(s).split(/\s+/).map(normalizeWord).filter(Boolean);

function lev1(a, b) {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}
// palavra igual, com erro de transcrição de 1 letra, ou uma cortada no meio ("perfecci" ~ "perfeccionismo")
const wordEq = (a, b) => lev1(a, b) || (a.length >= 5 && b.startsWith(a)) || (b.length >= 5 && a.startsWith(b));
const weight = (w) => (STOP.has(w) ? 0.3 : 1);

// Texto do roteiro -> { lines: [texto], toks: [palavra], lineOf: [índice da linha de cada palavra] }
function parse(text) {
  const clean = String(text || "").replace(/^\uFEFF/, "").replace(/\r/g, "");
  const lines = [];
  for (const raw of clean.split("\n")) {
    const t = raw.replace(/^\s*([-*•#>]+|\d+[.)])\s*/, "").trim();
    if (!t) continue;
    // linhas longas viram frases
    for (const s of t.split(/(?<=[.!?…])\s+/)) if (tokens(s).length) lines.push(s.trim());
  }
  const toks = [], lineOf = [];
  lines.forEach((l, i) => { for (const w of tokens(l)) { toks.push(w); lineOf.push(i); } });
  return { lines, toks, lineOf };
}

function load(dir) {
  if (!dir) return null;
  const f = path.join(dir, FILE);
  try {
    if (!fs.existsSync(f)) return null;
    const r = parse(fs.readFileSync(f, "utf8"));
    return r.toks.length >= 5 ? r : null;
  } catch (_) { return null; }
}

// Melhor encaixe da frase num trecho CONTÍGUO do roteiro (alinhamento local):
// soma o peso das palavras da frase que aparecem em ordem no roteiro e
// desconta um pouco por palavra do roteiro pulada no meio do trecho.
const SKIP = 0.1;
function matchPhrase(phraseToks, script) {
  const P = phraseToks, S = script.toks;
  const total = P.reduce((s, w) => s + weight(w), 0);
  if (!P.length || !S.length || !total) return { score: 0, at: -1, line: -1 };
  let prev = new Float64Array(S.length + 1); // linha i-1
  let cur = new Float64Array(S.length + 1);
  for (let i = 1; i <= P.length; i++) {
    const w = weight(P[i - 1]);
    cur[0] = 0;
    for (let j = 1; j <= S.length; j++) {
      let best = prev[j];                                 // palavra da frase fora do roteiro
      const skip = cur[j - 1] - SKIP;                     // palavra do roteiro pulada
      if (skip > best) best = skip;
      if (wordEq(P[i - 1], S[j - 1]) && prev[j - 1] + w > best) best = prev[j - 1] + w;
      cur[j] = best > 0 ? best : 0;                       // o trecho pode começar em qualquer ponto
    }
    [prev, cur] = [cur, prev];
  }
  let best = 0, at = -1;
  for (let j = 1; j <= S.length; j++) if (prev[j] > best) { best = prev[j]; at = j - 1; }
  return { score: Math.min(1, best / total), at, line: at >= 0 ? script.lineOf[at] : -1 };
}

// Marca cada frase com p.script = { score, line } e p.offScript (frase com
// pelo menos 3 palavras de conteúdo que não bate com nenhum trecho do roteiro).
function annotate(phrases, script, opts = {}) {
  const minScore = opts.offScriptScore ?? 0.5;
  if (!script || !script.toks.length) return phrases;
  for (const p of phrases) {
    delete p.offScript; delete p.script;
    if (p.isMarker) continue;
    const t = p.norm || tokens(p.text);
    const content = t.filter((w) => !STOP.has(w)).length;
    const m = matchPhrase(t, script);
    p.script = { score: Math.round(m.score * 100) / 100, line: m.line };
    if (content >= 3 && m.score < minScore) p.offScript = true;
  }
  return phrases;
}

module.exports = { FILE, parse, load, matchPhrase, annotate, tokens };
