// My Daily Idea, "Freie Karte 2" P3/P4: the build queue between the production wrapper and the build worker, the result of a
// build, the credit and the notification "Karte fertig". The worker (CADS-agent-marketplace apps/mdi/bau/, its own container)
// runs the generated code in Playwright; this process never does. Acceptance and credit are decided only by the worker's
// server run (runGame), never by a report from a browser.
//
//   POST /api/intern/fk2/holen     Bearer <DUELL_BAU_TOKEN_FILE>, {}  -> 200 { auftrag, lease, art } | 204 (nothing waiting)
//   POST /api/intern/fk2/ergebnis  Bearer, { auftrag, lease, art, ok, grund?, alt?, titel?, punkte?, spiel?, plan?, ... } -> 200 { ok }
//   Both exist only on the build listener DUELL_BAU_PORT (server.mjs; the public listener answers 404 to every /api/intern/*,
//   whatever headers it carries). There a request must come from DUELL_BAU_NETZ (the socket's source address, not a header:
//   in production DUELL_IP_HEADER is empty on purpose, the tunnel passes TLS through and no client-IP header can be trusted)
//   and carry the token (timing-safe); otherwise 404 resp. 401. 503 when the build is off. Without DUELL_BAU_NETZ or the token
//   file the build stays off (fail closed).
//
// Queue: orders with bau.status "wartet" (oldest first). holen() leases one for DUELL_BAU_LEASE_MIN (20, more than the 15
// minutes the worker may build); an expired lease goes back into the queue once, the second time the build ends with grund
// "fehler" (nothing charged). The queue is rebuilt from the order files at start.
//
// Result: the worker's verdict per point (erfuellt, notiz in the person's words, geprueft gespielt|gelesen) is checked with the
// app's contract (checkErgebnis), every text again through the S1 word lists; the game module is checked (size, sha256) and
// written once as <DUELL_SPIEL_MODULE_DIR>/<sha256>.js, which the static game service (spiel-f29c55da…, 127.0.0.1:8795)
// serves read-only. A repair that fails the check keeps the previous version (hinweis "nachbessern_nicht_geschafft").
//
// Credit (decided 17.11., reservation 18.11.): 1 credit is RESERVED when the order is placed (credit.spend; without credit no
// order), BOOKED on success (every point met) or when a partial result is kept, and RELEASED (credit.refund) when the build
// ends without a game, when the card is reported, or when a partial result is neither kept nor reported within VORMERK_TAGE
// (and when the order is deleted). "Delivered but not charged" cannot happen: a delivered card always has its reservation.
// kosten.stand: vorgemerkt -> gebucht | frei, each transition exactly once (all transitions are synchronous on the re-read
// order, so two requests at once cannot book or release twice).
//
// Notification (P4), only with the person's opt-in, also for a partial result, honest text: push (lib/duell-push.mjs, the
// device's mark, kinds karte-fertig | karte-fast | karte-nicht, with the order id for the link; the new app's service worker
// apps/mdi src/broker/push-sw.js writes the sentence) and e-mail (lib/duell-mail.mjs) with a link to
// ?go=fertig&auftrag=<id>, no advertising. The e-mail address is stored with the order only while mail is ticked and deleted
// when the card is settled (kept, reported, fully done) or the order is deleted.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { KINDS } from './duell-ai.mjs';
import { KARTE_NEUTRAL } from './duell-push.mjs';
import * as K from './vendor/mdi/features/frei/klaerung.js';
import { KLASSEN as KI_KLASSEN } from './ki-ausfall.mjs';

const ID_RE = /^[A-Za-z0-9_-]{22}$/, SHA_RE = /^[0-9a-f]{64}$/;
const num = (v, d) => { const n = Number(v); return v !== undefined && v !== '' && Number.isFinite(n) && n > 0 ? n : d; };
/** Largest game module (= LIMITS.codeBytes of the app's game API) */
export const CODE_MAX = 65536;
export const LEASE_MIN = 20, VERSUCHE_MAX = 2;
/** a partial result neither kept nor reported releases its reservation after this many days */
export const VORMERK_TAGE = 30;
const sha = (s) => createHash('sha256').update(s).digest();
const hex = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

export function bauConfig(env = process.env) {
  return {
    on: String(env.DUELL_BAU || '') === 'on',
    tokenFile: String(env.DUELL_BAU_TOKEN_FILE || ''),
    spielOrigin: String(env.DUELL_SPIEL_ORIGIN || ''),
    moduleDir: String(env.DUELL_SPIEL_MODULE_DIR || ''),
    appUrl: String(env.DUELL_APP_URL || ''),
    leaseMs: num(env.DUELL_BAU_LEASE_MIN, LEASE_MIN) * 60000,
    port: num(env.DUELL_BAU_PORT, 8791),   // the internal listener for the worker (never published, see server.mjs)
    netz: String(env.DUELL_BAU_NETZ || ''), // the worker's network (CIDR): from there only the internal listener answers
  };
}

