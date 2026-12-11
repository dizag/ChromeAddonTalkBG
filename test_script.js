"use strict";
const { parseBlock } = require("./extension/script.js");

// --- драйвер като в четеца ---
function buildScript(blocks) {
  const chain = { lastKey: null, recent: [], map: new Map(), slot: null };
  const speakers = [];
  const seen = new Set();
  const out = [];
  // pass 0: събери говорители от ремарки (за knownOther логиката)
  for (const b of blocks) {
    const parts = require("./extension/script.js").parseBlock(b, chain);
    for (const p of parts) if (p.voice && !seen.has(p.voice.key)) { seen.add(p.voice.key); speakers.push(p.voice); chain.map.set(p.voice.key, p.voice); }
    // презареди chain за истинския минав
    chain.lastKey = null; chain.recent = []; chain.slot = null;
    out.push(blocks.indexOf(b)); // placeholder
  }
  const chain2 = { lastKey: null, recent: [], map: new Map(speakers.map(s => [s.key, s])), slot: null };
  const res = [];
  for (const b of blocks) res.push(parseBlock(b, chain2));
  // гласове
  const F = ["жена2", "жена3"], M = ["мъж", "мъж2"];
  let fi = 0, mi = 0;
  const voiceMap = { narr: "жена" };
  for (const s of speakers) {
    if (s.gender === "f") voiceMap[s.key] = F[fi++ % F.length];
    else if (s.gender === "m") voiceMap[s.key] = M[mi++ % M.length];
    else voiceMap[s.key] = "жена";
  }
  const texts = res.map(parts => ({
    parts: parts.map(p => ({ v: voiceMap[p.voiceKey] || "жена", who: p.voice.name, t: p.text })),
    text: parts.map(p => `[${voiceMap[p.voiceKey] || "жена"}] ${p.text}`).join(" "),
  }));
  return { texts, speakers };
}

const Т = (s) => s;
const проба = [
  // 1: „Козата" – чифтове с ремарки
  "— Господ да те убие, такова нещо! — каза ястребът като вирове. — Откога е станало това с тебе?",
  "— Откак омързях и захрябах, — отвърнала кокошката. — Пущай ме, та да отида на пазара да си купя юфка, после юфка, после месо!",
  "— Добре — казала ястребът. — Хайде да вървим.",
  "— Ама къде? — попитала кокошката.",
  "— При нас — рекъл ястребът.",
  // 2: „Влакът"/предаки – двама непознати на един ред
  "— Вярно. — Вярно е — пригласяло козлетнцето.",
  "— Къде? — При нас.",
  // 3: Предаки от увода – „подигравателно рече", „обади се и кавалът"
  "— Ама, голяма работа! — подигравателно рече Панделей. — Не съм я виждал от три-четири години. Днес случайно погледнах натам и видях, че ги няма. Боре, какво ще правим?",
  "— Наистина! — обади се и кавалът. — Сега, като тръгнем с Панделей, те ще останат.",
  "— То е работа! — сопна се дядо Боре. — Аз не питам за краката. Питам за краката!",
  "— Стига! — извика дядо си. — Натататататъчна глупост! Не мога повече да чакам.",
  // 4: разказ с тиренца вътре (от README-то на-bgmsR demo)
  "— Дай ми ги, бай Яне, и си ходи. — Вземи си я, геле, каквото си ми направила. — И той, подкрепен от обилната храна и питието, които бяха взели от колибата, запали лулата.",
  // 5: чист разказ
  "През есента на седемдесет и пета година Панделей Тервийски бе наела чифлик край Гарвановската река.",
  // 6: „Ваклунът" стил — ремарка с обръщение преди глагола: „— Боре — подигравателно рече Панделей..."
  "— Боре — подигравателно рече Панделей, — не ги ли виждаш?",
];

const { texts, speakers } = buildScript(проба);
console.log("=== ГОВОРИТЕЛИ ===");
for (const s of speakers) console.log(`${s.name} (${s.gender})`);
console.log("\n=== БЛОКОВЕ ===");
texts.forEach((t, i) => {
  console.log(`\n[B${i}]`);
  for (const p of t.parts) console.log(`  [${p.v}] (${p.who}) ${p.t.slice(0, 80)}${p.t.length > 80 ? "…" : ""}`);
});

