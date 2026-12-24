// Autoteste da etapa Blocos: roteiro final → resposta → revisar → desenhar inserts (.mov) → colocar na timeline.
const fs = require("fs"), path = require("path"), cp = require("child_process");
const { ipcRenderer } = require("electron");
module.exports = async (S, api, log) => {
  const out = [];
  const ok = (c, m) => { out.push((c ? "✔ " : "✘ ") + m); if (!c) throw new Error(m); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (n) => { if (!process.env.AUTOEDIT_SHOTS) return; await wait(400); await ipcRenderer.invoke("selftest:shot", path.join(process.env.AUTOEDIT_SHOTS, `blocos-${n}.png`)); };
  const $ = (q) => document.querySelector(q);
  try {
    for (let i = 0; i < 40 && !(S.bridge.connected && S.bridge.info && S.bridge.info.sequence); i++) await wait(250);
    await api.startFromPremiere(); api.showPage("pEdit");
    S.v.settings.bgOn = false;
    ok(await api.runStep(0) && await api.runStep(1) && await api.runStep(2), "Entender, Decupar e Montagem");
    ok(STEPS[3].key === "blocos" && STEPS[4].key === "legendas", "etapa Blocos entre Montagem e Legendas");
    // a "sequência montada" aberta: voz em 3 pedaços + gameplay (um vídeo de teste) embaixo
    const voz = S.v.seq.voice[0].path;
    const gp = path.join(process.env.HOME, "gp.mp4");
    cp.execFileSync(process.env.AUTOEDIT_FFMPEG || "ffmpeg", ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=40", "-pix_fmt", "yuv420p", gp]);
    const layers = [{ type: "video", track: 0, path: gp, srcIn: 0, seqStart: 0, seqEnd: 40 }];
    let t = 1.5;
    for (const [a, b] of [[5, 20], [30, 45], [60, 70]]) { layers.push({ type: "audio", track: 0, path: voz, srcIn: a, seqStart: t, seqEnd: t + (b - a) }); t += b - a; }
    const nome = S.v.montage.seqName;
    const orig = ipcRenderer.invoke.bind(ipcRenderer);
    ipcRenderer.invoke = async (ch, cmd, ...rest) => ch === "bridge:request" && cmd === "getActiveSequence" ? { name: nome, layers, voice: [], fps: 30, width: 1280, height: 720 } : orig(ch, cmd, ...rest);
    S.step = 3; api.renderEdit(); await wait(150);
    $('.blocosflow [data-a="copy"]').click(); await wait(500);
    ok(S.v.blocoLinhas && S.v.blocoLinhas.length > 5, `roteiro final com ${S.v.blocoLinhas.length} linhas`);
    log("linhas: " + JSON.stringify(S.v.blocoLinhas.map((l) => [l.n, +l.start.toFixed(1)])));
    ok(S.v.blocoLinhas[0].start >= 1.4 && S.v.blocoLinhas[0].start < 16.5 && S.v.blocoLinhas[S.v.blocoLinhas.length - 1].start < 42, "minutagem do roteiro é a da sequência montada");
    await wait(1500); api.renderEdit(); await wait(100);
    const L = S.v.blocoLinhas;
    $("#blocoAnswer").value = "```json\n" + JSON.stringify({ blocos: [{ linha: L[2].n, nome: "Bloco *1*", frase: "Texto *simples* sobre o *bloco*" }, { linha: L[L.length - 3].n, nome: "Bloco *2*", frase: "O problema nunca foi o *tutorial*" }] }) + "\n```";
    $('.blocosflow [data-a="read"]').click(); await wait(300);
    ok(S.v.blocos.length === 2 && $(".brow"), "2 blocos na lista para revisar");
    // edita a frase do 1º e a minutagem do 2º pela tela
    const f0 = document.querySelector('.brow[data-i="0"] input[data-k="frase"]'); f0.value = "Como *aprender* qualquer coisa *sozinho*"; f0.onchange();
    const t1 = document.querySelector('.brow[data-i="1"] .btime'); t1.value = "0:30.0"; t1.onchange(); await wait(200);
    ok(S.v.blocos[0].frase.includes("*aprender*") && Math.abs(S.v.blocos[1].t - 30) < 0.01, "editar frase e minutagem salva");
    await wait(600); await shot("revisar");
    // gerar e colocar
    $('.blocosflow [data-a="gen"]').click();
    for (let i = 0; i < 240 && !S.v.blocosColocados; i++) await wait(250);
    ipcRenderer.invoke = orig;
    ok(S.v.blocosColocados && S.v.blocosColocados.count === 2, "2 inserts gerados e colocados");
    const f = S.v.blocos[0].arquivo;
    const pr = JSON.parse(cp.execFileSync(process.env.AUTOEDIT_FFPROBE || "ffprobe", ["-v", "error", "-show_streams", "-of", "json", f]).toString()).streams[0];
    ok(pr.codec_name === "prores" && /yuva/.test(pr.pix_fmt) && pr.width === 1280, `insert .mov ProRes com transparência (${pr.pix_fmt}, ${pr.width}x${pr.height})`);
    // quadro do meio: texto + fundo escurecido; começo: quase transparente
    const fr = (ss) => cp.execFileSync(process.env.AUTOEDIT_FFMPEG || "ffmpeg", ["-v", "error", "-ss", String(ss), "-i", f, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer: 64 * 1024 * 1024 });
    const alphaMedio = (buf) => { let a = 0; for (let i = 3; i < buf.length; i += 4 * 97) a += buf[i]; return a / (buf.length / (4 * 97)); };
    const a0 = alphaMedio(fr(0.02)), a1 = alphaMedio(fr(1.5));
    ok(a0 < 60 && a1 > 200, `entra do transparente (alpha ${a0.toFixed(0)}) para o fundo cheio (alpha ${a1.toFixed(0)})`);
    cp.execFileSync(process.env.AUTOEDIT_FFMPEG || "ffmpeg", ["-y", "-v", "error", "-ss", "1.5", "-i", f, "-frames:v", "1", path.join(process.env.AUTOEDIT_SHOTS || process.env.HOME, "blocos-quadro.png")]);
    const st = JSON.parse(fs.readFileSync(process.env.FAKE_OUT || process.env.FAKE_PREMIERE_OUT || "/tmp/apptest/fake_imported.json", "utf8"));
    const pl = st.placed.filter((x) => x.seq === nome);
    ok(pl.length === 2 && pl.every((x) => x.track === 2) && Math.abs(pl[0].start - S.v.blocos[0].t) < 0.01 && Math.abs(pl[1].start - 30) < 0.01, "plugin pôs os 2 na trilha vazia do topo (V3), nos tempos certos");
    ok(S.v.done.blocos, "etapa Blocos concluída");
    api.renderEdit(); await shot("feito");
    log("AUTOTESTE BLOCOS OK\n" + out.join("\n"));
  } catch (e) { log("AUTOTESTE BLOCOS FALHOU\n" + out.join("\n") + "\n" + e.stack); }
  fs.writeFileSync(path.join(process.env.HOME, "selftest_blocos.txt"), document.getElementById("log").textContent);
  setTimeout(() => window.close(), 300);
};
