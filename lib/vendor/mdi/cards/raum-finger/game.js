// raum-finger "Alle Finger aufs Handy" – Altregel turns.js:833-836 (GAMES.finger, Tag pre-legacy-removal): ein Geraet,
// alle legen einen Finger auf, nach 3 s Ruhe leuchtet einer. Widget touch (src/render/widgets-more.js), nichts verlaesst
// das Geraet. Eigene kurze Texte (Guss: Symbol zuerst, wenig Text).
import { textsFor } from "../../engines/zug/alt.js";

export const TX = {
  de: { fin_pick: "☝️ Alle Finger drauf. Stillhalten!", fin_h: "☝️ Der Finger ist dran!", fin_note: "🔁 Nochmal?" },
  en: { fin_pick: "☝️ All fingers on. Hold still!", fin_h: "☝️ That finger goes!", fin_note: "🔁 Again?" }
};
const T = (lang) => textsFor(TX, lang);
export default {
  local: true,
  turns: [[{ w: "touch", l: "fin_pick", auto: true }]],
  result(doc, m, lang) { return { h: T(lang).fin_h, lines: [T(lang).fin_note] }; }
};
