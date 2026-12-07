// BG Reader Voices — внасяне на книга от файл: .epub, .fb2, .fb2.zip, .txt, .txt.zip (форматите на chitanka).
// Всичко става локално: файлът не напуска устройството. Само textContent — никакъв HTML от файла не се изпълнява.
(function (root) {
  "use strict";
  const MAX_ENTRY = 64 * 1024 * 1024;   // разархивиран файл в zip (защита от zip-бомба)
  const MAX_TOTAL = 128 * 1024 * 1024;
  const MAX_CHARS = 3000000;            // ~ дълъг роман

  // ---------- zip (само четене; store + deflate) ----------
  async function inflateRaw(bytes, limit) {
    const ds = new DecompressionStream("deflate-raw");
    const rd = new Blob([bytes]).stream().pipeThrough(ds).getReader();
    const parts = []; let n = 0;
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      n += value.length;
      if (n > limit) { try { rd.cancel(); } catch (e) {} throw new Error("Файлът в архива е твърде голям."); }
      parts.push(value);
    }
    const out = new Uint8Array(n); let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  function readZip(buf) {
    const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("Повреден архив (няма zip директория).");
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = new Map();
    let total = 0;
    const dec = new TextDecoder("utf-8");
    for (let k = 0; k < count; k++) {
      if (p + 46 > b.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error("Повреден архив.");
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = dec.decode(b.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      if (name.endsWith("/")) continue;
      entries.set(name, async () => {
        if (off + 30 > b.length || dv.getUint32(off, true) !== 0x04034b50) throw new Error("Повреден архив.");
        const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
        if (start + csize > b.length) throw new Error("Повреден архив.");
        const data = b.subarray(start, start + csize);
        const limit = Math.min(MAX_ENTRY, MAX_TOTAL - total);
        let out;
        if (method === 0) { if (csize > limit) throw new Error("Файлът в архива е твърде голям."); out = data.slice(); }
        else if (method === 8) out = await inflateRaw(data, limit);
        else throw new Error("Неподдържан вид компресия в архива (" + method + ").");
        total += out.length;
        return out;
      });
    }
    return entries;
  }

  // ---------- текст ----------
  function decodeText(bytes) {
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bytes = bytes.subarray(3);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch (e) { return new TextDecoder("windows-1251").decode(bytes); }
  }
  // XML декларация с encoding="windows-1251" (стари fb2)
  function decodeXml(bytes) {
    const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
    const m = head.match(/encoding=["']([\w-]+)["']/i);
    if (m && !/utf-?8/i.test(m[1])) { try { return new TextDecoder(m[1]).decode(bytes); } catch (e) {} }
    return decodeText(bytes);
  }

  const clean = t => t.replace(/ /g, " ").replace(/­/g, "").replace(/\s+/g, " ").trim();

  function fromTxt(text, name) {
    text = text.replace(/\r\n?/g, "\n");
    const lines = text.split("\n");
    const paras = text.split(/\n[ \t]*\n/);
    const tabbed = lines.filter(l => /^\t/.test(l)).length;
    // chitanka .txt: всеки абзац е един ред, започващ с таб; иначе — абзаци, разделени с празен ред
    const raw = (tabbed > lines.length * 0.3 || paras.length < lines.length / 4) ? lines : paras;
    const blocks = raw.map(clean).filter(t => t.length > 1);
    // chitanka .txt започва със заглавието
    return { title: blocks[0] && blocks[0].length < 120 ? blocks[0] : titleFromName(name), blocks };
  }

  function titleFromName(name) {
    return String(name || "Книга").replace(/^.*[\\/]/, "").replace(/\.(txt|fb2|epub|zip)$/gi, "").replace(/\.(txt|fb2)$/i, "").replace(/^\d+-/, "").replace(/[-_]+/g, " ").trim() || "Книга";
  }

  // В XML документ от DOMParser елементите в XHTML/SVG/MathML пространство са „живи“: <img onerror> се опитва
  // да тегли и да изпълни handler-а. Сменяме пространствата с инертно: остават само имена и текст.
  const LIVE_NS = /http:\/\/www\.w3\.org\/(1999\/xhtml|2000\/svg|1998\/Math\/MathML)/g;
  function parseXml(text, type) {
    if (type !== "text/html") text = text.replace(LIVE_NS, "urn:x-glas-inert");
    const d = new DOMParser().parseFromString(text, type);
    if (d.getElementsByTagName("parsererror").length && type !== "text/html") {
      return new DOMParser().parseFromString(text, "text/html");
    }
    return d;
  }
  const local = el => (el.localName || el.nodeName || "").toLowerCase();

  const NESTED = "p,div,h1,h2,h3,h4,h5,h6,li,v,subtitle,blockquote,section,table";
  // блокове в реда на документа; не влизаме във вложени блокове (blockquote > p → само p)
  function collect(rootEl, isBlock, skip) {
    const out = [];
    (function walk(el) {
      for (const c of el.children) {
        const n = local(c);
        if (skip && skip(c, n)) continue;
        if (isBlock(n) && !c.querySelector(NESTED)) {
          // <br> = нов ред (стихове, реплики)
          for (const br of c.getElementsByTagName("br")) br.replaceWith("\n");
          for (const line of (c.textContent || "").split("\n")) { const t = clean(line); if (t.length > 1) out.push(t); }
        } else walk(c);
      }
    })(rootEl);
    return out;
  }

  function fromFb2(text, name) {
    const d = parseXml(text, "application/xml");
    const bt = d.getElementsByTagName("book-title")[0];
    const bodies = [...d.getElementsByTagName("body")].filter(b => !/notes|comments/i.test(b.getAttribute("name") || ""));
    const blocks = [];
    const isBlock = n => n === "p" || n === "v" || n === "subtitle" || n === "text-author";
    for (const body of bodies) blocks.push(...collect(body, isBlock, (c, n) => n === "binary" || n === "image"));
    return { title: (bt && clean(bt.textContent)) || titleFromName(name), blocks };
  }

  async function fromEpub(entries, name) {
    const get = async p => { const f = entries.get(p); return f ? decodeXml(await f()) : null; };
    const container = await get("META-INF/container.xml");
    if (!container) throw new Error("EPUB без META-INF/container.xml.");
    const rf = parseXml(container, "application/xml").getElementsByTagName("rootfile")[0];
    const opfPath = rf && rf.getAttribute("full-path");
    const opfText = opfPath && await get(opfPath);
    if (!opfText) throw new Error("EPUB без OPF файл.");
    const opf = parseXml(opfText, "application/xml");
    const base = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
    const items = new Map();
    for (const it of opf.getElementsByTagName("item")) items.set(it.getAttribute("id"), it.getAttribute("href"));
    const titleEl = opf.getElementsByTagName("dc:title")[0] || opf.getElementsByTagName("title")[0];
    const blocks = [];
    const isBlock = n => /^(p|h[1-6]|li|dd|dt|pre)$/.test(n) || n === "div";
    for (const ref of opf.getElementsByTagName("itemref")) {
      if ((ref.getAttribute("linear") || "yes") === "no") continue;
      const href = items.get(ref.getAttribute("idref"));
      if (!href) continue;
      const path = normPath(base + decodeURIComponent(href.split("#")[0]));
      const html = await get(path);
      if (!html) continue;
      const d = parseXml(html, "application/xhtml+xml");
      const body = d.getElementsByTagName("body")[0];
      if (!body) continue;
      // div се брои за блок само ако няма вложени блокове (виж NESTED)
      blocks.push(...collect(body, isBlock, (c, n) => /^(script|style|svg|img|figure|nav)$/.test(n)));
    }
    return { title: (titleEl && clean(titleEl.textContent)) || titleFromName(name), blocks };
  }
  function normPath(p) {
    const out = [];
    for (const s of p.split("/")) { if (s === "..") out.pop(); else if (s && s !== ".") out.push(s); }
    return out.join("/");
  }

  function finish(r) {
    let n = 0;
    const blocks = [];
    for (const b of r.blocks) { n += b.length; if (n > MAX_CHARS) break; blocks.push(b); }
    if (!blocks.length) throw new Error("Не намерих текст във файла.");
    return { title: r.title, blocks, truncated: blocks.length < r.blocks.length };
  }

  async function importBytes(bytes, name) {
    bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const lower = String(name || "").toLowerCase();
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const entries = readZip(bytes);
      if (entries.has("META-INF/container.xml")) return finish(await fromEpub(entries, name));
      const names = [...entries.keys()];
      const fb2 = names.find(n => /\.fb2$/i.test(n));
      if (fb2) return finish(fromFb2(decodeXml(await entries.get(fb2)()), fb2));
      const txt = names.find(n => /\.txt$/i.test(n));
      if (txt) return finish(fromTxt(decodeText(await entries.get(txt)()), txt));
      throw new Error("В архива няма .fb2, .txt или EPUB.");
    }
    const text = /\.fb2$/.test(lower) ? decodeXml(bytes) : decodeText(bytes);
    if (/\.fb2$/.test(lower) || /<FictionBook[\s>]/.test(text.slice(0, 2000))) return finish(fromFb2(text, name));
    if (/\.x?html?$/.test(lower)) {
      const d = parseXml(text, "text/html");
      return finish({ title: clean((d.querySelector("title") || {}).textContent || "") || titleFromName(name), blocks: collect(d.body, n => /^(p|h[1-6]|li|blockquote)$/.test(n)) });
    }
    return finish(fromTxt(text, name));
  }

  async function importFile(file) {
    if (file.size > MAX_TOTAL) throw new Error("Файлът е твърде голям.");
    return importBytes(new Uint8Array(await file.arrayBuffer()), file.name);
  }

  const api = { importFile, importBytes, readZip, fromTxt, fromFb2, decodeText };
  root.BGImport = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
