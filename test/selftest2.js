// Autoteste do programa completo (roda dentro do Electron).
const fs = require("fs");
module.exports = async (S, api, log) => {
  const out = [];
  const ok = (c, m) => { out.push((c ? "✔ " : "✘ ") + m); if (!c) throw new Error(m); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    // conexão com o "Premiere"
    for (let i = 0; i < 40 && !S.bridge.connected; i++) await wait(250);
    ok(S.bridge.connected, "Premiere conectado (" + (S.bridge.info && S.bridge.info.project) + ")");
    ok(document.getElementById("pill").className.includes("on"), "bolinha verde no topo");

    // SRT automático na pasta da voz
    const srt = api.findSrt();
    ok(srt && srt.endsWith("voz_bruta.srt"), "acha o SRT do TurboScribe na pasta da voz: " + srt);

    // enviar para o Premiere (XML + legendas)
    try { fs.unlinkSync("/tmp/apptest/fake_imported.json"); } catch (_) {}
    await api.sendToPremiere();
    await wait(500);
    const imp = JSON.parse(fs.readFileSync("/tmp/apptest/fake_imported.json", "utf8"));
    ok(imp.imported.some((p) => p.endsWith("Minhas férias.xml")), "Premiere recebeu o XML");
    ok(imp.imported.some((p) => p.endsWith("legendas.srt")), "Premiere recebeu as legendas");
    ok(imp.active === "Minhas férias", "sequência aberta no Premiere");
    const srtOut = fs.readFileSync(imp.imported.find((p) => p.endsWith(".srt")), "utf8");
    ok(srtOut.includes("Na época da escola") && !srtOut.includes("contava os dias"), "legendas só com o que ficou no vídeo");

    // publicação com IA simulada
    window.fetch = async () => ({ ok: true, text: async () => JSON.stringify({ content: [{ type: "text", text: JSON.stringify({
      capitulos: [{ tempo: "0:00", titulo: "As férias" }, { tempo: "2:10", titulo: "Two Hours Project" }, { tempo: "5:00", titulo: "Regra 1" }],
      titulos: ["Eu mudei minhas férias", "O desafio das 2 horas"], descricao: "Neste vídeo...", tags: ["férias", "produtividade"] }) }] }) });
    document.getElementById("apiKeyMain").value = "sk-ant-teste";
    api.showModule("modPublish");
    await api.runPublish();
    ok(document.getElementById("pubDesc").value.includes("0:00 As férias"), "Publicação: descrição com capítulos");
    ok(document.querySelectorAll("#pubTitles .title").length === 2, "Publicação: títulos com botão copiar");
    await wait(300);
    require("electron").ipcRenderer.invoke("app:paths"); // noop
    log("AUTOTESTE OK\n" + out.join("\n"));
  } catch (e) {
    log("AUTOTESTE FALHOU\n" + out.join("\n") + "\n" + e.message);
  }
  fs.writeFileSync("/tmp/apptest/selftest2.txt", document.getElementById("log").textContent);
};
