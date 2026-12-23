import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSnapshot } from '../src/adapters/fixture/index.js';
import { deriveRecord } from '../src/record/deriveRecord.js';
import { explainRecord } from '../src/explain/explain.js';
import { diffResolved } from '../src/explain/diff.js';
import { loadCase } from '../src/registry.js';
import { CASE_DIR, COOP, MOTION_1, T0, readRawSnapshot, recommit, type RawJson } from './helpers.js';

const registry = loadCase(CASE_DIR, { observedAt: T0 });

test('diff between revisions reports what changed and only what changed', () => {
  const d = registry.diff('meeting-day@1', 'meeting-day@2').body;
  assert.deepEqual(d.flags, [
    'COMMIT_CHANGED',
    'COMPLETENESS_CHANGED',
    'MOTION_CLAIM_LABEL_CHANGED',
    'MOTION_TEXT_CHANGED',
    'REQUESTED_EFFECT_CHANGED',
    'SELECTION_LABEL_CHANGED',
    'STAGING_BLOCK_CHANGED',
  ]);
  assert.equal(d.evaluator, null);
  assert.equal(d.selection.argumentRef, null);
  assert.deepEqual(d.selection.label, { from: 'undecided', to: 'accepted' });
  assert.deepEqual(d.selection.flagsRemoved, ['SELECTION_CONTESTED', 'SELECTION_UNDECIDED']);
  assert.deepEqual(d.claims.added, ['c-council-moved', 'c-followup', 'c-no-conflict', 'c-survey-covers']);
  assert.deepEqual(d.claims.removed, []);
  assert.deepEqual(d.claims.changed.map((c) => `${c.ref}:${c.fields.join('+')}`), [
    'c-availability:label+sources',
    'c-council-conflict:label',
    'c-motion:label+text',
    'c-stay:label',
    'c-survey-unreliable:label',
  ]);
  assert.deepEqual(d.arguments.added, ['a-council-moved', 'a-followup']);
  assert.deepEqual(d.edges.added, ['REBUTS a-council-moved -> a-stay', 'REBUTS a-followup -> a-undercut']);
  assert.deepEqual(d.evidence.added, ['ev-council-notice', 'ev-survey-2026', 'ev-survey-2026-followup']);
  assert.ok(d.unresolved.removed.some((u) => u.kind === 'missing-evidence' && u.evidenceRef === 'ev-survey-2026'));
  assert.deepEqual(d.unresolved.added, []);
  assert.deepEqual(d.complete, { from: false, to: true });
  assert.deepEqual(d.stagingBlocked, { from: true, to: false });
});

test('diffing a revision with itself is empty', () => {
  const d = registry.diff('meeting-day@2', 'meeting-day@2').body;
  assert.deepEqual(d.flags, []);
  assert.deepEqual(d.claims, { added: [], removed: [], changed: [] });
  assert.deepEqual(d.unresolved, { added: [], removed: [] });
  assert.equal(d.complete, null);
});

test('an altered evaluator version is flagged by the diff', () => {
  const raw = readRawSnapshot(1);
  (raw['evaluator'] as RawJson)['version'] = '1.1.0';
  const altered = readSnapshot(recommit(raw));
  const original = registry.resolve('meeting-day@1');
  const record = deriveRecord(altered, MOTION_1, { argumentRef: 'a-for', reportedLabel: 'undecided', source: 'test' }, { polity: COOP, observedAt: T0 });
  const d = diffResolved(original, { motion: MOTION_1, snapshot: altered, record, explanation: explainRecord(record, altered) }).body;
  assert.ok(d.flags.includes('EVALUATOR_CHANGED'));
  assert.deepEqual(d.evaluator, { from: { id: 'grounded-semantics', version: '1.0.0' }, to: { id: 'grounded-semantics', version: '1.1.0' } });
  assert.ok(d.flags.includes('COMMIT_CHANGED'));
});

test('registry resolves a bare motion id to its highest revision and rejects unknown references', () => {
  assert.equal(registry.canonicalRef('meeting-day'), 'meeting-day@2');
  assert.equal(registry.canonicalRef('meeting-day@1'), 'meeting-day@1');
  assert.deepEqual(registry.refs(), ['meeting-day@1', 'meeting-day@2']);
  assert.throws(() => registry.resolve('meeting-day@3'), /UNKNOWN_REFERENCE/);
  assert.throws(() => registry.resolve('other'), /UNKNOWN_REFERENCE/);
  assert.equal(registry.resolve('meeting-day'), registry.resolve('meeting-day@2'));
});
