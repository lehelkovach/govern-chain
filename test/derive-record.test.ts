import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSnapshot } from '../src/adapters/fixture/index.js';
import { canonicalJson } from '../src/core/canonical.js';
import { isGovernChainError } from '../src/core/errors.js';
import { motion } from '../src/prototypes/index.js';
import { deriveRecord, type Selection } from '../src/record/deriveRecord.js';
import { COOP, MOTION_1, PIN_1, T0, clone, readRawSnapshot, recommit, snapshotFrom, synthetic, type RawJson } from './helpers.js';

const expectCode = (code: string) => (err: unknown) => isGovernChainError(err) && err.code === code;

const SNAP_1 = readSnapshot(readRawSnapshot(1));
const SNAP_2 = readSnapshot(readRawSnapshot(2));
const MOTION_2 = motion({
  id: 'meeting-day',
  revision: 2,
  polity: 'coop-a',
  text: 'The cooperative moves its regular meeting from Tuesday evening to Thursday evening, starting with the first meeting of the next quarter.',
  requestedEffect: 'Update the standing meeting rule from Tuesday 19:00 to Thursday 19:00, effective from the first meeting of the next quarter.',
});
const SELECT_1: Selection = { argumentRef: 'a-for', reportedLabel: 'undecided', source: 'test' };
const SELECT_2: Selection = { argumentRef: 'a-for', reportedLabel: 'accepted', source: 'test' };
const CTX = { polity: COOP, pinnedEvaluator: PIN_1, observedAt: T0 };

test('support: the supporting argument is recorded as a supporter and an alternative', () => {
  const { body } = deriveRecord(SNAP_1, MOTION_1, SELECT_1, CTX);
  assert.deepEqual(body.selection.supporters, [{ argumentRef: 'a-attendance', label: 'accepted' }]);
  const alt = body.alternatives.find((a) => a.argumentRef === 'a-attendance');
  assert.deepEqual(alt?.relations, [{ relation: 'SUPPORTS', to: 'a-for' }]);
  assert.deepEqual(body.deliberation.argumentRefs, ['a-attendance', 'a-for', 'a-stay', 'a-undercut']);
});

test('rebuttal and undercut: attackers are recorded with their type and label; a non-rejected attacker flags the selection as contested', () => {
  const { body } = deriveRecord(SNAP_1, MOTION_1, SELECT_1, CTX);
  assert.deepEqual(body.selection.attackers, [
    { argumentRef: 'a-stay', type: 'REBUTS', label: 'accepted' },
    { argumentRef: 'a-undercut', type: 'UNDERCUTS', label: 'accepted' },
  ]);
  assert.deepEqual(body.selection.flags, ['SELECTION_CONTESTED', 'SELECTION_UNDECIDED']);
  assert.deepEqual(body.decision.dissentRefs, ['a-attendance', 'a-stay', 'a-undercut']);
});

test('a selection whose attackers were all rejected is not contested, and the rejected minority is still recorded', () => {
  const { body } = deriveRecord(SNAP_2, MOTION_2, SELECT_2, CTX);
  assert.deepEqual(body.selection.flags, []);
  assert.deepEqual(body.selection.attackers.map((a) => `${a.argumentRef}:${a.label}`), ['a-stay:rejected', 'a-undercut:rejected']);
  assert.ok(body.decision.dissentRefs.includes('a-stay'));
  assert.ok(body.alternatives.some((a) => a.argumentRef === 'a-undercut' && a.label === 'rejected'));
  // arguments one step further out (a-council-moved rebuts a-stay) are not "targeting the motion"
  assert.ok(!body.deliberation.argumentRefs.includes('a-council-moved'));
});

test('an accepted selection attacked by an undecided argument is flagged contested', () => {
  const snap = snapshotFrom(
    synthetic({
      claims: [{ id: 'c1' }, { id: 'c2', label: 'open' }, { id: 'c3' }],
      arguments: [
        { id: 'a-for', premises: ['c1'], conclusion: 'c-motion', label: 'accepted' },
        { id: 'a-doubt', premises: ['c2'], conclusion: 'c3', label: 'undecided' },
      ],
      edges: [{ type: 'UNDERCUTS', from: 'a-doubt', to: 'a-for' }],
    }),
  );
  const { body } = deriveRecord(snap, MOTION_1, { argumentRef: 'a-for', reportedLabel: 'accepted', source: 'test' }, { polity: COOP, observedAt: T0 });
  assert.deepEqual(body.selection.flags, ['SELECTION_CONTESTED']);
});

