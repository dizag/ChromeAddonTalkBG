// BG Reader Voices — четец. Използва script.js (разпознаване на говорители) + js/worker.js (TTS).
(() => {
  const $ = id => document.getElementById(id);
  const list = $("list"), stat = $("stat"), sub = $("sub");
  const btnPlay = $("b-play"), btnStop = $("b-stop"), btnPrev = $("b-prev"), btnNext = $("b-next");
  const speedEl = $("speed"), volEl = $("vol"), stressEl = $("stress"), modelEl = $("model");
  const pasteBox = $("paste-box"), pasteEl = $("paste");

  const NARR = "жена2", VP_F = ["жена", "жена3"], VP_M = ["мъж", "мъж2"];
  const BG = window.BGGlas || (typeof require === "function" ? require("./script.js") : null);
  // разширение (chrome-extension://) или уеб приложение (PWA)
  const IS_EXT = typeof chrome !== "undefined" && !!(chrome.runtime && chrome.runtime.id);

  let worker = null, ready = false;
  let AC = null, master = null;
  let play = { audioSec: 0, mode: "idle", gen: 0, queue: [], qi: 0, curId: 0, at: 0, nodes: [], stopped: false };
  let doc = null; // {title, source, blocks}
  let scriptData = null;
  let chapterMap = null; // {nextUrl}

  // ---------- скрипт от блокове ----------
  function newChain() { return { lastKey: null, recent: [], slot: null, map: new Map() }; }

  function buildScript(blocks) {
    const c1 = newChain(), speakers = [], seen = new Set();
    for (const b of blocks) {
      for (const p of BG.parseBlock(b, c1)) {
        if (p.voice && !seen.has(p.voice.key)) { seen.add(p.voice.key); speakers.push(p.voice); c1.map.set(p.voice.key, p.voice); }
      }
    }
    const c2 = newChain();
    for (const s of speakers) c2.map.set(s.key, s);
    const voiceMap = { narr: NARR };
    let fi = 0, mi = 0;
    for (const s of speakers) {
      if (s.gender === "f") voiceMap[s.key] = VP_F[fi++ % VP_F.length];
      else if (s.gender === "m") voiceMap[s.key] = VP_M[mi++ % VP_M.length];
      else voiceMap[s.key] = VP_M[mi++ % 2];
    }
    // части с единен глас, после пакети до ~900 знака (работещо с едно synth изречение наведнъж)
    const parts = [];
    blocks.forEach((b, bi) => {
      for (const p of BG.parseBlock(b, c2)) {
        const v = voiceMap[p.voiceKey] || NARR;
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
    return { batches, speakers };
  }

  // ---------- UI ----------
  function renderDoc(title, blocks) {
    const sc = buildScript(blocks);
    scriptData = sc;
    play.queue = sc.batches; play.qi = 0;
    list.innerHTML = "";
    for (const b of sc.batches) {
      const div = document.createElement("div");
      div.className = "bl";
      for (const p of b.parts) {
        const sp = document.createElement("span");
        sp.className = "vt vt-" + p.v;
        sp.textContent = p.text + " ";
        sp.title = p.who + " · " + p.v;
        div.appendChild(sp);
      }
      list.appendChild(div);
    }
    sub.textContent = title + " · " + sc.speakers.length + " говорители · " + sc.batches.length + " блокa";
  }

  function highlight(partText) {
    const t = partText.replace(/\s+/g, " ").trim();
    for (const el of list.querySelectorAll("span.vt")) {
      if (el.textContent.replace(/\s+/g, " ").trim().startsWith(t.slice(0, 40)) || t.startsWith(el.textContent.replace(/\s+/g, " ").trim().slice(0, 40))) {
        el.classList.add("cur");
        if ($("autoscroll").checked) el.scrollIntoView({ block: "center", behavior: "smooth" });
        return;
      }
      el.classList.remove("cur");
    }
  }

  // ---------- плъзгане на звука ----------
  function ensureAC() {
    // iOS: без това Web Audio мълчи, когато телефонът е на безшумен режим
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}
    if (!AC) {
      AC = new (window.AudioContext || window.webkitAudioContext)();
      master = AC.createGain();
      master.gain.value = +volEl.value;
      master.connect(AC.destination);
    }
    if (AC.state === "suspended") AC.resume();
  }

  function resetPlay() {
    play.stopped = true;
    for (const n of play.nodes) { try { n.stop(); } catch (e) {} }
    play.nodes = []; play.gen++;
  }

  function startPlay(fromQ) {
    if (!ready) { play.mode = "pending"; play.qi = fromQ; stat.textContent = "Зареждат се моделите… после четенето тръгва само"; return; }
    resetPlay();
    for (const el of list.querySelectorAll(".cur")) el.classList.remove("cur");
    ensureAC();
    const gen = play.gen;
    play.mode = "play"; play.stopped = false;
    play.qi = fromQ; play.at = 0; play.curId++;
    btnPlay.textContent = "⏸";
    sendBatch(gen);
  }

  function sendBatch(gen) {
    if (gen !== play.gen || play.stopped) return;
    if (play.qi >= play.queue.length) { onDocEnd(gen); return; }
    const b = play.queue[play.qi++];
    play.curId++;
    const id = play.curId;
    worker.postMessage({
      type: "synth", id, text: b.text,
      speed: +speedEl.value, useStress: stressEl.checked, noLex: false, voice: NARR,
    });
  }

  function onDocEnd(gen) {
    // следваща глава от същия източник
    if (!chapterMap || !chapterMap.nextUrl) {
      play.mode = "idle"; btnPlay.textContent = "▶";
      stat.textContent = "Край";
      return;
    }
    stat.textContent = "Следваща глава…";
    loadChapter(chapterMap.nextUrl, gen).then(ok => { if (!ok) { play.mode = "idle"; btnPlay.textContent = "▶"; stat.textContent = "Няма следваща глава"; } });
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
      renderDoc(title.slice(0, 80), blocks);
      sendBatch(gen);
      return true;
    } catch (e) { stat.textContent = "Грешка: " + e.message; return false; }
  }

  // ---------- старт ----------
  function boot() {
    worker = new Worker("js/worker.js", { type: "module" });
    worker.onmessage = ({ data: m }) => {
      const gen = play.gen;
      if (m.type === "status") { stat.textContent = m.text; return; }
      if (m.type === "ready") {
        ready = true; stat.textContent = "Готово (" + m.secs + " s, " + m.model + ")";
        worker.postMessage({ type: "stress" });
        if (play.mode === "play" || play.mode === "pending") startPlay(play.qi);
        return;
      }
      if (m.type === "error") { stat.textContent = "Грешка: " + m.msg; play.mode = "idle"; btnPlay.textContent = "▶"; return; }
      if (play.mode !== "play" || m.id !== play.curId) return;
      if (m.type === "chunk") {
        play.audioSec = (play.audioSec || 0) + m.wav.length / m.sr;
        highlight(m.text);
        const buf = AC.createBuffer(1, m.wav.length, m.sr);
        buf.copyToChannel(m.wav, 0);
        const src = AC.createBufferSource();
        src.buffer = buf; src.connect(master);
        play.at = Math.max(play.at, AC.currentTime + 0.05);
        src.start(play.at);
        play.at += (m.wav.length + 4320) / m.sr; // +180 ms междупунктуационна пауза
        play.nodes.push(src);
        src.onended = () => {
          play.nodes = play.nodes.filter(n => n !== src);
          if (play.nodes.length === 0 && play.mode === "play") {
            play.at = Math.max(play.at, AC.currentTime + 0.2);
            if (play.qi < play.queue.length) sendBatch(gen); else onDocEnd(gen);
          }
        };
      } else if (m.type === "done") {
        if (play.nodes.length === 0) sendBatch(gen); // празен блок
      }
    };
    worker.onerror = e => { stat.textContent = "Worker: " + (e.message || "грешка"); };
    worker.postMessage({ type: "init", threads: 1, model: "small", tts: modelEl.value });
  }

  // управление
  btnPlay.onclick = () => {
    if (!doc) return;
    ensureAC(); // в рамките на жеста (iOS/Android иначе не пускат звук)
    if (play.mode === "play") { resetPlay(); play.mode = "pause"; btnPlay.textContent = "▶"; stat.textContent = "Пауза — ▶ продължава оттам"; return; }
    startPlay(play.mode === "pause" ? Math.max(0, play.qi - 1) : 0);
  };
  btnStop.onclick = () => { resetPlay(); play.mode = "idle"; btnPlay.textContent = "▶"; stat.textContent = ""; };
  btnPrev.onclick = () => { if (play.mode !== "idle") startPlay(Math.max(0, play.qi - 2)); };
  btnNext.onclick = () => { if (play.mode !== "idle") startPlay(Math.min(play.queue.length - 1, play.qi)); };
  volEl.oninput = () => { if (master) master.gain.value = +volEl.value; };
  modelEl.onchange = () => { if (worker) { ready = false; stat.textContent = "Сменям модела…"; worker.postMessage({ type: "model", tts: modelEl.value }); } };
  speedEl.oninput = () => { $("sv").textContent = (+speedEl.value).toFixed(2).replace(".", ","); };
  document.addEventListener("keydown", e => {
    if (e.code === "Space" && e.target.tagName !== "TEXTAREA" && e.target.tagName !== "INPUT") { e.preventDefault(); btnPlay.onclick(); }
  });

  // ---------- книга от файл ----------
  const fileEl = $("file");
  function loadDoc(title, blocks, note) {
    resetPlay(); play.mode = "idle"; btnPlay.textContent = "▶";
    pasteBox.hidden = true;
    doc = { title, blocks };
    chapterMap = { nextUrl: null };
    renderDoc(title, blocks);
    if (note) stat.textContent = note;
    if ("mediaSession" in navigator) {
      try { navigator.mediaSession.metadata = new MediaMetadata({ title, artist: "BG Reader Voices" }); } catch (e) {}
    }
    window.scrollTo(0, 0);
  }
  async function openFile(f) {
    if (!f) return;
    stat.textContent = "Чета файла…";
    try {
      const r = await window.BGImport.importFile(f);
      loadDoc(r.title, r.blocks, r.truncated ? "Книгата е много дълга — заредена е само първата част." : (ready ? "Готово" : stat.textContent));
    } catch (e) { stat.textContent = "Грешка: " + (e.message || e); }
  }
  $("b-open").onclick = $("open-go").onclick = () => fileEl.click();
  fileEl.onchange = () => { openFile(fileEl.files[0]); fileEl.value = ""; };
  document.addEventListener("dragover", e => { e.preventDefault(); document.body.classList.add("drag"); });
  document.addEventListener("dragleave", () => document.body.classList.remove("drag"));
  document.addEventListener("drop", e => {
    e.preventDefault(); document.body.classList.remove("drag");
    if (e.dataTransfer && e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
  });
  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.setActionHandler("play", () => { if (play.mode !== "play") btnPlay.onclick(); });
      navigator.mediaSession.setActionHandler("pause", () => { if (play.mode === "play") btnPlay.onclick(); });
    } catch (e) {}
  }

  // ---------- търсене и четене от chitanka (уеб приложението, през посредника) ----------
  const API = ((document.querySelector('meta[name="glas-api"]') || {}).content || "").replace(/\/+$/, "");
  const cbForm = $("cb"), cbQ = $("cb-q"), cbRes = $("cb-res");
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  async function api(path) {
    const r = await fetch(API + path, { credentials: "omit", referrerPolicy: "no-referrer" });
    if (!r.ok) { let m = ""; try { m = (await r.json()).error; } catch (e) {} throw new Error(m || "chitanka не отговаря (" + r.status + ")"); }
    return r;
  }
  function cbMsg(t) { cbRes.replaceChildren(el("div", "msg", t)); }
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
      out.push(el("h3", null, "Автори"));
      for (const p of data.persons) out.push(cbItem(p.name, "", () => openPerson(p.slug)));
    }
    if (data.books && data.books.length) {
      out.push(el("h3", null, "Книги"));
      for (const b of data.books) out.push(cbItem(b.title, [b.authors, b.subtitle].filter(Boolean).join(" · "), () => openChitanka("book", b.id)));
    }
    if (data.texts && data.texts.length) {
      out.push(el("h3", null, "Произведения"));
      for (const t of data.texts) out.push(cbItem(t.title, textMeta(t), () => openChitanka("text", t.id)));
    }
    if (!out.length) out.push(el("div", "msg", "Нищо не намерих."));
    cbRes.replaceChildren(...out);
  }
  async function cbSearch(q) {
    cbMsg("Търся…");
    try { cbList(await (await api("/search?q=" + encodeURIComponent(q))).json(), true); }
    catch (e) { cbMsg("Грешка: " + (e.message || e)); }
  }
  async function openPerson(slug) {
    cbMsg("Зареждам автора…");
    try {
      const d = await (await api("/person/" + encodeURIComponent(slug))).json();
      cbList(d, false);
      cbRes.prepend(el("h3", null, d.name));
      cbRes.scrollIntoView({ block: "start" });
    } catch (e) { cbMsg("Грешка: " + (e.message || e)); }
  }
  async function openChitanka(kind, id) {
    stat.textContent = "Тегля от chitanka…";
    try {
      const bytes = new Uint8Array(await (await api(`/${kind}/${id}.fb2`)).arrayBuffer());
      const r = await window.BGImport.importBytes(bytes, `${kind}-${id}.fb2`);
      loadDoc(r.title, r.blocks, r.truncated ? "Книгата е много дълга — заредена е само първата част." : (ready ? "Готово" : stat.textContent));
      const a = el("a", null, "chitanka.info"); a.href = `https://chitanka.info/${kind}/${id}`; a.target = "_blank"; a.rel = "noopener noreferrer";
      sub.replaceChildren(document.createTextNode("Източник: "), a);
    } catch (e) { stat.textContent = "Грешка: " + (e.message || e); }
  }
  // линк към chitanka (споделен към приложението) → id
  function chitankaRef(u) {
    try {
      const x = new URL(u);
      const m = x.hostname === "chitanka.info" && x.pathname.match(/^\/(text|book)\/(\d+)/);
      return m ? { kind: m[1], id: m[2] } : null;
    } catch (e) { return null; }
  }
  if (API && !IS_EXT) {
    cbForm.hidden = false;
    $("b-find").hidden = false;
    $("b-find").onclick = () => { pasteBox.hidden = false; cbQ.focus(); pasteBox.scrollIntoView({ block: "start" }); };
    cbForm.onsubmit = e => { e.preventDefault(); const q = cbQ.value.trim(); if (q.length >= 2) cbSearch(q); };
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
          doc = p;
          chapterMap = { nextUrl: null };
          renderDoc(p.title || "Четец", p.blocks);
          if (p.source) detectNext(p.source).then(u => { if (!chapterMap.nextUrl && doc === p) chapterMap.nextUrl = u; });
        } else { pasteBox.hidden = false; sub.textContent = "Постави текст отдолу."; }
      });
    } else if (shared && API && chitankaRef((shared.match(/https?:\/\/\S+/) || [])[0])) {
      const ref = chitankaRef(shared.match(/https?:\/\/\S+/)[0]);
      openChitanka(ref.kind, ref.id);
    } else if (shared && /^https?:\/\/\S+$/.test(shared)) {
      pasteBox.hidden = false;
      sub.textContent = "Получих линк. Уеб приложението не може само да изтегли страницата — изтегли книгата от chitanka като .epub/.fb2 и я отвори с 📂.";
    } else if (shared) {
      const blocks = shared.split(/\n\s*\n/).map(t => t.replace(/\s+/g, " ").trim()).filter(t => t.length > 1);
      if (blocks.length) loadDoc("Споделен текст", blocks); else pasteBox.hidden = false;
    } else {
      pasteBox.hidden = false;
      sub.textContent = IS_EXT
        ? "Няма изпратен текст — отвори глава от chitanka с бутона „Чети с гласове“, отвори файл или постави текст."
        : API ? "Търси книга в chitanka, отвори файл (.epub, .fb2, .txt) или постави текст."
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
