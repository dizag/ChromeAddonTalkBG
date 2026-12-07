// E2E #2: реална страница в chitanka.info → бутон → четец → изчитане.
const { chromium } = require("playwright-core");
const path = require("path");
const fs = require("fs");

const EXT = path.join(__dirname, "extension");
const PROFILE = path.join(__dirname, ".pw-profile2");
function findChrome() {
  if (process.env.BGV_CHROME) return process.env.BGV_CHROME;
  const glob = require("fs").readdirSync(process.env.HOME + "/Library/Caches/ms-playwright")
    .filter(d => d.startsWith("chromium-"));
  for (const d of glob) {
    for (const p of [
      `${process.env.HOME}/Library/Caches/ms-playwright/${d}/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
      `${process.env.HOME}/Library/Caches/ms-playwright/${d}/chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`,
    ]) if (fs.existsSync(p)) return p;
  }
  const sys = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  return fs.existsSync(sys) ? sys : undefined;
}
const EXE = findChrome();

(async () => {
  fs.rmSync(PROFILE, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(PROFILE, {
    executablePath: fs.existsSync(EXE) ? EXE : undefined,
    headless: false,
    args: ["--disable-extensions-except=" + EXT, "--load-extension=" + EXT, "--mute-audio"],
  });
  let sw = null;
  for (let i = 0; i < 60 && !sw; i++) {
    sw = ctx.serviceWorkers().find(w => w.url().startsWith("chrome-extension://"));
    if (!sw) await new Promise(r => setTimeout(r, 500));
  }
  if (!sw) { console.log("NO SERVICE WORKER"); await ctx.close(); process.exit(1); }
  console.log("SW ok");

  const page = await ctx.newPage();
  const resp = await page.goto("https://chitanka.info/text/1171", { waitUntil: "domcontentloaded", timeout: 30000 });
  console.log("chitanka status:", resp && resp.status());
  await page.waitForSelector("#bgv-read-btn", { timeout: 15000 });
  console.log("BUTTON present");

  const np = ctx.waitForEvent("page", { timeout: 15000 });
  await page.click("#bgv-read-btn");
  const reader = await np;
  await reader.waitForLoadState("domcontentloaded");
  console.log("reader url:", reader.url().slice(0, 70));

  await reader.waitForFunction(() => document.getElementById("stat") && (/Моделът за ударения е готов|няма модела|Грешка/.test(document.getElementById("stat").textContent)), null, { timeout: 150000 });
  await reader.waitForFunction(() => document.querySelectorAll("#list .bl").length > 0, null, { timeout: 15000 }).catch(() => {
    console.log("NO .bl — debug:", JSON.stringify(reader ? null : null));
  });
  console.log("DEBUG:", JSON.stringify(await reader.evaluate(() => ({
    stat: document.getElementById("stat").textContent,
    sub: document.getElementById("sub").textContent,
    BGGlas: !!window.BGGlas,
    pasteHidden: document.getElementById("paste-box") && document.getElementById("paste-box").hidden,
    q: window.__b && window.__b.queue.length,
  }))), false);
  if (!await reader.evaluate(() => document.querySelectorAll("#list .vt").length)) { console.log("NO TEXT RENDERED"); await ctx.close(); process.exit(1); }
  const ready2 = await reader.evaluate(() => document.getElementById("stat").textContent);
  console.log("READY:", ready2, "batches:", await reader.evaluate(() => document.querySelectorAll("#list .bl").length));
  console.log("SCRIPT:", JSON.stringify(await reader.evaluate(() => ({
    batches: document.querySelectorAll("#list .bl").length,
    parts: document.querySelectorAll("#list .vt").length,
    voices: [...new Set([...document.querySelectorAll("#list .vt")].map(e => e.title.split(" · ")[1]))],
    sub: document.getElementById("sub").textContent,
  }))));
  if (!/Готово|е готов/.test(ready2)) { console.log("NOT READY / ERR"); await ctx.close(); process.exit(1); }
  await reader.click("#b-play");
  const t0 = Date.now();
  // разходка на главата: 180 s реално време → очакваме ≥150 s синтезиран/изсвирен звук
  try {
    await reader.waitForFunction(() => window.__b.audioSec >= 150 || /Грешка|Край|Няма/.test(document.getElementById("stat").textContent), null, { timeout: 240000 });
  } catch (e) { console.log("HANG at playhead"); }
  const dt = (Date.now() - t0) / 1000;
  const a = await reader.evaluate(() => ({ sec: window.__b.audioSec, q: window.__b.qi, n: window.__b.queue.length, stat: document.getElementById("stat").textContent }));
  console.log("AUDIO_SEC=" + a.sec.toFixed(1), "wall=" + dt.toFixed(1), "queue=" + a.q + "/" + a.n, "stat=" + a.stat);
  console.log(a.sec >= 150 && a.sec >= dt * 0.9 ? "PASS-PLAYHEAD" : "SUSPECT");
  await ctx.close();
})();
