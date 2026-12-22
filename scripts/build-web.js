#!/usr/bin/env node
// Сглобява уеб приложението (PWA) в dist/web от четеца на разширението + web/.
// Употреба: node scripts/build-web.js   (преди това: scripts/prepare-assets.sh, ако няма модели)
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
const EXT = path.join(ROOT, "extension");
const WEB = path.join(ROOT, "web");
const OUT = path.join(ROOT, "dist", "web");

const fromExt = ["reader.css", "fonts", "reader.js", "script.js", "import.js", "chitanka.js", "js", "models", "stress", "g2p", "vendor"];
const fromWeb = ["manifest.webmanifest", "pwa.js", "privacy.html", "icons", "dictation"];

// LFS-пойнтър вместо модел = синтезът няма да тръгне; по-добре да спрем тук
for (const f of ["models/bgmtts2q/text.fp16.onnx", "models/bgmtts2q/decoder.mix.onnx", "stress/small.onnx.part00", "vendor/ort-1.20.1/ort-wasm-simd-threaded.wasm"]) {
  const p = path.join(EXT, f);
  if (!fs.existsSync(p) || fs.statSync(p).size < 10000) {
    console.error(`Липсва модел: extension/${f} (LFS пойнтър?). Пусни scripts/prepare-assets.sh`);
    process.exit(1);
  }
}

// моделите за диктуване (само в уеб приложението)
for (const f of ["models/encoder.int8.onnx", "models/encoder.fp32.onnx.part02", "vendor/sherpa-onnx-2.0.4/sherpa-onnx-wasm-main-vad-asr.wasm"]) {
  if (!fs.existsSync(path.join(WEB, "dictation", f))) {
    console.error(`Липсва web/dictation/${f}. Пусни scripts/prepare-dictation.sh`);
    process.exit(1);
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const skip = n => n === ".DS_Store" || n.endsWith(".tmp");
for (const f of fromExt) fs.cpSync(path.join(EXT, f), path.join(OUT, f), { recursive: true, filter: s => !skip(path.basename(s)) });
for (const f of fromWeb) fs.cpSync(path.join(WEB, f), path.join(OUT, f), { recursive: true, filter: s => !skip(path.basename(s)) });
fs.writeFileSync(path.join(OUT, ".nojekyll"), "");

// Адрес на посредника към chitanka (worker/). Празен = без търсене в chitanka.
const API = (process.env.GLAS_API || "").replace(/\/+$/, "");
if (API && !/^https:\/\/[a-z0-9.-]+$/i.test(API) && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(API)) {
  console.error("GLAS_API трябва да е https://хост (без път): " + API);
  process.exit(1);
}

// index.html = reader.html + PWA глава
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'" + (API ? " " + API : ""),
  "img-src 'self' data:",
  "style-src 'self'",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");
let html = fs.readFileSync(path.join(EXT, "reader.html"), "utf8");
const sub = (a, b) => { if (!html.includes(a)) throw new Error("reader.html: не намирам " + a); html = html.replace(a, b); };
sub("<title>Тралала — четец</title>", [
  `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
  `<meta name="referrer" content="no-referrer">`,
  ...(API ? [`<meta name="glas-api" content="${API}">`] : []),
  `<title>Тралала — четец на книги с гласове</title>`,
  `<meta name="description" content="Чете книги на български с различни гласове за разказвача и героите. Локално, без облак.">`,
  `<meta name="theme-color" content="#2f6f4f">`,
  `<link rel="manifest" href="manifest.webmanifest">`,
  `<link rel="icon" href="icons/icon-192.png" type="image/png">`,
  `<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">`,
  `<meta name="apple-mobile-web-app-capable" content="yes">`,
  `<meta name="mobile-web-app-capable" content="yes">`,
  `<meta name="apple-mobile-web-app-title" content="Тралала">`,
].join("\n"));
sub(`src="icons/ext-48.png"`, `src="icons/icon-192.png"`);
sub(`<h1 id="ttl">Тралала</h1>`, `<h1 id="ttl">Тралала</h1><button id="install" type="button"><span aria-hidden="true">⬇</span> Инсталирай</button>`);
sub(`<div id="sub">зареждане…</div>`, `<div id="sub">зареждане…</div>
  <div id="ios-hint">За да го имаш като приложение: натисни <b>Сподели</b> (квадратчето със стрелка) → <b>„Добави към началния екран“</b>. <button id="ios-hint-x" type="button" aria-label="Затвори"><span aria-hidden="true">✕</span></button></div>`);
sub(`<script src="reader.js"></script>`, `<script src="reader.js"></script>\n<script src="pwa.js"></script>\n<script type="module" src="dictation/main.js"></script>`);
sub(`<link rel="stylesheet" href="reader.css">`, `<link rel="stylesheet" href="reader.css">\n<link rel="stylesheet" href="dictation/dictation.css">`);
fs.writeFileSync(path.join(OUT, "index.html"), html);

// service worker: версия = хеш на приложението; моделите не влизат в предварителния кеш (теглят се при нужда)
const code = (dir, re) => fs.readdirSync(path.join(OUT, dir), { recursive: true }).map(f => f.split(path.sep).join("/"))
  .filter(f => re.test(f) && !/^(models|vendor)\//.test(f)).map(f => dir + "/" + f);
const shell = ["./", "index.html", "reader.css", "reader.js", "script.js", "import.js", "chitanka.js", "pwa.js", "manifest.webmanifest",
  "privacy.html", "fonts/literata-cyrillic-wght-normal.woff2", "fonts/literata-latin-wght-normal.woff2", "fonts/inter-cyrillic-wght-normal.woff2", "fonts/inter-latin-wght-normal.woff2", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png",
  ...code("js", /\.js$/), ...code("dictation", /\.(js|css)$/)];
const h = crypto.createHash("sha256");
for (const f of shell) if (f !== "./") h.update(f).update(fs.readFileSync(path.join(OUT, f)));
const version = h.digest("hex").slice(0, 12);
const sw = fs.readFileSync(path.join(WEB, "sw.js"), "utf8")
  .replace("__VERSION__", version)
  .replace("__SHELL_FILES__", JSON.stringify(shell));
fs.writeFileSync(path.join(OUT, "sw.js"), sw);

let bytes = 0;
for (const f of fs.readdirSync(OUT, { recursive: true })) { const s = fs.statSync(path.join(OUT, f)); if (s.isFile()) bytes += s.size; }
console.log(`dist/web готово: версия ${version}, ${(bytes / 1e6).toFixed(1)} MB` + (API ? `, chitanka през ${API}` : ", без търсене в chitanka"));