// ================= пол на героите: регресионни тестове =================
// (пускат се с `node test_script.js`; при грешка — изход с код 1)
const assert = require("assert");
const BG = require("./extension/script.js");
let passed = 0;
const eq = (got, want, msg) => { assert.deepStrictEqual(got, want, msg); passed++; };
const tagG = t => { const s = BG.speakerOfTag(t); return s ? s.key + "/" + s.gender : null; };

// --- ремарки: кой говори и от какъв пол е ---
eq(tagG("каза Майкъл."), "майкъл/m", "Майкъл не е „майка“");
eq(tagG("каза Бабриел."), "бабриел/m", "Бабриел не е „баба“");
eq(tagG("каза Елена."), "елена/f", "Елена не е „елен“");
eq(tagG("каза Агата."), "агата/f", "Агата не е „ага“");
eq(tagG("каза Илия."), "илия/m");
eq(tagG("каза тя."), "@тя/f", "„каза тя“ се губеше заради дължината на думата");
eq(tagG("каза тя и се втурна към него."), "@тя/f");
eq(tagG("започна да обяснява тя."), "@тя/f");
eq(tagG("каза на Хардин."), null, "„каза на Хардин“ — Хардин е слушателят");
eq(tagG("заяви Селдън."), "селдън/m", "глагол извън списъка + име");
eq(tagG("намеси се Линге Чен."), "линге чен/m");
eq(tagG("обясни госпожица Пао и му помогна."), "госпожица пао/f", "титла + име");
eq(tagG("отвърна лорд Финкъл-Макгроу."), "лорд финкъл-макгроу/m");
eq(tagG("каза служителката."), "служителката/f");
eq(tagG("каза техникът."), "техникът/m");
eq(tagG("каза принцесата."), "принцесата/f");
eq(tagG("сопна се дядо Боре."), "дядо/m", "роднинските думи остават сами (както досега)");
eq(BG.speakerOfTag("заекна и млъкна."), null, "„заекна“ е глагол, не заек");

// --- морфология ---
eq(BG.morphGender("мария")[0], "f");
eq(BG.morphGender("нел")[0], "f");
eq(BG.morphGender("никола")[0], "m");
eq(BG.morphGender("хардин")[0], "m");
eq(BG.morphGender("петрова")[0], "f");
eq(BG.morphGender("писаря", new Set(["писарят"]))[0], "m", "кратък член на мъжко съществително");
eq(BG.morphGender("рита", new Set(["ритат"]))[0], "f", "„ритат“ е глагол, не членувана форма");
eq(BG.morphGender("госпожа хакуърт")[0], "f");

// --- улики в самата реплика ---
const cue = (fn, t) => { const o = { m: 0, f: 0 }; fn(t, o); return o.m > o.f ? "m" : o.f > o.m ? "f" : null; };
eq(cue(BG.selfCues, "— Сигурна съм, че е той."), "f");
eq(cue(BG.selfCues, "— Бих искал да попитам нещо."), "m");
eq(cue(BG.selfCues, "— Бях забравила за това."), "f");
eq(cue(BG.selfCues, "— Не съм звезда."), null, "съществително не е улика");
eq(cue(BG.selfCues, "— Приеха условията си."), null);
eq(cue(BG.addrCues, "— Ти си луда!"), "f");
eq(cue(BG.addrCues, "— Сигурен ли сте в това?"), "m");
eq(cue(BG.addrCues, "— Какво си направил?"), "m");

// --- цяла книга: inferGenders + parseBlock(chain.genders) ---
function voices(blocks) {
  const G = BG.inferGenders(blocks);
  const nc = () => ({ lastKey: null, recent: [], map: new Map(), slot: null, genders: G });
  const c1 = nc(), sp = [], seen = new Set();
  for (const b of blocks) for (const p of BG.parseBlock(b, c1)) if (p.voice && !seen.has(p.voice.key)) { seen.add(p.voice.key); sp.push(p.voice); }
  const c2 = nc(); for (const s of sp) c2.map.set(s.key, s);
  const lines = blocks.map(b => BG.parseBlock(b, c2).filter(p => p.kind === "utt").map(p => p.voiceKey + "/" + p.voice.gender));
  return { G, lines };
}

