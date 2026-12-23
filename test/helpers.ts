/** Shared test helpers: locate fixtures, build synthetic snapshots with valid commits. */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeCommit, readSnapshot, type Snapshot } from '../src/adapters/fixture/index.js';
import { polity, motion, type Motion, type Polity } from '../src/prototypes/index.js';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CASE_DIR = join(REPO_ROOT, 'examples', 'meeting-day');
export const GOLDEN_DIR = join(REPO_ROOT, 'examples', 'golden');

export type RawJson = Record<string, unknown>;

export function readRawSnapshot(revision: 1 | 2): RawJson {
  return JSON.parse(readFileSync(join(CASE_DIR, 'snapshots', `meeting-day@${revision}.json`), 'utf8')) as RawJson;
}

/** Deep clone of plain JSON. */
export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Recompute and set `commit` on a raw snapshot so it passes verification. */
export function recommit(raw: RawJson): RawJson {
  const unverified = readSnapshot(raw, { verifyCommit: false });
  raw['commit'] = computeCommit(unverified);
  return raw;
}

/** Read a raw snapshot after recomputing its commit. */
export function snapshotFrom(raw: RawJson): Snapshot {
  return readSnapshot(recommit(raw));
}

export const COOP: Polity = polity({ id: 'coop-a', charterRef: 'charter@1' });

export const MOTION_1: Motion = motion({
  id: 'meeting-day',
  revision: 1,
  polity: 'coop-a',
  text: 'The cooperative moves its regular meeting from Tuesday evening to Thursday evening.',
  requestedEffect: 'Update the standing meeting rule from Tuesday 19:00 to Thursday 19:00.',
});

export const PIN_1 = { evaluatorId: 'grounded-semantics', evaluatorVersion: '1.0.0' } as const;

export const T0 = '2026-12-23T00:00:00.000Z';

interface SyntheticClaim {
  id: string;
  text?: string;
  basis?: 'sourced' | 'assumption' | 'derived';
  sources?: string[];
  label?: 'established' | 'defeated' | 'open';
}
interface SyntheticArgument {
  id: string;
  premises: string[];
  conclusion: string;
  label?: 'accepted' | 'rejected' | 'undecided';
  grounding?: unknown[];
}
interface SyntheticEdge {
  type: 'SUPPORTS' | 'REBUTS' | 'UNDERCUTS';
  from: string;
  to: string;
}

/**
 * Build a small raw snapshot. The claim `c-motion` always exists with the
 * text of MOTION_1 so `deriveRecord(…, MOTION_1, …)` resolves it.
 */
export function synthetic(input: {
  claims?: SyntheticClaim[];
  arguments: SyntheticArgument[];
  edges?: SyntheticEdge[];
  evidence?: { id: string; title?: string }[];
  evaluator?: { id: string; version: string };
}): RawJson {
  const claims = [{ id: 'c-motion', basis: 'derived' as const, label: 'open' as const }, ...(input.claims ?? [])].map((c) => ({
    id: c.id,
    text: c.text ?? (c.id === 'c-motion' ? MOTION_1.text : `Claim ${c.id}.`),
    basis: c.basis ?? 'derived',
    sources: c.sources ?? [],
    label: c.label ?? 'established',
  }));
  return recommit({
    format: 'govern-chain.fixture-snapshot/1',
    fixtureRevision: 'synthetic@1',
    commit: '0'.repeat(64),
    evaluator: input.evaluator ?? { id: 'grounded-semantics', version: '1.0.0' },
    claims,
    arguments: input.arguments.map((a) => ({
      id: a.id,
      premises: a.premises,
      conclusion: a.conclusion,
      label: a.label ?? 'accepted',
      grounding: a.grounding ?? [],
    })),
    edges: input.edges ?? [],
    evidence: (input.evidence ?? []).map((e) => ({
      id: e.id,
      title: e.title ?? `Evidence ${e.id}`,
      locator: `fixture://${e.id}`,
      digest: `sha256:${e.id}`,
    })),
  });
}
