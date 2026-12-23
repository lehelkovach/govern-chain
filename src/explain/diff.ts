/**
 * R2 — what changed between two motion revisions.
 *
 * `diffResolved(a, b)` compares two resolved motions (motion + snapshot +
 * record + explanation) and lists every difference that could change what the
 * record means: motion text and requested effect, evaluator and commit,
 * claims / arguments / edges / evidence added, removed or altered, the
 * selection and its flags, unresolved dependencies, and completeness. An
 * evaluator change is flagged explicitly because labels produced by different
 * evaluator versions are not comparable.
 *
 * Output is fully sorted so the same two inputs always produce the same diff.
 */
import { canonicalJson, compareStrings, deepFreeze } from '../core/canonical.js';
import type { Argument, Claim, Edge, Evaluator, Evidence, Snapshot } from '../adapters/fixture/index.js';
import type { Motion } from '../prototypes/index.js';
import type { DerivedRecord, SelectionFlag } from '../record/deriveRecord.js';
import { PRODUCER, type Observation } from '../record/deriveRecord.js';
import type { Explanation, Unresolved } from './explain.js';

export const DIFF_VERSION = 'govern-chain.diff/1' as const;

export interface ResolvedMotion {
  readonly motion: Motion;
  readonly snapshot: Snapshot;
  readonly record: DerivedRecord;
  readonly explanation: Explanation;
}

export interface FieldChange<T> {
  readonly from: T;
  readonly to: T;
}

export interface ChangedItem {
  readonly ref: string;
  /** Field names whose value differs, sorted. */
  readonly fields: readonly string[];
  readonly from: Readonly<Record<string, unknown>>;
  readonly to: Readonly<Record<string, unknown>>;
}

export interface SetDiff {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changed: readonly ChangedItem[];
}

export type DiffFlag =
  | 'MOTION_TEXT_CHANGED'
  | 'REQUESTED_EFFECT_CHANGED'
  | 'EVALUATOR_CHANGED'
  | 'COMMIT_CHANGED'
  | 'SELECTION_CHANGED'
  | 'SELECTION_LABEL_CHANGED'
  | 'MOTION_CLAIM_LABEL_CHANGED'
  | 'COMPLETENESS_CHANGED'
  | 'STAGING_BLOCK_CHANGED';

export interface DiffBody {
  readonly diffVersion: typeof DIFF_VERSION;
  readonly from: { readonly motionRef: string; readonly commit: string; readonly decisionRef: string };
  readonly to: { readonly motionRef: string; readonly commit: string; readonly decisionRef: string };
  readonly motionText: FieldChange<string> | null;
  readonly requestedEffect: FieldChange<string> | null;
  readonly evaluator: FieldChange<Evaluator> | null;
  readonly motionClaimLabel: FieldChange<string> | null;
  readonly selection: {
    readonly argumentRef: FieldChange<string | null> | null;
    readonly label: FieldChange<string | null> | null;
    readonly flagsAdded: readonly SelectionFlag[];
    readonly flagsRemoved: readonly SelectionFlag[];
  };
  readonly claims: SetDiff;
  readonly arguments: SetDiff;
  readonly edges: { readonly added: readonly string[]; readonly removed: readonly string[] };
  readonly evidence: { readonly added: readonly string[]; readonly removed: readonly string[] };
  readonly unresolved: { readonly added: readonly Unresolved[]; readonly removed: readonly Unresolved[] };
  readonly complete: FieldChange<boolean> | null;
  readonly stagingBlocked: FieldChange<boolean> | null;
  readonly flags: readonly DiffFlag[];
}

export interface Diff {
  readonly body: DiffBody;
  readonly observation: Observation;
}

function change<T>(from: T, to: T): FieldChange<T> | null {
  return canonicalJson(from) === canonicalJson(to) ? null : { from, to };
}

function diffById<T extends { readonly id: string }>(
  before: readonly T[],
  after: readonly T[],
  project: (item: T) => Record<string, unknown>,
): SetDiff {
  const a = new Map(before.map((x) => [x.id, x] as const));
  const b = new Map(after.map((x) => [x.id, x] as const));
  const added = [...b.keys()].filter((id) => !a.has(id)).sort(compareStrings);
  const removed = [...a.keys()].filter((id) => !b.has(id)).sort(compareStrings);
  const changed: ChangedItem[] = [];
  for (const id of [...a.keys()].filter((k) => b.has(k)).sort(compareStrings)) {
    const from = project(a.get(id) as T);
    const to = project(b.get(id) as T);
    const fields = Object.keys(from)
      .filter((f) => canonicalJson(from[f]) !== canonicalJson(to[f]))
      .sort(compareStrings);
    if (fields.length > 0) {
      changed.push({
        ref: id,
        fields,
        from: Object.fromEntries(fields.map((f) => [f, from[f]])),
        to: Object.fromEntries(fields.map((f) => [f, to[f]])),
      });
    }
  }
  return { added, removed, changed };
}

