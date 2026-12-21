// AutoEdit (agente premiere): botão "Atualizar" (GitHub Releases) e atualização do plugin ponte.
// Carregado depois do app.js (mesmo escopo global: S, $, pref, log, esc, bridge...).
(function () {
  const { ipcRenderer, shell } = require("electron");
  const { pluginStatus } = core("pluginsync.js");
  const U = { info: null, installing: null };
  window.__atualizar = U;

  // ---------------------------------------------------------------- avisos (toast)
  function toast(html, { sticky = false, id } = {}) {
    let box = document.getElementById("pvToasts");
    if (!box) { box = document.createElement("div"); box.id = "pvToasts"; document.body.append(box); }
    if (id) { const old = document.getElementById(id); if (old) old.remove(); }
    const t = document.createElement("div");
    t.className = "pv-toast"; if (id) t.id = id;
    t.innerHTML = `<div class="grow">${html}</div><button class="btn sm ghost" aria-label="Fechar">✕</button>`;
    t.querySelector("button").onclick = () => t.remove();
    box.append(t);
    if (!sticky) setTimeout(() => t.remove(), 9000);
    return t;
  }
  U.toast = toast;

  // ---------------------------------------------------------------- botão na lateral
  const btn = document.createElement("button");
  btn.id = "btnUpdate";
  btn.className = "btn wide pv-update hidden";
  const conn = document.getElementById("conn");
  conn.parentNode.insertBefore(btn, conn);
  btn.onclick = () => openModal();

  function setInfo(info) {
    U.info = info;
    const on = !!(info && info.available);
    btn.classList.toggle("hidden", !on);
    if (on) btn.innerHTML = `⬆ Atualizar <span class="pv-badge">${esc(info.latest)}</span>`;
    renderSettingsCard();
  }
  ipcRenderer.on("update:info", (e, info) => {
    const was = U.info && U.info.available;
    setInfo(info);
    if (info.available && !was) log(`Versão ${info.latest} disponível. Clique em "Atualizar" na lateral.`);
  });
  ipcRenderer.on("update:progress", (e, p) => {
    U.installing = p;
    const bar = document.querySelector("#pvModal .bar");
    const lab = document.querySelector("#pvModal .label");
    if (bar) bar.style.width = Math.round(p.f * 100) + "%";
    if (lab) lab.textContent = p.what === "extraindo" ? "Preparando a versão nova…" : p.what === "pronto" ? "Reiniciando…" : `Baixando · ${Math.round(p.f / 0.85 * 100)}%`;
  });

  // notas da release: texto simples, linhas com "-" viram lista
  function notesHtml(md) {
    const lines = String(md || "").split(/\r?\n/).filter((l) => !/^\s*sha-?256/i.test(l));
    let html = "", inList = false;
    for (const l of lines) {
      const li = /^\s*[-*]\s+(.*)/.exec(l);
      if (li && !inList) { html += "<ul>"; inList = true; }
      if (!li && inList) { html += "</ul>"; inList = false; }
      if (li) html += `<li>${esc(li[1])}</li>`;
      else if (/^#+\s/.test(l)) html += `<h4>${esc(l.replace(/^#+\s/, ""))}</h4>`;
      else if (l.trim()) html += `<p>${esc(l)}</p>`;
    }
    return (html + (inList ? "</ul>" : "")) || `<p class="muted">Sem notas.</p>`;
  }

  function openModal() {
    const info = U.info;
    if (!info) return;
    closeModal();
    const m = document.createElement("div");
    m.id = "pvModal";
    m.className = "pv-modal";
    m.innerHTML = `<div class="pv-dialog" role="dialog" aria-modal="true" aria-labelledby="pvModalTitle">
      <h2 id="pvModalTitle">AutoEdit ${esc(info.latest)} chegou</h2>
      <div class="muted">Você está na ${esc(info.current)}${info.date ? " · publicada em " + new Date(info.date).toLocaleDateString("pt-BR") : ""}</div>
      <div class="pv-notes">${notesHtml(info.notes)}</div>
      <div class="progress hidden"><div class="bar"></div><span class="label"></span></div>
      <div class="pv-err hidden"></div>
      <div class="pv-actions">
        ${info.page ? `<button class="btn ghost" id="pvPage">Ver no GitHub</button>` : ""}<span class="grow"></span>
        <button class="btn" id="pvLater">Depois</button>
        ${info.canInstall ? `<button class="btn pink" id="pvInstall">Atualizar agora</button>` : info.download ? `<button class="btn pink" id="pvDownload">Baixar</button>` : ""}
      </div></div>`;
    document.body.append(m);
    m.onclick = (e) => { if (e.target === m && U.installing == null) closeModal(); };
    m.querySelector("#pvLater").onclick = closeModal;
    const pg = m.querySelector("#pvPage"); if (pg) pg.onclick = () => shell.openExternal(info.page);
    const dl = m.querySelector("#pvDownload"); if (dl) dl.onclick = () => shell.openExternal(info.download);
    const ins = m.querySelector("#pvInstall"); if (ins) ins.onclick = () => install();
    (ins || m.querySelector("#pvLater")).focus();
  }
  function closeModal() { const m = document.getElementById("pvModal"); if (m) m.remove(); }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && U.installing == null) closeModal(); });
  U.openModal = openModal;

  async function install() {
    const m = document.getElementById("pvModal");
    const err = m.querySelector(".pv-err");
    if (S.busy) { err.textContent = "Espere a etapa atual terminar."; err.classList.remove("hidden"); return; }
    m.querySelectorAll(".pv-actions button").forEach((b) => (b.disabled = true));
    m.querySelector(".progress").classList.remove("hidden");
    err.classList.add("hidden");
    U.installing = { f: 0 };
    try { saveVideo(); } catch (_) {}
    const r = await ipcRenderer.invoke("update:install");
    if (!r.ok) {
      U.installing = null;
      err.textContent = r.error; err.classList.remove("hidden");
      m.querySelector(".progress").classList.add("hidden");
      m.querySelectorAll(".pv-actions button").forEach((b) => (b.disabled = false));
    }
    U.result = r;
  }
  U.install = install;

  // ---------------------------------------------------------------- Ajustes: versão
  function renderSettingsCard() {
    let card = document.getElementById("pvVersionCard");
    const page = document.getElementById("pSettings");
    if (!card) {
      card = document.createElement("div");
      card.id = "pvVersionCard"; card.className = "card form";
      page.append(card);
    }
    const i = U.info;
    const status = !i ? "" : i.error ? esc(i.error) : i.available ? `Versão <b>${esc(i.latest)}</b> disponível.` : i.latest ? "Você está na versão mais nova." : "Nenhuma versão publicada ainda.";
    card.innerHTML = `<h3>Versão</h3><div class="opt"><div class="txt">AutoEdit ${esc((S.paths && S.paths.version) || "")}${plugin.bundled ? ` · plugin ${esc(plugin.bundled)}` : ""}<div class="sub" id="pvUpdStatus">${status}</div></div>
      ${i && i.available ? `<button class="btn sm pink" id="pvOpenUpd">Ver novidades</button>` : ""}<button class="btn sm" id="pvCheckUpd">Procurar atualização</button></div>`;
    card.querySelector("#pvCheckUpd").onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = "Procurando…";
      setInfo(await ipcRenderer.invoke("update:check"));
    };
    const o = card.querySelector("#pvOpenUpd"); if (o) o.onclick = openModal;
  }

  // ---------------------------------------------------------------- plugin ponte
  // O programa já copiou o plugin novo para Documentos\AutoEdit\plugin-ponte ao abrir.
  // Se o painel carregado no Premiere é mais velho, pede para ele se recarregar; senão, explica o Reload.
  const plugin = { bundled: null, tried: {}, warned: {} };
  U.plugin = plugin;
  const RELOAD_HINT = "Plugin atualizado: no UXP Developer Tool clique em <b>••• › Reload</b> na linha do AutoEdit Ponte.";
  async function checkPlugin() {
    const info = S.bridge && S.bridge.connected && S.bridge.info;
    if (!info || !plugin.bundled) return;
    const st = pluginStatus(info.plugin, plugin.bundled);
    if (st !== "velho") {
      if (plugin.waiting && info.plugin === plugin.bundled) {
        plugin.waiting = false;
        const old = document.getElementById("pvPluginToast"); if (old) old.remove();
        toast(`Plugin do Premiere atualizado para ${esc(plugin.bundled)}.`);
        log(`Plugin ponte recarregado sozinho (${plugin.bundled}).`);
      }
      return;
    }
    const key = info.plugin + ">" + plugin.bundled;
    if (info.caps && info.caps.reload && !plugin.tried[key]) {
      plugin.tried[key] = Date.now(); plugin.waiting = true;
      log(`Plugin ponte ${info.plugin} → ${plugin.bundled}: recarregando…`);
      try { await bridge("reload", {}, 5000); } catch (e) { log("O plugin não recarregou sozinho: " + e.message); }
      return;
    }
    const tried = plugin.tried[key];
    if (tried && Date.now() - tried < 12000) return; // dá tempo de reconectar
    if (!plugin.warned[key]) {
      plugin.warned[key] = true; plugin.waiting = true;
      toast(RELOAD_HINT, { sticky: true, id: "pvPluginToast" });
      log(`Plugin ponte ${info.plugin} carregado, ${plugin.bundled} disponível: clique em Reload no UXP Developer Tool.`);
    }
  }
  U.checkPlugin = checkPlugin;

  (async function init() {
    while (!S.paths) await new Promise((r) => setTimeout(r, 50));
    try { plugin.bundled = (await ipcRenderer.invoke("plugin:prepare")).version; } catch (_) {}
    const last = await ipcRenderer.invoke("update:last");
    if (last.info) setInfo(last.info); else renderSettingsCard();
    if (last.done) {
      if (last.done.ok) toast(`Atualizado para a versão ${esc(last.done.to)} ✨`);
      else toast(`A atualização para ${esc(last.done.to || "")} não terminou. Feche o AutoEdit e tente de novo pelo botão Atualizar.`, { sticky: true });
    }
    setInterval(checkPlugin, 1500);
  })();
})();
