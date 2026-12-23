// Legendas com o texto do TurboScribe feito do áudio da MONTAGEM FINAL (já decupada, e com as
// correções feitas à mão). O TurboScribe escreve melhor que o Whisper, e como o áudio já não tem
// retake, ele pular repetição deixa de ser problema. O .srt já vem no tempo da sequência montada.
(() => {
  const { shell } = require("electron");
  const { parseSubtitles } = core("transcript.js");
  const fonte = () => (S.v.settings.capFonte === "turbo" ? "turbo" : "projeto");

  async function exportar() {
    const v = S.v;
    if (!S.bridge.connected) throw new Error("Abra o Premiere com o AutoEdit Ponte carregado.");
    const seq = await bridge("getActiveSequence", {}, 30000);
    const paths = new Set(v.seq.voice.map((i) => i.path));
    const items = (seq.layers || []).filter((l) => l.type === "audio" && paths.has(l.path)).map((l) => ({ path: l.path, start: l.seqStart, end: l.seqEnd, in: l.srcIn }));
    if (!items.length) throw new Error(`Não achei a sua voz na sequência aberta ("${seq.name}"). Abra a sequência montada (a que vai pro YouTube) e tente de novo.`);
    progress(0.05, "Juntando o áudio da sequência montada");
    const r = await media.renderVoiceTrack(items, path.join(v.dir, "cache", "final"), (f) => progress(0.05 + f * 0.8, "Juntando o áudio da sequência montada"));
    const out = path.join(v.dir, `${v.name} - audio final para legendas.mp3`.replace(/[\\/:*?"<>|]/g, "-"));
    progress(0.9, "Gravando o mp3");
    await media.runFfmpeg(["-i", r.voice, "-ac", "1", "-b:a", "128k", out]);
    v.capExport = { path: out, seqName: seq.name, duration: r.duration, at: Date.now() };
    v.capWords = null;
    saveVideo(); progress(null);
    log(`Áudio da montagem exportado (${fmt(r.duration)}): ${path.basename(out)}. Passe no TurboScribe e importe o .srt.`);
    shell.showItemInFolder(out);
  }

  async function importar(file) {
    const v = S.v;
    if (!v.capExport) throw new Error("Exporte o áudio da sequência montada primeiro (passo 1).");
    const words = parseSubtitles(fs.readFileSync(file, "utf8"));
    if (!words.length) throw new Error("Esse .srt está vazio ou não é uma legenda.");
    const fim = words[words.length - 1].end;
    if (fim > v.capExport.duration + 10) throw new Error(`Esse .srt tem ${fmt(fim)}, mas o áudio da montagem tem ${fmt(v.capExport.duration)}. Ele é de outro áudio.`);
    v.capWords = words; v.capSrt = file;
    saveVideo();
  }

  function body(b) {
    const v = S.v;
    const t = document.createElement("div");
    t.className = "regtabs";
    t.innerHTML = `<button data-f="projeto" class="${fonte() === "projeto" ? "on" : ""}">Texto do projeto</button><button data-f="turbo" class="${fonte() === "turbo" ? "on" : ""}">TurboScribe da montagem</button>`;
    t.querySelectorAll("button").forEach((x) => (x.onclick = () => { if (S.busy) return; v.settings.capFonte = x.dataset.f; saveVideo(); renderEdit(); }));
    b.append(t);
    if (fonte() !== "turbo") return;
    const ex = v.capExport;
    const w = document.createElement("div");
    w.className = "pubflow";
    w.innerHTML = `
      <div class="pstep"><div class="pnum">1</div><div class="grow">
        <h3>Exporte o áudio da montagem</h3>
        <p class="muted">Deixe aberta no Premiere a sequência montada, já com as suas correções. O app junta a sua voz do jeito que ela está ali num mp3.</p>
        <div class="prow"><button class="btn pink" data-a="exp">${ex ? "Exportar de novo" : "Exportar áudio"}</button>${ex ? `<button class="btn" data-a="show">Mostrar o arquivo</button>` : ""}<button class="btn" data-a="ts">Abrir o TurboScribe</button></div>
        ${ex ? `<div class="muted small">✔ ${esc(path.basename(ex.path))} · ${esc(ex.seqName)} · ${fmt(ex.duration)}</div>` : ""}
      </div></div>
      <div class="pstep"><div class="pnum">2</div><div class="grow">
        <h3>Importe o .srt desse áudio</h3>
        <p class="muted">O app quebra em até ${v.settings.capMaxWords ?? 3} palavras por legenda e mostra a lista pra você revisar.</p>
        <div class="prow"><button class="btn pink" data-a="imp" ${ex ? "" : "disabled"}>Escolher .srt</button>${v.capSrt && v.capWords ? `<span class="muted small">✔ ${esc(path.basename(v.capSrt))} · ${v.capWords.length} palavras</span>` : ""}<span class="grow"></span><span class="perr" role="alert"></span></div>
      </div></div>`;
    b.append(w);
    const err = w.querySelector(".perr");
    w.querySelector('[data-a="exp"]').onclick = async () => {
      if (S.busy) return; S.busy = true; err.textContent = "";
      try { await exportar(); } catch (e) { err.textContent = e.message; log("✖ " + e.message); }
      S.busy = false; progress(null); renderEdit();
    };
    if (ex) w.querySelector('[data-a="show"]').onclick = () => shell.showItemInFolder(ex.path);
    w.querySelector('[data-a="ts"]').onclick = () => shell.openExternal("https://turboscribe.ai/");
    w.querySelector('[data-a="imp"]').onclick = async () => {
      const [f] = await openFiles([{ name: "Legenda", extensions: ["srt", "vtt"] }]);
      if (!f) return;
      try { await importar(f); await runStep(3); } catch (e) { err.textContent = e.message; }
    };
  }

  window.LegendaFinal = { body, exportar, importar };
})();