test('a defeated selection is flagged, and never silently replaced by the winner', () => {
  const snap = snapshotFrom(
    synthetic({
      claims: [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }],
      arguments: [
        { id: 'a-for', premises: ['c1'], conclusion: 'c-motion', label: 'rejected' },
        { id: 'a-against', premises: ['c2'], conclusion: 'c3', label: 'accepted' },
      ],
      edges: [{ type: 'REBUTS', from: 'a-against', to: 'a-for' }],
    }),
  );
  const { body } = deriveRecord(snap, MOTION_1, { argumentRef: 'a-for', reportedLabel: 'rejected', source: 'test' }, { polity: COOP, observedAt: T0 });
  assert.equal(body.decision.selectedArgumentRef, 'a-for');
  assert.deepEqual(body.selection.flags, ['SELECTION_CONTESTED', 'SELECTION_DEFEATED']);
  assert.deepEqual(body.decision.dissentRefs, ['a-against']);
});

test('no selection yields an unresolved record that still lists every argument', () => {
  const { body } = deriveRecord(SNAP_1, MOTION_1, null, CTX);
  assert.equal(body.decision.selectedArgumentRef, null);
  assert.deepEqual(body.selection.flags, ['NO_SELECTION']);
  assert.equal(body.selection.source, null);
  assert.deepEqual(body.decision.dissentRefs, ['a-attendance', 'a-for', 'a-stay', 'a-undercut']);
  assert.equal(body.alternatives.length, 4);
});

test('status is advisory in every case', () => {
  for (const [snap, m, sel] of [
    [SNAP_1, MOTION_1, SELECT_1],
    [SNAP_1, MOTION_1, null],
    [SNAP_2, MOTION_2, SELECT_2],
  ] as const) {
    assert.equal(deriveRecord(snap, m, sel, CTX).body.decision.status, 'advisory');
  }
});

test('a missing argument is an error', () => {
  assert.throws(
    () => deriveRecord(SNAP_1, MOTION_1, { argumentRef: 'a-nope', reportedLabel: 'accepted', source: 'test' }, CTX),
    expectCode('ARGUMENT_NOT_FOUND'),
  );
});

test('an argument that does not target this motion is an error', () => {
  assert.throws(
    () => deriveRecord(SNAP_2, MOTION_2, { argumentRef: 'a-council-moved', reportedLabel: 'accepted', source: 'test' }, CTX),
    (err: unknown) => isGovernChainError(err, 'ARGUMENT_NOT_TARGETING_MOTION') && Array.isArray(err.details['targeting']),
  );
});

test('a selection that misreports the label under the pinned evaluator is an error', () => {
  assert.throws(
    () => deriveRecord(SNAP_1, MOTION_1, { argumentRef: 'a-for', reportedLabel: 'accepted', source: 'test' }, CTX),
    expectCode('SELECTION_LABEL_MISMATCH'),
  );
});

test('an altered evaluator version is rejected against the pin, and is a commit mismatch if the hash was not recomputed', () => {
  const altered = readRawSnapshot(1);
  (altered['evaluator'] as RawJson)['version'] = '1.1.0';
  assert.throws(() => readSnapshot(altered), expectCode('FIXTURE_COMMIT_MISMATCH'));
  const rehashed = readSnapshot(recommit(altered));
  assert.throws(() => deriveRecord(rehashed, MOTION_1, SELECT_1, CTX), expectCode('EVALUATOR_MISMATCH'));
  // pinning the commit as well catches any content change
  assert.throws(
    () =>
      deriveRecord(rehashed, MOTION_1, SELECT_1, {
        ...CTX,
        pinnedEvaluator: { evaluatorId: 'grounded-semantics', evaluatorVersion: '1.1.0', commit: SNAP_1.commit },
      }),
    expectCode('COMMIT_MISMATCH'),
  );
  // without a pin the record is produced, but carries the new evaluator so a diff flags it
  const unpinned = deriveRecord(rehashed, MOTION_1, SELECT_1, { polity: COOP, observedAt: T0 });
  assert.equal(unpinned.body.deliberation.evaluatorVersion, '1.1.0');
  assert.notEqual(unpinned.body.deliberationRef, deriveRecord(SNAP_1, MOTION_1, SELECT_1, CTX).body.deliberationRef);
});

test('reordered input produces an identical record body and decision id', () => {
  const raw = readRawSnapshot(1);
  const reordered = clone(raw);
  for (const key of ['claims', 'arguments', 'edges', 'evidence']) (reordered[key] as unknown[]).reverse();
  const a = deriveRecord(readSnapshot(raw), MOTION_1, SELECT_1, CTX);
  const b = deriveRecord(readSnapshot(reordered), MOTION_1, SELECT_1, CTX);
  assert.deepEqual(b.body, a.body);
  assert.equal(canonicalJson(b.body), canonicalJson(a.body));
  assert.equal(b.body.decision.id, a.body.decision.id);
});

