// ERZEUGT von scripts/gen.js aus manifest.engine – nicht von Hand aendern.
// Karte zug-vertrauen: Engine zug-z2, Spiel vertrauen. Neue Karten: Kopf von scripts/gen.js.
import manifest from "./manifest.json" with { type: "json" };
import game from "./game.js";
import D from "../../engines/zug/turn.json" with { type: "json" };
import { makeZug } from "../../engines/zug/zug.js";
import { VIEWS, previewOf } from "../../engines/zug-z2/views.js";
import { freeHooks } from "../../engines/zug-z2/free.js";

const card = makeZug({ manifest, games: { "vertrauen": game }, text: D.text, view: VIEWS, preview: previewOf(manifest), docOf: game.docOf });
Object.assign(card, freeHooks(manifest));
export default card;
