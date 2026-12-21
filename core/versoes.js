// Versões da montagem no Premiere: "<nome> - AutoEdit", "<nome> - AutoEdit v2", v3...
// Ao montar de novo, a versão nova entra e as antigas vão para o bin "AutoEdit/versões antigas"
// (ou são apagadas, se o usuário ligou isso e o Premiere deixa). A sequência original nunca é tocada.

const OLD_BIN = "AutoEdit/versões antigas";

function baseSeqName(name) { return `${name} - AutoEdit`; }
function versionName(name, n) { return n <= 1 ? baseSeqName(name) : `${baseSeqName(name)} v${n}`; }

// Número da versão a partir do nome da sequência (0 se não for deste vídeo).
function versionOf(seqName, name) {
  const base = baseSeqName(name);
  if (seqName === base) return 1;
  if (!String(seqName).startsWith(base + " v")) return 0;
  const n = Number(String(seqName).slice(base.length + 2));
  return Number.isInteger(n) && n > 1 ? n : 0;
}

// Próximo número: maior entre o que o estado lembra e o que existe no projeto, +1.
function nextVersion(v, existingNames = []) {
  let max = 0;
  for (const x of v.versions || []) max = Math.max(max, x.n || 0);
  if (v.montage && v.montage.seqName) max = Math.max(max, versionOf(v.montage.seqName, v.name));
  for (const s of existingNames) max = Math.max(max, versionOf(s, v.name));
  return max + 1;
}

function caps(bridgeState) {
  const c = (bridgeState && bridgeState.info && bridgeState.info.caps) || {};
  return { listSequences: !!c.listSequences, moveToBin: !!c.moveToBin, renameSequence: !!c.renameSequence, deleteSequence: !!c.deleteSequence };
}

// Antes de montar: escolhe o nome da versão nova.
async function planName(v, { bridge, bridgeState } = {}) {
  let existing = [];
  if (bridge && bridgeState && bridgeState.connected && caps(bridgeState).listSequences) {
    try { existing = (await bridge("listSequences", {}, 15000)).map((s) => s.name); } catch (_) {}
  }
  const n = nextVersion(v, existing);
  return { n, seqName: versionName(v.name, n), existing };
}

// Depois de importar a versão nova: guarda (ou apaga) as antigas e registra no estado do vídeo.
// Devolve uma lista de mensagens para o registro.
async function afterImport(v, { n, seqName, xml }, { bridge, bridgeState, deleteOld = false, connected = true } = {}) {
  const msgs = [];
  v.versions = (v.versions || []).filter((x) => x.seqName !== seqName);
  // versões antigas que o estado não conhecia (ex.: montagem feita antes desta versão do programa)
  if (v.montage && v.montage.seqName && v.montage.seqName !== seqName && !v.versions.some((x) => x.seqName === v.montage.seqName)) {
    const old = versionOf(v.montage.seqName, v.name);
    if (old) v.versions.push({ n: old, seqName: v.montage.seqName, xml: v.montage.xml || null, createdAt: v.montage.createdAt || null, status: "ativa" });
  }
  const protect = [v.seq && v.seq.name].filter(Boolean);
  const c = caps(bridgeState);
  let present = null;
  if (connected && c.listSequences) {
    try { present = new Map((await bridge("listSequences", {}, 15000)).map((s) => [s.name, s])); } catch (_) {}
  }
  for (const old of v.versions) {
    if (old.status !== "ativa" || old.seqName === seqName) continue;
    if (protect.includes(old.seqName) || !versionOf(old.seqName, v.name)) continue; // nunca a original
    if (!connected) continue;
    if (present && !present.has(old.seqName)) { old.status = "sumiu"; continue; }
    const isActive = present && present.get(old.seqName) && present.get(old.seqName).active;
    if (deleteOld && c.deleteSequence && !isActive) {
      try {
        await bridge("deleteSequence", { name: old.seqName, protect }, 20000);
        old.status = "apagada"; msgs.push(`Versão antiga "${old.seqName}" apagada.`);
        continue;
      } catch (e) { msgs.push(`Não apaguei "${old.seqName}": ${e.message}. Vou só guardar.`); }
    }
    if (c.moveToBin) {
      try {
        await bridge("moveToBin", { name: old.seqName, bin: OLD_BIN, protect }, 20000);
        old.status = "arquivada"; old.bin = OLD_BIN;
        msgs.push(`Versão antiga "${old.seqName}" guardada em ${OLD_BIN.replace("/", "\\")}.`);
      } catch (e) { msgs.push(`Não consegui guardar "${old.seqName}": ${e.message}`); }
    } else {
      msgs.push(`"${old.seqName}" continua no projeto (atualize o plugin para guardar as versões antigas sozinho).`);
    }
  }
  v.versions.push({ n, seqName, xml: xml || null, createdAt: Date.now(), status: "ativa" });
  v.versions.sort((a, b) => a.n - b.n);
  return msgs;
}

module.exports = { OLD_BIN, baseSeqName, versionName, versionOf, nextVersion, planName, afterImport, caps };
