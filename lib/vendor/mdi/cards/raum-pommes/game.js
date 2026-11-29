// raum-pommes "Letzte Pommes" – Altregel turns.js:764-782 (GAMES.pommes, nimMove, Tag pre-legacy-removal): Misere-Nim auf
// drei Haufen (3, 4, 5) gegen einen Bot. Leicht: zufaelliger Zug; Gut: Gewinnstrategie. Der Zufall des Bots kommt nur aus
// dem Seed und der Zahl schon genommener Pommes (beide Geraete gleich). Das Widget nim (src/render/widgets-more.js) spielt;
// die Karte liefert den Bot-Zug als Daten (n.botMove) aus dem Entwurf.
import { mulberry32, hash32 } from "../../engines/zug-z2/lib.js";
import { textsFor } from "../../engines/zug/alt.js";
import { base } from "../../engines/zug-z2/views.js";

export const HEAPS = [3, 4, 5];
export const TX = {
  de: { pom_bot: "🤖 Wie stark?", pom_easy: "🐣 Leicht", pom_good: "🦉 Stark", pom_go: "🍟 Zweimal tippen nimmt. Letzte verliert.", pom_won: "🏆 Gewonnen!", pom_lost: "🍟 Letzte Pommes: verloren." },
  en: { pom_bot: "🤖 How strong?", pom_easy: "🐣 Easy", pom_good: "🦉 Strong", pom_go: "🍟 Tap twice to take. Last loses.", pom_won: "🏆 You won!", pom_lost: "🍟 Last fry: you lost." }
};
const T = (lang) => textsFor(TX, lang);
/** Bot-Zug [Haufen, neue Hoehe] fuer Misere-Nim; good = Gewinnstrategie, sonst Zufall aus r */
export function nimMove(heaps, good, r) {
  const big = heaps.filter((h) => h > 1).length, x = heaps.reduce((a, h) => a ^ h, 0);
  if (good) {
    if (big === 1) { const i = heaps.findIndex((h) => h > 1), ones = heaps.filter((h) => h === 1).length; return [i, ones % 2 ? 0 : 1]; }
    if (big > 1 && x) for (let i = 0; i < heaps.length; i++) { const k = heaps[i] ^ x; if (k < heaps[i]) return [i, k]; }
  }
  const live = heaps.map((h, n) => (h ? n : -1)).filter((n) => n >= 0), i = live[Math.floor(r() * live.length)];
  return [i, heaps[i] - 1 - Math.floor(r() * heaps[i])];
}
export function botFor(doc, heaps, good) {
  const taken = HEAPS.reduce((a, b) => a + b, 0) - heaps.reduce((a, b) => a + b, 0);
  return nimMove(heaps, good, mulberry32(hash32("nim|" + doc.seed + "|" + taken)));
}
export default {
  local: true,
  view: {
    nim(p, c) {
      const id = "w" + c.step, d = c.draft && typeof c.draft === "object" ? c.draft["w:" + id] : null;
      const heaps = d && Array.isArray(d.heaps) ? d.heaps : HEAPS, good = c.now[0] ? c.now[0][0] === 1 : false;
      const live = heaps.some((h) => h > 0) && d && d.turn === 1;
      return base(p, c, { heaps: HEAPS.slice(), ...(live ? { botMove: botFor(c.doc, heaps, good) } : {}) });
    }
  },
  turns: [[{ w: "pick", l: "pom_bot", n: 1, auto: true, from: (doc, m, now, lang) => [T(lang).pom_easy, T(lang).pom_good] },
    { w: "nim", l: "pom_go", auto: true }]],
  result(doc, m, lang) { const X = T(lang); return { h: m[0][1] ? X.pom_won : X.pom_lost, lines: [m[0][0][0] ? X.pom_good : X.pom_easy] }; }
};
