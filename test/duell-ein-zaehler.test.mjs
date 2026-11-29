// Free cards are ONE allowance per account, whichever way they were made: direct form (lib/duell-ai.mjs) or order (lib/duell-plan.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlan } from '../lib/duell-plan.mjs';

const A = 'abcdefghijklmnopqrstuv';
const neu = (formular) => createPlan({ env: {}, file: '', log: () => {}, vorher: () => formular.n });

test('cards from the direct form count against the order quota', () => {
  const formular = { n: 5 }, plan = neu(formular);
  assert.equal(plan.sicht(A).kontingent.rest, 0);
  assert.equal(plan.reservieren(A), null, 'no second set of free cards');
});

test('cards from orders are reported to the direct form, and only those', () => {
  const formular = { n: 3 }, plan = neu(formular);
  assert.equal(plan.reservieren(A), 'frei');
  assert.equal(plan.freiVerbraucht(A), 1, 'the form adds this to its own counter');
  assert.equal(plan.sicht(A).kontingent.rest, 1);
});

test('the direct form shows what orders have used', async () => {
  const { createDuellAi } = await import('../lib/duell-ai.mjs');
  let auftraege = 0;
  const ai = createDuellAi({ env: {}, llmEnv: {}, shared: { plan: { freiVerbraucht: () => auftraege } } });
  const p = { tier: 'free', pot: 'create', key: 'c' + A, acct: A, account: true };
  assert.equal(ai.meter(p).remaining, 5);
  auftraege = 4;
  assert.deepEqual([ai.meter(p).used, ai.meter(p).remaining], [4, 1]);
  if (ai.close) ai.close();
});
