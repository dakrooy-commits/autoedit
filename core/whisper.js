// Transcrição local com whisper.cpp (Windows, CUDA na placa NVIDIA; cai para CPU se precisar).
// Na primeira vez baixa o motor (~420 MB com CUDA) e o modelo (~1,6 GB).
const https = require("https");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const ENGINES = {
  cuda: { url: "https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.6/whisper-cublas-12.4.0-bin-x64.zip", dir: "cuda" },
  cpu: { url: "https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.6/whisper-blas-bin-x64.zip", dir: "cpu" },
};
const MODELS = {
  "large-v3-turbo": { url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin", size: 1624555275 },
  medium: { url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.bin", size: 1533763059 },
  small: { url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin", size: 487601967 },
};

function download(url, dest, onProgress, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 8) return reject(new Error("redirecionamentos demais"));
    const tmp = dest + ".part";
    https.get(url, { headers: { "User-Agent": "AutoEdit" } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        return resolve(download(next, dest, onProgress, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`download falhou (${res.statusCode}): ${url}`)); }
      const total = Number(res.headers["content-length"]) || 0;
      let got = 0;
      const out = fs.createWriteStream(tmp);
      res.on("data", (c) => { got += c.length; if (onProgress && total) onProgress(got / total, got, total); });
      res.pipe(out);
      out.on("finish", () => out.close(() => { fs.renameSync(tmp, dest); resolve(dest); }));
      out.on("error", reject);
      res.on("error", reject);
    }).on("error", reject);
  });
}

async function unzip(zipFile, destDir) {
  const extract = require("extract-zip");
  await extract(zipFile, { dir: path.resolve(destDir) });
}

function findFile(dir, name) {
  if (!fs.existsSync(dir)) return null;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) return p;
    if (e.isDirectory()) { const r = findFile(p, name); if (r) return r; }
  }
  return null;
}

class Whisper {
  constructor(baseDir, log = () => {}) {
    this.base = baseDir;
    this.log = log;
    fs.mkdirSync(path.join(baseDir, "models"), { recursive: true });
  }

  exe(kind) {
    return findFile(path.join(this.base, ENGINES[kind].dir), process.platform === "win32" ? "whisper-cli.exe" : "whisper-cli");
  }

  async ensureEngine(kind, onProgress) {
    let exe = this.exe(kind);
    if (exe) return exe;
    const zip = path.join(this.base, `engine-${kind}.zip`);
    this.log(`Baixando o motor do Whisper (${kind === "cuda" ? "placa NVIDIA" : "CPU"})...`);
    await download(ENGINES[kind].url, zip, (f) => onProgress && onProgress(f, "motor"));
    await unzip(zip, path.join(this.base, ENGINES[kind].dir));
    fs.unlinkSync(zip);
    exe = this.exe(kind);
    if (!exe) throw new Error("whisper-cli não encontrado depois de extrair");
    return exe;
  }

  async ensureModel(name, onProgress) {
    const m = MODELS[name] || MODELS["large-v3-turbo"];
    const file = path.join(this.base, "models", `ggml-${name}.bin`);
    if (fs.existsSync(file) && fs.statSync(file).size > m.size * 0.95) return file;
    this.log(`Baixando o modelo ${name} (só na primeira vez)...`);
    await download(m.url, file, (f) => onProgress && onProgress(f, "modelo"));
    return file;
  }

  run(exe, model, wav16k, outBase, onProgress, prompt) {
    return new Promise((resolve, reject) => {
      const threads = Math.max(2, Math.min(8, require("os").cpus().length - 1));
      const args = whisperArgs({ model, wav16k, outBase, threads, prompt });
      const p = spawn(exe, args, { cwd: path.dirname(exe), windowsHide: true });
      let log = "";
      const onData = (d) => {
        const s = d.toString();
        log = (log + s).slice(-30000);
        const m = /progress\s*=\s*(\d+)%/.exec(s);
        if (m && onProgress) onProgress(Number(m[1]) / 100, "transcrição");
      };
      p.stdout.on("data", onData);
      p.stderr.on("data", onData);
      p.on("error", reject);
      p.on("close", (code) => {
        const json = outBase + ".json";
        if (code === 0 && fs.existsSync(json)) resolve({ json, log, gpu: /CUDA|cuda/.test(log) });
        else reject(new Error(`whisper saiu com código ${code}: ` + log.split("\n").slice(-8).join(" ")));
      });
    });
  }

