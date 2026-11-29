// My Daily Idea, "Freie Karte 2" for every signed-in account (user, 29.11.2026): WHO MAY BUILD is decided here, in one place,
// on the server (no client policy). lib/duell-fk2-bau.mjs asks absage() before an order and reservieren()/zurueck() for its
// one reservation; the app only shows what GET /api/duell/plan says.
//
//   account without a plan: a free quota (DUELL_PLAN_FREI_KARTEN, 5 cards in all, "immer"), 1 build at a time
//   account with a plan:    the plan's cards per calendar month (UTC) and builds at a time, from PLAENE below
//   both:                   at most DUELL_PLAN_TAG_KONTO orders per account and UTC day; after the quota the credit of
//                           lib/duell-credit.mjs (vouchers, earned credit) is spent; a global day cap over all accounts
//                           (DUELL_PLAN_TAG_USD / DUELL_PLAN_AUFTRAG_USD orders, the worst case the build worker reserves per
//                           order, apps/mdi/bau/konfig.mjs KOSTEN): then 503 heute-voll, nothing charged, tomorrow again.
//   A reservation is booked on success only (lib/duell-fk2-bau.mjs); a build without a game, a report or a deleted order
//   gives it back to the source it came from (quota or credit), so a refunded build does not count. The day counters are
//   not given back: they bound real cost, which a failed build also had.
//
// Plans are data (PLAENE): cards per month and builds at a time; a price exists only from the environment
// (DUELL_PLAN_PREISE "plus:499:EUR,familie:899:EUR", cents per month). A plan is listed only with a price AND a provider
// that can sell (lib/duell-zahlung.mjs status 'verfuegbar'); today none, so no offer appears (no offer without the legal info).
// A plan reaches an account only through a voucher (lib/duell-voucher.mjs, entry with ":plan@<id>", amount = days) or a
// payment provider (lib/duell-zahlung.mjs, today "none": no purchase possible). When it ends the account is back on the free
// quota; credit never expires with it, and the API names the date (abgelaufenAm) instead of a silent change.
//
//   GET /api/duell/plan             login -> 200 { plan, kontingent, guthaben, karten, gleichzeitig, heute, plaene, kauf, gutschein }
//   GET /api/duell/plan/auftraege   login -> 200 { auftraege: [...] }   only the account's own orders (owner checked here)
//   both: 401 login | 503 off (store broken or account service down)
//
//   env                        default   meaning
//   DUELL_PLAN_FREI_KARTEN     5         free cards per account in all (no plan)
//   DUELL_PLAN_FREI_PARALLEL   1         builds at a time without a plan
//   DUELL_PLAN_KARTEN          (table)   cards per month per plan, "plus:30,familie:60"
//   DUELL_PLAN_PARALLEL        (table)   builds at a time per plan, "plus:2,familie:3"
//   DUELL_PLAN_PREISE          (none)    "plus:499:EUR": cents per month; without it no plan is shown
//   DUELL_PLAN_TAG_KONTO       3         orders per account and UTC day
//   DUELL_PLAN_TAG_USD         5         global day cap in USD (the worker's KOSTEN.jeTagUsd; set it with MDI_BAU_TAGESGRENZE_USD)
//   DUELL_PLAN_AUFTRAG_USD     0.25      worst case per order (the worker's KOSTEN.jeAuftragUsd)
//   DUELL_PLAN_FILE            plan.json next to DUELL_AI_STATE_FILE
//
// Storage: DUELL_PLAN_FILE (default plan.json next to DUELL_AI_STATE_FILE), keys are the account HMACs of lib/duell-ai.mjs;
// atomic write, an unreadable file is kept aside and building stays closed (fail closed).

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { keepCorrupt } from './duell-mod.mjs';

const DAY = 86400000;
const KEY_RE = /^[a-z][A-Za-z0-9:_-]{8,80}$/;
const int = (v, d) => { const n = Number(v); return v !== undefined && v !== '' && Number.isInteger(n) && n >= 0 ? n : d; };
const pos = (v, d) => { const n = Number(v); return v !== undefined && v !== '' && Number.isFinite(n) && n > 0 ? n : d; };

/** The plan table (data). `frei` is every account without a plan. Cards per month and parallel builds can be set per plan
 *  with DUELL_PLAN_KARTEN / DUELL_PLAN_PARALLEL ("plus:30,familie:60"); the price only with DUELL_PLAN_PREISE. */
