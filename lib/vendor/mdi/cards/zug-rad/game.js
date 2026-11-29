// zug-rad "Dein Schicksal von mir" – Ablauf nach Altregel turns.js:290-294 (GAMES.rad, Tag pre-legacy-removal): Person 1
// waehlt drei Schicksale, Person 2 waehlt eine Zahl; welche Zahl welches Schicksal traegt, mischt allein der Seed.
// Schicksale als eigene Emoji-Liste (Guss: ohne Lesen bedienbar), nur Spass, keine Gesundheits-/Geldaussagen.
import { fmt, mix } from "../../engines/zug-z2/lib.js";
import { textsFor } from "../../engines/zug/alt.js";

export const FATES = [
  ["🍀", "Glück heute", "Luck today"], ["🍕", "Pizza naht", "Pizza is coming"], ["🌈", "Bunter Tag", "Colourful day"],
  ["😂", "Lachanfall", "Fit of giggles"], ["🎁", "Kleine Überraschung", "Small surprise"], ["🐶", "Neuer Freund", "New friend"],
  ["☀️", "Sonne satt", "Lots of sun"], ["🎵", "Ohrwurm", "Catchy tune"], ["🛋️", "Faulenzen erlaubt", "Lazy time allowed"]
];
export const TX = {
  de: { rad_pick: "🎡 Wähl drei.", rad_spin: "🔢 Wähl eine Zahl.", rad_h: "🎡 Dein Schicksal", rad_n: "{n}", rad_fun: "Nur Spaß 😉" },
  en: { rad_pick: "🎡 Pick three.", rad_spin: "🔢 Pick a number.", rad_h: "🎡 Your fate", rad_n: "{n}", rad_fun: "Just for fun 😉" }
};
const X = (lang) => textsFor(TX, lang);
export function fateText(i, lang) { const f = FATES[i]; return f[0] + " " + (lang === "en" ? f[2] : f[1]); }
const fates = (doc, m, now, lang) => FATES.map((x, i) => fateText(i, lang));
const numbers = (doc, m, now, lang) => ["1️⃣", "2️⃣", "3️⃣"];
/** Schicksal hinter Zahl k (0-2): Rad-Reihenfolge aus dem Seed */
export function fateIndex(doc, m, k) { return m[0][0][mix(doc, "rad", 3)[k]]; }
export default {
  turns: [[{ w: "pick", n: 3, l: "rad_pick", from: fates }], [{ w: "pick", n: 1, auto: true, l: "rad_spin", from: numbers }]],
  result(doc, m, lang) { return { h: X(lang).rad_h, lines: [fateText(fateIndex(doc, m, m[1][0][0]), lang), X(lang).rad_fun] }; }
};
