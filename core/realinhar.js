// Realinha as palavras do Whisper em cima da fala real do áudio.
// O Whisper às vezes espreme uma frase inteira em ~1 s e a fala de verdade fica logo depois, sem
// texto. Para cada linha (pausa/frase), olha onde está a voz entre o começo dela e o começo da
// próxima; se as palavras cobrem menos de 70% dessa voz, espalha as palavras pela voz,
// proporcional ao tamanho de cada uma.
const { buildLines } = require("./registro.js");

function speechIn(env, a, b, thrDb) {
  const hop = env.hop, db = env.db;
  const iv = [];
  let s0 = null;
  const i0 = Math.max(0, Math.floor(a / hop)), i1 = Math.min(db.length, Math.ceil(b / hop));
  for (let i = i0; i <= i1; i++) {
    const on = i < i1 && db[i] >= thrDb;
    if (on) { if (s0 == null) s0 = i; }
    else if (s0 != null) { iv.push([s0 * hop, i * hop]); s0 = null; }
  }
  // junta respiros curtos e tira estalos
  const out = [];
  for (const x of iv) { if (out.length && x[0] - out[out.length - 1][1] < 0.12) out[out.length - 1][1] = x[1]; else out.push(x); }
  return out.filter((x) => x[1] - x[0] >= 0.06).map(([x, y]) => [Math.max(a, x), Math.min(b, y)]);
}

function realinhar(words, env, o = {}) {
  if (!env || words.length < 2) return { words, mexidas: 0 };
  const thr = env.voiceDb - (o.db ?? 20);
  const dur = env.db.length * env.hop;
  const lines = buildLines(words);
  const out = [];
  let mexidas = 0, wi = 0;
  lines.forEach((l, k) => {
    const ws = words.slice(wi, wi + l.words.length); wi += l.words.length;
    const fim = k + 1 < lines.length ? lines[k + 1].start : Math.min(dur, l.end + 3);
    const sp = speechIn(env, l.start, fim, thr);
    const total = sp.reduce((n, [a, b]) => n + (b - a), 0);
    const coberta = sp.reduce((n, [a, b]) => n + Math.max(0, Math.min(b, l.end) - Math.max(a, l.start)), 0);
    if (total < 0.25 || coberta >= total * 0.7 || ws.length < 2) { out.push(...ws); return; }
    // espalha: cada palavra ganha um pedaço da voz proporcional ao número de letras
    const peso = ws.map((w) => w.text.replace(/[^\p{L}\p{N}]/gu, "").length + 1);
    const soma = peso.reduce((a, b) => a + b, 0);
    const at = (t) => { // tempo "só de voz" → tempo real
      let rest = t;
      for (const [a, b] of sp) { if (rest <= b - a) return a + rest; rest -= b - a; }
      return sp[sp.length - 1][1];
    };
    let acc = 0;
    ws.forEach((w, i) => {
      const s = at(acc); acc += (total * peso[i]) / soma; const e = at(acc);
      out.push({ ...w, start: s, end: Math.max(e, s + 0.04) });
    });
    mexidas++;
  });
  return { words: out, mexidas };
}

module.exports = { realinhar, speechIn };
