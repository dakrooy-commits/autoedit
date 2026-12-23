// Liga as etapas: palavras -> decupagem -> refino pelo áudio -> trechos.
const fs = require("fs");
const dec = require("./decupagem.js");
const refine = require("./refine.js");
const { dropHallucinations } = require("./whisper.js");

function loadEnvelope(wavPath) {
  const buf = fs.readFileSync(wavPath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return refine.envelope(refine.parseWav(ab));
}

function cleanWords(words, env, settings = {}) {
  if (!env) return words;
  // Alucinação do Whisper acontece em silêncio LONGO ("Obrigado.", "Legendas pela comunidade…").
  // Só sai palavra que está inteira dentro de um silêncio de 1,5 s ou mais; nunca mais que 3% do total.
  const hop = env.hop, db = env.db, thr = env.voiceDb - 25;
  const sil = [];
  let s0 = null;
  for (let i = 0; i <= db.length; i++) {
    const quiet = i < db.length && db[i] < thr;
    if (quiet) { if (s0 == null) s0 = i; }
    else { if (s0 != null && (i - s0) * hop >= 1.5) sil.push([s0 * hop, i * hop]); s0 = null; }
  }
  let k = 0;
  const kept = words.filter((w) => {
    while (k < sil.length && sil[k][1] < w.start) k++;
    return !(k < sil.length && w.start >= sil[k][0] + 0.1 && w.end <= sil[k][1] - 0.1);
  });
  if (words.length && kept.length < words.length * 0.97) return words;
  return kept;
}

// Modo "registro": fica TODO o áudio, menos o que o registro mandou tirar; depois saem silêncios e
// respirações pelo áudio. Assim um buraco na transcrição nunca vira corte de fala boa.
function segmentsFromCuts(phrases, env, duration, settings = {}) {
  const cuts = [];
  phrases.forEach((p, i) => {
    const next = phrases[i + 1];
    const nextStart = next ? next.start : duration;
    if (p.isMarker || !p.keep) { cuts.push([p.start, nextStart]); return; }
    for (const [a, b] of p.cutSpans || []) cuts.push([a, b >= p.end - 0.02 ? nextStart : b]);
  });
  // O tempo das palavras do TurboScribe é estimado: leva cada borda de corte para o ponto mais
  // silencioso perto dela, para nunca cortar no meio de uma palavra.
  if (env && settings.snapCuts !== false) for (const c of cuts) { c[0] = snapToQuiet(c[0], env); c[1] = snapToQuiet(c[1], env); }
  cuts.sort((x, y) => x[0] - y[0]);
  const keep = [];
  let t = 0;
  for (const [a, b] of cuts) {
    if (a > t + 0.01) keep.push({ start: t, end: a });
    t = Math.max(t, b);
  }
  if (duration > t + 0.01) keep.push({ start: t, end: duration });
  for (const k of keep) k.phrases = phrases.filter((p) => p.keep && p.end > k.start && p.start < k.end).map((p) => p.id);
  if (!env || settings.refineAudio === false) return keep;
  const speech = refine.speechIntervals([{ path: "voz", start: 0, end: duration, in: 0 }], new Map([["voz", env]]), { breathDb: settings.breathDb || 20 });
  const segs = refine.refineSegments(keep, speech, { minPause: settings.minPause || 0.3, breathDb: settings.breathDb || 20 });
  return settings.dropBlips === false ? segs : dropBlips(segs, settings.blipMax || 0.45);
}

function snapToQuiet(t, env, radius = 0.45) {
  const hop = env.hop, db = env.db;
  const i0 = Math.max(0, Math.floor((t - radius) / hop)), i1 = Math.min(db.length - 1, Math.ceil((t + radius) / hop));
  if (i1 <= i0) return t;
  let min = Infinity;
  for (let i = i0; i <= i1; i++) if (db[i] < min) min = db[i];
  // entre os pontos quase tão silenciosos quanto o mínimo, o mais perto do tempo original
  let best = t, bestD = Infinity;
  for (let i = i0; i <= i1; i++) if (db[i] <= min + 3) { const d = Math.abs(i * hop - t); if (d < bestD) { bestD = d; best = i * hop; } }
  return best;
}

// Pedacinho solto de fala (< ~0,45 s) com pausa dos dois lados: quase sempre é gaguejo ou começo
// de palavra que a legenda não escreveu ("a gen- a gente"). Sai.
function dropBlips(segs, max) {
  return segs.filter((s, i) => {
    if (s.end - s.start >= max) return true;
    const gapBefore = i > 0 ? s.start - segs[i - 1].end : 1;
    const gapAfter = i < segs.length - 1 ? segs[i + 1].start - s.end : 1;
    return !(gapBefore >= 0.2 && gapAfter >= 0.2);
  });
}

function analyzePhrases(words, settings = {}) {
  return dec.markCuts(dec.buildPhrases(words, settings), settings);
}

// Frases (já revisadas) -> trechos finais, refinados pelo áudio.
function segmentsFor(phrases, env, duration, settings = {}) {
  let segs = dec.keepSegments(phrases, { ...settings, mediaDuration: duration });
  if (env && settings.refineAudio !== false) {
    const speech = refine.speechIntervals([{ path: "voz", start: 0, end: duration, in: 0 }], new Map([["voz", env]]), {
      breathDb: settings.breathDb || 20,
    });
    segs = refine.refineSegments(segs, speech, { minPause: settings.minPause || 0.3, breathDb: settings.breathDb || 20 });
  }
  return segs;
}

// Peaks para desenhar a onda na timeline (1 valor a cada 20 ms, 0..1).
function peaks(env, step = 2) {
  const out = new Float32Array(Math.ceil(env.db.length / step));
  for (let i = 0; i < out.length; i++) {
    let m = -120;
    for (let k = 0; k < step; k++) m = Math.max(m, env.db[i * step + k] ?? -120);
    out[i] = Math.max(0, Math.min(1, (m + 60) / 60));
  }
  return { data: Array.from(out, (v) => Math.round(v * 100) / 100), hop: env.hop * step };
}

module.exports = { loadEnvelope, cleanWords, analyzePhrases, segmentsFor, segmentsFromCuts, dropBlips, snapToQuiet, peaks };
