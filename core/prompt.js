// Publicação sem API: monta um prompt para colar no chat do Claude e lê a resposta.
const { finalScript, fixChapters, fmt } = require("./publish.js");

const CANAL = `Canal: dakrooy (YouTube, Brasil). Um criador jovem falando direto pra câmera, tom informal e próximo, com humor leve.
Público: brasileiros jovens. Escreva como ele fala: natural, sem cara de texto corporativo, sem clickbait mentiroso.`;

// clips: os cortes da montagem (tempo do vídeo final). extra: { titulo, tema, duracao } opcionais.
function buildPrompt(words, clips, extra = {}) {
  const script = finalScript(words, clips);
  const total = extra.duracao || Math.max(0, ...clips.map((c) => c.start + c.dur));
  const ctx = [];
  if (extra.titulo) ctx.push(`Título provisório: ${extra.titulo}`);
  if (extra.tema) ctx.push(`Tema: ${extra.tema}`);
  return `Oi Claude! Preciso dos textos de publicação de um vídeo do YouTube. Abaixo está o roteiro FINAL (já editado), com o tempo de cada frase no vídeo final entre colchetes.

## Contexto
${CANAL}
${ctx.length ? ctx.join("\n") + "\n" : ""}Duração do vídeo final: ${fmt(total)}

## O que eu preciso
1. **titulos**: 6 opções de título, até 70 caracteres cada, variadas (curiosidade, história pessoal, promessa). Sem emojis, sem CAPS LOCK no título inteiro.
2. **descricao**: 2 parágrafos curtos pra descrição do YouTube, no tom do canal. Sem hashtags, sem links inventados, sem listar os capítulos aqui.
3. **capitulos**: os capítulos da descrição, seguindo as regras do YouTube:
   - o primeiro começa em "0:00";
   - no mínimo 3 capítulos (o ideal é de 4 a 10);
   - cada capítulo dura pelo menos 10 segundos (tempos com 10 s ou mais de distância);
   - use SOMENTE tempos que aparecem nos colchetes do roteiro (formato m:ss ou h:mm:ss);
   - títulos curtos, até 40 caracteres, sem emojis.
4. **tags**: 10 tags.

## Formato da resposta
Responda SÓ com um bloco de código JSON, exatamente neste formato, sem nada antes ou depois:
\`\`\`json
{
  "titulos": ["...", "..."],
  "descricao": "parágrafo 1\\n\\nparágrafo 2",
  "capitulos": [{ "tempo": "0:00", "titulo": "..." }, { "tempo": "1:23", "titulo": "..." }],
  "tags": ["...", "..."]
}
\`\`\`

## Roteiro final
${script}
`;
}

// Acha o JSON na resposta colada: bloco ```json, ou o primeiro {...} balanceado.
function findJsonText(text) {
  const s = String(text || "");
  const fence = /```(?:json|JSON)?\s*\n?([\s\S]*?)```/.exec(s);
  const pool = fence && fence[1].includes("{") ? fence[1] : s;
  const a = pool.indexOf("{");
  if (a < 0) return null;
  let depth = 0, inStr = false, q = "", escp = false;
  for (let i = a; i < pool.length; i++) {
    const c = pool[i];
    if (inStr) {
      if (escp) escp = false;
      else if (c === "\\") escp = true;
      else if (c === q) inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; q = c; }
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return pool.slice(a, i + 1);
  }
  return pool.slice(a); // sem fechar: tenta mesmo assim
}

// Conserta os vícios comuns de JSON colado (aspas curvas, vírgula sobrando, comentários).
function looseParse(txt) {
  try { return JSON.parse(txt); } catch (_) {}
  let t = txt
    .replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/,\s*([}\]])/g, "$1");
  // quebra de linha crua dentro de string
  t = t.replace(/"((?:[^"\\]|\\.)*)"/g, (m, inner) => '"' + inner.replace(/\r?\n/g, "\\n") + '"');
  return JSON.parse(t);
}

const toList = (x) => (Array.isArray(x) ? x : typeof x === "string" ? x.split(/\n|,(?=\s*[^\d])/) : [])
  .map((v) => String(typeof v === "object" && v ? v.titulo || v.title || v.texto || "" : v).trim().replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").replace(/^"(.*)"$/, "$1"))
  .filter(Boolean);

// capítulos: aceita lista de objetos, lista de "0:00 Título" ou um texto com uma linha por capítulo
function toChapters(x) {
  let arr = x;
  if (typeof x === "string") arr = x.split(/\n/);
  if (!Array.isArray(arr)) return [];
  return arr.map((c) => {
    if (c && typeof c === "object") return { tempo: String(c.tempo || c.time || c.inicio || c.timestamp || "").trim(), titulo: String(c.titulo || c.title || c.nome || "").trim() };
    const m = /^\s*[-*]?\s*\(?(\d{1,2}(?::\d{2}){1,2})\)?\s*[-–—:]?\s*(.+)$/.exec(String(c));
    return m ? { tempo: m[1], titulo: m[2].trim() } : null;
  }).filter((c) => c && c.tempo && c.titulo);
}

// Lê a resposta colada. Devolve { capitulos, titulos, descricao, tags, avisos } ou lança Error com mensagem amigável.
function parseAnswer(text, total) {
  const raw = findJsonText(text);
  if (!raw) throw new Error("Não achei o JSON na resposta. Copie a resposta inteira do Claude (com o bloco ```json).");
  let j;
  try { j = looseParse(raw); } catch (e) { throw new Error("O JSON da resposta está quebrado (" + e.message.replace(/^JSON\.parse: /, "") + "). Peça pro Claude mandar de novo só o bloco JSON."); }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("A resposta não tem o formato esperado.");
  const pick = (...keys) => { for (const k of keys) if (j[k] !== undefined) return j[k]; return undefined; };
  const titulos = toList(pick("titulos", "títulos", "titles", "titulo")).slice(0, 10);
  let descricao = pick("descricao", "descrição", "description", "desc");
  descricao = Array.isArray(descricao) ? descricao.join("\n\n") : String(descricao || "").trim();
  const tags = toList(pick("tags", "palavras_chave")).map((t) => t.replace(/^#/, "")).slice(0, 20);
  const pedidos = toChapters(pick("capitulos", "capítulos", "chapters"));
  const capitulos = fixChapters(pedidos, total);
  const avisos = [];
  if (!titulos.length) avisos.push("Veio sem títulos.");
  if (!descricao) avisos.push("Veio sem descrição.");
  if (!pedidos.length) avisos.push("Veio sem capítulos.");
  else if (!capitulos.length) avisos.push(`Os capítulos não seguem as regras do YouTube (mínimo 3, com 10 s de distância) e foram tirados. Peça pro Claude refazer os capítulos.`);
  else {
    const changed = pedidos.length - capitulos.length;
    if (changed > 0) avisos.push(`${changed} capítulo(s) tirado(s) por ficar(em) a menos de 10 s do anterior ou fora do vídeo.`);
    const secs = (t) => t.split(":").map(Number).reduce((a, b) => a * 60 + b, 0);
    if (Math.min(...pedidos.map((c) => secs(c.tempo))) > 0) avisos.push("O primeiro capítulo foi ajustado para 0:00.");
  }
  return { capitulos, titulos, descricao, tags, avisos };
}

module.exports = { buildPrompt, parseAnswer, findJsonText, looseParse, CANAL };
