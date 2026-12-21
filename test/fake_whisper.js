// "Whisper" de teste (AUTOEDIT_FAKE_WHISPER): uma palavra por segundo, sem baixar nada.
const media = require("../core/media.js");
const path = require("path");
module.exports = async (file, onProgress = () => {}) => {
  if (process.env.AUTOEDIT_FAKE_WHISPER_LOG) require("fs").appendFileSync(process.env.AUTOEDIT_FAKE_WHISPER_LOG, file + "\n");
  const dur = (await media.probe(file)).duration;
  onProgress(0.5, "transcrição");
  await new Promise((r) => setTimeout(r, Number(process.env.AUTOEDIT_FAKE_WHISPER_MS || 100)));
  const tag = path.basename(file).replace(/\.\w+$/, "").replace(/\s+/g, "_");
  const words = [];
  for (let i = 0; i + 0.6 < dur; i++) words.push({ text: i % 7 === 6 ? `${tag}_${i}.` : `${tag}_${i}`, start: i + 0.1, end: i + 0.6 });
  onProgress(1, "transcrição");
  return words;
};
