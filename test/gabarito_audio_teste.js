// Gabarito de decupagem do audio_teste.srt (interpretação de editor).
// Índices = frases como buildPhrases as monta (pausa/pontuação).
// "C" = sai inteira, "K" = fica inteira, { keepUntil } = fica só o começo,
// cortando a partir do trecho indicado (refeito logo em seguida).
//
// CHECKLIST — O QUE SAI
//  [x] Versões antigas de blocos regravados (a intro inteira de 0:12–2:28 foi
//      refeita a partir de 2:32, com outras palavras) — tudo o que pertence à
//      versão antiga sai, inclusive frases que não se repetem literalmente.
//  [x] Tentativas repetidas seguidas: fica só a última completa.
//  [x] Recomeço no meio da frase: sai só o final da frase anterior.
//  [x] Começos falsos ("Eu tinha...", "Você pode...", "De...").
//  [x] Frase abandonada seguida de pausa longa (a pessoa parou e mudou de rumo).
//  [x] Comentários fora do roteiro ("Não, calma aí, dá uma segurada...").
//  [x] Tentativa que não leva a lugar nenhum no fim da gravação.
//  [x] Marca d'água do TurboScribe.
//  [x] Silêncios e respirações (pelo áudio).
// CHECKLIST — O QUE FICA
//  [x] A última versão completa de cada frase/bloco.
//  [x] Repetições intencionais ("Nada de produtivo... Nada de útil de fato...").
//  [x] Frases que continuam depois de uma pausa ("...você precisa..." -> "De fato, fazer acontecer").
//  [x] O começo de uma frase cujo final foi refeito ("Two Hours Project,").
//  [x] Se a nova tentativa de um final foi descartada, o final original volta.

const C = "C", K = "K";
const cut = new Set([
  ...Array.from({ length: 19 }, (_, i) => i), // 0–18: intro antiga (regravada em 2:32)
  22, 28, 29, 30, 32, 33, 34, 37, 44, 45, 48, 52, 57, 66, 67, 69, 70, 71, 72, 74, 79, 87, 91,
  100, 101, 104, 105, 107, 108, 110, 111, 113, 114, 115, 117, 119, 122, 126, 130, 131, 132, 135, 137,
  143, 151, 153, 154, 155, 157, 159, 160, 161,
]);
const partial = {
  24: "eu não tinha feito nada de real",
  38: "sempre gostei muito de ter can",
  41: "de certa forma por um perfecci",
  46: "o momento que eu mais tinha tempo",
  49: "com aquela",
  50: "e eu simplesmente ignorava",
  65: "você sempre fica nessa",
  81: "a gente é basicamente duas horas",
  106: "e é óbvio, se vocês precisarem",
  134: "você vai ter sua",
  149: "porque você vai estar planejado",
};

function gold(id) {
  if (cut.has(id)) return C;
  if (partial[id]) return { keepUntil: partial[id] };
  return K;
}

module.exports = { gold, TOTAL: 162 };
