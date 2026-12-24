// Autoteste do "Aprender com a minha edição": monta, simula a edição à mão do João e compara.
const fs = require("fs"), path = require("path");
const { ipcRenderer } = require("electron");
module.exports = async (S, api, log) => {
  const out = [];
  const ok = (c, m) => { out.push((c ? "✔ " : "✘ ") + m); if (!c) throw new Error(m); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (n) => { if (!process.env.AUTOEDIT_SHOTS) return; await wait(300); await ipcRenderer.invoke("selftest:shot", path.join(process.env.AUTOEDIT_SHOTS, `licoes-${n}.png`)); };
  const $ = (q) => document.querySelector(q);
  try {
    for (let i = 0; i < 40 && !(S.bridge.connected && S.bridge.info && S.bridge.info.sequence); i++) await wait(250);
    await api.startFromPremiere(); api.showPage("pEdit");
    ok(await api.runStep(0), "1. Entender");
    S.v.settings.decModo = "registro"; S.step = 1; api.renderEdit(); await wait(100);
    $("#regAnswer").value = '```json\n{"cortes":[{"linha":2,"tudo":true}]}\n```';
    $('.regflow [data-a="read"]').click(); await wait(200);
    S.v.settings.bgOn = false;
    ok(await api.runStep(2), "3. Montagem");
    ok(Array.isArray(S.v.montage.keep) && S.v.montage.keep.length > 3, "montagem guarda os trechos que entregou");
    S.step = 2; api.renderEdit(); await wait(150);
    ok(/Aprender com a minha edição/.test($("#pEdit").textContent), "card Aprender aparece na Montagem");
    // edição à mão simulada: tira o 4º trecho inteiro e recoloca a linha 2 (que o registro cortou)
    const keep = S.v.montage.keep.map((x) => x.slice());
    const tirado = keep.splice(3, 1)[0];
    const l2 = S.v.phrases[1];
    keep.push([l2.start, l2.end]);
    const voz = S.v.seq.voice[0].path;
    let t = 0;
    const layers = keep.sort((a, b) => a[0] - b[0]).map(([a, b]) => { const l = { type: "audio", track: 0, path: voz, srcIn: a, seqStart: t, seqEnd: t + (b - a) }; t += b - a; return l; });
    const nome = S.v.montage.seqName;
    const orig = ipcRenderer.invoke.bind(ipcRenderer);
    ipcRenderer.invoke = async (ch, cmd, ...rest) => ch === "bridge:request" && cmd === "getActiveSequence" ? { name: nome, layers, voice: [] } : orig(ch, cmd, ...rest);
    $('.licoes [data-a="cmp"]').click(); await wait(600);
    ipcRenderer.invoke = orig;
    const lc = S.v.licao;
    ok(lc && lc.totalCortou > 0 && lc.totalRecolocou > 0, `comparou: você cortou ${lc && lc.totalCortou}, recolocou ${lc && lc.totalRecolocou}`);
    const rec = lc.spans.find((s) => s.tipo === "recolocou");
    ok(rec && l2.text.includes(rec.texto.split(" ")[0]), "o que recoloquei é a linha 2: " + (rec && rec.texto.slice(0, 50)));
    const cut = lc.spans.find((s) => s.tipo === "cortou");
    ok(cut && cut.start < tirado[1] && cut.end > tirado[0], "a linha marcada como cortada é a do trecho que tirei");
    ok(lc.spans.filter((s) => s.tipo === "cortou").length === 1, "nenhum corte falso nas outras linhas");
    const arq = path.join(S.paths.documents, "AutoEdit", "licoes.jsonl");
    ok(fs.existsSync(arq) && fs.readFileSync(arq, "utf8").includes("recolocou"), "lições salvas em licoes.jsonl");
    await shot("comparado");
    // próximo vídeo: as lições entram no prompt de decupagem
    const nm = S.v.name; S.v.name = "Outro vídeo";
    ok(/CORREÇÕES QUE EU FIZ À MÃO/.test(Registro.prompt()), "próximo prompt de decupagem leva as correções");
    S.v.name = nm;
    log("AUTOTESTE LICOES OK\n" + out.join("\n"));
  } catch (e) { log("AUTOTESTE LICOES FALHOU\n" + out.join("\n") + "\n" + e.stack); }
  fs.writeFileSync(path.join(process.env.HOME, "selftest_licoes.txt"), document.getElementById("log").textContent);
  setTimeout(() => window.close(), 300);
};
