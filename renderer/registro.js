// Decupar pelo registro do Claude: aba dentro da etapa Decupar.
// 1) copia a transcrição numerada como prompt  2) cola o registro que o Claude devolveu
// O app aplica só esses cortes; silêncios e respirações continuam saindo pelo áudio na Montagem.
// Carregado depois do app.js.
(() => {
  const reg = core("registro.js");
  const { shell } = require("electron");

  const ativo = () => !!(S.v && S.v.settings && S.v.settings.decModo === "registro");
  // linhas da transcrição + trechos de fala que ficaram sem texto (medidos no áudio)
  function linhas() {
    const v = S.v, env = envelope();
    if (!env) return reg.buildLines(v.words);
    const thr = env.voiceDb - 20, hop = env.hop, db = env.db;
    const speechIn = (a, b) => { let n = 0; for (let i = Math.max(0, Math.floor(a / hop)); i < Math.min(db.length, Math.ceil(b / hop)); i++) if (db[i] >= thr) n++; return n * hop; };
    return reg.buildLines(v.words, { speechIn, duration: v.voice && v.voice.duration });
  }

  function prompt() {
    const v = S.v;
    if (!v.words) throw new Error("Faça a etapa 1 (Entender o vídeo) primeiro.");
    const titulo = v.postTitle || (v.post && (v.post.title || v.post.titulo)) || v.name;
    const licoes = core("licoes.js");
    return reg.buildPrompt(linhas(), { titulo, licoes: licoes.promptSection(licoes.load(autoDir()).filter((l) => l.video !== v.name)) });
  }

  async function copiar(text, btn, ok = "Copiado!") {
    if (window.__fluxo && window.__fluxo.copyText) await window.__fluxo.copyText(text);
    else await navigator.clipboard.writeText(text);
    if (btn) { const old = btn.innerHTML; btn.textContent = ok; btn.classList.add("copied"); setTimeout(() => { btn.innerHTML = old; btn.classList.remove("copied"); }, 1800); }
  }

  // abas no topo do Decupar. Devolve true se está no modo registro.
  function tabs(b) {
    const v = S.v;
    const t = document.createElement("div");
    t.className = "regtabs";
    t.setAttribute("role", "tablist");
    t.innerHTML = `<button role="tab" data-m="auto" class="${ativo() ? "" : "on"}" aria-selected="${!ativo()}">Automático</button><button role="tab" data-m="registro" class="${ativo() ? "on" : ""}" aria-selected="${ativo()}">Registro do Claude</button>`;
    t.querySelectorAll("button").forEach((x) => (x.onclick = () => {
      if (S.busy) return;
      v.settings.decModo = x.dataset.m; saveVideo(); renderEdit();
    }));
    b.append(t);
    return ativo();
  }

  function body(b) {
    const v = S.v;
    let p = "";
    try { p = prompt(); } catch (e) { b.insertAdjacentHTML("beforeend", `<div class="empty">${esc(e.message)}</div>`); return; }
    if (v.sync && v.sync.nivel === "ruim") b.insertAdjacentHTML("beforeend", `<div class="capwarn">⚠ A transcrição não bate com o áudio (${v.sync.noSilencio}% das palavras em silêncio). Se decupar assim, os cortes vão cair no lugar errado. Volte no Entender e importe o .srt da voz exportada.</div>`);
    const nl = linhas().length;
    const w = document.createElement("div");
    w.className = "pubflow regflow";
    w.innerHTML = `
      <div class="pstep">
        <div class="pnum">1</div>
        <div class="grow">
          <h3>Copie a transcrição</h3>
          <p class="muted">Vai em ${nl} linhas numeradas, com as regras da decupagem. Cole numa conversa com o Claude.</p>
          <div class="prow"><button class="btn pink" data-a="copy">Copiar transcrição</button><button class="btn" data-a="open">Abrir o Claude</button><span class="muted small">${Math.round(p.length / 1000)} mil caracteres</span></div>
          <details class="adv"><summary>Ver o que vai</summary><textarea class="mono" rows="10" readonly>${esc(p)}</textarea></details>
        </div>
      </div>
      <div class="pstep">
        <div class="pnum">2</div>
        <div class="grow">
          <h3>Cole o registro</h3>
          <p class="muted">Cole a resposta inteira do Claude. O app aplica só esses cortes e, na Montagem, tira silêncios e respirações.</p>
          <textarea id="regAnswer" rows="5" placeholder="Cole aqui o registro do Claude…">${esc(v.regAnswer || "")}</textarea>
          <div class="prow"><button class="btn pink" data-a="read">Aplicar registro</button><span class="muted small">Ctrl+Enter</span><span class="grow"></span><span class="perr" role="alert"></span></div>
          ${v.regResumo ? `<div class="result">${esc(v.regResumo)}</div>` : ""}
          ${v.regAvisos && v.regAvisos.length ? `<div class="pavisos">${v.regAvisos.map((a) => `<div>⚠ ${esc(a)}</div>`).join("")}</div>` : ""}
        </div>
      </div>`;
    b.append(w);
    const err = w.querySelector(".perr");
    const ta = w.querySelector("#regAnswer");
    w.querySelector('[data-a="copy"]').onclick = (e) => copiar(p, e.currentTarget, "Copiado! Cole no Claude");
    w.querySelector('[data-a="open"]').onclick = () => shell.openExternal("https://claude.ai/new");
    const read = () => {
      err.textContent = "";
      if (!ta.value.trim()) { err.textContent = "Cole o registro do Claude primeiro."; ta.focus(); return; }
      try { aplicar(ta.value); renderEdit(); }
      catch (e) { err.textContent = e.message; }
    };
    w.querySelector('[data-a="read"]').onclick = read;
    ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); read(); } });
  }

  function aplicar(text) {
    const v = S.v;
    const r = reg.applyRegistro(text, linhas());
    v.regAnswer = text;
    v.regResumo = r.resumo;
    v.regAvisos = r.avisos;
    v.phrases = r.phrases;
    v.done.decupar = true;
    v.done.montagem = v.done.legendas = v.done.publicacao = false;
    if (window.Ponte) Ponte.etapa("decupar", true);
    saveVideo();
    log("Registro aplicado: " + r.resumo + (r.avisos.length ? " · " + r.avisos.length + " aviso(s)" : ""));
    return r;
  }

  // botão da etapa no modo registro: copia a transcrição; a etapa só conta quando o registro é aplicado
  async function run() {
    const p = prompt();
    if (!S.runAll) { await copiar(p); log(`Transcrição copiada (${linhas().length} linhas). Cole no chat do Claude e traga o registro pra cá.`); }
    else log("Decupagem pelo registro: copie a transcrição na etapa Decupar e cole o registro do Claude.");
    return S.v.regAnswer && S.v.phrases && S.v.phrases.length ? undefined : "pendente";
  }

  window.Registro = { ativo, tabs, body, run, aplicar, prompt };
})();
