// Autoteste das features do "fluxo" (roda dentro do Electron com o Premiere falso).
// Uso: AUTOEDIT_SHOTS=/home/claude/out sh test/run_fluxo.sh test/selftest_fluxo.js
// Resultado em $HOME/selftest_fluxo.txt (o run_fluxo.sh mostra o HOME usado).
const fs = require("fs"), path = require("path"), http = require("http");
const { ipcRenderer } = require("electron");
const { execFileSync } = require("child_process");

module.exports = async (S, api, log) => {
  const out = [];
  const F = window.__fluxo;
  const ok = (c, m) => { out.push((c ? "✔ " : "✘ ") + m); if (!c) throw new Error(m); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 10000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await wait(50); } return false; };
  const shotDir = process.env.AUTOEDIT_SHOTS;
  const shot = async (name) => { if (!shotDir) return; await wait(250); await ipcRenderer.invoke("selftest:shot", path.join(shotDir, `fluxo-${name}.png`)); };
  const fake = () => JSON.parse(fs.readFileSync(process.env.FAKE_PREMIERE_OUT, "utf8"));
  const $ = (s) => document.querySelector(s);
  F.autoConfirm = true;
  localStorage.setItem("ae.apiKey", "sk-ant-segredo-123456");
  try {
    for (let i = 0; i < 40 && !(S.bridge.connected && S.bridge.info && S.bridge.info.sequence); i++) await wait(250);
    ok(S.bridge.connected, "Premiere (falso) conectado");

    // ---------------- 1. Checar tudo
    api.showPage("pSettings");
    let res = await F.checarTudo();
    const by = (id) => res.find((r) => r.id === id);
    ok(by("premiere").st === "ok" && /Plugin \d+\.\d+\.\d+/.test(by("premiere").detail), "checar: Premiere ok com versão do plugin — " + by("premiere").detail);
    ok(by("sequencia").st === "ok" && /A2/.test(by("sequencia").detail), "checar: sequência com voz — " + by("sequencia").detail);
    ok(by("whisper").st === "warn", "checar: Whisper não baixado vira aviso com dica — " + by("whisper").fix);
    ok(by("ffmpeg").st === "ok", "checar: ffmpeg roda — " + by("ffmpeg").detail);
    ok(by("assets").st === "ok", "checar: arquivos da montagem — " + by("assets").detail);
    ok(by("disco").st !== "err" && by("pasta").st === "ok", "checar: disco e pasta gravável");
    ok(document.querySelectorAll("#chkList .chk").length === 7 && /Dá pra editar|Tudo certo/.test($("#chkSummary").textContent), "checar: 7 itens na tela + resumo");
    await shot("checar");
    localStorage.setItem("ae.asset.overlay", "/nao/existe/overlay.png");
    res = await F.checarTudo();
    ok(by("assets").st === "err" && /overlay\.png \(seu arquivo\)/.test(by("assets").detail) && by("assets").fix, "checar: arquivo trocado que sumiu vira ✖ com dica");
    ok(/coisa pra arrumar/.test($("#chkSummary").textContent), "checar: resumo conta o problema");
    await shot("checar-erro");
    localStorage.removeItem("ae.asset.overlay");

    // ---------------- 2. Baixar o Whisper antes (servidor local fazendo papel do GitHub/HuggingFace)
    const tmp = fs.mkdtempSync(path.join(process.env.HOME, "wsrv-"));
    fs.mkdirSync(path.join(tmp, "bin"));
    fs.writeFileSync(path.join(tmp, "bin", "whisper-cli"), "#!/bin/sh\necho fake\n");
    execFileSync("python3", ["-c", "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1],'w');z.write(sys.argv[2],'Release/whisper-cli');z.close()", path.join(tmp, "engine.zip"), path.join(tmp, "bin", "whisper-cli")]);
    const MODEL = Buffer.alloc(6 * 2 ** 20, 7);
    const ENGINE = fs.readFileSync(path.join(tmp, "engine.zip"));
    let slow = 25;
    const srv = http.createServer((req, rq) => {
      const body = req.url === "/engine.zip" ? ENGINE : MODEL;
      const m = /bytes=(\d+)-/.exec(req.headers.range || "");
      const start = m ? Number(m[1]) : 0;
      rq.writeHead(m ? 206 : 200, { "Content-Length": body.length - start });
      let pos = start;
      const tick = () => { if (rq.destroyed) return; if (pos >= body.length) return rq.end(); rq.write(body.subarray(pos, pos + 128 * 1024)); pos += 128 * 1024; setTimeout(tick, slow); };
      tick();
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    const { MODELS, ENGINES } = require(path.join(__dirname, "..", "core", "whisper.js"));
    MODELS.small.url = base + "/model.bin"; MODELS.small.size = MODEL.length;
    ENGINES.cuda.url = base + "/engine.zip";
    localStorage.setItem("ae.whisperModel", "small");
    api.showPage("pSettings");
    ok(/Baixar agora/.test($("#whDownload").textContent), "whisper: botão Baixar agora com o tamanho — " + $("#whDownload").textContent);
    $("#whDownload").click();
    ok(await until(() => F.whisperJob() && /modelo/.test(F.whisperJob().label) && F.whisperJob().got > 1.5 * 2 ** 20), "whisper: motor baixado, modelo baixando");
    await wait(300);
    ok(/MB de .* · \d+% · [\d,]+ MB\/s/.test($(".dlinfo").textContent), "whisper: progresso com bytes, % e velocidade — " + $(".dlinfo").textContent);
    $("#whisperBox").scrollIntoView({ block: "center" });
    await shot("whisper-baixando");
    $("#whCancel").click();
    ok(await until(() => !F.whisperJob()), "whisper: cancelou");
    ok(/Continuar download/.test($("#whDownload").textContent) && /já baixados/.test($("#whisperBox").textContent), "whisper: mostra o que já baixou e oferece Continuar");
    slow = 2;
    $("#whDownload").click();
    ok(await until(() => /Pronto pra transcrever/.test($("#whisperBox").textContent), 20000), "whisper: continuou e terminou");
    ok(/Instalado · 6 MB/.test($("#whisperBox").textContent), "whisper: mostra o tamanho instalado");
    $("#whisperBox").scrollIntoView({ block: "center" });
    await shot("whisper");
    res = await F.checarTudo();
    ok(by("whisper").st === "ok", "checar: Whisper ok depois de baixar — " + by("whisper").detail);
    $('#whisperBox [data-rm="small"]').click();
    ok(await until(() => /Baixar agora/.test(($("#whDownload") || {}).textContent || "")), "whisper: remover modelo");
    srv.close();
    localStorage.setItem("ae.whisperModel", "large-v3-turbo");

    // ---------------- 3. Erro da etapa + relatório
    await api.startFromPremiere();
    S.v.name = "Minhas férias";
    api.showPage("pEdit");
    S.step = 1; api.renderEdit();
    ok((await api.runStep(1)) === false, "erro: Decupar antes de Entender falha");
    ok($(".errbox") && /Faça a etapa 1/.test($(".errbox").textContent) && /Copiar relatório/.test($(".errbox").textContent), "erro: caixa com mensagem e Copiar relatório fica no painel");
    await shot("erro");
    $('.errbox [data-a="copy"]').click();
    await wait(300);
    const rep = F.buildReport(S.lastError);
    ok(/RELATÓRIO DE ERRO · AutoEdit/.test(rep) && /Etapa: Decupar/.test(rep) && /plugin \d+\.\d+\.\d+/.test(rep) && /Faça a etapa 1/.test(rep) && /## Registro/.test(rep), "relatório: versão, etapa, plugin, erro e registro");
    ok(!rep.includes("segredo-123456") && /"apiKey":"\[escondida\]"/.test(rep), "relatório: chave da API escondida");
    ok(F.lastCopied.includes("RELATÓRIO DE ERRO"), "relatório: foi pra área de transferência");
    log("teste de segredo sk-ant-api03-abcdefghij no log");
    ok(!F.buildReport(null).includes("abcdefghij"), "relatório: chave que vazou no registro também some");
    ok(fs.existsSync(path.join(S.v.dir, "log.txt")) && /Decupar: Faça a etapa 1/.test(fs.readFileSync(path.join(S.v.dir, "log.txt"), "utf8")), "log.txt na pasta do vídeo");
    // erro fora do Editar vira aviso flutuante
    api.showPage("pHome");
    alertLog("Não consegui ler a sequência: teste");
    ok($("#toasts .toast") && /Copiar relatório/.test($("#toasts .toast").textContent), "aviso flutuante com Copiar relatório fora do Editar");
    await shot("toast");
    $("#toasts .toast .x").click();
    api.showPage("pEdit");

    // ---------------- 4. Etapas até a montagem
    ok(await api.runStep(0), "1. Entender");
    ok(!$(".errbox"), "erro some quando roda de novo");
    ok(await api.runStep(1), "2. Decupar");
    S.v.settings.bgOn = false;
    ok(await api.runStep(2), "3. Montagem");

    // ---------------- 5. Legendas editáveis
    const nImp = fake().imported.length;
    S.step = 4; api.renderEdit();
    ok(await api.runStep(4), "4. Legendas geradas");
    ok(fake().imported.length === nImp, "legendas: gerar NÃO importa sozinho");
    const L = S.v.captions;
    const n0 = L.length;
    ok(n0 > 300 && document.querySelectorAll(".caps .cap").length === n0, `legendas: lista com ${n0} linhas na tela`);
    const a0 = L[0].text, a1 = L[1].text, end1 = L[1].end;
    ok(F.legendas.merge(0) && L.length === n0 - 1 && L[0].text === `${a0} ${a1}` && L[0].end === end1, "legendas: juntar com a próxima");
    const merged = L[0].text, cut = a0.length;
    ok(F.legendas.split(0, cut) && L[0].text === a0 && L[1].text === a1 && L[0].end === L[1].start && L[0].end > L[0].start, "legendas: dividir no cursor (tempo proporcional)");
    F.legendas.edit(2, "TEXTO EDITADO PELO JOÃO");
    const gone = L[3].text;
    const third = L[3];
    ok(F.legendas.remove(3) && L.length === n0 - 1 && L[3] !== third, "legendas: apagar");
    F.legendas.edit(4, "uma legenda comprida demais que passa do limite de letras");
    window.__fluxo.legendasDraw();
    ok($('.cap[data-i="4"]').classList.contains("bad") && /com problema/.test($(".capstat").textContent), "legendas: avisa quando passa de 32 letras");
    // pela tela: Enter divide no cursor, botão apagar
    const inp = $('.cap[data-i="5"] .ctx');
    const before5 = L[5].text, sp = before5.indexOf(" ");
    inp.focus(); inp.setSelectionRange(sp, sp);
    inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    ok(L[5].text === before5.slice(0, sp) && L[6].text === before5.slice(sp + 1), "legendas: Enter divide no cursor (pela tela)");
    const undoLen = L.length;
    $(".captools [data-op=undo]").click();
    ok(S.v.captions.length === undoLen - 1 && S.v.captions[5].text === before5, "legendas: desfazer");
    $('.cap[data-i="6"] [data-op="del"]').click();
    ok(S.v.captions.length === undoLen - 2, "legendas: botão apagar (pela tela)");
    await shot("legendas");
    $(".captools [data-op=onlybad]").click();
    ok(document.querySelectorAll(".caps .cap").length === S.v.captions.filter((c) => c.text.length > 32 || !c.text.trim()).length, "legendas: filtro só as com problema");
    await shot("legendas-problemas");
    $(".captools [data-op=all]").click();
    // persistência
    api.saveVideo();
    const dir = S.v.dir, snap = JSON.stringify(S.v.captions);
    api.loadVideo(dir);
    ok(JSON.stringify(S.v.captions) === snap && S.v.captionsEdited, "legendas: edições salvas no estado do vídeo (reabrir mantém)");
    S.step = 4; api.renderEdit();
    $(".captools [data-op=import]").click();
    ok(await until(() => fake().imported.length > nImp), "legendas: Importar no Premiere");
    const srtPath = fake().imported.filter((p) => p.endsWith(".srt")).pop();
    const srt = fs.readFileSync(srtPath, "utf8");
    ok(srt.includes("TEXTO EDITADO PELO JOÃO") && srt.includes("uma legenda comprida demais") && srt.split(/\r\n\r\n/).every((b) => !b.endsWith("\r\n" + gone) || L.some((c) => c.text === gone)), "legendas: SRT importado tem as edições");
    const blocks = srt.trim().split(/\r\n\r\n/);
    ok(blocks.length === S.v.captions.filter((c) => c.text.trim()).length, `legendas: SRT com ${blocks.length} legendas, igual à lista`);
    ok(await until(() => /Importado às/.test(($(".capfoot") || {}).textContent || "")), "legendas: mostra que importou");
    F.legendas.edit(0, L[0].text + "!");
    S.v = S.v; window.__fluxo.legendasDraw();
    ok(/editou depois de importar/.test($(".capfoot").textContent), "legendas: avisa quando editou depois de importar");
    await shot("legendas-importado");

    // ---------------- 6. Publicação por prompt
    S.step = 5; api.renderEdit();
    ok(/Copiar prompt/.test($("#stepRun").textContent), "publicação: botão da etapa é Copiar prompt (API desligada)");
    ok(await api.runStep(5) && !S.v.done.publicacao, "publicação: copiar prompt não marca como pronto ainda");
    const prompt = F.lastCopied;
    ok(/Roteiro final/.test(prompt) && /\[0:0\d\]/.test(prompt) && /"capitulos"/.test(prompt) && /dakrooy/.test(prompt), `publicação: prompt copiado (${prompt.length} caracteres)`);
    await shot("publicacao-prompt");
    const answer = `Perfeito! Segue:\n\n\`\`\`json\n{\n  "titulos": ["Eu mudei minhas férias", "O desafio das 2 horas",],\n  "descricao": "Nesse vídeo eu conto como parei de desperdiçar as férias.\\n\\nComenta aí qual seria o seu projeto!",\n  "capitulos": [{"tempo":"0:05","titulo":"As férias"},{"tempo":"0:09","titulo":"Colado"},{"tempo":"2:10","titulo":"Two Hours Project"},{"tempo":"5:00","titulo":"As 3 regras"}],\n  "tags": ["férias","produtividade"]\n}\n\`\`\`\nQualquer coisa me fala!`;
    const ta = $("#pubAnswer");
    ta.value = answer;
    $('.pubflow [data-a="read"]').click();
    ok(S.v.done.publicacao && S.v.publish.capitulos.map((c) => c.tempo).join(",") === "0:00,2:10,5:00", "publicação: resposta bagunçada lida e capítulos consertados — " + S.v.publish.capitulos.map((c) => c.tempo).join(","));
    ok(document.querySelectorAll(".pubtitle").length === 2 && /0:00 As férias/.test($("#pubDescP").value) && $(".pavisos"), "publicação: títulos, descrição com capítulos e avisos na tela");
    await shot("publicacao");
    ta.value = "";
    api.loadVideo(S.v.dir); S.step = 5; api.renderEdit();
    ok($("#pubAnswer").value.includes("Two Hours") && document.querySelectorAll(".pubtitle").length === 2, "publicação: reabrir mantém resposta e resultado");
    $("#pubAnswer").value = "sei lá";
    $('.pubflow [data-a="read"]').click();
    ok(/Não achei o JSON/.test($(".perr").textContent), "publicação: resposta sem JSON dá erro claro");
    localStorage.setItem("ae.pubApi", "1"); api.renderEdit();
    ok(/Gerar/.test($("#stepRun").textContent) && $(".adv input.toggle:checked"), "publicação: Avançado liga o caminho pela API");
    localStorage.setItem("ae.pubApi", "0"); api.renderEdit();

    // ---------------- 7. Ocupado: não troca de vídeo no meio de uma etapa
    S.busy = true;
    const vBefore = S.v;
    await api.startFromPremiere();
    ok(S.v === vBefore, "ocupado: Novo vídeo espera a etapa terminar");
    S.busy = false;

    api.showPage("pSettings"); await F.checarTudo(); await shot("ajustes");
    log("AUTOTESTE FLUXO OK\n" + out.join("\n"));
  } catch (e) {
    log("AUTOTESTE FLUXO FALHOU\n" + out.join("\n") + "\n" + e.stack);
  }
  fs.writeFileSync(path.join(process.env.HOME, "selftest_fluxo.txt"), document.getElementById("log").textContent);
  setTimeout(() => window.close(), 300);
};
