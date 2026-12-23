// Legendas do vídeo FINAL: leva cada palavra para onde ela foi parar depois
// dos cortes e agrupa em linhas curtas.
const VOICE = new Set(["voiceA", "voiceB"]);

// palavras (tempo do áudio original) -> palavras no tempo da timeline
function wordsOnTimeline(words, clips) {
  const voice = clips.filter((c) => VOICE.has(c.track)).sort((a, b) => a.start - b.start);
  const out = [];
  for (const w of words) {
    const mid = (w.start + w.end) / 2;
    const c = voice.find((c) => mid >= c.in && mid < c.in + c.dur);
    if (!c) continue; // palavra cortada
    const s = c.start + Math.max(0, w.start - c.in);
    const e = c.start + Math.min(c.dur, w.end - c.in);
    out.push({ text: w.text, start: s, end: Math.max(s + 0.05, e) });
  }
  out.sort((a, b) => a.start - b.start);
  // remove duplicatas criadas pela sobreposição dos cortes
  return out.filter((w, i) => i === 0 || !(w.text === out[i - 1].text && Math.abs(w.start - out[i - 1].start) < 0.05));
}

const DEFAULTS = { maxChars: 32, maxWords: 0, maxDur: 3.2, minDur: 0.7, gap: 0.45, hold: 0.15, stripEllipsis: true, upper: false };

function buildCaptions(words, clips, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const tw = wordsOnTimeline(words, clips);
  const caps = [];
  let cur = [];
  const len = (arr) => arr.map((w) => w.text).join(" ").length;
  // não terminar linha em palavrinha solta ("da", "o", "pra"...): ela desce para a próxima
  const WEAK = new Set(["a", "o", "as", "os", "e", "é", "da", "do", "das", "dos", "de", "na", "no", "nas", "nos", "em", "um", "uma", "pra", "pro", "que", "se", "eu", "me", "te", "com", "por", "mais", "mas", "ou", "à", "ao"]);
  const flush = (carry = false) => {
    let moved = [];
    // com poucas palavras por legenda, desce no máximo 1 palavrinha (senão sobra legenda de 1 palavra)
    const curta = o.maxWords > 0 && o.maxWords <= 3;
    while (carry && cur.length > 2 && (!curta || moved.length < 1) && WEAK.has(cur[cur.length - 1].text.toLowerCase())) moved.unshift(cur.pop());
    if (cur.length) caps.push(cur);
    cur = moved;
  };
  for (let i = 0; i < tw.length; i++) {
    const w = tw[i];
    const prev = cur[cur.length - 1];
    if (prev) {
      const tooLong = len([...cur, w]) > o.maxChars || (o.maxWords > 0 && cur.length >= o.maxWords);
      const tooSlow = w.end - cur[0].start > o.maxDur;
      const pause = w.start - prev.end > o.gap;
      if (pause) flush();
      else if (tooLong || tooSlow) flush(true);
    }
    cur.push(w);
    const t = w.text;
    const full = len(cur) / o.maxChars;
    if (/[.!?…]$/.test(t) || (/[,;:]$/.test(t) && full > 0.55)) flush();
  }
  flush();
  const lines = caps.map((ws) => {
    let text = ws.map((w) => w.text).join(" ");
    if (o.stripEllipsis) text = text.replace(/\s*(\.\.\.|…)\s*$/g, "").replace(/\s*(\.\.\.|…)\s+/g, " ");
    if (o.upper) text = text.toUpperCase();
    return { start: ws[0].start, end: ws[ws.length - 1].end + o.hold, text: text.trim() };
  }).filter((c) => c.text);
  for (let i = 0; i < lines.length; i++) {
    const c = lines[i], next = lines[i + 1];
    if (c.end - c.start < o.minDur) c.end = c.start + o.minDur;
    if (next && c.end > next.start - 0.02) c.end = Math.max(c.start + 0.2, next.start - 0.02);
  }
  return lines;
}

function srtTime(t) {
  const ms = Math.round(Math.max(0, t) * 1000);
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
}

function toSrt(lines) {
  return lines.map((c, i) => `${i + 1}\r\n${srtTime(c.start)} --> ${srtTime(c.end)}\r\n${c.text}\r\n`).join("\r\n");
}

module.exports = { wordsOnTimeline, buildCaptions, toSrt, srtTime, DEFAULTS };
