// Тралала — service worker. Приложението работи и без интернет след първото зареждане.
// Моделите (десетки MB) се пазят в отделен кеш, който оцелява при обновяване на приложението:
// URL-ите им носят версия (?v=…), така че нов модел = нов адрес.
const VERSION = "__VERSION__";
const SHELL = "glas-shell-" + VERSION, MODELS = "glas-models-v1";
const SHELL_FILES = __SHELL_FILES__;
const HEAVY = /\/(models|stress|vendor|g2p)\//;
// Версията е или ?v=… (модели), или в пътя (vendor/ort-1.20.1/). Ключ = адресът без версията.
function versioned(url) {
  if (!HEAVY.test(url.pathname)) return null;
  if (url.searchParams.has("v")) return { key: url.pathname, v: url.search };
  const m = url.pathname.match(/^(.*\/vendor\/[a-z-]+?)-(\d[\w.]*)(\/.*)$/i);
  return m ? { key: m[1] + "*" + m[3], v: m[2] } : null;
}
// същият файл с друга версия вече не трябва — иначе всяка смяна на модел оставя десетки MB
async function prune(c, url, ver) {
  for (const k of await c.keys()) {
    const o = versioned(new URL(k.url));
    if (o && o.key === ver.key && o.v !== ver.v) await c.delete(k);
  }
}

self.addEventListener("install", e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("glas-shell-") && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // частите на модела за ударения се пазят от самия TTS worker (собствен кеш) — не ги дублираме
  if (/\/stress\/[^/]+\.part\d+$/.test(url.pathname)) return;
  const ver = versioned(url);
  if (ver) {
    // модели с версия в адреса: от кеша; ако ги няма — от мрежата и в кеша (старите версии се трият)
    e.respondWith((async () => {
      const c = await caches.open(MODELS);
      const hit = await c.match(req);
      if (hit) return hit;
      const r = await fetch(req);
      if (r.status === 200) e.waitUntil(c.put(req, r.clone()).then(() => prune(c, url, ver)).catch(() => {}));
      return r;
    })());
    return;
  }
  // приложението (и файлове без версия): кешът на тази версия, иначе мрежата → в кеша.
  // Навигация с параметри (споделяне към приложението) → същата страница без тях.
  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    const nav = req.mode === "navigate";
    const hit = await c.match(req, { ignoreSearch: nav });
    if (hit) return hit;
    try {
      const r = await fetch(req);
      if (r.status === 200 && !nav) c.put(req, r.clone()).catch(() => {});
      return r;
    } catch (err) {
      return (nav && await c.match(new URL("./", location.href).href)) || Response.error();
    }
  })());
});
