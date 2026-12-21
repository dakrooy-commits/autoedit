// Legendas: lista editável antes de importar no Premiere.
// Editar o texto, juntar com a próxima, dividir no cursor, apagar. Fica salvo no estado do vídeo.
// Carregado depois do app.js. Exporta legendasEditor, legendasDefinir, legendasImportar.
(() => {
  const SVG = {
    merge: '<path d="M7 4v6a4 4 0 0 0 4 4h6M14 10l4 4-4 4"/>',
    split: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.1 8.1 20 20M8.1 15.9 20 4"/>',
    del: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  };
  const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${SVG[k]}</svg>`;
  const tc = (t) => { t = Math.max(0, t); const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(1).padStart(4, "0")}`; };
  const maxChars = () => Number(S.v.settings.capMaxChars) || 32;
  const sig = (m) => (m ? `${m.seqName}|${Math.round(m.total * 100)}|${m.cuts}` : "");
  const bad = (c) => !c.text.trim() || c.text.length > maxChars();

  let undo = [];
  let onlyBad = false;
  let saveTimer = null;
  const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => saveVideo(), 400); };
  const snapshot = () => { undo.push(JSON.stringify(S.v.captions)); if (undo.length > 50) undo.shift(); };
  const touched = () => { const v = S.v; v.captionsEdited = true; if (v.captionsImportedAt) v.captionsDirty = true; };

  // ---- operações (também usadas pelo autoteste)
  const ops = {
    edit(i, text) { const c = S.v.captions[i]; if (!c || c.text === text) return; c.text = text; touched(); saveSoon(); },
    merge(i) {
      const L = S.v.captions;
      if (i < 0 || i >= L.length - 1) return false;
      snapshot();
      const a = L[i], b = L[i + 1];
      L.splice(i, 2, { start: a.start, end: Math.max(a.end, b.end), text: (a.text.trim() + " " + b.text.trim()).trim() });
      touched(); saveVideo(); return true;
    },
    split(i, at) {
      const L = S.v.captions, c = L[i];
      if (!c) return false;
      const left = c.text.slice(0, at).trim(), right = c.text.slice(at).trim();
      if (!left || !right) return false;
      snapshot();
      // tempo proporcional às letras de cada lado
      const t = c.start + (c.end - c.start) * (left.length / (left.length + right.length));
      L.splice(i, 1, { start: c.start, end: t, text: left }, { start: t, end: c.end, text: right });
      touched(); saveVideo(); return true;
    },
    remove(i) {
      const L = S.v.captions;
      if (!L[i]) return false;
      snapshot();
      L.splice(i, 1);
      touched(); saveVideo(); return true;
    },
    undo() {
      if (!undo.length) return false;
      S.v.captions = JSON.parse(undo.pop());
      touched(); saveVideo(); return true;
    },
  };

  // ---- gerar (chamado pelo runLegendas do app.js)
  async function legendasDefinir(lines) {
    const v = S.v;
    if (v.captions && v.captionsEdited && !S.runAll) {
      const msg = "Gerar de novo apaga as suas edições nas legendas. Continuar?";
      const ok = window.__fluxo && window.__fluxo.autoConfirm != null ? window.__fluxo.autoConfirm : await ipcRenderer.invoke("dialog:confirm", msg);
      if (!ok) { log("Legendas mantidas como estavam."); return false; }
    }
    v.captions = lines.map((c) => ({ start: c.start, end: c.end, text: c.text }));
    v.captionsFor = sig(v.montage);
    v.captionsEdited = false; v.captionsDirty = false; v.captionsImportedAt = null;
    undo = []; onlyBad = false;
    return true;
  }

  // ---- importar no Premiere
  async function legendasImportar() {
    const v = S.v;
    const lines = (v.captions || []).filter((c) => c.text.trim()).map((c) => ({ ...c, text: c.text.trim() }));
    if (!lines.length) throw new Error("Não tem nenhuma legenda pra importar. Gere as legendas primeiro.");
    const file = path.join(v.dir, `${v.name.replace(/[^\wÀ-ú\- ]+/g, "")} - legendas.srt`);
    fs.writeFileSync(file, captions.toSrt(lines), "utf8");
    v.captionsFile = file; v.captionsCount = lines.length;
    if (S.bridge.connected) {
      await bridge("importFiles", { paths: [file] }, 60000);
      v.captionsImportedAt = Date.now(); v.captionsDirty = false;
      log(`Legendas (${lines.length}) importadas no Premiere.`);
    } else {
      log("Premiere desconectado: legendas salvas em " + file);
      ipcRenderer.invoke("shell:show", file);
    }
    saveVideo();
    return file;
  }

  // ---- a lista
  function rowHtml(c, i) {
    const n = c.text.length, over = n > maxChars(), empty = !c.text.trim();
    return `<div class="cap${over || empty ? " bad" : ""}" data-i="${i}"><button class="tm" title="Ver no Premiere" tabindex="-1">${tc(c.start)}</button><input class="ctx" value="${esc(c.text)}" spellcheck="false" aria-label="Legenda ${i + 1}"><span class="cnt" title="caracteres">${n}</span><span class="acts"><button data-op="merge" title="Juntar com a próxima" aria-label="Juntar com a próxima" ${i === S.v.captions.length - 1 ? "disabled" : ""}>${svg("merge")}</button><button data-op="split" title="Dividir no cursor (Enter)" aria-label="Dividir no cursor">${svg("split")}</button><button data-op="del" title="Apagar" aria-label="Apagar">${svg("del")}</button></span></div>`;
  }

  function legendasEditor(b) {
    const v = S.v;
    if (!v.montage) {
      b.insertAdjacentHTML("beforeend", `<div class="empty cap-empty">Faça a <b>Montagem</b> primeiro: as legendas saem com os tempos do vídeo já cortado.</div>`);
      return;
    }
    if (!v.captions) {
      b.insertAdjacentHTML("beforeend", `<div class="empty cap-empty">Clique em <b>Gerar legendas</b>. A lista aparece aqui pra você revisar e corrigir antes de mandar pro Premiere.${v.captionsFile ? `<br><span class="muted">Último arquivo: ${esc(baseName(v.captionsFile))} · ${v.captionsCount} legendas</span>` : ""}</div>`);
      return;
    }
    const wrap = document.createElement("div");
    wrap.className = "capeditor";
    b.append(wrap);
    draw(wrap);
  }

  function draw(wrap, focus) {
    const v = S.v, L = v.captions, max = maxChars();
    const nBad = L.filter(bad).length;
    const stale = v.captionsFor && v.captionsFor !== sig(v.montage);
    let status;
    if (v.captionsDirty) status = `<span class="warnc">Você editou depois de importar. Importe de novo pra atualizar.</span>`;
    else if (v.captionsImportedAt) status = `<span class="okc">✔ Importado às ${new Date(v.captionsImportedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span> · <span class="muted">${esc(baseName(v.captionsFile || ""))}</span>`;
    else status = `<span class="muted">Ainda não foi pro Premiere.</span>`;
    const scroll = wrap.querySelector(".caps") ? wrap.querySelector(".caps").scrollTop : 0;
    wrap.innerHTML = `
      ${stale ? `<div class="capwarn">A montagem mudou depois que essas legendas foram geradas. Clique em <b>Gerar legendas</b> de novo pra acertar os tempos.</div>` : ""}
      <div class="captools">
        <div class="capstat"><b>${L.length}</b> legendas${nBad ? ` · <button class="linkish warnc" data-op="onlybad">${nBad} com problema</button>` : ` · <span class="okc">todas com até ${max} letras</span>`}</div>
        <span class="grow"></span>
        ${onlyBad ? `<button class="btn sm on" data-op="all">Mostrar todas</button>` : ""}
        <button class="btn sm" data-op="undo" ${undo.length ? "" : "disabled"} title="Desfazer (Ctrl+Z)">${svg("undo")} Desfazer</button>
        <button class="btn sm pink" data-op="import" ${S.busy || !L.length ? "disabled" : ""}>Importar no Premiere</button>
      </div>
      <div class="caps" role="list">${L.map((c, i) => (!onlyBad || bad(c) ? rowHtml(c, i) : "")).join("") || `<div class="empty">Nenhuma legenda com problema. 👌</div>`}</div>
      <div class="capfoot">${status}<span class="grow"></span><span class="muted keys">Enter divide · ⌫ no começo junta com a de cima · Del no fim junta com a de baixo · ↑↓ navega</span></div>`;
    const box = wrap.querySelector(".caps");
    box.scrollTop = scroll;
    bind(wrap);
    if (focus) {
      const inp = box.querySelector(`.cap[data-i="${focus.i}"] .ctx`);
      if (inp) { inp.focus(); const p = Math.min(focus.caret == null ? inp.value.length : focus.caret, inp.value.length); inp.setSelectionRange(p, p); keepVisible(box, inp.parentElement); }
    }
  }

  function keepVisible(box, row) {
    const r = row.getBoundingClientRect(), bb = box.getBoundingClientRect();
    if (r.top < bb.top) box.scrollTop -= bb.top - r.top + 8;
    else if (r.bottom > bb.bottom) box.scrollTop += r.bottom - bb.bottom + 8;
  }

  function refreshCounts(wrap, row, i) {
    const c = S.v.captions[i];
    row.querySelector(".cnt").textContent = c.text.length;
    row.classList.toggle("bad", bad(c));
    const nBad = S.v.captions.filter(bad).length;
    const st = wrap.querySelector(".capstat");
    st.innerHTML = `<b>${S.v.captions.length}</b> legendas${nBad ? ` · <button class="linkish warnc" data-op="onlybad">${nBad} com problema</button>` : ` · <span class="okc">todas com até ${maxChars()} letras</span>`}`;
    if (S.v.captionsDirty && !wrap.querySelector(".capfoot .warnc")) wrap.querySelector(".capfoot").firstElementChild.outerHTML = `<span class="warnc">Você editou depois de importar. Importe de novo pra atualizar.</span>`;
  }

  function bind(wrap) {
    const box = wrap.querySelector(".caps");
    const idx = (el) => Number(el.closest(".cap").dataset.i);
    box.addEventListener("input", (e) => {
      if (!e.target.classList.contains("ctx")) return;
      const i = idx(e.target);
      ops.edit(i, e.target.value);
      refreshCounts(wrap, e.target.closest(".cap"), i);
    });
    box.addEventListener("keydown", (e) => {
      const inp = e.target;
      if (!inp.classList.contains("ctx")) return;
      const i = idx(inp), at = inp.selectionStart, sel = inp.selectionEnd !== at;
      if (e.key === "Enter") { e.preventDefault(); if (ops.split(i, at)) draw(wrap, { i: i + 1, caret: 0 }); return; }
      if (e.key === "Backspace" && at === 0 && !sel && i > 0) {
        e.preventDefault();
        const caret = S.v.captions[i - 1].text.trim().length + 1;
        if (ops.merge(i - 1)) draw(wrap, { i: i - 1, caret });
        return;
      }
      if (e.key === "Delete" && at === inp.value.length && !sel) {
        e.preventDefault();
        if (ops.merge(i)) draw(wrap, { i, caret: at });
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const rows = [...box.querySelectorAll(".cap")];
        const k = rows.indexOf(inp.closest(".cap")) + (e.key === "ArrowDown" ? 1 : -1);
        if (rows[k]) { const n = rows[k].querySelector(".ctx"); n.focus(); n.setSelectionRange(Math.min(at, n.value.length), Math.min(at, n.value.length)); keepVisible(box, rows[k]); }
        return;
      }
      if (e.key === "Escape") inp.blur();
    });
    box.addEventListener("focusout", () => saveSoon());
    box.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      const i = idx(btn);
      if (btn.classList.contains("tm")) { seekMontada(S.v.captions[i].start); return; }
      const op = btn.dataset.op;
      if (op === "merge" && ops.merge(i)) draw(wrap, { i });
      if (op === "split") {
        const inp = btn.closest(".cap").querySelector(".ctx");
        const at = document.activeElement === inp || inp.dataset.caret ? Number(inp.dataset.caret || inp.selectionStart) : Math.round(inp.value.length / 2);
        if (ops.split(i, nearestSpace(inp.value, at))) draw(wrap, { i: i + 1, caret: 0 });
      }
      if (op === "del" && ops.remove(i)) draw(wrap, { i: Math.min(i, S.v.captions.length - 1) });
    });
    // guarda o cursor antes do clique no botão tirar o foco do campo
    box.addEventListener("mousedown", (e) => {
      const btn = e.target.closest('button[data-op="split"]');
      if (!btn) return;
      const inp = btn.closest(".cap").querySelector(".ctx");
      if (document.activeElement === inp) inp.dataset.caret = inp.selectionStart;
      else delete inp.dataset.caret;
    });
    wrap.querySelector(".captools").addEventListener("click", async (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      const op = btn.dataset.op;
      if (op === "onlybad") { onlyBad = true; draw(wrap); }
      if (op === "all") { onlyBad = false; draw(wrap); }
      if (op === "undo" && ops.undo()) draw(wrap);
      if (op === "import") importar(btn, wrap);
    });
    wrap.onkeydown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.target.classList.contains("ctx")) { e.preventDefault(); if (ops.undo()) draw(wrap); }
    };
  }

  // dividir pelo botão sem cursor: no espaço mais perto do meio
  function nearestSpace(s, at) {
    if (s[at] === " " || s[at - 1] === " ") return at;
    for (let d = 1; d < s.length; d++) {
      if (s[at - d] === " ") return at - d;
      if (s[at + d] === " ") return at + d;
    }
    return at;
  }

  async function importar(btn, wrap) {
    if (S.busy) return;
    S.busy = true;
    btn.disabled = true; btn.textContent = "Importando…";
    try { await legendasImportar(); S.lastError = null; }
    catch (e) { S.lastError = { step: "legendas", name: "Legendas (importar)", message: e.message, stack: e.stack, at: Date.now() }; log("✖ Importar legendas: " + e.message); }
    S.busy = false;
    renderEdit();
  }

  async function seekMontada(t) {
    const v = S.v;
    if (!S.bridge.connected || !v.montage) { log("Para ver no Premiere, conecte o Premiere e faça a montagem."); return; }
    try { await bridge("seek", { seconds: Math.max(0, t), sequenceName: v.montage.seqName }, 8000); }
    catch (e) { log("Não consegui mover o playhead: " + e.message); }
  }

  window.legendasEditor = legendasEditor;
  window.legendasDefinir = legendasDefinir;
  window.legendasImportar = legendasImportar;
  window.__fluxo = Object.assign(window.__fluxo || {}, { legendas: ops, legendasImportar, legendasDraw: () => { const w = document.querySelector(".capeditor"); if (w) draw(w); } });
})();
