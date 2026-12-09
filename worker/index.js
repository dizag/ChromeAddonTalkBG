// Тралала — посредник към chitanka.info (Cloudflare Worker).
// chitanka не праща CORS заглавки, затова уеб приложението не може да чете директно от нея.
// Посредникът пуска САМО четири вида заявки, връща само нужните полета и кешира, за да не натоварва сайта.
//   GET /search?q=…        → автори, текстове, книги
//   GET /person/<slug>     → текстове и книги на автор
//   GET /text/<id>.fb2     → текстът като FB2
//   GET /book/<id>.fb2     → книгата като FB2

const UPSTREAM = "https://chitanka.info";
const UA = "GlasBG-reader/1.0 (+https://github.com/dizag/ChromeAddonTalkBG)";
const ALLOWED_ORIGINS = new Set([
  "https://dizag.github.io",
  "http://127.0.0.1:8765",
  "http://localhost:8765",
]);
const MAX_FB2 = 40 * 1024 * 1024;
const TTL = { search: 3600, person: 86400, fb2: 7 * 86400 };

function cors(origin) {
  const h = { "Vary": "Origin", "X-Content-Type-Options": "nosniff" };
  if (ALLOWED_ORIGINS.has(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
    h["Access-Control-Allow-Methods"] = "GET, OPTIONS";
    h["Access-Control-Max-Age"] = "86400";
  }
  return h;
}

const json = (data, ttl, origin) => new Response(JSON.stringify(data), {
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${ttl}`, ...cors(origin) },
});
const fail = (status, msg, origin) => new Response(JSON.stringify({ error: msg }), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors(origin) },
});

async function upstream(path) {
  const r = await fetch(UPSTREAM + path, { headers: { "User-Agent": UA, "Accept": "application/json, application/xml" }, redirect: "manual" });
  if (r.status !== 200) throw Object.assign(new Error("chitanka: " + r.status), { status: r.status === 404 ? 404 : 502 });
  return r;
}

const names = list => (list || []).map(a => a && a.name).filter(Boolean).join(", ");
const textItem = t => ({ id: t.id, title: t.title, subtitle: t.subtitle || "", authors: names(t.authors), type: t.type || "", series: t.series ? t.series.name : "", sernr: t.sernr || null });
const bookItem = b => ({ id: b.id, title: b.title, subtitle: b.subtitle || "", authors: b.titleAuthor || names(b.authors) });
const live = x => x && !x.removedNotice;

async function handle(url, origin) {
  const p = url.pathname;
  let m;
  if (p === "/search") {
    const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
    if (q.length < 2) return fail(400, "Кратка заявка.", origin);
    const d = await (await upstream("/search.json?q=" + encodeURIComponent(q))).json();
    const r = d.result || {};
    return json({
      persons: (r.persons || []).filter(x => x.isAuthor).slice(0, 30).map(x => ({ slug: x.slug, name: x.name })),
      texts: (r.texts || []).filter(live).slice(0, 60).map(textItem),
      books: (r.books || []).filter(live).slice(0, 60).map(bookItem),
    }, TTL.search, origin);
  }
  if ((m = p.match(/^\/person\/([a-z0-9-]{1,80})$/))) {
    const d = await (await upstream(`/person/${m[1]}.json`)).json();
    return json({
      name: d.person ? d.person.name : m[1],
      texts: (d.texts_as_author || []).filter(live).map(textItem),
      books: (d.books || []).filter(live).map(bookItem),
    }, TTL.person, origin);
  }
  if ((m = p.match(/^\/(text|book)\/(\d{1,7})\.fb2$/))) {
    const r = await upstream(`/${m[1]}/${m[2]}.fb2`);
    const len = Number(r.headers.get("Content-Length") || 0);
    if (len > MAX_FB2) return fail(413, "Твърде голям файл.", origin);
    return new Response(r.body, {
      headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": `public, max-age=${TTL.fb2}`, ...cors(origin) },
    });
  }
  return fail(404, "Няма такъв адрес.", origin);
}

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get("Origin") || "";
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
    if (req.method !== "GET") return fail(405, "Само GET.", origin);
    // заявки от чужди сайтове не се обслужват (без Origin = директно отваряне/curl — разрешено)
    if (origin && !ALLOWED_ORIGINS.has(origin)) return fail(403, "Забранен произход.", origin);

    const url = new URL(req.url);
    // ключът на кеша не зависи от Origin: всички разрешени произходи делят един запис
    const key = new Request(url.origin + url.pathname + url.search, { method: "GET" });
    const cache = caches.default;
    const hit = await cache.match(key);
    if (hit) {
      const h = new Headers(hit.headers);
      for (const [k, v] of Object.entries(cors(origin))) h.set(k, v);
      if (!ALLOWED_ORIGINS.has(origin)) h.delete("Access-Control-Allow-Origin");
      return new Response(hit.body, { status: hit.status, headers: h });
    }
    let res;
    try { res = await handle(url, origin); }
    catch (e) { return fail(e.status || 502, "chitanka не отговаря.", origin); }
    if (res.status === 200) {
      const stored = new Response(res.clone().body, res);
      stored.headers.delete("Access-Control-Allow-Origin");
      ctx.waitUntil(cache.put(key, stored));
    }
    return res;
  },
};
