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
  const thr = refine.threshold(env, { ...refine.REFINE_DEFAULTS, breathDb: settings.breathDb || 20 });
  return dropHallucinations(words, env, thr);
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

module.exports = { loadEnvelope, cleanWords, analyzePhrases, segmentsFor, peaks };
