// BG Reader Voices — service worker
// Поема текст от страниците (chitanka) и отваря четеца с него.

const PENDING = new Map(); // token -> payload

chrome.action.onClicked.addListener(async (tab) => {
  chrome.tabs.create({ url: chrome.runtime.getURL("reader.html") });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "bgv:open-reader" && msg.payload) {
    const token = Math.random().toString(36).slice(2) + Date.now().toString(36);
    PENDING.set(token, { payload: msg.payload, at: Date.now() });
    // пазим и в storage.session — за случаен restart на service worker-а
    chrome.storage.session.set({ ["pending:" + token]: msg.payload }).catch(() => {});
    const url = chrome.runtime.getURL("reader.html") + "?t=" + token;
    chrome.tabs.query({ url: chrome.runtime.getURL("reader.html") + "*" }, (tabs) => {
      chrome.tabs.create({ url });
    });
    sendResponse({ ok: true });
  } else if (msg && msg.type === "bgv:get-payload") {
    const hit = PENDING.get(msg.token);
    if (hit) {
      PENDING.delete(msg.token);
      sendResponse({ payload: hit.payload });
    } else {
      chrome.storage.session.get(["pending:" + msg.token]).then((r) => {
        const p = r["pending:" + msg.token];
        if (p) chrome.storage.session.remove(["pending:" + msg.token]).catch(() => {});
        sendResponse({ payload: p || null });
      });
      return true; // async
    }
  }
  return false;
});
