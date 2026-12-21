// Exportação: mixa o áudio em JS (com micro-fades em cada corte, sem estalo)
// e compõe o vídeo no ffmpeg (NVENC na placa NVIDIA, x264 se não houver).
const fs = require("fs");
const path = require("path");
const media = require("./media.js");
const { TRACKS, totalDuration, clipEnd } = require("./timeline.js");

const SR = 48000;
const FADE = 0.006;

function db2lin(db) { return db <= -90 ? 0 : Math.pow(10, db / 20); }

function audioClips(p) {
  return p.clips.filter((c) => {
    if (db2lin(c.gain || 0) === 0) return false;
    if (c.type === "audio") return true;
    return c.track === "bg" && c.hasAudio !== false; // gameplay com volume ligado
  });
}

// Mixa tudo num Float32Array estéreo intercalado.
async function mixAudio(p, onProgress, cache = new Map()) {
  const total = totalDuration(p);
  const n = Math.ceil(total * SR);
  const out = new Float32Array(n * 2);
  const clips = audioClips(p);
  let i = 0;
  for (const c of clips) {
    const key = c.src + (c.loop ? "#loop" : "");
    if (!cache.has(key)) {
      try { cache.set(key, await media.decodePCM(c.src)); }
      catch (e) { cache.set(key, null); }
    }
    const pcm = cache.get(key);
    if (!pcm || !pcm.length) continue;
    const frames = pcm.length / 2;
    const g = db2lin(c.gain || 0);
    const s0 = Math.round(c.start * SR);
    const len = Math.round(c.dur * SR);
    const in0 = Math.round(c.in * SR);
    const fl = Math.max(1, Math.round(FADE * SR));
    for (let k = 0; k < len; k++) {
      const o = s0 + k;
      if (o >= n) break;
      let si = in0 + k;
      if (c.loop) si %= frames; else if (si >= frames) break;
      let gg = g;
      if (k < fl) gg *= k / fl;
      else if (len - k < fl) gg *= (len - k) / fl;
      out[o * 2] += pcm[si * 2] * gg;
      out[o * 2 + 1] += pcm[si * 2 + 1] * gg;
    }
    if (onProgress) onProgress(++i / clips.length);
  }
  let peak = 0;
  for (let k = 0; k < out.length; k++) { const a = Math.abs(out[k]); if (a > peak) peak = a; }
  if (peak > 0.99) { const sc = 0.98 / peak; for (let k = 0; k < out.length; k++) out[k] *= sc; }
  return out;
}

function writeRaw(file, f32) {
  fs.writeFileSync(file, Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength));
}

// Monta os argumentos do ffmpeg para o vídeo.
function videoArgs(p, total) {
  const { width: W, height: H, fps } = p.settings;
  const z = Object.fromEntries(TRACKS.filter((t) => t.kind === "video").map((t) => [t.id, t.z]));
  const vclips = p.clips
    .filter((c) => z[c.track] && (c.type === "video" || c.type === "image"))
    .sort((a, b) => z[a.track] - z[b.track] || a.start - b.start);
  const args = [];
  const filters = [`color=c=black:s=${W}x${H}:r=${fps}:d=${total.toFixed(3)}[base]`];
  let last = "base";
  vclips.forEach((c, k) => {
    const idx = k; // entradas de vídeo vêm primeiro, na mesma ordem
    if (c.type === "image") args.push("-loop", "1", "-framerate", String(fps), "-t", (c.in + c.dur + 1).toFixed(3), "-i", c.src);
    else if (c.loop) args.push("-stream_loop", "-1", "-i", c.src);
    else args.push("-i", c.src);
    const full = c.track === "bg" || c.track === "intro" || c.track === "overlay";
    const scale = full
      ? `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`
      : `scale=${W}:${H}:force_original_aspect_ratio=decrease`;
    filters.push(`[${idx}:v]trim=start=${c.in.toFixed(3)}:duration=${c.dur.toFixed(3)},setpts=PTS-STARTPTS+${c.start.toFixed(3)}/TB,fps=${fps},${scale},format=yuva420p[v${k}]`);
    const s = c.start.toFixed(3), e = clipEnd(c).toFixed(3);
    filters.push(`[${last}][v${k}]overlay=x=(W-w)/2:y=(H-h)/2:eof_action=pass:enable='between(t,${s},${e})'[o${k}]`);
    last = `o${k}`;
  });
  filters.push(`[${last}]format=yuv420p[vout]`);
  return { inputs: args, filter: filters.join(";"), count: vclips.length };
}

async function hasNvenc() {
  try {
    await media.runFfmpeg(["-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.2", "-c:v", "h264_nvenc", "-f", "null", "-"]);
    return true;
  } catch (_) { return false; }
}

async function exportMp4(p, outFile, { onProgress = () => {}, tmpDir, encoder } = {}) {
  const total = totalDuration(p);
  if (!(total > 0)) throw new Error("timeline vazia");
  tmpDir = tmpDir || path.dirname(outFile);
  onProgress(0, "Mixando o áudio...");
  const mix = await mixAudio(p, (f) => onProgress(f * 0.15, "Mixando o áudio..."));
  const raw = path.join(tmpDir, "mix.f32");
  writeRaw(raw, mix);

  const v = videoArgs(p, total);
  const enc = encoder || ((await hasNvenc()) ? "h264_nvenc" : "libx264");
  const vcodec = enc === "h264_nvenc"
    ? ["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", "21", "-b:v", "0"]
    : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20"];
  const args = [
    ...v.inputs,
    "-f", "f32le", "-ar", String(SR), "-ac", "2", "-i", raw,
    "-filter_complex", v.filter,
    "-map", "[vout]", "-map", `${v.count}:a`,
    ...vcodec, "-pix_fmt", "yuv420p", "-r", String(p.settings.fps),
    "-c:a", "aac", "-b:a", "192k", "-t", total.toFixed(3), "-movflags", "+faststart", outFile,
  ];
  onProgress(0.15, `Renderizando (${enc === "h264_nvenc" ? "placa NVIDIA" : "CPU"})...`);
  try {
    await media.runFfmpeg(args, { duration: total, onProgress: (f) => onProgress(0.15 + f * 0.85, "Renderizando...") });
  } finally {
    try { fs.unlinkSync(raw); } catch (_) {}
  }
  onProgress(1, "Pronto!");
  return { file: outFile, encoder: enc, duration: total };
}

module.exports = { mixAudio, videoArgs, exportMp4, hasNvenc, db2lin };
