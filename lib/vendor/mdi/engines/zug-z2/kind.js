// Kinderrunden fuer Z2-Zugkarten (Guss C): fuenf Bildfragen auf einem Geraet, Auswahl nur ueber Bilder. Runde 1 ist
// vorgemacht (der Finger zeigt auf die richtige Kachel), ab Runde 2 zeigt die Kopfzeile, ob die letzte Wahl stimmte.
// Die Karte liefert nur round(doc, i) -> { show, opts, right, sum? }; Zufall nur aus dem Seed (mix in lib.js).
// Ansicht "kid": das Ding gross (Textrolle big), darunter Bildkacheln (choice.pics); die Pruefung haengt am Prompt (check).
import { fmt } from "./lib.js";
import { textsFor, intIn } from "../zug/alt.js";
import { answerInput } from "../zug/widgets.js";

export const ROUNDS = 5;
const TX = {
  de: { kid_yes: "✅ Richtig!", kid_no: "❌ Das war {a}", kid_n: "{n} von {m} richtig" },
  en: { kid_yes: "✅ Right!", kid_no: "❌ That was {a}", kid_n: "{n} of {m} right" }
};
const X = (lang) => textsFor(TX, lang);
export const HAND = "👉";

/** Treffer einer Partie: Antworten m[0] (je Runde [Index]) gegen round().right */
export function score(round, doc, answers) { return answers.filter((a, i) => a && a[0] === round(doc, i).right).length; }
export function stars(n, m) { return "⭐".repeat(n) + "☆".repeat(m - n); }
/** Beschriftung der Kacheln einer Runde; in Runde 1 zeigt der Finger auf die richtige */
export function tiles(r, i) { return r.opts.map((s, k) => (i === 0 && k === r.right ? HAND + s : s)); }

/**
 * @param {(doc:object, i:number) => {show:string, opts:string[], right:number, sum?:string}} round
 * @param {(lang:string) => string} ask  kurze Bildfrage (Emoji zuerst), z. B. "➜ ❓"
 */
export function kidGame(round, ask, rounds = ROUNDS) {
  const prompts = Array.from({ length: rounds }, (_, i) => ({
    w: "kid", i, auto: true, l: "kid",
    title: (doc, lang) => round(doc, i).show + " " + ask(lang),
    check: (v, doc) => Array.isArray(v) && v.length === 1 && intIn(v[0], 0, round(doc, i).opts.length - 1),
    ...(i > 0 ? { peek: (doc, m, now, lang) => { const r = round(doc, i - 1), a = now[i - 1]; return a && a[0] === r.right ? X(lang).kid_yes : fmt(X(lang).kid_no, { a: r.opts[r.right] }); } } : {})
  }));
  return {
    local: true,
    seating: "room",
    words: { you_start: "kid_none" },   // kein "Du fängst an" auf einem Geraet allein
    turns: [prompts],
    example: (p, doc) => [round(doc, p.i).right],
    view: {
      kid(p, c) {
        const r = round(c.doc, p.i), kids = [];
        if (p.peek) kids.push({ t: "text", role: "body", text: p.peek(c.doc, c.m, c.now, c.lang) });
        kids.push({ t: "text", role: "big", text: r.show });
        kids.push({ t: "choice", label: ask(c.lang), pics: true, options: tiles(r, p.i).map((s, k) => ({ label: s, input: answerInput(c, [k]) })) });
        return { t: "stack", children: kids };
      }
    },
    result(doc, m, lang) {
      const L = X(lang), n = score(round, doc, m[0]);
      return { h: stars(n, rounds), lines: [fmt(L.kid_n, { n, m: rounds }), m[0].map((a, i) => { const r = round(doc, i); return r.sum || r.show + " ➜ " + r.opts[r.right]; }).join("  ·  ")] };
    }
  };
}
