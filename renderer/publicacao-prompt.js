// Publicação sem pagar API: monta um prompt pra colar no chat do Claude e lê a resposta colada.
// O caminho pela API continua no "Avançado" (desligado por padrão).
// Carregado depois do app.js. Exporta pubUsaApi, pubPromptBody, pubPromptRun, pubModoToggle.
(() => {
  const promptCore = core("prompt.js");
  const { shell } = require("electron");

  const pubUsaApi = () => pref.get("pubApi", "0") === "1";
  const sig = (m) => (m ? `${m.seqName}|${Math.round(m.total * 100)}|${m.cuts}` : "");

  function montarPrompt() {
    const v = S.v;
    if (!v.montage) throw new Error("Faça a etapa 3 (Montagem) primeiro: os capítulos usam os tempos do vídeo final.");
    if (!v.words) throw new Error("Faça a etapa 1 (Entender o vídeo) primeiro.");
    // vídeo ligado a um post do Estúdio (se houver): título e tema vêm de lá
    let post = v.post || null;
    if (!post && v.postId) {
      const est = window.Ponte && Ponte._P && Ponte._P.st && Ponte._P.st.estudio;
      post = ((est && est.posts) || []).find((x) => x.id === v.postId) || { title: v.postTitle };
    }
    return promptCore.buildPrompt(v.words, voiceClips(), { duracao: v.montage.total, titulo: post && (post.title || post.titulo), tema: post && post.tema });
  }

  async function copiar(text, btn, ok = "Copiado!") {
    await window.__fluxo.copyText(text);
    if (btn) { const old = btn.innerHTML; btn.textContent = ok; btn.classList.add("copied"); setTimeout(() => { btn.innerHTML = old; btn.classList.remove("copied"); }, 1800); }
  }

  // botão da etapa ("Copiar prompt")
  async function pubPromptRun() {
    const p = montarPrompt();
    S.v.pubPrompt = p;
    if (!S.runAll) { await copiar(p); log(`Prompt copiado (${p.length} caracteres). Cole no chat do Claude e traga a resposta pra cá.`); }
    else log("Prompt da publicação pronto. Copie na etapa Publicação.");
    return S.v.publish && S.v.publish.source === "prompt" ? undefined : "pendente";
  }

  function lerResposta(text) {
    const v = S.v;
    const r = promptCore.parseAnswer(text, v.montage.total);
    v.pubAnswer = text;
    v.publish = { ...r, source: "prompt", at: Date.now(), for: sig(v.montage) };
    v.pubDesc = null;
    v.done.publicacao = true;
    if (window.Ponte) Ponte.etapa("publicacao", true); // manda títulos, descrição e capítulos para o Estúdio
    saveVideo();
    log(`Resposta lida: ${r.titulos.length} títulos, ${r.capitulos.length} capítulos${r.avisos.length ? " · " + r.avisos.join(" ") : ""}.`);
    return r;
  }

  function pubModoToggle(b) {
    const d = document.createElement("details");
    d.className = "adv";
    d.open = pubUsaApi();
    d.innerHTML = `<summary>Avançado</summary><div class="opt"><div class="txt">Gerar direto pela API do Claude<div class="sub">Pago por uso (centavos por vídeo) e precisa da chave em Ajustes. Desligado, você usa o prompt no chat, sem custo extra.</div></div><input type="checkbox" class="toggle" ${pubUsaApi() ? "checked" : ""} aria-label="Gerar pela API"></div>`;
    d.querySelector("input").onchange = (e) => { pref.set("pubApi", e.target.checked ? "1" : "0"); renderPanel(); };
    b.append(d);
  }

  function pubPromptBody(b) {
    const v = S.v;
    if (!v.montage) {
      b.insertAdjacentHTML("beforeend", `<div class="empty">Faça a <b>Montagem</b> primeiro: os capítulos usam os tempos do vídeo final.</div>`);
      pubModoToggle(b);
      return;
    }
    let prompt = "";
    try { prompt = montarPrompt(); } catch (e) { b.insertAdjacentHTML("beforeend", `<div class="empty">${esc(e.message)}</div>`); return; }
    const w = document.createElement("div");
    w.className = "pubflow";
    w.innerHTML = `
      <div class="pstep">
        <div class="pnum">1</div>
        <div class="grow">
          <h3>Copie o prompt</h3>
          <p class="muted">Já vai com o roteiro final, os tempos certinhos e as regras dos capítulos. Cole numa conversa nova com o Claude.</p>
          <div class="prow"><button class="btn pink" data-a="copy">Copiar prompt</button><button class="btn" data-a="open">Abrir o Claude</button><span class="muted small">${Math.round(prompt.length / 1000)} mil caracteres</span></div>
          <details class="adv"><summary>Ver o prompt</summary><textarea class="mono" rows="10" readonly>${esc(prompt)}</textarea></details>
        </div>
      </div>
      <div class="pstep">
        <div class="pnum">2</div>
        <div class="grow">
          <h3>Cole a resposta</h3>
          <p class="muted">Pode colar a resposta inteira, o app acha o JSON sozinho.</p>
          <textarea id="pubAnswer" rows="5" placeholder="Cole aqui a resposta do Claude…">${esc(v.pubAnswer || "")}</textarea>
          <div class="prow"><button class="btn pink" data-a="read">Ler resposta</button><span class="muted small">Ctrl+Enter</span><span class="grow"></span><span class="perr" role="alert"></span></div>
        </div>
      </div>
      <div class="pubres"></div>`;
    b.append(w);
    pubModoToggle(b);
    const err = w.querySelector(".perr");
    const ta = w.querySelector("#pubAnswer");
    w.querySelector('[data-a="copy"]').onclick = (e) => { v.pubPrompt = prompt; copiar(prompt, e.currentTarget, "Copiado! Cole no Claude"); };
    w.querySelector('[data-a="open"]').onclick = () => shell.openExternal("https://claude.ai/new");
    const read = () => {
      err.textContent = "";
      if (!ta.value.trim()) { err.textContent = "Cole a resposta do Claude primeiro."; ta.focus(); return; }
      try { lerResposta(ta.value); renderEdit(); }
      catch (e) { err.textContent = e.message; }
    };
    w.querySelector('[data-a="read"]').onclick = read;
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); read(); } });
    // colou? lê na hora
    ta.addEventListener("paste", () => setTimeout(() => { if (ta.value.includes("{")) read(); }, 0));
    if (v.publish && v.publish.source === "prompt") resultado(w.querySelector(".pubres"));
  }

  function resultado(box) {
    const v = S.v, r = v.publish;
    const desc = v.pubDesc != null ? v.pubDesc : publish.descriptionText(r);
    const stale = r.for && r.for !== sig(v.montage);
    box.innerHTML = `
      ${stale ? `<div class="capwarn">A montagem mudou depois dessa resposta: os tempos dos capítulos podem estar errados. Copie o prompt de novo.</div>` : ""}
      ${r.avisos && r.avisos.length ? `<div class="pavisos">${r.avisos.map((a) => `<div>⚠ ${esc(a)}</div>`).join("")}</div>` : ""}
      <h3>Títulos</h3>
      ${r.titulos.length ? r.titulos.map((x, i) => `<div class="pubtitle"><span>${esc(x)}</span><span class="muted small">${x.length}</span><button class="btn sm" data-t="${i}">Copiar</button></div>`).join("") : `<div class="empty">Sem títulos na resposta.</div>`}
      <h3 class="hrow">Descrição + capítulos <button class="btn sm" data-a="desc">Copiar</button></h3>
      <textarea id="pubDescP" rows="10">${esc(desc)}</textarea>
      <h3 class="hrow">Capítulos <span class="muted small">${r.capitulos.length ? `${r.capitulos.length} · conferidos com as regras do YouTube` : "nenhum válido"}</span></h3>
      <div class="chaps">${r.capitulos.map((c) => `<div class="chap"><span class="tm">${esc(c.tempo)}</span><span>${esc(c.titulo)}</span></div>`).join("") || `<div class="empty">Sem capítulos válidos. Peça pro Claude refazer (mínimo 3, começando em 0:00, com 10 s de distância).</div>`}</div>
      <h3 class="hrow">Tags <button class="btn sm" data-a="tags">Copiar</button></h3>
      <textarea id="pubTagsP" rows="2">${esc(r.tags.join(", "))}</textarea>`;
    box.querySelectorAll("[data-t]").forEach((x) => (x.onclick = () => copiar(r.titulos[x.dataset.t], x)));
    const dta = box.querySelector("#pubDescP");
    dta.addEventListener("input", () => { v.pubDesc = dta.value; clearTimeout(dta._t); dta._t = setTimeout(saveVideo, 400); });
    box.querySelector('[data-a="desc"]').onclick = (e) => copiar(dta.value, e.currentTarget);
    box.querySelector('[data-a="tags"]').onclick = (e) => copiar(box.querySelector("#pubTagsP").value, e.currentTarget);
  }

  window.pubUsaApi = pubUsaApi;
  window.pubPromptBody = pubPromptBody;
  window.pubPromptRun = pubPromptRun;
  window.pubModoToggle = pubModoToggle;
  window.__fluxo = Object.assign(window.__fluxo || {}, { montarPrompt, lerResposta });
})();
