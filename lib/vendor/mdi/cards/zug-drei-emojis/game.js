// zug-drei-emojis "Drei Emojis für dich" (Guss A, neu): Person 1 waehlt drei Emojis, die zu Person 2 passen; Person 2
// waehlt das passendste und schickt eins zurueck. Ohne Lesen bedienbar, kein Zufall.
import { fmt } from "../../engines/zug-z2/lib.js";
import { textsFor } from "../../engines/zug/alt.js";

export const EMOJIS = ["🦁", "🦊", "🐢", "🦄", "🌞", "🌈", "🔥", "❄️", "🎨", "⚽", "🎵", "📚", "🍕", "🍰", "😂", "🤗", "🚀", "🌻"];
export const TX = {
  de: { de_three: "💌 Drei für die andere Person", de_pick: "✨ Welches passt am besten?", de_back: "↩️ Eins zurück", de_h: "✨ {e} passt am besten", de_all: "💌 {a}", de_line: "↩️ {b}" },
  en: { de_three: "💌 Three for the other person", de_pick: "✨ Which fits best?", de_back: "↩️ One back", de_h: "✨ {e} fits best", de_all: "💌 {a}", de_line: "↩️ {b}" }
};
const X = (lang) => textsFor(TX, lang);
const all = () => EMOJIS.slice();
export default {
  turns: [
    [{ w: "pick", n: 3, l: "de_three", from: all }],
    [{ w: "pick", n: 1, l: "de_pick", from: (doc, m) => m[0][0].map((i) => EMOJIS[i]) }, { w: "pick", n: 1, l: "de_back", from: all }]
  ],
  result(doc, m, lang) {
    const L = X(lang), three = m[0][0].map((i) => EMOJIS[i]);
    return { h: fmt(L.de_h, { e: three[m[1][0][0]] }), lines: [fmt(L.de_all, { a: three.join(" ") }), fmt(L.de_line, { b: EMOJIS[m[1][1][0]] })] };
  }
};
