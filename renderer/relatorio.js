// Relatório de erro: registro global (anel), log.txt por vídeo e o texto pra colar no Claude.
// Carregado depois do app.js (usa S, hooks, log, $, esc, pref, STEPS, STEP_KEYS).
// Tudo dentro de um bloco próprio para não colidir com nomes de outros arquivos.
(() => {
const RING_MAX = 600;
const ring = [];
let logFileDir = null;

function ringPush(msg) {
  const now = new Date();
  const line = `[${now.toLocaleTimeString("pt-BR")}] ${redact(String(msg))}`;
  ring.push(line);
  if (ring.length > RING_MAX) ring.splice(0, ring.length - RING_MAX);
  // log.txt na pasta do vídeo aberto
  const v = S.v;
  if (!v || !v.dir) return;
  try {
    if (logFileDir !== v.dir) {
      logFileDir = v.dir;
      fs.appendFileSync(path.join(v.dir, "log.txt"), `\n===== ${now.toLocaleString("pt-BR")} · AutoEdit ${(S.paths && S.paths.version) || ""} =====\n`);
    }
    fs.appendFileSync(path.join(v.dir, "log.txt"), `[${now.toLocaleTimeString("pt-BR")}] ${redact(String(msg))}\n`);
  } catch (_) {}
}
hooks.log.push(ringPush);

// erros que escapam (bug no app) também vão pro registro
window.addEventListener("error", (e) => log("Erro interno: " + (e.error && e.error.stack ? e.error.stack.split("\n").slice(0, 3).join(" | ") : e.message)));
window.addEventListener("unhandledrejection", (e) => log("Erro interno (promessa): " + ((e.reason && e.reason.message) || e.reason)));

// ---- esconder segredos
const SECRET_KEY = /key|token|secret|senha|password|apikey/i;
function redact(s) {
  return String(s)
    .replace(/sk-ant-[\w-]{4,}/g, "sk-ant-***")
    .replace(/\b(x-api-key|authorization)\s*[:=]\s*\S+/gi, "$1: ***");
}
function redactObj(o) {
  if (Array.isArray(o)) return o.map(redactObj);
  if (!o || typeof o !== "object") return typeof o === "string" ? redact(o) : o;
  const out = {};
  for (const [k, v] of Object.entries(o)) out[k] = SECRET_KEY.test(k) ? (v ? "[escondida]" : "(vazia)") : redactObj(v);
  return out;
}
function prefsSnapshot() {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k.startsWith("ae.") || k === "ae.recent" || k === "ae.lastSettings") continue;
    out[k.slice(3)] = localStorage.getItem(k);
  }
  return redactObj(out);
}

// ---- o relatório
function buildReport(err) {
  const os = require("os");
  const v = S.v, info = (S.bridge && S.bridge.info) || {};
  const L = [];
  const when = new Date().toLocaleString("pt-BR");
  L.push(err ? `RELATÓRIO DE ERRO · AutoEdit ${S.paths.version}` : `RELATÓRIO · AutoEdit ${S.paths.version}`);
  L.push(`Quando: ${when}`);
  if (err) {
    L.push("", "## Erro");
    L.push(`Etapa: ${err.name || err.step || "—"}${err.at ? ` (às ${new Date(err.at).toLocaleTimeString("pt-BR")})` : ""}`);
    L.push(`Mensagem: ${redact(err.message)}`);
    if (err.stack) L.push("Pilha:", "```", redact(err.stack).split("\n").slice(0, 14).join("\n"), "```");
  }
  L.push("", "## Ambiente");
  L.push(`App: AutoEdit ${S.paths.version} · Electron ${process.versions.electron} · Node ${process.versions.node}`);
  L.push(`Sistema: ${os.type()} ${os.release()} (${os.arch()}) · ${Math.round(os.totalmem() / 2 ** 30)} GB RAM · ${os.cpus().length} núcleos`);
  L.push(`Premiere: ${S.bridge.connected ? `conectado (${S.bridge.mode || "?"})` : "desconectado"}${info.plugin ? ` · plugin ${info.plugin}` : ""}${info.project ? ` · projeto ${info.project}` : ""}${info.sequence ? ` · sequência ativa "${info.sequence}"` : ""}`);
  try {
    const w = new Whisper(path.join(S.paths.userData, "whisper")).status();
    const model = pref.get("whisperModel", "large-v3-turbo");
    L.push(`Whisper: motor placa ${w.engines.cuda.installed ? "✔" : "✖"} · motor CPU ${w.engines.cpu.installed ? "✔" : "✖"} · modelo ${model} ${w.models[model] && w.models[model].installed ? "✔" : "✖"}`);
  } catch (_) {}
  if (v) {
    L.push("", "## Vídeo");
    L.push(`Nome: ${v.name} · origem: ${v.source}${v.seq ? ` · sequência "${v.seq.name}" (${v.seq.voice ? v.seq.voice.length : 0} clipe(s) de voz na A${v.seq.voiceTrack || "?"}, ${fmt(v.seq.duration || 0)})` : ""}`);
    L.push(`Pasta: ${v.dir}`);
    L.push(`Etapas: ${STEPS.map((st) => `${st.name} ${v.done[st.key] ? "✔" : "·"}`).join(" | ")}`);
    const bits = [];
    if (v.words) bits.push(`${v.words.length} palavras (${v.wordsSource || "?"})`);
    if (v.phrases && v.phrases.length) bits.push(`${v.phrases.filter((p) => p.keep).length}/${v.phrases.length} frases mantidas`);
    if (v.montage) bits.push(`montagem "${v.montage.seqName}" ${fmt(v.montage.total)} · ${v.montage.cuts} cortes`);
    if (v.captions) bits.push(`${v.captions.length} legendas`);
    if (bits.length) L.push("Dados: " + bits.join(" · "));
    L.push("Ajustes do vídeo: " + JSON.stringify(redactObj(v.settings)));
  }
  L.push("", "## Ajustes gerais", JSON.stringify(prefsSnapshot()));
  if (window.ultimoChecklist) L.push("", "## Último \"Checar tudo\"", window.ultimoChecklist);
  L.push("", `## Registro (últimas ${Math.min(100, ring.length)} linhas)`, "```", ring.slice(-100).join("\n"), "```");
  return L.join("\n");
}

