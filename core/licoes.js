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

// Comparação POR LINHA (não por palavra): o tempo das palavras do Whisper pode vir espremido
// (7 palavras em 1 s e a fala de verdade logo depois, como "fala sem texto"). Cada linha vale do
// começo dela até o começo da próxima linha com texto (a "fala sem texto" grudada entra junto),
// e mede-se quanto desse trecho ficou na montagem do app e quanto ficou na edição final.
function overlap(iv, a, b) { let t = 0; for (const [x, y] of iv) { if (y <= a) continue; if (x >= b) break; t += Math.min(b, y) - Math.max(a, x); } return t; }

function compare({ words, ours, finalIv, phrases }) {
  const oursIv = merge(ours.map((s) => [s.start, s.end]));
  // linhas: as frases do projeto (registro: uma por linha); sem frases, blocos por pausa
  let linhas = (phrases || []).filter((p) => p.text != null).map((p) => ({ start: p.start, end: p.end, text: p.text, gap: !!p.gap, linha: p.linha || p.id + 1 }));
  if (!linhas.length) linhas = [{ start: 0, end: Infinity, text: words.map((w) => w.text).join(" "), linha: 1 }];
  linhas.sort((a, b) => a.start - b.start);
  const blocos = [];
  for (const l of linhas) {
    if (l.gap && blocos.length) { blocos[blocos.length - 1].gapAte = l.end; continue; }
    blocos.push({ ...l });
  }
  blocos.forEach((b, i) => { b.ate = i + 1 < blocos.length ? blocos[i + 1].start : Math.max(b.end, b.gapAte || 0) + 1; });
  const ctx = (i, dir) => { const o = blocos[i + dir]; if (!o) return ""; const ws = String(o.text).split(" "); return dir < 0 ? ws.slice(-6).join(" ") : ws.slice(0, 6).join(" "); };
  const spans = [];
  blocos.forEach((b, i) => {
    const a = b.start, z = b.ate;
    const nos = overlap(oursIv, a, z), dele = overlap(finalIv, a, z);
    const tirou = nos - dele, pos = dele - nos;
    // ajuste fino de borda e sobreposição de áudio não contam
    if (tirou >= 0.5 && tirou >= nos * 0.35) {
      const parte = dele > nos * 0.15;
      spans.push({ tipo: "cortou", texto: b.text, parcial: parte, fracao: Math.round((tirou / nos) * 100), start: a, end: z, linha: b.linha, antes: ctx(i, -1), depois: ctx(i, 1), palavras: Math.max(1, Math.round(String(b.text).split(" ").length * (tirou / Math.max(nos, 0.01)))) });
    } else if (pos >= 0.5 && pos >= Math.max(dele, 0.01) * 0.35) {
      const parte = nos > dele * 0.15;
      spans.push({ tipo: "recolocou", texto: b.text, parcial: parte, fracao: Math.round((pos / dele) * 100), start: a, end: z, linha: b.linha, antes: ctx(i, -1), depois: ctx(i, 1), palavras: Math.max(1, Math.round(String(b.text).split(" ").length * (pos / Math.max(dele, 0.01)))) });
    }
  });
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
  const lines = [...old, ...spans.map((s) => ({ video, data: now, tipo: s.tipo, parcial: !!s.parcial, texto: s.texto, antes: s.antes, depois: s.depois }))];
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
  const fmt = (l) => `- ${l.tipo === "cortou" ? "Eu CORTEI (você tinha deixado)" : "Eu RECOLOQUEI (você tinha cortado)"}${l.parcial ? " parte de" : ""}: «${l.texto}»  —  contexto: …${l.antes} [${l.texto}] ${l.depois}…`;
  return `\nCORREÇÕES QUE EU FIZ À MÃO NAS ÚLTIMAS DECUPAGENS (aprenda com elas e não repita esses erros):\n${recentes.map(fmt).join("\n")}\n`;
}

// texto para colar no chat e pedir uma análise do que melhorar
function analysisPrompt(video, r) {
  const list = r.spans.map((s) => `- [${s.tipo === "cortou" ? "CORTEI" : "RECOLOQUEI"}${s.parcial ? ` ~${s.fracao}% DE` : ""}]${s.linha ? ` L${s.linha}` : ""}: «${s.texto}»  (…${s.antes} [${s.texto}] ${s.depois}…)`).join("\n");
  return `Você fez a decupagem do meu vídeo "${video}" pelo registro. Depois eu corrigi a sequência à mão no Premiere. Comparando linha por linha:
- eu cortei ${r.spans.filter((s) => s.tipo === "cortou").length} trechos que você tinha deixado (umas ${r.totalCortou} palavras)
- eu recoloquei ${r.spans.filter((s) => s.tipo === "recolocou").length} trechos que você tinha cortado (umas ${r.totalRecolocou} palavras)

Correções:
${list || "(nenhuma)"}

Analise o padrão desses erros: que tipo de repetição/retake você deixou passar e por quê? Que regra nova ou ajuste nas regras do prompt de decupagem evitaria isso nos próximos vídeos? Responda curto e direto, com as regras sugeridas numa lista.`;
}

module.exports = { finalToOriginal, compare, save, load, promptSection, analysisPrompt, merge };
