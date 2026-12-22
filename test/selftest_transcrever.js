// Autoteste do fluxo novo: exportar voz → importar .srt dessa voz → conferência → registro → excluir projeto.
// Uso: AUTOEDIT_SHOTS=/home/claude/out sh test/run_fluxo.sh test/selftest_transcrever.js → $HOME/selftest_transcrever.txt
const fs = require("fs"), path = require("path");
const { ipcRenderer } = require("electron");
module.exports = async (S, api, log) => {
  const out = [];
  const ok = (c, m) => { out.push((c ? "✔ " : "✘ ") + m); if (!c) throw new Error(m); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (n) => { if (!process.env.AUTOEDIT_SHOTS) return; await wait(300); await ipcRenderer.invoke("selftest:shot", path.join(process.env.AUTOEDIT_SHOTS, `transcrever-${n}.png`)); };
  const $ = (q) => document.querySelector(q);
  try {
    for (let i = 0; i < 40 && !(S.bridge.connected && S.bridge.info && S.bridge.info.sequence); i++) await wait(250);
    await api.startFromPremiere();
    api.showPage("pEdit");
    S.v.settings.fonte = "turboscribe"; S.step = 0; api.renderEdit(); await wait(200);
    ok(/Exporte a voz/.test($("#pEdit").textContent) && /Importe o .srt/.test($("#pEdit").textContent), "Entender mostra o fluxo TurboScribe (exportar voz → importar .srt)");
    await shot("inicio");
    ok((await api.runStep(0)) && !S.v.done.entender, "Entender sem .srt exporta a voz e fica pendente");
    ok(S.v.vozExport && fs.existsSync(S.v.vozExport.path) && fs.statSync(S.v.vozExport.path).size > 10000, "mp3 da voz gravado: " + path.basename(S.v.vozExport.path));
    // .srt de outro áudio (muito mais comprido) é recusado
    const longo = path.join(process.env.HOME, "outro.srt");
    fs.writeFileSync(longo, "1\n00:00:00,000 --> 00:00:02,000\noi\n\n2\n01:30:00,000 --> 01:30:02,000\ntchau\n");
    let erro = ""; try { await Transcrever.importarSrt(longo); } catch (e) { erro = e.message; }
    ok(/de outro áudio/.test(erro), "srt de outro áudio é recusado: " + erro);
    // o .srt certo (da voz bruta do Premiere falso)
    await Transcrever.importarSrt("/tmp/apptest/voz_bruta.srt");
    ok(await api.runStep(0) && S.v.done.entender && S.v.words.length > 1000, `Entender com o .srt da voz: ${S.v.words.length} palavras`);
    ok(S.v.sync && S.v.sync.ok, `conferência texto × áudio ok (${S.v.sync.noSilencio}% no silêncio)`);
    await shot("importado");
    // srt deslocado 40 s = não bate → aviso
    const raw = fs.readFileSync("/tmp/apptest/voz_bruta.srt", "utf8").replace(/(\d\d):(\d\d):(\d\d),(\d\d\d)/g, (m, h, mi, s, ms) => { const t = +h * 3600 + +mi * 60 + +s + 40; return `${String(Math.floor(t / 3600)).padStart(2, "0")}:${String(Math.floor(t / 60) % 60).padStart(2, "0")}:${String(t % 60).padStart(2, "0")},${ms}`; });
    const torto = path.join(process.env.HOME, "torto.srt"); fs.writeFileSync(torto, raw);
    const shifted = require(path.join(process.cwd(), "core/transcript.js")).parseSubtitles(raw).filter((w) => w.end < S.v.voice.duration);
    const chk = Transcrever.conferir(shifted, S.env || null);
    ok(!chk || !chk.ok, "srt fora do lugar é detectado" + (chk ? ` (${chk.noSilencio}% no silêncio)` : ""));
    // timeline mudou depois de exportar: pede pra exportar de novo
    S.v.vozExport.sig = S.v.srtVoz.sig = "outra"; let e2 = ""; try { Transcrever.palavrasDoSrt(S.v); } catch (e) { e2 = e.message; }
    ok(/timeline mudou/.test(e2), "timeline mudou depois da exportação: avisa");
    S.v.vozExport.sig = S.v.srtVoz.sig = S.v.voiceSig;
    // excluir projeto vai pra lixeira e some da lista
    const dir = S.v.dir; api.saveVideo();
    api.showPage("pHome"); await wait(200);
    ok(!!$("#recent .item .del"), "lista Continuar edição tem botão Excluir");
    await shot("lista");
    window.__fluxo = Object.assign(window.__fluxo || {}, { autoConfirm: true });
    const { shell } = require("electron"); const orig = shell.trashItem; let lixo = null;
    shell.trashItem = async (p) => { lixo = p; fs.rmSync(p, { recursive: true, force: true }); };
    await api.excluirProjeto({ dir, name: "teste" });
    shell.trashItem = orig;
    ok(lixo === dir && !fs.existsSync(dir) && !$("#recent").textContent.includes(path.basename(dir)), "Excluir manda a pasta pra Lixeira e tira da lista");
    log("AUTOTESTE TRANSCREVER OK\n" + out.join("\n"));
  } catch (e) { log("AUTOTESTE TRANSCREVER FALHOU\n" + out.join("\n") + "\n" + e.stack); }
  fs.writeFileSync(path.join(process.env.HOME, "selftest_transcrever.txt"), document.getElementById("log").textContent);
  setTimeout(() => window.close(), 300);
};
