// BG Reader Voices — service worker
// Поема текст от страниците (chitanka) и отваря четеца с него.

const READER = chrome.runtime.getURL("reader.html");
const PENDING = new Map(); // token -> {payload, at}
const TTL_MS = 10 * 60 * 1000; // неизползван payload се изтрива след 10 мин.
const MAX_CHARS = 600000, MAX_BLOCKS = 20000;

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: READER });
});

// Само chitanka.info/text/NNN — от там идва текстът. Сайтът е на https и праща HSTS,
// но не е в preload списъка: при първо посещение по стар http линк също пускаме бутона.
function isChitanka(u) {
  try {
    const x = new URL(u);
    return (x.protocol === "https:" || x.protocol === "http:") && x.hostname === "chitanka.info" && /^\/text\/\d+/.test(x.pathname);
  } catch (e) { return false; }
}
// Следващите глави се теглят винаги по https.
const toHttps = u => { const x = new URL(u); x.protocol = "https:"; return x.href; };

// Payload-ът идва от страница в мрежата: приемаме само очакваната форма.
function cleanPayload(p) {
  if (!p || typeof p !== "object" || !Array.isArray(p.blocks)) return null;
  if (!p.blocks.length || p.blocks.length > MAX_BLOCKS) return null;
  let total = 0;
  for (const b of p.blocks) {
    if (typeof b !== "string") return null;
    total += b.length;
    if (total > MAX_CHARS) return null;
  }
  const source = typeof p.source === "string" && isChitanka(p.source) ? toHttps(p.source) : null;
  return {
    id: String(p.id || "").slice(0, 300),
    title: String(p.title || "").replace(/\s+/g, " ").trim().slice(0, 300),
    source,
    blocks: p.blocks.slice(),
  };
}

async function sweep() {
  const now = Date.now();
  for (const [k, v] of PENDING) if (now - v.at > TTL_MS) PENDING.delete(k);
  try {
    const all = await chrome.storage.session.get(null);
    const old = Object.keys(all).filter(k => k.startsWith("pending:") && !(all[k] && now - all[k].at <= TTL_MS));
    if (old.length) await chrome.storage.session.remove(old);
  } catch (e) {}
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !msg) return false;

  if (msg.type === "bgv:open-reader") {
    // само content скриптът в chitanka (tab + chitanka URL)
    if (!sender.tab || !isChitanka(sender.url)) { sendResponse({ ok: false }); return false; }
    const payload = cleanPayload(msg.payload);
    if (!payload) { sendResponse({ ok: false }); return false; }
    sweep();
    const token = crypto.randomUUID();
    const at = Date.now();
    PENDING.set(token, { payload, at });
    // пазим и в storage.session — за случаен restart на service worker-а
    chrome.storage.session.set({ ["pending:" + token]: { payload, at } }).catch(() => {});
    chrome.tabs.create({ url: READER + "?t=" + token });
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "bgv:get-payload") {
    // само самият четец (страница на разширението)
    if (typeof sender.url !== "string" || !sender.url.startsWith(READER) || typeof msg.token !== "string") {
      sendResponse({ payload: null });
      return false;
    }
    const key = "pending:" + msg.token;
    const hit = PENDING.get(msg.token);
    PENDING.delete(msg.token);
    chrome.storage.session.get([key]).then((r) => {
      chrome.storage.session.remove([key]).catch(() => {});
      const rec = hit || r[key];
      const fresh = rec && Date.now() - rec.at <= TTL_MS;
      sendResponse({ payload: fresh ? rec.payload : null });
    }).catch(() => sendResponse({ payload: hit ? hit.payload : null }));
    return true; // async
  }
  return false;
});