test('repeated runs with the same pinned inputs are identical; observation time stays outside the body', () => {
  const first = deriveRecord(SNAP_1, MOTION_1, SELECT_1, { ...CTX, observedAt: '2026-12-23T10:00:00.000Z' });
  const second = deriveRecord(SNAP_1, MOTION_1, SELECT_1, { ...CTX, observedAt: '2026-12-24T10:00:00.000Z' });
  assert.deepEqual(second.body, first.body);
  assert.equal(canonicalJson(second.body), canonicalJson(first.body));
  assert.notEqual(second.observation.observedAt, first.observation.observedAt);
  assert.ok(!canonicalJson(first.body).includes('2026-12-23T10'));
  assert.ok(Object.isFrozen(first.body.decision));
});

test('deleting a referenced claim cannot silently change the record', () => {
  // 1. Delete the claim only: the premise reference dangles, whether or not the commit was recomputed.
  const stale = readRawSnapshot(1);
  stale['claims'] = (stale['claims'] as RawJson[]).filter((c) => c['id'] !== 'c-childcare');
  assert.throws(() => readSnapshot(stale), expectCode('FIXTURE_DANGLING_REFERENCE'));
  assert.throws(() => readSnapshot(recommit(clone(stale))), expectCode('FIXTURE_DANGLING_REFERENCE'));
  // 2. Delete it and drop the premise too, but keep the old commit: the stated commit no longer matches.
  const consistent = clone(stale);
  for (const a of consistent['arguments'] as RawJson[]) {
    a['premises'] = (a['premises'] as string[]).filter((p) => p !== 'c-childcare');
  }
  assert.throws(() => readSnapshot(consistent), expectCode('FIXTURE_COMMIT_MISMATCH'));
  // 3. Rehash as well: a consistent but different graph. The pinned commit catches it.
  const rewritten = readSnapshot(recommit(clone(consistent)));
  assert.throws(
    () => deriveRecord(rewritten, MOTION_1, SELECT_1, { ...CTX, pinnedEvaluator: { ...PIN_1, commit: SNAP_1.commit } }),
    expectCode('COMMIT_MISMATCH'),
  );
  // 4. Even unpinned, the record is visibly different: a new deliberation ref and decision id.
  const changed = deriveRecord(rewritten, MOTION_1, SELECT_1, CTX);
  const original = deriveRecord(SNAP_1, MOTION_1, SELECT_1, CTX);
  assert.notEqual(changed.body.deliberation.commit, original.body.deliberation.commit);
  assert.notEqual(changed.body.decision.id, original.body.decision.id);
});

test('the motion claim is resolved by exact text; none or several is an error; an explicit claim may be given', () => {
  const other = motion({ ...MOTION_1, text: 'Something nobody claimed.' });
  assert.throws(() => deriveRecord(SNAP_1, other, null, CTX), expectCode('MOTION_CLAIM_NOT_FOUND'));
  const dup = readRawSnapshot(1);
  (dup['claims'] as RawJson[]).push({ id: 'c-motion-copy', text: MOTION_1.text, basis: 'derived', sources: [], label: 'open' });
  const dupSnap = readSnapshot(recommit(dup));
  assert.throws(() => deriveRecord(dupSnap, MOTION_1, null, { polity: COOP }), expectCode('MOTION_CLAIM_AMBIGUOUS'));
  const explicit = deriveRecord(dupSnap, MOTION_1, null, { polity: COOP, motionClaimRef: 'c-motion', observedAt: T0 });
  assert.equal(explicit.body.motionClaimRef, 'c-motion');
  assert.throws(() => deriveRecord(SNAP_1, MOTION_1, null, { ...CTX, motionClaimRef: 'c-nope' }), expectCode('MOTION_CLAIM_NOT_FOUND'));
});

test('the motion must belong to the context polity, and inputs must match their prototypes', () => {
  const foreign = motion({ ...MOTION_1, polity: 'coop-b' });
  assert.throws(() => deriveRecord(SNAP_1, foreign, null, CTX), expectCode('PROTOTYPE_INVALID'));
  // extra slots match the prototype structurally but must not ride into the record
  assert.throws(
    () => deriveRecord(SNAP_1, { ...MOTION_1, members: ['member-a'] } as never, null, CTX),
    (err: unknown) => isGovernChainError(err, 'PROTOTYPE_INVALID') && /enrollment/.test(err.message),
  );
  assert.throws(
    () => deriveRecord(SNAP_1, { ...MOTION_1, note: 'x' } as never, null, CTX),
    (err: unknown) => isGovernChainError(err, 'PROTOTYPE_INVALID') && /unknown slots/.test(err.message),
  );
  assert.throws(
    () => deriveRecord(SNAP_1, MOTION_1, null, { ...CTX, polity: { ...COOP, roster: [] } as never }),
    (err: unknown) => isGovernChainError(err, 'PROTOTYPE_INVALID'),
  );
});
