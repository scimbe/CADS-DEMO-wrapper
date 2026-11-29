// My Daily Idea: the payment provider as an adapter (createCheckout, webhook, cancel). Today there is only `none`: no
// purchase is possible, every call says so honestly (kauf: "nicht-verfuegbar"); there is no fake checkout and no page that
// looks like one. Plans reach an account only by voucher (lib/duell-voucher.mjs, lib/duell-plan.mjs) until this is switched.
//
//   DUELL_ZAHLUNG = none (default; anything unknown is none and logged)
//
// What is missing before a real provider may be switched on (decisions of the operator, not of the code):
//   1. Provider chosen, merchant account opened by the operator (never by an agent), its keys only in a secret file.
//   2. Prices per plan set in DUELL_PLAN_PREISE (cents, currency); the plan table is lib/duell-plan.mjs PLAENE.
//   3. Terms (AGB), right of withdrawal (Widerrufsbelehrung, 14 days for digital content incl. the consent to start
//      early), imprint and privacy text for the payment data, linked before the purchase.
//   4. Age check 18+ for the subscription (decided 06.11.): the account's age claim of lib/duell.mjs is 16+ only; a check
//      that holds for a contract is needed (the provider's or an own one).
//   5. Cancel at any time, in two taps in the profile, effective at the end of the paid period; no dark patterns.
//   6. Webhook: signature checked with the provider's secret, idempotent (event id), the plan then set with
//      lib/duell-plan.mjs zuweisen(); a refund or chargeback ends the plan.
//   7. An adapter file next to this one implementing the same three functions, with tests against recorded events.

export const KAUF = Object.freeze({ verfuegbar: 'verfuegbar', nicht: 'nicht-verfuegbar' });

/** The `none` provider: nothing can be bought, nothing is pretended. */
export function noneProvider() {
  const nein = { ok: false, kauf: KAUF.nicht };
  return Object.freeze({
    id: 'none',
    status: () => KAUF.nicht,
    async createCheckout() { return { ...nein }; },
    async webhook() { return { status: 404, body: { error: 'nicht-verfuegbar' } }; },
    async cancel() { return { ...nein }; },
  });
}

const PROVIDERS = { none: noneProvider };

export function createZahlung({ env = process.env, log = (o) => console.log(JSON.stringify(o)) } = {}) {
  const want = String(env.DUELL_ZAHLUNG || 'none');
  if (!Object.hasOwn(PROVIDERS, want)) log({ event: 'duell-zahlung-config', note: 'unknown DUELL_ZAHLUNG: none' });
  return (PROVIDERS[want] || noneProvider)();
}
