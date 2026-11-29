// zug-versteck "Sterne verstecken" (Guss A, neu): Person 1 versteckt drei Sterne auf 5x5 Feldern, Person 2 hat fünf
// Tipps. Jeder gefundene Stern zählt. Widget grid (src/engines/zug-z2/views.js), kein Zufall.
import { fmt } from "../../engines/zug-z2/lib.js";
import { textsFor } from "../../engines/zug/alt.js";

export const TX = {
  de: { ver_hide: "⭐ Versteck drei Sterne.", ver_seek: "🔍 Fünf Tipps: Wo sind die Sterne?", ver_h: "⭐ {n} von 3 gefunden", ver_all: "🏆 Alle gefunden!", ver_none: "🙈 Gut versteckt!", ver_some: "👀 Knapp!" },
  en: { ver_hide: "⭐ Hide three stars.", ver_seek: "🔍 Five taps: where are the stars?", ver_h: "⭐ {n} of 3 found", ver_all: "🏆 Found them all!", ver_none: "🙈 Well hidden!", ver_some: "👀 Close one!" }
};
const X = (lang) => textsFor(TX, lang);
export function found(hidden, taps) { return taps.filter((t) => hidden.includes(t)).length; }
export default {
  turns: [[{ w: "grid", l: "ver_hide", n: 3 }], [{ w: "grid", l: "ver_seek", n: 5 }]],
  result(doc, m, lang) {
    const L = X(lang), n = found(m[0][0], m[1][0]);
    return { h: fmt(L.ver_h, { n }), lines: [n === 3 ? L.ver_all : n === 0 ? L.ver_none : L.ver_some] };
  }
};
