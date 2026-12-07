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
