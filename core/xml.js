// Exporta a timeline como XML (FCP7 / xmeml) para abrir no Premiere.
const { toPathUrl, rateInfo, dbToLinear } = require("./fcpxml.js");

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
const baseName = (p) => String(p).split(/[\\/]/).pop();

// Trilhas do app -> trilhas do Premiere
const VMAP = { bg: 1, inserts: 2, overlay: 3, intro: 4 };
function aTrack(c) {
  if (c.track === "voiceA") return 1;
  if (c.track === "voiceB") return 2;
  if (c.track === "introAudio") return 3;
  if (c.track === "fx") return 4;
  if (c.track === "music") return 5;
  if (c.track === "insertsAudio") return 6;
  return 7;
}

function timelineToXml(p, durations = {}) {
  const r = rateInfo(p.settings.fps);
  const F = (s) => Math.max(0, Math.round(s * r.exact));
  const rate = `<rate><timebase>${r.timebase}</timebase><ntsc>${r.ntsc ? "TRUE" : "FALSE"}</ntsc></rate>`;
  const { width: W, height: H } = p.settings;
  const files = new Map();
  let fid = 0, cid = 0;

  const fileXml = (c, isVideo) => {
    if (files.has(c.src)) return `<file id="${files.get(c.src)}"/>`;
    const id = "file-" + ++fid;
    files.set(c.src, id);
    const d = durations[c.src] || c.srcDur || 0;
    const v = isVideo ? `<video><samplecharacteristics>${rate}<width>${W}</width><height>${H}</height></samplecharacteristics></video>` : "";
    const a = c.type !== "image" ? `<audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>2</channelcount></audio>` : "";
    return `<file id="${id}"><name>${esc(baseName(c.src))}</name><pathurl>${esc(toPathUrl(c.src))}</pathurl>${rate}${d && c.type !== "image" ? `<duration>${F(d)}</duration>` : ""}<media>${v}${a}</media></file>`;
  };

  const level = (db) => {
    if (!db) return "";
    const v = db <= -90 ? 0 : dbToLinear(db);
    return `<filter><effect><name>Audio Levels</name><effectid>audiolevels</effectid><effectcategory>audiolevels</effectcategory><effecttype>audiolevels</effecttype><mediatype>audio</mediatype><parameter authoringApp="PremierePro"><parameterid>level</parameterid><name>Level</name><valuemin>0</valuemin><valuemax>3.98109</valuemax><value>${v.toFixed(5)}</value></parameter></effect></filter>`;
  };

  const item = (c, isVideo) => {
    const s = F(c.start), len = Math.max(1, F(c.dur)), inF = F(c.in);
    const src = isVideo ? "" : `<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>`;
    return `<clipitem id="clipitem-${++cid}"><name>${esc(c.label || baseName(c.src))}</name><enabled>TRUE</enabled>${rate}<start>${s}</start><end>${s + len}</end><in>${inF}</in><out>${inF + len}</out>${fileXml(c, isVideo)}${src}${isVideo ? "" : level(c.gain || 0)}</clipitem>`;
  };

  const vt = Array.from({ length: 4 }, () => []);
  const at = Array.from({ length: 7 }, () => []);
  const sorted = [...p.clips].sort((a, b) => a.start - b.start);
  for (const c of sorted) {
    if (VMAP[c.track] && (c.type === "video" || c.type === "image")) {
      if (c.loop && c.srcDur) {
        // gameplay em loop: repete o clipe
        let t = c.start, off = c.in;
        while (t < c.start + c.dur - 0.01) {
          const len = Math.min(c.srcDur - off, c.start + c.dur - t);
          vt[VMAP[c.track] - 1].push(item({ ...c, start: t, in: off, dur: len }, true));
          t += len; off = 0;
        }
      } else vt[VMAP[c.track] - 1].push(item(c, true));
    } else if (c.type === "audio") at[aTrack(c) - 1].push(item(c, false));
  }
  const total = F(Math.max(0, ...p.clips.map((c) => c.start + c.dur)));
  const tracks = (arr, audio) => arr.map((t) => `<track>${t.join("")}<enabled>TRUE</enabled><locked>FALSE</locked>${audio ? "<outputchannelindex>1</outputchannelindex>" : ""}</track>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4"><sequence id="sequence-1"><name>${esc(p.name)}</name><duration>${total}</duration>${rate}<media><video><format><samplecharacteristics>${rate}<width>${W}</width><height>${H}</height><pixelaspectratio>square</pixelaspectratio></samplecharacteristics></format>${tracks(vt, false)}</video><audio><numOutputChannels>2</numOutputChannels>${tracks(at, true)}</audio></media></sequence></xmeml>
`;
}

module.exports = { timelineToXml };
