// AutoEdit (agente premiere): versões da montagem e pasta vigiada.
// Carregado depois do app.js (mesmo escopo global: S, $, pref, log, esc, ic, core, media, newVideo, saveVideo, showPage...).
(function () {
  const watch = core("watch.js");
  const versoes = core("versoes.js");
  const P = {};
  window.__premiere = P;

  // ---------------------------------------------------------------- versões da montagem
  const STATUS = { ativa: "no projeto", arquivada: "em versões antigas", apagada: "apagada", sumiu: "não está mais no projeto" };
  P.versionsCard = (b, v) => {
    const list = (v.versions || []).slice().sort((a, b2) => b2.n - a.n);
    if (list.length < 2) {
      const d = document.createElement("div");
      d.className = "muted pv-hint";
      d.textContent = "Montou de novo? Vira uma versão nova (v2, v3…) e a antiga vai para o bin AutoEdit › versões antigas. A sua sequência original nunca é mexida.";
      b.append(d);
      return;
    }
    const box = document.createElement("div");
    box.className = "result pv-versions";
    box.innerHTML = `<b>Versões no Premiere</b>` + list.map((x) => `<div class="pv-row${x === list[0] ? " cur" : ""}"><span class="pv-n">v${x.n}</span><span class="grow">${esc(x.seqName)}</span><span class="muted">${x === list[0] ? "atual" : STATUS[x.status] || x.status}</span></div>`).join("");
    b.append(box);
  };

  // ---------------------------------------------------------------- pasta vigiada
  let watcher = null, wstatus = null;
  const cache = () => new watch.TranscriptCache(watch.cacheDirFor(S.paths.documents));
  // mesma dica do vocabulário pessoal que o Entender manda para o Whisper (decupagem)
  const dica = () => { try { const voc = vocab.load(autoDir()); return voc.dicaWhisper ? vocab.promptText(voc) : ""; } catch (_) { return ""; } };
  const transcriber = () => watch.makeTranscriber({ userData: S.paths.userData, log, model: pref.get("whisperModel", "large-v3-turbo"), prompt: dica(), modo: pref.get("whisperModo", "normal") });

  function startWatch() {
    stopWatch();
    const dir = pref.get("watchDir", "");
    if (pref.get("watchOn", "0") !== "1" || !dir) { renderWatch(); return; }
    try {
      watcher = new watch.FolderWatcher({ dir, cache: cache(), transcribe: transcriber(), log,
        stableMs: Number(process.env.AUTOEDIT_WATCH_STABLE_MS || 5000), pollMs: Number(process.env.AUTOEDIT_WATCH_POLL_MS || 5000) });
      watcher.on("change", (st) => { wstatus = st; renderWatch(); });
      watcher.on("progress", () => renderWatch());
      watcher.start();
      wstatus = watcher.status();
    } catch (e) { wstatus = { error: e.message }; log("Pasta vigiada: " + e.message); }
    renderWatch();
  }
  function stopWatch() { if (watcher) watcher.stop(); watcher = null; wstatus = null; }
  P.watchStatus = () => wstatus;
  P.restartWatch = startWatch;

  // Entender: usa as transcrições por arquivo quando der.
  P.cachedVoice = async (v, onProgress) => {
    if (!v.seq || !v.seq.voice || !v.seq.voice.length) return null;
    const files = [...new Set(v.seq.voice.map((i) => i.path))];
    const perFile = pref.get("watchOn", "0") === "1" && watch.insideDir(files, pref.get("watchDir", ""));
    const r = await watch.transcribeVoice(v.seq.voice, { cache: cache(), transcribe: transcriber(), perFile, onProgress, log });
    if (!r) return null;
    log(`Transcrição: ${r.cached} de ${r.total} arquivo(s) já estavam prontos${r.transcribed ? `, ${r.transcribed} transcrito(s) agora` : ""}.`);
    return { words: r.words, source: r.cached ? `Whisper (pasta vigiada: ${r.cached} de ${r.total} prontos)` : "Whisper (por arquivo)" };
  };

  // Card no Início
  function homeCard() {
    let el = document.getElementById("pvWatchCard");
    if (!el) {
      el = document.createElement("div");
      el.id = "pvWatchCard";
      el.className = "item pv-watch";
      const anchor = document.querySelector("#pHome h2.sec");
      if (anchor) anchor.before(el); else document.getElementById("pHome").append(el);
    }
    return el;
  }
  function renderWatch() {
    const on = pref.get("watchOn", "0") === "1" && pref.get("watchDir", "");
    const el = homeCard();
    el.classList.toggle("hidden", !on);
    if (on) {
      const st = wstatus || {};
      const name = String(pref.get("watchDir", "")).split(/[\\/]/).filter(Boolean).pop();
      let sub;
      if (st.error) sub = "⚠️ " + esc(st.error);
      else {
        const bits = [];
        if (st.working) { const w = (st.files || []).find((f) => f.state === "transcrevendo"); bits.push(`transcrevendo ${esc(w ? w.name : "")}${w && w.progress ? " · " + Math.round(w.progress * 100) + "%" : ""}`); }
        if (st.waiting) bits.push(`${st.waiting} na espera`);
        if (st.errors) bits.push(`${st.errors} com erro`);
        sub = `${esc(name || "")}${bits.length ? " · " + bits.join(" · ") : " · tudo em dia"}`;
      }
      const ready = st.ready || 0;
      el.innerHTML = `<div class="thumb">${ic("doc")}</div><div class="grow"><div class="t">Pasta vigiada: ${ready} áudio${ready === 1 ? "" : "s"} pronto${ready === 1 ? "" : "s"}</div><div class="s">${sub}</div></div>` +
        (ready ? `<button class="btn sm" id="pvUseWatched">Editar estes áudios</button>` : "");
      el.onclick = (e) => { if (e.target.id !== "pvUseWatched") showPage("pSettings"); };
      const b = document.getElementById("pvUseWatched");
      if (b) b.onclick = () => startFromWatched();
    }
    renderWatchSettings();
  }

  async function startFromWatched() {
    const files = ((wstatus && wstatus.files) || []).filter((f) => f.state === "pronto").map((f) => f.file);
    if (!files.length) return;
    let t = 0;
    const voice = [], layers = [];
    for (const f of files) {
      const d = (await media.probe(f)).duration;
      voice.push({ path: f, start: t, end: t + d, in: 0 });
      layers.push({ type: "audio", track: 0, path: f, duration: d, seqStart: t, seqEnd: t + d, srcIn: 0, sourceTrack: 1 });
      t += d;
    }
    const name = String(pref.get("watchDir", "")).split(/[\\/]/).filter(Boolean).pop() || "Gravação";
    S.v = newVideo({ name, fps: 30, width: 1920, height: 1080, voiceTrack: 1, voice, layers, duration: t }, "arquivos");
    S.env = null; S.step = 0; saveVideo(); showPage("pEdit");
  }

  // ---------------------------------------------------------------- Ajustes
  function settingsCards() {
    if (document.getElementById("pvSettings")) return;
    const page = document.getElementById("pSettings");
    const card = document.createElement("div");
    card.className = "card form";
    card.id = "pvSettings";
    card.innerHTML = `<h3>Pasta vigiada</h3>
      <p class="muted">Solte os áudios da gravação numa pasta e o AutoEdit já vai transcrevendo em segundo plano. No "Entender", o que já estiver pronto não é transcrito de novo.</p>
      <div class="opt"><div class="txt">Vigiar uma pasta<div class="sub" id="pvDirLabel"></div></div><button class="btn sm" id="pvPickDir">Escolher pasta</button><input type="checkbox" class="toggle" id="pvWatchOn"></div>
      <div id="pvWatchList" class="pv-list"></div>`;
    const card2 = document.createElement("div");
    card2.className = "card form";
    card2.innerHTML = `<h3>Versões no Premiere</h3>
      <div class="opt"><div class="txt">Apagar versões antigas<div class="sub">Desligado: a versão antiga vai para o bin AutoEdit › versões antigas. Ligado: é apagada do projeto (só se não estiver aberta) — ajustes feitos à mão nela se perdem.</div></div><input type="checkbox" class="toggle" id="pvDeleteOld"></div>`;
    const first = page.querySelectorAll(".card.form")[1];
    if (first) { first.after(card); card.after(card2); } else page.append(card, card2);
    const on = card.querySelector("#pvWatchOn");
    on.onchange = async () => {
      if (on.checked && !pref.get("watchDir", "")) { if (!(await pickDir())) { on.checked = false; return; } }
      pref.set("watchOn", on.checked ? "1" : "0"); startWatch();
    };
    card.querySelector("#pvPickDir").onclick = async () => { if (await pickDir()) { pref.set("watchOn", "1"); startWatch(); } };
    const del = card2.querySelector("#pvDeleteOld");
    del.onchange = () => pref.set("deleteOldVersions", del.checked ? "1" : "0");
  }
  async function pickDir() {
    const r = await require("electron").ipcRenderer.invoke("dialog:open", { properties: ["openDirectory"], title: "Pasta onde você solta as gravações" });
    if (r.canceled || !r.filePaths[0]) return false;
    pref.set("watchDir", r.filePaths[0]);
    return true;
  }
  const STATE_TXT = { esperando: "esperando terminar de gravar", "na fila": "na fila", transcrevendo: "transcrevendo", pronto: "pronto", erro: "erro" };
  function renderWatchSettings() {
    const card = document.getElementById("pvSettings");
    if (!card) return;
    const dir = pref.get("watchDir", "");
    card.querySelector("#pvDirLabel").textContent = dir || "Nenhuma pasta escolhida";
    card.querySelector("#pvWatchOn").checked = pref.get("watchOn", "0") === "1" && !!dir;
    document.getElementById("pvDeleteOld").checked = pref.get("deleteOldVersions", "0") === "1";
    const list = card.querySelector("#pvWatchList");
    const files = (wstatus && wstatus.files) || [];
    list.innerHTML = files.slice(0, 30).map((f) => `<div class="pv-file ${f.state === "pronto" ? "ok" : f.state === "erro" ? "err" : ""}"><span class="grow">${esc(f.name)}</span><span class="muted" title="${esc(f.error || "")}">${STATE_TXT[f.state] || f.state}${f.state === "transcrevendo" && f.progress ? " · " + Math.round(f.progress * 100) + "%" : ""}</span></div>`).join("") +
      (files.length > 30 ? `<div class="muted">+ ${files.length - 30} arquivos</div>` : "");
  }

  // ---------------------------------------------------------------- começo
  const link = document.createElement("link");
  link.rel = "stylesheet"; link.href = "premiere.css";
  document.head.append(link);
  settingsCards();
  const wait = setInterval(() => { if (S.paths) { clearInterval(wait); startWatch(); } }, 50);
})();
