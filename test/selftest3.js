// Autoteste do programa de etapas (roda dentro do Electron, com o Premiere falso).
const fs = require("fs");
module.exports = async (S, api, log) => {
  const out = [];
  const ok = (c, m) => { out.push((c ? "✔ " : "✘ ") + m); if (!c) throw new Error(m); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const st = () => JSON.parse(fs.readFileSync(process.env.FAKE_OUT || process.env.FAKE_PREMIERE_OUT || "/tmp/apptest/fake_imported.json", "utf8"));
  try {
    for (let i = 0; i < 40 && !(S.bridge.connected && S.bridge.info && S.bridge.info.sequence); i++) await wait(250);
    ok(S.bridge.connected, "Premiere conectado");
    await wait(3500);
    ok(document.getElementById("heroTitle").textContent === "BORA EDITAR?", "Início mostra a sequência ativa: " + document.getElementById("heroSub").textContent);
    await api.startFromPremiere();
    ok(S.v && S.v.seq.voiceTrack === 2 && S.v.seq.voice.length === 1, "leu a sequência (voz na A2)");
    S.v.name = "Minhas férias";
    ok(await api.runStep(0), "1. Entender (usou o SRT da pasta)");
    ok(/TurboScribe/.test(S.v.wordsSource) && S.v.words.length > 2000, `palavras: ${S.v.words.length} (${S.v.wordsSource})`);
    ok(await api.runStep(1), "2. Decupar");
    const kept = S.v.phrases.filter((p) => p.keep).length;
    ok(kept === 92, `frases mantidas: ${kept} de ${S.v.phrases.length}`);
    S.v.settings.bgPath = "/tmp/apptest/gameplay.mp4"; S.v.settings.bgDuration = 20; S.v.settings.bgOn = true;
    ok(await api.runStep(2), "3. Montagem");
    let s = st();
    ok(s.imported.some((p) => p.endsWith(".xml")) && s.active === "Minhas férias - AutoEdit", "Premiere recebeu e abriu a sequência montada");
    const xml = fs.readFileSync(s.imported.find((p) => p.endsWith(".xml")), "utf8");
    ok(xml.includes("gameplay.mp4") && xml.includes("Intro.mov") && xml.includes("overlay.png") && xml.includes("score_tally.wav"), "XML com gameplay, intro, overlay e efeito");
    ok(await api.runStep(4), "4. Legendas");
    await window.legendasImportar(); // as legendas agora são revisadas antes de importar
    s = st();
    const srt = fs.readFileSync(s.imported.find((p) => p.endsWith(".srt")), "utf8");
    const fala = srt.split(/\r?\n/).filter((l) => l && !/^\d+$/.test(l) && !/-->/.test(l)).join(" "); // legendas curtas: junta o texto
    ok(fala.includes("Na época da escola") && !fala.includes("contava os dias"), "legendas só com o que ficou");
    window.fetch = async () => ({ ok: true, text: async () => JSON.stringify({ content: [{ type: "text", text: JSON.stringify({
      capitulos: [{ tempo: "0:00", titulo: "As férias" }, { tempo: "2:10", titulo: "Two Hours Project" }, { tempo: "5:00", titulo: "As 3 regras" }],
      titulos: ["Eu mudei minhas férias", "O desafio das 2 horas", "Parei de desperdiçar as férias"], descricao: "Neste vídeo eu conto...", tags: ["férias"] }) }] }) });
    localStorage.setItem("ae.apiKey", "sk-ant-teste");
    localStorage.setItem("ae.pubApi", "1"); // caminho pela API (Avançado)
    ok(await api.runStep(5), "5. Publicação");
    // ouvir no Premiere: clique numa frase move o playhead da sequência original
    await api.seekPremiere(42);
    await wait(300);
    s = st();
    ok(s.seeks.length && Math.abs(s.seeks.pop() - 41.8) < 0.01 && s.active === "Sequência 01", "clicar na frase leva o playhead do Premiere até ela");
    S.step = 1; api.renderEdit();
    log("AUTOTESTE OK\n" + out.join("\n"));
  } catch (e) {
    log("AUTOTESTE FALHOU\n" + out.join("\n") + "\n" + e.message);
  }
  const _txt = document.getElementById("log").textContent;
  try { fs.writeFileSync(process.env.FAKE_PREMIERE_OUT ? process.env.HOME + "/selftest3.txt" : "/tmp/apptest/selftest3.txt", _txt); } catch (_) {}
  if (process.env.HOME) fs.writeFileSync(require("path").join(process.env.HOME, "selftest.out"), _txt);
  if (process.env.FAKE_PREMIERE_OUT) setTimeout(() => window.close(), 300);
  else if (process.env.AUTOEDIT_SELFTEST_EXIT !== "0") require("electron").ipcRenderer.send("app:closed-ok");
};
