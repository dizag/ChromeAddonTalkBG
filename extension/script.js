"use strict";
/* BG Reader Voices — анализ на говорители (чист, тества се с node).
   Правила за български художествен текст:
   - „— реплика — каза X."      => ремарка; репликата е на X
   - „— А — каза X. — Б"        => Б също е на X (продължение след ремарка)
   - „— А. — Б" без ремарка     => двама различни говорители (редуване)
   - „— и тръгнал да си ходи"  => малко начало = разказ; „И той извади..." също
   - ремарката се чете с гласа на разказвача
*/

const SPEECH_STEMS = ["каз","пит","отговор","отвар","отвърн","вик","провик","прошепн","помол","потърс","добав","продълж","завърш","съглас","приглас","потвърд","поздрав","обърна","подхвърл","изрек","рек","реч","попит","рич","извик","посоч","укор","изпя","започна","сподад","изнес","отсеч","отръсн","изсумтя","промърмор","измърмор","рича","подкач","закрич","изкрещ","обад","сопн","писн","повтор","допълн","покан","покани","цъкн","изгръм","тресн"];
const PRONOUN_SUBJ = ["той","тя","то","те","аз","ние","вие","ния"];
const DLG_MARK = /(^|[^а-яА-Я])(?:ти|тие|вий|вие|теб|тебе|ви|стига|хайде|хай|де|ами|нека|нали|нели|какво|кога|къде|защо|кой|каква|колко|дали|или|ли)(?:[^а-яА-Я]|$)/i;
const MALE_ON_A = new Set(["никола","димо","козьо","кольо","бойко","петко","кръстьо","марко","киро","таньо","гешо","мито","яне","ене","зачи","гани","финги","таси","вирине"]);
const FEMALE_WORDS = /^(майк|баб|госпожо|силица|жена|кокошк|кока|коз[ае]|кърма|вдовиц|мома|сестра|лельо|кобила|кума|мацк)/;
const MALE_WORDS = /^(дядо|баща|човек|господин|старец|котарак|петел|кон\b|вълк|магаре|мъж|дивак|войвод|даскал|чокаджия|ага|кехай|юзбашия|вуйчо|чичо|поп(ът|а|е)?$|ястреп|ястреб|сокол|орел|врабец|плъх|заек|глиган|елен|кавал|комат)/;
// „поп“ е и начало на глагол (поправи, попита) — само като цяла дума
const STOPW = new Set(["си","се","му","ми","ѝ","й","го","я","ги","им","ни","ви","ме","на","от","за","при","със","без","пред","след","по","в","из","над","под","като","докато","пък","пак","само","и","там","тук","си.","бавно","бързо","бързичко","тихо","високо","учтиво","сега","после","още","ощем","много","малко","сега"]);

// главни букви в началото на изречение, които не са имена
const CAP_STOP = new Set(["ако","освен","но","а","и","или","нито","след","преди","когато","тогава","после","въпреки","защото","само","дори","още","все","вече","сега","тук","там","ето","да","не","това","този","тази","тези","той","тя","то","те","какво","кой","как","защо","къде","кога","може","възможно","беше","бе","е","обаче","всъщност","значи","така","добре","разбира","естествено","разбира се","освен това"]);
function stripPunct(w) { return w.replace(/^[^А-Яа-яa-z]+|[^А-Яа-яa-z]+$/g, ""); }
function isVerbWord(w) {
  const low = w.toLowerCase();
  if (PRONOUN_SUBJ.includes(low)) return false;
  for (const s of SPEECH_STEMS) if (low.startsWith(s)) return true;
  return false;
}
// дали куски след тирето започва с авторова ремарка
function isTagPiece(t) {
  const toks = t.trim().split(/\s+/);
  if (!toks.length) return false;
  const w0 = toks[0], w0p = stripPunct(w0);
  if (!/^[А-ЯA-Z]/.test(w0)) {
    if (w0p && isVerbWord(w0p)) return true;                       // „отговорила хиената,"
    if (toks.length > 1 && /^[а-яa-z]/.test(toks[1]) && isVerbWord(stripPunct(toks[1]))) return true; // „подигравателно рече..."
  }
  const m = t.match(/^([А-Я][а-я'’]+)\s+([а-я'’']+)(?![а-я'’])/);  // „Петко казал..."
  if (m && isVerbWord(m[2])) return true;
  return false;
}

