// Converte o JSON de transcrição do Premiere (Transcript.exportToJSON) em
// uma lista plana de palavras: [{ text, start, end }] em segundos de mídia.
// O formato exato do JSON não é documentado pela Adobe, então o parser é
// tolerante a vários nomes de campo e unidades (segundos ou ticks).

const TICKS_PER_SECOND = 254016000000;

function pick(obj, keys) {
  for (const k of keys) {
    if (obj && obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return undefined;
}

function toNumber(v) {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))) return Number(v);
  return undefined;
}

function readTiming(o) {
  const start = toNumber(pick(o, ["start", "startTime", "start_time", "offset", "begin"]));
  let end = toNumber(pick(o, ["end", "endTime", "end_time"]));
  const dur = toNumber(pick(o, ["duration", "dur", "length"]));
  if (end === undefined && start !== undefined && dur !== undefined) end = start + dur;
  return { start, end };
}

function readText(o) {
  const t = pick(o, ["text", "word", "value", "content", "token"]);
  return typeof t === "string" ? t : "";
}

function findSegments(root) {
  if (Array.isArray(root)) return root;
  const s = pick(root, ["segments", "Segments", "textSegments", "results", "items"]);
  if (Array.isArray(s)) return s;
  if (root && root.transcript) return findSegments(root.transcript);
  return [];
}

function parseTranscript(json) {
  const root = typeof json === "string" ? JSON.parse(json) : json;
  const segments = findSegments(root);
  const words = [];

  for (const seg of segments) {
    const segWords = pick(seg, ["words", "Words", "tokens", "items"]);
    if (Array.isArray(segWords) && segWords.length) {
      for (const w of segWords) {
        const { start, end } = readTiming(w);
        const text = readText(w).trim();
        if (start === undefined || end === undefined || !text) continue;
        words.push({ text, start, end });
      }
    } else {
      // Segmento sem palavras: usa o segmento inteiro como um "bloco".
      const { start, end } = readTiming(seg);
      const text = readText(seg).trim();
      if (start !== undefined && end !== undefined && text) words.push({ text, start, end });
    }
  }

  // Detecta ticks (números gigantes) e converte para segundos.
  const maxT = words.reduce((m, w) => Math.max(m, w.end), 0);
  if (maxT > 1e9) {
    for (const w of words) {
      w.start /= TICKS_PER_SECOND;
      w.end /= TICKS_PER_SECOND;
    }
  }
  // Detecta milissegundos (vídeo > ~3h em "segundos" é improvável).
  else if (maxT > 20000) {
    for (const w of words) {
      w.start /= 1000;
      w.end /= 1000;
    }
  }

  words.sort((a, b) => a.start - b.start);
  return words;
}

// Leva as palavras (tempo do arquivo) para o tempo da sequência, usando os
// clipes da trilha da voz. Funciona com o áudio inteiro ou já picado.
// items: [{ start, end, in }] em segundos (sequência / ponto de entrada no arquivo)
function mapWordsToSequence(words, items) {
  const out = [];
  for (const it of items) {
    const srcA = it.in;
    const srcB = it.in + (it.end - it.start);
    for (const w of words) {
      const mid = (w.start + w.end) / 2;
      if (mid < srcA || mid > srcB) continue;
      const s = Math.max(w.start, srcA), e = Math.min(w.end, srcB);
      out.push({ text: w.text, start: it.start + (s - srcA), end: it.start + (e - srcA) });
    }
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}

module.exports = { parseTranscript, mapWordsToSequence, TICKS_PER_SECOND };

// ---------- Legendas (SRT / VTT), ex.: exportadas do TurboScribe ----------
// Cada legenda vira várias "palavras", com o tempo dividido proporcionalmente
// ao tamanho de cada palavra (as legendas só têm início/fim do trecho).
function parseTimecode(tc) {
  const m = String(tc).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
  if (!m) return NaN;
  const h = Number(m[1] || 0), mi = Number(m[2]), s = Number(m[3]);
  const ms = m[4] ? Number(m[4].padEnd(3, "0")) : 0;
  return h * 3600 + mi * 60 + s + ms / 1000;
}

function parseSubtitles(text) {
  const lines = String(text).replace(/^\uFEFF/, "").replace(/\r/g, "").split("\n");
  const cues = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)/);
    if (!m) continue;
    const start = parseTimecode(m[1]);
    const end = parseTimecode(m[2]);
    const txt = [];
    for (i = i + 1; i < lines.length && lines[i].trim() !== ""; i++) txt.push(lines[i]);
    const clean = txt.join(" ")
      .replace(/\(Transcrito por TurboScribe[^)]*\)/gi, "") // marca d'água do plano grátis
      .replace(/<[^>]+>/g, "").replace(/\{[^}]+\}/g, "").replace(/\s+/g, " ").trim();
    if (!isNaN(start) && !isNaN(end) && end > start && clean) cues.push({ start, end, text: clean });
  }
  const words = [];
  for (const c of cues) {
    const toks = c.text.split(" ").filter(Boolean);
    const total = toks.reduce((s, w) => s + w.length + 1, 0);
    let t = c.start;
    for (const w of toks) {
      const d = ((w.length + 1) / total) * (c.end - c.start);
      words.push({ text: w, start: t, end: t + d });
      t += d;
    }
  }
  return words;
}

module.exports.parseSubtitles = parseSubtitles;
module.exports.parseTimecode = parseTimecode;
