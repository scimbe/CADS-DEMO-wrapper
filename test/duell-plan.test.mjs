// Who may build Freie Karte 2 (lib/duell-plan.mjs): free quota, plans as data, at most N builds at a time, a day limit per
// account, the global day cap (honest "heute-voll", nothing charged), a plan that ends, a refunded build that does not count,
// plan vouchers, the payment adapter "none", GET /api/duell/plan and /api/duell/plan/auftraege (only own orders).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDuell } from '../lib/duell.mjs';
import { createKlaerung } from '../lib/duell-klaerung.mjs';
import { createBau } from '../lib/duell-fk2-bau.mjs';
import { createCredit } from '../lib/duell-credit.mjs';
import { createVouchers, parseVouchers } from '../lib/duell-voucher.mjs';
import { createPlan, planConfig, parsePreise, PLAENE } from '../lib/duell-plan.mjs';
import { createZahlung, noneProvider } from '../lib/duell-zahlung.mjs';

const A = 'aKontoAAAA1', B2 = 'aKontoBBBB2';
const T0 = Date.parse('2026-11-29T10:00:00Z');
const OK_MOD = { json: { risk: 0, cats: [], drink: 'none' } };
const FRAGEN = { ok: true, verstehe: 'ein Spiel. Boote kommen.', fragen: [{ frage: 'Wer bist du im Spiel?', hinweis: '', kacheln: [{ label: 'Ein Segelboot', sub: '', emoji: '⛵' }, { label: 'Eine Badeente', sub: '', emoji: '🦆' }] }] };
const LISTE = { ok: true, titel: 'Segelboot gegen Piraten', verstehe: 'Ein Spiel mit Wasserbomben.', nicht: [], punkte: [
  { text: 'Du steuerst ein Segelboot unten am Rand.', pruefung: 'Links bewegt das Boot nach links.' },
  { text: 'Wasserbomben lassen Piratenboote kentern.', pruefung: 'Ein Treffer gibt Punkte.' },
  { text: 'Mit jeder Runde etwas schneller.', pruefung: 'Runde 2 ist schneller.' }] };
const llm = { async generate(req) { if (req.name === 'check') return OK_MOD; return { json: req.name === 'klaerung_fragen' ? FRAGEN : LISTE }; } };

function unit({ env = {}, laufend = () => 0, guthaben = 0 } = {}) {
  const clock = { t: T0 };
  const dir = mkdtempSync(join(tmpdir(), 'duell-plan-'));
  const credit = createCredit({ env: {}, now: () => clock.t, log: () => {}, file: join(dir, 'credit.json') });
  if (guthaben) credit.grant(A, guthaben, 'voucher', 'abcdef0123456789');
  const plan = createPlan({ env, credit, laufend, now: () => clock.t, log: () => {}, file: join(dir, 'plan.json') });
  return { clock, credit, plan, dir };
}

test('Plan-Tabelle ist Daten; Preis nur aus der Umgebung, ungueltige Eintraege fallen weg', () => {
  assert.equal(PLAENE.frei.karten, 5);
  assert.equal(PLAENE.frei.gleichzeitig, 1);
  const c = planConfig({});
  assert.deepEqual(c.preise, {}, 'no price in the code');
  assert.equal(c.tagGlobal, 20, '5 USD / 0.25 USD worst case per order');
  assert.deepEqual(parsePreise('plus:499:EUR,frei:100:EUR,familie:x:EUR,gold:1:EUR').preise, { plus: { cent: 499, waehrung: 'EUR', periode: 'monat' } });
  assert.equal(planConfig({ DUELL_PLAN_FREI_KARTEN: '2', DUELL_PLAN_KARTEN: 'plus:40' }).plaene.plus.karten, 40);
});

test('Freikontingent: 5 Karten, dann Gutschein-Guthaben, dann ehrlich 402 guthaben', () => {
  const s = unit({ env: { DUELL_PLAN_TAG_KONTO: '99' }, guthaben: 1 });
  for (let i = 0; i < 5; i++) assert.equal(s.plan.reservieren(A), 'frei');
  assert.equal(s.plan.sicht(A).kontingent.rest, 0);
  assert.equal(s.plan.reservieren(A), 'guthaben', 'then the credit');
  assert.deepEqual(s.plan.absage(A), { status: 402, body: { error: 'guthaben' } });
  assert.equal(s.plan.reservieren(A), null);
});