// от ремарка — кой е говорител? (приема и долни съществителни: майката, козлетнцето...)
function speakerOfTag(t) {
  let rest = t;
  const vm = t.match(new RegExp("^\\s*(?:[а-яА-Я]+\\s+)?((?:" + SPEECH_STEMS.join("|") + ")[а-я'’]*)", "i"));
  if (vm) {
    const vi = t.toLowerCase().indexOf(vm[1].toLowerCase());
    if (vi >= 0) rest = t.slice(vi + vm[1].length);
  } else {
    const t0 = (t.trim().split(/\s+/)[0] || "");
    if (/^[а-я]{5,12}(ла|ло|ли|нал|нал|л)$/.test(t0)) rest = t.trim().split(/\s+/).slice(1).join(" "); // минало свършено: „стигнала до..."
  }
  const toks = rest.split(/[\s,.…;:!?"„”'’—–()]+/).filter(Boolean);
  let i = 0;
  while (i < toks.length) {
    const low = toks[i].toLowerCase();
    if (PRONOUN_SUBJ.includes(low)) break;
    if (STOPW.has(low) || /^(се|си|към|така|нали|нели|ето|ейже)$/.test(low)) { i++; continue; }
    if (low.length >= 4 && /(о|ом)$/.test(low) && !/(то|до)$/i.test(low)) { i++; continue; } // наречия: бавно, нагалено, шепом...
    break;
  }
  if (i >= toks.length) return null;
  const w = stripPunct(toks[i]);
  if (!w || w.length < 3) return null;
  const low = w.toLowerCase();
  if (PRONOUN_SUBJ.includes(low)) {
    const g = low === "тя" ? "f" : (low === "той" || low === "то" || low === "те") ? "m" : "n";
    return { name: w, key: "@" + low, gender: g };
  }
  if (STOPW.has(low)) return null;
  let name = w, gender;
  const next = toks[i + 1] ? stripPunct(toks[i + 1]) : null;
  if (/^[А-Я]/.test(w)) {
    if (CAP_STOP.has(low)) return null;
    if (next && next.length > 1 && /^[А-Я]/.test(next) && !isVerbWord(next) && !CAP_STOP.has(next.toLowerCase()) && new RegExp(w + "\\s+" + next).test(rest)) name += " " + next;
    const lastCh = low.replace(/[^а-яa-z]/g, "").slice(-1);
    gender = "m";
    if ((/[ая]/.test(lastCh) || /[аa]$/.test(low)) && !MALE_ON_A.has(low)) gender = "f";
  } else {
    // долна дума: приемаме само съществителни-подлози (майката, хиената, козлетнцето), не глаголи/прилагателни
    if (!(FEMALE_WORDS.test(low) || MALE_WORDS.test(low) || /(нцето|ището)$/i.test(w))) return null;
    // „моето“, „населението“, „лицето“, „мнението“ — не са герои
    if (/^(мо|тво|сво|негов|нейн|наш|ваш|тяхн|чи|едн|друг|всяк|някак|онов|тов)[а-я]*ето$|[нщ]ието$|ението$|анието$|^(лицето|мястото|детето?|сърцето|небето|цвете|цветето|тялото)$/.test(low)) return null;
    gender = "f";
    if (MALE_WORDS.test(low)) gender = "m";
    if (/ът$|ят$/.test(low)) { const stem = low.replace(/т$/, ""); if (FEMALE_WORDS.test(stem)) gender = "f"; }
  }
  if (FEMALE_WORDS.test(low)) gender = "f";
  if (MALE_WORDS.test(low)) gender = "m";
  return { name, key: name.toLowerCase(), gender };
}

// ================= резитба + разпределяне =================

function splitPieces(text) {
  const delim = /(?:^|(?<=\s))[—–]\s+/g;
  const marks = [];
  let m;
  while ((m = delim.exec(text))) marks.push({ start: m.index, end: m.index + m[0].length });
  if (!marks.length) return [{ dash: false, text: text.trim() }];
  const out = [];
  if (marks[0].start > 0) {
    const pre = text.slice(0, marks[0].start).trim();
    if (pre) out.push({ dash: false, text: pre });
  }
  for (let k = 0; k < marks.length; k++) {
    const begin = marks[k].end;
    const nextBegin = k + 1 < marks.length ? marks[k + 1].start : text.length;
    const seg = text.slice(begin, nextBegin).trim();
    if (seg) out.push({ dash: true, text: seg });
  }
  return out;
}

const NARRATOR = { name: "разказвач", key: "narr", gender: "f" };
const UNKNOWN = {
  "#u1": { name: "непознат 1", key: "#u1", gender: "m" },
  "#u2": { name: "непозната 2", key: "#u2", gender: "f" },
};

// main анализ. chain = { lastKey, recent:[ключове], map:Map, slot }
function parseBlock(text, chain) {
  const pieces = splitPieces(text);
  if (!pieces.some(p => p.dash)) {
    const t = text.trim();
    return t ? [{ voiceKey: "narr", voice: NARRATOR, text: t, kind: "narr" }] : [];
  }
  // фаза 1: груби части {kind, text, spk?, cont?, swap?}
  const draft = [];
  let afterTag = false, tagSpk = null;
  const lastUtt = () => { for (let q = draft.length - 1; q >= 0; q--) if (draft[q].kind === "utt") return draft[q]; return null; };
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (!p.dash) { draft.push({ kind: "narr", text: p.text.trim() }); continue; }
    const t = p.text.trim();
    if (isTagPiece(t) && t.length <= 64) {
      const sp = speakerOfTag(t);
      const lu = lastUtt();
      if (lu && !lu.spkDone && sp) { lu.spk = sp; lu.spkDone = true; } // ремарка описва предишната реплика
      draft.push({ kind: "narr", text: "— " + t });
      tagSpk = sp;
      afterTag = true;
      continue;
    }
    if (afterTag) {
      const lu = lastUtt();
      draft.push({ kind: "utt", text: "— " + t, spk: tagSpk || (lu && lu.spk) || null, cont: true, spkDone: !!(tagSpk || (lu && lu.spkDone)) });
      afterTag = false;
      continue;
    }
    const lower = /^[а-я]/.test(t);
    const toks0 = t.split(/\s+/);
    const pronIn = toks0.length > 2 && !/[?!…]+$/.test(t) &&
      !DLG_MARK.test(t) && toks0.slice(1, 4).some(w => /^(той|тя|те|то)[,.;!?:]?$/.test(w.toLowerCase()));
    const narrLike = lower || pronIn;
    if (narrLike) {
      const spN = speakerOfTag(t); // „попитала кокошката", „питаше той" – без маркер за ремарка
      // местоименен говорител се прилага само след говорен глагол („попита той"), не след разказно действие („И той, подкрепен... запали лулата")
      const verbFirst = /^\s*(?:[а-я]+\s+)?(?:каз|пит|рек|реч|вик|обад|сопн|отг|пока|повтор|цъкн|писн)/i.test(t);
      if (spN && (!spN.key.startsWith("@") || verbFirst)) { const lu2 = lastUtt(draft); if (lu2 && !lu2.spkDone) { lu2.spk = spN; lu2.spkDone = true; } }
      draft.push({ kind: "narr", text: "— " + t }); afterTag = false; continue;
    }
    draft.push({ kind: "utt", text: "— " + t, spk: null, swap: true });
    afterTag = false;
  }
  // фаза 2: гласове; неизвестните се редуват по slot-ове или вземат друг известен
  const parts = [];
  let prev = null; // {key, known}
  for (const d of draft) {
    let key, vObj;
    if (d.kind === "narr") { key = "narr"; vObj = NARRATOR; }
    else if (d.spk) { key = d.spk.key; vObj = d.spk; }
    else if (d.cont) { key = chain.slot || "#u1"; vObj = UNKNOWN[key]; }
    else {
      // нова реплика без ремарка
      let sp = null;
      if (prev && prev.known && chain.recent.length > 1) {
        const alts = chain.recent.filter(k => k !== prev.key && !k.startsWith("@") && k !== "narr");
        if (alts.length) sp = chain.map.get(alts[alts.length - 1]);
      }
      if (sp) { key = sp.key; vObj = sp; }
      else {
        key = chain.slot === "#u1" ? "#u2" : "#u1";
        vObj = UNKNOWN[key];
      }
    }
    const last = parts[parts.length - 1];
    if (last && last.voiceKey === key && last.kind === (d.kind === "narr" ? "narr" : "utt")) last.text += " " + d.text;
    else parts.push({ voiceKey: key, voice: vObj, text: d.text, kind: d.kind === "narr" ? "narr" : "utt" });
    if (d.kind !== "narr") {
      const known = !key.startsWith("#") && key !== "narr" && !key.startsWith("@");
      prev = { key, known };
      chain.slot = key.startsWith("#") ? key : null;
      if (known && !chain.recent.includes(key)) { chain.recent.push(key); if (chain.recent.length > 4) chain.recent.shift(); }
      chain.lastKey = key;
    }
  }
  return parts;
}
if (typeof module !== "undefined") module.exports = { parseBlock, splitPieces, isTagPiece, speakerOfTag, UNKNOWN, NARRATOR };

if (typeof window !== "undefined") window.BGGlas = { parseBlock, splitPieces, isTagPiece, speakerOfTag, UNKNOWN, NARRATOR };
