// Autoteste: legendas de até 3 palavras e legenda pelo TurboScribe da montagem final.
const fs = require("fs"), path = require("path");
const { ipcRenderer } = require("electron");
module.exports = async (S, api, log) => {
  const out = [];
  const ok = (c, m) => { out.push((c ? "✔ " : "✘ ") + m); if (!c) throw new Error(m); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (n) => { if (!process.env.AUTOEDIT_SHOTS) return; await wait(300); await ipcRenderer.invoke("selftest:shot", path.join(process.env.AUTOEDIT_SHOTS, `legfinal-${n}.png`)); };
  const $ = (q) => document.querySelector(q);
  try {
    for (let i = 0; i < 40 && !(S.bridge.connected && S.bridge.info && S.bridge.info.sequence); i++) await wait(250);
    await api.startFromPremiere(); api.showPage("pEdit");
    S.v.settings.bgOn = false;
    ok(await api.runStep(0) && await api.runStep(1) && await api.runStep(2), "Entender, Decupar e Montagem");
    window.__fluxo = Object.assign(window.__fluxo || {}, { autoConfirm: true });
    ok(await api.runStep(4) && S.v.captions.length > 50, `Legendas do projeto: ${S.v.captions.length} linhas`);
    ok(S.v.captions.every((c) => c.text.split(/\s+/).length <= 3), "nenhuma legenda com mais de 3 palavras");
    S.step = 4; api.renderEdit(); await wait(150);
    $('.regtabs [data-f="turbo"]').click(); await wait(150);
    ok(/Exporte o áudio da montagem/.test($("#pEdit").textContent), "aba TurboScribe da montagem");
    await shot("aba");
    // a "sequência montada" aberta no Premiere: 3 pedaços da voz em outra ordem
    const voz = S.v.seq.voice[0].path;
    const layers = [[30, 45], [5, 20], [60, 70]].reduce((acc, [a, b]) => { const t = acc.t; acc.l.push({ type: "audio", track: 0, path: voz, srcIn: a, seqStart: t, seqEnd: t + (b - a) }); acc.t += b - a; return acc; }, { l: [], t: 1.5 }).l;
    const orig = ipcRenderer.invoke.bind(ipcRenderer);
    ipcRenderer.invoke = async (ch, cmd, ...rest) => ch === "bridge:request" && cmd === "getActiveSequence" ? { name: S.v.montage.seqName, layers, voice: [] } : orig(ch, cmd, ...rest);
    $('.pubflow [data-a="exp"]').click();
    for (let i = 0; i < 60 && !S.v.capExport; i++) await wait(250);
    ipcRenderer.invoke = orig;
    ok(S.v.capExport && fs.existsSync(S.v.capExport.path) && Math.abs(S.v.capExport.duration - 41.5) < 1, `áudio da montagem exportado (${S.v.capExport && S.v.capExport.duration.toFixed(1)} s)`);
    // .srt "do TurboScribe" desse áudio
    const srt = path.join(process.env.HOME, "final.srt");
    fs.writeFileSync(srt, "1\n00:00:01,500 --> 00:00:05,000\nEu vivi mais na internet do que na rua\n\n2\n00:00:05,200 --> 00:00:09,000\ne durante a minha infância inteira eu sempre ouvia a mesma coisa.\n");
    await LegendaFinal.importar(srt);
    ok(await api.runStep(4), "Legendas com o texto do TurboScribe");
    const L = S.v.captions;
    ok(L[0].start >= 1.4 && L.every((c) => c.text.split(/\s+/).length <= 3) && L.map((c) => c.text).join(" ").startsWith("Eu vivi mais na internet"), "texto do TurboScribe, no tempo da montagem, até 3 palavras: " + L.slice(0, 4).map((c) => c.text).join(" | "));
    let e1 = ""; const longo = path.join(process.env.HOME, "longo.srt"); fs.writeFileSync(longo, "1\n00:10:00,000 --> 00:10:02,000\noi\n");
    try { await LegendaFinal.importar(longo); } catch (e) { e1 = e.message; }
    ok(/outro áudio/.test(e1), "srt de outro áudio é recusado");
    api.renderEdit(); await shot("importado");
    log("AUTOTESTE LEGENDA FINAL OK\n" + out.join("\n"));
  } catch (e) { log("AUTOTESTE LEGENDA FINAL FALHOU\n" + out.join("\n") + "\n" + e.stack); }
  fs.writeFileSync(path.join(process.env.HOME, "selftest_legenda_final.txt"), document.getElementById("log").textContent);
  setTimeout(() => window.close(), 300);
};
