// zug-schwarm "Zusammen schätzen" (Guss C, neu): drei Personen schätzen dieselben drei Fragen, jede für sich. Am Ende
// zählt jede richtige Schätzung und ob die Mitte der Gruppe (Median) trifft. Fragen aus dem Seed, nur geprüfte Fakten.
import { fmt, mix } from "../../engines/zug-z2/lib.js";
import { textsFor } from "../../engines/zug/alt.js";

export const SEATS = 3, ASK = 3;
// [Emoji, de, en, richtige Zahl, fünf Antworten]
export const FACTS = [
  ["🎹", "Tasten am Klavier", "Keys on a piano", 88, [48, 64, 76, 88, 100]],
  ["🦴", "Knochen beim Erwachsenen", "Bones in an adult", 206, [112, 160, 206, 254, 302]],
  ["🦷", "Zähne beim Erwachsenen", "Teeth of an adult", 32, [32, 36, 40, 44, 48]],
  ["♟️", "Felder auf dem Schachbrett", "Squares on a chessboard", 64, [16, 32, 48, 64, 80]],
  ["🐙", "Herzen eines Kraken", "Hearts of an octopus", 3, [1, 2, 3, 4, 5]],
  ["🐝", "Augen einer Honigbiene", "Eyes of a honeybee", 5, [2, 3, 4, 5, 6]],
  ["🦒", "Halswirbel einer Giraffe", "Neck bones of a giraffe", 7, [7, 11, 15, 19, 23]],
  ["🕐", "Minuten an einem Tag", "Minutes in a day", 1440, [720, 960, 1200, 1440, 1680]],
  ["🐜", "Beine einer Ameise", "Legs of an ant", 6, [4, 6, 8, 10, 12]],
  ["🎲", "Ecken eines Würfels", "Corners of a cube", 8, [6, 8, 10, 12, 14]]
];
export const TX = {
  de: { sw_h: "👥 {n} von {m} richtig", sw_line: "{e} {v} · 🎯 {k}/{s}{b}", sw_mid: " · 🐝 Mitte trifft", sw_q: "{e} {t}?" },
  en: { sw_h: "👥 {n} of {m} right", sw_line: "{e} {v} · 🎯 {k}/{s}{b}", sw_mid: " · 🐝 middle hits", sw_q: "{e} {t}?" }
};
const X = (lang) => textsFor(TX, lang);
export function facts(doc) { return mix(doc, "schwarm", FACTS.length).slice(0, ASK).map((i) => FACTS[i]); }
export const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];
/** je Frage: Treffer und ob der Median der Gruppe stimmt */
export function tally(doc, m) {
  return facts(doc).map((f, q) => {
    const picks = m.map((t) => f[4][t[q][0]]);
    return { f, hits: picks.filter((v) => v === f[3]).length, mid: median(picks) === f[3] };
  });
}
function turn() {
  return Array.from({ length: ASK }, (_, q) => ({
    w: "pick", n: 1, auto: true, l: "sw_q",
    title: (doc, lang) => { const f = facts(doc)[q]; return fmt(X(lang).sw_q, { e: f[0], t: lang === "en" ? f[2] : f[1] }); },
    from: (doc) => facts(doc)[q][4].map(String)
  }));
}
export default {
  seating: "chain",
  turns: Array.from({ length: SEATS }, turn),
  result(doc, m, lang) {
    const L = X(lang), t = tally(doc, m), n = t.reduce((a, x) => a + x.hits, 0);
    return { h: fmt(L.sw_h, { n, m: SEATS * ASK }), lines: t.map((x) => fmt(L.sw_line, { e: x.f[0], v: x.f[3], k: x.hits, s: SEATS, b: x.mid ? L.sw_mid : "" })) };
  }
};
