// Publicação: capítulos (com os tempos REAIS do vídeo final), títulos e descrição.
const { callClaude, extractJson } = require("./ai.js");
const { wordsOnTimeline } = require("./captions.js");

function fmt(t) {
  t = Math.max(0, Math.round(t));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function parseT(s) {
  const p = String(s).trim().split(":").map(Number);
  if (p.some(isNaN)) return NaN;
  return p.reduce((a, b) => a * 60 + b, 0);
}

// Roteiro final com marcas de tempo a cada frase (é o que a IA lê).
function finalScript(words, clips) {
  const tw = wordsOnTimeline(words, clips);
  const lines = [];
  let cur = [];
  for (const w of tw) {
    cur.push(w);
    if (/[.!?…]$/.test(w.text) || cur.length > 30) { lines.push(cur); cur = []; }
  }
  if (cur.length) lines.push(cur);
  return lines.map((ws) => `[${fmt(ws[0].start)}] ${ws.map((w) => w.text).join(" ")}`).join("\n");
}

const SYSTEM = `Você é especialista em YouTube no Brasil. Recebe o roteiro FINAL de um vídeo (já editado), com o tempo de cada frase entre colchetes.
Gere, em português do Brasil e no tom do criador (informal, jovem):
- "capitulos": de 4 a 10 capítulos para a descrição do YouTube. Use SOMENTE tempos que aparecem no roteiro; o primeiro é "0:00". Títulos curtos (até 40 caracteres), sem emojis.
- "titulos": 6 opções de título (até 70 caracteres), variadas: curiosidade, história pessoal, promessa.
- "descricao": 2 parágrafos curtos para a descrição, sem hashtags, sem inventar links.
- "tags": 10 tags.
Responda APENAS com JSON: {"capitulos":[{"tempo":"0:00","titulo":"..."}],"titulos":["..."],"descricao":"...","tags":["..."]}`;

// Regras do YouTube: começa em 0:00, pelo menos 3 capítulos, cada um com 10 s ou mais.
function fixChapters(caps, total) {
  let list = (caps || [])
    .map((c) => ({ t: parseT(c.tempo), titulo: String(c.titulo || "").trim() }))
    .filter((c) => !isNaN(c.t) && c.titulo && c.t < total)
    .sort((a, b) => a.t - b.t);
  if (!list.length) return [];
  list[0].t = 0;
  const out = [];
  for (const c of list) if (!out.length || c.t - out[out.length - 1].t >= 10) out.push(c);
  if (out.length > 1 && total - out[out.length - 1].t < 10) out.pop();
  return out.length >= 3 ? out.map((c) => ({ tempo: fmt(c.t), titulo: c.titulo })) : [];
}

async function generate(words, clips, apiKey, opts = {}) {
  const script = finalScript(words, clips);
  const total = Math.max(...clips.map((c) => c.start + c.dur));
  const txt = await callClaude(SYSTEM, `Duração do vídeo: ${fmt(total)}\n\nRoteiro final:\n${script}`, apiKey, { ...opts, maxTokens: 3000 });
  const j = extractJson(txt);
  return {
    capitulos: fixChapters(j.capitulos, total),
    titulos: (j.titulos || []).slice(0, 8),
    descricao: String(j.descricao || ""),
    tags: (j.tags || []).slice(0, 15),
  };
}

function descriptionText(r) {
  const caps = r.capitulos.length ? "\n\nCapítulos:\n" + r.capitulos.map((c) => `${c.tempo} ${c.titulo}`).join("\n") : "";
  return r.descricao + caps;
}

module.exports = { finalScript, fixChapters, generate, descriptionText, fmt, SYSTEM };
