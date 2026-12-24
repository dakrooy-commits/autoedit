// Autoteste da ponte com o Estúdio (roda dentro do Electron, com o Premiere falso e DAKROOY_PONTE temporário).
// Uso: ver test/README-ponte ou o comando no relatório; grava o resultado em $PONTE_OUT (padrão /tmp/ponte-selftest/out.txt).
const fs = require("fs"), path = require("path");
const { ipcRenderer } = require("electron");
module.exports = async (S, api, log) => {
  const out = [];
  const ok = (c, m) => { out.push((c ? "✔ " : "✘ ") + m); if (!c) throw new Error(m); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, ms = 6000) => { for (let t = 0; t < ms; t += 100) { if (await f()) return true; await wait(100); } return false; };
  const DIR = process.env.DAKROOY_PONTE;
  const OUT = process.env.PONTE_OUT || "/tmp/ponte-selftest/out.txt";
  const SHOTS = process.env.PONTE_SHOTS || "/home/claude/out";
  const shot = (n) => ipcRenderer.invoke("test:capture", path.join(SHOTS, n));
  const writeJson = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + ".tmp", JSON.stringify(o)); fs.renameSync(f + ".tmp", f); };
  const pedir = (acao, dados) => writeJson(path.join(DIR, "pedidos", `${Date.now()}-autoedit.json`), { para: "autoedit", acao, dados });
  const autoedit = () => JSON.parse(fs.readFileSync(path.join(DIR, "autoedit.json"), "utf8"));
  const $ = (id) => document.getElementById(id);
  try {
    ok(DIR && DIR.startsWith("/tmp/"), "pasta da ponte temporária: " + DIR);
    for (let i = 0; i < 40 && !(S.bridge.connected && S.bridge.info && S.bridge.info.sequence); i++) await wait(250);
    ok(S.bridge.connected, "Premiere conectado");
    ok(await until(() => fs.existsSync(path.join(DIR, "autoedit.json"))), "autoedit.json criado ao abrir");
    ok(autoedit().app === "autoedit" && /^3\.\d+\.\d+$/.test(autoedit().version) && !!autoedit().exe, "autoedit.json com versão 3.1.0 e exe");

    // o Estúdio publica os posts
    const ROTEIRO = "Na época da escola eu contava os dias pras férias chegarem.\nHoje eu faço diferente.";
    writeJson(path.join(DIR, "estudio.json"), { app: "estudio", version: "2.2.0", updatedAt: new Date().toISOString(), exe: "/nao/existe/estudio", posts: [
      { id: "p-ferias", title: "Minhas férias mudaram", format: "longo", stage: "fazendo", date: "2026-12-27T21:00:00.000Z", roteiro: ROTEIRO, tema: "vlog" },
      { id: "p-setup", title: "Meu setup novo", format: "longo", stage: "fazendo", roteiro: "", tema: "setup" },
      { id: "p-agendado", title: "Já está agendado", format: "longo", stage: "agendado", date: "2026-12-24T21:00:00.000Z", roteiro: "x" },
      { id: "p-velho", title: "Vídeo antigo", format: "short", stage: "publicado", roteiro: "" },
    ] });
    await Ponte.atualizar();
    api.showPage("pHome");
    await wait(300);
    const home = $("ponteHome").textContent;
    ok(home.includes("Minhas férias mudaram") && home.includes("Meu setup novo") && !home.includes("Já está agendado"), "Início mostra os posts em Fazendo sem vídeo");
    ok(!$("ponteConn").classList.contains("hidden") && /Estúdio aberto/.test($("ponteConnText").textContent), "lateral mostra Estúdio aberto");
    await shot("ponte-autoedit-inicio.png");

    // Começar edição a partir do post
    const post = Ponte._P.st.estudio.posts.find((p) => p.id === "p-ferias");
    await Ponte.comecar(post);
    ok(S.v && S.v.postId === "p-ferias" && $("pEdit").classList.contains("active"), "Começar edição cria o vídeo ligado ao post");
    ok(fs.readFileSync(path.join(S.v.dir, "roteiro.txt"), "utf8") === ROTEIRO, "roteiro.txt na pasta do vídeo");
    ok(JSON.parse(fs.readFileSync(path.join(S.v.dir, "estado.json"), "utf8")).postId === "p-ferias", "postId salvo no estado.json");
    ok(await until(() => autoedit().videos.some((v) => v.postId === "p-ferias")), "autoedit.json já tem o vídeo ligado");
    ok($("ponteSel") && $("ponteSel").value === "p-ferias", "Editar mostra o Post do Estúdio escolhido");
    api.showPage("pHome"); await wait(200);
    ok(!$("ponteHome").textContent.includes("Minhas férias mudaram"), "o post ligado sai da lista do Início");

    // as etapas, com a publicação falsa
    window.fetch = async () => ({ ok: true, text: async () => JSON.stringify({ content: [{ type: "text", text: JSON.stringify({
      capitulos: [{ tempo: "0:00", titulo: "As férias" }, { tempo: "2:10", titulo: "Two Hours Project" }, { tempo: "5:00", titulo: "As 3 regras" }],
      titulos: ["Eu mudei minhas férias", "O desafio das 2 horas", "Parei de desperdiçar as férias"], descricao: "Neste vídeo eu conto...", tags: ["férias"] }) }] }) });
    localStorage.setItem("ae.apiKey", "sk-ant-teste");
    S.v.settings.bgOn = false;
    const KEYS = ["entender", "decupar", "montagem", "blocos", "legendas", "publicacao"];
    for (let i = 0; i < KEYS.length; i++) {
      if (KEYS[i] === "blocos") { S.v.done.blocos = true; api.saveVideo(); } // inserts têm autoteste próprio
      else ok(await api.runStep(i), `etapa ${i + 1}`);
      if (KEYS[i] === "publicacao") { // publicação pelo caminho padrão: copiar o prompt e colar a resposta do Claude
        S.step = 5; api.renderEdit(); await new Promise((r) => setTimeout(r, 300));
        const ta = document.querySelector("#pubAnswer");
        ok(!!ta, "  caixa para colar a resposta");
        ta.value = "```json\n" + JSON.stringify({ capitulos: [{ tempo: "0:00", titulo: "As férias" }, { tempo: "2:10", titulo: "Two Hours Project" }, { tempo: "5:00", titulo: "As 3 regras" }],
          titulos: ["Eu mudei minhas férias", "O desafio das 2 horas", "Parei de desperdiçar as férias"], descricao: "Neste vídeo eu conto...", tags: ["férias"] }) + "\n```";
        document.querySelector('.pubflow [data-a="read"]').click();
      }
      const k = KEYS[i];
      ok(await until(() => { const v = autoedit().videos.find((x) => x.postId === "p-ferias"); return v && v.steps[k] === "feito"; }, 3000), `  progresso de "${k}" chegou no autoedit.json`);
    }
    const v = autoedit().videos.find((x) => x.postId === "p-ferias");
    ok(v.progress === 1 && v.durationFinal > 60 && v.publicacao && v.publicacao.capitulos.startsWith("0:00 As férias"), `vídeo pronto: ${v.progress * 100}% · ${v.durationFinal}s · capítulos em texto`);
    const ped = fs.readdirSync(path.join(DIR, "pedidos")).filter((n) => n.endsWith("-estudio.json")).map((n) => JSON.parse(fs.readFileSync(path.join(DIR, "pedidos", n), "utf8")));
    const at = ped.find((p) => p.acao === "atualizarPost");
    ok(at && at.dados.postId === "p-ferias" && at.dados.titulo === "Eu mudei minhas férias" && at.dados.titulos.length === 3 && at.dados.descricao && /2:10 Two Hours Project/.test(at.dados.capitulos), "Publicação vira pedido atualizarPost para o Estúdio");

    // erro numa etapa aparece como "erro"
    const bridgeWas = S.bridge.connected;
    const vv = S.v; const keepMontage = vv.montage; vv.montage = null;
    ok(!(await api.runStep(4)), "legendas sem montagem falha (de propósito)");
    ok(await until(() => autoedit().videos.find((x) => x.postId === "p-ferias").steps.legendas === "feito"), "  (a etapa feita antes continua feita)");
    vv.montage = keepMontage; vv.done.legendas = false; api.saveVideo();
    ok(await until(() => autoedit().videos.find((x) => x.postId === "p-ferias").steps.legendas === "erro"), "etapa com erro vira \"erro\" no autoedit.json");
    ok(await api.runStep(4) && await until(() => autoedit().videos.find((x) => x.postId === "p-ferias").steps.legendas === "feito"), "refazer a etapa limpa o erro");
    void bridgeWas;

    // o Estúdio pede para abrir um post que já tem vídeo
    api.showPage("pHome"); await wait(100);
    pedir("abrirPost", { postId: "p-ferias", title: "Minhas férias mudaram", roteiro: ROTEIRO + "\nFim." });
    ok(await until(() => $("pEdit").classList.contains("active") && S.v.postId === "p-ferias", 5000), "abrirPost de post com vídeo abre o Editar nele");
    ok(fs.readFileSync(path.join(S.v.dir, "roteiro.txt"), "utf8").endsWith("Fim."), "abrirPost atualiza o roteiro.txt");
    ok(!fs.readdirSync(path.join(DIR, "pedidos")).some((n) => n.endsWith("-autoedit.json")), "pedido apagado depois de lido");
    await wait(200);
    await shot("ponte-autoedit-editar.png");

    // e um post sem vídeo
    pedir("abrirPost", { postId: "p-setup", title: "Meu setup novo", roteiro: "" });
    ok(await until(() => $("pHome").classList.contains("active") && /Meu setup novo/.test($("heroSub").textContent), 5000), "abrirPost de post sem vídeo chama para começar no Início");
    ok(/Começar com/.test($("heroBtn").textContent), "botão do herói: " + $("heroBtn").textContent);
    await wait(200);
    await shot("ponte-autoedit-pedido.png");

    // trocar para Nenhum desliga
    api.showPage("pEdit"); await wait(100);
    const sel = $("ponteSel"); sel.value = ""; sel.onchange({ target: sel });
    ok(S.v.postId === null && await until(() => !autoedit().videos.some((x) => x.postId === "p-ferias")), "escolher Nenhum desliga o vídeo do post");
    sel.value = "p-ferias"; $("ponteSel").onchange({ target: { value: "p-ferias" } });
    ok(S.v.postId === "p-ferias", "e ligar de novo");
    log("AUTOTESTE PONTE OK\n" + out.join("\n"));
  } catch (e) {
    log("AUTOTESTE PONTE FALHOU\n" + out.join("\n") + "\n" + e.stack);
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, document.getElementById("log").textContent);
};
