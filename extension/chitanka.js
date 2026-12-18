// Тралала — източник на книги от chitanka.info. Един интерфейс, два начина:
//   direct — добавката чете chitanka.info сама (има право за сайта в manifest.json, без CORS);
//   proxy  — уеб приложението минава през посредника (worker/), защото chitanka не праща CORS.
// И двата връщат едни и същи полета (същите като worker/index.js), така че четецът не знае кой е.
// source.search(q) → {persons, texts, books}; source.person(slug) → {name, texts, books}; source.fb2(kind, id) → Uint8Array
(function () {
  "use strict";
  const SITE = "https://chitanka.info";
  const MAX_FB2 = 40 * 1024 * 1024;
  const opts = { credentials: "omit", referrerPolicy: "no-referrer" };

  async function get(url) {
    const r = await fetch(url, opts);
    if (!r.ok) { let m = ""; try { m = (await r.json()).error; } catch (e) {} throw new Error(m || "chitanka не отговаря (" + r.status + ")"); }
    return r;
  }
  const bytesOf = async r => {
    if (Number(r.headers.get("Content-Length") || 0) > MAX_FB2) throw new Error("Твърде голям файл.");
    return new Uint8Array(await r.arrayBuffer());
  };
  const okId = (kind, id) => { if (!/^(text|book)$/.test(kind) || !/^\d{1,7}$/.test(String(id))) throw new Error("Невалиден адрес."); };

  // същото извличане на полета като в worker/index.js
  const names = list => (list || []).map(a => a && a.name).filter(Boolean).join(", ");
  const textItem = t => ({ id: t.id, title: t.title, subtitle: t.subtitle || "", authors: names(t.authors), type: t.type || "", series: t.series ? t.series.name : "", sernr: t.sernr || null });
  const bookItem = b => ({ id: b.id, title: b.title, subtitle: b.subtitle || "", authors: b.titleAuthor || names(b.authors) });
  const live = x => x && !x.removedNotice;

  function direct() {
    return {
      async search(q) {
        const r = ((await (await get(SITE + "/search.json?q=" + encodeURIComponent(q.trim().slice(0, 100)))).json()) || {}).result || {};
        return {
          persons: (r.persons || []).filter(x => x.isAuthor).slice(0, 30).map(x => ({ slug: x.slug, name: x.name })),
          texts: (r.texts || []).filter(live).slice(0, 60).map(textItem),
          books: (r.books || []).filter(live).slice(0, 60).map(bookItem),
        };
      },
      async person(slug) {
        if (!/^[a-z0-9-]{1,80}$/.test(slug)) throw new Error("Невалиден автор.");
        const d = await (await get(`${SITE}/person/${slug}.json`)).json();
        return { name: d.person ? d.person.name : slug, texts: (d.texts_as_author || []).filter(live).map(textItem), books: (d.books || []).filter(live).map(bookItem) };
      },
      async fb2(kind, id) { okId(kind, id); return bytesOf(await get(`${SITE}/${kind}/${id}.fb2`)); },
    };
  }

  function proxy(api) {
    return {
      search: async q => (await get(api + "/search?q=" + encodeURIComponent(q))).json(),
      person: async slug => (await get(api + "/person/" + encodeURIComponent(slug))).json(),
      async fb2(kind, id) { okId(kind, id); return bytesOf(await get(`${api}/${kind}/${id}.fb2`)); },
    };
  }

  window.BGChitanka = { direct, proxy };
})();
