// Ponte com o Estúdio do canal (PONTE-DAKROOY.md): posts do Estúdio no Início, vínculo vídeo ↔ post
// no Editar, progresso e Publicação de volta para o Estúdio.
// Carregado antes do app.js. Tudo fica dentro de window.Ponte; S, $, esc, ic, showPage, loadVideo,
// saveVideo, startFromPremiere e startFromFiles são do app.js e só são usados depois que ele carregou.
window.Ponte = (() => {
  const { ipcRenderer } = require("electron");
  const est = require(require("path").join(__dirname, "..", "core", "estudio.js"));
  const P = { st: null, foco: null, hashHome: "", hashLink: "", timer: null, saveTimer: null };
  const ETAPAS = est.STEP_KEYS;
  const FORMATO = { longo: "Longo", short: "Short" };
  const ESTAGIO = { ideia: "Ideia", fazendo: "Fazendo", agendado: "Agendado", publicado: "Publicado" };

  const vazio = { dir: null, estudio: { ok: false, online: false, posts: [] }, videos: [] };
  async function atualizar() {
    try { P.st = await ipcRenderer.invoke("ponte:estado"); } catch (_) { P.st = P.st || vazio; }
    return P.st;
  }
  const posts = () => (P.st ? P.st.estudio.posts : []);
  // vídeos ligados: o que a varredura viu, corrigido pelo vídeo aberto (mais novo que a varredura)
  // abre o Estúdio; se ele nunca rodou neste PC não há como achar o .exe: avisa em vez de não fazer nada
  const abrirEstudio = () => ipcRenderer.invoke("ponte:abrirEstudio").then((ok) => { if (!ok) log("Não achei o Estúdio do canal: abra ele uma vez neste PC e os dois se ligam sozinhos."); }, () => {});
  const ligados = () => {
    const s = new Set((P.st ? P.st.videos : []).filter((v) => !S.v || v.dir !== S.v.dir).map((v) => v.postId).filter(Boolean));
    if (S.v && S.v.postId) s.add(S.v.postId);
    return s;
  };
  const dia = (d) => { if (!d) return ""; const x = new Date(d); return isNaN(x) ? "" : x.toLocaleDateString("pt-BR", { day: "numeric", month: "short" }); };
  const subPost = (p) => [ESTAGIO[p.stage], FORMATO[p.format], p.date && "sai " + dia(p.date), p.roteiro && p.roteiro.trim() ? "com roteiro" : "sem roteiro"].filter(Boolean).join(" · ");

  // ------------------------------------------------ barra lateral
  function renderConn() {
    const el = $("ponteConn");
    if (!el) return;
    const e = P.st && P.st.estudio;
    el.classList.toggle("hidden", !(e && e.ok));
    if (!e || !e.ok) return;
    el.className = "conn " + (e.online ? "on" : "off");
    $("ponteConnText").textContent = e.online ? "Estúdio aberto" : "Estúdio fechado";
    el.title = e.online ? "Os posts do Estúdio do canal aparecem no Início" : "Clique para abrir o Estúdio do canal";
    el.onclick = e.online ? null : abrirEstudio;
  }

  // ------------------------------------------------ INÍCIO
  // posts em Fazendo sem vídeo ligado, como cartões com "Começar edição"
  function renderHome() {
    const box = $("ponteHome");
    if (!box) return;
    renderConn();
    const e = P.st && P.st.estudio;
    const lig = ligados();
    const lista = e && e.ok ? est.ordenarPosts(posts().filter((p) => p.stage === "fazendo" && !lig.has(p.id))) : [];
    if (P.foco && lig.has(P.foco.id)) P.foco = null;
    heroFoco();
    const hash = JSON.stringify([lista.map((p) => [p.id, p.title, p.date, !!p.roteiro]), P.foco && P.foco.id, S.busy]);
    if (hash === P.hashHome && box.childElementCount) return;
    P.hashHome = hash;
    box.innerHTML = "";
    if (!lista.length) return;
    box.innerHTML = `<h2 class="sec">Do Estúdio <span class="muted sec-sub">em Fazendo, ainda sem vídeo</span></h2><div class="list"></div>`;
    const ul = box.querySelector(".list");
    for (const p of lista) {
      const el = document.createElement("div");
      el.className = "item ponte-post" + (P.foco && P.foco.id === p.id ? " foco" : "");
      el.innerHTML = `<div class="thumb">${ic("film")}</div><div class="grow"><div class="t">${esc(p.title || "Sem título")}</div><div class="s">${esc(subPost(p))}</div></div><button class="btn pink sm" ${S.busy ? "disabled" : ""}>${ic("play")} Começar edição</button>`;
      el.querySelector("button").onclick = (ev) => { ev.stopPropagation(); comecar(p); };
      el.onclick = () => { P.foco = p; P.hashHome = ""; renderHome(); };
      ul.append(el);
    }
  }
  // o Estúdio pediu um post que ainda não tem vídeo: o herói do Início chama para começar
  function heroFoco() {
    const p = P.foco;
    if (!p || !$("pHome").classList.contains("active")) return;
    const seq = S.bridge.connected && S.bridge.info && S.bridge.info.sequence;
    $("heroTitle").textContent = "BORA EDITAR?";
    $("heroSub").textContent = `“${p.title || "Sem título"}”, do Estúdio. ` + (seq ? `Sequência ativa: ${seq}.` : S.bridge.connected ? "Abra a sequência bruta no Premiere." : "Abra o Premiere ou use arquivos de áudio.");
    $("heroBtn").textContent = seq ? `Começar com "${seq}"` : "Usar arquivos de áudio";
    $("heroBtn").onclick = () => comecar(p);
  }

  async function comecar(post) {
    if (S.busy) return;
    const antes = S.v;
    const viaPremiere = S.bridge.connected && S.bridge.info && S.bridge.info.sequence;
    await (viaPremiere ? startFromPremiere() : startFromFiles());
    if (!S.v || S.v === antes) return; // cancelou ou deu erro
    // a sequência já era de um vídeo ligado a outro post: pergunta antes de trocar
    if (S.v.postId && S.v.postId !== post.id) {
      const outro = S.v.postTitle || "outro post";
      const sim = await ipcRenderer.invoke("dialog:confirm", `Esta sequência já é do vídeo "${S.v.name}", ligado a "${outro}". Ligar a "${post.title || "este post"}" no lugar?`);
      if (!sim) { log(`Mantido o vínculo com "${outro}". Abra outra sequência para "${post.title}".`); return; }
    }
    if (!ligar(post)) return;
    // vídeo novo leva o nome do post (vira o nome da sequência montada)
    if (!ETAPAS.some((k) => S.v.done[k]) && post.title && S.v.seq && S.v.name === S.v.seq.name) { S.v.name = post.title; saveVideo(); }
    P.foco = null;
    renderEdit();
  }

  // liga o vídeo aberto ao post e deixa o roteiro na pasta do vídeo
  function ligar(post) {
    const v = S.v;
    if (!v) return false;
    if (!post) { v.postId = null; v.postTitle = null; saveVideo(); log("Vídeo desligado do Estúdio."); return true; }
    v.postId = post.id; v.postTitle = post.title || "";
    salvarRoteiro(post);
    saveVideo();
    log(`Ligado ao post do Estúdio: ${post.title || post.id}.`);
    return true;
  }
  function salvarRoteiro(post) {
    if (!S.v || !post) return;
    try { if (est.salvarRoteiro(S.v.dir, post.roteiro)) log("Roteiro do Estúdio salvo em roteiro.txt."); }
    catch (e) { log("Não consegui salvar o roteiro: " + e.message); }
  }

  // ------------------------------------------------ EDITAR: escolher o post
  function renderLink(force) {
    const box = $("ponteLink");
    if (!box) return;
    const v = S.v, e = P.st && P.st.estudio;
    if (!v) { box.innerHTML = ""; P.hashLink = ""; return; }
    const hash = JSON.stringify([v.dir, v.postId, e && e.ok, e && e.online, posts().map((p) => [p.id, p.title, p.stage]), !!v.publish]);
    if (!force && hash === P.hashLink) return;
    if (!force && box.contains(document.activeElement)) return; // não fecha o menu aberto
    P.hashLink = hash;
    if (!e || !e.ok) {
      box.innerHTML = `<div class="ponte-link muted">${ic("doc")} <span>Abra o <a id="ponteOpenEst">Estúdio do canal</a> para ligar este vídeo a um post.</span></div>`;
      const a = $("ponteOpenEst"); if (a) a.onclick = abrirEstudio;
      return;
    }
    const ord = est.ordenarPosts(posts());
    const opt = (p) => `<option value="${esc(p.id)}" ${p.id === v.postId ? "selected" : ""}>${esc(p.title || "Sem título")}${p.stage ? " · " + ESTAGIO[p.stage] : ""}</option>`;
    const quentes = ord.filter((p) => p.stage === "fazendo" || p.stage === "agendado"), resto = ord.filter((p) => !quentes.includes(p));
    const sumiu = v.postId && !ord.some((p) => p.id === v.postId) ? `<option value="${esc(v.postId)}" selected>${esc(v.postTitle || "Post ligado")}</option>` : "";
    const atual = ord.find((p) => p.id === v.postId);
    box.innerHTML = `<label class="ponte-link">${ic("doc")} <span>Post do Estúdio</span>
      <select id="ponteSel"><option value="">Nenhum</option>${sumiu}${quentes.length ? `<optgroup label="Fazendo e agendado">${quentes.map(opt).join("")}</optgroup>` : ""}${resto.length ? `<optgroup label="Outros">${resto.map(opt).join("")}</optgroup>` : ""}</select></label>
      ${atual && atual.roteiro && atual.roteiro.trim() ? `<span class="ponte-hint">${ic("check")} roteiro.txt</span>` : v.postId ? `<span class="ponte-hint muted">post sem roteiro</span>` : ""}
      ${v.postId && v.publish ? `<button class="btn sm" id="ponteResend">Mandar publicação pro Estúdio</button>` : ""}`;
    $("ponteSel").onchange = (ev) => {
      const id = ev.target.value;
      const p = id ? posts().find((x) => x.id === id) || { id, title: v.postTitle } : null;
      if (S.busy) { log("Espere a etapa terminar para trocar o post."); renderLink(true); return; }
      ligar(p); renderLink(true); renderHome();
    };
    const rs = $("ponteResend");
    if (rs) rs.onclick = () => { if (enviarPublicacao()) { rs.textContent = "Enviado!"; rs.disabled = true; } };
  }

  // ------------------------------------------------ etapas → Estúdio
  // chamado pelo runStep depois de cada etapa (ok ou erro)
  function etapa(key, ok, err) {
    const v = S.v;
    if (!v) return;
    v.stepErr = v.stepErr || {};
    if (ok) delete v.stepErr[key];
    else { v.stepErr[key] = String((err && err.message) || err || "erro").slice(0, 200); try { saveVideo(); } catch (_) {} }
    if (ok && key === "publicacao") enviarPublicacao();
  }
  function enviarPublicacao() {
    const v = S.v;
    if (!v || !v.postId || !v.publish) return false;
    const r = v.publish;
    ipcRenderer.invoke("ponte:pedir", "atualizarPost", {
      postId: v.postId,
      titulo: (r.titulos || [])[0] || undefined,
      titulos: r.titulos || [],
      descricao: r.descricao || "",
      capitulos: (r.capitulos || []).map((c) => `${c.tempo} ${c.titulo}`).join("\n"),
    }).then(() => log("Título, descrição e capítulos enviados para o Estúdio."), (e) => log("Não consegui mandar para o Estúdio: " + e.message));
    return true;
  }
  // depois de cada saveVideo: reescreve autoedit.json (com folga para juntar várias gravações)
  function salvou() {
    clearTimeout(P.saveTimer);
    P.saveTimer = setTimeout(async () => {
      try { await ipcRenderer.invoke("ponte:publicar"); await atualizar(); } catch (_) {}
    }, 300);
  }

  // ------------------------------------------------ pedidos do Estúdio
  async function receber(p) {
    if (!p || p.acao !== "abrirPost" || !p.dados || !p.dados.postId) return;
    const d = p.dados;
    await atualizar();
    const post = { ...(posts().find((x) => x.id === d.postId) || {}), id: d.postId };
    if (d.title) post.title = d.title;
    if (typeof d.roteiro === "string") post.roteiro = d.roteiro;
    const v = (P.st.videos || []).find((x) => x.postId === d.postId);
    if (S.busy) {
      log(`O Estúdio pediu "${post.title}". Termine a etapa atual e abra pelo Início.`);
      if (!v) P.foco = post;
      return;
    }
    if (v) {
      if (!S.v || S.v.dir !== v.dir) { try { saveVideo(); } catch (_) {} loadVideo(v.dir); }
      salvarRoteiro(post);
      const i = ETAPAS.findIndex((k) => !S.v.done[k]);
      S.step = i < 0 ? 0 : i;
      showPage("pEdit");
      log(`Aberto pelo Estúdio: ${post.title || S.v.name}.`);
    } else {
      P.foco = post; P.hashHome = "";
      showPage("pHome");
      log(`O Estúdio pediu para editar "${post.title}". Abra a sequência e clique em Começar.`);
    }
  }

  async function init() {
    ipcRenderer.on("ponte:pedido", (e, p) => receber(p));
    await atualizar();
    renderConn();
    try { for (const p of await ipcRenderer.invoke("ponte:pronto")) await receber(p); } catch (_) {}
    P.timer = setInterval(async () => {
      await atualizar();
      renderConn();
      if ($("pHome").classList.contains("active")) renderHome();
      if ($("pEdit").classList.contains("active")) renderLink();
    }, 5000);
  }

  return { init, atualizar, renderHome, renderLink, etapa, salvou, comecar, ligar, receber, enviarPublicacao, _P: P };
})();
