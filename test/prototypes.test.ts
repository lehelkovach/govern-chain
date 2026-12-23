import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decision,
  deliberation,
  franchise,
  matchPrototype,
  motion,
  motionRef,
  parseMotionRef,
  polity,
  requirePrototype,
} from '../src/prototypes/index.js';
import { isGovernChainError } from '../src/core/errors.js';

test('each constructed prototype matches exactly its own prototype', () => {
  const values: [string, unknown][] = [
    ['Polity', polity({ id: 'coop-a', charterRef: 'charter@1' })],
    ['Franchise', franchise({ id: 'f', polity: 'coop-a', policyRef: 'policy@1' })],
    ['Motion', motion({ id: 'm', revision: 1, polity: 'coop-a', text: 'Text.', requestedEffect: 'Effect.' })],
    ['Deliberation', deliberation({ commit: 'abc', evaluatorId: 'e', evaluatorVersion: '1', argumentRefs: ['a', 'b'] })],
    [
      'Decision',
      decision({
        id: 'd',
        motionRef: 'm@1',
        charterRef: 'charter@1',
        deliberationRef: 'del',
        selectedArgumentRef: 'a',
        status: 'advisory',
        dissentRefs: ['b'],
      }),
    ],
  ];
  for (const [name, value] of values) {
    assert.deepEqual(matchPrototype(value), { ok: true, prototype: name });
  }
});

test('the most specific prototype wins when one candidate subsumes another', () => {
  // A Decision carries id + charterRef, so it is Polity-shaped too; it is still a Decision.
  const d = decision({
    id: 'd',
    motionRef: 'm@1',
    charterRef: 'charter@1',
    deliberationRef: 'del',
    selectedArgumentRef: null,
    status: 'advisory',
    dissentRefs: [],
  });
  assert.deepEqual(matchPrototype(d), { ok: true, prototype: 'Decision' });
  assert.deepEqual(matchPrototype({ id: 'p', charterRef: 'c' }), { ok: true, prototype: 'Polity' });
});

test('an object carrying the slots of two prototypes is reported as ambiguous, not guessed', () => {
  const result = matchPrototype({ id: 'x', charterRef: 'c', polity: 'p', policyRef: 'q' });
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.code === 'PROTOTYPE_AMBIGUOUS');
  assert.deepEqual(result.candidates, ['Polity', 'Franchise']);
  assert.throws(
    () => requirePrototype({ id: 'x', charterRef: 'c', polity: 'p', policyRef: 'q' }),
    (err: unknown) => isGovernChainError(err, 'PROTOTYPE_AMBIGUOUS'),
  );
});

test('an object matching nothing reports a reason per prototype', () => {
  const result = matchPrototype({ id: 'x' });
  assert.ok(!result.ok && result.code === 'PROTOTYPE_NONE');
  assert.equal(result.reasons.Polity, 'missing slot "charterRef"');
  assert.equal(result.reasons.Decision, 'missing slot "motionRef"');
  const notObject = matchPrototype('nope');
  assert.ok(!notObject.ok && notObject.code === 'PROTOTYPE_NONE');
});

test('constructed values are deeply frozen and references are copied', () => {
  const refs = ['b', 'a'];
  const d = deliberation({ commit: 'abc', evaluatorId: 'e', evaluatorVersion: '1', argumentRefs: ['a', 'b'] });
  assert.ok(Object.isFrozen(d));
  assert.ok(Object.isFrozen(d.argumentRefs));
  assert.throws(() => {
    (d as { commit: string }).commit = 'changed';
  });
  refs.push('c');
  assert.deepEqual(d.argumentRefs, ['a', 'b']);
});

test('enrollment data is rejected from every prototype', () => {
  assert.throws(
    () => franchise({ id: 'f', polity: 'coop-a', policyRef: 'p', members: ['member-a'] } as never),
    (err: unknown) => isGovernChainError(err, 'PROTOTYPE_INVALID') && /enrollment/.test(err.message),
  );
  assert.throws(
    () => polity({ id: 'coop-a', charterRef: 'c', subject: 'member-b' } as never),
    (err: unknown) => isGovernChainError(err, 'PROTOTYPE_INVALID') && /enrollment/.test(err.message),
  );
  assert.throws(
    () => motion({ id: 'm', revision: 1, polity: 'p', text: 't', requestedEffect: 'e', credentials: {} } as never),
    (err: unknown) => isGovernChainError(err, 'PROTOTYPE_INVALID'),
  );
});

test('constructors reject unknown slots, bad slot values and non-advisory status', () => {
  assert.throws(() => polity({ id: 'coop-a', charterRef: 'c', extra: 1 } as never), (e: unknown) => isGovernChainError(e, 'PROTOTYPE_INVALID'));
  assert.throws(() => motion({ id: 'm', revision: 0, polity: 'p', text: 't', requestedEffect: 'e' }), (e: unknown) => isGovernChainError(e, 'PROTOTYPE_INVALID'));
  assert.throws(
    () =>
      decision({
        id: 'd',
        motionRef: 'm@1',
        charterRef: 'c',
        deliberationRef: 'del',
        selectedArgumentRef: null,
        status: 'binding' as never,
        dissentRefs: [],
      }),
    (e: unknown) => isGovernChainError(e, 'PROTOTYPE_INVALID'),
  );
  assert.throws(
    () => deliberation({ commit: 'abc', evaluatorId: 'e', evaluatorVersion: '1', argumentRefs: ['b', 'a'] }),
    (e: unknown) => isGovernChainError(e, 'PROTOTYPE_INVALID') && /sorted/.test(e.message),
  );
  assert.throws(
    () =>
      decision({
        id: 'd',
        motionRef: 'm@1',
        charterRef: 'c',
        deliberationRef: 'del',
        selectedArgumentRef: 'a',
        status: 'advisory',
        dissentRefs: ['a'],
      }),
    (e: unknown) => isGovernChainError(e, 'PROTOTYPE_INVALID'),
  );
});

test('motion references round-trip', () => {
  assert.equal(motionRef({ id: 'meeting-day', revision: 2 }), 'meeting-day@2');
  assert.deepEqual(parseMotionRef('meeting-day@2'), { id: 'meeting-day', revision: 2 });
  assert.equal(parseMotionRef('meeting-day'), null);
  assert.equal(parseMotionRef('meeting-day@0'), null);
  assert.equal(parseMotionRef('@1'), null);
});
