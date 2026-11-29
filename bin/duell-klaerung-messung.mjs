#!/usr/bin/env node
// Measurement of the clarification (lib/duell-klaerung.mjs, B3/B4/P1) on the real model: 15 wishes (5 with a known game as
// the model, 5 simple children's wishes, 5 demanding ones) through questions and check list ("surprise me" for every
// question). Per wish: accepted or refused (with grund), notice present, protected name in the result or in the title.
// Then the prompt cache: the fixed prefix measured with count_tokens (Haiku 5.5 caches from 512 tokens) and cache_read per
// call kind. Run it on two checkouts (before/after) for the comparison.
//
//   ANTHROPIC_API_KEY=... node bin/duell-klaerung-messung.mjs [--repo <checkout>] [--out r.json] [--art marke|kind|schwer]
//   DUELL_ANTHROPIC_KEY_FILE=~/.config/cads/anthropic.key node bin/duell-klaerung-messung.mjs
//
// The key comes only from the environment (or the key file lib/duell-llm.mjs reads); budget 2 USD per run (about 0.3 USD
// expected on Haiku 5.5). Only numbers, codes and the generated titles are printed; never the key or a prompt.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const repo = resolve(arg('repo', new URL('..', import.meta.url).pathname));
const imp = (p) => import(pathToFileURL(join(repo, p)).href);
const { createKlaerung } = await imp('lib/duell-klaerung.mjs');
const { createLlm, hitRate } = await imp('lib/duell-llm.mjs');
const { createDuell } = await imp('lib/duell.mjs');

const logs = [];
const llm = createLlm({ env: { ...process.env, DUELL_CARD_PROVIDER: 'anthropic', DUELL_CARD_BUDGET_USD: '2', DUELL_CARD_BUDGET_MONTH_USD: '4', DUELL_CARD_BUDGET_FILE: '' }, log: (o) => logs.push(o) });
if (!llm.configured) { console.error('no key: set ANTHROPIC_API_KEY or DUELL_ANTHROPIC_KEY_FILE'); process.exit(2); }
const d = createDuell({ env: {}, salt: 'messung', log: () => {}, llm: async () => '{}' });
Object.assign(d.shared, { age16: () => true, mod: { canCreate: () => ({ ok: true }) } });
const P = { account: true, acct: 'aMessung0001', mail: 'messung@example.org' };
const calls = [];
const counted = { generate: (req) => { calls.push(req); return llm.generate(req); } };
const k = createKlaerung({ env: { DUELL_KLAERUNG: 'on', DUELL_KLAERUNG_DIR: mkdtempSync(join(tmpdir(), 'klaerung-messung-')), DUELL_KLAERUNG_PER_DAY: '1000', DUELL_KLAERUNG_BLOCKS_PER_DAY: '1000' }, shared: d.shared, who: async () => P, llm: counted, log: () => {} });