  // Transcreve e devolve palavras [{text,start,end}].
  // prompt: termos do vocabulário pessoal (opcional; ver vocab.js).
  async transcribe(wav16k, outBase, { model = "large-v3-turbo", onProgress, prompt } = {}) {
    const modelFile = await this.ensureModel(model, onProgress);
    let exe = await this.ensureEngine("cuda", onProgress);
    let res;
    try {
      res = await this.run(exe, modelFile, wav16k, outBase, onProgress, prompt);
    } catch (e) {
      this.log("Não rodou na placa de vídeo (" + e.message.slice(0, 160) + "). Tentando pela CPU...");
      exe = await this.ensureEngine("cpu", onProgress);
      res = await this.run(exe, modelFile, wav16k, outBase, onProgress, prompt);
    }
    this.log(res.gpu ? "Transcrição feita na placa de vídeo." : "Transcrição feita pela CPU.");
    return parseWhisperJson(JSON.parse(fs.readFileSync(res.json, "utf8")));
  }
}

// Argumentos do whisper-cli. Sem prompt: -mc 0 (não se guia pelo texto anterior,
// o que evita laços e "limpeza" de retakes). Com prompt: o whisper.cpp 1.7.6 só
// usa o --prompt se --max-context > 0, então abre um contexto pequeno.
const PROMPT_CONTEXT = 48;
function whisperArgs({ model, wav16k, outBase, threads, prompt }) {
  const p = String(prompt || "").replace(/\s+/g, " ").trim();
  return ["-m", model, "-f", wav16k, "-l", "pt", "-ml", "1", "-sow", "-mc", p ? String(PROMPT_CONTEXT) : "0",
    ...(p ? ["--prompt", p] : []), "-oj", "-of", outBase, "-pp", "-t", String(threads)];
}

// Saída do whisper-cli -oj com -ml 1 -sow: um segmento por palavra.
function parseWhisperJson(j) {
  const segs = j.transcription || j.segments || [];
  const words = [];
  for (const s of segs) {
    const text = String(s.text || "").trim();
    if (!text) continue;
    let start, end;
    if (s.offsets) { start = s.offsets.from / 1000; end = s.offsets.to / 1000; }
    else { start = Number(s.start); end = Number(s.end); }
    if (!(end >= start)) continue;
    // Pontuação solta gruda na palavra anterior ("..." , "," ".")
    if (/^[\p{P}\s]+$/u.test(text) && words.length) {
      words[words.length - 1].text += text;
      words[words.length - 1].end = Math.max(words[words.length - 1].end, end);
      continue;
    }
    // Pedaço de palavra sem espaço inicial no texto original = continuação
    if (words.length && s.text && !/^\s/.test(s.text) && !/^[\p{P}]/u.test(text)) {
      words[words.length - 1].text += text;
      words[words.length - 1].end = end;
      continue;
    }
    words.push({ text, start, end });
  }
  return words;
}

// Remove "palavras" que o Whisper inventa no silêncio (ex.: "Legendas pela comunidade Amara.org").
function dropHallucinations(words, env, thresholdDb) {
  if (!env) return words;
  return words.filter((w) => {
    const i0 = Math.max(0, Math.floor(w.start / env.hop));
    const i1 = Math.min(env.db.length, Math.ceil(w.end / env.hop) + 1);
    let max = -200;
    for (let i = i0; i < i1; i++) if (env.db[i] > max) max = env.db[i];
    return max >= thresholdDb;
  });
}

module.exports = { Whisper, whisperArgs, parseWhisperJson, dropHallucinations, download, MODELS, ENGINES };
