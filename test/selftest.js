// Roda DENTRO do app (Electron) para testar a interface de verdade.
const fs = require("fs");
module.exports = async (S, api, log) => {
  const out = [];
  const ok = (cond, msg) => { out.push((cond ? "✔ " : "✘ ") + msg); if (!cond) throw new Error(msg); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const voice = () => S.project.clips.filter((c) => c.track.startsWith("voice")).sort((a, b) => a.start - b.start);
  const total = () => Math.max(...S.project.clips.map((c) => c.start + c.dur));
  try {
    ok(voice().length > 50, `timeline carregada (${voice().length} cortes de voz)`);
    ok(!!voice()[0].label, `clipes com o texto da frase ("${voice()[0].label.slice(0, 30)}...")`);
    const n0 = S.project.clips.length, T0 = total();

    // dividir no playhead
    const v3 = voice()[3];
    S.sel = new Set([v3.id]); api.seek(v3.start + v3.dur / 2); api.splitSelection();
    ok(S.project.clips.length === n0 + 1, "S divide o clipe selecionado");

    // apagar e fechar buraco
    const v6 = voice()[6];
    S.sel = new Set([v6.id]); api.deleteSelection(true);
    ok(Math.abs(total() - (T0 - v6.dur)) < 0.01, "Shift+Delete apaga e encurta o vídeo");

    // desfazer 2x, refazer 1x
    api.undo(); api.undo();
    ok(S.project.clips.length === n0 && Math.abs(total() - T0) < 0.01, "Ctrl+Z volta ao original");
    api.redo();
    ok(S.project.clips.length === n0 + 1, "Ctrl+Shift+Z refaz");
    api.undo();

    // mover clipe pela API de commit (o arrastar usa a mesma rotina)
    const ins = S.project.clips.find((c) => c.track === "inserts");
    api.commit(() => { ins.start = 30; });
    ok(S.project.clips.find((c) => c.id === ins.id).start === 30, "mover insert");

    // preview: em 0.5s a intro aparece; em 10s gameplay + overlay + intro escondida
    api.seek(0.5); await wait(400);
    const vis = () => [...document.querySelectorAll("#stage > *")].filter((e) => e.style.display !== "none").map((e) => e.src.split("/").pop());
    ok(vis().some((s) => /intro_preview/.test(s)), "preview mostra a intro no começo: " + vis().join(", "));
    api.seek(10); await wait(800);
    ok(vis().some((s) => /gameplay/.test(s)) && vis().some((s) => /overlay/.test(s)) && !vis().some((s) => /intro/.test(s)), "preview em 10s: " + vis().join(", "));
    api.seek(31); await wait(500);
    ok(vis().filter((s) => /overlay/.test(s)).length === 2, "insert aparece por cima em 31s");

    // play por 1,5 s: o playhead tem que andar
    api.seek(12); const t0 = S.playhead;
    await api.play(); await wait(1500); api.stop();
    ok(S.playhead > t0 + 1.0, `play anda o playhead (${(S.playhead - t0).toFixed(2)} s)`);
    log("AUTOTESTE OK\n" + out.join("\n"));
  } catch (e) {
    log("AUTOTESTE FALHOU\n" + out.join("\n") + "\n" + e.message);
  }
  fs.writeFileSync("/tmp/apptest/selftest.txt", document.getElementById("log").textContent);
};
