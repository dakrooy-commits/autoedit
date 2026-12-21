// Ajustes › Transcrição: baixar o Whisper antes (motor + modelo), com progresso de verdade,
// cancelar/continuar e remover o modelo. Carregado depois do app.js.
(() => {
  const { MODELS, ENGINES } = core("whisper.js");
  const MB = 2 ** 20;
  const human = (b) => (b >= 1024 * MB ? `${(b / 1024 / MB).toFixed(2).replace(".", ",")} GB` : `${Math.round(b / MB)} MB`);
  const ENGINE_SIZE = { cuda: 420 * MB, cpu: 15 * MB }; // aproximado, só pra mostrar antes de baixar
  const ENGINE_NAME = { cuda: "Motor da placa NVIDIA (CUDA)", cpu: "Motor de CPU" };
  const confirmar = (m) => (window.__fluxo && window.__fluxo.autoConfirm != null ? Promise.resolve(window.__fluxo.autoConfirm) : ipcRenderer.invoke("dialog:confirm", m));

  let job = null; // { ac, label, got, total, speed, error, paused }
  const W = () => new Whisper(path.join(S.paths.userData, "whisper"), log);
  const model = () => pref.get("whisperModel", "large-v3-turbo");

  function box() {
    const sel = document.getElementById("g_whisperModel");
    const c = sel.closest(".card");
    c.id = "whisperBox";
    let w = c.querySelector(".wh");
    if (!w) {
      w = document.createElement("div");
      w.className = "wh";
      c.append(w);
      sel.addEventListener("change", () => setTimeout(render, 0));
    }
    return w;
  }

  function missing(st) {
    const q = [];
    if (!st.engines.cuda.installed && !st.engines.cpu.installed) q.push({ kind: "engine", id: "cuda" });
    if (!st.models[model()].installed) q.push({ kind: "model", id: model() });
    return q;
  }

  function render() {
    const w = box();
    let st;
    try { st = W().status(); } catch (e) { w.innerHTML = `<div class="muted">Não consegui ler a pasta do Whisper: ${esc(e.message)}</div>`; return; }
    const m = model();
    const rows = [];
    const row = (ok, name, sub, btn) => `<div class="wh-row"><span class="wdot ${ok ? "ok" : ""}" aria-hidden="true"></span><div class="grow"><b>${name}</b><div class="muted small">${sub}</div></div>${btn || ""}</div>`;
    const partTxt = (p, total) => (p ? ` · ${human(p)} de ${human(total)} já baixados` : "");
    const mm = st.models[m];
    rows.push(row(mm.installed, `Modelo ${esc(m)}`, mm.installed ? `Instalado · ${human(mm.bytes)}` : `Não baixado · ${human(mm.expected)}${partTxt(mm.partial, mm.expected)}`,
      mm.installed ? `<button class="btn sm ghost" data-rm="${esc(m)}" ${job ? "disabled" : ""}>Remover modelo</button>` : ""));
    for (const k of ["cuda", "cpu"]) {
      const e = st.engines[k];
      const sub = e.installed ? `Instalado · ${human(e.bytes)}` : k === "cuda" ? `Não baixado · ~${human(ENGINE_SIZE.cuda)}${partTxt(e.partial, ENGINE_SIZE.cuda)}` : "Reserva: só baixa se a placa de vídeo falhar";
      rows.push(row(e.installed, ENGINE_NAME[k], sub, e.installed ? "" : `<button class="btn sm" data-eng="${k}" ${job ? "disabled" : ""}>Baixar</button>`));
    }
    // outros modelos que estão ocupando espaço
    for (const [k, x] of Object.entries(st.models)) if (k !== m && (x.installed || x.partial)) rows.push(row(x.installed, `Modelo ${esc(k)}`, `${x.installed ? "Instalado" : "Pela metade"} · ${human(x.bytes || x.partial)} · não está em uso`, `<button class="btn sm ghost" data-rm="${esc(k)}" ${job ? "disabled" : ""}>Remover</button>`));
    const q = missing(st);
    const need = q.reduce((a, x) => a + (x.kind === "model" ? MODELS[x.id].size - st.models[x.id].partial : ENGINE_SIZE.cuda - st.engines.cuda.partial), 0);
    const hasPart = q.some((x) => (x.kind === "model" ? st.models[x.id].partial : st.engines.cuda.partial));
    let action;
    if (job && !job.paused) action = "";
    else if (q.length) action = `<button class="btn pink" id="whDownload">${hasPart ? "Continuar download" : "Baixar agora"} (${human(need)})</button><span class="muted small">Motor + modelo escolhido. Se parar no meio, continua de onde parou.</span>`;
    else action = `<span class="okc">✔ Pronto pra transcrever sem baixar nada.</span>`;
    w.innerHTML = `<div class="wh-rows">${rows.join("")}</div>
      <div class="wh-dl ${job ? "" : "hidden"}"><div class="dlbar"><div class="fill"></div></div><div class="dlrow"><span class="dlinfo"></span><span class="grow"></span>${job && !job.paused ? `<button class="btn sm" id="whCancel">Cancelar</button>` : ""}</div></div>
      <div class="wh-actions">${action}</div>`;
    paint();
    const dl = w.querySelector("#whDownload");
    if (dl) dl.onclick = () => baixar(q);
    const cancel = w.querySelector("#whCancel");
    if (cancel) cancel.onclick = () => job && job.ac.abort();
    w.querySelectorAll("[data-eng]").forEach((b) => (b.onclick = () => baixar([{ kind: "engine", id: b.dataset.eng }])));
    w.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => remover(b.dataset.rm)));
  }

  // atualiza só a barra (chamado muitas vezes por segundo, então sem redesenhar a lista)
  let lastPaint = 0;
  function paint(force) {
    if (!job) return;
    const now = Date.now();
    if (!force && now - lastPaint < 120) return;
    lastPaint = now;
    const w = document.querySelector("#whisperBox .wh");
    if (!w) return;
    const f = job.total ? job.got / job.total : 0;
    const fill = w.querySelector(".dlbar .fill"), info = w.querySelector(".dlinfo");
    if (!fill) return;
    fill.style.width = `${(f * 100).toFixed(1)}%`;
    w.querySelector(".wh-dl").classList.toggle("paused", !!job.paused);
    const eta = job.speed > 0 && job.total ? (job.total - job.got) / job.speed : 0;
    const etaTxt = eta > 90 ? ` · falta ~${Math.round(eta / 60)} min` : eta > 0 ? ` · falta ~${Math.max(1, Math.round(eta))} s` : "";
    info.textContent = job.error ? job.error
      : job.paused ? `Pausado em ${human(job.got)} de ${human(job.total)} (${Math.floor(f * 100)}%). Clique em Continuar.`
      : `${job.label} · ${human(job.got)}${job.total ? ` de ${human(job.total)} · ${Math.floor(f * 100)}%` : ""}${job.speed ? ` · ${(job.speed / MB).toFixed(1).replace(".", ",")} MB/s` : ""}${etaTxt}`;
  }

  async function baixar(queue) {
    if (job && !job.paused) return;
    const w = W();
    job = { ac: new AbortController(), label: "Começando…", got: 0, total: 0, speed: 0 };
    render();
    const onP = (f, what, d) => { job.got = d.got; job.total = d.total; job.speed = d.speed; paint(); };
    try {
      for (const it of queue) {
        if (it.kind === "model") { job.label = `Baixando o modelo ${it.id}`; await w.ensureModel(it.id, onP, { signal: job.ac.signal }); }
        else { job.label = `Baixando o ${ENGINE_NAME[it.id].toLowerCase()}`; await w.ensureEngine(it.id, onP, { signal: job.ac.signal }); }
        job.got = job.total = 0; job.speed = 0;
        render(); // atualiza a lista (o que acabou de baixar já aparece como instalado)
      }
      job = null;
      log("Whisper baixado e pronto.");
      render();
    } catch (e) {
      if (e.code === "ABORT") { job.paused = true; log("Download do Whisper pausado. Dá pra continuar depois."); }
      else { const msg = "Download falhou: " + e.message + ". Clique em Continuar pra tentar de novo."; log(msg); job.paused = true; job.error = msg; }
      const keep = job;
      render();
      job = null; // botão "Continuar" retoma pelo .part
      if (keep.error && window.__fluxo.toast) window.__fluxo.toast(keep.error);
      return keep;
    }
    return null;
  }

  async function remover(name) {
    const st = W().status().models[name];
    if (!(await confirmar(`Remover o modelo ${name} (${human(st.bytes || st.partial)})? Ele baixa de novo quando precisar.`))) return;
    W().removeModel(name);
    log(`Modelo ${name} removido.`);
    render();
  }

  hooks.page = hooks.page || [];
  hooks.page.push((id) => { if (id === "pSettings") render(); });
  window.__fluxo = Object.assign(window.__fluxo || {}, { whisperRender: render, whisperBaixar: () => baixar(missing(W().status())), whisperJob: () => job });
})();
