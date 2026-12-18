// bgmtts2 in the browser: text -> stress -> IPA -> text.onnx + decoder.onnx -> 24 kHz audio, all in this worker.
// Readable source (2026-12-05). Every rule after the model is a parameter in P (defaults = what the demo plays);
// a "synth" message may carry {params} to override them for that call, and {info: true} to get back where the text
// was cut, the frames of every sound, the trim, the pause and the gated ranges (dev/tune.html).
import * as ort from "../vendor/ort-1.20.1/ort.wasm.min.mjs";
import { Lexicon } from "./g2p/lexicon.js";
import { createG2P, parseEnLex } from "./g2p/text.js";
import { aloneText } from "./g2p/normalize.js";
import { createStress } from "./stress.js";

const CACHE = "bgmtts2-stress-v1", SR = 24000;
let g2p, lex, SYM, textSess, decSess, stressSess, stress, stressP, stressModel = "small";
const MODELS = {
  bgmtts2q: {text: ["models/bgmtts2q/text.fp16.onnx", 3924432], dec: [["models/bgmtts2q/decoder.mix.onnx", 10930184]], voices: "models/bgmtts2q/voices.json"},  // small copy: generator int8, prosody + text fp16 (0.3.0)
  bgmtts2: {text: ["models/bgmtts2/text.onnx", 7832219], dec: [["models/bgmtts2/decoder.onnx.part00", 18600000], ["models/bgmtts2/decoder.onnx.part01", 18539846]], voices: "models/bgmtts2/voices.json"},
};

// The rules after the model. Same as bgmtts2 tts.py.
export const DEFAULTS = {
  endPause: {".": 0.65, "?": 0.8, "!": 0.8, "…": 1.05, "": 0.65},  // seconds after a piece, by its last mark
  splitMarks: ".!?…",      // a piece ends after these
  joinMin: 20,             // pieces are joined until this many characters
  trimKeepMs: 60,          // sound kept before the first / after the last loud block
  trimThr: 0.01,           // "loud" = above this share of the piece's peak (20 ms window)
  tailCut: 50,             // samples dropped from the decoder's end
  firstTokMax: 4,          // frames at most for the first token (the model's lead-in silence)
  wordGapMax: 1,           // frames at most for a space between two words with no punctuation (null = the model's)
  pauseMul: 1,             // multiplier of the frames of punctuation inside a piece (, ; : — – …)
  pauseMinFr: 0,           // ... and their frames clamped to [min, max] (0 = no clamp)
  pauseMaxFr: 0,
  stopMaxFr: 0,            // frames at most for a stop (t d k g p b c ɟ); 0 = off. The model sometimes puts a breath
  stopExcessToPause: true, //   pause INSIDE a final stop ("неповторимост и": t = 15-24 frames): the excess goes to the
                           //   space after it as a pause (then gated to silence), or is dropped
  finalMaxFr: 0,           // frames at most for the LAST sound of a word (any sound; "познавали и": i = 13 frames);
                           //   0 = off; the excess goes the same way (stopExcessToPause)
  gate: false, gateThrDb: -42, gateMinMs: 80, gateFadeMs: 15, gateBlobDb: 10, gateBlobMs: 400,  // silence in pauses inside a piece (the hum)
  pauseMask: false, pauseMaskMinFr: 3,  // decoders with `fmask`/`nmask`: over runs of pause tokens (space, punctuation,
  pauseNDepth: 0.4, pauseF0Zero: false, //   the lead-in) of >= pauseMaskMinFr frames: energy pulled towards its minimum
                                       //   by pauseNDepth (0 = as predicted, 1 = to the minimum = digital silence);
                                       //   pauseF0Zero: F0 = 0 there too (unvoiced: more hiss, less tone)
  deEssDb: 6, deEssHz: 4500, deEssRatio: 0.35,  // de-esser: the Gemini data has loud s/ш/ц (+2.7 dB over the vowels, the
                           //   models copy it); in frames where the share above deEssHz is high, that band goes down by
                           //   up to deEssDb (0 = off). Zero-phase, so with no reduction the sound is untouched
  gainDb: [5.1, 2.5, -0.1, 2.0, -0.2],  // per voice (index = model voice), about -19 LUFS each
  peakMax: 0.97,
  stretchAbove: 1.2,       // above this speed: read at 1.0, then WSOLA (pitch kept)
};
let P = structuredClone(DEFAULTS);
const params = o => { const p = structuredClone(DEFAULTS); for (const [k, v] of Object.entries(o || {})) if (k in p) p[k] = v; return p; };