test('Erstattung bei Fehlschlag zaehlt nicht: Karte geht an ihre Quelle zurueck, Tageszaehler bleiben', () => {
  const s = unit({ env: { DUELL_PLAN_TAG_KONTO: '2' }, guthaben: 1 });
  const q = s.plan.reservieren(A);
  assert.equal(s.plan.zurueck(A, q), true);
  assert.equal(s.plan.sicht(A).kontingent.verbraucht, 0);
  assert.equal(s.plan.zurueck(A, q), false, 'nothing to give back twice');
  assert.equal(s.plan.sicht(A).heute.rest, 1, 'the day counter bounds real cost and stays');
  const before = s.credit.available(A);
  assert.equal(s.plan.zurueck(A, 'guthaben'), false, 'no refund of credit that was never spent');
  assert.equal(s.credit.available(A), before);
});

test('Hoechstens 1 Bau gleichzeitig ohne Plan; Tageslimit je Konto; am naechsten Tag wieder', () => {
  let n = 1;
  const s = unit({ laufend: () => n });
  assert.deepEqual(s.plan.absage(A), { status: 429, body: { error: 'parallel', max: 1 } });
  n = 0;
  for (let i = 0; i < 3; i++) assert.ok(s.plan.reservieren(A));
  assert.deepEqual(s.plan.absage(A), { status: 429, body: { error: 'tageslimit', max: 3 } });
  s.clock.t += 86400000;
  assert.equal(s.plan.absage(A), null);
});

test('Globaler Tagesdeckel: heute-voll fuer alle, nichts abgebucht; morgen wieder', () => {
  const s = unit({ env: { DUELL_PLAN_TAG_USD: '0.5', DUELL_PLAN_AUFTRAG_USD: '0.25' } });
  assert.ok(s.plan.reservieren(A)); assert.ok(s.plan.reservieren(B2));
  assert.deepEqual(s.plan.absage(A), { status: 503, body: { error: 'heute-voll' } });
  assert.equal(s.plan.reservieren(A), null);
  assert.equal(s.plan.sicht(A).kontingent.verbraucht, 1, 'the refused order charged nothing');
  assert.equal(s.plan.sicht(A).heute.voll, true);
  s.clock.t += 86400000;
  assert.equal(s.plan.sicht(A).heute.voll, false);
});

test('Plan: Monatskontingent, 2 gleichzeitig; Ablauf zurueck auf frei mit Datum, Guthaben bleibt', () => {
  let n = 1;
  const s = unit({ env: { DUELL_PLAN_TAG_KONTO: '99' }, laufend: () => n, guthaben: 2 });
  for (let i = 0; i < 5; i++) s.plan.reservieren(A, 1, { nach: true });   // the free quota used up
  const p = s.plan.zuweisen(A, 'plus', 30, 'feedbeef00000000');
  assert.equal(p.id, 'plus');
  assert.equal(s.plan.absage(A), null, 'plus allows 2 builds at a time');
  assert.equal(s.plan.reservieren(A), 'plan:2026-11');
  const v = s.plan.sicht(A);
  assert.equal(v.kontingent.art, 'plan'); assert.equal(v.kontingent.gesamt, 30); assert.equal(v.kontingent.rest, 29);
  assert.equal(v.karten, 29 + 2);
  s.clock.t += 31 * 86400000;
  const w = s.plan.sicht(A);
  assert.equal(w.plan.id, 'frei'); assert.equal(w.plan.abgelaufenAm, p.bis, 'the end is named, not silent');
  assert.equal(w.kontingent.rest, 0); assert.equal(w.guthaben, 2, 'credit never expires with the plan');
  assert.deepEqual(s.plan.absage(A), { status: 429, body: { error: 'parallel', max: 1 } });
  n = 0;
  assert.equal(s.plan.reservieren(A), 'guthaben');
  assert.equal(s.plan.zuweisen(A, 'gold', 30), null, 'only plans of the table');
});

