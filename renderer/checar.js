// "Checar tudo": lista do que precisa estar pronto pra editar, com ✔/✖ e como resolver.
// Fica no topo dos Ajustes. Carregado depois do app.js.
(() => {
  const os = require("os");
  const { spawn } = require("child_process");
  const GB = 2 ** 30;
  const human = (b) => (b >= GB ? `${(b / GB).toFixed(1).replace(".", ",")} GB` : `${Math.max(1, Math.round(b / 2 ** 20))} MB`);

  function run(cmd, args, ms = 5000) {
    return new Promise((resolve) => {
      let out = "", done = false;
      let p;
      try { p = spawn(cmd, args, { windowsHide: true }); } catch (e) { return resolve({ code: -1, out: e.message }); }
      const end = (code) => { if (!done) { done = true; clearTimeout(t); resolve({ code, out }); } };
      const t = setTimeout(() => { try { p.kill(); } catch (_) {} end(-2); }, ms);
      p.stdout && p.stdout.on("data", (d) => (out += d));
      p.stderr && p.stderr.on("data", (d) => (out += d));
      p.on("error", (e) => { out += e.message; end(-1); });
      p.on("close", end);
    });
  }
  const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

  function expectedPlugin() {
    try { return JSON.parse(fs.readFileSync(path.join(S.paths.documents, "AutoEdit", "plugin-ponte", "manifest.json"), "utf8")).version; } catch (_) { return null; }
  }
  const vcmp = (a, b) => { const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
  const goWhisper = { label: "Ir pro Whisper", fn: () => { const c = document.getElementById("whisperBox"); if (c) c.scrollIntoView({ behavior: "smooth", block: "center" }); } };

  const CHECKS = [
    { id: "premiere", title: "Premiere conectado", async run() {
      try { await ipcRenderer.invoke("plugin:prepare"); } catch (_) {}
      const want = expectedPlugin();
      if (!S.bridge.connected) return { st: "err", detail: "O AutoEdit não está falando com o Premiere.", fix: "Abra o Premiere e, no UXP Developer Tool, clique em ••• → Load no AutoEdit Ponte (passo a passo logo abaixo)." };
      const info = S.bridge.info || {};
      const have = info.plugin;
      if (want && have && vcmp(have, want) < 0) return { st: "warn", detail: `Plugin ${have}, mas este AutoEdit traz o ${want}.`, fix: "No UXP Developer Tool clique em ••• → Reload (ou Unload e Load) no AutoEdit Ponte." };
      return { st: "ok", detail: `Plugin ${have || "?"}${S.bridge.mode === "pasta" ? " · pela pasta (plano B)" : ""}${info.project ? " · " + info.project.replace(/\.prproj$/i, "") : ""}` };
    } },
    { id: "sequencia", title: "Sequência ativa com a voz", async run() {
      if (!S.bridge.connected) return { st: "err", detail: "Precisa do Premiere conectado.", fix: "Resolva o item de cima primeiro." };
      let seq;
      try { seq = await bridge("getActiveSequence", {}, 30000); }
      catch (e) { return { st: "err", detail: e.message, fix: "No Premiere, abra a sequência com a gravação bruta (clique na timeline dela) e cheque de novo." }; }
      if (!seq.voice || !seq.voice.length) return { st: "err", detail: `"${seq.name}" não tem áudio de voz.`, fix: "Coloque a gravação numa trilha de áudio (A1, A2…) dessa sequência." };
      return { st: "ok", detail: `"${seq.name}" · voz na A${seq.voiceTrack || "?"} · ${seq.voice.length} clipe(s) · ${fmt(seq.duration || 0)}` };
    } },
    { id: "whisper", title: "Whisper (transcrição)", async run() {
      const w = new Whisper(path.join(S.paths.userData, "whisper"));
      const st = w.status();
      const model = pref.get("whisperModel", "large-v3-turbo");
      const m = st.models[model];
      let gpu = null;
      if (process.platform === "win32" || process.env.AUTOEDIT_NVSMI) {
        const r = await run(process.env.AUTOEDIT_NVSMI || "nvidia-smi", ["-L"], 4000);
        if (r.code === 0) gpu = (/GPU \d+: ([^(\n]+)/.exec(r.out) || [])[1];
      }
      const eng = st.engines.cuda.installed ? "motor da placa NVIDIA (CUDA)" : st.engines.cpu.installed ? "motor de CPU" : null;
      const gpuTxt = gpu ? ` · placa: ${gpu.trim()}` : process.platform === "win32" ? " · sem placa NVIDIA: vai pela CPU (mais lento)" : "";
      if (!eng && !m.installed) return { st: "warn", detail: `Motor e modelo ${model} ainda não baixados${gpuTxt}.`, fix: "Baixa sozinho no primeiro vídeo (~2 GB), ou baixe agora em Transcrição, aqui embaixo. Se usar o .srt do TurboScribe, nem precisa.", action: goWhisper };
      if (!eng) return { st: "warn", detail: `Modelo ${model} pronto, falta o motor${gpuTxt}.`, fix: "Baixe agora em Transcrição, aqui embaixo.", action: goWhisper };
      if (!m.installed) return { st: "warn", detail: `${eng} pronto, falta o modelo ${model}${gpuTxt}.`, fix: "Baixe agora em Transcrição, aqui embaixo.", action: goWhisper };
      if (!st.engines.cuda.installed && gpu) return { st: "warn", detail: `Só o motor de CPU está instalado, mas tem placa NVIDIA (${gpu.trim()}).`, fix: "Baixe o motor da placa em Transcrição: fica muito mais rápido.", action: goWhisper };
      return { st: "ok", detail: `${eng} + modelo ${model} (${human(m.bytes)})${gpuTxt}` };
    } },
    { id: "ffmpeg", title: "ffmpeg (áudio e vídeo)", async run() {
      const bin = media.ffmpegPath();
      if (path.isAbsolute(bin) && !fs.existsSync(bin)) return { st: "err", detail: "O ffmpeg sumiu da pasta do programa.", fix: "Extraia o AutoEdit de novo do .zip (o antivírus pode ter apagado o ffmpeg.exe)." };
      const r = await run(bin, ["-hide_banner", "-version"], 8000);
      if (r.code !== 0) return { st: "err", detail: "O ffmpeg não rodou: " + (r.out || "código " + r.code).split("\n")[0].slice(0, 120), fix: "Extraia o AutoEdit de novo do .zip e libere o ffmpeg.exe no antivírus." };
      const pr = await run(media.ffprobePath(), ["-version"], 8000);
      if (pr.code !== 0) return { st: "err", detail: "O ffprobe não rodou.", fix: "Extraia o AutoEdit de novo do .zip e libere o ffprobe.exe no antivírus." };
      return { st: "ok", detail: ((/ffmpeg version (\S+)/.exec(r.out) || [])[1] || "ok").slice(0, 40) };
    } },
    { id: "assets", title: "Arquivos da montagem", async run() {
      const a = assets();
      const names = { intro: "Intro", sfx: "Efeito", overlay: "Overlay" };
      const miss = [], seen = [];
      for (const k of ["intro", "sfx", "overlay"]) {
        const custom = !!pref.get("asset." + k, "");
        if (!fs.existsSync(a[k])) miss.push(`${names[k]}: ${baseName(a[k])}${custom ? " (seu arquivo)" : ""}`);
        else seen.push(`${baseName(a[k])}${custom ? " (seu)" : ""}`);
      }
      if (miss.length) return { st: "err", detail: "Não achei: " + miss.join(" · "), fix: "Em Arquivos padrão (aqui embaixo), clique em Trocar e escolha o arquivo, ou em Voltar aos padrões.", action: { label: "Ver arquivos", fn: () => document.getElementById("btnResetAssets").scrollIntoView({ behavior: "smooth", block: "center" }) } };
      return { st: "ok", detail: seen.join(" · ") };
    } },
    { id: "disco", title: "Espaço em disco", async run() {
      const dir = S.paths.documents;
      let free;
      try { const s = fs.statfsSync(dir); free = s.bavail * s.bsize; } catch (e) { return { st: "warn", detail: "Não consegui medir: " + e.message }; }
      const where = process.platform === "win32" ? `no disco ${dir.slice(0, 2)} (Documentos)` : "na pasta Documentos";
      if (free < 3 * GB) return { st: "err", detail: `Só ${human(free)} livres ${where}.`, fix: "Libere espaço: cada vídeo usa uns 500 MB de cache e o Whisper ~2 GB. Apague vídeos antigos em Documentos\\AutoEdit." };
      if (free < 10 * GB) return { st: "warn", detail: `${human(free)} livres ${where}.`, fix: "Dá pra editar, mas está apertado. Apague caches antigos em Documentos\\AutoEdit." };
      return { st: "ok", detail: `${human(free)} livres ${where}` };
    } },
    { id: "pasta", title: "Pasta Documentos\\AutoEdit", async run() {
      const dir = path.join(S.paths.documents, "AutoEdit");
      try {
        fs.mkdirSync(dir, { recursive: true });
        const f = path.join(dir, `.teste-${Date.now()}`);
        fs.writeFileSync(f, "ok");
        fs.unlinkSync(f);
        return { st: "ok", detail: dir, action: { label: "Abrir", fn: () => require("electron").shell.openPath(dir) } };
      } catch (e) {
        return { st: "err", detail: `Não consigo gravar em ${dir} (${e.code || e.message}).`, fix: "Se o Windows estiver com \"Acesso controlado a pastas\" ligado, libere o AutoEdit em Segurança do Windows › Proteção contra ransomware." };
      }
    } },
  ];

  const ICON = { ok: "✔", err: "✖", warn: "!", run: "" };
  let running = false;

  function card() {
    const page = document.getElementById("pSettings");
    let c = document.getElementById("checarCard");
    if (c) return c;
    c = document.createElement("div");
    c.className = "card form checar";
    c.id = "checarCard";
    c.innerHTML = `<div class="chk-head"><div class="grow"><h3>Checar tudo</h3><p class="muted" id="chkSummary">Confere Premiere, Whisper, ffmpeg, arquivos e espaço antes de começar.</p></div><button class="btn sm ghost hidden" id="chkReport">Copiar relatório</button><button class="btn pink" id="btnChecar">Checar tudo</button></div><div class="chk-list" id="chkList"></div>`;
    page.querySelector("h1.title").after(c);
    c.querySelector("#btnChecar").onclick = () => checarTudo();
    c.querySelector("#chkReport").onclick = (e) => window.__fluxo.copyReport(e.currentTarget, null);
    return c;
  }

  async function checarTudo() {
    if (running) return null;
    running = true;
    const c = card();
    const btn = c.querySelector("#btnChecar"), list = c.querySelector("#chkList"), sum = c.querySelector("#chkSummary");
    btn.disabled = true; btn.textContent = "Checando…";
    list.innerHTML = CHECKS.map((k) => `<div class="chk run" data-id="${k.id}"><span class="ico" aria-hidden="true"></span><div class="grow"><div class="t">${esc(k.title)}</div><div class="d muted">checando…</div></div></div>`).join("");
    const results = [];
    for (const k of CHECKS) {
      let r;
      try { r = await withTimeout(k.run(), 40000, "demorou demais pra responder"); }
      catch (e) { r = { st: "err", detail: e.message, fix: "Tente de novo. Se continuar, copie o relatório e mande pro Claude." }; }
      results.push({ ...r, id: k.id, title: k.title });
      const row = list.querySelector(`[data-id="${k.id}"]`);
      row.className = "chk " + r.st;
      row.innerHTML = `<span class="ico" aria-label="${r.st === "ok" ? "ok" : r.st === "warn" ? "atenção" : "erro"}">${ICON[r.st]}</span><div class="grow"><div class="t">${esc(k.title)}</div><div class="d">${esc(r.detail || "")}</div>${r.st !== "ok" && r.fix ? `<div class="fix">${esc(r.fix)}</div>` : ""}</div>${r.action ? `<button class="btn sm">${esc(r.action.label)}</button>` : ""}`;
      if (r.action) row.querySelector("button").onclick = r.action.fn;
    }
    const nErr = results.filter((r) => r.st === "err").length, nWarn = results.filter((r) => r.st === "warn").length;
    sum.innerHTML = nErr ? `<b class="errc">${nErr} ${nErr > 1 ? "coisas" : "coisa"} pra arrumar</b>${nWarn ? ` e ${nWarn} aviso(s)` : ""}. Veja como resolver em cada item.`
      : nWarn ? `<b class="okc">Dá pra editar.</b> ${nWarn} aviso(s) aí embaixo.` : `<b class="okc">Tudo certo! Bora editar.</b>`;
    window.ultimoChecklist = `(${new Date().toLocaleTimeString("pt-BR")})\n` + results.map((r) => `${r.st === "ok" ? "✔" : r.st === "warn" ? "⚠" : "✖"} ${r.title}: ${r.detail || ""}${r.st !== "ok" && r.fix ? ` → ${r.fix}` : ""}`).join("\n");
    log(`Checar tudo: ${results.length - nErr - nWarn} ok, ${nWarn} aviso(s), ${nErr} erro(s).`);
    c.querySelector("#chkReport").classList.remove("hidden");
    btn.disabled = false; btn.textContent = "Checar de novo";
    running = false;
    return results;
  }

  card();
  window.__fluxo = Object.assign(window.__fluxo || {}, { checarTudo });
})();
