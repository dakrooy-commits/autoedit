// Modelo da timeline: trilhas, clipes e operações de edição.
// Tempos em segundos. Um clipe toca `src` a partir de `in` por `dur`, começando em `start`.

const TRACKS = [
  // ordem de exibição (de cima para baixo). `z` = ordem de composição do vídeo (maior = por cima)
  { id: "intro", kind: "video", name: "Intro/Final", z: 4 },
  { id: "overlay", kind: "video", name: "Overlay", z: 3 },
  { id: "inserts", kind: "video", name: "Inserts", z: 2 },
  { id: "bg", kind: "video", name: "Gameplay", z: 1 },
  { id: "voiceA", kind: "audio", name: "Voz A" },
  { id: "voiceB", kind: "audio", name: "Voz B" },
  { id: "introAudio", kind: "audio", name: "Áudio intro" },
  { id: "fx", kind: "audio", name: "SFX" },
  { id: "music", kind: "audio", name: "Música" },
  { id: "insertsAudio", kind: "audio", name: "Áudio inserts" },
];

const DEFAULTS = {
  fps: 30, width: 1920, height: 1080,
  contentOffset: 1.5, // vídeo começa quando a intro revela
  overlap: 0.12,      // sobreposição entre cortes da voz
  alternate: true,
  sfxDb: 0, introDb: 0, musicDb: -22, bgDb: -100, // gameplay muda por padrão
  overlayAll: false, useOutro: true,
  // decupagem
  breathDb: 20, minPause: 0.3, padIn: 0.10, padOut: 0.18, gapSplit: 0.55, markerWords: "corta", refineAudio: true,
  // legendas
  capMaxChars: 32, capUpper: false, capStripEllipsis: true,
};

let nextId = 1;
const newId = () => "c" + Date.now().toString(36) + (nextId++).toString(36);

function newProject(name) {
  return { version: 1, name: name || "Novo vídeo", settings: { ...DEFAULTS }, media: {}, phrases: [], clips: [], words: null };
}

function trackKind(id) {
  const t = TRACKS.find((x) => x.id === id);
  return t ? t.kind : null;
}

function clipEnd(c) { return c.start + c.dur; }

function totalDuration(p) {
  return p.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
}

function contentRange(p) {
  const v = p.clips.filter((c) => c.track === "voiceA" || c.track === "voiceB");
  if (!v.length) return { start: p.settings.contentOffset, end: p.settings.contentOffset };
  return { start: Math.min(...v.map((c) => c.start)), end: Math.max(...v.map(clipEnd)) };
}

// Monta a timeline a partir dos trechos da decupagem (segundos do áudio da voz).
// Mantém inserts e música que já existirem.
function buildFromSegments(p, segments, assets, labels = {}) {
  const s = p.settings;
  const keepTracks = new Set(["inserts", "music", "insertsAudio"]);
  const kept = p.clips.filter((c) => keepTracks.has(c.track));
  const clips = [];
  const voice = p.media.voice;

  let t = s.contentOffset;
  let prevLen = 0, n = 0;
  for (const sg of segments) {
    const len = sg.end - sg.start;
    if (len < 0.06) continue;
    const ov = n === 0 || !s.alternate ? 0 : Math.min(s.overlap, prevLen / 3, len / 3);
    t -= ov;
    const label = (sg.phrases || []).map((id) => labels[id]).filter(Boolean).join(" ") || undefined;
    clips.push({ id: newId(), track: s.alternate && n % 2 ? "voiceB" : "voiceA", src: voice.path, type: "audio",
      start: t, in: sg.start, dur: len, gain: 0, auto: true, label });
    t += len; prevLen = len; n++;
  }
  const contentEnd = t;
  const introLen = assets.intro.duration;

  const addBumper = (at) => {
    clips.push({ id: newId(), track: "intro", src: assets.intro.path, preview: assets.intro.preview, type: "video", alpha: true,
      start: at, in: 0, dur: introLen, gain: -100, auto: true });
    clips.push({ id: newId(), track: "introAudio", src: assets.intro.audio || assets.intro.path, type: "audio", label: "Áudio da intro",
      start: at, in: 0, dur: introLen, gain: s.introDb, auto: true });
    if (assets.sfx) clips.push({ id: newId(), track: "fx", src: assets.sfx.path, type: "audio", label: "SFX",
      start: at, in: 0, dur: assets.sfx.duration, gain: s.sfxDb, auto: true });
  };
  addBumper(0);
  const total = s.useOutro ? contentEnd + introLen : Math.max(contentEnd, introLen);
  if (s.useOutro) addBumper(contentEnd);

  if (assets.overlay) {
    const a = s.overlayAll ? 0 : s.contentOffset, b = s.overlayAll ? total : contentEnd;
    clips.push({ id: newId(), track: "overlay", src: assets.overlay.path, type: "image", start: a, in: 0, dur: b - a, gain: -100, auto: true });
  }
  if (p.media.bg) {
    clips.push({ id: newId(), track: "bg", src: p.media.bg.path, preview: p.media.bg.preview, type: "video", loop: true,
      srcDur: p.media.bg.duration, start: 0, in: 0, dur: total, gain: s.bgDb, auto: true });
  }
  p.clips = [...clips, ...kept];
  return p;
}