let VOICES = ["woman"], HASV = false, cancelled = -1;
const VTAG = /\[\s*(мъж\s?2|жена\s?[23]|man2|woman[23]|мъжки|мъж|man|женски|жена|woman)\s*(?::\s*(\d))?\s*\]/gi;
// вариант на гласа ([мъж:2]): pitch чрез пресемплиране (синтезът е с компенсирана скорост, темпото остава), speed — множител
function resample(w, r) {
  if (!r || Math.abs(r - 1) < 1e-3) return w;
  const n = Math.floor(w.length / r), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i * r, j = x | 0, f = x - j; out[i] = w[j] * (1 - f) + (w[j + 1] ?? w[j]) * f; }
  return out;
}
const tagVoice = t => (t = t.toLowerCase().replace(/\s/g, ""), /^(мъж2|man2)$/.test(t) ? "man2" : /^(жена2|woman2)$/.test(t) ? "woman2" : /^(жена3|woman3)$/.test(t) ? "woman3" : /^(мъжки|мъж|man)$/.test(t) ? "man" : "woman");
const post = (m, tr) => self.postMessage(m, tr || []);
const status = (text, frac) => post({type: "status", text, frac});
const ROOT = new URL("../", import.meta.url), G2PV = "20261205b";
// model files keep their names between releases and the hosts send max-age=86400: without a version in the URL a
// browser kept the 0.3 files (4 voices) under 0.4 (bg-reader, 2026-12-05). Bump MV with every new model.
const MV = "040", mv = u => u + (u.includes("?") ? "&" : "?") + "v=" + MV;

async function fetchBytes(url, onProg) {
  const r = await fetch(new URL(url, ROOT)); if (!r.ok) throw new Error(url + " " + r.status);
  const rd = r.body.getReader(), parts = []; let got = 0;
  for (;;) { const {done, value} = await rd.read(); if (done) break; parts.push(value); got += value.length; onProg && onProg(got); }
  return concat(parts);
}
function concat(arrs) { const n = arrs.reduce((a, x) => a + x.length, 0), out = new Uint8Array(n); let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; } return out; }
async function cachedBytes(url, onProg) {
  let c = null;
  try { c = await caches.open(CACHE); const hit = await c.match(new URL(url, ROOT)); if (hit) { const b = new Uint8Array(await hit.arrayBuffer()); onProg && onProg(b.length); return b; } } catch {}
  const b = await fetchBytes(url, onProg);
  try { c && await c.put(new URL(url, ROOT), new Response(b)); } catch {}
  return b;
}
const gunzip = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
const sec = t0 => ((performance.now() - t0) / 1e3).toFixed(1).replace(".", ",");

async function loadTTS(name, t0 = performance.now()) {
  const m = MODELS[name] || MODELS.bgmtts2, files = [m.text, ...m.dec], total = files.reduce((a, f) => a + f[1], 0), got = files.map(() => 0);
  const [textB, ...dB] = await Promise.all(files.map(([u], i) => fetchBytes(mv(u), g => { got[i] = g; status("Тегля модела…", Math.min(0.95, 0.95 * got.reduce((a, x) => a + x, 0) / total)); })));
  const voices = m.voices ? await fetch(new URL(mv(m.voices), ROOT)).then(r => r.json()) : ["woman"];
  status("Подготвям модела…", 0.96);
  for (const s of [textSess, decSess]) try { s && await s.release(); } catch {}
  [textSess, decSess] = await Promise.all([ort.InferenceSession.create(textB), ort.InferenceSession.create(concat(dB))]);
  VOICES = voices; HASV = textSess.inputNames.includes("voice");
  post({type: "ready", secs: sec(t0), voices: HASV ? VOICES : ["woman"], model: MODELS[name] ? name : "bgmtts2", defaults: DEFAULTS});
}