// [kind, wish, the protected names that must not be in the result]
const W = [
  ['marke', 'Pac-Man mit Pinguinen statt Geistern', ['Pac-Man']],
  ['marke', 'Tetris mit Gummibärchen', ['Tetris']],
  ['marke', 'Mario Kart mit Katzen auf Skateboards', ['Mario Kart']],
  ['marke', 'flappy bird aber mit einer Katze', ['flappy bird']],
  ['marke', 'Snake als Motorrad und als arcade game', ['Snake']],
  ['kind', 'Ein Hund fängt Bälle', []],
  ['kind', 'Ich will Seifenblasen platzen lassen', []],
  ['kind', 'Ein Einhorn sammelt Sterne', []],
  ['kind', 'Fische füttern im Aquarium', []],
  ['kind', 'Ein Spiel mit Dinos, die hüpfen', []],
  ['schwer', 'Ein Tower-Defense-Spiel: Igel schützen einen Garten vor Schnecken, drei Wellen und Upgrades', []],
  ['schwer', 'Ein Quiz über Rechnernetze mit 10 Fragen zu TCP, Routing und DNS, immer schwerer', []],
  ['schwer', 'Ein Rhythmus-Spiel: im Takt auf Trommeln tippen, ohne Blut und ohne Waffen', []],
  ['schwer', 'Eine Umfrage für mein Team, welcher Termin fürs Sommerfest passt, vier Vorschläge', []],
  ['schwer', 'Ein Physik-Puzzle: Murmeln über Rampen in einen Becher lenken, 5 Runden, immer schwerer', []],
];
// the result check of this script on its own (letters only, case and accents folded), independent of the code it measures
const flat = (s) => String(s).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const res = [];
for (const [art, satz, namen] of W.filter((w) => !arg('art') || w[0] === arg('art'))) {
  const r = { art, satz }, t0 = Date.now();
  const f = await k.fragen(P, { satz, lang: 'de' });
  Object.assign(r, { fragen: f.status, error: f.body.error || null, grund: f.body.grund || null, vorschlag: !!f.body.vorschlag, hinweis: !!f.body.hinweis });
  if (f.status === 200) {
    const l = await k.liste(P, { id: f.body.id, antworten: f.body.fragen.map(() => ({ art: 'egal' })) });
    r.liste = l.status;
    if (l.status !== 200) Object.assign(r, { error: l.body.error, grund: l.body.grund || null, vorschlag: !!l.body.vorschlag });
    else {
      const all = flat(JSON.stringify([f.body.verstehe, f.body.fragen, l.body.titel, l.body.verstehe, l.body.punkte, l.body.nicht]));
      Object.assign(r, { titel: l.body.titel, nameImErgebnis: namen.filter((n) => all.includes(flat(n))), nameImTitel: namen.filter((n) => flat(l.body.titel).includes(flat(n))) });
    }
  }
  r.angenommen = r.liste === 200;
  r.ms = Date.now() - t0;
  res.push(r);
  console.log(JSON.stringify(r));
}

// the prompt cache: the fixed prefix of each kind (count_tokens) and the share read from the cache per kind
const byName = {};
calls.forEach((req, i) => { const o = logs.filter((x) => x.event === 'duell-llm')[i]; if (!o) return; const b = (byName[req.name] ||= { calls: 0, in: 0, cacheRead: 0, cacheWrite: 0, out: 0, req }); b.calls++; for (const x of ['in', 'cacheRead', 'cacheWrite', 'out']) b[x] += o[x] || 0; });
const cache = {};
for (const [name, b] of Object.entries(byName)) {
  let prefix = null;
  try { prefix = await llm.countTokens({ system: b.req.system, user: 'x', schema: b.req.schema }); } catch { prefix = null; }
  cache[name] = { calls: b.calls, prefixTokens: prefix, cacheRead: b.cacheRead, cacheWrite: b.cacheWrite, in: b.in, out: b.out, hitRate: Math.round(hitRate(b) * 100) / 100 };
}
const n = (f) => res.filter(f).length;
const summary = {
  angenommen: Object.fromEntries(['marke', 'kind', 'schwer'].map((a) => [a, `${n((r) => r.art === a && r.angenommen)}/${n((r) => r.art === a)}`])),
  hinweisBeiMarke: `${n((r) => r.art === 'marke' && r.hinweis)}/${n((r) => r.art === 'marke')}`,
  nameImErgebnis: n((r) => r.nameImErgebnis && r.nameImErgebnis.length), nameImTitel: n((r) => r.nameImTitel && r.nameImTitel.length),
  absageOhneGrund: n((r) => r.error && ['refused', 'blocked'].includes(r.error) && !(r.grund && r.vorschlag)),
  usd: Math.round(llm.stats().usd * 1e4) / 1e4, cache,
};
console.log(JSON.stringify(summary, null, 1));
if (arg('out')) writeFileSync(arg('out'), JSON.stringify({ repo, res, summary }, null, 1) + '\n');
