// Teste de ponta a ponta sem interface: voz -> palavras -> decupagem -> timeline -> MP4 + XML
const fs = require("fs"), path = require("path"), assert = require("assert");
const media = require("../core/media.js");
const pl = require("../core/pipeline.js");
const tl = require("../core/timeline.js");
const render = require("../core/render.js");
const { timelineToXml } = require("../core/xml.js");
const { parseSubtitles } = require("../core/transcript.js");
const { parseWhisperJson } = require("../core/whisper.js");
const T = "/tmp/apptest", A = path.join(__dirname, "..", "assets");

(async () => {
  // Saída do whisper-cli (-ml 1 -sow -oj)
  const wj = { transcription: [
    { offsets: { from: 0, to: 320 }, text: " Na" }, { offsets: { from: 320, to: 700 }, text: " época" },
    { offsets: { from: 700, to: 900 }, text: "," }, { offsets: { from: 900, to: 1200 }, text: " eu" },
    { offsets: { from: 1200, to: 1500 }, text: " sempre" }, { offsets: { from: 1500, to: 1600 }, text: "..." },
    { offsets: { from: 1600, to: 1900 }, text: " perfec" }, { offsets: { from: 1900, to: 2300 }, text: "cionismo" }] };
  const ww = parseWhisperJson(wj);
  assert.deepStrictEqual(ww.map((w) => w.text), ["Na", "época,", "eu", "sempre...", "perfeccionismo"]);
  console.log("parse do Whisper ✔");

  let t0 = Date.now();
  const v = await media.prepareVoice([path.join(T, "voz_bruta.wav")], path.join(T, "proj"));
  console.log("voz preparada", v.duration.toFixed(1), "s em", Date.now() - t0, "ms");
  t0 = Date.now();
  const env = pl.loadEnvelope(v.voice16k);
  console.log("envelope", Date.now() - t0, "ms; voz", env.voiceDb.toFixed(1), "ruído", env.floorDb.toFixed(1));

  // Palavras (aqui do SRT; no app vêm do Whisper) + uma "alucinação" no silêncio
  let words = parseSubtitles(fs.readFileSync(path.join(__dirname, "audio_teste.srt"), "utf8"));
  words.push({ text: "Legendas", start: 3.0, end: 3.4 }, { text: "Amara.org", start: 3.4, end: 4.0 });
  words.sort((a, b) => a.start - b.start);
  const clean = pl.cleanWords(words, env, {});
  assert.ok(!clean.some((w) => /Amara/.test(w.text)), "alucinação no silêncio removida");
  console.log("alucinações removidas:", words.length - clean.length);

  const phrases = pl.analyzePhrases(clean, {});
  const segs = pl.segmentsFor(phrases, env, v.duration, {});
  console.log("frases", phrases.length, "mantidas", phrases.filter((p) => p.keep).length, "trechos", segs.length);

  const p = tl.newProject("Teste");
  p.media.voice = { path: v.voice, duration: v.duration };
  const g = await media.probe(path.join(T, "gameplay.mp4"));
  p.media.bg = { path: g.path, duration: g.duration };
  const intro = await media.probe(path.join(A, "Intro.mov"));
  const assets = {
    intro: { path: intro.path, duration: intro.duration, audio: path.join(A, "intro_audio.wav"), preview: path.join(A, "intro_preview.webm") },
    sfx: { path: path.join(A, "score_tally.wav"), duration: (await media.probe(path.join(A, "score_tally.wav"))).duration },
    overlay: { path: path.join(A, "overlay.png") },
  };
  tl.buildFromSegments(p, segs, assets);
  const total = tl.totalDuration(p);
  console.log("timeline", p.clips.length, "clipes,", (total / 60).toFixed(2), "min");
  // Voz alternada e sobreposta
  const voz = p.clips.filter((c) => c.track.startsWith("voice")).sort((a, b) => a.start - b.start);
  assert.ok(voz.every((c, i) => i === 0 || c.track !== voz[i - 1].track), "voz alterna A/B");
  for (const tr of ["voiceA", "voiceB"]) {
    const cs = p.clips.filter((c) => c.track === tr).sort((a, b) => a.start - b.start);
    assert.ok(cs.every((c, i) => i === 0 || c.start >= tl.clipEnd(cs[i - 1]) - 1e-6), "sem encavalar em " + tr);
  }

  // Edição: dividir, apagar com fechamento
  let clips = tl.splitAt(p.clips, [voz[3].id], voz[3].start + voz[3].dur / 2);
  assert.strictEqual(clips.length, p.clips.length + 1);
  const before = tl.totalDuration({ clips });
  const victim = clips.find((c) => c.id === voz[5].id);
  clips = tl.rippleDelete(clips, [victim.id]);
  assert.ok(Math.abs(tl.totalDuration({ clips }) - (before - victim.dur)) < 1e-6, "ripple encurta o vídeo");
  console.log("edições ✔");

  // XML
  fs.writeFileSync(path.join(T, "out.xml"), timelineToXml(p, { [g.path]: g.duration }));

  // Render só do primeiro minuto (para o teste ser rápido)
  const short = tl.clone(p);
  short.clips = short.clips.filter((c) => c.start < 60).map((c) => ({ ...c, dur: Math.min(c.dur, 60 - c.start) }));
  t0 = Date.now();
  const r = await render.exportMp4(short, path.join(T, "out.mp4"), { encoder: "libx264", onProgress: () => {} });
  console.log("render", r.encoder, ((Date.now() - t0) / 1000).toFixed(1), "s para", r.duration.toFixed(1), "s de vídeo");
  const o = await media.probe(path.join(T, "out.mp4"));
  assert.ok(Math.abs(o.duration - 60) < 0.2 && o.hasAudio && o.width === 1920, "mp4 ok");
  console.log("MP4 ✔", o.width + "x" + o.height, o.duration.toFixed(2) + "s");
})().catch((e) => { console.error("FALHOU:", e); process.exit(1); });
