// raum-zaehlen "Wie viele?" (Guss C, neu): Zählen bis fünf für Kinder ohne Lesen. Bilder zählen, Punkte-Kachel tippen.
// Jede Kachel zeigt Ziffer und Punkte (Eins-zu-eins-Zuordnung auch ohne Zahlwissen). Runde 1 vorgemacht.
import { mix } from "../../engines/zug-z2/lib.js";
import { kidGame } from "../../engines/zug-z2/kind.js";

export const THINGS = ["🐞", "🍎", "⭐", "🐟", "🎈", "🌸", "🐥", "🍪"];
export const tile = (n) => n + " " + "●".repeat(n);
export function round(doc, i) {
  const n = 1 + mix(doc, "zahl" + i, 5)[0], thing = THINGS[mix(doc, "zahl", THINGS.length)[i]];
  const set = [n, ...mix(doc, "zahl-d" + i, 5).map((k) => k + 1).filter((k) => k !== n).slice(0, 2)].sort((a, b) => a - b);
  return { show: thing.repeat(n), opts: set.map(tile), right: set.indexOf(n), sum: thing.repeat(n) + " ➜ " + n };
}
export default kidGame(round, (lang) => (lang === "en" ? "👆 How many?" : "👆 Wie viele?"));
