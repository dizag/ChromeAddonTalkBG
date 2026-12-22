// Диктуването без браузър: истинският Dictation с подставени микрофон, разпознаване и часовник.
import assert from "node:assert/strict";
import { test, mock } from "node:test";
import { Dictation } from "./web/dictation/dictation.js";
import { EngineAfterDownload } from "./web/dictation/speech/engine-after-download.js";
import { MODELS, SEGMENTER } from "./web/dictation/config.js";
import { describeError } from "./web/dictation/ui/error-text.js";

const TIMING = { silenceMs: 8000, longestMs: 20000, idleMs: 30000 };
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

function setup({ access = async () => {}, start = async () => {} } = {}) {
  const log = [], sources = [];
  const microphone = {
    requestAccess: access,
    createSource() {
      const source = { open: false, async start(onSamples) { await start(); source.open = true; source.send = onSamples; }, stop() { source.open = false; } };
      sources.push(source);
      return source;
    },
  };
  const engine = {
    loads: 0, disposed: 0, heard: 0, finishes: 0, onEvent() {},
    load() { this.loads++; }, accept() { this.heard++; }, finish() { this.finishes++; }, dispose() { this.disposed++; },
  };
  const dictation = new Dictation({ microphone, engine, timing: TIMING, emit: e => log.push(e) });
  const say = (type, more = {}) => engine.onEvent({ type, ...more });
  const listen = async () => { dictation.start(); await settle(); if (!dictation.loaded) { say("ready"); await settle(); } };
  return { dictation, engine, log, sources, say, listen, ends: () => log.filter(e => e.type === "end").map(e => e.text), errors: () => log.filter(e => e.type === "error").map(e => e.error.name) };
}

test("първата пауза затваря микрофона и дава текста", async () => {
  const t = setup();
  await t.listen();
  t.sources[0].send(new Float32Array(4), 48000);
  t.say("partial", { text: "иван" });
  t.say("phrase", { text: "иван вазов" });
  assert.equal(t.sources[0].open, false);
  t.say("finished");
  assert.deepEqual(t.ends(), ["иван вазов"]);
  assert.deepEqual(t.log.filter(e => e.type === "text").map(e => e.text), ["иван", "иван вазов"]);
  assert.equal(t.engine.heard, 1);
  t.dictation.dispose();
});

test("второ диктуване не зарежда модела пак и започва с празен текст", async () => {
  const t = setup();
  await t.listen(); t.say("phrase", { text: "тютюн" }); t.say("finished");
  await t.listen(); t.say("phrase", { text: "под игото" }); t.say("finished");
  assert.deepEqual(t.ends(), ["тютюн", "под игото"]);
  assert.equal(t.engine.loads, 1);
  t.dictation.dispose();
});

test("отказан микрофон: грешка преди да се сваля каквото и да е", async () => {
  const t = setup({ access: async () => { throw new DOMException("Permission denied", "NotAllowedError"); } });
  t.dictation.start(); await settle();
  assert.deepEqual(t.errors(), ["NotAllowedError"]);
  assert.equal(t.engine.loads, 0);
  assert.equal(t.dictation.active, false);
});

test("без мрежа: грешка, после нов опит работи", async () => {
  const t = setup();
  t.dictation.start(); await settle();
  t.say("error", { name: "DownloadError", message: "x" }); await settle();
  assert.deepEqual(t.errors(), ["DownloadError"]);
  await t.listen();
  assert.equal(t.sources.at(-1).open, true);
  t.dictation.dispose();
});

test("отказ по време на зареждане не пуска микрофона по-късно", async () => {
  const t = setup();
  t.dictation.start(); await settle();
  t.dictation.stop();
  t.say("ready"); await settle();
  assert.equal(t.sources.length, 0);
  assert.equal(t.dictation.active, false);
  assert.deepEqual(t.errors(), []);
});

test("отказ, докато микрофонът още се отваря, го затваря", async () => {
  let open; const t = setup({ start: () => new Promise(r => { open = r; }) });
  t.dictation.start(); await settle(); t.say("ready"); await settle();
  t.dictation.cancel(); open(); await settle();
  assert.equal(t.sources[0].open, false);
});

test("тишина: спира сам; паметта се връща след бездействие", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const t = setup();
    await t.listen();
    mock.timers.tick(TIMING.silenceMs);
    assert.equal(t.sources[0].open, false);
    t.say("finished");
    assert.deepEqual(t.ends(), [""]);
    assert.equal(t.dictation.loaded, true);
    mock.timers.tick(TIMING.idleMs);
    assert.equal(t.dictation.loaded, false);
  } finally { mock.timers.reset(); }
});

function afterDownload() {
  let finish; const listeners = new Set(), events = [];
  const download = { loadedBytes: 5, pending: new Promise(r => { finish = r; }), watch(f) { listeners.add(f); return () => listeners.delete(f); } };
  const inner = { loads: 0, load() { this.loads++; }, dispose() {} };
  const engine = new EngineAfterDownload(inner, download);
  engine.onEvent = e => events.push(e.loadedBytes ?? e.type);
  return { download, inner, engine, events, listeners, finish };
}

test("натискане по време на фоновото сваляне го изчаква и показва докъде е", async () => {
  const t = afterDownload();
  t.engine.load(); for (const f of t.listeners) f(9);
  await settle();
  assert.equal(t.inner.loads, 0);
  t.finish(); await settle();
  assert.equal(t.inner.loads, 1);
  assert.deepEqual(t.events, [5, 9]);
  assert.equal(t.listeners.size, 0);
});

test("отказ, докато чака фоновото сваляне, не зарежда модела", async () => {
  const t = afterDownload();
  t.engine.load(); t.engine.dispose(); t.finish(); await settle();
  assert.equal(t.inner.loads, 0);
});

test("обявеният размер покрива файловете на модела", () => {
  for (const m of MODELS) {
    const models = [SEGMENTER, ...m.files].reduce((sum, f) => sum + f.bytes, 0) / 1e6;
    assert.ok(models < m.megabytes && models > m.megabytes * 0.85, `${m.id}: ${models}`);
  }
});

test("грешките са на човешки език", () => {
  for (const name of ["NotAllowedError", "NotFoundError", "NotReadableError", "UnsupportedError", "DownloadError"])
    assert.doesNotMatch(describeError(Object.assign(new Error("raw"), { name })), /raw/);
});