test('Kaputte Plan-Datei: Bauen bleibt zu (fail closed), Datei wird nicht ueberschrieben', () => {
  const dir = mkdtempSync(join(tmpdir(), 'duell-plan-'));
  writeFileSync(join(dir, 'plan.json'), '{kaputt');
  const plan = createPlan({ env: {}, file: join(dir, 'plan.json'), log: () => {} });
  assert.equal(plan.broken(), true);
  assert.deepEqual(plan.absage(A), { status: 503, body: { error: 'off' } });
});

test('Zahlung "none": kein Kauf, kein Fake-Checkout; unbekannter Anbieter ist none', async () => {
  const z = createZahlung({ env: {}, log: () => {} });
  assert.equal(z.status(), 'nicht-verfuegbar');
  assert.deepEqual(await z.createCheckout({ plan: 'plus' }), { ok: false, kauf: 'nicht-verfuegbar' });
  assert.equal((await z.webhook({})).status, 404);
  assert.deepEqual(await z.cancel(), { ok: false, kauf: 'nicht-verfuegbar' });
  const logs = [];
  assert.equal(createZahlung({ env: { DUELL_ZAHLUNG: 'stripe' }, log: (o) => logs.push(o) }).id, 'none');
  assert.equal(logs.length, 1);
  assert.equal(noneProvider().id, 'none');
});

test('Plan-Gutschein: Plan fuer N Tage, einmal je Konto; ungueltiger Plan im Eintrag faellt weg', () => {
  const code = 'PLAN-TEST-1', h = createHash('sha256').update(code).digest('hex');
  assert.equal(parseVouchers(`${h}:30:1:10:0:plan@gold`).bad, 1);
  assert.equal(parseVouchers(`${h}:400:1:10:0:plan@plus`).list[0].plan, 'plus');
  const s = unit();
  const v = createVouchers({ env: { DUELL_VOUCHERS: `${h}:30:1:10:0:plan@plus` }, credit: s.credit, plan: s.plan, now: () => s.clock.t, log: () => {} });
  const r = v.redeem(A, null, code);
  assert.equal(r.status, 200); assert.equal(r.body.added, 0); assert.equal(r.body.plan.id, 'plus');
  assert.equal(s.plan.sicht(A).plan.id, 'plus');
  assert.equal(v.redeem(A, null, code).status, 429, 'once per account');
  assert.equal(v.redeem(B2, null, code).status, 200, 'another account may');
});

// ---- together with the order and the build (as in server.mjs) -------------------------------------------------------
function full({ env = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'duell-plan-full-'));
  writeFileSync(join(dir, 'token'), 'bau-token-1234567890abcdef\n');
  const d = createDuell({ env: {}, salt: 's', log: () => {}, llm: async () => '{}' });
  let t = T0;
  const credit = createCredit({ env: {}, now: () => t, log: () => {}, file: join(dir, 'credit.json') });
  let who = { account: true, acct: A, mail: 'a@example.org' };
  const k = createKlaerung({ env: { DUELL_KLAERUNG: 'on', DUELL_KLAERUNG_DIR: join(dir, 'auftraege') }, shared: d.shared, who: async () => who, llm, log: () => {} });
  const bau = createBau({ env: { DUELL_BAU: 'on', DUELL_BAU_TOKEN_FILE: join(dir, 'token'), DUELL_SPIEL_ORIGIN: 'https://spiel.example.org', DUELL_SPIEL_MODULE_DIR: join(dir, 'spiele'), DUELL_APP_URL: 'https://app.example.org/duell', DUELL_BAU_NETZ: '172.31.250.0/28' },
    store: k.store, shared: d.shared, now: () => t, log: () => {} });
  k.useBau(bau);
  const plan = createPlan({ env: { DUELL_PLAN_FREI_KARTEN: '2', ...env }, credit, shared: d.shared, who: async () => who, laufend: (o) => bau.laufend(o),
    auftraege: (o) => k.store.ids().map((id) => k.store.get(id)).filter((x) => x && x.owner === o), zahlung: createZahlung({ env: {} }), file: join(dir, 'plan.json'), now: () => t, log: () => {} });
  Object.assign(d.shared, { age16: () => true, mod: { canCreate: () => ({ ok: true }) }, credit, plan });
  const order = async (p) => {
    const f = await k.fragen(p, { satz: 'Segelboote gegen Piraten', lang: 'de' });
    await k.liste(p, { id: f.body.id, antworten: [{ art: 'kachel', kachel: 0 }] });
    return k.auftrag(p, { id: f.body.id });
  };
  return { d, k, bau, plan, credit, order, setWho: (w) => { who = w; }, tick: (ms) => { t += ms; } };
}

