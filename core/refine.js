// Refino dos cortes pelo áudio: a transcrição/legenda decide O QUE fica,
// o volume do áudio decide ONDE cortar. Remove pausas dentro das frases e
// respirações (que são bem mais baixas que a voz).
//
// Lê WAV PCM 16/24/32 bits ou float 32.

function parseWav(buffer) {
  const dv = new DataView(buffer);
  const tag = (o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
  if (dv.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("não é um WAV válido");
  let off = 12, fmt = null, data = null;
  while (off + 8 <= dv.byteLength) {
    const id = tag(off);
    const size = dv.getUint32(off + 4, true);
    const body = off + 8;
    if (id === "fmt ") {
      let format = dv.getUint16(body, true);
      const channels = dv.getUint16(body + 2, true);
      const sampleRate = dv.getUint32(body + 4, true);
      const bits = dv.getUint16(body + 14, true);
      if (format === 0xfffe && size >= 26) format = dv.getUint16(body + 24, true);
      fmt = { format, channels, sampleRate, bits };
    } else if (id === "data") {
      data = { offset: body, size: Math.min(size, dv.byteLength - body) };
      break;
    }
    off = body + size + (size % 2);
  }
  if (!fmt || !data) throw new Error("WAV sem cabeçalho fmt/data");
  if (!((fmt.format === 1 && [16, 24, 32].includes(fmt.bits)) || (fmt.format === 3 && fmt.bits === 32)))
    throw new Error(`formato de WAV não suportado (${fmt.format}/${fmt.bits} bits)`);
  return { ...fmt, buffer, dv, dataOffset: data.offset, dataSize: data.size };
}

// Envelope em dB (maior RMS entre canais) em janelas de 10 ms.
function envelope(wav, hop = 0.01) {
  const { dv, buffer, channels, sampleRate, bits, format, dataOffset, dataSize } = wav;
  const bps = bits / 8;
  const totalFrames = Math.floor(dataSize / (bps * channels));
  const win = Math.max(1, Math.round(sampleRate * hop));
  const n = Math.ceil(totalFrames / win);
  const db = new Float32Array(n);
  const sums = new Float64Array(channels);

  let get;
  if (format === 1 && bits === 16 && dataOffset % 2 === 0) {
    const a = new Int16Array(buffer, dataOffset, totalFrames * channels);
    get = (i) => a[i] / 32768;
  } else if (format === 3 && dataOffset % 4 === 0) {
    const a = new Float32Array(buffer, dataOffset, totalFrames * channels);
    get = (i) => a[i];
  } else {
    get = (i) => {
      const o = dataOffset + i * bps;
      if (format === 3) return dv.getFloat32(o, true);
      if (bits === 16) return dv.getInt16(o, true) / 32768;
      if (bits === 32) return dv.getInt32(o, true) / 2147483648;
      return (dv.getUint8(o) | (dv.getUint8(o + 1) << 8) | (dv.getInt8(o + 2) << 16)) / 8388608;
    };
  }

  for (let w = 0; w < n; w++) {
    sums.fill(0);
    const f0 = w * win, f1 = Math.min(totalFrames, f0 + win);
    for (let f = f0; f < f1; f++) {
      const base = f * channels;
      for (let c = 0; c < channels; c++) { const v = get(base + c); sums[c] += v * v; }
    }
    let m = 0;
    for (let c = 0; c < channels; c++) m = Math.max(m, sums[c] / Math.max(1, f1 - f0));
    db[w] = 10 * Math.log10(m + 1e-12);
  }

  // Referências: nível da voz (percentil 95) e ruído (percentil 10).
  const sorted = Array.from(db).filter((v) => v > -110).sort((a, b) => a - b);
  const pct = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : -90);
  return { db, hop, duration: totalFrames / sampleRate, voiceDb: pct(0.95), floorDb: pct(0.1) };
}

const REFINE_DEFAULTS = {
  breathDb: 20,     // som mais de X dB abaixo da voz conta como silêncio/respiração
  minPause: 0.30,   // pausas internas maiores que isso são cortadas
  bridge: 0.12,     // buracos menores que isso no meio da fala são ignorados
  minSpeech: 0.10,  // trechos de "fala" menores que isso são descartados (estalos)
  padIn: 0.05,
  padOut: 0.10,
};

function threshold(env, o) {
  const t = env.voiceDb - o.breathDb;
  return Math.max(env.floorDb + 6, Math.min(env.voiceDb - 8, t));
}

// Intervalos de fala no tempo da SEQUÊNCIA, a partir dos clipes da voz.
// items: [{ start, end, in, path }], envs: Map(path -> envelope)
function speechIntervals(items, envs, opts = {}) {
  const o = { ...REFINE_DEFAULTS, ...opts };
  const out = [];
  for (const it of items) {
    const env = envs.get(it.path);
    if (!env) {
      out.push([it.start, it.end]); // sem áudio analisável: mantém tudo
      continue;
    }
    const thr = threshold(env, o);
    const i0 = Math.max(0, Math.floor(it.in / env.hop));
    const i1 = Math.min(env.db.length, Math.ceil((it.in + (it.end - it.start)) / env.hop));
    let s = -1;
    for (let i = i0; i <= i1; i++) {
      const on = i < i1 && env.db[i] >= thr;
      if (on && s < 0) s = i;
      if (!on && s >= 0) {
        const a = it.start + (s * env.hop - it.in);
        const b = it.start + (i * env.hop - it.in);
        out.push([Math.max(it.start, a), Math.min(it.end, b)]);
        s = -1;
      }
    }
  }
  out.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (last && r[0] - last[1] <= o.bridge) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged.filter((r) => r[1] - r[0] >= o.minSpeech);
}

// Ajusta os segmentos que ficam: corta bordas e pausas internas pelo áudio.
function refineSegments(segments, speech, opts = {}) {
  const o = { ...REFINE_DEFAULTS, ...opts };
  const result = [];
  let j = 0;
  for (const seg of segments) {
    while (j < speech.length && speech[j][1] <= seg.start) j++;
    const pieces = [];
    for (let k = j; k < speech.length && speech[k][0] < seg.end; k++) {
      const a = Math.max(seg.start, speech[k][0]);
      const b = Math.min(seg.end, speech[k][1]);
      if (b > a) pieces.push([a, b]);
    }
    if (!pieces.length) continue; // só silêncio/respiração: sai
    const joined = [];
    for (const p of pieces) {
      const last = joined[joined.length - 1];
      if (last && p[0] - last[1] < o.minPause) last[1] = p[1];
      else joined.push([p[0], p[1]]);
    }
    for (const [a, b] of joined) {
      result.push({ start: Math.max(seg.start, a - o.padIn), end: Math.min(seg.end, b + o.padOut), phrases: seg.phrases });
    }
  }
  // garante ordem e sem sobreposição
  const clean = [];
  for (const r of result) {
    const last = clean[clean.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else clean.push(r);
  }
  return clean;
}

module.exports = { parseWav, envelope, speechIntervals, refineSegments, threshold, REFINE_DEFAULTS };
