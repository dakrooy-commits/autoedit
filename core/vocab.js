// Vocabulário pessoal: termos do canal (dakrooy, CS2, Premiere...) e trocas
// para o que o Whisper/TurboScribe escreve errado ("Dacrói" -> "dakrooy").
// Arquivo: Documentos\AutoEdit\vocabulario.json
//
// {
//   "termos": ["dakrooy", "CS2"],
//   "trocas": [{ "de": "Dacrói", "para": "dakrooy" }, { "de": "da Croy", "para": "dakrooy" }],
//   "dicaWhisper": false
// }
//
// "dicaWhisper": manda os termos como --prompt para o whisper-cli. Atenção: no
// whisper.cpp 1.7.6 o prompt só é usado se --max-context > 0; com ele ligado o
// Whisper passa a se guiar também pelo texto anterior (pode "limpar" retakes),
// por isso vem desligado. As trocas valem sempre.
const fs = require("fs");
const path = require("path");

const FILE = "vocabulario.json";
const SEED = {
  termos: ["dakrooy"],
  trocas: [
    { de: "Dacrói", para: "dakrooy" },
    { de: "Dacroi", para: "dakrooy" },
    { de: "da Croy", para: "dakrooy" },
  ],
  dicaWhisper: false,
};

const norm = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");

function sanitize(v) {
  const termos = [...new Set((Array.isArray(v && v.termos) ? v.termos : []).map((t) => String(t).trim()).filter(Boolean))];
  const seen = new Set();
  const trocas = [];
  for (const t of Array.isArray(v && v.trocas) ? v.trocas : []) {
    const de = String((t && t.de) || "").trim(), para = String((t && t.para) || "").trim();
    if (!de || !para || norm(de) === norm(para) || !norm(de)) continue;
    const k = de.split(/\s+/).map(norm).join(" ");
    if (seen.has(k)) continue;
    seen.add(k);
    trocas.push({ de, para });
  }
  return { termos, trocas, dicaWhisper: !!(v && v.dicaWhisper) };
}

// dir = Documentos\AutoEdit. Cria o arquivo com o padrão na primeira vez.
function load(dir) {
  const f = path.join(dir, FILE);
  try {
    if (fs.existsSync(f)) return sanitize(JSON.parse(fs.readFileSync(f, "utf8")));
  } catch (_) { /* arquivo quebrado: usa o padrão sem sobrescrever */ return sanitize(SEED); }
  const v = sanitize(SEED);
  try { save(dir, v); } catch (_) {}
  return v;
}

function save(dir, v) {
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, FILE);
  const clean = sanitize(v);
  fs.writeFileSync(f + ".tmp", JSON.stringify(clean, null, 2), "utf8");
  fs.renameSync(f + ".tmp", f);
  return clean;
}

// Texto para o --prompt do Whisper (curto: o limite é ~220 tokens).
function promptText(v) {
  const t = sanitize(v).termos;
  if (!t.length) return "";
  let s = "";
  for (const x of t) { const next = s ? s + ", " + x : x; if (next.length > 200) break; s = next; }
  return s + ".";
}

// Aplica as trocas nas palavras [{text,start,end}] (aceita trocas de várias
// palavras: "da Croy" -> "dakrooy"). Mantém a pontuação colada antes/depois.
// Devolve uma lista nova; não mexe na original.
function applyReplacements(words, v) {
  const rules = sanitize(v).trocas
    .map((t) => ({ src: t.de.split(/\s+/).map(norm).filter(Boolean), para: t.para }))
    .filter((r) => r.src.length)
    .sort((a, b) => b.src.length - a.src.length); // mais longas primeiro
  if (!rules.length || !words || !words.length) return words;
  const keys = words.map((w) => norm(w.text));
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const r = rules.find((r) => r.src.every((s, q) => keys[i + q] === s) &&
      // não junta palavras de frases diferentes (pontuação final no meio)
      r.src.slice(0, -1).every((_, q) => !/[.!?…]$/.test(words[i + q].text)));
    if (!r) { out.push(words[i]); continue; }
    const first = words[i], last = words[i + r.src.length - 1];
    const lead = (first.text.match(/^[^\p{L}\p{N}]*/u) || [""])[0];
    const trail = (last.text.match(/[^\p{L}\p{N}]*$/u) || [""])[0];
    out.push({ ...first, text: lead + r.para + trail, start: first.start, end: last.end });
    i += r.src.length - 1;
  }
  return out;
}

module.exports = { load, save, sanitize, promptText, applyReplacements, SEED, FILE };
