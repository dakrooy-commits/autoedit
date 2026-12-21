// Aprende com as correções do usuário na lista do Decupar.
//  - correcoes.jsonl: uma linha por virada (sai->fica ou fica->sai), com a frase,
//    as vizinhas, as características e a regra que tinha decidido.
//  - ajustes-decupagem.json: limites por regra, recalculados das correções.
// Simples e determinístico: só deixa regras MAIS RÍGIDAS (cortar menos), dentro
// de limites seguros. Nunca afrouxa além do padrão (cortar fala boa é pior).
const fs = require("fs");
const path = require("path");
const dec = require("./decupagem.js");
const { STUTTER_DEFAULTS } = require("./repeticoes.js");

const CORRECOES = "correcoes.jsonl";
const AJUSTES = "ajustes-decupagem.json";
const STEP = 3;          // a cada 3 restaurações da mesma regra, um passo mais rígido
const MIN_RATE = 0.1;    // ...desde que seja pelo menos 10% do que a regra cortou

// regra (motivo do corte) -> parâmetro, direção e limite
const RULES = [
  { match: /^(retake|tentativa interrompida|parte da tentativa anterior)/, name: "retake",
        // (longRetakeRatio fica fora: mexer nele sozinho faz outro trecho virar "tentativa anterior")
    params: [{ key: "retakeRatio", step: 0.05, limit: 0.85 }] },
  { match: /^refeito na frase seguinte/, name: "recomeço no meio da frase",
    params: [{ key: "restartMinWords", step: 1, limit: 5 }] },
  { match: /^começo falso/, name: "começo falso",
    params: [{ key: "falseStartMaxWords", step: -1, limit: 3 }] },
  { match: /^tentativa abandonada/, name: "tentativa abandonada",
    params: [{ key: "abandonPause", step: 5, limit: 25 }] },
  { match: /^(repetição|palavra cortada|gaguejo)/, name: "gaguejo",
    params: [{ key: "stutterNeedsEvidence", step: true, limit: true }, { key: "stutterGap", step: 0.1, limit: 0.5 }] },
];

const round = (x) => Math.round(x * 1000) / 1000;

// Características da frase que ajudam a entender a correção depois.
function features(p, prev, next) {
  const n = String(p.text || "").split(/\s+/).filter(Boolean).length;
  return {
    palavras: n,
    duracao: round(p.end - p.start),
    interrompida: /(\.\.\.|…)["')\]]*$/.test(p.text || ""),
    pausaAntes: prev ? round(p.start - prev.end) : null,
    pausaDepois: next ? round(next.start - p.end) : null,
    gaguejos: (p.wordCuts || []).length,
    foraDoRoteiro: !!p.offScript,
    roteiro: p.script ? p.script.score : null,
  };
}

// Monta o registro de uma virada. phrases = lista do Decupar; i = índice da frase.
// rule = regra que tinha decidido ("mantida" se a regra tinha deixado ficar).
function makeRecord(phrases, i, { video = "", userKeep, rule, autoKeep, part = "frase" } = {}) {
  const p = phrases[i];
  const ctx = (q) => (q ? { text: q.text, start: round(q.start), end: round(q.end), keep: !!q.keep } : null);
  const before = [];
  for (let k = Math.max(0, i - 4); k < i; k++) before.push(ctx(phrases[k]));
  const after = [];
  for (let k = i + 1; k < Math.min(phrases.length, i + 3); k++) after.push(ctx(phrases[k]));
  return {
    ts: new Date().toISOString(),
    video,
    parte: part, // "frase" ou "gaguejo"
    frase: { text: p.text, start: round(p.start), end: round(p.end) },
    antes: before,
    depois: after,
    features: features(p, phrases[i - 1], phrases[i + 1]),
    regra: rule || (autoKeep ? "mantida" : "manual"),
    auto: autoKeep ? "fica" : "sai",
    usuario: userKeep ? "fica" : "sai",
  };
}

function record(dir, rec) {
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, CORRECOES), JSON.stringify(rec) + "\n", "utf8");
}

