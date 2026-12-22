// Decupagem pelo registro do Claude.
// O app manda a transcrição numerada em linhas curtas; o Claude devolve um registro dizendo o que sai
// (linha inteira ou um trecho exato da linha). O app aplica esses cortes e depois tira silêncios e respirações.
const { findJsonText, looseParse } = require("./prompt.js");
const rep = require("./repeticoes.js");

const norm = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, "");

// Palavras -> linhas curtas (pausa, fim de frase ou tamanho), cada uma com número fixo.
function buildLines(words, o = {}) {
  const gap = o.gap ?? 0.45, soft = o.soft ?? 18, hard = o.hard ?? 30;
  const lines = [];
  let cur = [];
  const flush = () => { if (cur.length) lines.push({ n: lines.length + 1, words: cur, start: cur[0].start, end: cur[cur.length - 1].end }); cur = []; };
  words.forEach((w, i) => {
    const prev = words[i - 1];
    if (prev && cur.length) {
      const pause = w.start - prev.end;
      const cap = /^\p{Lu}/u.test(w.text);
      if (pause > gap || cur.length >= hard || (cur.length >= soft && (cap || pause > 0.15))) flush();
    }
    cur.push(w);
    if (/[.!?…]["”')\]]*$/.test(w.text) && cur.length >= 4) flush();
  });
  flush();
  for (const l of lines) l.text = l.words.map((w) => w.text).join(" ");
  // Fala que a transcrição não escreveu (o TurboScribe pula muita tentativa repetida): vira uma linha
  // própria "(fala sem texto)" para o Claude decidir se sai ou fica.
  if (o.speechIn) {
    const out = [];
    const gap = (a, b) => {
      if (b - a < (o.minGap ?? 0.9)) return;
      const fala = o.speechIn(a, b);
      if (fala >= (o.minFala ?? 0.6)) out.push({ words: [], start: a, end: b, gap: true, fala, text: `(fala sem texto: ${fala.toFixed(1)} s)` });
    };
    let t = 0;
    for (const l of lines) { gap(t, l.start); out.push(l); t = l.end; }
    if (o.duration) gap(t, o.duration);
    out.forEach((l, i) => (l.n = i + 1));
    return out;
  }
  return lines;
}

const mmss = (t) => { const s = Math.max(0, Math.floor(t)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };

function buildPrompt(lines, ctx = {}) {
  const head = `Você é o editor do canal "dakrooy" (YouTube, voz narrando por cima de gameplay). Abaixo está a transcrição BRUTA da gravação de um vídeo${ctx.titulo ? ` chamado "${ctx.titulo}"` : ""}, feita pelo Whisper, em linhas numeradas (L1, L2…) com o tempo na gravação.

Na gravação eu erro e refalo várias vezes. Sua tarefa é fazer a DECUPAGEM: dizer o que sai, para que o vídeo fique só com a fala boa, corrida e natural.

Regras:
- Quando eu repito uma frase ou ideia (retake), fica só a ÚLTIMA tentativa boa; as anteriores saem inteiras, inclusive pedaços que ficaram no fim de uma linha ou no começo da seguinte.
- Saem: tentativas abandonadas no meio, frases que eu começo e recomeço, gaguejos ("eu eu", "a gen- a gente"), comentários comigo mesmo ("calma aí", "pera", "vou de novo", "corta", "não, peraí"), e palavras soltas que sobraram de um erro.
- O Whisper às vezes junta várias frases numa linha e às vezes escreve palavras erradas: julgue pelo sentido.
- Repetição de propósito (ênfase, enumeração, "eu sempre tive X, eu sempre tive Y") FICA.
- Na dúvida, deixe ficar. Cortar fala boa é pior que deixar um errinho.
- Não reescreva nada: você só escolhe o que sai. Silêncios e respirações o programa tira sozinho.
- Linhas "(fala sem texto: X s)" são trechos em que EU FALEI mas a transcrição não escreveu nada. Quase sempre são tentativas repetidas que o transcritor pulou (ex.: logo depois de uma frase terminada, antes de eu repetir a mesma ideia) — aí tire com "tudo": true. Se estiver no meio de uma frase que continua normal na linha seguinte (provavelmente só umas palavras que ele comeu), deixe ficar.

${ctx.licoes || ""}
Responda com um resumo curto do que cortou e depois UM bloco \`\`\`json neste formato:
\`\`\`json
{ "cortes": [
  { "linha": 12, "tudo": true },
  { "linha": 13, "trecho": "Desde pequeno eu sempre tive meu próprio comum" }
] }
\`\`\`
- "tudo": true tira a linha inteira.
- "trecho" tira só aquelas palavras da linha. Copie as palavras EXATAMENTE como estão na linha, em sequência (pode incluir a pontuação ou não). Um trecho nunca atravessa duas linhas: se o corte pega o fim da L13 e o começo da L14, mande dois itens.
- Se uma linha tem dois pedaços para sair, mande dois itens para a mesma linha.
- Linhas que ficam inteiras não precisam aparecer.

TRANSCRIÇÃO (${lines.length} linhas):
`;
  return head + lines.map((l) => `L${l.n} [${mmss(l.start)}] ${l.text}`).join("\n") + "\n";
}

// Acha as palavras do trecho dentro da linha. Exato primeiro; se não, o melhor alinhamento parecido.
function locate(lineWords, trecho) {
  const a = lineWords.map((w) => norm(w.text));
  const b = String(trecho).split(/\s+/).map(norm).filter(Boolean);
  if (!b.length) return null;
  for (let i = 0; i + b.length <= a.length; i++) {
    let ok = true;
    for (let k = 0; k < b.length; k++) if (a[i + k] !== b[k]) { ok = false; break; }
    if (ok) return [i, i + b.length - 1];
  }
  // parecido: janela do mesmo tamanho (±2) com mais palavras iguais, na ordem
  let best = null;
  for (let len = Math.max(1, b.length - 2); len <= b.length + 2; len++) {
    for (let i = 0; i + len <= a.length; i++) {
      let hit = 0, q = 0;
      for (let k = i; k < i + len && q < b.length; k++) {
        const at = b.indexOf(a[k], q);
        if (at >= 0 && at - q <= 2) { hit++; q = at + 1; }
      }
      // empate: prefere a janela que começa e termina nas mesmas palavras do trecho
      const score = hit / Math.max(b.length, len) + (a[i] === b[0] ? 0.01 : 0) + (a[i + len - 1] === b[b.length - 1] ? 0.01 : 0);
      if (!best || score > best.score || (score === best.score && Math.abs(len - b.length) < Math.abs(best.len - b.length))) best = { i, len, score };
    }
  }
  return best && best.score >= 0.76 ? [best.i, best.i + best.len - 1] : null;
}

// Lê o registro colado e devolve as frases (uma por linha) já com os cortes, no formato que o app usa.
function applyRegistro(text, lines) {
  const raw = findJsonText(text);
  if (!raw) throw new Error("Não achei o JSON no registro. Copie a resposta inteira do Claude (com o bloco ```json).");
  let j;
  try { j = looseParse(raw); } catch (e) { throw new Error("O JSON do registro está quebrado. Peça pro Claude mandar de novo só o bloco JSON."); }
  const list = Array.isArray(j) ? j : j.cortes || j.cuts || j.corte;
  if (!Array.isArray(list)) throw new Error('O registro não tem a lista "cortes".');
  const byN = new Map(lines.map((l) => [l.n, l]));
  const cutWords = new Map(); // n -> Set(idx)
  const whole = new Set();
  const avisos = [];
  for (const c of list) {
    const n = Number(String(c.linha ?? c.line ?? c.l ?? "").replace(/^L/i, ""));
    const l = byN.get(n);
    if (!l) { avisos.push(`Linha ${c.linha ?? "?"} não existe.`); continue; }
    if (c.tudo === true || c.all === true || (!c.trecho && !c.texto) || l.gap) { whole.add(n); continue; }
    const r = locate(l.words, c.trecho || c.texto);
    if (!r) { avisos.push(`L${n}: não achei "${String(c.trecho || c.texto).slice(0, 60)}" — essa linha ficou como estava.`); continue; }
    if (!cutWords.has(n)) cutWords.set(n, new Set());
    for (let t = r[0]; t <= r[1]; t++) cutWords.get(n).add(t);
  }
  const phrases = lines.map((l) => {
    const p = { id: l.n - 1, start: l.start, end: l.end, text: l.text, keep: true, reason: null, isMarker: false, autoKeep: true, autoReason: null, linha: l.n, gap: !!l.gap };
    const set = cutWords.get(l.n);
    if (whole.has(l.n) || (set && set.size >= l.words.length)) { p.keep = false; p.reason = "registro do Claude"; return p; }
    if (set && set.size) {
      const flags = l.words.map((_, t) => set.has(t));
      const ranges = [];
      for (let t = 0; t < flags.length; t++) { if (!flags[t]) continue; let u = t; while (u + 1 < flags.length && flags[u + 1]) u++; ranges.push([t, u]); t = u; }
      p.wordCuts = ranges;
      p.cutSpans = rep.cutSpans(l.words, ranges);
      p.wordCutKinds = ranges.map(() => "registro");
    }
    return p;
  });
  const nWhole = phrases.filter((p) => !p.keep).length;
  const nPart = phrases.filter((p) => p.keep && p.wordCuts).length;
  return { phrases, avisos, resumo: `${nWhole} linha(s) inteira(s) e trechos em ${nPart} linha(s) saem.` };
}

module.exports = { buildLines, buildPrompt, applyRegistro, locate };