/** Texts of the notification (closed list of kinds; the order's language) */
export const MAIL_TEXT = {
  de: {
    'karte-fertig': { subject: 'Deine Karte ist fertig', text: (o) => `Hallo,\n\ndeine Karte „${o.titel}“ ist fertig. Alle ${o.n} Punkte sind erfüllt. ${o.kosten} Guthaben ist abgebucht.\n\nAnsehen und ausprobieren:\n${o.link}` },
    'karte-fast': { subject: 'Deine Karte ist fast fertig', text: (o) => `Hallo,\n\ndeine Karte „${o.titel}“ ist fast fertig – ${o.fehlt === 1 ? 'ein Punkt fehlt' : o.fehlt + ' Punkte fehlen'} noch. Abgebucht ist nichts.\nDu kannst kostenlos nachbessern lassen oder die Karte so behalten.\n\nAnsehen:\n${o.link}` },
    'karte-nicht': { subject: 'Deine Karte hat nicht geklappt', text: (o) => `Hallo,\n\n${o.nachbessern ? `das Nachbessern deiner Karte „${o.titel}“` : `deine Karte „${o.titel}“`} hat leider nicht geklappt.\n${grundSatz('de', o.grund)} ${o.nichtsAbgebucht === false ? 'Dein Guthaben für diese Karte wird noch zurückgebucht, wir melden uns.' : 'Abgebucht ist nichts.'}\n\nZu deinem Auftrag:\n${o.link}` },
    fuss: '\n\nDiese E-Mail kommt nur, weil du beim Bauen „E-Mail an dein Konto“ angehakt hast. Sie gilt nur für diese Karte.\n\nbunsenbrenner\n',
  },
  en: {
    'karte-fertig': { subject: 'Your card is ready', text: (o) => `Hello,\n\nyour card “${o.titel}” is ready. All ${o.n} points are done. ${o.kosten} credit is charged.\n\nSee and try it:\n${o.link}` },
    'karte-fast': { subject: 'Your card is almost ready', text: (o) => `Hello,\n\nyour card “${o.titel}” is almost ready – ${o.fehlt === 1 ? 'one point is' : o.fehlt + ' points are'} still missing. Nothing is charged.\nYou can have it fixed for free or keep it as it is.\n\nSee it:\n${o.link}` },
    'karte-nicht': { subject: 'Your card did not work out', text: (o) => `Hello,\n\n${o.nachbessern ? `fixing your card “${o.titel}”` : `your card “${o.titel}”`} did not work out, sorry.\n${grundSatz('en', o.grund)} ${o.nichtsAbgebucht === false ? 'Your credit for this card is still being given back, we will be in touch.' : 'Nothing is charged.'}\n\nYour order:\n${o.link}` },
    fuss: '\n\nYou get this e-mail only because you ticked “E-mail to your account” when building. It is only about this card.\n\nbunsenbrenner\n',
  },
};
export const KARTE_KINDS = ['karte-fertig', 'karte-fast', 'karte-nicht'];
/** Why a build ended without a game, in plain words for the e-mail: one sentence per K.BAU_GRUENDE, the same as the app's
 *  k_gescheitert_<grund> (apps/mdi src/features/frei/klaeren-texts.js) without its "nothing charged" part, which the mail adds
 *  only when it is true. Never an error text, a path or a code; an unknown reason says "fehler". */
export const GRUND_SATZ = {
  de: {
    nicht_geschafft: 'Das Spiel hat unsere Prüfung nicht bestanden. Wir zeigen kein halb funktionierendes Spiel.',
    kein_spiel: 'Daraus konnten wir kein Spiel bauen.',
    policy: 'So dürfen wir das nicht bauen.',
    zeit: 'Der Bau hat länger als 15 Minuten gedauert und wurde abgebrochen.',
    kosten: 'Heute können wir nichts mehr bauen – versuch es morgen noch einmal.',
    fehler: 'Beim Bauen ist bei uns etwas schiefgegangen. An deinem Wunsch lag es nicht.',
    ki_nicht_verfuegbar: 'Die KI ist gerade nicht verfügbar – bitte später noch einmal bestellen.',
  },
  en: {
    nicht_geschafft: "The game did not pass our check. We don't show a half-working game.",
    kein_spiel: 'We could not make a game out of this.',
    policy: 'We are not allowed to build it like this.',
    zeit: 'Building took longer than 15 minutes and was stopped.',
    kosten: 'We cannot build anything more today – please try again tomorrow.',
    fehler: 'Something went wrong on our side while building. It was not your wish.',
    ki_nicht_verfuegbar: 'The AI is not available right now – please order again later.',
  },
};
const grundSatz = (lang, g) => GRUND_SATZ[lang][Object.hasOwn(GRUND_SATZ[lang], g) ? g : 'fehler'];
/** a worker that holds no lease and has not asked for work for this long while orders wait counts as silent (it asks every
 *  few seconds when idle; while it builds it holds a lease and does not ask, up to 15 minutes) */