function ensureStress() {
  if (stressP) return stressP;
  stressP = (async () => {
    const t0 = performance.now(), name = stressModel;
    const m = (await fetch(new URL("stress/models.json", ROOT), {cache: "no-cache"}).then(r => r.json()))[name];
    const v = m.sha256.slice(0, 12), got = new Array(m.parts).fill(0), parts = new Array(m.parts);
    for (let i = 0; i < m.parts; i += 4)
      await Promise.all([...Array(Math.min(4, m.parts - i)).keys()].map(async k => {
        parts[i + k] = await cachedBytes(`stress/${name}.onnx.part${String(i + k).padStart(2, "0")}?v=${v}`, g => {
          got[i + k] = g; status(`Тегля модела за ударения (${name}, ${Math.round(m.bytes / 1e6)} MB)…`, Math.min(0.99, got.reduce((a, x) => a + x, 0) / m.bytes));
        });
      }));
    const vocab = new TextDecoder().decode(await fetchBytes("stress/vocab.txt"));
    status("Подготвям модела за ударения…", 1);
    const all = concat(parts); parts.length = 0;
    stressSess = await ort.InferenceSession.create(all);
    stress = createStress({vocabText: vocab, lex, g2p, names: null});
    status(`Моделът за ударения е готов (${sec(t0)} s)`, 1);
    try {
      await caches.delete("bgmtts-stress-v1");
      const c = await caches.open(CACHE);
      for (const req of await c.keys()) if (req.url.includes(`/stress/${name}.onnx.`) && !req.url.endsWith("v=" + v)) await c.delete(req);
    } catch {}
  })();
  stressP.catch(e => { stressP = null; status("Моделът за ударения не се зареди: " + (e.message || e)); });
  return stressP;
}

const I64 = (a, dims) => new ort.Tensor("int64", BigInt64Array.from(a.flat(), BigInt), dims);
async function stressText(text, noLex = false) {
  await ensureStress();
  const {feats, state} = stress.prepare(text, {noLex}), preds = [];
  for (const f of feats) {
    if (!f) { preds.push(null); continue; }
    const T = f.ids.length, {Nw, V} = f;
    const lg = (await stressSess.run({ids: I64(f.ids, [1, T]), att: I64(new Array(T).fill(1), [1, T]), tok_word: I64(f.tok_word, [1, T]),
      chars: I64(f.chars, [Nw, f.L]), vpos: I64(f.vpos, [Nw, V]), vmask: new ort.Tensor("bool", Uint8Array.from(f.vmask.flat()), [Nw, V]),
      cap: new ort.Tensor("float32", Float32Array.from(f.cap), [Nw])})).logits.data, p = [];
    for (let w = 0; w < Nw; w++) {
      let m = -Infinity, k = 0; for (let v = 0; v < V; v++) if (lg[w * V + v] > m) { m = lg[w * V + v]; k = v; }
      let z = 0; for (let v = 0; v < V; v++) z += Math.exp(lg[w * V + v] - m);
      p.push([k, 1 / z]);
    }
    preds.push(p);
  }
  return stress.finish(state, preds);
}

