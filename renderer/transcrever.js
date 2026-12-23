// Transcrição com UMA fonte só: o programa exporta a voz já montada da timeline, você transcreve
// exatamente esse arquivo (TurboScribe) e importa o .srt dele. Texto e áudio batem 100%.
// Também confere se a transcrição bate com o áudio. Carregado depois do app.js.
(() => {
  const { shell } = require("electron");
  const { parseSubtitles } = core("transcript.js");

  const fonte = () => (S.v && S.v.settings.fonte) || pref.get("fonte", process.env.AUTOEDIT_SELFTEST ? "pasta" : "turboscribe");
  const vozMp3 = (v) => path.join(v.dir, `${v.name} - voz para transcrever.mp3`.replace(/[\\/:*?"<>|]/g, "-"));
  // assinatura da voz montada: muda se a timeline mudar (clipes, cortes, ordem)
  const assinatura = (seq) => seq.voice.map((i) => [path.basename(i.path), i.start.toFixed(2), i.end.toFixed(2), i.in.toFixed(2)].join(":")).join("|");

  async function garantirVoz(v) {
    if (v.source === "premiere" && S.bridge.connected) {
      let seq = null;
      try { seq = await bridge("getActiveSequence", {}, 30000); } catch (_) {}
      if (seq && seq.name !== v.seq.name && !/ - AutoEdit( v\d+)?$/.test(seq.name)) {
        // foi assim que um projeto antigo de 22 min "engoliu" a gravação nova de 12 min
        throw new Error(`A sequência aberta no Premiere é "${seq.name}", mas este projeto é da "${v.seq.name}". Abra a "${v.seq.name}" no Premiere, ou clique em "+ Novo vídeo" para começar um projeto com a sequência nova.`);
      }
      if (seq && seq.name === v.seq.name) v.seq = seq;
    }
    const sig = assinatura(v.seq);
    if (v.voiceSig && v.voiceSig !== sig && v.words) {
      log("A timeline mudou desde a última transcrição (clipes, ordem ou cortes): a transcrição antiga foi descartada.");
      v.words = null; v.phrases = []; v.done.entender = v.done.decupar = v.done.montagem = v.done.legendas = false;
    }
    if (!v.voice || v.voiceSig !== sig || !fs.existsSync(v.voice.voice)) {
      progress(0.05, "Juntando a voz da sequência");
      v.voice = await media.renderVoiceTrack(v.seq.voice, path.join(v.dir, "cache"), (f) => progress(0.05 + f * 0.5, "Juntando a voz da sequência"));
      v.voiceSig = sig; S.env = null;
    }
    return sig;
  }

  async function exportarVoz() {
    const v = S.v;
    const sig = await garantirVoz(v);
    const out = vozMp3(v);
    progress(0.6, "Gravando o mp3");
    await media.runFfmpeg(["-i", v.voice.voice, "-ac", "1", "-b:a", "128k", out]);
    v.vozExport = { path: out, sig, at: Date.now() };
    // o .srt antigo não vale para uma voz nova
    if (v.srtVoz && v.srtVoz.sig !== sig) v.srtVoz = null;
    saveVideo(); progress(null);
    log(`Voz exportada: ${path.basename(out)} (${fmt(v.voice.duration)}). Mande ESTE arquivo pro TurboScribe e importe o .srt dele.`);
    shell.showItemInFolder(out);
    return out;
  }

  async function importarSrt(file) {
    const v = S.v;
    if (!v.vozExport) throw new Error("Exporte a voz primeiro (passo 1) e transcreva esse arquivo.");
    const raw = parseSubtitles(fs.readFileSync(file, "utf8"));
    if (!raw.length) throw new Error("Esse .srt está vazio ou não é uma legenda.");
    const fim = raw[raw.length - 1].end;
    if (fim > v.voice.duration + 15) throw new Error(`Esse .srt tem ${fmt(fim)}, mas a voz exportada tem ${fmt(v.voice.duration)}. Ele é de outro áudio.`);
    v.srtVoz = { path: file, sig: v.vozExport.sig, at: Date.now() };
    v.words = null; v.done.entender = false;
    saveVideo();
  }

  // palavras do .srt da voz exportada: já estão no tempo da sequência (a voz começa no 0 da timeline)
  function palavrasDoSrt(v) {
    if (!v.srtVoz || !fs.existsSync(v.srtVoz.path)) return null;
    if (v.srtVoz.sig !== v.voiceSig) throw new Error("A timeline mudou depois que você exportou a voz. Exporte a voz de novo e transcreva o arquivo novo.");
    return parseSubtitles(fs.readFileSync(v.srtVoz.path, "utf8"));
  }

  // Confere texto x áudio: com o texto no lugar certo, quase nenhuma palavra cai dentro de um silêncio
  // longo (≥ 0,8 s). Texto de outro áudio, deslocado ou em outra ordem joga ~20% das palavras no silêncio.
  function conferir(words, env) {
    if (!env || !words.length) return null;
    const hop = env.hop, db = env.db, thr = env.voiceDb - 25;
    const sil = [];
    let s0 = null;
    for (let i = 0; i <= db.length; i++) {
      const quiet = i < db.length && db[i] < thr;
      if (quiet) { if (s0 == null) s0 = i; }
      else { if (s0 != null && (i - s0) * hop >= 0.8) sil.push([s0 * hop + 0.2, i * hop - 0.2]); s0 = null; }
    }
    let k = 0, dentro = 0;
    for (const w of words) {
      const m = (w.start + w.end) / 2;
      while (k < sil.length && sil[k][1] < m) k++;
      if (k < sil.length && m > sil[k][0] && m < sil[k][1]) dentro++;
    }
    const noSilencio = Math.round((dentro / words.length) * 1000) / 10;
    // Texto de outro áudio / fora de ordem dá ~20%. O Whisper, com o tempo de palavra meio aproximado,
    // fica em uns 5–10% mesmo estando certo. Então: < 12% ok, 12–16% atenção, > 16% não bate.
    const nivel = noSilencio < 12 ? "ok" : noSilencio <= 16 ? "atencao" : "ruim";
    return { noSilencio, nivel, ok: nivel !== "ruim" };
  }

  function body(b) {
    const v = S.v;
    const t = document.createElement("div");
    t.className = "regtabs";
    t.innerHTML = `<button data-f="turboscribe" class="${fonte() === "turboscribe" ? "on" : ""}">TurboScribe</button><button data-f="whisper" class="${fonte() === "whisper" ? "on" : ""}">Whisper no PC</button>`;
    t.querySelectorAll("button").forEach((x) => (x.onclick = () => { if (S.busy) return; v.settings.fonte = x.dataset.f; pref.set("fonte", x.dataset.f); saveVideo(); renderEdit(); }));
    b.append(t);
    if (fonte() === "turboscribe") {
      const ex = v.vozExport, sr = v.srtVoz;
      const w = document.createElement("div");
      w.className = "pubflow";
      w.innerHTML = `
        <div class="pstep"><div class="pnum">1</div><div class="grow">
          <h3>Exporte a voz</h3>
          <p class="muted">O programa junta a voz da timeline do jeito que está (ordem e cortes) num mp3. Transcreva <b>exatamente esse arquivo</b>.</p>
          <div class="prow"><button class="btn pink" data-a="exp">${ex ? "Exportar de novo" : "Exportar voz"}</button>${ex ? `<button class="btn" data-a="show">Mostrar o arquivo</button>` : ""}<button class="btn" data-a="ts">Abrir o TurboScribe</button></div>
          ${ex ? `<div class="muted small">✔ ${esc(path.basename(ex.path))}</div>` : ""}
        </div></div>
        <div class="pstep"><div class="pnum">2</div><div class="grow">
          <h3>Importe o .srt dessa voz</h3>
          <p class="muted">No TurboScribe, exporte como SRT e escolha o arquivo aqui.</p>
          <div class="prow"><button class="btn pink" data-a="imp" ${ex ? "" : "disabled"}>Escolher .srt</button>${sr ? `<span class="muted small">✔ ${esc(path.basename(sr.path))}</span>` : ""}<span class="grow"></span><span class="perr" role="alert"></span></div>
        </div></div>`;
      b.append(w);
      const err = w.querySelector(".perr");
      const guard = (fn) => async () => { if (S.busy) return; S.busy = true; err.textContent = ""; try { await fn(); } catch (e) { err.textContent = e.message; log("✖ " + e.message); } finally { S.busy = false; progress(null); renderEdit(); } };
      w.querySelector('[data-a="exp"]').onclick = guard(exportarVoz);
      if (ex) w.querySelector('[data-a="show"]').onclick = () => shell.showItemInFolder(ex.path);
      w.querySelector('[data-a="ts"]').onclick = () => shell.openExternal("https://turboscribe.ai/");
      w.querySelector('[data-a="imp"]').onclick = async () => {
        const [f] = await openFiles([{ name: "Legenda", extensions: ["srt", "vtt"] }]);
        if (!f) return;
        try { await importarSrt(f); renderEdit(); await runStep(0); } catch (e) { err.textContent = e.message; }
      };
    }
    if (fonte() === "whisper") {
      const r = document.createElement("label");
      r.className = "opt";
      const antigo = pref.get("whisperModo", "normal") === "palavra";
      r.innerHTML = `<div class="txt">Modo antigo do Whisper<div class="sub">Palavra por palavra (como até a 3.4). Erra e pula mais palavras; use só se o normal der problema.</div></div><input type="checkbox" ${antigo ? "checked" : ""}>`;
      r.querySelector("input").onchange = (e) => { pref.set("whisperModo", e.target.checked ? "palavra" : "normal"); log(e.target.checked ? "Whisper no modo antigo (palavra por palavra)." : "Whisper no modo normal."); };
      b.append(r);
    }
    if (v.sync && v.words && v.sync.nivel === "ruim") {
      b.insertAdjacentHTML("beforeend", `<div class="capwarn">⚠ O texto não bate com o áudio: ${v.sync.noSilencio}% das palavras caem em silêncio. Parece texto de outro áudio ou em outra ordem. Não decupe assim: ${fonte() === "turboscribe" ? "exporte a voz de novo, transcreva esse arquivo e importe o .srt novo." : "rode o Entender de novo."}</div>`);
    } else if (v.sync && v.words && v.sync.nivel === "atencao") {
      b.insertAdjacentHTML("beforeend", `<div class="muted small">Atenção: ${v.sync.noSilencio}% das palavras caem em silêncio. Pode ser só o tempo aproximado das palavras; dá uma conferida nos cortes.</div>`);
    }
  }

  window.Transcrever = { fonte, body, exportarVoz, importarSrt, palavrasDoSrt, garantirVoz, conferir };
})();
