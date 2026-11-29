// raum-dazu "Was gehört dazu?" (Guss C, neu): Zuordnen für Kinder ohne Lesen. Ein Tier, drei Bilder, eins passt.
// Fünf Runden aus dem Seed, Runde 1 vorgemacht (src/engines/zug-z2/kind.js).
import { mix } from "../../engines/zug-z2/lib.js";
import { kidGame } from "../../engines/zug-z2/kind.js";

export const PAIRS = [["🐝", "🌼"], ["🐶", "🦴"], ["🐰", "🥕"], ["🐒", "🍌"], ["🐭", "🧀"], ["🐿️", "🌰"], ["🐼", "🎋"], ["🐧", "🧊"], ["🐟", "🌊"], ["🕷️", "🕸️"]];
export function round(doc, i) {
  const at = mix(doc, "dazu", PAIRS.length), p = at[i], others = mix(doc, "dazu" + i, PAIRS.length).filter((k) => k !== p).slice(0, 2);
  const set = [p, ...others], order = mix(doc, "dazu-o" + i, 3).map((k) => set[k]);
  return { show: PAIRS[p][0] + " ➜ ❓", opts: order.map((k) => PAIRS[k][1]), right: order.indexOf(p), sum: PAIRS[p][0] + " ➜ " + PAIRS[p][1] };
}
export default kidGame(round, (lang) => (lang === "en" ? "👆 What fits?" : "👆 Was passt?"));