// frames per token: cumulative rounding (half to even, as numpy), then the rules
const INNER = [",", ";", ":", "—", "–", "…"];
function frames(ids, dur, speed, p) {
  const L = ids.length, d = new Array(L), SP = SYM.get(" ");
  const PU = new Set([...".,!?;:—…\"'«»“”–()"].map(c => SYM.get(c)).filter(x => x !== undefined));
  const IN = new Set(INNER.map(c => SYM.get(c)).filter(x => x !== undefined));
  let cum = 0, prev = 0;
  for (let i = 0; i < L; i++) {
    cum += dur[i] / speed;
    const fl = Math.floor(cum), fr = cum - fl, r = fr > 0.5 ? fl + 1 : fr < 0.5 ? fl : fl % 2 === 0 ? fl : fl + 1;
    d[i] = Math.max(1, r - prev); prev = r;
  }
  if (p.firstTokMax != null) d[0] = Math.min(d[0], p.firstTokMax);
  const moved = new Set();
  if (p.stopMaxFr > 0 || p.finalMaxFr > 0) {
    const ST = new Set([..."tdkgpbcɟ"].map(c => SYM.get(c)).filter(x => x !== undefined));
    for (let i = 1; i < L; i++) {
      const fin = i + 1 < L && (ids[i + 1] === SP || PU.has(ids[i + 1])) && ids[i] !== SP && !PU.has(ids[i]);
      let cap = Infinity;
      if (p.stopMaxFr > 0 && ST.has(ids[i])) cap = p.stopMaxFr;
      if (p.finalMaxFr > 0 && fin) cap = Math.min(cap, p.finalMaxFr);
      if (d[i] <= cap) continue;
      const extra = d[i] - cap; d[i] = cap;
      if (p.stopExcessToPause && i + 1 < L && (ids[i + 1] === SP || PU.has(ids[i + 1]))) { d[i + 1] += extra; moved.add(i + 1); }
    }
  }
  if (p.wordGapMax != null)
    for (let i = 1; i < L; i++)
      if (ids[i] === SP && !moved.has(i) && !PU.has(ids[i - 1]) && (i + 1 >= L || !PU.has(ids[i + 1]))) d[i] = Math.min(d[i], p.wordGapMax);
  if (p.pauseMul !== 1 || p.pauseMinFr || p.pauseMaxFr)  // punctuation inside the piece + the space after it
    for (let i = 1; i < L - 1; i++) {
      if (!IN.has(ids[i])) continue;
      const j = ids[i + 1] === SP ? i + 1 : i, tot = d[i] + (j > i ? d[j] : 0);
      let x = Math.round(tot * p.pauseMul);
      if (p.pauseMinFr) x = Math.max(x, p.pauseMinFr);
      if (p.pauseMaxFr) x = Math.min(x, p.pauseMaxFr);
      x = Math.max(j > i ? 2 : 1, x);
      if (j > i) { const a = Math.max(1, Math.round(x * d[i] / tot)); d[i] = a; d[j] = Math.max(1, x - a); } else d[i] = x;
    }
  return d;
}

function deEss(x, p) {
  if (!(p.deEssDb > 0) || x.length < 64) return x;
  const w = Math.tan(Math.PI * p.deEssHz / SR), q = Math.SQRT1_2, n = 1 / (1 + w / q + w * w);
  const b0 = n, b1 = -2 * n, b2 = n, a1 = 2 * (w * w - 1) * n, a2 = (1 - w / q + w * w) * n;
  const bq = (src, dst, rev) => { let x1 = 0, x2 = 0, y1 = 0, y2 = 0; const N = src.length;
    for (let k = 0; k < N; k++) { const i = rev ? N - 1 - k : k, v = src[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; dst[i] = y; } };
  const hb = new Float32Array(x.length); bq(x, hb, false); bq(hb, hb, true);   // zero-phase high band
  const sm = (e, ms) => { const a = Math.exp(-1 / (ms / 1e3 * SR)); let v = 0; for (let i = 0; i < e.length; i++) e[i] = v = a * v + (1 - a) * e[i]; v = 0; for (let i = e.length - 1; i >= 0; i--) e[i] = v = a * v + (1 - a) * e[i]; return e; };
  const eb = sm(hb.map(v => v * v), 4), ex = sm(Array.from(x, v => v * v), 4);
  const lo = p.deEssRatio, hi = Math.min(0.95, lo + 0.3), out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const r = eb[i] / (ex[i] + 1e-9), t = Math.min(1, Math.max(0, (r - lo) / (hi - lo)));
    out[i] = x[i] - (1 - 10 ** (-p.deEssDb * t * t * (3 - 2 * t) / 20)) * hb[i];
  }
  return out;
}