function edgeKey(e: Edge): string {
  return `${e.type} ${e.from} -> ${e.to}`;
}

function setDiff(before: readonly string[], after: readonly string[]): { added: string[]; removed: string[] } {
  const a = new Set(before);
  const b = new Set(after);
  return {
    added: [...b].filter((x) => !a.has(x)).sort(compareStrings),
    removed: [...a].filter((x) => !b.has(x)).sort(compareStrings),
  };
}

function unresolvedDiff(before: readonly Unresolved[], after: readonly Unresolved[]): { added: Unresolved[]; removed: Unresolved[] } {
  const a = new Map(before.map((u) => [canonicalJson(u), u] as const));
  const b = new Map(after.map((u) => [canonicalJson(u), u] as const));
  return {
    added: [...b.entries()].filter(([k]) => !a.has(k)).sort(([x], [y]) => compareStrings(x, y)).map(([, u]) => u),
    removed: [...a.entries()].filter(([k]) => !b.has(k)).sort(([x], [y]) => compareStrings(x, y)).map(([, u]) => u),
  };
}

export function diffResolved(a: ResolvedMotion, b: ResolvedMotion): Diff {
  const ra = a.record.body;
  const rb = b.record.body;
  const ea = a.explanation.body;
  const eb = b.explanation.body;

  const motionText = change(a.motion.text, b.motion.text);
  const requestedEffect = change(a.motion.requestedEffect, b.motion.requestedEffect);
  const evaluator = change(a.snapshot.evaluator, b.snapshot.evaluator);
  const motionClaimLabel = change<string>(ra.motionClaimLabel, rb.motionClaimLabel);
  const selectionRef = change(ra.selection.argumentRef, rb.selection.argumentRef);
  const selectionLabel = change(ra.selection.label, rb.selection.label);
  const flagSets = setDiff(ra.selection.flags, rb.selection.flags);
  const complete = change(ea.complete, eb.complete);
  const stagingBlocked = change(ea.stagingBlocked, eb.stagingBlocked);

  const flags: DiffFlag[] = [];
  if (motionText) flags.push('MOTION_TEXT_CHANGED');
  if (requestedEffect) flags.push('REQUESTED_EFFECT_CHANGED');
  if (evaluator) flags.push('EVALUATOR_CHANGED');
  if (a.snapshot.commit !== b.snapshot.commit) flags.push('COMMIT_CHANGED');
  if (selectionRef) flags.push('SELECTION_CHANGED');
  if (selectionLabel) flags.push('SELECTION_LABEL_CHANGED');
  if (motionClaimLabel) flags.push('MOTION_CLAIM_LABEL_CHANGED');
  if (complete) flags.push('COMPLETENESS_CHANGED');
  if (stagingBlocked) flags.push('STAGING_BLOCK_CHANGED');

  const body: DiffBody = {
    diffVersion: DIFF_VERSION,
    from: { motionRef: ra.motionRef, commit: a.snapshot.commit, decisionRef: ra.decision.id },
    to: { motionRef: rb.motionRef, commit: b.snapshot.commit, decisionRef: rb.decision.id },
    motionText,
    requestedEffect,
    evaluator,
    motionClaimLabel,
    selection: {
      argumentRef: selectionRef,
      label: selectionLabel,
      flagsAdded: flagSets.added as SelectionFlag[],
      flagsRemoved: flagSets.removed as SelectionFlag[],
    },
    claims: diffById<Claim>(a.snapshot.claims, b.snapshot.claims, (c) => ({
      text: c.text,
      basis: c.basis,
      sources: c.sources,
      label: c.label,
    })),
    arguments: diffById<Argument>(a.snapshot.arguments, b.snapshot.arguments, (x) => ({
      premises: x.premises,
      conclusion: x.conclusion,
      label: x.label,
      grounding: x.grounding,
    })),
    edges: setDiff(a.snapshot.edges.map(edgeKey), b.snapshot.edges.map(edgeKey)),
    evidence: setDiff(
      a.snapshot.evidence.map((e: Evidence) => e.id),
      b.snapshot.evidence.map((e: Evidence) => e.id),
    ),
    unresolved: unresolvedDiff(ea.unresolved, eb.unresolved),
    complete,
    stagingBlocked,
    flags: flags.sort(compareStrings),
  };
  return deepFreeze({
    body,
    observation: {
      observedAt: [a.record.observation.observedAt, b.record.observation.observedAt].sort(compareStrings)[1] as string,
      producer: PRODUCER,
    },
  }) as Diff;
}
