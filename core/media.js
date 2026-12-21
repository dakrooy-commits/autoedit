// Tudo que usa ffmpeg/ffprobe: informações de mídia, juntar a voz,
// decodificar áudio para mixagem/preview e gerar proxies de vídeo.
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

function fixAsar(p) {
  return p ? p.replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep) : p;
}

let FFMPEG = process.env.AUTOEDIT_FFMPEG || null;
let FFPROBE = process.env.AUTOEDIT_FFPROBE || null;
function ffmpegPath() {
  if (!FFMPEG) { try { FFMPEG = fixAsar(require("ffmpeg-static")); } catch (_) { FFMPEG = "ffmpeg"; } }
  return FFMPEG;
}
function ffprobePath() {
  if (!FFPROBE) { try { FFPROBE = fixAsar(require("ffprobe-static").path); } catch (_) { FFPROBE = "ffprobe"; } }
  return FFPROBE;
}

function parseTime(s) {
  const m = /(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

// Roda o ffmpeg. onProgress(0..1) se `duration` for informado.
function runFfmpeg(args, { duration, onProgress, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ["-hide_banner", "-y", ...args], { windowsHide: true });
    let err = "";
    p.stderr.on("data", (d) => {
      const s = d.toString();
      err = (err + s).slice(-20000);
      if (onLine) onLine(s);
      if (duration && onProgress) {
        const m = /time=(\d+:\d+:\d+(?:\.\d+)?)/.exec(s);
        if (m) onProgress(Math.min(1, parseTime(m[1]) / duration));
      }
    });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve(err) : reject(new Error("ffmpeg falhou (" + code + "): " + err.split("\n").slice(-6).join(" ")))));
  });
}

function probe(file) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffprobePath(), ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], { windowsHide: true });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => {
      if (code !== 0) return reject(new Error("ffprobe: " + err));
      const j = JSON.parse(out);
      const v = (j.streams || []).find((s) => s.codec_type === "video" && !(s.disposition && s.disposition.attached_pic));
      const a = (j.streams || []).find((s) => s.codec_type === "audio");
      const still = !!v && (/^(png|mjpeg|jpeg|bmp|webp|gif|tiff)$/i.test(v.codec_name) && !(Number(j.format.duration) > 0.5));
      const fr = v && v.avg_frame_rate && v.avg_frame_rate !== "0/0" ? v.avg_frame_rate.split("/").map(Number) : null;
      const alphaFmts = /(rgba|argb|bgra|abgr|yuva|ya8|gbrap|pal8)/;
      resolve({
        path: file,
        duration: Number(j.format.duration) || Number(v && v.duration) || Number(a && a.duration) || 0,
        hasVideo: !!v,
        hasAudio: !!a,
        still,
        width: v ? v.width : 0,
        height: v ? v.height : 0,
        fps: fr && fr[1] ? fr[0] / fr[1] : 0,
        alpha: !!v && (alphaFmts.test(v.pix_fmt || "") || (v.tags && v.tags.alpha_mode === "1")),
        videoCodec: v ? v.codec_name : null,
      });
    });
  });
}