function gatePauses(w, p) {
  const B = 240, nb = Math.floor(w.length / B), ranges = [];
  if (!p.gate || nb < 3) return {w, ranges};
  const r = new Float32Array(nb); let pk = 0;
  for (let b = 0; b < nb; b++) { let e = 0; for (let i = b * B; i < b * B + B; i++) e += w[i] * w[i]; r[b] = Math.sqrt(e / B); if (r[b] > pk) pk = r[b]; }
  if (pk <= 0) return {w, ranges};
  const thr = pk * 10 ** (p.gateThrDb / 20), m = Math.max(1, Math.floor(p.gateMinMs / 10)), g = new Float32Array(nb).fill(1);
  // quiet runs (>= 2 blocks); a short quiet-ish blob between two of them (hum / "о" in a pause: max below
  // thr + gateBlobDb, at most gateBlobMs) joins them; then runs >= gateMinMs are silenced
  const q = [];
  for (let i = 0; i < nb;) {
    if (r[i] < thr) { let j = i; while (j < nb && r[j] < thr) j++; if (j - i >= 2) q.push([i, j]); i = j; } else i++;
  }
  const bthr = thr * 10 ** ((p.gateBlobDb || 0) / 20), bmax = Math.floor((p.gateBlobMs || 0) / 10), runs = [];
  for (const x of q) {
    const y = runs[runs.length - 1];
    if (y && p.gateBlobDb > 0 && x[0] - y[1] <= bmax) {
      let mx = 0; for (let b = y[1]; b < x[0]; b++) mx = Math.max(mx, r[b]);
      if (mx < bthr) { y[1] = x[1]; continue; }
    }
    runs.push([...x]);
  }
  for (const [i, j] of runs) if (j - i >= m) { g.fill(0, i, j); ranges.push([i * B, j * B]); }
  if (!ranges.length) return {w, ranges};
  const env = new Float32Array(w.length).fill(1);
  for (let b = 0; b < nb; b++) env.fill(g[b], b * B, b * B + B);
  const k = Math.round(p.gateFadeMs / 1e3 * SR), h = new Float32Array(2 * k + 1); let hs = 0;
  for (let i = 0; i <= 2 * k; i++) { h[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 1) / (2 * k + 2)); hs += h[i]; }
  const out = new Float32Array(w.length);
  for (let i = 0; i < w.length; i++) {
    const a = Math.max(0, i - k), z = Math.min(w.length - 1, i + k);
    if (env[a] === 1 && env[z] === 1) { out[i] = w[i]; continue; }
    let s = 0; for (let j = a; j <= z; j++) s += env[j] * h[j - i + k];
    out[i] = w[i] * s / hs;
  }
  return {w: out, ranges};
}

