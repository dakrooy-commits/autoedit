// Leitura do JSON completo do whisper-cli (-ojf): tokens em pedaços de bytes, DTW, pontuação.
const assert = require("assert");
const { parseWhisperFull, whisperArgs } = require("../core/whisper.js");
// monta o arquivo do jeito que o whisper.cpp escreve: bytes crus dentro das strings
function arquivo(segs) {
  const parts = [];
  const esc = (b) => Buffer.concat([Buffer.from('"'), b, Buffer.from('"')]);
  parts.push(Buffer.from('{"systeminfo":"x","model":{},"params":{},"result":{"language":"pt"},"transcription":['));
  segs.forEach((s, i) => {
    parts.push(Buffer.from(`${i ? "," : ""}{"timestamps":{"from":"","to":""},"offsets":{"from":${s.from},"to":${s.to}},"text":`));
    parts.push(esc(Buffer.concat(s.tokens.map((t) => t[0]))));
    parts.push(Buffer.from(',"tokens":['));
    s.tokens.forEach((t, j) => {
      parts.push(Buffer.from(`${j ? "," : ""}{"text":`));
      parts.push(esc(t[0]));
      parts.push(Buffer.from(`,"timestamps":{"from":"","to":""},"offsets":{"from":${t[1]},"to":${t[2]}},"id":1,"p":0.9,"t_dtw":${t[3] ?? -1}}`));
    });
    parts.push(Buffer.from("]}"));
  });
  parts.push(Buffer.from("]}"));
  return Buffer.concat(parts);
}
const nao = Buffer.from(" não"); // " n" + 0xC3 + 0xA3 "o" → o "ã" chega partido em dois tokens
const tok = (s, a, b, d) => [Buffer.isBuffer(s) ? s : Buffer.from(s), a, b, d];
const buf = arquivo([
  { from: 0, to: 2000, tokens: [tok("[_BEG_]", 0, 0), tok(" Eu", 0, 300), tok(nao.subarray(0, 3), 300, 450), tok(nao.subarray(3), 450, 600), tok(" sei", 600, 900), tok(",", 900, 950), tok(" mano", 950, 1400), tok(".", 1400, 1450), tok("[_TT_100]", 2000, 2000)] },
  { from: 2500, to: 4000, tokens: [tok(" Coração", 2500, 3100, 260), tok(" ação", 3100, 3600, 315)] },
]);
const w = parseWhisperFull(buf);
assert.deepStrictEqual(w.map((x) => x.text), ["Eu", "não", "sei,", "mano.", "Coração", "ação"], JSON.stringify(w));
assert.strictEqual(w[1].start, 0.3);
assert(Math.abs(w[4].start - 2.6) < 1e-9, "DTW usado quando existe: " + w[4].start);
assert(w.every((x) => x.end > x.start));
assert(w[4].end <= w[5].start + 1e-9, "fim da palavra não passa do começo da próxima");
// argumentos
const a = whisperArgs({ model: "m.bin", wav16k: "v.wav", outBase: "o", threads: 4, dtw: "large.v3.turbo" });
assert(a.includes("-ojf") && a.includes("-dtw") && !a.includes("-ml"), a.join(" "));
const b = whisperArgs({ model: "m.bin", wav16k: "v.wav", outBase: "o", threads: 4, modo: "palavra" });
assert(b.includes("-ml") && b.includes("-oj") && !b.includes("-ojf"));
console.log("whisper_full_test ok");
