// BG Reader Voices — четец. Използва script.js (разпознаване на говорители) + js/worker.js (TTS).
(() => {
  const $ = id => document.getElementById(id);
  const list = $("list"), stat = $("stat"), sub = $("sub");
  const btnPlay = $("b-play"), btnStop = $("b-stop"), btnPrev = $("b-prev"), btnNext = $("b-next");
  const speedEl = $("speed"), volEl = $("vol"), stressEl = $("stress"), modelEl = $("model");
  const pasteBox = $("paste-box"), pasteEl = $("paste");
  const charsEl = $("chars");
  // настройките са popover; без поддръжка (стари браузъри) остават видими в лентата
  const setEl = $("settings"), btnSet = $("b-set");
  if (!Object.hasOwn(HTMLElement.prototype, "popover")) { setEl.removeAttribute("popover"); btnSet.hidden = true; }
  else setEl.addEventListener("toggle", e => btnSet.setAttribute("aria-expanded", e.newState === "open"));
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

  // съобщението в лентата е role=status: пишем само при промяна, за да не се повтаря от екранния четец
  // „…“ в края = нещо се случва: въртящ се индикатор (и лента, ако знаем колко остава)
  const spin = $("spin"), prog = $("prog");
  function setBusy(on, frac) {
    spin.hidden = !on;
    prog.hidden = !(on && frac != null && frac < 1);
    if (!prog.hidden) prog.value = frac;
  }
  function setStat(t, frac) {
    if (stat.textContent !== t) stat.textContent = t;
    setBusy(t.endsWith("…"), frac);
  }
  function setPlaying(on) {
    btnPlay.querySelector("use").setAttribute("href", on ? "#i-pause" : "#i-play");
    btnPlay.setAttribute("aria-label", on ? "Пауза" : "Пусни");
  }

  // гласове = модел + вариант. Вариантите са „виртуални“ гласове: малко по-нисък/висок тон (пресемплиране
  // в worker-а, темпото се пази) и лек еквалайзер тук. 1 = разказвачът: същият глас, 15% по-бързо.
  const VARIANTS = [
    {},
    { speed: 1.15 },
    { pitch: 0.94, eq: "warm" },
    { pitch: 1.05, eq: "bright" },
  ];
  const ALL_F = ["жена", "жена2", "жена3"], ALL_M = ["мъж", "мъж2"];
  // ред на смяна за героите: първо чистите гласове, после вариантите им.
  // Женските са от най-високия към най-ниския (≈180, 148, 133 Hz): главната героиня да не звучи като мъж
  const POOL = {
    m: ["мъж2", "мъж", "мъж2:2", "мъж:3", "мъж:2", "мъж2:3"],
    f: ["жена3", "жена2", "жена", "жена3:2", "жена2:3", "жена:3", "жена3:3", "жена2:2", "жена:2"],
  };
  // разказвачът: „според книгата“ (жена, ако разказва героиня; мъж, ако не е уточнено) или изрично избран глас
  const AUTO = "auto", NARR_BY_GENDER = { m: "мъж", f: "жена3" };
  const genderOf = v => ALL_F.includes(v) ? "f" : "m";
  let narrChoice = AUTO, NARR = NARR_BY_GENDER.m;
  function setNarrator(v) { narrChoice = [...ALL_F, ...ALL_M].includes(v) ? v : AUTO; NARR = narratorFor(null); }
  function narratorFor(gender) { return narrChoice === AUTO ? NARR_BY_GENDER[gender || "m"] : narrChoice; }
  const NARR_V = () => NARR + ":1";
  const vlabel = v => { const [b, k] = v.split(":"); return b + ({ 1: " (разказвач)", 2: " нисък", 3: " висок" }[k] || ""); };
  // "мъж" в стария ключ беше и стойността по подразбиране, затова не се брои за изричен избор
  const NARR_KEY = "narrator2";
  function savedNarrator() {
    const old = localStorage.getItem("narrator");
    return localStorage.getItem(NARR_KEY) || (old === "мъж" ? AUTO : old);
  }
  try { setNarrator(savedNarrator()); } catch (e) { setNarrator(AUTO); }
  const BG = window.BGGlas || (typeof require === "function" ? require("./script.js") : null);
  // разширение (chrome-extension://) или уеб приложение (PWA)
  const IS_EXT = typeof chrome !== "undefined" && !!(chrome.runtime && chrome.runtime.id);

  let worker = null, ready = false;
  let AC = null, master = null, eqOut = {};
  // по един еквалайзер на вариант (споделен от всички парчета): по-топъл/по-светъл тембър
  function voiceOut(k) {
    const eq = (VARIANTS[k] || {}).eq;
    if (!eq) return master;
    if (eqOut[eq]) return eqOut[eq];
    const sh = (type, f, g) => { const n = AC.createBiquadFilter(); n.type = type; n.frequency.value = f; n.gain.value = g; return n; };
    const chain = eq === "warm" ? [sh("lowshelf", 220, 3), sh("highshelf", 4000, -3)] : [sh("lowshelf", 180, -3), sh("peaking", 2800, 2.5), sh("highshelf", 6000, 1.5)];
    chain.reduce((a, b) => (a.connect(b), b)).connect(master);
    return (eqOut[eq] = chain[0]);
  }
  // qi = следващият блок за синтез, pq = блокът, който звучи сега (синтезът върви един блок напред)
  let play = { audioSec: 0, mode: "idle", gen: 0, queue: [], qi: 0, pq: 0, curId: 0, at: 0, nodes: [], stopped: false, byId: new Map(), inFlight: 0 };
  let doc = null; // {title, source, blocks}
  let scriptData = null;
  let chapterMap = null; // {nextUrl}

  // ---------- скрипт от блокове ----------
  function newChain() { return { lastKey: null, recent: [], slot: null, map: new Map() }; }

  // knownNarrator: полът от предишната глава, ако тази сама не го издава
  function buildScript(blocks, knownNarrator) {
    // предварително минаване по цялата книга: пол на имената (каза тя, казала, госпожа…) и кой говори
    const genders = BG.inferGenders ? BG.inferGenders(blocks) : null;
    const c1 = newChain(), speakers = [], seen = new Set();
    c1.genders = genders;
    for (const b of blocks) {
      for (const p of BG.parseBlock(b, c1)) {
        if (p.voice && !seen.has(p.voice.key)) { seen.add(p.voice.key); speakers.push(p.voice); c1.map.set(p.voice.key, p.voice); }
      }
    }
    const c2 = newChain();
    c2.genders = genders;
    for (const s of speakers) c2.map.set(s.key, s);
    const self = (genders && genders.narrator) || knownNarrator || null;
    NARR = narratorFor(self);
    const voiceMap = { narr: NARR_V() };
    // героят, който разказва, говори със своя глас и в репликите; никой друг не го получава
    const sameVoice = !!self && self === genderOf(NARR);
    if (sameVoice) voiceMap[BG.SELF_KEY] = NARR;
    const pool = g => sameVoice ? POOL[g].filter(v => v !== NARR) : POOL[g];
    const VP_M = pool("m"), VP_F = pool("f");
    let fi = 0, mi = 0;
    // анонимните събеседници: двама от един пол да звучат различно
    const pin = { "#u1": VP_M[0], "#u3": VP_M[1 % VP_M.length], "#u2": VP_F[0], "#u4": VP_F[1 % VP_F.length] };
    for (const s of speakers) {
      if (s.key === "narr" || voiceMap[s.key]) continue;
      if (pin[s.key]) { voiceMap[s.key] = pin[s.key]; continue; } // разказвачът е от настройките, не по „пола“ си
      if (s.gender === "f") voiceMap[s.key] = VP_F[fi++ % VP_F.length];
      else if (s.gender === "m") voiceMap[s.key] = VP_M[mi++ % VP_M.length];
      else voiceMap[s.key] = VP_M[mi++ % VP_M.length];
    }
    // части с единен глас, после пакети до ~900 знака (работещо с едно synth изречение наведнъж)
    const parts = [], lines = {};
    blocks.forEach((b, bi) => {
      for (const p of BG.parseBlock(b, c2)) {
        lines[p.voiceKey || "narr"] = (lines[p.voiceKey || "narr"] || 0) + 1;
        const v = voiceMap[p.voiceKey] || NARR_V();
        const last = parts[parts.length - 1];
        if (last && last.v === v && last.bi === bi) { last.text += " " + p.text; last.parts.push(p); }
        else parts.push({ v, text: p.text, bi, parts: [p], who: (p.voice && p.voice.name) || "разказвач" });
      }
    });
    const batches = [];
    for (const p of parts) {
      const chunk = "[" + p.v + "] " + p.text;
      const last = batches[batches.length - 1];
      if (last && last.text.length + chunk.length <= 900) { last.text += " " + chunk; last.parts.push(p); }
      else batches.push({ text: chunk, bi: p.bi, parts: [p] });
    }
    return { batches, speakers, voiceMap, lines, narrator: self };
  }

  // ---------- UI ----------
  function renderDoc(title, blocks) {
    const sc = buildScript(blocks, doc.narrator);
    doc.narrator = sc.narrator;
    scriptData = sc;
    play.queue = sc.batches; play.qi = 0; play.pq = 0;
    hl = null;
    const frag = document.createDocumentFragment();
    for (const b of sc.batches) {
      const div = document.createElement("div");
      div.className = "bl";
      b.div = div;
      b.els = []; b.keys = [];
      for (const p of b.parts) {
        const sp = document.createElement("span");
        sp.className = "vt";
        sp.textContent = p.text + " ";
        sp.title = p.who + " · " + vlabel(p.v);
        div.appendChild(sp);
        b.els.push(sp); b.keys.push(norm(p.text));
      }
      frag.appendChild(div);
    }
    list.replaceChildren(frag);
    // само кратка статистика: колко героя (мъже/жени) и колко различни гласа ги четат
    const heroes = sc.speakers.filter(sp => sp.key !== "narr" && !sp.key.startsWith("@") && !sp.key.startsWith("#") && sc.lines[sp.key]);
    const used = new Set([NARR_V()]);
    for (const k in sc.lines) used.add(sc.voiceMap[k] || NARR_V());
    const m = heroes.filter(h => h.gender === "m").length, f = heroes.filter(h => h.gender === "f").length;
    const plural = (n, one, many) => n + " " + (n === 1 ? one : many);
    charsEl.textContent = [
      plural(used.size, "глас", "гласа"),
      heroes.length ? plural(heroes.length, "герой", "героя") + " (" + [m && plural(m, "мъж", "мъже"), f && plural(f, "жена", "жени")].filter(Boolean).join(", ") + ")" : "само разказвач",
    ].join(" · ");
    charsEl.hidden = false;
    sub.textContent = title;
  }

  // само букви и цифри: синтезът може да промени пунктуацията/интервалите на изречението
  const norm = t => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  let hl = null; // {b: пакет, i: индекс на текущата реплика}
  // търси изречението само в пакета, който се чете, напред от текущата реплика; без съвпадение — оставя старото
  function highlight(b, partText) {
    if (!b || !b.els) return;
    const k = norm(partText).slice(0, 30);
    if (!k) return;
    const from = hl && hl.b === b ? hl.i : 0;
    let i = -1;
    for (let j = from; j < b.keys.length; j++) if (b.keys[j].includes(k) || k.startsWith(b.keys[j].slice(0, 30))) { i = j; break; }
    if (i < 0) return;
    if (hl && hl.b === b && hl.i === i) return;
    if (hl) { hl.b.els[hl.i].classList.remove("cur"); if (hl.b !== b) hl.b.div.classList.remove("reading"); }
    hl = { b, i };
    const el = b.els[i];
    el.classList.add("cur");
    b.div.classList.add("reading");
    showNow(b.parts[i]);
    if ($("autoscroll").checked) el.scrollIntoView({ block: "center", behavior: reduceMotion.matches ? "auto" : "smooth" });
  }
  function clearHighlight() {
    if (hl) { hl.b.els[hl.i].classList.remove("cur"); hl.b.div.classList.remove("reading"); }
    hl = null; nowBtn.hidden = true;
  }
  // „Чете: Мария“ — кой говори в момента; клик връща към мястото (ако си превъртял другаде)
  const nowBtn = $("now"), nowT = $("now-t");
  function showNow(p) {
    const pct = play.queue.length ? Math.round(100 * play.pq / play.queue.length) : 0;
    nowT.textContent = (p.who === "разказвач" ? "Разказвач" : "Чете: " + p.who) + " · " + pct + "%";
    nowBtn.hidden = false;
  }
  nowBtn.onclick = () => {
    if (!pasteBox.hidden) showBook();
    const el = hl ? hl.b.els[hl.i] : null;
    if (el) el.scrollIntoView({ block: "center", behavior: reduceMotion.matches ? "auto" : "smooth" });
  };

  // ---------- плъзгане на звука ----------
  function ensureAC() {
    // iOS: без това Web Audio мълчи, когато телефонът е на безшумен режим
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}
    if (!AC) {
      AC = new (window.AudioContext || window.webkitAudioContext)();
      master = AC.createGain();
      master.gain.value = +volEl.value;
      master.connect(AC.destination);
      eqOut = {};
    }
    if (AC.state === "suspended") AC.resume();
  }

  function resetPlay() {
    play.stopped = true;
    for (const n of play.nodes) { try { n.stop(); } catch (e) {} }
    play.nodes = []; play.gen++;
    if (play.inFlight && worker) worker.postMessage({ type: "cancel", id: play.inFlight });
    play.inFlight = 0; play.byId.clear();
  }

  function startPlay(fromQ) {
    document.dispatchEvent(new CustomEvent("tralala:reading")); // който слуша микрофона, да спре
    if (!ready) { play.mode = "pending"; play.qi = play.pq = fromQ; setStat("Моделите се зареждат — четенето ще тръгне само…"); return; }
    resetPlay();
    clearHighlight();
    ensureAC();
    const gen = play.gen;
    play.mode = "play"; play.stopped = false;
    play.qi = play.pq = fromQ; play.at = 0;
    setPlaying(true);
    setStat("Подготвям гласа…");
    sendBatch(gen);
  }

  // следващият блок се синтезира, докато текущият още звучи — без пауза между тях.
  // Най-много един блок в работа и не повече от AHEAD секунди готов звук напред.
  const AHEAD = 25;
  function sendBatch(gen) {
    if (gen !== play.gen || play.stopped || play.inFlight) return;
    if (play.qi >= play.queue.length) { if (!play.nodes.length) onDocEnd(gen); return; }
    const qi = play.qi++, b = play.queue[qi];
    const id = ++play.curId;
    play.byId.set(id, { b, qi });
    play.inFlight = id;
    if (!play.nodes.length) setBusy(true); // нищо не звучи — чакаме първия звук
    worker.postMessage({
      type: "synth", id, text: b.text,
      speed: +speedEl.value, useStress: stressEl.checked, noLex: false, voice: NARR, variants: VARIANTS,
    });
  }

  function pump(gen) {
    if (play.mode !== "play" || gen !== play.gen) return;
    if (play.inFlight) return;
    if (play.qi < play.queue.length) { if (play.at - AC.currentTime < AHEAD) sendBatch(gen); }
    else if (!play.nodes.length) onDocEnd(gen);
  }
  function onDocEnd(gen) {
    // следваща глава от същия източник
    if (!chapterMap || !chapterMap.nextUrl) {
      play.mode = "idle"; setPlaying(false); clearHighlight();
      savePos(play.queue.length);
      setStat("Край");
      return;
    }
    setStat("Следваща глава…");
    loadChapter(chapterMap.nextUrl, gen).then(ok => { if (!ok) { play.mode = "idle"; setPlaying(false); setStat("Няма следваща глава"); } });
  }

  // ---------- източници ----------
  const CHITANKA = "https://chitanka.info";
  const isChitanka = u => { try { const x = new URL(u); return x.origin === CHITANKA && /^\/text\/\d+/.test(x.pathname); } catch (e) { return false; } };
  function findNext(url, d) {
    if (!isChitanka(url)) return null;
    const curNum = +(url.match(/\/text\/(\d+)/) || [])[1] || 0;
    const nums = new Set();
    for (const a of d.querySelectorAll("a[href*='/text/']")) {
      const m = a.getAttribute("href").match(/\/text\/(\d+)/);
      if (m) nums.add(+m[1]);
    }
    const next = [...nums].filter(n => n > curNum).sort((a, b) => a - b)[0];
    return next ? CHITANKA + "/text/" + next : null;
  }
  async function detectNext(url) {
    if (!isChitanka(url)) return null;
    try {
      const r = await fetch(url, { credentials: "omit" });
      if (!r.ok || new URL(r.url).origin !== CHITANKA) return null;
      return findNext(url, new DOMParser().parseFromString(await r.text(), "text/html"));
    } catch (e) { return null; }
  }
  async function loadChapter(url, gen) {
    if (!isChitanka(url)) return false;
    try {
      const r = await fetch(url, { credentials: "omit" });
      if (!r.ok || new URL(r.url).origin !== CHITANKA) return false;
      const html = await r.text();
      const d = new DOMParser().parseFromString(html, "text/html");
      const root = d.getElementById("textstart") || d.querySelector(".text-content-main") || d.querySelector("article");
      if (!root) return false;
      const blocks = [];
      for (const el of root.querySelectorAll("p, h2, h3, blockquote")) {
        for (const line of (el.textContent || "").split("\n")) {
          const t = line.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
          if (t && t.length > 1) blocks.push(t);
        }
      }
      if (!blocks.length) return false;
      chapterMap = { nextUrl: findNext(url, d) };
      const title = (d.querySelector("title") || {}).textContent || url;
      doc = { title: title.slice(0, 80), blocks, source: url, narrator: doc && doc.narrator };
      renderDoc(doc.title, blocks);
      remember(null);
      sendBatch(gen);
      return true;
    } catch (e) { setStat("Грешка: " + e.message); return false; }
  }

  // ---------- старт ----------
  function boot() {
    worker = new Worker("js/worker.js", { type: "module" });
    worker.onmessage = ({ data: m }) => {
      const gen = play.gen;
      if (m.type === "status") {
        // фоновото теглене на модела за ударения не бива да скрива индикатора на синтеза
        if (play.mode === "play" && !spin.hidden && !m.text.endsWith("…")) { stat.textContent = m.text; return; }
        setStat(m.text, m.frac); return;
      }
      if (m.type === "ready") {
        ready = true; document.dispatchEvent(new CustomEvent("tralala:ready")); setStat("Готово (" + m.secs + " s, " + m.model + ")");
        worker.postMessage({ type: "stress" });
        if (play.mode === "play" || play.mode === "pending") startPlay(play.pq);
        return;
      }
      if (m.type === "error" && m.id && m.id === hint.id) { stopHint(); return; }
      if (m.type === "error") { setStat("Грешка: " + m.msg); play.mode = "idle"; setPlaying(false); return; }
      if (m.id && m.id === hint.id) {
        if (m.type === "done" || m.type === "error") { hint.synthDone = true; hintMaybeEnd(); return; }
        if (m.type !== "chunk" || doc) return;
        const buf = AC.createBuffer(1, m.wav.length, m.sr);
        buf.copyToChannel(m.wav, 0);
        const src = AC.createBufferSource();
        src.buffer = buf; src.connect(master);
        // всяко изречение идва отделно — нареждаме ги едно след друго, иначе звучат едновременно
        hint.at = Math.max(hint.at, AC.currentTime + 0.05);
        src.start(hint.at);
        hint.at += (m.wav.length + 4320) / m.sr;
        hint.nodes.push(src);
        src.onended = () => { hint.nodes = hint.nodes.filter(n => n !== src); hintMaybeEnd(); };
        return;
      }
      const job = play.byId.get(m.id);
      if (play.mode !== "play" || !job) return;
      if (m.type === "chunk") {
        if (stat.textContent === "Подготвям гласа…") setStat(""); else setBusy(false);
        play.audioSec = (play.audioSec || 0) + m.wav.length / m.sr;
        const b = job.b, text = m.text;
        const buf = AC.createBuffer(1, m.wav.length, m.sr);
        buf.copyToChannel(m.wav, 0);
        const src = AC.createBufferSource();
        src.buffer = buf; src.connect(voiceOut(m.k));
        play.at = Math.max(play.at, AC.currentTime + 0.05);
        src.start(play.at);
        // осветяваме изречението, когато наистина започне да звучи
        setTimeout(() => {
          if (gen !== play.gen) return;
          if (play.pq !== job.qi) { play.pq = job.qi; savePos(job.qi); }
          highlight(b, text);
        }, Math.max(0, (play.at - AC.currentTime) * 1000));
        play.at += (m.wav.length + 4320) / m.sr; // +180 ms междупунктуационна пауза
        play.nodes.push(src);
        src.onended = () => {
          play.nodes = play.nodes.filter(n => n !== src);
          if (play.nodes.length === 0 && play.mode === "play") play.at = Math.max(play.at, AC.currentTime + 0.2);
          pump(gen);
        };
      } else if (m.type === "done") {
        play.byId.delete(m.id);
        if (play.inFlight === m.id) play.inFlight = 0;
        pump(gen); // следващият блок — веднага, докато този още звучи
      }
    };
    worker.onerror = e => { setStat("Worker: " + (e.message || "грешка")); };
    worker.postMessage({ type: "init", threads: 1, model: "small", tts: modelEl.value });
  }

  // управление
  // без отворена книга „Пусни“ не мълчи: казва какво да направиш (и го пише)
  // интонацията идва от пунктуацията: „!“ — оживено, „?“ накрая — закачливо нагоре
  const HINT = "Първо си избери книга! Обещавам да не прескачам скучното… Хмм, или да ти прочета „Общите условия“?";
  // по-бързо от четенето и с по-къси паузи между изреченията (по подразбиране „…“ спира над секунда)
  const HINT_SPEED = 1.3, HINT_PARAMS = { endPause: { ".": 0.3, "?": 0.35, "!": 0.3, "…": 0.4, "": 0.3 }, pauseMul: 0.7 };
  const hint = { id: 0, nodes: [], at: 0, on: false, synthDone: false };
  // докато подсказката звучи, бутонът е „Пауза“ и я спира; после пак „Пусни“
  function stopHint() {
    if (hint.id && worker) worker.postMessage({ type: "cancel", id: hint.id });
    for (const n of hint.nodes) { try { n.stop(); } catch (e) {} }
    hint.nodes = []; hint.at = 0; hint.id = 0;
    if (hint.on) { hint.on = false; if (play.mode !== "play") setPlaying(false); }
  }
  function hintMaybeEnd() { if (hint.on && hint.synthDone && !hint.nodes.length) stopHint(); }
  function sayHint() {
    setStat("👇 Посочи книга — аз ще я прочета."); // целият HINT не се събира в реда; казва се на глас
    stopHint();
    const home = document.querySelector("#samples-card:not([hidden]), #recent-card:not([hidden]), #cb:not([hidden])");
    if (home) home.scrollIntoView({ behavior: "smooth", block: "nearest" });
    if (!ready || !worker) return;
    hint.id = "hint" + Date.now(); hint.on = true; hint.synthDone = false;
    setPlaying(true);
    worker.postMessage({ type: "synth", id: hint.id, text: "[" + NARR + "] " + HINT, speed: Math.max(HINT_SPEED, +speedEl.value), useStress: stressEl.checked, noLex: false, voice: NARR, params: HINT_PARAMS });
  }
  btnPlay.onclick = () => {
    if (!doc) { ensureAC(); if (hint.on) stopHint(); else sayHint(); return; }
    ensureAC(); // в рамките на жеста (iOS/Android иначе не пускат звук)
    if (play.mode === "play" || play.mode === "pending") { resetPlay(); play.mode = "pause"; setPlaying(false); setBusy(false); savePos(play.pq); setStat("Пауза — ▶ продължава оттам"); return; }
    startPlay(play.mode === "pause" ? play.pq : 0);
  };
  btnStop.onclick = () => { stopHint(); resetPlay(); play.mode = "idle"; setPlaying(false); clearHighlight(); setStat(ready ? "" : stat.textContent); };
  btnPrev.onclick = () => { if (play.mode !== "idle") startPlay(Math.max(0, play.pq - 1)); };
  btnNext.onclick = () => { if (play.mode !== "idle") startPlay(Math.min(play.queue.length - 1, play.pq + 1)); };
  volEl.oninput = () => { if (master) master.gain.value = +volEl.value; };
  const narrEl = $("narr");
  narrEl.value = narrChoice;
  narrEl.onchange = () => {
    setNarrator(narrEl.value);
    try { localStorage.setItem(NARR_KEY, narrChoice); } catch (e) {}
    if (!doc) return;
    // гласовете се разпределят наново; четенето продължава от същия блок
    const was = play.mode, at = play.pq;
    resetPlay(); clearHighlight();
    renderDoc(doc.title, doc.blocks);
    play.qi = play.pq = Math.min(at, play.queue.length - 1);
    if (was === "play" || was === "pending") startPlay(play.pq);
    else { play.mode = was === "pause" ? "pause" : "idle"; setPlaying(false); }
  };
  // смяна на модела по време на четене: спираме чисто и продължаваме от същия блок, щом новият е готов
  // (иначе старият звук и новият се застъпват, а четенето скача назад)
  modelEl.onchange = () => {
    if (!worker) return;
    if (play.mode === "play") { const at = play.pq; resetPlay(); clearHighlight(); play.mode = "pending"; play.qi = play.pq = at; }
    ready = false; setStat("Сменям модела…");
    worker.postMessage({ type: "model", tts: modelEl.value });
  };
  speedEl.oninput = () => { $("sv").textContent = (+speedEl.value).toFixed(2).replace(".", ","); };
  document.addEventListener("keydown", e => {
    // Space = пусни/пауза, но не върху бутони, полета и плъзгачи (там Space има собствено действие)
    if (e.code !== "Space" || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest && e.target.closest("button, select, a, input, textarea, summary, [contenteditable]")) return;
    e.preventDefault(); btnPlay.onclick();
  });

  // ---------- последно четени (IndexedDB: кратко описание + текстът отделно) ----------
  const RECENT_MAX = 6;
  let dbp = null, rec = null; // rec = описанието на отворения документ
  function db() {
    return dbp ||= new Promise((res, rej) => {
      const r = indexedDB.open("glas", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("recent", { keyPath: "id" }); r.result.createObjectStore("texts"); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  function idb(stores, mode, fn) {
    return db().then(d => new Promise((res, rej) => {
      const t = d.transaction(stores, mode), q = fn(...[].concat(stores).map(n => t.objectStore(n)));
      t.oncomplete = () => res(q && q.result); t.onerror = t.onabort = () => rej(t.error);
    }));
  }
  const recentAll = () => idb("recent", "readonly", s => s.getAll()).then(a => (a || []).sort((x, y) => y.at - x.at)).catch(() => []);
  function docId(ref, title, blocks) {
    if (ref) return "ch:" + ref;
    let h = 2166136261; const s = title + "\n" + blocks.length + "\n" + blocks.slice(0, 30).join("\n");
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return "d:" + (h >>> 0).toString(36);
  }
  // при отваряне: ако документът е четен преди — ▶ продължава оттам
  async function remember(ref) {
    rec = null;
    const d = doc, id = docId(ref, d.title, d.blocks);
    let old = null;
    try { old = await idb("recent", "readonly", s => s.get(id)); } catch (e) {}
    if (doc !== d) return;
    rec = { id, title: d.title, source: d.source, total: play.queue.length, pos: 0, at: Date.now() };
    if (old && old.pos > 0 && old.pos < play.queue.length && play.mode === "idle") {
      rec.pos = old.pos;
      play.mode = "pause"; play.qi = old.pos + 1; play.pq = old.pos;
      const b = play.queue[old.pos];
      b.div.classList.add("reading");
      hl = { b, i: 0 };
      b.div.scrollIntoView({ block: "center" });
      setStat("▶ продължава оттам, където спря (" + Math.round(100 * old.pos / play.queue.length) + "%)");
    }
    idb(["recent", "texts"], "readwrite", (r, t) => { r.put(rec); t.put(d.blocks, id); }).then(pruneRecent).catch(() => {});
  }
  async function pruneRecent() {
    const all = await recentAll();
    for (const x of all.slice(RECENT_MAX)) await idb(["recent", "texts"], "readwrite", (r, t) => { r.delete(x.id); t.delete(x.id); });
  }
  let posTimer = 0;
  function savePos(pos) {
    if (!rec) return;
    rec.pos = pos; rec.at = Date.now();
    clearTimeout(posTimer);
    const r = { ...rec };
    posTimer = setTimeout(() => idb("recent", "readwrite", s => s.put(r)).catch(() => {}), 400);
  }
  addEventListener("pagehide", () => { if (rec) { clearTimeout(posTimer); idb("recent", "readwrite", s => s.put({ ...rec })).catch(() => {}); } });
  async function openRecent(x) {
    const blocks = await idb("texts", "readonly", s => s.get(x.id)).catch(() => null);
    if (!blocks) { setStat("Текстът не е запазен."); renderHome(); return; }
    loadDoc(x.title, blocks, null, { ref: x.id.startsWith("ch:") ? x.id.slice(3) : null, source: x.source });
    if (x.source && IS_EXT) detectNext(x.source).then(u => { if (doc && doc.source === x.source && !chapterMap.nextUrl) chapterMap.nextUrl = u; });
  }
  async function renderHome() {
    const all = await recentAll(), ul = $("recent"), items = [];
    for (const x of all) {
      const li = document.createElement("li"), b = document.createElement("button"), del = document.createElement("button");
      b.type = del.type = "button"; b.className = "tile"; del.className = "ib del";
      const t = document.createElement("b"); t.textContent = x.title;
      const m = document.createElement("span");
      m.textContent = x.pos >= x.total ? "прочетено" : x.pos > 0 ? "прочетено " + Math.round(100 * x.pos / x.total) + "%" : "не е започвано";
      const bar = document.createElement("i"); bar.className = "bar"; bar.style.setProperty("--p", Math.min(1, x.pos / (x.total || 1)));
      b.append(t, m, bar);
      b.onclick = () => openRecent(x);
      del.setAttribute("aria-label", "Махни „" + x.title + "“ от списъка");
      del.innerHTML = '<svg aria-hidden="true"><use href="#i-x"/></svg>';
      del.onclick = () => idb(["recent", "texts"], "readwrite", (r, tx) => { r.delete(x.id); tx.delete(x.id); }).then(renderHome);
      li.append(b, del);
      items.push(li);
    }
    ul.replaceChildren(...items);
    $("recent-card").hidden = !items.length;
    // примерните книги са за първия път — щом има какво да продължиш, не пречат
    $("samples-card").hidden = !CB || items.length > 0;
  }
  // „Книги“ върху отворена книга: текстът се скрива (иначе библиотеката е под хиляди абзаци),
  // а „Обратно“ / второ „Книги“ връща на същото място. Четенето продължава и докато е скрит.
  const metaEl = $("meta"), backEl = $("back"), btnBooks = $("b-books");
  let libY = 0;
  function showLibrary() {
    if (doc && pasteBox.hidden && findEl.hidden) libY = window.scrollY;
    findEl.hidden = true; btnFind.setAttribute("aria-expanded", "false"); hereBtn.hidden = true;
    pasteBox.hidden = false;
    list.hidden = metaEl.hidden = !!doc;
    backEl.hidden = !doc;
    if (doc) $("back-t").textContent = doc.title;
    btnBooks.setAttribute("aria-expanded", "true");
    renderHome();
  }
  function showBook(y) {
    pasteBox.hidden = true;
    findEl.hidden = true; btnFind.setAttribute("aria-expanded", "false");
    list.hidden = metaEl.hidden = false;
    btnBooks.setAttribute("aria-expanded", "false");
    if (y != null) window.scrollTo(0, y);
  }
  $("b-back").onclick = () => { showBook(libY); btnPlay.focus({ preventScroll: true }); };

  // ---------- книга от файл ----------
  const fileEl = $("file");
  function loadDoc(title, blocks, note, meta = {}) {
    stopHint();
    resetPlay(); play.mode = "idle"; setPlaying(false); clearHighlight();
    // фокусът е бил в скритото поле → премести го на „Пусни“, иначе клавиатурата/екранният четец губят място
    const hadFocus = pasteBox.contains(document.activeElement);
    showBook();
    hereBtn.hidden = true; btnFind.hidden = false;
    findQ.value = ""; findRes.replaceChildren(); findSt.textContent = "";
    doc = { title, blocks, source: meta.source || null };
    chapterMap = { nextUrl: null };
    renderDoc(title, blocks);
    if (note) setStat(note);
    remember(meta.ref);
    if ("mediaSession" in navigator) {
      try { navigator.mediaSession.metadata = new MediaMetadata({ title, artist: "Тралала" }); } catch (e) {}
    }
    window.scrollTo(0, 0);
    if (hadFocus) btnPlay.focus();
  }
  async function openFile(f) {
    if (!f) return;
    setStat("Чета файла…");
    try {
      const r = await window.BGImport.importFile(f);
      loadDoc(r.title, r.blocks, r.truncated ? "Книгата е много дълга — заредена е само първата част." : (ready ? "Готово" : stat.textContent));
    } catch (e) { setStat("Грешка: " + (e.message || e)); }
  }
  $("open-go").onclick = () => fileEl.click();
  // „Книги“: екранът за търсене / файл / поставяне (и докато се чете книга)
  btnBooks.onclick = () => {
    if (doc && !pasteBox.hidden) { showBook(libY); return; }
    showLibrary();
    const f = cbForm.hidden ? $("open-go") : cbQ;
    f.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  };
  // ---------- търсене в книгата и „Чети оттук“ ----------
  const findEl = $("find"), findQ = $("find-q"), findSt = $("find-st"), findRes = $("find-res"), btnFind = $("b-find");
  const hereBtn = $("here");
  let findY = 0, findT = 0, hereI = -1;
  function openFind() {
    if (!doc) return;
    if (!pasteBox.hidden) showBook(libY);
    findY = window.scrollY;
    findEl.hidden = false; list.hidden = metaEl.hidden = true; hereBtn.hidden = true;
    btnFind.setAttribute("aria-expanded", "true");
    window.scrollTo(0, 0);
    findQ.focus(); findQ.select();
  }
  btnFind.onclick = () => { if (findEl.hidden) openFind(); else showBook(findY); };
  findQ.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); showBook(findY); btnFind.focus({ preventScroll: true }); } });
  findQ.oninput = () => { clearTimeout(findT); findT = setTimeout(runFind, 200); };
  const plain = b => b.plain ??= b.parts.map(p => p.text).join(" ");
  function runFind() {
    const q = findQ.value.trim().toLowerCase();
    if (q.length < 2) { findRes.replaceChildren(); findSt.textContent = q ? "Напиши поне 2 букви." : ""; return; }
    const MAX = 100, items = [], total = play.queue.length;
    let n = 0;
    for (let i = 0; i < total; i++) {
      const t = plain(play.queue[i]), at = t.toLowerCase().indexOf(q);
      if (at < 0) continue;
      if (++n > MAX) continue;
      const a = Math.max(0, at - 60), z = at + q.length;
      const btn = document.createElement("button");
      btn.type = "button";
      const txt = document.createElement("span"), mk = document.createElement("mark"), pc = document.createElement("span");
      mk.textContent = t.slice(at, z);
      txt.append((a ? "…" : "") + t.slice(a, at), mk, t.slice(z, z + 120) + (z + 120 < t.length ? "…" : ""));
      pc.className = "pct"; pc.textContent = Math.round(100 * i / total) + "%";
      btn.append(txt, pc);
      btn.title = "Чети оттук";
      btn.onclick = () => readFrom(i);
      const li = document.createElement("li"); li.append(btn); items.push(li);
    }
    findRes.replaceChildren(...items);
    findSt.textContent = !n ? "Нищо не намерих." : n > MAX ? "Намерени: " + n + " — показани са първите " + MAX + "." : "Намерени: " + n + " — избери мястото, от което да чета.";
  }
  // от пасаж i: затваря търсенето/библиотеката, показва мястото и започва да чете
  function readFrom(i) {
    const b = play.queue[i];
    if (!b) return;
    showBook();
    hereBtn.hidden = true;
    ensureAC(); // в рамките на жеста
    startPlay(i);
    b.div.classList.add("reading"); hl = { b, i: 0 };
    b.div.scrollIntoView({ block: "center", behavior: "auto" });
  }
  // клик/докосване (или селекция) върху абзац → бутон „Чети оттук“ над него
  list.addEventListener("click", e => {
    const div = e.target.closest(".bl");
    if (!div) return;
    hereI = play.queue.findIndex(b => b.div === div);
    if (hereI < 0) return;
    hereBtn.hidden = false; // първо видим — иначе височината му е 0
    hereBtn.style.top = Math.max(0, div.offsetTop - hereBtn.offsetHeight - 6) + "px";
  });
  hereBtn.onclick = () => readFrom(hereI);
  document.addEventListener("click", e => { if (!hereBtn.hidden && !e.target.closest("#list, #here")) hereBtn.hidden = true; });
  document.addEventListener("keydown", e => { if (e.key === "Escape") hereBtn.hidden = true; });
  fileEl.onchange = () => { openFile(fileEl.files[0]); fileEl.value = ""; };
  document.addEventListener("dragover", e => { e.preventDefault(); document.body.classList.add("drag"); });
  document.addEventListener("dragleave", () => document.body.classList.remove("drag"));
  document.addEventListener("drop", e => {
    e.preventDefault(); document.body.classList.remove("drag");
    if (e.dataTransfer && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
  });
  // друга част на страницата иска тишина (диктуването в уеб приложението)
  document.addEventListener("tralala:hush", () => { if (play.mode === "play" || play.mode === "pending") btnPlay.onclick(); });
  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.setActionHandler("play", () => { if (play.mode !== "play") btnPlay.onclick(); });
      navigator.mediaSession.setActionHandler("pause", () => { if (play.mode === "play") btnPlay.onclick(); });
    } catch (e) {}
  }

  // ---------- търсене и четене от chitanka ----------
  // добавката чете chitanka.info сама; уеб приложението — през посредника (ако е настроен)
  const API = ((document.querySelector('meta[name="glas-api"]') || {}).content || "").replace(/\/+$/, "");
  const CB = IS_EXT ? window.BGChitanka.direct() : API ? window.BGChitanka.proxy(API) : null;
  const cbForm = $("cb"), cbQ = $("cb-q"), cbRes = $("cb-res"), cbSt = $("cb-st");
  let cbSeq = 0; // по-стар отговор, дошъл след по-нов, се изхвърля
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  function cbMsg(t, clear = true) { cbSt.textContent = t; cbSt.classList.toggle("busy", t.endsWith("…")); if (clear) cbRes.replaceChildren(); }
  function cbItem(title, meta, onclick) {
    const b = el("button", "it"); b.type = "button";
    b.append(document.createTextNode(title));
    if (meta) b.append(el("span", "meta", meta));
    b.onclick = onclick;
    return b;
  }
  const textMeta = t => [t.authors, t.subtitle, t.series && (t.series + (t.sernr ? " #" + t.sernr : ""))].filter(Boolean).join(" · ");
  function cbList(data, withPersons) {
    const out = [];
    if (withPersons && data.persons && data.persons.length) {
      out.push(el("h4", null, "Автори"));
      for (const p of data.persons) out.push(cbItem(p.name, "", () => openPerson(p.slug)));
    }
    if (data.books && data.books.length) {
      out.push(el("h4", null, "Книги"));
      for (const b of data.books) out.push(cbItem(b.title, [b.authors, b.subtitle].filter(Boolean).join(" · "), () => openChitanka("book", b.id)));
    }
    if (data.texts && data.texts.length) {
      out.push(el("h4", null, "Произведения"));
      for (const t of data.texts) out.push(cbItem(t.title, textMeta(t), () => openChitanka("text", t.id)));
    }
    const n = (withPersons && data.persons ? data.persons.length : 0) + (data.books || []).length + (data.texts || []).length;
    cbMsg(n ? "Намерени: " + n : "Нищо не намерих.", false);
    cbRes.replaceChildren(...out);
  }
  async function cbSearch(q) {
    const seq = ++cbSeq;
    cbMsg("Търся…");
    try {
      const d = await CB.search(q);
      if (seq === cbSeq) cbList(d, true);
    } catch (e) { if (seq === cbSeq) cbMsg("Грешка: " + (e.message || e)); }
  }
  async function openPerson(slug) {
    const seq = ++cbSeq;
    cbMsg("Зареждам автора…");
    try {
      const d = await CB.person(slug);
      if (seq !== cbSeq) return;
      cbList(d, false);
      const h = el("h3", "person", d.name); h.tabIndex = -1;
      cbRes.prepend(h);
      h.focus({ preventScroll: true });
      h.scrollIntoView({ block: "start", behavior: reduceMotion.matches ? "auto" : "smooth" });
    } catch (e) { if (seq === cbSeq) cbMsg("Грешка: " + (e.message || e)); }
  }
  async function openChitanka(kind, id) {
    setStat("Тегля от chitanka…");
    try {
      const bytes = await CB.fb2(kind, id);
      const r = await window.BGImport.importBytes(bytes, `${kind}-${id}.fb2`);
      loadDoc(r.title, r.blocks, r.truncated ? "Книгата е много дълга — заредена е само първата част." : (ready ? "Готово" : stat.textContent), { ref: kind + "/" + id, source: `https://chitanka.info/${kind}/${id}` });
      const a = el("a", null, "chitanka.info"); a.href = `https://chitanka.info/${kind}/${id}`; a.target = "_blank"; a.rel = "noopener noreferrer";
      sub.replaceChildren(document.createTextNode(r.title + " · от "), a);
    } catch (e) { setStat("Грешка: " + (e.message || e)); }
  }
  // линк към chitanka (споделен към приложението) → id
  function chitankaRef(u) {
    try {
      const x = new URL(u);
      const m = x.hostname === "chitanka.info" && x.pathname.match(/^\/(text|book)\/(\d+)/);
      return m ? { kind: m[1], id: m[2] } : null;
    } catch (e) { return null; }
  }
  if (CB) {
    cbForm.hidden = false;
    for (const t of $("samples").querySelectorAll(".tile")) t.onclick = () => openChitanka(t.dataset.kind, t.dataset.id);
    for (const c of cbForm.querySelectorAll(".chip")) c.onclick = () => { cbQ.value = c.textContent; cbSearch(c.textContent); };
    cbForm.onsubmit = e => { e.preventDefault(); const q = cbQ.value.trim(); if (q.length >= 2) cbSearch(q); else cbMsg("Напиши поне 2 букви."); };
  }

  // товарене на документ
  async function boot2() {
    boot();
    const qs = new URLSearchParams(location.search);
    const tok = qs.get("t");
    // PWA: „Сподели“ към приложението (Android) праща текст/линк
    const shared = !IS_EXT && [qs.get("title"), qs.get("text"), qs.get("url")].filter(Boolean).join("\n\n").trim();
    if (shared) history.replaceState(null, "", location.pathname);
    if (tok && IS_EXT) {
      chrome.runtime.sendMessage({ type: "bgv:get-payload", token: tok }, resp => {
        const p = resp && resp.payload;
        if (p && p.blocks && p.blocks.length) {
          loadDoc(p.title || "Четец", p.blocks, null, { source: p.source });
          const d = doc;
          if (p.source) detectNext(p.source).then(u => { if (!chapterMap.nextUrl && doc === d) chapterMap.nextUrl = u; });
        } else { showLibrary(); sub.textContent = "Постави текст отдолу."; }
      });
    } else if (shared && CB && chitankaRef((shared.match(/https?:\/\/\S+/) || [])[0])) {
      const ref = chitankaRef(shared.match(/https?:\/\/\S+/)[0]);
      openChitanka(ref.kind, ref.id);
    } else if (shared && /^https?:\/\/\S+$/.test(shared)) {
      pasteBox.hidden = false;
      sub.textContent = "Получих линк. Уеб приложението не може само да изтегли страницата — изтегли книгата от chitanka като .epub/.fb2 и я отвори с бутона „Отвори файл“.";
    } else if (shared) {
      const blocks = shared.split(/\n\s*\n/).map(t => t.replace(/\s+/g, " ").trim()).filter(t => t.length > 1);
      if (blocks.length) loadDoc("Споделен текст", blocks); else pasteBox.hidden = false;
    } else {
      showLibrary();
      sub.textContent = IS_EXT
        ? "Търси книга в chitanka, отвори файл (.epub, .fb2, .txt) или постави текст. В chitanka.info има и бутон „Чети с гласове“."
        : CB ? "Търси книга в chitanka, отвори файл (.epub, .fb2, .txt) или постави текст."
        : "Отвори книга (.epub, .fb2, .txt) или постави текст.";
    }
    $("paste-go").onclick = () => {
      const txt = pasteEl.value.trim();
      if (!txt) return;
      const blocks = txt.split(/\n\s*\n/).map(t => t.replace(/\s+/g, " ").trim()).filter(t => t.length > 1);
      if (blocks.length) loadDoc("Поставен текст", blocks);
    };
  }
  window.__b = play;
  boot2();
})();
