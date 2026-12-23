import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSnapshot } from '../src/adapters/fixture/index.js';
import { isGovernChainError } from '../src/core/errors.js';
import { deriveRecord } from '../src/record/deriveRecord.js';
import { explainRecord } from '../src/explain/explain.js';
import { loadCase } from '../src/registry.js';
import { CASE_DIR, COOP, MOTION_1, PIN_1, T0, readRawSnapshot, snapshotFrom, synthetic } from './helpers.js';

const registry = loadCase(CASE_DIR, { observedAt: T0 });

test('the explanation starts at the selected argument and reaches every argument that bears on it', () => {
  const e = registry.explain('meeting-day@2').body;
  assert.equal(e.roots[0], 'a-for');
  assert.equal(e.walkOrder[0], 'a-for');
  assert.deepEqual(
    e.arguments.map((a) => a.argumentRef),
    ['a-attendance', 'a-council-moved', 'a-followup', 'a-for', 'a-stay', 'a-undercut'],
  );
  const aFor = e.arguments.find((a) => a.argumentRef === 'a-for');
  assert.deepEqual(aFor?.incoming.map((i) => `${i.type} ${i.argumentRef} ${i.label}`), [
    'REBUTS a-stay rejected',
    'SUPPORTS a-attendance accepted',
    'UNDERCUTS a-undercut rejected',
  ]);
  assert.equal(e.status, 'advisory');
});

test('missing referenced evidence makes the explanation incomplete and blocks staging', () => {
  const e = registry.explain('meeting-day@1').body;
  assert.equal(e.complete, false);
  assert.equal(e.stagingBlocked, true);
  assert.deepEqual(e.missingEvidence, ['ev-survey-2026']);
  assert.deepEqual(e.stagingBlockedReasons, ['MISSING_EVIDENCE ev-survey-2026 cited by c-availability']);
  const claim = e.claims.find((c) => c.claimRef === 'c-availability');
  assert.deepEqual(claim?.sources, [{ evidenceRef: 'ev-survey-2026', resolved: false, title: null }]);
});

test('once the evidence is present the explanation is complete, while open assumptions remain visible', () => {
  const e = registry.explain('meeting-day@2').body;
  assert.equal(e.complete, true);
  assert.equal(e.stagingBlocked, false);
  assert.deepEqual(e.unresolved, [{ kind: 'assumption', claimRef: 'c-childcare' }]);
});

test('unresolved dependencies: assumptions, open claims, undecided arguments and ambiguous grounding are all listed', () => {
  const kinds = registry.explain('meeting-day@1').body.unresolved.map((u) => u.kind);
  assert.deepEqual([...new Set(kinds)], ['missing-evidence', 'undecided-argument', 'open-claim', 'assumption', 'ambiguous-grounding']);
  const ambiguous = registry.explain('meeting-day@1').body.unresolved.find((u) => u.kind === 'ambiguous-grounding');
  assert.deepEqual(ambiguous, {
    kind: 'ambiguous-grounding',
    argumentRef: 'a-for',
    symbol: 'available',
    candidates: ['coop-a/concept/available-on-call', 'coop-a/concept/available-to-attend'],
  });
});

test('a support cycle between arguments is detected and the walk terminates', () => {
  const snap = snapshotFrom(
    synthetic({
      claims: [{ id: 'c1' }, { id: 'c2' }],
      arguments: [
        { id: 'a1', premises: ['c1'], conclusion: 'c-motion' },
        { id: 'a2', premises: ['c2'], conclusion: 'c1' },
      ],
      edges: [
        { type: 'SUPPORTS', from: 'a2', to: 'a1' },
        { type: 'SUPPORTS', from: 'a1', to: 'a2' },
      ],
    }),
  );
  const record = deriveRecord(snap, MOTION_1, { argumentRef: 'a1', reportedLabel: 'accepted', source: 'test' }, { polity: COOP, pinnedEvaluator: PIN_1, observedAt: T0 });
  const e = explainRecord(record, snap).body;
  assert.deepEqual(e.cycles, [['a1', 'a2', 'a1']]);
  assert.deepEqual(e.walkOrder, ['a1', 'a2']);
});

test('a cycle through premise support is detected once, whichever root reaches it', () => {
  const snap = snapshotFrom(
    synthetic({
      claims: [{ id: 'c1' }, { id: 'c2' }],
      arguments: [
        { id: 'a1', premises: ['c2'], conclusion: 'c-motion' },
        { id: 'a2', premises: ['c1'], conclusion: 'c2' },
        { id: 'a3', premises: ['c2'], conclusion: 'c1' },
      ],
    }),
  );
  const record = deriveRecord(snap, MOTION_1, null, { polity: COOP, observedAt: T0 });
  const e = explainRecord(record, snap).body;
  assert.equal(e.cycles.length, 1);
  assert.deepEqual([...(e.cycles[0] ?? [])].sort(), ['a2', 'a2', 'a3']);
});

test('equivocation (one symbol bound to two concepts in one argument) is reported', () => {
  const snap = snapshotFrom(
    synthetic({
      claims: [{ id: 'c1' }],
      arguments: [
        {
          id: 'a1',
          premises: ['c1'],
          conclusion: 'c-motion',
          grounding: [
            { symbol: 'member', concept: 'concept/member-in-good-standing' },
            { symbol: 'member', concept: 'concept/anyone-on-the-list' },
          ],
        },
      ],
    }),
  );
  const record = deriveRecord(snap, MOTION_1, null, { polity: COOP, observedAt: T0 });
  const e = explainRecord(record, snap).body;
  assert.deepEqual(e.unresolved.filter((u) => u.kind === 'equivocation'), [
    { kind: 'equivocation', argumentRef: 'a1', symbol: 'member', concepts: ['concept/anyone-on-the-list', 'concept/member-in-good-standing'] },
  ]);
  // the open motion claim is reported too; nothing is hidden
  assert.deepEqual(e.unresolved.map((u) => u.kind), ['open-claim', 'equivocation']);
});

test('explaining a record against a different snapshot is refused', () => {
  const record = registry.resolve('meeting-day@1').record;
  assert.throws(() => explainRecord(record, readSnapshot(readRawSnapshot(2))), (err: unknown) => isGovernChainError(err, 'SNAPSHOT_MISMATCH'));
});

test('explanations are deterministic across runs', () => {
  const a = loadCase(CASE_DIR, { observedAt: '2026-12-23T01:00:00.000Z' }).explain('meeting-day@1');
  const b = loadCase(CASE_DIR, { observedAt: '2026-12-25T01:00:00.000Z' }).explain('meeting-day@1');
  assert.deepEqual(b.body, a.body);
  assert.notEqual(b.observation.observedAt, a.observation.observedAt);
});
