// zug-gleich "Gleich gedacht" (Guss C, neu): vier Personen wählen je Thema ein Bild, jede für sich – Ziel ist, dasselbe
// wie die anderen zu wählen. Gezählt werden gleiche Paare (gemeinsam, kein Gegeneinander). Themen aus dem Seed.
import { fmt, mix } from "../../engines/zug-z2/lib.js";
import { textsFor } from "../../engines/zug/alt.js";

export const SEATS = 4, ASK = 3;
export const TOPICS = [
  ["🍽️", "Essen", "Food", ["🍕", "🍝", "🍔", "🥗", "🍣", "🌮"]],
  ["🐾", "Tier", "Animal", ["🐶", "🐱", "🐰", "🐢", "🦜", "🐠"]],
  ["☁️", "Wetter", "Weather", ["☀️", "🌧️", "❄️", "🌈", "⛈️", "🌬️"]],
  ["🧳", "Urlaub", "Holiday", ["🏖️", "🏔️", "🏙️", "🏕️", "🚢", "🏡"]],
  ["🏅", "Sport", "Sport", ["⚽", "🏀", "🎾", "🚴", "🏊", "⛷️"]],
  ["🍰", "Nachtisch", "Dessert", ["🍰", "🍦", "🍩", "🍪", "🍫", "🍓"]],
  ["🎵", "Musik", "Music", ["🎸", "🥁", "🎹", "🎻", "🎺", "🎤"]],
  ["🌙", "Abend", "Evening", ["📺", "📚", "🎲", "🛁", "🎮", "🛌"]]
];
export const TX = {
  de: { gl_q: "{e} {t}: wie alle?", gl_h: "🤝 {n} von {m} Paaren gleich", gl_line: "{e} {top}", gl_all: "🎉 Alle gleich!" },
  en: { gl_q: "{e} {t}: like everyone?", gl_h: "🤝 {n} of {m} pairs matched", gl_line: "{e} {top}", gl_all: "🎉 All the same!" }
};
const X = (lang) => textsFor(TX, lang);
export function topics(doc) { return mix(doc, "gleich", TOPICS.length).slice(0, ASK).map((i) => TOPICS[i]); }
const pairsOf = (g) => (g * (g - 1)) / 2;
/** je Thema: Zahl je Bild, gleiche Paare */
export function tally(doc, m) {
  return topics(doc).map((t, q) => {
    const count = t[3].map((_, k) => m.filter((x) => x[q][0] === k).length);
    return { t, count, pairs: count.reduce((a, g) => a + pairsOf(g), 0) };
  });
}
function turn() {
  return Array.from({ length: ASK }, (_, q) => ({
    w: "pick", n: 1, auto: true, pics: true, l: "gl_q",
    title: (doc, lang) => { const t = topics(doc)[q]; return fmt(X(lang).gl_q, { e: t[0], t: lang === "en" ? t[2] : t[1] }); },
    from: (doc) => topics(doc)[q][3].slice()
  }));
}
export default {
  seating: "chain",
  turns: Array.from({ length: SEATS }, turn),
  result(doc, m, lang) {
    const L = X(lang), t = tally(doc, m), n = t.reduce((a, x) => a + x.pairs, 0), max = ASK * pairsOf(SEATS);
    const lines = t.map((x) => fmt(L.gl_line, { e: x.t[0], top: x.t[3].map((s, k) => [s, x.count[k]]).filter((p) => p[1]).sort((a, b) => b[1] - a[1]).map((p) => p[0] + " ×" + p[1]).join("  ") }));
    return { h: fmt(L.gl_h, { n, m: max }), lines: n === max ? [L.gl_all, ...lines] : lines };
  }
};
