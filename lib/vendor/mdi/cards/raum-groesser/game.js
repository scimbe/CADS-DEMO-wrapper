// raum-groesser "Wer ist größer?" (Guss C, neu): Größer/Kleiner für Kinder ohne Lesen. Zwei Tiere, das größere tippen.
// Paare mit klarem Abstand (mindestens zwei Stufen), Runde 1 vorgemacht (src/engines/zug-z2/kind.js).
import { mix } from "../../engines/zug-z2/lib.js";
import { kidGame } from "../../engines/zug-z2/kind.js";

/** von klein nach groß */
export const SIZES = ["🐜", "🐁", "🐇", "🐖", "🐄", "🐘", "🐋"];
export function round(doc, i) {
  const a = mix(doc, "gross" + i, SIZES.length)[0], far = mix(doc, "gross-b" + i, SIZES.length).filter((k) => Math.abs(k - a) >= 2);
  const b = far[0], big = Math.max(a, b), order = mix(doc, "gross-o" + i, 2)[0] === 0 ? [a, b] : [b, a];
  return { show: "⬆️", opts: order.map((k) => SIZES[k]), right: order.indexOf(big), sum: SIZES[Math.min(a, b)] + " < " + SIZES[big] };
}
export default kidGame(round, (lang) => (lang === "en" ? "👆 Who is bigger?" : "👆 Wer ist größer?"));
