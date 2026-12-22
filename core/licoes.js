// Aprender com a edição do João: compara a sequência montada DEPOIS das correções dele
// com a decupagem que o AutoEdit entregou, palavra por palavra, no tempo da gravação original.
// O resultado vira "lições" que entram nos próximos prompts de decupagem.
const fs = require("fs");
const path = require("path");

function merge(iv) {
  const s = iv.filter((x) => x[1] > x[0]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const x of s) {
    if (out.length && x[0] <= out[out.length - 1][1] + 0.02) out[out.length - 1][1] = Math.max(out[out.length - 1][1], x[1]);
    else out.push([x[0], x[1]]);
  }
  return out;
}

// clipes de áudio da sequência final (qualquer trilha) → intervalos no tempo da sequência ORIGINAL
function finalToOriginal(origVoice, finalLayers) {
  const paths = new Set(origVoice.map((i) => i.path));
  const iv = [];
  for (const l of finalLayers) {
    if (l.type !== "audio" || !paths.has(l.path)) continue;
    const srcA = l.srcIn, srcB = l.srcIn + (l.seqEnd - l.seqStart);
    for (const it of origVoice) {
      if (it.path !== l.path) continue;
      const a = Math.max(srcA, it.in), b = Math.min(srcB, it.in + (it.end - it.start));
      if (b > a) iv.push([it.start + (a - it.in), it.start + (b - it.in)]);
    }
  }
  return merge(iv);
}

const inside = (iv, t) => { for (const [a, b] of iv) { if (t < a) return false; if (t <= b) return true; } return false; };

// words: palavras no tempo original; ours: segmentos que o AutoEdit montou; finalIv: o que ficou na edição final
function compare({ words, ours, finalIv, phrases }) {
  const oursIv = merge(ours.map((s) => [s.start, s.end]));
  const cls = words.map((w) => {
    const m = (w.start + w.end) / 2;
    const a = inside(oursIv, m), b = inside(finalIv, m);
    return a && !b ? "cortou" : !a && b ? "recolocou" : null;
  });
  const lineOf = (t) => (phrases || []).find((p) => t >= p.start - 0.05 && t <= p.end + 0.05);
  const spans = [];
  for (let i = 0; i < words.length; i++) {
    if (!cls[i]) continue;
    let j = i; while (j + 1 < words.length && cls[j + 1] === cls[i]) j++;
    const ws = words.slice(i, j + 1);
    const dur = ws[ws.length - 1].end - ws[0].start;
    // 1 palavra curtinha na borda = ajuste fino de corte, não é decisão de conteúdo
    if (ws.length > 1 || dur >= 0.35) {
      const p = lineOf(ws[0].start);
      const ctxA = words.slice(Math.max(0, i - 8), i).map((w) => w.text).join(" ");
      const ctxB = words.slice(j + 1, j + 9).map((w) => w.text).join(" ");
      spans.push({ tipo: cls[i], texto: ws.map((w) => w.text).join(" "), start: ws[0].start, end: ws[ws.length - 1].end, linha: p && (p.linha || p.id + 1), antes: ctxA, depois: ctxB, palavras: ws.length });
    }
    i = j;
  }
  const totalCortou = spans.filter((s) => s.tipo === "cortou").reduce((n, s) => n + s.palavras, 0);
  const totalRecolocou = spans.filter((s) => s.tipo === "recolocou").reduce((n, s) => n + s.palavras, 0);
  return { spans, totalCortou, totalRecolocou, palavras: words.length };
}

// ---- arquivo de lições (Documentos\AutoEdit\licoes.jsonl)
const fileOf = (autoDir) => path.join(autoDir, "licoes.jsonl");
function save(autoDir, video, spans) {
  const f = fileOf(autoDir);
  // refazer a comparação do mesmo vídeo substitui as lições antigas dele
  const old = load(autoDir).filter((l) => l.video !== video);
  const now = new Date().toISOString();
  const lines = [...old, ...spans.map((s) => ({ video, data: now, tipo: s.tipo, texto: s.texto, antes: s.antes, depois: s.depois }))];
  fs.mkdirSync(autoDir, { recursive: true });
  fs.writeFileSync(f + ".tmp", lines.map((l) => JSON.stringify(l)).join("\n") + (lines.length ? "\n" : ""));
  fs.renameSync(f + ".tmp", f);
  return lines.length;
}
function load(autoDir) {
  try { return fs.readFileSync(fileOf(autoDir), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; }
}

// trecho que entra no prompt de decupagem: as correções mais recentes, como exemplos
function promptSection(licoes, max = 30) {
  if (!licoes.length) return "";
  const recentes = licoes.slice(-max);
  const fmt = (l) => `- ${l.tipo === "cortou" ? "Eu CORTEI (você tinha deixado)" : "Eu RECOLOQUEI (você tinha cortado)"}: «${l.texto}»  —  contexto: …${l.antes} [${l.texto}] ${l.depois}…`;
  return `\nCORREÇÕES QUE EU FIZ À MÃO NAS ÚLTIMAS DECUPAGENS (aprenda com elas e não repita esses erros):\n${recentes.map(fmt).join("\n")}\n`;
}

// texto para colar no chat e pedir uma análise do que melhorar
function analysisPrompt(video, r) {
  const list = r.spans.map((s) => `- [${s.tipo === "cortou" ? "CORTEI" : "RECOLOQUEI"}]${s.linha ? ` L${s.linha}` : ""}: «${s.texto}»  (…${s.antes} [${s.texto}] ${s.depois}…)`).join("\n");
  return `Você fez a decupagem do meu vídeo "${video}" pelo registro. Depois eu corrigi a sequência à mão no Premiere. Comparando palavra por palavra:
- eu cortei mais ${r.totalCortou} palavras que você tinha deixado
- eu recoloquei ${r.totalRecolocou} palavras que você tinha cortado

Correções:
${list || "(nenhuma)"}

Analise o padrão desses erros: que tipo de repetição/retake você deixou passar e por quê? Que regra nova ou ajuste nas regras do prompt de decupagem evitaria isso nos próximos vídeos? Responda curto e direto, com as regras sugeridas numa lista.`;
}

module.exports = { finalToOriginal, compare, save, load, promptSection, analysisPrompt, merge };