// чуждо име без женско окончание: полът идва от причастия, местоимения и „която“
{
  const { G, lines } = voices([
    "Дорс беше уморена. Тя седна до прозореца и затвори очи.",
    "— Не можем да останем тук — каза Дорс.",
    "— Защо? — попита Хари.",
    "— Защото ни търсят.",
    "— Тогава тръгваме.",
    "Дорс, която не беше спала цяла нощ, само кимна.",
    "— Добре — рече Трилиън. — Сигурна съм, че ще успеем.",
    "— Илит, ти си луда! — извика Хари.",
    "— Не съм — отвърна Илит.",
  ]);
  eq(G.names.get("дорс").gender, "f", "Дорс: „беше уморена“, „Тя“, „която“");
  eq(G.names.get("хари").gender, "m");
  eq(G.names.get("трилиън").gender, "f", "Трилиън: „Сигурна съм“ в собствената реплика");
  eq(G.names.get("илит").gender, "f", "Илит: „ти си луда“ от събеседника");
  eq(lines[3], ["дорс/f"], "редуване: репликата без ремарка е на Дорс");
  eq(lines[4], ["хари/m"], "редуване: и следващата — на Хари");
}

// име на -а, което е мъж: уликите в текста надделяват над окончанието
{
  const { G } = voices([
    "Фара беше стар търговец. Той не обичаше да бърза.",
    "— Няма да стане — каза Фара.",
    "— Ще стане — отвърна Малоу.",
    "Фара, който беше видял много, поклати глава.",
  ]);
  eq(G.names.get("фара").gender, "m", "Фара: „Той“, „който“");
}

// книга само с мъже: непознатите не се редуват мъж/жена, а са два мъжки гласа
{
  const blocks = [];
  for (let i = 0; i < 6; i++) blocks.push("— Така е — каза Хардин.", "— Не съм съгласен — отвърна Пирен.");
  blocks.push("Навън се стъмни и в залата влязоха двама стражи.", "— Кой е там?", "— Никой.", "— Сигурен ли си?", "— Да.");
  const { G, lines } = voices(blocks);
  eq(G.mixed, false);
  eq(G.major, "m");
  eq(lines.slice(13).map(l => l[0].split("/")[1]), ["m", "m", "m", "m"], "няма женски глас за непознати в мъжка книга");
  eq(new Set(lines.slice(13, 15).map(l => l[0])).size, 2, "двамата непознати са с различни ключове (#u1/#u3)");
}

// „каза тя“ → най-близкото женско име; после редуване
{
  const { lines } = voices([
    "— Ела — каза Илит.", "— Идвам — каза Аззи.", "— Побързай — извика Илит. — Сигурна съм, че закъсняваме.",
    "Мина час. Аззи влезе в стаята и Илит скочи на крака.",
    "— Мислех, че няма да дойдеш! — каза тя и се втурна към него.",
    "— Защо? — попита Аззи.",
    "— Защото закъсня.",
  ]);
  eq(lines[4][0], "илит/f", "„каза тя“ → Илит");
  eq(lines[6][0], "илит/f", "редуване след местоимение");
}

// въвеждаща ремарка с двоеточие и кратък разказ преди репликата
{
  const { lines } = voices([
    "— Обещавам! — потвърди Аззи. — Наистина.", "— Добре — каза Илит.",
    "— Обещавам! — повтори Аззи и добави:", "— При нормални условия.", "— Какви? — попита Илит.",
    "Градът спеше.",
    "Илит сви рамене. Беше уморена.", "— Както искаш.",
  ]);
  eq(lines[3][0], "аззи/m", "„…и добави:“ → следващата реплика е на същия");
  eq(lines[7][0], "илит/f", "„Илит сви рамене.“ → говори Илит („Беше уморена“ → жена)");
}

// без chain.genders поведението е старото (API-то е съвместимо)
{
  const c = { lastKey: null, recent: [], map: new Map(), slot: null };
  const p = BG.parseBlock("— Къде? — При нас.", c).map(x => x.voiceKey);
  eq(p, ["#u1", "#u2"], "без inferGenders непознатите се редуват както досега");
}
// бързина: ~1 MB текст
{
  const one = ["— Така е — каза Хардин и стана.", "— Не съм съгласна — отвърна Дорс.", "Хардин беше уморен. Той погледна към прозореца и въздъхна тежко, без да каже нищо повече.", "— Защо?", "— Защото е късно."];
  const big = []; while (big.join("\n").length < 1e6 && big.length < 40000) for (const b of one) big.push(b + " " + big.length);
  const t0 = Date.now(); BG.inferGenders(big); const ms = Date.now() - t0;
  assert(ms < 3000, "inferGenders върху ~1 MB: " + ms + " ms"); passed++;
  console.log(`\ninferGenders: ${big.length} блока за ${ms} ms`);
}
console.log(`OK — ${passed} проверки за пола минаха`);