test('Ablauf: jedes angemeldete Konto baut aus dem Freikontingent; 2. Bau gleichzeitig abgelehnt; Fehlschlag gibt die Karte zurueck', async () => {
  const s = full();
  const P = { account: true, acct: A, mail: 'a@example.org' };
  const a = await s.order(P);
  assert.equal(a.status, 202, JSON.stringify(a.body));
  const o = s.k.store.get(a.body.auftrag);
  assert.equal(o.kosten.quelle, 'frei'); assert.equal(o.kosten.stand, 'vorgemerkt');
  assert.deepEqual((await s.order(P)).body, { error: 'parallel', max: 1 });
  const job = s.bau.holen().body;
  const r = await s.bau.ergebnis({ auftrag: job.auftrag.id, lease: job.lease, art: job.art, ok: false, grund: 'kein_spiel', ms: 1, usd: 0 });
  assert.equal(r.status, 200);
  assert.equal(s.k.store.get(a.body.auftrag).kosten.stand, 'frei');
  assert.equal(s.plan.sicht(A).kontingent.verbraucht, 0, 'a failed build does not count');
  assert.equal((await s.order(P)).status, 202, 'free again, the next build may start');
});

test('API: GET /api/duell/plan und /plan/auftraege nur angemeldet, nur eigene Auftraege, Plaene nur mit Preis und Anbieter', async () => {
  const s = full({ env: { DUELL_PLAN_PREISE: 'plus:499:EUR' } });
  const PA = { account: true, acct: A, mail: 'a@example.org' }, PB = { account: true, acct: B2, mail: 'b@example.org' };
  await s.order(PA);
  const srv = http.createServer(async (q, r) => { if (!(await s.plan.route(q, r, new URL(q.url, 'http://x')))) r.writeHead(404).end(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    s.setWho({ account: false });
    assert.equal((await fetch(base + '/api/duell/plan')).status, 401);
    s.setWho({ status: 503 });
    assert.equal((await fetch(base + '/api/duell/plan')).status, 503);
    s.setWho(PA);
    const r = await fetch(base + '/api/duell/plan');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const v = await r.json();
    assert.deepEqual(Object.keys(v).sort(), ['gleichzeitig', 'guthaben', 'gutschein', 'heute', 'karten', 'kauf', 'kontingent', 'plaene', 'plan']);
    assert.deepEqual(v.kontingent, { art: 'frei', gesamt: 2, verbraucht: 1, rest: 1, periode: 'immer' });
    assert.deepEqual(v.gleichzeitig, { laufend: 1, max: 1 });
    assert.deepEqual(v.plaene, [], 'a price alone is no offer: no provider, no terms, no withdrawal info');
    const sell = createPlan({ env: { DUELL_PLAN_PREISE: 'plus:499:EUR' }, zahlung: { status: () => 'verfuegbar' }, file: '', log: () => {} });
    assert.deepEqual(sell.sicht(A).plaene.map((p) => p.id), ['plus'], 'with a provider: only plans with a price (familie has none)');
    assert.equal(v.kauf, 'nicht-verfuegbar');
    const l = await (await fetch(base + '/api/duell/plan/auftraege')).json();
    assert.equal(l.auftraege.length, 1);
    assert.deepEqual(Object.keys(l.auftraege[0]).sort(), ['at', 'auftrag', 'behalten', 'gemeldet', 'kosten', 'status', 'titel']);
    assert.equal(l.auftraege[0].status, 'wartet'); assert.equal(l.auftraege[0].kosten, 'vorgemerkt');
    s.setWho(PB);
    assert.deepEqual(await (await fetch(base + '/api/duell/plan/auftraege')).json(), { auftraege: [] }, 'never another account\'s orders');
    assert.equal((await fetch(base + '/api/duell/plan', { method: 'POST' })).status, 405);
  } finally { srv.close(); }
});
