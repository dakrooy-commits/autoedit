// Blocos do vídeo: roteiro final (no tempo da sequência montada, com as correções à mão),
// prompt para o Claude dividir em blocos, leitura da resposta e o texto com *destaques*.
const { buildLines } = require("./registro.js");
const { findJsonText, looseParse } = require("./prompt.js");

// palavras no tempo da gravação original → tempo da sequência final (pelos clipes de voz dela)
function originalToFinal(words, origVoice, finalLayers) {
  const paths = new Set(origVoice.map((i) => i.path));
  const clips = finalLayers.filter((l) => l.type === "audio" && paths.has(l.path)).map((l) => ({ path: l.path, srcIn: l.srcIn, srcOut: l.srcIn + (l.seqEnd - l.seqStart), seqStart: l.seqStart }));
  const out = [];
  for (const w of words) {
    const m = (w.start + w.end) / 2;
    const it = origVoice.find((i) => m >= i.start && m < i.end);
    if (!it) continue;
    const src = it.in + (m - it.start);
    const c = clips.find((c) => c.path === it.path && src >= c.srcIn && src < c.srcOut);
    if (!c) continue; // palavra cortada da versão final
    const t = c.seqStart + (src - c.srcIn);
    const half = (w.end - w.start) / 2;
    out.push({ text: w.text, start: Math.max(c.seqStart, t - half), end: t + half });
  }
  out.sort((a, b) => a.start - b.start);
  // a sobreposição dos cortes repete palavra: tira a duplicata colada
  return out.filter((w, i) => i === 0 || !(w.text === out[i - 1].text && w.start - out[i - 1].start < 0.3));
}

const mmss = (t) => { const s = Math.max(0, Math.floor(t)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };

function scriptLines(finalWords) { return buildLines(finalWords, { soft: 22, hard: 34 }); }

function buildPrompt(lines, ctx = {}) {
  return `Você é o editor do canal "dakrooy" (YouTube, voz narrando por cima de gameplay). Abaixo está o roteiro FINAL, já decupado, do vídeo${ctx.titulo ? ` "${ctx.titulo}"` : ""}, em linhas numeradas com o tempo no vídeo final.

Divida o vídeo em BLOCOS: as grandes partes do conteúdo (cada ponto, dica, etapa ou virada de assunto). Na troca de cada bloco vai aparecer uma tela de título na tela.

Regras:
- A abertura (gancho + "se você não me conhece…") NÃO ganha tela: o primeiro bloco começa quando entra o primeiro assunto de verdade.
- O final (comentários, despedida) não ganha tela.
- De 3 a 8 blocos, nada de bloco com menos de ~40 s.
- "linha": a linha onde o bloco COMEÇA (a primeira frase do assunto novo).
- "nome": "Bloco *1*", "Bloco *2*"… (o número entre asteriscos fica rosa). Se o bloco tiver um nome natural curto (ex.: "Primeira dica"), pode usar, com 1 palavra entre *asteriscos*.
- "frase": até 7 palavras resumindo o bloco, com 1 ou 2 palavras-chave entre *asteriscos* (ficam rosa). Sem ponto final.

Responda só com um resumo de 1 linha e UM bloco \`\`\`json:
\`\`\`json
{ "blocos": [
  { "linha": 14, "nome": "Bloco *1*", "frase": "O problema nunca foi o *tutorial*" }
] }
\`\`\`

ROTEIRO FINAL (${lines.length} linhas):
${lines.map((l) => `L${l.n} [${mmss(l.start)}] ${l.text}`).join("\n")}
`;
}

function parseBlocos(text, lines) {
  const raw = findJsonText(text);
  if (!raw) throw new Error("Não achei o JSON na resposta. Copie a resposta inteira do Claude (com o bloco ```json).");
  let j;
  try { j = looseParse(raw); } catch (_) { throw new Error("O JSON da resposta está quebrado. Peça pro Claude mandar de novo só o bloco JSON."); }
  const list = Array.isArray(j) ? j : j.blocos || j.blocks;
  if (!Array.isArray(list) || !list.length) throw new Error('A resposta não tem a lista "blocos".');
  const byN = new Map(lines.map((l) => [l.n, l]));
  const avisos = [];
  const blocos = [];
  list.forEach((b, i) => {
    const n = Number(String(b.linha ?? b.line ?? "").replace(/^L/i, ""));
    const l = byN.get(n);
    if (!l) { avisos.push(`Bloco ${i + 1}: a linha ${b.linha} não existe.`); return; }
    blocos.push({ t: Math.round(l.start * 100) / 100, nome: String(b.nome || `Bloco *${i + 1}*`).trim(), frase: String(b.frase || "").replace(/\.\s*$/, "").trim(), on: true, linha: n });
  });
  blocos.sort((a, b) => a.t - b.t);
  return { blocos, avisos };
}

// "Texto *simples* sobre" → [{text:"Texto ", pink:false}, {text:"simples", pink:true}, ...]
function markup(s) {
  const out = [];
  String(s || "").split(/(\*[^*]+\*)/).forEach((p) => {
    if (!p) return;
    if (/^\*[^*]+\*$/.test(p)) out.push({ text: p.slice(1, -1), pink: true });
    else out.push({ text: p, pink: false });
  });
  return out;
}

// "1:23.4" / "83.4" / "1:23" → segundos
function parseTime(s) {
  const m = String(s).trim().replace(",", ".").match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  return (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2]);
}
const fmtTime = (t) => { const m = Math.floor(t / 60); const s = t - m * 60; return `${m}:${s.toFixed(1).padStart(4, "0")}`; };

// gameplay embaixo do insert: pedaços dos clipes da trilha de vídeo mais baixa na janela [t0, t1]
function gameplayPieces(finalLayers, t0, t1, isGameplay) {
  const vids = finalLayers.filter((l) => l.type === "video" && (!isGameplay || isGameplay(l)));
  if (!vids.length) return [];
  const low = Math.min(...vids.map((l) => l.track || 0));
  return vids.filter((l) => (l.track || 0) === low && l.seqEnd > t0 && l.seqStart < t1).sort((a, b) => a.seqStart - b.seqStart).map((l) => {
    const a = Math.max(t0, l.seqStart), b = Math.min(t1, l.seqEnd);
    return { path: l.path, src: l.srcIn + (a - l.seqStart), len: b - a, at: a - t0 };
  });
}

module.exports = { originalToFinal, scriptLines, buildPrompt, parseBlocos, markup, parseTime, fmtTime, gameplayPieces, mmss };
