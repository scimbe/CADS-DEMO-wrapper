// zug-echo "Gleiches Gefuehl?": jeder tippt sein Gefuehl (Emoji) und raet das des anderen. Engine zug-z2 (manifest.engine
// "zug-z2:echo"), angelegt mit scripts/neue-karte.mjs. Ohne Lesen spielbar: alle Auswahlen sind Gesichter, das Ergebnis
// zeigt Gesichter mit ✅/❌. Rein: Reihenfolge der Gesichter je Partie nur aus dem Seed (mix), kein DOM, keine Uhr.
import { mix } from "../../engines/zug-z2/lib.js";

export const GESICHTER = ["😀", "😴", "😡", "🤩", "😢", "🤪"];
const TXT = {
  de: { ich: "🫵 Wie geht's dir?", du: "🔮 Und dem anderen?", kopf: "🪞 Gleiches Gefühl?", eins: "1️⃣", zwei: "2️⃣", tipp: "🔮" },
  en: { ich: "🫵 How do you feel?", du: "🔮 And the other one?", kopf: "🪞 Same feeling?", eins: "1️⃣", zwei: "2️⃣", tipp: "🔮" }
};
const tx = (lang) => TXT[lang] || TXT.de;
/** Gesichter in der Reihenfolge dieser Partie (beide Geraete gleich, nur aus dem Seed). */
export const gesichter = (doc) => mix(doc, "echo", GESICHTER.length).map((i) => GESICHTER[i]);
const wahl = (title) => ({ w: "pick", n: 1, title: (doc, lang) => tx(lang)[title], from: (doc) => gesichter(doc) });
const zug = () => [wahl("ich"), wahl("du")];

/** Treffer: [Spieler 2 hat Spieler 1 erraten, Spieler 1 hat Spieler 2 erraten]. m[z][0] = eigenes Gefuehl, m[z][1] = Tipp. */
export function treffer(m) { return [m[1][1][0] === m[0][0][0], m[0][1][0] === m[1][0][0]]; }

export default {
  turns: [zug(), zug()],
  result(doc, m, lang) {
    const X = tx(lang), g = gesichter(doc), t = treffer(m), ok = (b) => (b ? "✅" : "❌");
    return {
      // Kopf: Zahl der Treffer als Symbol + Zahl (Status nie nur als Farbe)
      h: X.kopf + " 🎯 " + (Number(t[0]) + Number(t[1])) + "/2 " + (t[0] && t[1] ? "🎉" : t[0] || t[1] ? "👍" : "🤷"),
      lines: [
        X.eins + " " + g[m[0][0][0]] + "  ·  " + X.tipp + " " + g[m[1][1][0]] + " " + ok(t[0]),
        X.zwei + " " + g[m[1][0][0]] + "  ·  " + X.tipp + " " + g[m[0][1][0]] + " " + ok(t[1])
      ]
    };
  }
};
