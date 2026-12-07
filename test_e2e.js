// E2E през Playwright Chromium с разпакания екстеншън (SW target = надеждна проверка).
// Изисква: node + playwright-core + Chrome/Chromium (BGV_CHROME или системния).
const { chromium } = require("playwright-core");
const path = require("path");
const fs = require("fs");

const EXT = path.join(__dirname, "extension");
const PROFILE = path.join(__dirname, ".pw-profile");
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
    executablePath: EXE,
    headless: false,
    args: [
      "--disable-extensions-except=" + EXT,
      "--load-extension=" + EXT,
      "--mute-audio",
    ],
  });
  let sw = null;
  for (let i = 0; i < 60 && !sw; i++) {
    sw = ctx.serviceWorkers().find(w => w.url().startsWith("chrome-extension://"));
    if (!sw) await new Promise(r => setTimeout(r, 500));
  }
  if (!sw) { console.log("NO SERVICE WORKER"); await ctx.close(); process.exit(1); }
  const extId = sw.url().match(/chrome-extension:\/\/([a-p]{32})/)[1];
  console.log("SW ok, ext id:", extId);

  const page = await ctx.newPage();
  page.on("console", m => console.log("[page]", m.text().slice(0, 220)));
  page.on("pageerror", e => console.log("[pageerror]", String(e).slice(0, 400)));
  await page.goto(`chrome-extension://${extId}/reader.html`);

  try {
    // Готово = моделите заредени; „ударения" съобщението идва след това и не бива да чакаме то.
    await page.waitForFunction(() => /готово|готов|Грешка|error/i.test(document.getElementById("stat").textContent),
      null, { timeout: 150000 });
    const st = await page.textContent("#stat");
    console.log("READY:", st);
    if (/Грешка/.test(st)) { await ctx.close(); process.exit(1); }
  } catch (e) {
    console.log("NOT READY:", await page.textContent("#stat").catch(() => "no #stat"));
    await ctx.close(); process.exit(1);
  }

  const probe = "През есента на седемдесет и пета година Панделей Тервийски нае чифлик край Гарвановската река.\n\n— Господ да те убие, такова нещо! — каза ястрепът като вирове. — Откога е станало това с тебе?\n\n— Откак омързях и захрябах, — отвърнала кокошката. — Пущай ме, та да отида на пазара!";
  await page.evaluate(t => {
    document.getElementById("paste").value = t;
    document.getElementById("paste-go").click();
  }, probe);
  await page.waitForTimeout(800);
  console.log("SCRIPT:", JSON.stringify(await page.evaluate(() => ({
    blocks: document.querySelectorAll("#list .bl").length,
    voices: [...new Set([...document.querySelectorAll("#list .vt")].map(e => e.title.split(" · ")[1]))],
  }))));
  await page.click("#b-play");
  const t0 = Date.now();
  try {
    await page.waitForFunction(() => /Край|Няма|Грешка|error/i.test(document.getElementById("stat").textContent),
      null, { timeout: 300000 });
    const dt = (Date.now() - t0) / 1000;
    const a = await page.evaluate(() => ({ sec: window.__b.audioSec, q: window.__b.qi, n: window.__b.queue.length, stat: document.getElementById("stat").textContent }));
    console.log("AUDIO_SEC=" + a.sec.toFixed(1) + " wall=" + dt.toFixed(1) + " batches=" + a.q + "/" + a.n + " stat=" + a.stat);
    console.log(/Грешка/.test(a.stat) ? "FAIL: " + a.stat : (a.sec > 10 && a.q >= a.n ? "PASS" : "SUSPECT (audio too short or queue not drained)"));
    if (/Грешка/.test(a.stat)) process.exit(2);
  } catch (e) {
    console.log("TIMEOUT stat:", await page.textContent("#stat").catch(() => "?"));
    console.log("AUDIO_SEC:", await page.evaluate(() => window.__b && window.__b.audioSec));
    process.exit(2);
  }
  await ctx.close();
})();
