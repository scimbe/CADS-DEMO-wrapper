// zug-huegel "Drei Hügel" (Guss C, neu): Verteil-Strategie zu zweit. Je Runde verteilen beide geheim zehn Figuren auf die
// Hügel; wer auf einem Hügel mehr hat, holt ihn. Drei Runden, nach jeder Runde sieht man die Aufstellung der anderen.
// Regel (params.spiel): "fest" drei Hügel; "wachsen" je Runde ein Hügel mehr (3, 4, 5); "wert" wie wachsen, Hügel zählen 1, 2, 3 …
import { fmt } from "../../engines/zug-z2/lib.js";
import { textsFor } from "../../engines/zug/alt.js";
import { widget } from "../../engines/zug/widgets.js";

export const ROUNDS = 3, TROOPS = 10;
export const TX = {
  de: { hu_q: "⛰️ Runde {r}: {n} Figuren verteilen", hu_hill: "⛰️ {k}", hu_last: "↩️ Runde {r}: du {a} · andere {b}", hu_h: "🏆 {w} gewinnt {a} zu {b}", hu_tie: "🤝 Gleich: {a} zu {b}", hu_line: "Runde {r}: {a} – {b}", hu_left: "Noch {n} Figuren" },
  en: { hu_q: "⛰️ Round {r}: place {n} pieces", hu_hill: "⛰️ {k}", hu_last: "↩️ Round {r}: you {a} · other {b}", hu_h: "🏆 {w} wins {a} to {b}", hu_tie: "🤝 Tie: {a} to {b}", hu_line: "Round {r}: {a} – {b}", hu_left: "{n} pieces left" }
};
const X = (lang) => textsFor(TX, lang);
const P = (lang) => (lang === "en" ? ["Player 1", "Player 2"] : ["Spieler 1", "Spieler 2"]);
export const RULES = ["fest", "wachsen", "wert"];
export function docOf(params) { return { regel: params && RULES.includes(params.spiel) ? params.spiel : "fest" }; }
export function hills(doc, r) { return doc.regel === "fest" ? 3 : 3 + r; }
export function worth(doc, r, k) { return doc.regel === "wert" ? k + 1 : 1; }
/** Punkte einer Runde [a, b] aus den Aufstellungen */
export function roundScore(doc, r, a, b) {
  const s = [0, 0];
  for (let k = 0; k < hills(doc, r); k++) { if (a[k] > b[k]) s[0] += worth(doc, r, k); else if (b[k] > a[k]) s[1] += worth(doc, r, k); }
  return s;
}
export function rounds(doc, m) {
  const out = [];
  for (let r = 0; 2 * r + 1 < m.length; r++) out.push(roundScore(doc, r, m[2 * r][0], m[2 * r + 1][0]));
  return out;
}
/** Gesamt: gewonnene Runden, bei Gleichstand Hügelpunkte */
export function total(doc, m) {
  const rs = rounds(doc, m), won = [0, 0], pts = [0, 0];
  for (const s of rs) { pts[0] += s[0]; pts[1] += s[1]; if (s[0] > s[1]) won[0]++; else if (s[1] > s[0]) won[1]++; }
  return { won, pts };
}
const shape = (v) => v.join("·");
function prompt(r, seat) {
  return {
    w: "alloc", l: "hu_left", sum: TROOPS, step: 1,
    title: (doc, lang) => fmt(X(lang).hu_q, { r: r + 1, n: TROOPS }),
    from: (doc, m, now, lang) => Array.from({ length: hills(doc, r) }, (_, k) => fmt(X(lang).hu_hill, { k: k + 1 })),
    vals: (doc) => (doc.regel === "wert" ? Array.from({ length: hills(doc, r) }, (_, k) => "⭐" + worth(doc, r, k)) : null),
    ...(r > 0 ? { peek: (doc, m, now, lang) => { const a = m[2 * (r - 1) + seat][0], b = m[2 * (r - 1) + 1 - seat][0]; return fmt(X(lang).hu_last, { r, a: shape(a), b: shape(b) }); } } : {})
  };
}
/** Standard-Verteilen des Zug-Kerns; nur der Rest-Zaehler spricht von Figuren statt Muenzen */
function alloc(p, c) {
  const node = widget(p, c), bids = Array.isArray(c.draft && c.draft.b) ? c.draft.b : [], left = TROOPS - bids.reduce((a, b) => a + (Number.isInteger(b) ? b : 0), 0);
  return { ...node, children: node.children.map((k) => (k.t === "text" && k.role === "small" ? { ...k, text: fmt(X(c.lang).hu_left, { n: left }) } : k)) };
}
export default {
  docOf,
  view: { alloc },
  turns: Array.from({ length: 2 * ROUNDS }, (_, t) => [prompt(Math.floor(t / 2), t % 2)]),
  result(doc, m, lang) {
    const L = X(lang), { won, pts } = total(doc, m), T = P(lang);
    const a = won[0] !== won[1] ? won : pts, h = a[0] === a[1] ? fmt(L.hu_tie, { a: a[0], b: a[1] }) : fmt(L.hu_h, { w: a[0] > a[1] ? T[0] : T[1], a: Math.max(...a), b: Math.min(...a) });
    return { h, lines: rounds(doc, m).map((s, r) => fmt(L.hu_line, { r: r + 1, a: s[0], b: s[1] })) };
  }
};
