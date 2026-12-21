// Decupagem por interpretação com o Claude (API da Anthropic).
// Recebe as frases (já com a sugestão das regras) e devolve quais cortar.

const API_URL = "https://api.anthropic.com/v1/messages";
const DEFAULT_MODEL = "claude-sonnet-5-5";

const SYSTEM = `Você é um editor experiente de vídeos falados para YouTube (uma pessoa falando para a câmera, em português).
Você recebe a transcrição BRUTA da gravação, dividida em frases numeradas. A pessoa grava errando e repetindo: refaz frases, recomeça do meio, regrava blocos inteiros (às vezes com outras palavras e minutos depois), faz comentários para si mesma e para no meio das frases.

Sua tarefa: decidir quais frases CORTAR para que o texto que sobra seja o vídeo final, limpo e contínuo.

Critérios:
- Quando uma frase ou um BLOCO de frases foi regravado, mantenha só a ÚLTIMA versão completa e boa; corte as versões anteriores inteiras, incluindo fragmentos que pertenciam a uma tentativa descartada. Reconheça regravações pelo SENTIDO, não só por palavras iguais.
- Corte começos falsos, frases interrompidas ("..."), palavras soltas, e trechos que foram corrigidos logo em seguida.
- Corte comentários que não são para o público (ex.: falar consigo mesmo, "calma aí", "de novo", "vou repetir", reclamar do erro).
- NÃO corte repetições intencionais de estilo (enumerações, ênfase, ex.: "Nada de produtivo... Nada de útil...") quando fazem parte do discurso.
- O texto mantido, lido em ordem, deve fazer sentido do começo ao fim, sem ideias duplicadas e sem frases órfãs.
- A coluna "regras" mostra o que um algoritmo simples sugeriu; use como pista, mas a decisão é sua.

Responda APENAS com JSON, sem texto antes ou depois, no formato:
{"cortar":[{"id":0,"motivo":"curto, em português"}]}
A lista "cortar" é a decisão FINAL completa: toda frase que não estiver nela será mantida.`;

function fmtTime(s) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

function buildUserMessage(phrases) {
  const lines = phrases.map((p) =>
    `${p.id} | ${fmtTime(p.start)} | regras: ${p.keep ? "manter" : "cortar (" + (p.reason || "") + ")"} | ${p.text}`);
  return "Frases (id | tempo | sugestão das regras | texto):\n\n" + lines.join("\n");
}

function extractJson(text) {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("a IA não devolveu JSON");
  return JSON.parse(text.slice(a, b + 1));
}

// Aplica a decisão da IA nas frases. Devolve quantas mudaram.
function applyDecision(phrases, decision) {
  const cut = new Map();
  for (const c of (decision && decision.cortar) || []) {
    const id = Number(c.id);
    if (Number.isInteger(id)) cut.set(id, String(c.motivo || "IA"));
  }
  let changed = 0;
  for (const p of phrases) {
    if (p.isMarker) continue;
    const shouldCut = cut.has(p.id);
    if (shouldCut === !p.keep) {
      if (shouldCut) p.reason = "IA: " + cut.get(p.id);
      continue;
    }
    changed++;
    p.keep = !shouldCut;
    p.reason = shouldCut ? "IA: " + cut.get(p.id) : null;
  }
  return changed;
}

async function decideWithClaude(phrases, apiKey, opts = {}) {
  return extractJson(await callClaude(SYSTEM, buildUserMessage(phrases), apiKey, opts));
}

// Chamada genérica à API (devolve o texto da resposta).
async function callClaude(system, user, apiKey, opts = {}) {
  const body = {
    model: opts.model || DEFAULT_MODEL,
    max_tokens: opts.maxTokens || 8000,
    system,
    messages: [{ role: "user", content: user }],
  };
  const res = await fetch(API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify(body),
  });
  const txt = await res.text();
  if (!res.ok) {
    let msg = txt;
    try { msg = JSON.parse(txt).error.message; } catch (_) {}
    throw new Error(`API ${res.status}: ${msg}`);
  }
  const data = JSON.parse(txt);
  return (data.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
}

module.exports = { decideWithClaude, callClaude, applyDecision, buildUserMessage, extractJson, SYSTEM, DEFAULT_MODEL };
