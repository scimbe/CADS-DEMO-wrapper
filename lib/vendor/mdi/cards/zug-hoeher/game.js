// zug-hoeher "Höher oder tiefer" (Guss A, neu): sechs Zahlen 1-20 aus dem Seed, für beide gleich. Fünfmal raten, ob die
// nächste höher oder tiefer ist. Wer öfter richtig liegt, gewinnt. Ab 5 Jahren: nur zwei Pfeile, keine Schrift nötig.
import { fmt, mix } from "../../engines/zug-z2/lib.js";
import { textsFor } from "../../engines/zug/alt.js";

export const TX = {
  de: { hoe_q: "🔢 {n}. Die nächste?", hoe_up: "⬆️ höher", hoe_down: "⬇️ tiefer", hoe_win: "🏆 {w} gewinnt {a} zu {b}", hoe_tie: "🤝 Gleich: {a} zu {b}", hoe_row: "🔢 {r}", hoe_peek: "👤 Spieler 1: {a} von 5 richtig" },
  en: { hoe_q: "🔢 {n}. The next one?", hoe_up: "⬆️ higher", hoe_down: "⬇️ lower", hoe_win: "🏆 {w} wins {a} to {b}", hoe_tie: "🤝 Tie: {a} to {b}", hoe_row: "🔢 {r}", hoe_peek: "👤 Player 1: {a} of 5 right" }
};
const X = (lang) => textsFor(TX, lang);
export const ROUNDS = 5;
export function row(doc) { return mix(doc, "hoeher", 20).slice(0, ROUNDS + 1).map((i) => i + 1); }
/** Treffer einer Ratereihe (0 = höher, 1 = tiefer) */
export function hits(doc, a) { const r = row(doc); return a.filter((x, i) => (r[i + 1] > r[i] ? 0 : 1) === x[0]).length; }
function rounds() {
  return Array.from({ length: ROUNDS }, (_, i) => ({ w: "pick", n: 1, auto: true, l: "hoe_q", title: (doc, lang) => fmt(X(lang).hoe_q, { n: row(doc)[i] }), from: (doc, m, now, lang) => [X(lang).hoe_up, X(lang).hoe_down] }));
}
export default {
  turns: [rounds(), rounds().map((p, i) => (i === 0 ? { ...p, peek: (doc, m, now, lang) => fmt(X(lang).hoe_peek, { a: hits(doc, m[0]) }) } : p))],
  result(doc, m, lang) {
    const L = X(lang), a = hits(doc, m[0]), b = hits(doc, m[1]), T1 = lang === "en" ? ["Player 1", "Player 2"] : ["Spieler 1", "Spieler 2"];
    return { h: a === b ? fmt(L.hoe_tie, { a, b }) : fmt(L.hoe_win, { w: a > b ? T1[0] : T1[1], a: Math.max(a, b), b: Math.min(a, b) }), lines: [fmt(L.hoe_row, { r: row(doc).join(" → ") })] };
  }
};
