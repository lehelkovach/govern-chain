import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalGraph, computeCommit, indexSnapshot, readSnapshot } from '../src/adapters/fixture/index.js';
import { isGovernChainError } from '../src/core/errors.js';
import { clone, readRawSnapshot, recommit, snapshotFrom, synthetic, type RawJson } from './helpers.js';

const expectCode = (code: string) => (err: unknown) => isGovernChainError(err) && err.code === code;

test('checked-in fixtures read strictly and their pinned commits verify', () => {
  for (const rev of [1, 2] as const) {
    const raw = readRawSnapshot(rev);
    const snapshot = readSnapshot(raw);
    assert.equal(snapshot.commit, raw['commit']);
    assert.equal(snapshot.commit, computeCommit(snapshot));
    assert.equal(snapshot.fixtureRevision, `meeting-day@${rev}`);
    assert.ok(Object.isFrozen(snapshot));
    assert.ok(Object.isFrozen(snapshot.claims));
  }
});

test('the fixture carries a support, a rebuttal, an undercut and an unresolved assumption', () => {
  const s = readSnapshot(readRawSnapshot(1));
  const types = s.edges.map((e) => e.type);
  assert.ok(types.includes('SUPPORTS'));
  assert.ok(types.includes('REBUTS'));
  assert.ok(types.includes('UNDERCUTS'));
  const assumption = s.claims.find((c) => c.basis === 'assumption');
  assert.ok(assumption && assumption.label === 'open' && assumption.sources.length === 0);
});

test('reordered arrays and object keys produce the same commit and the same snapshot', () => {
  const raw = readRawSnapshot(1);
  const reordered: RawJson = clone(raw);
  for (const key of ['claims', 'arguments', 'edges', 'evidence']) {
    (reordered[key] as unknown[]).reverse();
  }
  // reverse key order of every object too
  const flip = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(flip) : v !== null && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v as RawJson).reverse().map(([k, x]) => [k, flip(x)]))
      : v;
  const flipped = flip(reordered) as RawJson;
  const a = readSnapshot(raw);
  const b = readSnapshot(flipped);
  assert.equal(b.commit, a.commit);
  assert.deepEqual(b, a);
  assert.equal(canonicalGraph(b), canonicalGraph(a));
});

test('editing content without recomputing the commit is rejected', () => {
  const raw = readRawSnapshot(1);
  (raw['evaluator'] as RawJson)['version'] = '1.1.0';
  assert.throws(() => readSnapshot(raw), expectCode('FIXTURE_COMMIT_MISMATCH'));
});

test('unknown properties, missing properties and bad enumerations are rejected', () => {
  const extra = readRawSnapshot(1);
  extra['extra'] = true;
  assert.throws(() => readSnapshot(extra), expectCode('FIXTURE_INVALID_SCHEMA'));

  const noLabel = readRawSnapshot(1);
  delete ((noLabel['claims'] as RawJson[])[0] as RawJson)['label'];
  assert.throws(() => readSnapshot(noLabel), expectCode('FIXTURE_INVALID_SCHEMA'));

  const badLabel = readRawSnapshot(1);
  ((badLabel['arguments'] as RawJson[])[0] as RawJson)['label'] = 'true';
  assert.throws(() => readSnapshot(badLabel), expectCode('FIXTURE_INVALID_SCHEMA'));

  const badEdge = readRawSnapshot(1);
  ((badEdge['edges'] as RawJson[])[0] as RawJson)['type'] = 'ATTACKS';
  assert.throws(() => readSnapshot(badEdge), expectCode('FIXTURE_INVALID_SCHEMA'));

  const wrongFormat = readRawSnapshot(1);
  wrongFormat['format'] = 'truth-app/export';
  assert.throws(() => readSnapshot(wrongFormat), expectCode('FIXTURE_INVALID_SCHEMA'));

  const extraClaimKey = readRawSnapshot(1);
  ((extraClaimKey['claims'] as RawJson[])[0] as RawJson)['score'] = 0.9;
  assert.throws(() => readSnapshot(extraClaimKey), expectCode('FIXTURE_INVALID_SCHEMA'));
});

test('duplicate ids are rejected', () => {
  const raw = readRawSnapshot(1);
  const claims = raw['claims'] as RawJson[];
  claims.push(clone(claims[0] as RawJson));
  assert.throws(() => readSnapshot(recommit(raw)), expectCode('FIXTURE_DUPLICATE_ID'));
});

