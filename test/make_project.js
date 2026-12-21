// Cria um projeto de teste pronto para abrir no app.
const fs = require("fs"), path = require("path");
const tl = require("../core/timeline.js"), pl = require("../core/pipeline.js"), media = require("../core/media.js");
const { parseSubtitles } = require("../core/transcript.js");
const T = "/tmp/apptest", A = path.join(__dirname, "..", "assets"), D = path.join(T, "Projeto Teste");
(async () => {
  fs.mkdirSync(path.join(D, "cache"), { recursive: true });
  const v = await media.prepareVoice([path.join(T, "voz_bruta.wav")], path.join(D, "cache"));
  const env = pl.loadEnvelope(v.voice16k);
  const words = pl.cleanWords(parseSubtitles(fs.readFileSync(path.join(__dirname, "audio_teste.srt"), "utf8")), env, {});
  const phrases = pl.analyzePhrases(words, {});
  const p = tl.newProject("Minhas férias");
  p.media.voice = { files: [path.join(T, "voz_bruta.wav")], path: v.voice, voice16k: v.voice16k, preview: v.preview, duration: v.duration };
  const g = await media.probe(path.join(T, "gameplay.mp4"));
  p.media.bg = { path: g.path, duration: g.duration };
  p.phrases = phrases.map((x) => ({ id: x.id, start: x.start, end: x.end, text: x.text, keep: x.keep, reason: x.reason, isMarker: x.isMarker }));
  const segs = pl.segmentsFor(p.phrases, env, v.duration, p.settings);
  tl.buildFromSegments(p, segs, {
    intro: { path: path.join(A, "Intro.mov"), duration: 3, audio: path.join(A, "intro_audio.wav"), preview: path.join(A, "intro_preview.webm") },
    sfx: { path: path.join(A, "score_tally.wav"), duration: 0.5095 }, overlay: { path: path.join(A, "overlay.png") },
  }, Object.fromEntries(p.phrases.map((x) => [x.id, x.text])));
  // um insert de imagem de exemplo
  p.clips.push({ id: tl.newId(), track: "inserts", src: path.join(A, "overlay.png"), type: "image", start: 20, in: 0, dur: 3, gain: -100 });
  p.words = "palavras.json";
  fs.writeFileSync(path.join(D, "cache", "palavras.json"), JSON.stringify(words));
  fs.writeFileSync(path.join(D, "cache", "palavras_limpas.json"), JSON.stringify(words));
  fs.writeFileSync(path.join(D, "projeto.autoedit.json"), JSON.stringify(p));
  console.log("projeto:", path.join(D, "projeto.autoedit.json"), p.clips.length, "clipes");
})();
