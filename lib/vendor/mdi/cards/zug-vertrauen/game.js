// zug-vertrauen "Teilen oder nehmen" (Guss C, neu): wiederholtes Vertrauensspiel zu zweit, fünf Runden. Beide wählen
// geheim 🤝 teilen oder 💰 nehmen. Beide teilen: je 3. Einer nimmt: er bekommt viel, der andere 0. Beide nehmen: je 1.
// Regel (params.spiel): "fair" (nehmen bringt 5), "gier" (nehmen bringt 8), "nebel" (wie fair, Ergebnisse erst am Ende).
import { fmt } from "../../engines/zug-z2/lib.js";
import { textsFor } from "../../engines/zug/alt.js";

export const ROUNDS = 5, SHARE = 0, TAKE = 1;
export const RULES = ["fair", "gier", "nebel"];
export const TX = {
  de: { ve_q: "Runde {r}: teilen oder nehmen?", ve_share: "🤝 teilen", ve_take: "💰 nehmen", ve_last: "↩️ Runde {r}: du {a} · andere {b} · Stand {x}:{y}", ve_fog: "🌫️ Ergebnisse erst am Ende", ve_h: "🏆 {w} gewinnt {a} zu {b}", ve_tie: "🤝 Gleich: {a} zu {b}", ve_line: "Runde {r}: {a} {b}", ve_both: "🤝 {n}× beide geteilt" },
  en: { ve_q: "Round {r}: share or take?", ve_share: "🤝 share", ve_take: "💰 take", ve_last: "↩️ Round {r}: you {a} · other {b} · score {x}:{y}", ve_fog: "🌫️ Results at the end", ve_h: "🏆 {w} wins {a} to {b}", ve_tie: "🤝 Tie: {a} to {b}", ve_line: "Round {r}: {a} {b}", ve_both: "🤝 {n}× both shared" }
};
const X = (lang) => textsFor(TX, lang);
const P = (lang) => (lang === "en" ? ["Player 1", "Player 2"] : ["Spieler 1", "Spieler 2"]);
const ICON = ["🤝", "💰"];
export function docOf(params) { return { regel: params && RULES.includes(params.spiel) ? params.spiel : "fair" }; }
/** Punkte [a, b] einer Runde */
export function pay(doc, a, b) {
  const t = doc.regel === "gier" ? 8 : 5;
  if (a === SHARE && b === SHARE) return [3, 3];
  if (a === TAKE && b === TAKE) return [1, 1];
  return a === TAKE ? [t, 0] : [0, t];
}
export function rounds(doc, m) {
  const out = [];
  for (let r = 0; 2 * r + 1 < m.length; r++) { const a = m[2 * r][0][0], b = m[2 * r + 1][0][0]; out.push({ a, b, s: pay(doc, a, b) }); }
  return out;
}
export function score(doc, m) { return rounds(doc, m).reduce((x, r) => [x[0] + r.s[0], x[1] + r.s[1]], [0, 0]); }
function prompt(r, seat) {
  return {
    w: "pick", n: 1, auto: true, l: "ve_q",
    title: (doc, lang) => fmt(X(lang).ve_q, { r: r + 1 }),
    from: (doc, m, now, lang) => [X(lang).ve_share, X(lang).ve_take],
    ...(r > 0 ? { peek: (doc, m, now, lang) => {
      if (doc.regel === "nebel") return X(lang).ve_fog;
      const rs = rounds(doc, m.slice(0, 2 * r)), last = rs[r - 1], sc = score(doc, m.slice(0, 2 * r));
      const mine = seat === 0 ? [last.a, last.b] : [last.b, last.a], own = seat === 0 ? sc : [sc[1], sc[0]];
      return fmt(X(lang).ve_last, { r, a: ICON[mine[0]], b: ICON[mine[1]], x: own[0], y: own[1] });
    } } : {})
  };
}
export default {
  docOf,
  turns: Array.from({ length: 2 * ROUNDS }, (_, t) => [prompt(Math.floor(t / 2), t % 2)]),
  result(doc, m, lang) {
    const L = X(lang), s = score(doc, m), T = P(lang), rs = rounds(doc, m), both = rs.filter((r) => r.a === SHARE && r.b === SHARE).length;
    const h = s[0] === s[1] ? fmt(L.ve_tie, { a: s[0], b: s[1] }) : fmt(L.ve_h, { w: s[0] > s[1] ? T[0] : T[1], a: Math.max(...s), b: Math.min(...s) });
    return { h, lines: [fmt(L.ve_both, { n: both }), ...rs.map((r, i) => fmt(L.ve_line, { r: i + 1, a: ICON[r.a], b: ICON[r.b] }))] };
  }
};