// copiar texto (navigator.clipboard; se a janela não estiver em foco, cai no execCommand)
async function copyText(txt) {
  window.__fluxo.lastCopied = txt;
  try { await navigator.clipboard.writeText(txt); return true; } catch (_) {}
  const ta = document.createElement("textarea");
  ta.value = txt; ta.style.cssText = "position:fixed;left:-9999px;top:0";
  document.body.append(ta); ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  return ok;
}

async function copyReport(btn, err) {
  const txt = buildReport(err);
  await copyText(txt);
  if (btn) { const old = btn.innerHTML; btn.textContent = "Copiado! Cole no chat do Claude"; setTimeout(() => (btn.innerHTML = old), 2500); }
  return txt;
}

// ---- caixa de erro no painel da etapa (fica até rodar de novo)
hooks.panel.push((st, body) => {
  const e = S.lastError;
  if (!e || e.step !== st.key || !S.v) return;
  const box = document.createElement("div");
  box.className = "errbox";
  box.innerHTML = `<div class="errhead"><span class="erricon">!</span><div class="grow"><b>Deu ruim em ${esc(e.name)}</b><div class="errmsg">${esc(e.message)}</div></div></div>
    <div class="erractions"><button class="btn sm pink" data-a="copy">Copiar relatório</button><button class="btn sm" data-a="retry">Tentar de novo</button><button class="btn sm ghost" data-a="log">Ver registro</button></div>
    <div class="errhint">Cole o relatório no chat com o Claude que ele te ajuda a resolver. Chaves de API não vão junto.</div>`;
  box.querySelector('[data-a="copy"]').onclick = (ev) => copyReport(ev.currentTarget, e);
  box.querySelector('[data-a="retry"]').onclick = () => runStep(S.step);
  box.querySelector('[data-a="log"]').onclick = () => { const d = document.querySelector(".logbox"); d.open = true; d.scrollIntoView({ behavior: "smooth" }); };
  body.prepend(box);
});

// ---- aviso flutuante (para erros fora do painel: Início, Ajustes...)
function toast(msg, kind = "err", ms = 6000) {
  let wrap = document.getElementById("toasts");
  if (!wrap) { wrap = document.createElement("div"); wrap.id = "toasts"; document.body.append(wrap); }
  const t = document.createElement("div");
  t.className = "toast " + kind;
  t.setAttribute("role", "status");
  t.innerHTML = `<span class="grow">${esc(msg)}</span>${kind === "err" ? '<button class="btn sm">Copiar relatório</button>' : ""}<button class="x" aria-label="Fechar">×</button>`;
  const close = () => { t.classList.add("out"); setTimeout(() => t.remove(), 200); };
  t.querySelector(".x").onclick = close;
  const b = t.querySelector(".btn");
  if (b) b.onclick = () => copyReport(b, { name: "fora das etapas", message: msg });
  wrap.append(t);
  setTimeout(close, ms);
  return t;
}
hooks.alert.push((msg) => {
  // no Editar com vídeo aberto o aviso já aparece no painel; fora dele vira aviso flutuante
  if (!document.getElementById("pEdit").classList.contains("active") || !S.v) toast(msg);
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.querySelectorAll("#toasts .toast").forEach((t) => t.querySelector(".x").click()); });

window.__fluxo = Object.assign(window.__fluxo || {}, { buildReport, copyReport, copyText, redact, ring, toast });
})();
