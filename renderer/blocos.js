// Etapa "Blocos": identifica as trocas de bloco no vídeo final (prompt → resposta do Claude), deixa
// editar minutagem / nome / frase, desenha cada insert (M Miuan + Cocogoose, contorno preto, rosa),
// com o fundo desfocado e escurecido e animação de entrada e saída, e coloca direto na timeline.
// Carregado depois do app.js.
(() => {
  const B = core("blocos.js");
  const { shell, ipcRenderer } = require("electron");
  const os = require("os");
  const PINK = "#fb3c79";
  const DEF = { dur: 3.5, escurecer: 0.45, desfoque: true };

  // ---------- fontes (procura no Windows; dá pra escolher o arquivo em Ajustes da etapa)
  function acharFonte(re) {
    const dirs = [process.env.WINDIR && path.join(process.env.WINDIR, "Fonts"), process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Microsoft", "Windows", "Fonts"), path.join(os.homedir(), ".fonts"), "/usr/share/fonts"].filter(Boolean);
    const achados = [];
    const walk = (d, depth = 0) => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; } for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory() && depth < 3) walk(p, depth + 1); else if (/\.(ttf|otf)$/i.test(e.name) && re.test(e.name)) achados.push(p); } };
    dirs.forEach((d) => walk(d));
    // prefere o peso "normal/bold" (sem light/thin/italic)
    achados.sort((a, b) => score(b) - score(a));
    return achados[0] || null;
    function score(p) { const n = path.basename(p).toLowerCase(); return (/bold|black|heavy/.test(n) ? 2 : 0) + (/regular/.test(n) ? 1 : 0) - (/light|thin|italic|oblique|outline/.test(n) ? 5 : 0); }
  }
  const fontes = () => ({
    titulo: pref.get("fonteTitulo", "") || acharFonte(/miuan/i),
    frase: pref.get("fonteFrase", "") || acharFonte(/cocogoose/i),
  });
  const carregadas = new Map();
  async function carregarFonte(file, familia, fallback) {
    if (!file || !fs.existsSync(file)) return fallback;
    const key = familia + "|" + file;
    if (!carregadas.has(key)) {
      const ff = new FontFace(familia, fs.readFileSync(file));
      await ff.load(); document.fonts.add(ff); carregadas.set(key, familia);
    }
    return familia;
  }

  // ---------- desenho de um quadro
  const ease = { outBack: (x) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); }, outCubic: (x) => 1 - Math.pow(1 - x, 3), inCubic: (x) => x * x * x };
  const clamp01 = (x) => Math.max(0, Math.min(1, x));

  function quebrar(ctx, runs, maxW) {
    // quebra a frase em linhas pelo espaço, mantendo o rosa de cada palavra
    const words = [];
    runs.forEach((r) => r.text.split(/(\s+)/).forEach((w) => { if (w && !/^\s+$/.test(w)) words.push({ text: w, pink: r.pink }); }));
    const lines = [[]];
    const width = (ws) => ctx.measureText(ws.map((w) => w.text).join(" ")).width;
    for (const w of words) { const cur = lines[lines.length - 1]; if (cur.length && width([...cur, w]) > maxW) lines.push([w]); else cur.push(w); }
    return lines.filter((l) => l.length);
  }

  function desenharLinha(ctx, words, cx, y, size, stroke) {
    const sp = ctx.measureText(" ").width;
    const ws = words.map((w) => ctx.measureText(w.text).width);
    const total = ws.reduce((a, b) => a + b, 0) + sp * (words.length - 1);
    let x = cx - total / 2;
    // sombra (degrau preto embaixo) → contorno → preenchimento
    for (const pass of ["sombra", "contorno", "cor"]) {
      let xx = x;
      words.forEach((w, i) => {
        if (pass === "sombra") { ctx.lineWidth = stroke; ctx.strokeStyle = "#000"; ctx.fillStyle = "#000"; ctx.strokeText(w.text, xx, y + size * 0.07); ctx.fillText(w.text, xx, y + size * 0.07); }
        else if (pass === "contorno") { ctx.lineWidth = stroke; ctx.strokeStyle = "#000"; ctx.strokeText(w.text, xx, y); }
        else { ctx.fillStyle = w.pink ? PINK : "#fff"; ctx.fillText(w.text, xx, y); }
        xx += ws[i] + sp;
      });
    }
  }

  function quadro(ctx, W, H, t, D, bl, fam) {
    ctx.clearRect(0, 0, W, H);
    const k = H / 1080;
    const outP = clamp01((t - (D - 0.32)) / 0.32); // saída
    const sairA = 1 - ease.inCubic(outP), sairS = 1 - 0.06 * ease.inCubic(outP);
    // título
    const tSize = 124 * k, fSize = 66 * k;
    ctx.textBaseline = "alphabetic"; ctx.lineJoin = "round"; ctx.miterLimit = 2;
    const fFont = `${fam.frase === "Jakarta" ? "800 " : ""}${fSize}px "${fam.frase}"`;
    ctx.font = fFont;
    const fLines = quebrar(ctx, B.markup(bl.frase), W * 0.56);
    const gap = 10 * k, lh = fSize * 1.02;
    const blocoH = tSize * 0.92 + gap + fLines.length * lh;
    const top = H / 2 - blocoH / 2;
    // entrada do título: pop (0.05 → 0.5 s)
    const pT = clamp01((t - 0.05) / 0.45);
    if (pT > 0) {
      ctx.save();
      const s = (0.7 + 0.3 * ease.outBack(pT)) * sairS;
      const cy = top + tSize * 0.46;
      ctx.translate(W / 2, cy); ctx.scale(s, s); ctx.translate(-W / 2, -cy);
      ctx.globalAlpha = clamp01(pT * 3) * sairA;
      ctx.font = `${tSize}px "${fam.titulo}"`;
      desenharLinha(ctx, quebrar(ctx, B.markup(bl.nome), W * 0.9)[0] || [], W / 2, top + tSize * 0.82, tSize, 21 * k);
      ctx.restore();
    }
    // entrada da frase: sobe e aparece (0.18 → 0.6 s)
    const pF = clamp01((t - 0.18) / 0.42);
    if (pF > 0 && fLines.length) {
      ctx.save();
      const dy = (1 - ease.outCubic(pF)) * 26 * k;
      ctx.globalAlpha = clamp01(pF * 2) * sairA;
      ctx.font = fFont;
      const cy = top + tSize * 0.92 + gap;
      ctx.translate(W / 2, H / 2); ctx.scale(sairS, sairS); ctx.translate(-W / 2, -H / 2);
      fLines.forEach((ln, i) => desenharLinha(ctx, ln, W / 2, cy + dy + (i + 1) * lh - fSize * 0.2, fSize, 16 * k));
      ctx.restore();
    }
  }

  // ---------- render de um insert (.mov com transparência)
  async function renderInsert(bl, i, { W, H, fps, layers, gameplay, outDir, fam, dur, onProg }) {
    const D = dur, N = Math.round(D * fps);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ae-insert-"));
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    // quadros parados (meio do insert) são iguais: escreve uma vez e copia
    const holdA = Math.ceil(0.62 * fps), holdB = Math.floor((D - 0.33) * fps);
    let holdFile = null;
    for (let f = 0; f < N; f++) {
      const file = path.join(tmp, `f${String(f).padStart(5, "0")}.png`);
      if (f > holdA && f < holdB && holdFile) { fs.copyFileSync(holdFile, file); continue; }
      quadro(ctx, W, H, f / fps, D, bl, fam);
      fs.writeFileSync(file, Buffer.from(cv.toDataURL("image/png").split(",")[1], "base64"));
      if (f === holdA) holdFile = file;
      if (onProg && f % 10 === 0) onProg(f / N * 0.6);
    }
    // fundo: gameplay daquele trecho, desfocada e escurecida; sem gameplay, só a tela preta translúcida
    const pieces = gameplay ? B.gameplayPieces(layers, bl.t, bl.t + D, gameplay) : [];
    const args = ["-f", "lavfi", "-i", `color=c=black:s=${W}x${H}:r=${fps}:d=${D}`];
    const fil = [];
    const esc = Math.max(0, Math.min(0.9, bl.escurecer ?? DEF.escurecer));
    if (pieces.length && bl.desfoque !== false) {
      pieces.forEach((p) => args.push("-ss", p.src.toFixed(3), "-t", p.len.toFixed(3), "-i", p.path));
      let base = "[0:v]";
      pieces.forEach((p, j) => {
        fil.push(`[${j + 1}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},setsar=1,setpts=PTS-STARTPTS+${p.at.toFixed(3)}/TB[g${j}]`);
        fil.push(`${base}[g${j}]overlay=eof_action=pass[b${j}]`); base = `[b${j}]`;
      });
      fil.push(`${base}gblur=sigma=${Math.round(18 * H / 1080)},colorchannelmixer=rr=${1 - esc}:gg=${1 - esc}:bb=${1 - esc},format=yuva444p,fade=t=in:st=0:d=0.3:alpha=1,fade=t=out:st=${(D - 0.3).toFixed(2)}:d=0.3:alpha=1[bg]`);
    } else {
      fil.push(`[0:v]format=yuva444p,colorchannelmixer=aa=${esc},fade=t=in:st=0:d=0.3:alpha=1,fade=t=out:st=${(D - 0.3).toFixed(2)}:d=0.3:alpha=1[bg]`);
    }
    const ti = pieces.length && bl.desfoque !== false ? pieces.length + 1 : 1;
    args.push("-framerate", String(fps), "-i", path.join(tmp, "f%05d.png"));
    fil.push(`[${ti}:v]format=rgba[tx]`, `[bg][tx]overlay=format=auto,trim=duration=${D},format=yuva444p10le[out]`);
    const out = path.join(outDir, `Insert ${i + 1} - ${Date.now()}.mov`);
    args.push("-filter_complex", fil.join(";"), "-map", "[out]", "-an", "-c:v", "prores_ks", "-profile:v", "4", "-q:v", "10", "-vendor", "apl0", "-pix_fmt", "yuva444p10le", "-r", String(fps), out);
    await media.runFfmpeg(args);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
    if (onProg) onProg(1);
    return out;
  }

  // ---------- roteiro final pela sequência montada aberta no Premiere (ou pela montagem do app)
  async function sequenciaFinal() {
    const v = S.v;
    if (S.bridge.connected) {
      const seq = await bridge("getActiveSequence", {}, 30000);
      const nomes = new Set([v.montage && v.montage.seqName, ...((v.versions || []).map((x) => x.seqName))].filter(Boolean));
      if (!nomes.has(seq.name) && !/ - AutoEdit( v\d+)?$/.test(seq.name)) throw new Error(`A sequência aberta é "${seq.name}". Abra a sequência montada (a que vai pro YouTube) e tente de novo.`);
      return seq;
    }
    throw new Error("Abra o Premiere com o AutoEdit Ponte carregado e a sequência montada aberta.");
  }
  function linhasFinais(seq) {
    const v = S.v;
    const fw = B.originalToFinal(v.words, v.seq.voice, seq.layers || []);
    if (!fw.length) throw new Error("Não achei a sua voz na sequência aberta. Ela tem que ser a montada pelo AutoEdit.");
    return B.scriptLines(fw);
  }

  // ---------- etapa
  async function run() {
    const v = S.v;
    if (!v.montage) throw new Error("Faça a etapa 3 (Montagem) primeiro.");
    if (!v.blocos || !v.blocos.length) {
      const seq = await sequenciaFinal();
      const lines = linhasFinais(seq);
      v.blocoLinhas = lines.map((l) => ({ n: l.n, start: l.start, text: l.text }));
      v.blocoSeq = seq.name;
      const p = B.buildPrompt(lines, { titulo: v.postTitle || v.name });
      if (!S.runAll) { await copiar(p); log(`Roteiro final copiado (${lines.length} linhas). Cole no chat do Claude e traga a resposta pra cá.`); }
      saveVideo();
      return "pendente";
    }
    await gerarEColocar();
  }

  async function copiar(text, btn, ok = "Copiado!") {
    if (window.__fluxo && window.__fluxo.copyText) await window.__fluxo.copyText(text); else await navigator.clipboard.writeText(text);
    if (btn) { const o = btn.innerHTML; btn.textContent = ok; setTimeout(() => (btn.innerHTML = o), 1800); }
  }

  function aplicarResposta(text) {
    const v = S.v;
    if (!v.blocoLinhas) throw new Error("Copie o roteiro primeiro (passo 1).");
    const lines = v.blocoLinhas;
    const r = B.parseBlocos(text, lines);
    v.blocos = r.blocos.map((b) => ({ ...b, dur: DEF.dur }));
    v.blocoAvisos = r.avisos; v.blocoResposta = text;
    saveVideo();
    log(`${v.blocos.length} blocos identificados. Revise a minutagem, o nome e a frase, e clique em "Gerar e colocar no Premiere".`);
  }

  async function gerarEColocar() {
    const v = S.v;
    const ativos = (v.blocos || []).filter((b) => b.on !== false && b.nome.trim());
    if (!ativos.length) throw new Error("Nenhum bloco marcado pra ter insert.");
    const seq = await sequenciaFinal();
    const fam0 = fontes();
    const fam = { titulo: await carregarFonte(fam0.titulo, "AE Titulo", "Bebas"), frase: await carregarFonte(fam0.frase, "AE Frase", "Jakarta") };
    if (fam.titulo === "Bebas" || fam.frase === "Jakarta") log(`⚠ Não achei ${fam.titulo === "Bebas" ? "a M Miuan" : ""}${fam.titulo === "Bebas" && fam.frase === "Jakarta" ? " nem " : ""}${fam.frase === "Jakarta" ? "a Cocogoose" : ""} instalada(s). Usei uma fonte parecida — escolha o arquivo da fonte nos ajustes da etapa.`);
    const W = seq.width || 1920, H = seq.height || 1080, fps = Math.round(seq.fps || 60);
    const bgPath = v.settings.bgPath || (v.settings.background && v.settings.background.path);
    const isGame = (l) => !bgPath || path.resolve(l.path) === path.resolve(bgPath) || (l.track || 0) === 0;
    const outDir = path.join(v.dir, "inserts"); fs.mkdirSync(outDir, { recursive: true });
    const items = [];
    for (let i = 0; i < ativos.length; i++) {
      const bl = ativos[i];
      progress(i / ativos.length, `Desenhando o insert ${i + 1} de ${ativos.length}`);
      const file = await renderInsert(bl, i, { W, H, fps, layers: seq.layers || [], gameplay: isGame, outDir, fam, dur: bl.dur || DEF.dur, onProg: (f) => progress((i + f) / ativos.length, `Desenhando o insert ${i + 1} de ${ativos.length}`) });
      items.push({ path: file, start: bl.t, dur: bl.dur || DEF.dur });
      bl.arquivo = file;
    }
    progress(0.98, "Colocando na timeline");
    const r = await bridge("placeInserts", { sequenceName: seq.name, items }, 120000);
    v.blocosColocados = { at: Date.now(), seq: seq.name, track: r.tracks, count: items.length };
    saveVideo(); progress(null);
    log(`${items.length} insert(s) colocados na timeline "${seq.name}"${r.tracks ? ` (trilha V${[...new Set(r.tracks)].map((x) => x + 1).join(", V")})` : ""}.`);
  }

  function body(b) {
    const v = S.v;
    if (!v.montage) { b.insertAdjacentHTML("beforeend", `<div class="empty">Faça a Montagem primeiro.</div>`); return; }
    const w = document.createElement("div");
    w.className = "pubflow blocosflow";
    const temLinhas = !!v.blocoLinhas;
    w.innerHTML = `
      <div class="pstep"><div class="pnum">1</div><div class="grow">
        <h3>Copie o roteiro final</h3>
        <p class="muted">Com a sequência montada aberta no Premiere (do jeito que vai pro YouTube). O app tira o roteiro com a minutagem real e o prompt pra dividir em blocos.</p>
        <div class="prow"><button class="btn pink" data-a="copy">${temLinhas ? "Copiar de novo" : "Copiar roteiro"}</button><button class="btn" data-a="open">Abrir o Claude</button></div>
      </div></div>
      <div class="pstep"><div class="pnum">2</div><div class="grow">
        <h3>Cole a resposta</h3>
        <textarea id="blocoAnswer" rows="4" placeholder="Cole aqui a resposta do Claude…">${esc(v.blocoResposta || "")}</textarea>
        <div class="prow"><button class="btn pink" data-a="read" ${temLinhas ? "" : "disabled"}>Ler blocos</button><span class="grow"></span><span class="perr" role="alert"></span></div>
        ${(v.blocoAvisos || []).map((a) => `<div class="muted small">⚠ ${esc(a)}</div>`).join("")}
      </div></div>
      ${v.blocos && v.blocos.length ? `<div class="pstep"><div class="pnum">3</div><div class="grow">
        <h3>Revise os blocos</h3>
        <p class="muted">Palavras entre <b>*asteriscos*</b> ficam rosa. A minutagem é a da sequência montada (m:ss.s).</p>
        <div class="blist">${v.blocos.map((bl, i) => `
          <div class="brow ${bl.on === false ? "off" : ""}" data-i="${i}">
            <label class="bon"><input type="checkbox" ${bl.on === false ? "" : "checked"} data-k="on" aria-label="Bloco ${i + 1} com insert"></label>
            <input class="btime" data-k="t" value="${B.fmtTime(bl.t)}" aria-label="Minutagem do bloco ${i + 1}">
            <div class="bfields">
              <label>Nome do bloco: <input data-k="nome" value="${esc(bl.nome)}"></label>
              <label>Frase do bloco: <input data-k="frase" value="${esc(bl.frase)}"></label>
            </div>
            <button class="btn sm" data-a="ver" data-i="${i}">Ver</button>
          </div>`).join("")}</div>
        <div class="prow"><button class="btn sm" data-a="add">+ Bloco</button><span class="grow"></span><label class="muted small">Duração <input class="bdur" data-a="dur" type="number" step="0.5" min="1.5" max="10" value="${(v.blocos[0] && v.blocos[0].dur) || DEF.dur}"> s</label></div>
        <canvas class="bprev" width="960" height="540"></canvas>
        <div class="prow"><button class="btn pink" data-a="gen">${v.blocosColocados ? "Gerar de novo e colocar" : "Gerar e colocar no Premiere"}</button>${v.blocosColocados ? `<span class="muted small">✔ ${v.blocosColocados.count} insert(s) em "${esc(v.blocosColocados.seq)}"</span>` : ""}</div>
      </div></div>` : ""}
      <details class="adv"><summary>Fontes</summary>
        <div class="muted small">Título: ${esc(fontes().titulo || "não achei a M Miuan")} · Frase: ${esc(fontes().frase || "não achei a Cocogoose")}</div>
        <div class="prow"><button class="btn sm" data-a="ft">Escolher fonte do título</button><button class="btn sm" data-a="ff">Escolher fonte da frase</button></div>
      </details>`;
    b.append(w);
    const err = w.querySelector(".perr");
    const on = (sel, fn) => { const el = w.querySelector(sel); if (el) el.onclick = fn; };
    on('[data-a="copy"]', async (e) => {
      if (S.busy) return; const btn = e.currentTarget; S.busy = true; err.textContent = "";
      try { v.blocos = v.blocos && v.blocos.length ? v.blocos : null; const seq = await sequenciaFinal(); const lines = linhasFinais(seq); v.blocoLinhas = lines.map((l) => ({ n: l.n, start: l.start, text: l.text })); v.blocoSeq = seq.name; saveVideo(); await copiar(B.buildPrompt(lines, { titulo: v.postTitle || v.name }), btn, "Copiado! Cole no Claude"); }
      catch (x) { err.textContent = x.message; }
      S.busy = false; setTimeout(renderEdit, 1900);
    });
    on('[data-a="open"]', () => shell.openExternal("https://claude.ai/new"));
    on('[data-a="read"]', () => { err.textContent = ""; try { aplicarResposta(w.querySelector("#blocoAnswer").value); renderEdit(); } catch (x) { err.textContent = x.message; } });
    w.querySelectorAll(".brow").forEach((row) => {
      const i = +row.dataset.i;
      row.querySelectorAll("input[data-k]").forEach((inp) => (inp.onchange = () => {
        const bl = v.blocos[i], k = inp.dataset.k;
        if (k === "on") bl.on = inp.checked;
        else if (k === "t") { const t = B.parseTime(inp.value); if (t == null) { inp.value = B.fmtTime(bl.t); return; } bl.t = t; v.blocos.sort((a, c) => a.t - c.t); saveVideo(); renderEdit(); return; }
        else bl[k] = inp.value;
        saveVideo(); preview(i);
      }));
    });
    w.querySelectorAll('[data-a="ver"]').forEach((x) => (x.onclick = () => { preview(+x.dataset.i); if (S.bridge.connected) seekPremiere(v.blocos[+x.dataset.i].t, v.blocoSeq); }));
    on('[data-a="add"]', () => { const last = v.blocos[v.blocos.length - 1]; v.blocos.push({ t: last ? last.t + 60 : 30, nome: `Bloco *${v.blocos.length + 1}*`, frase: "", on: true, dur: last ? last.dur : DEF.dur }); saveVideo(); renderEdit(); });
    const dur = w.querySelector('[data-a="dur"]'); if (dur) dur.onchange = () => { const d = Math.max(1.5, Math.min(10, +dur.value || DEF.dur)); v.blocos.forEach((bl) => (bl.dur = d)); saveVideo(); };
    on('[data-a="gen"]', async () => {
      if (S.busy) return; S.busy = true; err.textContent = "";
      try { await gerarEColocar(); v.done.blocos = true; saveVideo(); if (window.Ponte) Ponte.etapa("blocos", true); }
      catch (x) { err.textContent = x.message; log("✖ " + x.message); }
      S.busy = false; progress(null); renderEdit();
    });
    const pick = (k) => async () => { const [f] = await openFiles([{ name: "Fonte", extensions: ["ttf", "otf"] }]); if (f) { pref.set(k, f); renderEdit(); } };
    on('[data-a="ft"]', pick("fonteTitulo")); on('[data-a="ff"]', pick("fonteFrase"));
    if (v.blocos && v.blocos.length) preview(0);
  }

  // prévia do quadro "parado" do insert no próprio app
  async function preview(i) {
    const cv = document.querySelector(".bprev"); const bl = S.v.blocos && S.v.blocos[i];
    if (!cv || !bl) return;
    const f0 = fontes();
    const fam = { titulo: await carregarFonte(f0.titulo, "AE Titulo", "Bebas"), frase: await carregarFonte(f0.frase, "AE Frase", "Jakarta") };
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#1c1b1f"; ctx.fillRect(0, 0, cv.width, cv.height);
    const tmp = document.createElement("canvas"); tmp.width = cv.width; tmp.height = cv.height;
    quadro(tmp.getContext("2d"), cv.width, cv.height, 1.2, 3.5, bl, fam);
    ctx.drawImage(tmp, 0, 0);
  }

  window.Blocos = { run, body, aplicarResposta, gerarEColocar, renderInsert, quadro, fontes };
})();
