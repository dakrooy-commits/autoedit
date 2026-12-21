// Vocabulário pessoal + aprender com as correções.
// Uso: node test/aprender_test.js
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execFileSync } = require("child_process");
const vocab = require("../core/vocab.js");
const apr = require("../core/aprender.js");
const dec = require("../core/decupagem.js");
const { whisperArgs } = require("../core/whisper.js");
const gold = require("./correcoes_to_gold.js");

const tmp = fs.mkdtempSync("/tmp/aprender-");

// ---------------------------------------------------------------- vocabulário
{
  const v = vocab.load(tmp);
  assert.ok(fs.existsSync(path.join(tmp, "vocabulario.json")), "cria o arquivo com o padrão");
  assert.deepStrictEqual(v.termos, ["dakrooy"]);
  assert.strictEqual(v.trocas.length, 2, "Dacrói e Dacroi são a mesma troca (sem acento)");
  assert.strictEqual(v.dicaWhisper, false);

  const W = (s) => s.split(" ").map((t, i) => ({ text: t, start: i, end: i + 0.9 }));
  const txt = (ws) => ws.map((w) => w.text).join(" ");
  assert.strictEqual(txt(vocab.applyReplacements(W("me chamar de Dacrói."), v)), "me chamar de dakrooy.");
  assert.strictEqual(txt(vocab.applyReplacements(W("o canal do dacroi, que"), v)), "o canal do dakrooy, que");
  const merged = vocab.applyReplacements(W("aqui é o da Croy falando"), v);
  assert.strictEqual(txt(merged), "aqui é o dakrooy falando");
  assert.strictEqual(merged[3].start, 3); assert.strictEqual(merged[3].end, 4.9, "junta o tempo das duas palavras");
  assert.strictEqual(txt(vocab.applyReplacements(W("isso é da cruz"), v)), "isso é da cruz", "\"da cruz\" não está no padrão");
  assert.strictEqual(txt(vocab.applyReplacements(W("passou da. Croy"), v)), "passou da. Croy", "não junta palavras de frases diferentes");
  const original = W("Dacrói");
  vocab.applyReplacements(original, v);
  assert.strictEqual(original[0].text, "Dacrói", "não altera a lista original");

  // editar e salvar
  const v2 = vocab.save(tmp, { termos: ["dakrooy", "CS2", " CS2 ", "", "Premiere"], trocas: [...v.trocas, { de: "da cruz", para: "dakrooy" }, { de: "x", para: "" }, { de: "Dacrói", para: "outro" }] });
  assert.deepStrictEqual(v2.termos, ["dakrooy", "CS2", "Premiere"]);
  assert.strictEqual(v2.trocas.length, 3, "sem vazias nem repetidas");
  assert.strictEqual(txt(vocab.applyReplacements(W("isso é da cruz"), vocab.load(tmp))), "isso é dakrooy");
  assert.strictEqual(vocab.promptText(v2), "dakrooy, CS2, Premiere.");

  // arquivo quebrado: usa o padrão e não apaga o arquivo
  fs.writeFileSync(path.join(tmp, "vocabulario.json"), "{ quebrado");
  assert.deepStrictEqual(vocab.load(tmp).termos, ["dakrooy"]);
  assert.strictEqual(fs.readFileSync(path.join(tmp, "vocabulario.json"), "utf8"), "{ quebrado");

  // whisper-cli: sem prompt continua -mc 0; com prompt abre contexto e passa --prompt
  const a0 = whisperArgs({ model: "m", wav16k: "w", outBase: "o", threads: 4 });
  assert.strictEqual(a0[a0.indexOf("-mc") + 1], "0");
  assert.ok(!a0.includes("--prompt"));
  const a1 = whisperArgs({ model: "m", wav16k: "w", outBase: "o", threads: 4, prompt: "dakrooy, CS2." });
  assert.ok(Number(a1[a1.indexOf("-mc") + 1]) > 0, "o whisper.cpp 1.7.6 ignora o --prompt com -mc 0");
  assert.strictEqual(a1[a1.indexOf("--prompt") + 1], "dakrooy, CS2.");
  console.log("vocabulário ✔");
}