export const PLAENE = Object.freeze({
  frei: Object.freeze({ karten: 5, periode: 'immer', gleichzeitig: 1 }),
  plus: Object.freeze({ karten: 30, periode: 'monat', gleichzeitig: 2 }),
  familie: Object.freeze({ karten: 60, periode: 'monat', gleichzeitig: 3 }),
});
export const PLAN_IDS = Object.keys(PLAENE).filter((id) => id !== 'frei');

const pairs = (raw) => String(raw || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.split(':'));
/** "plus:499:EUR" -> { plus: { cent: 499, waehrung: 'EUR', periode: 'monat' } }; bad entries are dropped and counted */
export function parsePreise(raw) {
  const out = {}; let bad = 0;
  for (const [id, cent, w] of pairs(raw)) {
    const c = Number(cent);
    if (!PLAN_IDS.includes(id) || !Number.isInteger(c) || c < 1 || c > 100000 || !/^[A-Z]{3}$/.test(String(w || ''))) { bad++; continue; }
    out[id] = { cent: c, waehrung: w, periode: 'monat' };
  }
  return { preise: out, bad };
}

export function planConfig(env = process.env) {
  const plaene = {};
  const karten = Object.fromEntries(pairs(env.DUELL_PLAN_KARTEN).filter(([id, n]) => PLAN_IDS.includes(id) && int(n, -1) > 0).map(([id, n]) => [id, Number(n)]));
  const par = Object.fromEntries(pairs(env.DUELL_PLAN_PARALLEL).filter(([id, n]) => PLAN_IDS.includes(id) && int(n, -1) > 0).map(([id, n]) => [id, Number(n)]));
  for (const [id, p] of Object.entries(PLAENE)) plaene[id] = { ...p, karten: karten[id] ?? p.karten, gleichzeitig: par[id] ?? p.gleichzeitig };
  plaene.frei.karten = int(env.DUELL_PLAN_FREI_KARTEN, PLAENE.frei.karten);
  plaene.frei.gleichzeitig = int(env.DUELL_PLAN_FREI_PARALLEL, PLAENE.frei.gleichzeitig) || 1;
  const tagUsd = pos(env.DUELL_PLAN_TAG_USD, 5), auftragUsd = pos(env.DUELL_PLAN_AUFTRAG_USD, 0.25);
  return {
    plaene,
    preise: parsePreise(env.DUELL_PLAN_PREISE).preise,
    tagKonto: int(env.DUELL_PLAN_TAG_KONTO, 3),
    tagGlobal: Math.floor(tagUsd / auftragUsd),
  };
}

/**
 * credit: lib/duell-credit.mjs. laufend(owner) -> orders of this account waiting or building (lib/duell-fk2-bau.mjs).
 * auftraege(owner) -> the account's orders (the order store of lib/duell-klaerung.mjs). zahlung: lib/duell-zahlung.mjs.
 */
