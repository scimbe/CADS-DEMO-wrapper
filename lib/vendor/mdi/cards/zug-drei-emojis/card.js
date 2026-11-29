// Zugkarte zug-drei-emojis: Regeln und eigene Texte in game.js, Ablauf und Standardansicht im Zug-Kern (Strang Z1),
// Spezial-Widgets aus src/engines/zug-z2/views.js. fromFree/toFree: Uebergabe an die freie Karte (Strang K).
import manifest from "./manifest.json" with { type: "json" };
import game, { TX } from "./game.js";
import D from "../../engines/zug/turn.json" with { type: "json" };
import { makeZug } from "../../engines/zug/zug.js";
import { VIEWS, previewOf } from "../../engines/zug-z2/views.js";
import { freeHooks } from "../../engines/zug-z2/free.js";

const text = { de: { ...D.text.de, ...TX.de }, en: { ...D.text.en, ...TX.en } };
const card = makeZug({ manifest, games: { emojis: game }, text, view: VIEWS, preview: previewOf(manifest) });
Object.assign(card, freeHooks(manifest));
export default card;
