// Card "Aprender com a minha edição" na etapa Montagem.
// Lê a sequência que o João corrigiu à mão no Premiere, compara com o que o AutoEdit entregou e
// guarda as correções como lições para os próximos prompts de decupagem. Carregado depois do app.js.
(() => {
  const L = core("licoes.js");

  async function comparar() {
    const v = S.v;
    if (!v.montage) throw new Error("Rode a Montagem primeiro.");
    if (!S.bridge.connected) throw new Error("Abra o Premiere com o AutoEdit Ponte carregado.");
    const seq = await bridge("getActiveSequence", {}, 30000);
    const nomes = new Set([v.montage.seqName, ...((v.versions || []).map((x) => x.seqName))]);
    if (!nomes.has(seq.name) && !/ - AutoEdit( v\d+)?$/.test(seq.name)) throw new Error(`A sequência aberta é "${seq.name}". Abra a sequência montada pelo AutoEdit (que você corrigiu) e clique de novo.`);
    const finalIv = L.finalToOriginal(v.seq.voice, seq.layers || []);
    if (!finalIv.length) throw new Error("Não achei a voz original nessa sequência. Ela tem que ser a montada pelo AutoEdit, com os mesmos arquivos de áudio.");
    const ours = v.montage.keep ? v.montage.keep.map(([start, end]) => ({ start, end })) : segments();
    const r = L.compare({ words: v.words, ours, finalIv, phrases: v.phrases });
    const n = L.save(autoDir(), v.name, r.spans);
    v.licao = { at: Date.now(), seqName: seq.name, totalCortou: r.totalCortou, totalRecolocou: r.totalRecolocou, spans: r.spans };
    saveVideo();
    log(`Comparei com a sua edição: você cortou mais ${r.totalCortou} palavras e recolocou ${r.totalRecolocou}. ${n} lição(ões) guardadas para as próximas decupagens.`);
    return r;
  }

  function card(b, v) {
    if (!v.montage) return;
    const w = document.createElement("div");
    w.className = "pubflow licoes";
    const lc = v.licao;
    const lista = lc && lc.spans.length
      ? `<div class="licoes-list">${lc.spans.slice(0, 40).map((s) => `<div class="lrow ${s.tipo}"><span class="tag">${s.tipo === "cortou" ? "você cortou" : "você recolocou"}${s.parcial ? ` ~${s.fracao}%` : ""}</span><span class="lt" title="Tempo na gravação original">${fmt(s.start)}</span><span class="txt"><span class="ctx">…${esc(s.antes.split(" ").slice(-4).join(" "))}</span> <b>${esc(s.texto)}</b> <span class="ctx">${esc(s.depois.split(" ").slice(0, 4).join(" "))}…</span></span></div>`).join("")}${lc.spans.length > 40 ? `<div class="muted small">+ ${lc.spans.length - 40}</div>` : ""}</div>`
      : lc ? `<div class="result">Nenhuma diferença de conteúdo: a decupagem saiu igual à sua edição. 🎉</div>` : "";
    w.innerHTML = `
      <div class="pstep"><div class="pnum">✦</div><div class="grow">
        <h3>Aprender com a minha edição</h3>
        <p class="muted">Corrigiu a sequência montada à mão? Deixe ela aberta no Premiere e clique aqui. O app compara com o que ele entregou e guarda suas correções: elas vão junto nos próximos prompts de decupagem.</p>
        <div class="prow"><button class="btn pink" data-a="cmp">${lc ? "Comparar de novo" : "Comparar com a minha edição"}</button>${lc && lc.spans.length ? `<button class="btn" data-a="copy">Copiar análise pro Claude</button>` : ""}<span class="grow"></span><span class="perr" role="alert"></span></div>
        ${lc ? `<div class="muted small">${lc.spans.filter((s) => s.tipo === "cortou").length} trechos cortados por você · ${lc.spans.filter((s) => s.tipo === "recolocou").length} recolocados · ${new Date(lc.at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</div>` : ""}
        ${lista}
      </div></div>`;
    b.append(w);
    const err = w.querySelector(".perr");
    w.querySelector('[data-a="cmp"]').onclick = async () => {
      if (S.busy) return;
      S.busy = true; err.textContent = "";
      try { await comparar(); } catch (e) { err.textContent = e.message; log("✖ " + e.message); }
      S.busy = false; renderEdit();
    };
    const cp = w.querySelector('[data-a="copy"]');
    if (cp) cp.onclick = async (e) => {
      const t = L.analysisPrompt(v.name, v.licao);
      if (window.__fluxo && window.__fluxo.copyText) await window.__fluxo.copyText(t); else await navigator.clipboard.writeText(t);
      e.currentTarget.textContent = "Copiado! Cole no Claude";
    };
  }

  window.Licoes = { card, comparar };
})();
