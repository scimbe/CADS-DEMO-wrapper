// zug-kette "Bildergeschichte" (Guss C, neu): zwei Personen legen abwechselnd sechs Bilder zu einer Geschichte. Jede
// sieht die Kette bisher und wählt aus sechs Bildern (aus dem Seed). Am Ende steht die Geschichte zum Erzählen da.
import { fmt, mix } from "../../engines/zug-z2/lib.js";
import { textsFor } from "../../engines/zug/alt.js";

export const LEN = 6, CHOICE = 6;
export const POOL = ["🧙", "🐉", "🦊", "🐢", "🤖", "👻", "🏰", "🌋", "🏝️", "🚀", "🌲", "🏠", "🍰", "🎁", "🔑", "🗺️", "💎", "🎈",
  "⚡", "🌧️", "🔥", "❄️", "🌈", "🎉", "😱", "😴", "😂", "🐣", "🚂", "🛶", "🎺", "📦", "🧲", "🕯️", "🐙", "🌙"];
export const TX = {
  de: { ke_first: "📖 Wie fängt es an?", ke_next: "📖 Und dann?", ke_last: "🏁 Wie endet es?", ke_so: "{s}", ke_tell: "🗣️ Erzählt sie euch!" },
  en: { ke_first: "📖 How does it start?", ke_next: "📖 And then?", ke_last: "🏁 How does it end?", ke_so: "{s}", ke_tell: "🗣️ Tell it to each other!" }
};
const X = (lang) => textsFor(TX, lang);
export function choices(doc, t) { return mix(doc, "kette" + t, POOL.length).slice(0, CHOICE).map((i) => POOL[i]); }
export function story(doc, m) { return m.map((x, t) => choices(doc, t)[x[0][0]]); }
export default {
  turns: Array.from({ length: LEN }, (_, t) => [{
    w: "pick", n: 1, auto: true, pics: true, l: "ke",
    title: (doc, lang) => (t === 0 ? X(lang).ke_first : t === LEN - 1 ? X(lang).ke_last : X(lang).ke_next),
    from: (doc) => choices(doc, t),
    ...(t > 0 ? { peek: (doc, m) => story(doc, m).join(" ➜ ") } : {})
  }]),
  result(doc, m, lang) { return { h: story(doc, m).join(" "), lines: [X(lang).ke_tell] }; }
};
