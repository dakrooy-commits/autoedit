// Autoteste da aba "Registro do Claude" no Decupar (Electron + Premiere falso).
// Uso: AUTOEDIT_SHOTS=/home/claude/out sh test/run_fluxo.sh test/selftest_registro.js → $HOME/selftest_registro.txt
const fs = require("fs"), path = require("path");
const { ipcRenderer } = require("electron");
module.exports = async (S, api, log) => {
  const out = [];
  const ok = (c, m) => { out.push((c ? "✔ " : "✘ ") + m); if (!c) throw new Error(m); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (n) => { if (!process.env.AUTOEDIT_SHOTS) return; await wait(300); await ipcRenderer.invoke("selftest:shot", path.join(process.env.AUTOEDIT_SHOTS, `registro-${n}.png`)); };
  const $ = (q) => document.querySelector(q);
  try {
    for (let i = 0; i < 40 && !(S.bridge.connected && S.bridge.info && S.bridge.info.sequence); i++) await wait(250);
    await api.startFromPremiere();
    api.showPage("pEdit");
    ok(await api.runStep(0), "1. Entender");
    S.step = 1; api.renderEdit(); await wait(200);
    ok(!!$(".regtabs"), "Decupar tem as abas Automático / Registro do Claude");
    $('.regtabs [data-m="registro"]').click(); await wait(200);
    ok(S.v.settings.decModo === "registro" && !!$("#regAnswer"), "aba Registro aberta");
    ok(/Copiar transcrição/.test(document.getElementById("pEdit").textContent), "botão da etapa vira Copiar transcrição");
    const before = (S.v.phrases || []).length;
    ok((await api.runStep(1)) && !S.v.done.decupar, "rodar a etapa só copia a transcrição (fica pendente)");
    const p = Registro.prompt();
    const lines = p.split("\n").filter((l) => /^L\d+ \[/.test(l));
    ok(lines.length > 20, `transcrição em ${lines.length} linhas numeradas`);
    await shot("copiar");
    // registro de mentira: tira a L1 inteira e as 3 primeiras palavras da L3
    const l3 = lines[2].replace(/^L3 \[[^\]]+\] /, "").split(" ");
    const answer = "Pronto, cortei o começo.\n```json\n{\"cortes\":[{\"linha\":1,\"tudo\":true},{\"linha\":3,\"trecho\":\"" + l3.slice(0, 3).join(" ") + "\"}]}\n```";
    $("#regAnswer").value = answer;
    $('.regflow [data-a="read"]').click(); await wait(300);
    ok(S.v.done.decupar && !S.v.phrases[0].keep && S.v.phrases[2].keep && S.v.phrases[2].wordCuts && S.v.phrases[2].wordCuts[0][0] === 0, "registro aplicado: L1 sai inteira, começo da L3 sai");
    ok(S.v.phrases.filter((x) => !x.keep).length === 1, "o resto fica (nada de regra automática por cima)");
    ok(JSON.parse(fs.readFileSync(path.join(S.v.dir, "estado.json"), "utf8")).regAnswer === answer, "registro salvo no estado.json");
    await shot("aplicado");
    S.v.settings.bgOn = false;
    ok(await api.runStep(2), "3. Montagem com o registro");
    const segs = api.segments ? api.segments() : null;
    if (segs) {
      const c = S.v.phrases[2].cutSpans[0];
      ok(!segs.some((s) => s.start < c[1] - 0.02 && s.end > c[0] + 0.02 && s.start > c[0] - 0.02), "trecho cortado não entra na montagem");
      ok(!segs.some((s) => s.end > S.v.phrases[0].start + 0.05 && s.start < S.v.phrases[0].end - 0.05), "linha cortada não entra na montagem");
    }
    // voltar pro automático continua funcionando
    S.step = 1; api.renderEdit(); await wait(100);
    $('.regtabs [data-m="auto"]').click(); await wait(100);
    ok(await api.runStep(1) && S.v.done.decupar && S.v.phrases.length !== lines.length, "aba Automático decupa pelas regras de novo");
    log("AUTOTESTE REGISTRO OK\n" + out.join("\n"));
  } catch (e) { log("AUTOTESTE REGISTRO FALHOU\n" + out.join("\n") + "\n" + e.stack); }
  fs.writeFileSync(path.join(process.env.HOME, "selftest_registro.txt"), document.getElementById("log").textContent);
  setTimeout(() => window.close(), 300);
};