export const STILL_MS = 2 * 60000;
/** a lease that expired without a result within this window makes the build "ohne-ergebnis" until a result comes after it */
export const OHNE_ERGEBNIS_MS = 30 * 60000;

/**
 * @param {{env?:object, store:object, shared?:object, push?:{notify?:Function, on?:Function}, mail?:{on:Function, send:Function}, now?:() => number, log?:(o:object)=>void}} o
 *   store: the order store of lib/duell-klaerung.mjs (get, put, ids); shared.credit: lib/duell-credit.mjs
 */
export function createBau({ env = process.env, store, shared = {}, push = null, mail = null, ki = null, now = () => Date.now(), log = (x) => console.log(JSON.stringify(x)), onNotified = null } = {}) {
  const cfg = bauConfig(env);
  const problems = [];
  if (cfg.on) {
    // the token must be there at start (read again per request, so it can be rotated); without it the build stays off
    let tok = ''; try { tok = cfg.tokenFile ? readFileSync(cfg.tokenFile, 'utf8').trim() : ''; } catch { tok = ''; }
    if (tok.length < 16) problems.push('DUELL_BAU_TOKEN_FILE');
    if (!/^https:\/\/[a-z0-9.-]+$/.test(cfg.spielOrigin)) problems.push('DUELL_SPIEL_ORIGIN');
    if (!cfg.moduleDir) problems.push('DUELL_SPIEL_MODULE_DIR');
    if (!/^https?:\/\/[^?#]+$/.test(cfg.appUrl)) problems.push('DUELL_APP_URL');
    if (!store || !store.ids) problems.push('order store');
    // the build listener answers only the worker's network (source address): without it the build stays off (fail closed)
    if (!cidr(cfg.netz)) problems.push('DUELL_BAU_NETZ');
    if (problems.length) log({ event: 'duell-bau-config', note: 'build off, check ' + problems.join(', ') });
  }
  const on = () => cfg.on && problems.length === 0;
  const metric = (outcome, ms = 0) => { if (shared.metric) try { shared.metric('fk2-bau', outcome, ms); } catch { /* optional */ } };
  const queue = [];                 // order ids waiting, oldest first
  const leases = new Map();         // order id -> { lease, until }
  const gestartet = now();
  let letzterKontakt = 0;           // last time the worker asked for work (holen)
  let letzterAblauf = 0;            // last time a lease expired without a result
  let letztesErgebnis = 0;          // last time the worker delivered a result
  let warnung = null;               // last reason logged as a warning (logged once per change)

  if (on()) {
    const waiting = [];
    for (const id of store.ids()) { const o = store.get(id); if (o && o.bau && (o.bau.status === 'wartet' || o.bau.status === 'laeuft')) waiting.push(o); }
    // a build that was running when the wrapper stopped is waiting again (its worker reports to a lease that no longer exists)
    for (const o of waiting.sort((a, b) => (a.bau.at < b.bau.at ? -1 : 1))) { if (o.bau.status === 'laeuft') { o.bau.status = 'wartet'; save(o); } queue.push(o.id); }
    if (queue.length) log({ event: 'duell-bau-queue', waiting: queue.length });
  }
  function save(o) { store.put(o); }

  /** P1 hands a confirmed order (art neu) or a repair (art nachbessern) to the build: one write (throws), then queued */
  function einreihen(o, art, kundentext = '') {
    o.bau = { status: 'wartet', art, at: new Date(now()).toISOString(), versuch: 0, ...(kundentext ? { kundentext } : {}) };
    save(o);
    if (!queue.includes(o.id)) queue.push(o.id);
    metric('eingereiht-' + art);
  }

  function expire() {
    const t = now();
    for (const [id, l] of leases) {
      if (l.until > t) continue;
      leases.delete(id);
      const o = store.get(id);
      if (!o || !o.bau || o.bau.status !== 'laeuft') continue;
      // the worker took the order and never answered (crashed, could not write, network): loud in the log and on /api/status
      letzterAblauf = t;
      if (o.bau.versuch >= VERSUCHE_MAX) { melden(o, abschliessen(o, { ok: false, grund: 'fehler', art: o.bau.art })); log({ event: 'duell-bau', ok: false, why: 'lease-expired' }); continue; }
      o.bau.status = 'wartet'; save(o); queue.push(id);
      log({ event: 'duell-bau', ok: false, why: 'lease-expired', note: 'queued again' });
    }
  }

  /** what the worker needs, nothing else (no owner, no address, no opt-in) */
  function jobOf(o) {
    const a = { id: o.id, lang: o.lang, satz: o.satz, titel: o.titel, verstehe: o.verstehe, punkte: o.punkte, nicht: o.nicht,
      fragen: (o.fragen || []).map((f) => ({ frage: f.frage, antwort: f.antwort.art === 'eigen' ? f.antwort.text : f.antwort.art === 'kachel' ? f.antwort.label : 'egal' })) };
    if (o.bau.art === 'nachbessern') {
      const vorher = o.ergebnisse && o.ergebnisse[o.ergebnisse.length - 1];
      const code = o.spiel ? readModule(o.spiel.sha256) : null;
      if (!vorher || !code || !o.bauPlan) return null;
      a.nachbessern = { code, plan: o.bauPlan, punkte: vorher.punkte.map((p) => ({ id: p.id, erfuellt: p.erfuellt, notiz: p.notiz })), kundentext: o.bau.kundentext || '' };
    }
    return a;
  }
  function holen() {
    letzterKontakt = now();
    expire();
    while (queue.length) {
      const id = queue.shift(), o = store.get(id);
      if (!o || !o.bau || o.bau.status !== 'wartet') continue;
      const job = jobOf(o);
      // a repair without the previous version (module or plan gone) cannot run: it ends, the previous result (if any) stays,
      // and the person hears that the repair did not work -- not "almost ready" with a point count
      if (!job) { abschliessen(o, { ok: false, grund: 'fehler', art: o.bau.art }); melden(o, { kind: 'karte-nicht', grund: 'fehler', nachbessern: true, nichtsAbgebucht: !(o.kosten && o.kosten.stand === 'gebucht') }); log({ event: 'duell-bau', ok: false, why: 'no-previous-version' }); continue; }
      const lease = randomBytes(16).toString('base64url');
      o.bau.status = 'laeuft'; o.bau.versuch += 1;
      save(o);
      leases.set(id, { lease, until: now() + cfg.leaseMs });
      metric('geholt-' + o.bau.art);
      return { status: 200, body: { auftrag: job, lease, art: o.bau.art } };
    }
    return { status: 204, body: null };
  }

  // ---- result ------------------------------------------------------------------------------------------------------
  const moduleFile = (h) => join(cfg.moduleDir, `${h}.js`);
  function readModule(h) { try { return SHA_RE.test(h) ? readFileSync(moduleFile(h), 'utf8') : null; } catch { return null; } }
  function writeModule(code, h) {
    if (!existsSync(cfg.moduleDir)) mkdirSync(cfg.moduleDir, { recursive: true });
    const f = moduleFile(h);
    if (existsSync(f)) return;
    writeFileSync(f + '.tmp', code, { mode: 0o644 }); renameSync(f + '.tmp', f);
  }
  /** checks of a successful result -> { ergebnis, spiel } | { bad } */
  function pruefe(o, b) {
    const e = K.checkErgebnis({ titel: o.titel, punkte: b.punkte }, o.punkte);
    if (!e) return { bad: 'ergebnis' };
    for (const p of e.punkte) if (p.notiz && KINDS.karte.s1w(p.notiz, false)) return { bad: 'notiz-s1' };
    const s = b.spiel;
    if (!s || typeof s.code !== 'string' || !s.code || Buffer.byteLength(s.code) > CODE_MAX || !SHA_RE.test(String(s.sha256)) || hex(s.code) !== s.sha256) return { bad: 'spiel' };
    if (!b.plan || typeof b.plan !== 'object' || JSON.stringify(b.plan).length > 65536) return { bad: 'plan' };
    const kz = kennzahlen(b, e.punkte.length);
    if (!kz) return { bad: 'kennzahlen' };
    return { ergebnis: { titel: e.titel, punkte: e.punkte.map((p) => ({ id: p.id, erfuellt: p.erfuellt, notiz: p.notiz, geprueft: p.geprueft })) }, spiel: { sha256: s.sha256 }, kennzahlen: kz };
  }
  /** Kennzahlen der Abnahme (Review Nit 9): wie oft ein bestandenes Szenario ein "fehlt" ohne Satz ueberstimmt hat, und je
   *  Szenario bestanden, Grund, entscheidender Anlauf (1|2), Kontrolle ohne Eingabe. Gespeichert am Bau und geloggt. -> | null */
  function kennzahlen(b, n) {
    const ue = b.ueberstimmt === undefined ? 0 : b.ueberstimmt, sz = b.szenarien === undefined ? [] : b.szenarien;
    if (!Number.isInteger(ue) || ue < 0 || ue > n || !Array.isArray(sz) || sz.length > n) return null;
    for (const x of sz) {
      if (!x || typeof x !== 'object' || Object.keys(x).some((k) => !['id', 'ok', 'grund', 'anlauf', 'kontrolle'].includes(k))) return null;
      if (!/^[a-z0-9]{1,8}$/.test(String(x.id)) || typeof x.ok !== 'boolean' || ![1, 2].includes(x.anlauf) || typeof x.kontrolle !== 'boolean') return null;
      if (!(x.grund === null || /^[a-z_]{1,20}$/.test(String(x.grund)))) return null;
    }
    return { ueberstimmt: ue, szenarien: sz.map((x) => ({ id: x.id, ok: x.ok, grund: x.grund, anlauf: x.anlauf, kontrolle: x.kontrolle })) };
  }

  /** settles a build (also used for an expired lease). The order is saved BEFORE any credit moves (review S9); returns the
   *  notification { kind, grund?, nichtsAbgebucht? } for melden(). */
  function abschliessen(o, b, checked = null) {
    const art = o.bau.art, t = new Date(now()).toISOString();
    leases.delete(o.id);
    let kind, nachher;
    if (checked) {
      const fehlt = checked.ergebnis.punkte.filter((p) => !p.erfuellt).length;
      // a full success after the reservation was released (VORMERK_TAGE) reserves again; without credit the previous
      // partial result stays and the person is told why (review S2)
      let neuGebucht = null;
      if (fehlt === 0 && o.kosten && o.kosten.stand === 'frei' && !o.kosten.erlassen) {
        neuGebucht = vormerken(o, true);
        if (!neuGebucht) return behalteVorige(o, art, t, 'guthaben_fehlt', 'nachbessern-guthaben');
      }
      writeModule(b.spiel.code, checked.spiel.sha256);
      o.ergebnis = checked.ergebnis; o.spiel = checked.spiel; o.bauPlan = b.plan; o.status = 'fertig'; delete o.hinweis;
      o.bau = { status: 'fertig', art, at: t, ms: b.ms, usd: b.usd, ...checked.kennzahlen };
      log({ event: 'duell-bau', ok: true, art, fehlt, ueberstimmt: checked.kennzahlen.ueberstimmt, szenarien: checked.kennzahlen.szenarien.map((x) => x.id + (x.ok ? ':ok' : ':' + x.grund) + '@' + x.anlauf + (x.kontrolle ? 'k' : '')).join(' ') || null });
      if (fehlt === 0) buchen(o);
      kind = fehlt === 0 ? 'karte-fertig' : 'karte-fast';
      metric(fehlt === 0 ? 'erfolg' : 'teilerfolg', b.ms);
      if (!sicher(o) && neuGebucht) erstatten(o);   // could not save: the new reservation goes back
      return { kind };
    }
    // die KI war nicht erreichbar: der Versuch zaehlt nicht (einer der K.NACHBESSERN_MAX wird zurueckgegeben), ehrlich gesagt
    if (art === 'nachbessern' && b.grund === 'ki_nicht_verfuegbar') {
      o.nachbessert = Math.max(0, (Number.isInteger(o.nachbessert) ? o.nachbessert : 0) - 1);
      return behalteVorige(o, art, t, 'ki_nicht_erreichbar', 'nachbessern-ki_nicht_verfuegbar', b.grund);
    }
    if (art === 'nachbessern') return behalteVorige(o, art, t, 'nachbessern_nicht_geschafft', 'nachbessern-' + (K.BAU_GRUENDE.includes(b.grund) ? b.grund : 'fehler'), b.grund);
    o.bau = { status: 'gescheitert', art, at: t, grund: K.BAU_GRUENDE.includes(b.grund) ? b.grund : 'fehler' };
    // "nothing charged" is said only when it is true: no reservation, or it was released and the refund went through
    const stand = o.kosten ? o.kosten.stand : null;
    nachher = freigeben(o, 'gescheitert');
    metric('gescheitert-' + o.bau.grund);
    const zurueck = sicher(o) ? nachher() : false;
    return { kind: 'karte-nicht', grund: o.bau.grund, nichtsAbgebucht: stand === 'vorgemerkt' ? zurueck : stand !== 'gebucht' };
  }
  /** the repair failed (check, time, cost, or no credit for the success): the previous version stays, said honestly */
  function behalteVorige(o, art, t, hinweis, m, grund = null) {
    const vorher = o.ergebnisse && o.ergebnisse[o.ergebnisse.length - 1];
    o.ergebnis = vorher || null; o.status = 'fertig'; o.hinweis = hinweis;
    o.bau = { status: 'fertig', art, at: t, ...(grund ? { grund: K.BAU_GRUENDE.includes(grund) ? grund : 'fehler' } : {}) };
    metric(m);
    sicher(o);
    return { kind: 'karte-fast' };
  }
  /** save -> true, or log and false (the caller then moves no credit) */
  function sicher(o) {
    try { store.put(o); return true; } catch (e) { log({ event: 'duell-bau', ok: false, why: 'store-' + String(e && e.code || e.message).slice(0, 20) }); return false; }
  }
  // ---- credit: reserve, book, release (each exactly once) ----------------------------------------------------------
  const preis = (o) => (o.kosten && Number.isInteger(o.kosten.guthaben) ? o.kosten.guthaben : K.KOSTEN);
  /** at the order: reserve 1 credit -> true, or false without credit (then there is no order) */
  // with lib/duell-plan.mjs (shared.plan) the policy there decides and reserves (quota, then credit); without it the credit
  // nach: a success after the reservation was released books again (no parallel or day check, the build already ran)
  function vormerken(o, nach = false) {
    const c = shared.credit, pl = shared.plan;
    const quelle = pl ? pl.reservieren(o.owner, preis(o), { nach }) : (c && c.spend && c.spend(o.owner, preis(o)) ? 'guthaben' : null);
    if (!quelle) { metric('vormerken-fehlt'); return false; }
    o.kosten = { ...o.kosten, abgebucht: false, stand: 'vorgemerkt', vorgemerktAm: new Date(now()).toISOString(), quelle };
    metric('vorgemerkt');
    return true;
  }
  /** before an order: null when the account may build now, else the policy's honest refusal (lib/duell-plan.mjs absage) */
  const absage = (owner) => (shared.plan ? shared.plan.absage(owner) : null);
  /** orders of this account waiting or building (the policy's "builds at a time") */
  const laufend = (owner) => { let n = 0; for (const id of store.ids()) { const o = store.get(id); if (o && o.owner === owner && o.bau && (o.bau.status === 'wartet' || o.bau.status === 'laeuft')) n++; } return n; };
  /** success or kept: the reservation becomes the charge (no second spend) */
  function buchen(o) {
    if (!o.kosten || o.kosten.stand !== 'vorgemerkt') return false;
    o.kosten = { ...o.kosten, abgebucht: true, stand: 'gebucht', abgebuchtAm: new Date(now()).toISOString() };
    metric('gebucht');
    return true;
  }
  /** no game, reported, never decided, deleted: marks the reservation as released and returns the refund to run AFTER the
   *  order is saved (review S9); a second call does nothing */
  function freigeben(o, grund) {
    if (!o.kosten || o.kosten.stand !== 'vorgemerkt') return () => false;
    o.kosten = { ...o.kosten, abgebucht: false, stand: 'frei', freiAm: new Date(now()).toISOString(), freiWeil: grund };
    return () => erstatten(o, grund);
  }
  function erstatten(o, grund = 'zurueck') {
    const c = shared.credit, pl = shared.plan, q = o.kosten && o.kosten.quelle;
    const ok = pl && q ? pl.zurueck(o.owner, q, preis(o)) : !!(c && c.refund && c.refund(o.owner, preis(o)));
    metric(ok ? 'frei-' + grund : 'frei-refund-fehlt');
    if (!ok) log({ event: 'duell-bau', ok: false, why: 'refund-failed' });
    return ok;
  }
  /** daily: partial results neither kept nor reported for VORMERK_TAGE release their reservation -> count */
  function verfallen() {
    let n = 0;
    const grenze = now() - VORMERK_TAGE * 86400000;
    for (const id of store.ids()) {
      const o = store.get(id);
      if (!o || !o.kosten || o.kosten.stand !== 'vorgemerkt' || o.behalten || o.gemeldet || !o.bau || o.bau.status !== 'fertig') continue;
      if ((Date.parse(o.bau.at) || 0) > grenze) continue;
      const zurueck = freigeben(o, 'verfallen');
      if (sicher(o)) { zurueck(); n++; }
    }
    return n;
  }

  async function ergebnis(b) {
    if (!b || typeof b !== 'object' || !ID_RE.test(String(b.auftrag)) || typeof b.lease !== 'string' || typeof b.ok !== 'boolean') return { status: 400, body: { error: 'bad-request' } };
    const o = store.get(b.auftrag), l = leases.get(b.auftrag);
    if (!o || !o.bau || o.bau.status !== 'laeuft' || !l || !safeEq(l.lease, b.lease)) return { status: 409, body: { error: 'lease' } };
    if (b.art !== o.bau.art) return { status: 400, body: { error: 'art' } };
    if (!(Number.isFinite(b.ms) && b.ms >= 0 && b.ms < 86400000) || !(Number.isFinite(b.usd) && b.usd >= 0 && b.usd < 100)) return { status: 400, body: { error: 'zahlen' } };
    let checked = null;
    if (b.ok) {
      checked = pruefe(o, b);
      if (checked.bad) { log({ event: 'duell-bau', ok: false, why: 'result-' + checked.bad }); b = { ok: false, grund: 'fehler' }; checked = null; }
    } else if (!K.BAU_GRUENDE.includes(b.grund)) return { status: 400, body: { error: 'grund' } };
    // the model API did not answer in the worker (limit, key, overload, outage): the same class and operator warning as the
    // wrapper's own model calls (lib/ki-ausfall.mjs); the order ends honestly with "ki_nicht_verfuegbar", nothing charged
    if (!b.ok && b.grund === 'ki_nicht_verfuegbar') {
      if (!KI_KLASSEN.includes(b.ki)) return { status: 400, body: { error: 'ki' } };
      if (ki && ki.melde) ki.melde(b.ki, { provider: 'anthropic', model: 'fk2-bau-worker' }).catch(() => {});
    }
    letztesErgebnis = now();
    // the worker gets its answer now; the notification goes out on its own (review S4)
    melden(o, abschliessen(o, { ...b, art: o.bau.art }, checked));
    return { status: 200, body: { ok: true } };
  }
  /** every end of a build notifies the same way (worker result, expired lease, no previous version), only with opt-in */
  function melden(o, m) {
    const gesendet = benachrichtigen(o, m).catch(() => log({ event: 'duell-bau-notify', ok: false }));
    if (onNotified) gesendet.then(onNotified);
  }

  // ---- notification (P4) ---------------------------------------------------------------------------------------------
  /** Takes what it needs from the order first and settles the stored opt-in synchronously; after that it never writes the
   *  order again, so a deletion or any other change during the send stays (review S3). */
  async function benachrichtigen(o, { kind, grund = null, nichtsAbgebucht = true, nachbessern = false }) {
    const optin = { ...(o.optin || {}) }, e = o.ergebnis;
    const text = { titel: o.titel, link: `${cfg.appUrl}?go=fertig&auftrag=${o.id}`, n: e ? e.punkte.length : 0, fehlt: e ? e.punkte.filter((p) => !p.erfuellt).length : 0, kosten: preis(o), grund, nichtsAbgebucht, nachbessern };
    // the address is kept only while it can still be needed (a repair sends again); a settled card does not need it
    if (kind === 'karte-fertig' || kind === 'karte-nicht') vergessen(o.id);
    if (optin.push && push && push.notify && optin.mark) {
      // the app's sentence for karte-nicht says "nothing charged"; when that is not true the push is neutral (no sentence about
      // credit), the e-mail says it honestly
      try { await push.notify(optin.mark, kind === 'karte-nicht' && !nichtsAbgebucht ? KARTE_NEUTRAL : kind, o.id); } catch { log({ event: 'duell-bau-push', ok: false }); }
    }
    if (optin.mail && optin.adresse && mail && mail.on()) {
      const L = MAIL_TEXT[o.lang === 'en' ? 'en' : 'de'];
      const r = await mail.send({ to: optin.adresse, subject: L[kind].subject, text: L[kind].text(text) + L.fuss });
      metric(r.ok ? 'mail' : 'mail-' + r.why);
    }
  }
  /** deletes the e-mail address and the push mark of an order (settled, kept, reported); reads the order fresh */
  function vergessen(idOrOrder) {
    const o = typeof idOrOrder === 'string' ? store.get(idOrOrder) : idOrOrder;
    if (!o || !o.optin || (!o.optin.adresse && !o.optin.mark)) return;
    const { adresse, mark, ...rest } = o.optin; void adresse; void mark;
    o.optin = rest; sicher(o);
  }

  /** game modules no order points to any more (deleted, expired) are removed -> count (review nit 14) */
  function aufraeumen() {
    if (!cfg.moduleDir || !existsSync(cfg.moduleDir)) return 0;
    const used = new Set();
    for (const id of store.ids()) { const o = store.get(id); if (o && o.spiel && SHA_RE.test(o.spiel.sha256)) used.add(o.spiel.sha256); }
    let n = 0;
    for (const f of readdirSync(cfg.moduleDir)) {
      const m = /^([0-9a-f]{64})\.js$/.exec(f);
      if (m && !used.has(m[1])) { rmSync(join(cfg.moduleDir, f), { force: true }); n++; }
    }
    if (n) log({ event: 'duell-bau-module', removed: n });
    return n;
  }

  // ---- internal routes -----------------------------------------------------------------------------------------------
  function authorized(req) {
    let token = '';
    try { token = readFileSync(cfg.tokenFile, 'utf8').trim(); } catch { return false; }
    const m = String(req.headers.authorization || '').match(/^Bearer (\S{16,200})$/);
    return token.length >= 16 && !!m && timingSafeEqual(sha(m[1]), sha(token));
  }
  async function readBody(req, max) {
    let size = 0; const parts = [];
    for await (const c of req) { size += c.length; if (size > max) return undefined; parts.push(c); }
    try { return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); } catch { return undefined; }
  }
  const send = (res, status, body) => { if (body === null) { res.writeHead(status, { 'Cache-Control': 'no-store' }).end(); return; } const s = JSON.stringify(body); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(s) }).end(s); };
  async function route(req, res, url) {
    if (!url.pathname.startsWith('/api/intern/fk2/')) return false;
    const sub = url.pathname.slice('/api/intern/fk2/'.length);
    // only from the worker's network, by the socket's source address (headers prove nothing here)
    if (!ausNetz(cfg.netz, req.socket && req.socket.remoteAddress)) { req.resume(); send(res, 404, { error: 'not-found' }); return true; }
    if (sub !== 'holen' && sub !== 'ergebnis') { req.resume(); send(res, 404, { error: 'not-found' }); return true; }
    if (req.method !== 'POST') { req.resume(); res.writeHead(405, { Allow: 'POST' }).end(); return true; }
    if (!on()) { req.resume(); send(res, 503, { error: 'off' }); return true; }
    if (!authorized(req)) { req.resume(); res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }).end(); return true; }
    const json = await readBody(req, sub === 'ergebnis' ? 256 * 1024 : 1024);
    if (json === undefined) { send(res, 400, { error: 'bad-request' }); return true; }
    const r = sub === 'holen' ? holen() : await ergebnis(json);
    send(res, r.status, r.body);
    return true;
  }

  /** Health of the build for /api/status, only a reason and a time (no ids, no counts of people): ok=false when orders wait
   *  while no lease is active and the worker has not asked for work for STILL_MS ("worker-still"; a worker that builds holds
   *  a lease and is not silent), or when a lease expired without a result within OHNE_ERGEBNIS_MS and no result came after
   *  it ("ohne-ergebnis", e.g. its state volume is not writable). A change of the reason is logged once, loud. */
  function status() {
    if (!cfg.on) return { on: false };
    if (!on()) return { on: false, ok: false, grund: 'konfiguration' };
    expire();
    const t = now(), wartet = queue.some((id) => { const o = store.get(id); return o && o.bau && o.bau.status === 'wartet'; });
    const ohne = letzterAblauf > 0 && t - letzterAblauf < OHNE_ERGEBNIS_MS && letztesErgebnis < letzterAblauf;
    const still = wartet && leases.size === 0 && t - (letzterKontakt || gestartet) > STILL_MS;
    const grund = ohne ? 'ohne-ergebnis' : still ? 'worker-still' : null;
    if (grund !== warnung) { log(grund ? { event: 'duell-bau-warnung', ok: false, grund, note: 'build worker: check docker logs mdi-bau' } : { event: 'duell-bau-warnung', ok: true }); warnung = grund; }
    return { on: true, ok: !grund, grund, worker: letzterKontakt ? new Date(letzterKontakt).toISOString() : null };
  }

  /** what the person may tick on the build screen: only channels that can really deliver */
  const kanaele = () => ({ push: !!(push && push.on && push.on()), mail: !!(mail && mail.on()) });
  /** the spiel reference of an order for the app (null without a game) */
  const spielRef = (o) => (o && o.spiel && SHA_RE.test(o.spiel.sha256) ? { rahmen: cfg.spielOrigin + '/frame.html', modul: `${cfg.spielOrigin}/m/${o.spiel.sha256}.js`, sha256: o.spiel.sha256 } : null);
  return { on, route, oeffentlichGesperrt: (pathname, addr) => oeffentlichGesperrt(pathname, on() ? cfg.netz : '', addr), ausBauNetz: (addr) => ausNetz(cfg.netz, addr), einreihen, holen, ergebnis, absage, laufend, vormerken, buchen, freigeben, erstatten, verfallen, vergessen, aufraeumen, kanaele, spielRef, sicher, status, cfg, _queue: queue, _leases: leases };
}

/** IPv4 CIDR -> { net, mask } | null */
function cidr(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(String(s));
  if (!m || m.slice(1, 5).some((x) => Number(x) > 255) || Number(m[5]) > 32) return null;
  const mask = Number(m[5]) === 0 ? 0 : (~0 << (32 - Number(m[5]))) >>> 0;
  return { net: (ip4(m.slice(1, 5).join('.')) & mask) >>> 0, mask };
}
function ip4(a) { const p = String(a).replace(/^::ffff:/, '').split('.').map(Number); return p.length === 4 && p.every((x) => Number.isInteger(x) && x >= 0 && x <= 255) ? ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0 : null; }
/** does a request come from the worker's network? (then the public listener answers nothing; review: the worker reaches
 *  only /api/intern/fk2) */
export function ausNetz(netz, addr) {
  const c = cidr(netz), a = ip4(addr);
  return !!c && a !== null && ((a & c.mask) >>> 0) === c.net;
}

/** The public listener: /api/intern/* never (whatever headers), and nothing at all for the worker's network. -> true = 404 */
export function oeffentlichGesperrt(pathname, netz, addr) {
  return String(pathname).startsWith('/api/intern/') || (!!netz && ausNetz(netz, addr));
}

function safeEq(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