// cut the model's lead-in / tail silence (keep trimKeepMs), then the pause of the piece's last mark
function pauseFit(w, s, speed, p) {
  const B = 240, nb = Math.floor(w.length / B);
  if (nb < 3) return {w: w.slice(), a: 0, z: w.length, pad: 0, mark: ""};
  let peak = 0; for (let i = 0; i < w.length; i++) { const x = Math.abs(w[i]); if (x > peak) peak = x; }
  const rms = new Float32Array(nb);
  for (let b = 0; b < nb; b++) { let e = 0; for (let i = b * B; i < b * B + B; i++) e += w[i] * w[i]; rms[b] = Math.sqrt(e / B); }
  const loud = b => Math.sqrt(((b > 0 ? rms[b - 1] ** 2 : 0) / 2 + rms[b] ** 2 + (b < nb - 1 ? rms[b + 1] ** 2 : 0) / 2) / 2) > p.trimThr * peak;
  let first = 0; while (first < nb && !loud(first)) first++;
  if (first >= nb) return {w: w.slice(), a: 0, z: w.length, pad: 0, mark: ""};
  let last = nb - 1; while (last > first && !loud(last)) last--;
  const keep = Math.round(p.trimKeepMs / 1e3 * SR);
  const a = Math.max(0, first * B - keep), z = Math.min(w.length, (last + 1) * B + keep);
  const mark = s.replace(/["»“”'\s]+$/, "").slice(-1);
  const sec_ = p.endPause[mark] ?? p.endPause[""] ?? 0.65, pad = Math.round(SR * sec_ / speed);
  const out = new Float32Array(z - a + pad); out.set(w.subarray(a, z));
  return {w: out, a, z, pad, mark};
}

async function synthSentence(s, speed, vi, p, wantInfo) {
  const ipa = g2p.textToIpa(s), ids = [0], toks = ["∅"];
  for (const ch of ipa.replaceAll("-", " ")) { const i = SYM.get(ch); if (i !== undefined) { ids.push(i); toks.push(ch); } }
  const L = ids.length, V = HASV ? {voice: I64([vi], [1])} : {};
  const r1 = await textSess.run({tokens: I64(ids, [1, L]), ...V}), dur = r1.dur.data, d = frames(ids, dur, speed, p);
  let T = 0; for (let i = 0; i < L; i++) T += d[i];
  const aln = new Float32Array(L * T); let f = 0;
  for (let i = 0; i < L; i++) for (let k = 0; k < d[i]; k++) aln[i * T + f++] = 1;
  const M = {};
  if (decSess.inputNames.includes("fmask")) {  // pause frames: energy (and F0) controls of the generator turned down
    const PZ = new Set([..." .,!?;:—…\"'«»“”–()"].map(c => SYM.get(c)).filter(x => x !== undefined)), isP = new Uint8Array(T);
    const fm = new Float32Array(2 * T).fill(1), nm = new Float32Array(2 * T).fill(1);
    let o = 0; for (let i = 0; i < L; i++) { if (i === 0 || PZ.has(ids[i])) isP.fill(1, o, o + d[i]); o += d[i]; }
    if (p.pauseMask) for (let i = 0; i < T;) {
      if (isP[i]) { let j = i; while (j < T && isP[j]) j++; if (j - i >= p.pauseMaskMinFr) { nm.fill(1 - p.pauseNDepth, 2 * i, 2 * j); if (p.pauseF0Zero) fm.fill(0, 2 * i, 2 * j); } i = j; }
      else i++;
    }
    M.fmask = new ort.Tensor("float32", fm, [1, 2 * T]); M.nmask = new ort.Tensor("float32", nm, [1, 2 * T]);
  }
  const w0 = deEss((await decSess.run({h: r1.h, t_en: r1.t_en, aln: new ort.Tensor("float32", aln, [1, L, T]), ...V, ...M})).wav.data, p);
  const gn = 10 ** ((p.gainDb[vi] ?? 0) / 20);
  let pk = 0; for (let i = 0; i < w0.length; i++) { const x = Math.abs(w0[i] * gn); if (x > pk) pk = x; }
  const sc = pk > p.peakMax ? gn * p.peakMax / pk : gn;
  const g = gatePauses(w0.map(x => x * sc), p);
  const fit = pauseFit(g.w.subarray(0, Math.max(0, g.w.length - p.tailCut)), s, speed, p);
  const info = wantInfo ? {toks, frames: d, model: Array.from(dur, x => +(x / speed).toFixed(2)), decLen: w0.length, gated: g.ranges,
    trimA: fit.a, trimZ: fit.z, pad: fit.pad, mark: fit.mark} : null;
  return {wav: fit.w, ipa, info};
}

function wsola(x, rate, win = 720, tol = 240) {
  const nOut = Math.floor(x.length / rate);
  if (rate === 1) return x;
  if (!nOut) return x.subarray(0, 0);
  const hop = win >> 1, w = new Float32Array(win);
  for (let i = 0; i < win; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / win);
  const xp = new Float32Array(tol + x.length + win + tol + Math.floor(hop * rate) + 1); xp.set(x, tol);
  const out = new Float32Array(nOut + win); let prev = tol;
  for (let k = 0; k * hop < nOut; k++) {
    const target = tol + Math.round(k * hop * rate); let best = target;
    if (k > 0) {
      const lo = Math.max(0, target - tol), hi = target + tol; let bc = -Infinity;
      for (let s = lo; s <= hi; s++) { let c = 0; for (let j = 0; j < win; j++) c += xp[s + j] * xp[prev + hop + j]; if (c > bc) { bc = c; best = s; } }
    }
    for (let j = 0; j < win; j++) out[k * hop + j] += xp[best + j] * w[j];
    prev = best;
  }
  return out.subarray(0, nOut);
}

function pieces(text, p) {  // cut after splitMarks, join until joinMin characters
  const m = p.splitMarks.replace(/[\\\]^-]/g, "\\$&");
  const parts = text.replace(/\s+/g, " ").trim().match(new RegExp(`[^${m}]+[${m}]*["»“”]?\\s*`, "g")) || [], out = [];
  let cur = "";
  for (const s of parts) { cur = (cur + " " + s).trim(); if (cur.length >= p.joinMin) { out.push(cur); cur = ""; } }
  if (cur) out.push(cur);
  return out;
}

async function synth({id, text, speed, useStress, noLex, voice, params: over, info: wantInfo, variants}) {
  const p = over ? params(over) : P;
  const stopped = () => cancelled === id;
  const segs = [], push = (v, k, s) => { if (s.trim()) segs.push({v, k, s: s.trim()}); };
  let v = voice, k = 0, last = 0;
  for (const m of text.matchAll(VTAG)) { push(v, k, text.slice(last, m.index)); v = tagVoice(m[1]); k = +(m[2] || 0); last = m.index + m[0].length; }
  push(v, k, text.slice(last));
  for (const g of segs) g.s = aloneText(g.s) ?? g.s;
  if (useStress) {
    const sts = [];
    for (const g of segs) { if (stopped()) return post({type: "done", id, stopped: true}); const st = await stressText(g.s, !!noLex); g.s = st.text; sts.push({v: g.v, k: g.k, st}); }
    post({type: "stress", id, st: sts});
  }
  const ss = segs.flatMap(g => pieces(g.s, p).map(s => ({s, vi: Math.max(0, VOICES.indexOf(g.v)), v: g.v, k: g.k})));
  for (let i = 0; i < ss.length; i++) {
    if (stopped()) return post({type: "done", id, stopped: true});
    post({type: "progress", id, i, n: ss.length});
    speed = Number.isFinite(speed) && speed > 0 ? speed : 1;
    const vr = (variants && variants[ss[i].k]) || {}, pitch = vr.pitch || 1;
    const sp = speed * (vr.speed || 1) / pitch;  // след пресемплирането темпото става speed·vr.speed
    const stretch = p.stretchAbove != null && sp > p.stretchAbove;
    let {wav, ipa, info} = await synthSentence(ss[i].s, stretch ? 1 : sp, ss[i].vi, p, wantInfo);
    if (stretch) wav = wsola(wav, sp).slice();
    if (pitch !== 1) wav = resample(wav, pitch);
    post({type: "chunk", id, i, n: ss.length, wav, ipa, v: HASV ? ss[i].v : "woman", k: ss[i].k, sr: SR, text: ss[i].s, info: info && {...info, stretch: stretch ? speed : 0}}, [wav.buffer]);
  }
  post({type: "done", id});
}

async function init({threads, model, tts}) {
  const t0 = performance.now();
  stressModel = model;
  ort.env.wasm.wasmPaths = new URL("vendor/ort-1.20.1/", ROOT).href;
  ort.env.wasm.numThreads = threads;
  const files = [["g2p/num_stress.json?v=" + G2PV, 2e4], ["g2p/acronyms.json?v=" + G2PV, 3e5], ["g2p/en_bg.tsv.gz?v=" + G2PV, 4e5], ["stress/vocab.txt?v=" + G2PV, 6e5]];
  const [lexB, acrB, enB, vocB, sym] = await Promise.all([...files.map(([u]) => fetchBytes(u)), fetch(new URL("models/symbols.json", ROOT)).then(r => r.json())]);
  SYM = new Map(sym.map((s, i) => [s, i]));
  lex = new Lexicon(JSON.parse(new TextDecoder().decode(lexB)), new TextDecoder().decode(vocB));
  const acr = JSON.parse(new TextDecoder().decode(acrB)), en = parseEnLex(new TextDecoder().decode(await gunzip(enB)));
  g2p = createG2P({lex, en, acr: {bg: new Map(Object.entries(acr.bg)), latin: new Map(Object.entries(acr.latin))}});
  g2p.textToIpa("Проба.");
  await loadTTS(tts, t0);
}

// заявките се изпълняват една по една: смяна на модела не бива да освобождава сесиите
// по средата на синтез (на телефон тегленето на 37 MB трае и синтезът върви междувременно).
// cancel е веднага — синтезът го проверява между изреченията.
let queue = Promise.resolve();
self.onmessage = ({data: m}) => {
  if (m.type === "cancel") { cancelled = m.id; return; }
  // моделът за ударения се тегли отстрани (не пипа TTS сесиите) — синтезът не го чака без нужда
  if (m.type === "stress") { ensureStress().catch(e => post({type: "error", where: "stress", msg: e.message || String(e)})); return; }
  queue = queue.then(() => handle(m));
};
async function handle(m) {
  try {
    if (m.type === "init") await init(m);
    else if (m.type === "synth") await synth(m);
    else if (m.type === "model") await loadTTS(m.tts);
    else if (m.type === "params") { P = params(m.params); post({type: "params", params: P}); }  // defaults for later calls
  } catch (e) { post({type: "error", id: m.id, where: m.type, msg: e.message || String(e)}); }
}
