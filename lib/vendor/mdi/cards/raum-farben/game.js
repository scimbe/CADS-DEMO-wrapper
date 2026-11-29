// raum-farben "Welche Farbe?" (Guss C, neu): Farben zuordnen für Kinder ohne Lesen. Ein Ding, drei Farbfelder.
// Fünf Dinge aus dem Seed, Runde 1 vorgemacht (src/engines/zug-z2/kind.js).
import { mix } from "../../engines/zug-z2/lib.js";
import { kidGame } from "../../engines/zug-z2/kind.js";

export const COLORS = ["🟥", "🟨", "🟩", "🟦", "🟧", "🟪"];
export const THINGS = [["🍓", 0], ["🍅", 0], ["🍋", 1], ["🌻", 1], ["🥒", 2], ["🐸", 2], ["💧", 3], ["🫐", 3], ["🍊", 4], ["🥕", 4], ["🍇", 5], ["🍆", 5]];
export function round(doc, i) {
  const t = THINGS[mix(doc, "farbe", THINGS.length)[i]], c = t[1];
  const set = [c, ...mix(doc, "farbe" + i, COLORS.length).filter((k) => k !== c).slice(0, 2)], order = mix(doc, "farbe-o" + i, 3).map((k) => set[k]);
  return { show: t[0] + " ➜ 🎨", opts: order.map((k) => COLORS[k]), right: order.indexOf(c), sum: t[0] + " ➜ " + COLORS[c] };
}
export default kidGame(round, (lang) => (lang === "en" ? "👆 Which colour?" : "👆 Welche Farbe?"));