test('deleting a claim another argument references is rejected, with or without a recomputed commit', () => {
  const stale = readRawSnapshot(1);
  stale['claims'] = (stale['claims'] as RawJson[]).filter((c) => c['id'] !== 'c-childcare');
  assert.throws(() => readSnapshot(stale), expectCode('FIXTURE_DANGLING_REFERENCE'));

  const rehashed = readRawSnapshot(1);
  rehashed['claims'] = (rehashed['claims'] as RawJson[]).filter((c) => c['id'] !== 'c-childcare');
  assert.throws(() => readSnapshot(recommit(rehashed)), expectCode('FIXTURE_DANGLING_REFERENCE'));
});

test('dangling edge endpoints, self-edges and duplicate edges are rejected', () => {
  assert.throws(
    () => synthetic({ arguments: [{ id: 'a1', premises: ['c1'], conclusion: 'c-motion' }], claims: [{ id: 'c1' }], edges: [{ type: 'SUPPORTS', from: 'a1', to: 'a9' }] }),
    expectCode('FIXTURE_DANGLING_REFERENCE'),
  );
  assert.throws(
    () => synthetic({ arguments: [{ id: 'a1', premises: ['c1'], conclusion: 'c-motion' }], claims: [{ id: 'c1' }], edges: [{ type: 'SUPPORTS', from: 'a1', to: 'a1' }] }),
    expectCode('FIXTURE_INVALID_SCHEMA'),
  );
  assert.throws(
    () =>
      synthetic({
        arguments: [
          { id: 'a1', premises: ['c1'], conclusion: 'c-motion' },
          { id: 'a2', premises: ['c1'], conclusion: 'c-motion' },
        ],
        claims: [{ id: 'c1' }],
        edges: [
          { type: 'SUPPORTS', from: 'a2', to: 'a1' },
          { type: 'SUPPORTS', from: 'a2', to: 'a1' },
        ],
      }),
    expectCode('FIXTURE_INVALID_SCHEMA'),
  );
});

test('basis and sources must agree; ambiguous grounding needs candidates', () => {
  assert.throws(
    () => synthetic({ arguments: [{ id: 'a1', premises: ['c1'], conclusion: 'c-motion' }], claims: [{ id: 'c1', basis: 'sourced', sources: [] }] }),
    expectCode('FIXTURE_INVALID_SCHEMA'),
  );
  assert.throws(
    () => synthetic({ arguments: [{ id: 'a1', premises: ['c1'], conclusion: 'c-motion' }], claims: [{ id: 'c1', basis: 'assumption', sources: ['ev'] }] }),
    expectCode('FIXTURE_INVALID_SCHEMA'),
  );
  assert.throws(
    () =>
      synthetic({
        arguments: [{ id: 'a1', premises: ['c1'], conclusion: 'c-motion', grounding: [{ symbol: 'x', concept: null }] }],
        claims: [{ id: 'c1' }],
      }),
    expectCode('FIXTURE_INVALID_SCHEMA'),
  );
});

test('evidence references are external: a cited item absent from the snapshot is read, not rejected', () => {
  const s = snapshotFrom(
    synthetic({ arguments: [{ id: 'a1', premises: ['c1'], conclusion: 'c-motion' }], claims: [{ id: 'c1', basis: 'sourced', sources: ['ev-missing'] }] }),
  );
  const index = indexSnapshot(s);
  assert.equal(index.evidence('ev-missing'), undefined);
  assert.deepEqual(index.claim('c1')?.sources, ['ev-missing']);
});

test('the index exposes edges and concluding arguments in canonical order', () => {
  const index = indexSnapshot(readSnapshot(readRawSnapshot(2)));
  assert.deepEqual(
    index.edgesInto('a-for').map((e) => `${e.type} ${e.from}`),
    ['REBUTS a-stay', 'SUPPORTS a-attendance', 'UNDERCUTS a-undercut'],
  );
  assert.deepEqual(index.edgesFrom('a-followup').map((e) => `${e.type} ${e.to}`), ['REBUTS a-undercut']);
  assert.deepEqual(index.argumentsConcluding('c-motion').map((a) => a.id), ['a-for']);
  assert.deepEqual(index.edgesInto('a-nope'), []);
});