// ---------- operações (todas devolvem a lista nova; o app guarda histórico) ----------
function clone(x) { return JSON.parse(JSON.stringify(x)); }

function splitAt(clips, ids, t) {
  const out = [];
  for (const c of clips) {
    if (ids.includes(c.id) && t > c.start + 0.02 && t < clipEnd(c) - 0.02) {
      const left = { ...c, dur: t - c.start };
      const right = { ...c, id: newId(), start: t, in: c.in + (t - c.start), dur: clipEnd(c) - t };
      out.push(left, right);
    } else out.push(c);
  }
  return out;
}

function removeClips(clips, ids) {
  return clips.filter((c) => !ids.includes(c.id));
}

// Apaga e fecha o buraco: tudo que começa depois anda para trás.
function rippleDelete(clips, ids) {
  const del = clips.filter((c) => ids.includes(c.id));
  if (!del.length) return clips;
  const a = Math.min(...del.map((c) => c.start));
  const b = Math.max(...del.map(clipEnd));
  const shift = b - a;
  return clips.filter((c) => !ids.includes(c.id)).map((c) => {
    if (c.start >= b - 0.001) return { ...c, start: c.start - shift };
    if (c.track === "bg" || c.track === "overlay") {
      // trilhas contínuas encolhem junto
      if (c.start < a && clipEnd(c) > b) return { ...c, dur: c.dur - shift };
    }
    return c;
  });
}

function moveClip(clips, id, newStart, newTrack) {
  return clips.map((c) => (c.id === id ? { ...c, start: Math.max(0, newStart), track: newTrack || c.track } : c));
}

// Apara a borda esquerda ou direita. Mídia com duração finita não passa do arquivo.
function trimClip(clips, id, edge, t, srcDurations = {}) {
  return clips.map((c) => {
    if (c.id !== id) return c;
    const srcDur = c.loop || c.type === "image" ? Infinity : (srcDurations[c.src] || c.srcDur || Infinity);
    if (edge === "left") {
      const minStart = c.type === "image" || c.loop ? 0 : c.start - c.in;
      const ns = Math.min(clipEnd(c) - 0.05, Math.max(minStart, t, 0));
      return { ...c, start: ns, in: c.in + (ns - c.start), dur: clipEnd(c) - ns };
    }
    const maxEnd = c.start + (srcDur - c.in);
    const ne = Math.max(c.start + 0.05, Math.min(maxEnd, t));
    return { ...c, dur: ne - c.start };
  });
}

// Lugar livre numa trilha a partir de t (para não encavalar).
function freeAt(clips, track, t, dur) {
  const same = clips.filter((c) => c.track === track).sort((a, b) => a.start - b.start);
  let s = t;
  for (const c of same) if (c.start < s + dur && clipEnd(c) > s) s = clipEnd(c);
  return s;
}

function snapPoints(clips, exceptId, playhead) {
  const pts = [0, playhead];
  for (const c of clips) if (c.id !== exceptId) pts.push(c.start, clipEnd(c));
  return pts;
}

module.exports = {
  TRACKS, DEFAULTS, newProject, newId, trackKind, clipEnd, totalDuration, contentRange, buildFromSegments,
  clone, splitAt, removeClips, rippleDelete, moveClip, trimClip, freeAt, snapPoints,
};