export function createPlan({ env = process.env, vorher = () => 0, credit = null, laufend = () => 0, auftraege = () => [], zahlung = null, vouchersOn = () => false, shared = null, who = null, file, now = () => Date.now(), log = (o) => console.log(JSON.stringify(o)) } = {}) {
  const cfg = planConfig(env);
  const path = file !== undefined ? file : env.DUELL_PLAN_FILE || (env.DUELL_AI_STATE_FILE ? dirname(env.DUELL_AI_STATE_FILE) + '/plan.json' : '');
  // key -> { p?: { id, bis, tags: [voucher tag] }, alt?: { id, bis } (the last plan that ended), f: free cards used,
  //          m: { id: 'YYYY-MM', n } plan cards used this month, d: { id: day, n } orders today }
  const book = new Map();
  let tag = { id: -1, n: 0 };   // all accounts, this UTC day
  let broken = false;
  if (path && existsSync(path)) {
    try { const j = JSON.parse(readFileSync(path, 'utf8')); for (const [k, v] of Object.entries(j.book || {})) book.set(k, v); if (j.tag) tag = j.tag; }
    catch (e) { broken = true; keepCorrupt(path, log, 'duell-plan'); log({ event: 'duell-plan-load-failed', why: String(e && e.message || e).slice(0, 120) }); }
  }
  function flush() {
    if (!path || broken) return;
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path + '.tmp', JSON.stringify({ v: 1, tag, book: Object.fromEntries(book) }), { mode: 0o600 });
      renameSync(path + '.tmp', path);
    } catch (e) { log({ event: 'duell-plan-write-failed', why: String(e && e.message || e).slice(0, 120) }); }
  }
  const tagId = () => Math.floor(now() / DAY);
  const monat = () => new Date(now()).toISOString().slice(0, 7);
  const acc = (key) => { let a = book.get(key); if (!a) { a = { f: 0 }; book.set(key, a); } return a; };
  /** the plan in force (an ended plan moves to alt, once, with its end date) */
  function planOf(key) {
    const a = book.get(key);
    if (a && a.p && Date.parse(a.p.bis) <= now()) { a.alt = { id: a.p.id, bis: a.p.bis }; delete a.p; delete a.m; flush(); }
    return a && a.p && cfg.plaene[a.p.id] ? a.p : null;
  }
  const regel = (key) => { const p = planOf(key); return { id: p ? p.id : 'frei', ...cfg.plaene[p ? p.id : 'frei'] }; };
  const verbraucht = (key) => {
    const a = book.get(key);
    if (planOf(key)) return a.m && a.m.id === monat() ? a.m.n : 0;
    // free cards: those of the direct form (lib/duell-ai.mjs, vorher) and those of orders are the same allowance
    return ((a && a.f) || 0) + vorher(key);
  };
  const rest = (key) => Math.max(0, regel(key).karten - verbraucht(key));
  const heuteKonto = (key) => { const a = book.get(key); return a && a.d && a.d.id === tagId() ? a.d.n : 0; };
  const heuteAlle = () => (tag.id === tagId() ? tag.n : 0);
  const guthaben = (key) => (credit && credit.available ? credit.available(key) : 0);

  /** null when this account may place an order now, else the honest refusal { status, body } (nothing is charged) */
  function absage(key) {
    if (broken || !KEY_RE.test(String(key))) return { status: 503, body: { error: 'off' } };
    if (heuteAlle() >= cfg.tagGlobal) return { status: 503, body: { error: 'heute-voll' } };
    const r = regel(key);
    if (laufend(key) >= r.gleichzeitig) return { status: 429, body: { error: 'parallel', max: r.gleichzeitig } };
    if (heuteKonto(key) >= cfg.tagKonto) return { status: 429, body: { error: 'tageslimit', max: cfg.tagKonto } };
    if (rest(key) < 1 && guthaben(key) < 1) return { status: 402, body: { error: 'guthaben' } };
    return null;
  }
  /** reserves n cards: the quota first, then credit. -> 'frei' | 'plan:YYYY-MM' | 'guthaben' | null (nothing reserved).
   *  The source is kept with the order (kosten.quelle) so zurueck() gives it back exactly where it came from. */
  function reservieren(key, n = 1, { nach = false } = {}) {
    if (broken || !KEY_RE.test(String(key))) return null;
    if (!nach && absage(key)) return null;
    let quelle = null;
    const a = acc(key);
    if (rest(key) >= n) {
      if (planOf(key)) { if (!a.m || a.m.id !== monat()) a.m = { id: monat(), n: 0 }; a.m.n += n; quelle = 'plan:' + a.m.id; }
      else { a.f = (a.f || 0) + n; quelle = 'frei'; }
    } else if (credit && credit.spend && credit.spend(key, n)) quelle = 'guthaben';
    if (!quelle) return null;
    if (!nach) { a.d = { id: tagId(), n: heuteKonto(key) + 1 }; tag = { id: tagId(), n: heuteAlle() + 1 }; }
    flush();
    return quelle;
  }
  /** gives a reservation back to its source (a build without a game, a report, a deleted order) -> true when given back.
   *  A plan card of an earlier month or of a plan that ended is not given back into a new period (it had its month). */
  function zurueck(key, quelle, n = 1) {
    if (quelle === 'guthaben') return !!(credit && credit.refund && credit.refund(key, n));
    const a = book.get(key);
    if (!a) return false;
    if (quelle === 'frei' && (a.f || 0) >= n) a.f -= n;
    else if (typeof quelle === 'string' && quelle.startsWith('plan:') && a.m && a.m.id === quelle.slice(5) && a.m.n >= n) a.m.n -= n;
    else return false;
    flush();
    return true;
  }
  /** a plan for `tage` days (a voucher; later a payment). An active plan of the same id is extended. -> { id, bis } | null */
  function zuweisen(key, id, tage, vtag = '') {
    if (broken || !KEY_RE.test(String(key)) || !PLAN_IDS.includes(id) || !(Number.isInteger(tage) && tage >= 1 && tage <= 400)) return null;
    const a = acc(key), p = planOf(key);
    const ab = p && p.id === id ? Date.parse(p.bis) : now();
    if (!p || p.id !== id) a.m = { id: monat(), n: 0 };
    a.p = { id, bis: new Date(ab + tage * DAY).toISOString() };
    if (vtag) a.g = [...(a.g || []), { v: vtag, at: now() }].slice(-50);
    delete a.alt;
    flush();
    log({ event: 'duell-plan', ok: true, plan: id, tage });
    return { id, bis: a.p.bis };
  }
  /** how often a voucher tag gave a plan (of one account, or of all) since `since` */
  function vergeben(vtag, { key, since = 0 } = {}) {
    let n = 0;
    for (const [k, a] of book) if ((key === undefined || k === key) && Array.isArray(a.g)) for (const x of a.g) if (x.v === vtag && x.at >= since) n++;
    return n;
  }
  /** what the account sees: no counter of other people, only its own numbers and the prices that really exist */
  function sicht(key) {
    const p = planOf(key), r = regel(key), a = book.get(key);
    const g = guthaben(key), re = rest(key);
    const kauf = zahlung && zahlung.status ? zahlung.status() : 'nicht-verfuegbar';
    return {
      plan: { id: r.id, bis: p ? p.bis : null, abgelaufenAm: !p && a && a.alt ? a.alt.bis : null },
      kontingent: { art: p ? 'plan' : 'frei', gesamt: r.karten, verbraucht: verbraucht(key), rest: re, periode: r.periode },
      guthaben: g, karten: re + g,
      gleichzeitig: { laufend: laufend(key), max: r.gleichzeitig },
      heute: { rest: Math.max(0, cfg.tagKonto - heuteKonto(key)), max: cfg.tagKonto, voll: heuteAlle() >= cfg.tagGlobal },
      // offered only with a price AND a provider that can sell (terms, withdrawal, 18+ are its switch-on conditions)
      plaene: kauf !== 'verfuegbar' ? [] : PLAN_IDS.filter((id) => cfg.preise[id]).map((id) => ({ id, karten: cfg.plaene[id].karten, gleichzeitig: cfg.plaene[id].gleichzeitig, preis: cfg.preise[id] })),
      kauf,
      gutschein: !!vouchersOn(),
    };
  }
  const STATUS = ['wartet', 'laeuft', 'fertig', 'gescheitert'];
  /** the account's own orders, newest first, only what the list needs (no sentence, no answers, no e-mail) */
  function liste(key) {
    return auftraege(key).filter((o) => o && o.owner === key).sort((x, y) => (x.at < y.at ? 1 : -1)).slice(0, 50).map((o) => ({
      auftrag: o.id, titel: o.titel, at: o.at,
      status: o.bau && STATUS.includes(o.bau.status) ? o.bau.status : 'bestaetigt',
      ...(o.bau && o.bau.grund ? { grund: o.bau.grund } : {}),
      kosten: o.kosten && o.kosten.stand ? o.kosten.stand : null,
      gemeldet: !!o.gemeldet, behalten: !!o.behalten,
    }));
  }

  async function route(req, res, url) {
    const pth = url.pathname;
    if (pth !== '/api/duell/plan' && pth !== '/api/duell/plan/auftraege') return false;
    req.resume();
    const cors = shared.corsFor(req);
    const h = { ...cors.headers, 'Cache-Control': 'no-store' };
    if (!cors.ok) { shared.send(res, 403, { error: 'origin' }, h); return true; }
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...h, 'Access-Control-Allow-Methods': 'GET, OPTIONS' }).end(); return true; }
    if (req.method !== 'GET') { shared.send(res, 405, { error: 'method' }, { ...h, Allow: 'GET, OPTIONS' }); return true; }
    let p = null;
    try { p = await who(req, {}); } catch { p = { status: 503 }; }
    if (broken || (p && p.status === 503)) { shared.send(res, 503, { error: 'off' }, h); return true; }
    if (!p || p.error || !p.account || !p.acct) { shared.send(res, 401, { error: 'login' }, h); return true; }
    shared.send(res, 200, pth === '/api/duell/plan' ? sicht(p.acct) : { auftraege: liste(p.acct) }, h);
    return true;
  }
  /** free cards used by orders (without the direct form, which asks this) */
  const freiVerbraucht = (key) => (book.get(key) && book.get(key).f) || 0;
  return { route, freiVerbraucht, absage, reservieren, zurueck, zuweisen, vergeben, sicht, liste, planOf, cfg, broken: () => broken, flush, _book: book };
}
