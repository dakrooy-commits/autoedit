// Autoteste do agente premiere (roda dentro do Electron; use test/selftest_premiere.sh).
const fs = require("fs"), path = require("path");
const { ipcRenderer } = require("electron");
module.exports = async (S, api, log) => {
  const out = [];
  const ok = (c, m) => { out.push((c ? "✔ " : "✘ ") + m); if (!c) throw new Error(m); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 15000) => { for (let t = 0; t < ms; t += 200) { try { if (await fn()) return true; } catch (_) {} await wait(200); } return false; };
  const st = () => JSON.parse(fs.readFileSync(process.env.FAKE_OUT, "utf8"));
  const shot = async (name) => { await wait(400); await ipcRenderer.invoke("test:capture", path.join(process.env.SHOTS || "/home/claude/out", `premiere-${name}.png`)); };
  const H = process.env.HOME;
  try {
    ok(await until(() => S.bridge.connected && S.bridge.info && S.bridge.info.sequence), "Premiere conectado");

    // ---- plugin velho (2.0.5) se recarrega sozinho com o 2.2.0 copiado para Documentos
    ok(await until(() => st().reloads >= 1 && S.bridge.info.plugin === "2.2.0", 20000), `plugin recarregou sozinho: ${st().plugin} (reloads ${st().reloads})`);
    ok(S.bridge.info.caps && S.bridge.info.caps.moveToBin && S.bridge.info.caps.deleteSequence && S.bridge.info.caps.listSequences, "ping informa as capacidades: " + JSON.stringify(S.bridge.info.caps));
    ok(await until(() => /atualizado para 2\.2\.0/.test(document.getElementById("pvToasts").textContent)), "aviso: plugin atualizado");

    // ---- botão Atualizar (GitHub falso com a 9.0.0)
    ok(await until(() => !document.getElementById("btnUpdate").classList.contains("hidden")), "botão Atualizar apareceu na lateral");
    document.getElementById("btnUpdate").click();
    ok(/Pasta vigiada/.test(document.querySelector("#pvModal .pv-notes").textContent), "modal com as notas da release");
    await shot("atualizar");
    await window.__atualizar.install();
    ok(await until(() => window.__atualizar.result), "instalação respondeu");
    const r = window.__atualizar.result;
    ok(r.ok && r.prep && r.prep.verified && fs.readFileSync(path.join(r.prep.appDir, "AutoEdit.exe"), "utf8").includes("9.0.0"), "baixou, conferiu o SHA-256 e extraiu ao lado: " + JSON.stringify(r).slice(0, 300));
    document.getElementById("pvModal").remove(); window.__atualizar.installing = null;

    // ---- montagem 3 vezes: v1, v2 (v1 vai para versões antigas), v3 com "apagar versões antigas"
    await api.startFromPremiere();
    S.v.name = "Minhas férias";
    S.v.settings.bgOn = false;
    for (const i of [0, 1, 2]) ok(await api.runStep(i), "etapa " + (i + 1));
    let s = st();
    ok(s.active === "Minhas férias - AutoEdit", "v1: " + s.active);
    ok(await api.runStep(2), "montagem de novo");
    s = st();
    ok(s.active === "Minhas férias - AutoEdit v2", "v2 criada e aberta: " + s.active);
    const v1 = s.sequences.find((x) => x.name === "Minhas férias - AutoEdit");
    ok(v1 && v1.bin.startsWith("AutoEdit/versões antigas"), "v1 guardada em AutoEdit/versões antigas: " + (v1 && v1.bin));
    ok(s.sequences.find((x) => x.name === "Sequência 01").bin === "", "a sequência original não foi tocada");
    ok(S.v.versions.length === 2 && S.v.versions[0].status === "arquivada" && S.v.versions[1].status === "ativa", "versões no estado do vídeo");
    S.step = 2; api.renderEdit();
    await shot("versoes");
    localStorage.setItem("ae.deleteOldVersions", "1");
    ok(await api.runStep(2), "montagem v3 com apagar ligado");
    s = st();
    ok(s.active === "Minhas férias - AutoEdit v3" && s.deleted.includes("Minhas férias - AutoEdit v2") && s.sequences.some((x) => x.name === "Minhas férias - AutoEdit"), "v3 aberta, v2 apagada, v1 continua guardada");
    ok(!s.deleted.includes("Sequência 01") && s.renamed.length === 0, "nada além das versões do AutoEdit");
    localStorage.setItem("ae.deleteOldVersions", "0");
    const saved = JSON.parse(fs.readFileSync(path.join(S.v.dir, "estado.json"), "utf8"));
    ok(saved.versions.map((x) => x.status).join(",") === "arquivada,apagada,ativa", "estado salvo: " + saved.versions.map((x) => `v${x.n}:${x.status}`).join(" "));

    // ---- pasta vigiada
    localStorage.setItem("ae.watchDir", path.join(H, "gravacoes"));
    localStorage.setItem("ae.watchOn", "1");
    window.__premiere.restartWatch();
    ok(await until(() => window.__premiere.watchStatus().ready === 2, 20000), "pasta vigiada: 2 áudios transcritos em segundo plano");
    const calls1 = fs.readFileSync(process.env.AUTOEDIT_FAKE_WHISPER_LOG, "utf8").trim().split("\n").length;
    api.showPage("pHome");
    ok(/Pasta vigiada: 2 áudios prontos/.test(document.getElementById("pvWatchCard").textContent), "card no Início");
    await shot("inicio");
    api.showPage("pSettings");
    await shot("ajustes");
    document.querySelector("#pSettings").scrollIntoView();
    document.getElementById("pvUseWatched").click();
    ok(await until(() => S.v && S.v.source === "arquivos" && S.v.seq.voice.length === 2), "Editar estes áudios");
    S.v.settings.autoSrt = false;
    ok(await api.runStep(0), "Entender com a pasta vigiada");
    const calls2 = fs.readFileSync(process.env.AUTOEDIT_FAKE_WHISPER_LOG, "utf8").trim().split("\n").length;
    ok(calls2 === calls1, `não transcreveu de novo (${calls1} → ${calls2})`);
    ok(/2 de 2/.test(S.v.wordsSource) && S.v.words.length >= 10 && S.v.words.some((w) => w.start > 8 && /take_2/.test(w.text)), `palavras do cache no tempo certo: ${S.v.words.length} (${S.v.wordsSource})`);
    await shot("entender");
    log("AUTOTESTE OK\n" + out.join("\n"));
  } catch (e) {
    log("AUTOTESTE FALHOU\n" + out.join("\n") + "\n" + e.stack);
  }
  fs.writeFileSync(path.join(H, "selftest.out"), document.getElementById("log").textContent);
  ipcRenderer.send("app:closed-ok");
};
