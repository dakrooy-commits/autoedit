// Gera um XML no formato Final Cut Pro 7 (xmeml v4), que o Premiere importa
// como uma sequência pronta. É assim que contornamos a falta de "razor" na
// API UXP: em vez de cortar a timeline, montamos a sequência já cortada.
//
// Todas as trilhas da sequência bruta (vídeo, voz, áudio do jogo, microfone
// separado...) são cortadas juntas, nos mesmos pontos. Por cima disso:
//
//   V(n+2) [ Intro.mov ]                              [ Intro.mov (final) ]
//   V(n+1)          [ overlay PNG ........................ ]
//   V1..n           [ gravação decupada .................. ]
//   A1..m           [ áudios da gravação ................. ]
//   A(m+1) [ áudio da intro ]                         [ áudio do final ]
//   A(m+2) [ sfx ]                                    [ sfx ]
//   A(m+3)  (vazia: para a música que você coloca à mão)

function esc(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function baseName(p) {
  return String(p).split(/[\\/]/).pop();
}

function toPathUrl(p) {
  const norm = String(p).replace(/\\/g, "/");
  const m = norm.match(/^([A-Za-z]:)(\/.*)$/);
  const encode = (path) => path.split("/").map((seg) => encodeURIComponent(seg)).join("/");
  if (m) return "file://localhost/" + m[1] + encode(m[2]);
  return "file://localhost" + encode(norm.startsWith("/") ? norm : "/" + norm);
}

function rateInfo(fps) {
  const timebase = Math.round(fps);
  const ntsc = Math.abs(fps - timebase) > 0.005;
  const exact = ntsc ? (timebase * 1000) / 1001 : timebase;
  return { timebase, ntsc, exact };
}

function dbToLinear(db) {
  return Math.pow(10, db / 20);
}

/**
 * cfg = {
 *   name, fps, width, height, sampleRate,
 *   layers: [{ type: "video"|"audio", track: 0.., path, duration, seqStart, seqEnd, srcIn, sourceTrack, streams }],
 *       -> os clipes da sequência bruta (tempos em segundos)
 *   keep: [{ start, end }]   -> trechos que ficam, em segundos da sequência bruta
 *   contentOffset: 1.5       -> quando o conteúdo começa (momento em que a intro revela)
 *   intro: { path, duration, hasAudio }, outro: idem (opcional),
 *   sfx: { path, duration }, sfxDb, introDb,
 *   overlay: { path, scope: "conteudo"|"tudo" },
 *   music: [{ path, duration }], musicDb   (opcional)
 * }
 */
function buildXmeml(cfg) {
  const r = rateInfo(cfg.fps || 30);
  const width = cfg.width || 1920;
  const height = cfg.height || 1080;
  const sampleRate = cfg.sampleRate || 48000;
  const F = (sec) => Math.max(0, Math.round(sec * r.exact));
  const rateXml = `<rate><timebase>${r.timebase}</timebase><ntsc>${r.ntsc ? "TRUE" : "FALSE"}</ntsc></rate>`;

  const layers = cfg.layers || [];
  // Alternar: cada trilha da gravação vira um par (ex.: A1 -> A1/A2), e os
  // trechos se revezam entre as duas, sobrepondo um pouquinho.
  const alt = !!cfg.alternate;
  const mult = alt ? 2 : 1;
  // Compacta: só as trilhas da gravação que têm clipes, na mesma ordem.
  const usedV = [...new Set(layers.filter((l) => l.type === "video").map((l) => l.track))].sort((a, b) => a - b);
  const usedA = [...new Set(layers.filter((l) => l.type === "audio").map((l) => l.track))].sort((a, b) => a - b);
  const trackIndex = (l) => (l.type === "video" ? usedV : usedA).indexOf(l.track);
  const nV = usedV.length ? mult * usedV.length : 1;
  const nA = usedA.length ? mult * usedA.length : 1;

  const videoTracks = Array.from({ length: nV + 2 }, () => []);
  const audioTracks = Array.from({ length: nA + 3 }, () => []);
  const V_OVERLAY = nV, V_INTRO = nV + 1;
  const A_INTRO = nA, A_SFX = nA + 1, A_MUSIC = nA + 2;

  // Quantas trilhas de áudio (streams) cada arquivo usa.
  const streamsOf = new Map();
  for (const l of layers) {
    if (l.type !== "audio") continue;
    streamsOf.set(l.path, Math.max(streamsOf.get(l.path) || 1, l.sourceTrack || 1, l.streams || 1));
  }

  let clipId = 0;
  const fileIds = new Map();
  const fileDefined = new Set();

  function fileXml(media, hasVideo, hasAudio) {
    let id = fileIds.get(media.path);
    if (!id) {
      id = "file-" + (fileIds.size + 1);
      fileIds.set(media.path, id);
    }
    if (fileDefined.has(id)) return `<file id="${id}"/>`;
    fileDefined.add(id);
    const durF = media.still ? 0 : F(media.duration || 0);
    const video = hasVideo
      ? `<video><samplecharacteristics>${rateXml}<width>${width}</width><height>${height}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></video>`
      : "";
    const nStreams = streamsOf.get(media.path) || 1;
    const audio = hasAudio
      ? Array.from({ length: nStreams }, () =>
          `<audio><samplecharacteristics><depth>16</depth><samplerate>${sampleRate}</samplerate></samplecharacteristics><channelcount>${media.channels || 2}</channelcount></audio>`).join("")
      : "";
    return `<file id="${id}"><name>${esc(baseName(media.path))}</name><pathurl>${esc(toPathUrl(media.path))}</pathurl>${rateXml}${durF ? `<duration>${durF}</duration>` : ""}<media>${video}${audio}</media></file>`;
  }

  function levelFilter(db) {
    if (db === undefined || db === null || isNaN(db) || db === 0) return "";
    const v = dbToLinear(db).toFixed(5);
    return `<filter><effect><name>Audio Levels</name><effectid>audiolevels</effectid><effectcategory>audiolevels</effectcategory><effecttype>audiolevels</effecttype><mediatype>audio</mediatype><parameter authoringApp="PremierePro"><parameterid>level</parameterid><name>Level</name><valuemin>0</valuemin><valuemax>3.98109</valuemax><value>${v}</value></parameter></effect></filter>`;
  }

  const links = new Map();
  // media: { path, duration, still, hasVideo, hasAudio }
  function place(type, trackIdx, media, startF, inF, outF, opts = {}) {
    if (outF - inF <= 0) return;
    const id = "clipitem-" + ++clipId;
    const tracks = type === "video" ? videoTracks : audioTracks;
    tracks[trackIdx].push({ id, media, startF, inF, outF, db: opts.db, linkKey: opts.linkKey, sourceTrack: opts.sourceTrack || 1 });
    if (opts.linkKey) {
      if (!links.has(opts.linkKey)) links.set(opts.linkKey, []);
      links.get(opts.linkKey).push({ id, type, track: trackIdx + 1, index: tracks[trackIdx].length });
    }
  }

  // Arquivos da gravação: tem vídeo/áudio?
  const mediaInfo = new Map();
  for (const l of layers) {
    const m = mediaInfo.get(l.path) || { path: l.path, duration: l.duration, hasVideo: false, hasAudio: false };
    if (l.type === "video") m.hasVideo = true; else m.hasAudio = true;
    m.duration = Math.max(m.duration || 0, l.duration || 0);
    mediaInfo.set(l.path, m);
  }

  const contentStart = F(cfg.contentOffset || 0);
  let t = contentStart;

  // Corta todas as trilhas da gravação nos mesmos pontos.
  const L = layers.map((l) => ({
    ...l,
    startF: F(l.seqStart),
    endF: F(l.seqEnd),
    srcInF: F(l.srcIn || 0),
  }));
  let rangeNo = 0;
  const overlapF = alt ? F(cfg.overlap || 0) : 0;
  let prevLen = 0;
  const ranges = []; // onde cada trecho foi parar: { start (seg. na sequência nova), in (seg. na sequência bruta), dur }
  for (const k of cfg.keep || []) {
    const aF = F(k.start);
    const bF = F(k.end);
    if (bF - aF < 2) continue;
    const len = bF - aF;
    // Sobreposição com o trecho anterior (nunca mais que 1/3 de nenhum dos dois).
    const ov = rangeNo === 0 ? 0 : Math.min(overlapF, Math.floor(prevLen / 3), Math.floor(len / 3));
    t -= ov;
    rangeNo++;
    ranges.push({ start: t / r.exact, in: aF / r.exact, dur: len / r.exact, track: alt && rangeNo % 2 === 0 ? "voiceB" : "voiceA" });
    for (const l of L) {
      const ia = Math.max(aF, l.startF);
      const ib = Math.min(bF, l.endF);
      if (ib - ia < 1) continue;
      const inF = l.srcInF + (ia - l.startF);
      // Liga vídeo e áudio do mesmo arquivo dentro do mesmo trecho.
      const key = `R${rangeNo}|${l.path}|${l.seqStart}`;
      const base = trackIndex(l);
      const track = alt ? base * 2 + ((rangeNo - 1) % 2) : base;
      place(l.type, track, mediaInfo.get(l.path), t + (ia - aF), inF, inF + (ib - ia), {
        linkKey: key, sourceTrack: l.sourceTrack,
      });
    }
    t += len;
    prevLen = len;
  }
  const contentEnd = t;

  // Intro (por cima, a partir do zero)
  const introMedia = (x) => x && x.path ? { path: x.path, duration: x.duration, hasVideo: true, hasAudio: !!x.hasAudio } : null;
  const sfxMedia = cfg.sfx && cfg.sfx.path ? { path: cfg.sfx.path, duration: cfg.sfx.duration, hasVideo: false, hasAudio: true } : null;

  function putBumper(x, atF, tag) {
    const m = introMedia(x);
    if (!m) return 0;
    const d = F(m.duration);
    place("video", V_INTRO, m, atF, 0, d, { linkKey: tag });
    if (m.hasAudio) place("audio", A_INTRO, m, atF, 0, d, { linkKey: tag, db: cfg.introDb });
    if (sfxMedia) place("audio", A_SFX, sfxMedia, atF + F(cfg.sfxOffset || 0), 0, F(sfxMedia.duration), { db: cfg.sfxDb });
    return d;
  }

  let total = contentEnd;
  const introF = putBumper(cfg.intro, 0, "INTRO");
  total = Math.max(total, introF);
  if (cfg.outro && cfg.outro.path) {
    const d = putBumper(cfg.outro, contentEnd, "OUTRO");
    total = Math.max(total, contentEnd + d);
  }

  // Overlay PNG
  if (cfg.overlay && cfg.overlay.path) {
    const all = cfg.overlay.scope === "tudo";
    const a = all ? 0 : contentStart;
    const b = all ? total : contentEnd;
    place("video", V_OVERLAY, { path: cfg.overlay.path, still: true, hasVideo: true, hasAudio: false }, a, 0, b - a);
  }

  // Música (opcional)
  const music = (cfg.music || []).filter((m) => m && m.path && m.duration > 0);
  if (music.length) {
    let a = contentStart, i = 0;
    while (a < contentEnd) {
      const m = music[i % music.length];
      const len = Math.min(F(m.duration), contentEnd - a);
      if (len <= 0) break;
      place("audio", A_MUSIC, { ...m, hasVideo: false, hasAudio: true }, a, 0, len, { db: cfg.musicDb });
      a += len; i++;
    }
  }

  function clipXml(item, type) {
    const len = item.outF - item.inF;
    const durF = item.media.still ? len : F(item.media.duration || 0) || item.outF;
    let linkXml = "";
    const group = item.linkKey && links.get(item.linkKey);
    if (group && group.length > 1) {
      linkXml = group
        .map((l) => `<link><linkclipref>${l.id}</linkclipref><mediatype>${l.type}</mediatype><trackindex>${l.track}</trackindex><clipindex>${l.index}</clipindex></link>`)
        .join("");
    }
    const src = type === "audio" ? `<sourcetrack><mediatype>audio</mediatype><trackindex>${item.sourceTrack}</trackindex></sourcetrack>` : "";
    const filt = type === "audio" ? levelFilter(item.db) : "";
    return `<clipitem id="${item.id}"><name>${esc(baseName(item.media.path))}</name><enabled>TRUE</enabled><duration>${durF}</duration>${rateXml}<start>${item.startF}</start><end>${item.startF + len}</end><in>${item.inF}</in><out>${item.outF}</out>${fileXml(item.media, item.media.hasVideo !== false, !!item.media.hasAudio)}${src}${filt}${linkXml}</clipitem>`;
  }

  // Gameplay de fundo: trilha própria por baixo de tudo, em loop, sem som, sem cortes.
  let bgXml = "";
  if (cfg.background && cfg.background.path && cfg.background.duration > 0) {
    const bg = { path: cfg.background.path, duration: cfg.background.duration, hasVideo: true, hasAudio: false };
    const items = [];
    const fileF = F(bg.duration);
    let a = 0;
    while (a < total && fileF > 0) {
      const len = Math.min(fileF, total - a);
      const id = "clipitem-" + ++clipId;
      items.push(`<clipitem id="${id}"><name>${esc(baseName(bg.path))}</name><enabled>TRUE</enabled><duration>${fileF}</duration>${rateXml}<start>${a}</start><end>${a + len}</end><in>0</in><out>${len}</out>${fileXml(bg, true, false)}</clipitem>`);
      a += len;
    }
    bgXml = `<track>${items.join("")}<enabled>TRUE</enabled><locked>FALSE</locked></track>`;
  }

  const vXml = bgXml + videoTracks
    .map((tr) => `<track>${tr.map((c) => clipXml(c, "video")).join("")}<enabled>TRUE</enabled><locked>FALSE</locked></track>`)
    .join("") + `<track><enabled>TRUE</enabled><locked>FALSE</locked></track>`; // trilha vazia no topo: lugar dos inserts dos blocos
  const aXml = audioTracks
    .map((tr) => `<track>${tr.map((c) => clipXml(c, "audio")).join("")}<enabled>TRUE</enabled><locked>FALSE</locked><outputchannelindex>1</outputchannelindex></track>`)
    .join("");

  const name = esc(cfg.name || "AutoEdit");
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4"><sequence id="sequence-1"><name>${name}</name><duration>${total}</duration>${rateXml}<timecode>${rateXml}<string>00:00:00:00</string><frame>0</frame><displayformat>${r.ntsc ? "DF" : "NDF"}</displayformat></timecode><media><video><format><samplecharacteristics>${rateXml}<width>${width}</width><height>${height}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></format>${vXml}</video><audio><numOutputChannels>2</numOutputChannels><format><samplecharacteristics><depth>16</depth><samplerate>${sampleRate}</samplerate></samplecharacteristics></format>${aXml}</audio></media></sequence></xmeml>
`;
  return { xml, frames: { total, contentStart, contentEnd }, fps: r.exact, ranges };
}

module.exports = { buildXmeml, toPathUrl, rateInfo, dbToLinear };