// ---------------------------------------------------------------- aprender
{
  const dir = path.join(tmp, "ap");
  // frases fictícias: várias cortadas como "começo falso" que o usuário restaurou
  const mk = (i, text, keep, reason) => ({ id: i, text, start: i * 3, end: i * 3 + 2, keep, reason });
  const phrases = [];
  for (let i = 0; i < 12; i++) phrases.push(mk(i, `Frase número ${i} do vídeo...`, i % 2 === 0, i % 2 ? "começo falso" : null));
  apr.record(dir, apr.summaryRecord(phrases, "v1"));
  let restored = 0;
  for (let i = 1; i < 12 && restored < 3; i += 2) {
    const rec = apr.makeRecord(phrases, i, { video: "v1", userKeep: true, rule: phrases[i].reason, autoKeep: false });
    assert.strictEqual(rec.regra, "começo falso");
    assert.strictEqual(rec.antes.length, Math.min(4, i));
    assert.ok(rec.features.interrompida);
    apr.record(dir, rec);
    restored++;
  }
  // virar e desvirar não conta
  apr.record(dir, apr.makeRecord(phrases, 11, { video: "v1", userKeep: true, rule: "começo falso", autoKeep: false }));
  apr.record(dir, apr.makeRecord(phrases, 11, { video: "v1", userKeep: false, rule: "começo falso", autoKeep: false }));
  // fica->sai não afrouxa nada
  apr.record(dir, apr.makeRecord(phrases, 0, { video: "v1", userKeep: false, autoKeep: true }));
  fs.appendFileSync(path.join(dir, apr.CORRECOES), "linha quebrada\n");

  const aj = apr.relearn(dir);
  assert.deepStrictEqual(aj.params, { falseStartMaxWords: 4 }, "3 restaurações em 6 cortes = 1 passo mais rígido");
  assert.strictEqual(aj.motivos.length, 1);
  assert.deepStrictEqual(apr.loadAjustes(dir), { falseStartMaxWords: 4 });
  // mesma entrada, mesma saída
  assert.deepStrictEqual(apr.learn(apr.readAll(dir)), aj);

  // taxa baixa: 3 restaurações em 100 cortes da regra não mexe
  const recs = apr.readAll(dir).filter((r) => r.tipo !== "resumo");
  recs.push({ tipo: "resumo", video: "v1", regras: { "começo falso": 100 } });
  assert.deepStrictEqual(apr.learn(recs).params, {});

  // muitos: para no limite seguro
  const many = [];
  for (let i = 0; i < 30; i++) many.push({ video: "v2", frase: { text: "x", start: i, end: i + 1 }, regra: "retake", auto: "sai", usuario: "fica" });
  for (let i = 0; i < 30; i++) many.push({ video: "v2", parte: "gaguejo", frase: { text: "x", start: i, end: i + 1 }, regra: "repetição", auto: "sai", usuario: "fica" });
  const p2 = apr.learn(many).params;
  assert.strictEqual(p2.retakeRatio, 0.85);
  assert.strictEqual(p2.stutterNeedsEvidence, true);
  assert.strictEqual(p2.stutterGap, 0.5);

  // arquivo de ajustes editado à mão com valores fora do limite: volta para dentro
  assert.deepStrictEqual(apr.safeParams({ retakeRatio: 0.2, falseStartMaxWords: 0, abandonPause: 999, outro: 1, stutterNeedsEvidence: "sim" }),
    { retakeRatio: 0.75, falseStartMaxWords: 3, abandonPause: 25 });

  // os ajustes só deixam a decupagem mais rígida: no gabarito, nada de cortar fala boa
  const out = execFileSync("node", [path.join(__dirname, "score.js")], { env: { ...process.env, SCORE_OPTS: JSON.stringify(p2) } }).toString();
  assert.ok(/saiu e devia ficar: 0 /.test(out), "ajuste no limite não pode cortar fala boa: " + out);
  console.log("aprender ✔ " + aj.motivos[0]);

  // correções -> casos de gabarito
  const cases = gold.toCases(apr.readAll(dir));
  assert.strictEqual(cases.length, 4, "3 restaurações + 1 fica->sai");
  assert.ok(cases.every((c) => c.frases.some((f) => f.alvo)));
  const f = path.join(tmp, "gold.json");
  execFileSync("node", [path.join(__dirname, "correcoes_to_gold.js"), path.join(dir, apr.CORRECOES), f]);
  assert.strictEqual(JSON.parse(fs.readFileSync(f, "utf8")).length, 4);
  const real = execFileSync("node", [path.join(__dirname, "correcoes_to_gold.js"), "--check", f]).toString();
  assert.ok(/\d+\/4 correções batem/.test(real));
  // um caso real: retake restaurado (a decupagem corta) vira caso que falha hoje
  const c = { regra: "retake", esperado: "fica", frases: [
    { text: "Eu sempre gostei muito de criar coisas.", start: 0, end: 3, alvo: true },
    { text: "Eu sempre gostei muito de criar vídeos.", start: 3.5, end: 6.5 }] };
  assert.strictEqual(gold.check(c).got, "sai");
  console.log("correções -> gabarito ✔");
}
fs.rmSync(tmp, { recursive: true, force: true });
