// Mantém o plugin "AutoEdit Ponte" em Documentos\AutoEdit\plugin-ponte igual ao que vem com o programa.
// O UXP Developer Tool carrega o plugin dessa pasta; quando a versão carregada é mais velha,
// o programa pede para o plugin se recarregar (comando "reload") ou explica o Reload no Developer Tool.
const fs = require("fs");
const path = require("path");
const { newer } = require("./updater.js");

function manifestVersion(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")).version || null; } catch (_) { return null; }
}

// Copia os arquivos que mudaram. Devolve { dir, version, changed: [arquivos] }.
function syncPlugin(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  const changed = [];
  for (const f of fs.readdirSync(src)) {
    const a = path.join(src, f), b = path.join(dest, f);
    if (!fs.statSync(a).isFile()) continue;
    const data = fs.readFileSync(a);
    let same = false;
    try { same = fs.readFileSync(b).equals(data); } catch (_) {}
    if (same) continue;
    // escreve num temporário e renomeia: o UXP nunca lê um arquivo pela metade
    fs.writeFileSync(b + ".tmp", data);
    fs.renameSync(b + ".tmp", b);
    changed.push(f);
  }
  return { dir: dest, manifest: path.join(dest, "manifest.json"), version: manifestVersion(src), changed };
}

// O que fazer com o plugin conectado. loaded = versão que o plugin informou no ping.
function pluginStatus(loaded, bundled) {
  if (!loaded || !bundled) return "desconhecido";
  return newer(bundled, loaded) ? "velho" : "ok";
}

module.exports = { manifestVersion, syncPlugin, pluginStatus };