// Resumo de uma decupagem (quantas frases cada regra cortou), para saber a taxa de erro.
function summaryRecord(phrases, video) {
  const regras = {};
  for (const p of phrases) {
    if (p.isMarker) continue;
    for (const reason of [!p.keep && p.reason, ...(p.keep ? p.wordCutKinds || [] : [])]) {
      if (!reason) continue;
      const rule = RULES.find((x) => x.match.test(reason));
      if (rule) regras[rule.name] = (regras[rule.name] || 0) + 1;
    }
  }
  return { tipo: "resumo", ts: new Date().toISOString(), video, regras };
}

function readAll(dir) {
  const f = path.join(dir, CORRECOES);
  if (!fs.existsSync(f)) return [];
  const out = [];
  for (const line of fs.readFileSync(f, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch (_) { /* linha quebrada: ignora */ }
  }
  return out;
}

// Só a decisão FINAL de cada frase conta (virar e desvirar = nada).
function finalDecisions(records) {
  const last = new Map();
  for (const r of records) {
    if (!r || !r.frase || r.tipo === "resumo") continue;
    last.set(`${r.video}|${r.parte || "frase"}|${r.frase.start}`, r);
  }
  return [...last.values()].filter((r) => r.auto !== r.usuario);
}

// Correções -> ajustes. Determinístico: mesma entrada, mesma saída.
function learn(records) {
  const decisions = finalDecisions(records);
  const params = {};
  const motivos = [];
  const counts = {};
  for (const r of decisions) {
    if (r.auto !== "sai" || r.usuario !== "fica") continue; // só restaurações deixam a regra mais rígida
    const rule = RULES.find((x) => x.match.test(r.regra || ""));
    if (!rule) continue;
    counts[rule.name] = (counts[rule.name] || 0) + 1;
  }
  // total que cada regra cortou (último resumo de cada vídeo)
  const lastSummary = new Map();
  for (const r of records) if (r && r.tipo === "resumo") lastSummary.set(r.video, r);
  const totals = {};
  for (const r of lastSummary.values()) for (const [k, v] of Object.entries(r.regras || {})) totals[k] = (totals[k] || 0) + v;
  for (const rule of RULES) {
    const n = counts[rule.name] || 0;
    if (totals[rule.name] && n / totals[rule.name] < MIN_RATE) continue;
    const steps = Math.floor(n / STEP);
    if (!steps) continue;
    for (const p of rule.params) {
      const base = dec.DEFAULTS[p.key] ?? STUTTER_DEFAULTS[p.key];
      let v;
      if (typeof p.step === "boolean") v = p.limit;
      else {
        v = base + p.step * steps;
        v = p.step > 0 ? Math.min(p.limit, v) : Math.max(p.limit, v);
        v = round(v);
      }
      if (v !== base) params[p.key] = v;
    }
    motivos.push(`${rule.name}: você restaurou ${n} frase(s) que essa regra cortou → regra mais rígida`);
  }
  return { versao: 1, baseadoEm: decisions.length, params, motivos };
}

// Recalcula e salva. Devolve os ajustes (params vazio = tudo no padrão).
function relearn(dir) {
  const aj = learn(readAll(dir));
  try {
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, AJUSTES);
    fs.writeFileSync(f + ".tmp", JSON.stringify({ ...aj, atualizado: new Date().toISOString() }, null, 2), "utf8");
    fs.renameSync(f + ".tmp", f);
  } catch (_) {}
  return aj;
}

// Lê os ajustes salvos, validando cada valor contra os limites seguros.
function loadAjustes(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, AJUSTES), "utf8"));
    return safeParams(j.params || {});
  } catch (_) { return {}; }
}

function safeParams(params) {
  const out = {};
  for (const rule of RULES) for (const p of rule.params) {
    if (!(p.key in params)) continue;
    const v = params[p.key];
    if (typeof p.step === "boolean") { if (v === true) out[p.key] = true; continue; }
    if (typeof v !== "number" || !isFinite(v)) continue;
    const base = dec.DEFAULTS[p.key] ?? STUTTER_DEFAULTS[p.key];
    const lo = Math.min(base, p.limit), hi = Math.max(base, p.limit);
    out[p.key] = Math.min(hi, Math.max(lo, v));
  }
  return out;
}

module.exports = { CORRECOES, AJUSTES, RULES, makeRecord, summaryRecord, record, readAll, finalDecisions, learn, relearn, loadAjustes, safeParams, features };
