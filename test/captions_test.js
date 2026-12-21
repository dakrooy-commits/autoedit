const fs = require("fs"), assert = require("assert");
const cap = require("../core/captions.js");
const { parseSubtitles } = require("../core/transcript.js");
const p = JSON.parse(fs.readFileSync("/tmp/apptest/Projeto Teste/projeto.autoedit.json", "utf8"));
const words = parseSubtitles(fs.readFileSync(__dirname + "/audio_teste.srt", "utf8"));
const lines = cap.buildCaptions(words, p.clips);
const srt = cap.toSrt(lines);
fs.writeFileSync("/tmp/apptest/legendas.srt", srt);
// sem sobreposição, todas curtas, tudo dentro da duração do vídeo
const total = Math.max(...p.clips.map((c) => c.start + c.dur));
for (let i = 0; i < lines.length; i++) {
  assert.ok(lines[i].text.length <= 40, "linha longa: " + lines[i].text);
  assert.ok(lines[i].end > lines[i].start);
  if (i) assert.ok(lines[i].start >= lines[i - 1].end, "sobreposição em " + i);
  assert.ok(lines[i].end <= total + 0.5);
}
// as palavras das frases cortadas NÃO aparecem (ex.: a intro antiga "Eu contava os dias")
assert.ok(!srt.includes("contava os dias"), "texto cortado não pode estar na legenda");
assert.ok(srt.includes("Na época da escola"), "texto mantido está na legenda");
// primeira legenda começa depois da intro (1,5 s)
assert.ok(lines[0].start >= 1.5);
console.log(`legendas ✔ ${lines.length} linhas; exemplo:\n` + srt.split("\r\n\r\n").slice(0, 4).join("\n\n"));
