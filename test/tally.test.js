import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeTally } from '../src/tally.js';

const run = (votes, delegations, residence, countryCode = 'GB') =>
  computeTally({ votes: new Map(votes), delegations: new Map(delegations), residence: new Map(residence), countryCode });

test('counts direct votes, split by residency', () => {
  const t = run([[1, 'yes'], [2, 'no'], [3, 'yes']], [], [[1, 'GB'], [2, 'GB'], [3, 'US']]);
  assert.deepEqual([t.residents.yes, t.residents.no, t.residents.total], [1, 1, 2]);
  assert.equal(t.residents.verdict, 'tied');
  assert.equal(t.everyone.verdict, 'passed');
  assert.equal(t.direct, 3);
});

test('follows delegation chains, and direct votes override delegation', () => {
  // 4 -> 3 -> 1 (voted yes); 2 delegates to 1 but voted no itself
  const t = run([[1, 'yes'], [2, 'no']], [[2, 1], [3, 1], [4, 3]], [[1, 'GB'], [2, 'GB'], [3, 'GB'], [4, 'GB']]);
  assert.equal(t.residents.yes, 3);
  assert.equal(t.residents.no, 1);
  assert.equal(t.delegated, 2);
});

test('ignores delegation cycles that never reach a voter', () => {
  const t = run([], [[1, 2], [2, 1]], [[1, 'GB'], [2, 'GB']]);
  assert.equal(t.everyone.total, 0);
  assert.equal(t.everyone.verdict, 'none');
});