// Junta os arquivos de voz (na ordem) em um WAV 48 kHz estéreo + um 16 kHz mono para o Whisper.
async function prepareVoice(files, outDir, onProgress) {
  fs.mkdirSync(outDir, { recursive: true });
  const out48 = path.join(outDir, "voz.wav");
  const out16 = path.join(outDir, "voz_16k.wav");
  const inputs = files.flatMap((f) => ["-i", f]);
  const concat = files.map((_, i) => `[${i}:a]aresample=48000,aformat=channel_layouts=stereo[a${i}]`).join(";") +
    ";" + files.map((_, i) => `[a${i}]`).join("") + `concat=n=${files.length}:v=0:a=1[out]`;
  let total = 0;
  for (const f of files) total += (await probe(f)).duration;
  await runFfmpeg([...inputs, "-filter_complex", concat, "-map", "[out]", "-c:a", "pcm_s16le", out48], { duration: total, onProgress });
  await runFfmpeg(["-i", out48, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", out16]);
  const outPrev = path.join(outDir, "voz_preview.wav");
  await runFfmpeg(["-i", out48, "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", outPrev]);
  return { voice: out48, voice16k: out16, preview: outPrev, duration: total };
}

// Recria a trilha da voz no TEMPO DA SEQUÊNCIA (clipes picados, vários arquivos, buracos).
// items: [{ path, start, end, in }] (segundos da sequência / ponto de entrada no arquivo)
async function renderVoiceTrack(items, outDir, onProgress) {
  fs.mkdirSync(outDir, { recursive: true });
  const out48 = path.join(outDir, "voz.wav");
  const out16 = path.join(outDir, "voz_16k.wav");
  const files = [...new Set(items.map((i) => i.path))];
  const total = Math.max(...items.map((i) => i.end));
  const inputs = files.flatMap((f) => ["-i", f]);
  const parts = [];
  const labels = [];
  files.forEach((f, fi) => {
    const mine = items.filter((i) => i.path === f);
    parts.push(`[${fi}:a]aresample=48000,aformat=channel_layouts=stereo,asplit=${mine.length}${mine.map((_, k) => `[s${fi}_${k}]`).join("")}`);
    mine.forEach((it, k) => {
      const d = Math.max(0.01, it.end - it.start);
      const ms = Math.round(it.start * 1000);
      parts.push(`[s${fi}_${k}]atrim=start=${it.in.toFixed(3)}:duration=${d.toFixed(3)},asetpts=PTS-STARTPTS,adelay=${ms}|${ms}[c${fi}_${k}]`);
      labels.push(`[c${fi}_${k}]`);
    });
  });
  // base de silêncio garante a duração total
  parts.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${total.toFixed(3)}[base]`);
  parts.push(`[base]${labels.join("")}amix=inputs=${labels.length + 1}:normalize=0:duration=first[out]`);
  await runFfmpeg([...inputs, "-filter_complex", parts.join(";"), "-map", "[out]", "-c:a", "pcm_s16le", out48], { duration: total, onProgress });
  await runFfmpeg(["-i", out48, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", out16]);
  return { voice: out48, voice16k: out16, duration: total };
}

// Decodifica áudio para Float32 intercalado (estéreo 48 kHz).
function decodePCM(file, { start = 0, duration = null, loop = false } = {}) {
  return new Promise((resolve, reject) => {
    const args = ["-v", "error"];
    if (loop) args.push("-stream_loop", "-1");
    if (start) args.push("-ss", String(start));
    args.push("-i", file);
    if (duration) args.push("-t", String(duration));
    args.push("-vn", "-ac", "2", "-ar", "48000", "-f", "f32le", "pipe:1");
    const p = spawn(ffmpegPath(), args, { windowsHide: true });
    const chunks = [];
    let err = "";
    p.stdout.on("data", (d) => chunks.push(d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", reject);
    p.on("close", (code) => {
      if (code !== 0) return reject(new Error("decodificar áudio: " + err));
      const buf = Buffer.concat(chunks);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength - (buf.byteLength % 4));
      resolve(new Float32Array(ab));
    });
  });
}

// Proxy leve para o preview (o Chromium não toca qualquer codec/alfa).
async function makeProxy(file, outFile, { alpha = false } = {}) {
  if (alpha) {
    await runFfmpeg(["-i", file, "-an", "-vf", "scale=960:-2", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p",
      "-b:v", "2M", "-deadline", "realtime", "-cpu-used", "8", "-auto-alt-ref", "0", outFile]);
  } else {
    await runFfmpeg(["-i", file, "-an", "-vf", "scale=-2:540", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "28",
      "-g", "15", "-pix_fmt", "yuv420p", outFile]);
  }
  return outFile;
}

// WAV para o preview (Web Audio).
async function makePreviewWav(file, outFile) {
  await runFfmpeg(["-i", file, "-vn", "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", outFile]);
  return outFile;
}

module.exports = { ffmpegPath, ffprobePath, runFfmpeg, probe, prepareVoice, renderVoiceTrack, decodePCM, makeProxy, makePreviewWav, parseTime };
