/**
 * R1 — deliberation → advisory record.
 *
 * `deriveRecord(snapshot, motion, selectedArgumentRef, context)` reads an
 * evaluated snapshot and produces a `Decision` plus the `Deliberation` it
 * rests on, without taking a vote and without claiming authority:
 *
 * - The selected argument must exist, must target this motion, and must carry
 *   the label the selector reported, under the pinned evaluator. Any mismatch
 *   is a typed error, never a silent correction.
 * - Every argument that targets the motion is recorded. The ones not selected
 *   become `dissentRefs` and `alternatives`, whatever their label. A rejected
 *   minority argument is kept, not pruned.
 * - A selection that is defeated (rejected), undecided, or contested (attacked
 *   by an argument the evaluator did not reject) is flagged.
 * - No selection → `NO_SELECTION`, selectedArgumentRef null: unresolved.
 * - `status` is always `advisory`. Binding statuses are R3+.
 *
 * Determinism: the `body` depends only on (snapshot, motion, selection,
 * context minus observedAt). Same inputs → byte-identical canonical body.
 * Observation metadata (when this derivation ran) lives in `observation`,
 * outside the body, so timestamps never leak into identifiers or diffs.
 */
import { GovernChainError } from '../core/errors.js';
import { compareStrings, deepFreeze, derivedId, sortedUnique } from '../core/canonical.js';
import { indexSnapshot, type ArgumentLabel, type ClaimLabel, type EdgeType, type Snapshot } from '../adapters/fixture/index.js';
import {
  decision as makeDecision,
  deliberation as makeDeliberation,
  motion as makeMotion,
  motionRef as refOf,
  polity as makePolity,
  requirePrototype,
  type Decision,
  type Deliberation,
  type Motion,
  type Polity,
} from '../prototypes/index.js';

export const RECORD_VERSION = 'govern-chain.record/1' as const;

export interface EvaluatorPin {
  readonly evaluatorId: string;
  readonly evaluatorVersion: string;
  /** When present, the snapshot commit must equal it. */
  readonly commit?: string;
}

export interface Selection {
  readonly argumentRef: string;
  /** The label the selector says the argument carries. Checked against the snapshot. */
  readonly reportedLabel: ArgumentLabel;
  /** Who or what supplied this selection (free text, recorded verbatim). */
  readonly source: string;
}

export interface DeriveContext {
  readonly polity: Polity;
  /** Evaluator (and optionally commit) the record is pinned to. Mismatch is an error. */
  readonly pinnedEvaluator?: EvaluatorPin;
  /** Explicit claim id for the motion proposition. Default: the single claim whose text equals `motion.text` exactly. */
  readonly motionClaimRef?: string;
  /** ISO-8601 time of observation. Default: now. Never enters the body. */
  readonly observedAt?: string;
}

export type SelectionFlag = 'NO_SELECTION' | 'SELECTION_DEFEATED' | 'SELECTION_UNDECIDED' | 'SELECTION_CONTESTED';

export type Relation = 'CONCLUDES' | EdgeType;

export interface RelatedArgument {
  readonly argumentRef: string;
  readonly label: ArgumentLabel;
  /** How this argument relates to the motion claim (CONCLUDES) or to an argument that concludes it (edge type). */
  readonly relations: readonly { readonly relation: Relation; readonly to: string }[];
}

export interface Attacker {
  readonly argumentRef: string;
  readonly type: Exclude<EdgeType, 'SUPPORTS'>;
  readonly label: ArgumentLabel;
}

export interface Supporter {
  readonly argumentRef: string;
  readonly label: ArgumentLabel;
}

export interface SelectionReport {
  readonly argumentRef: string | null;
  readonly source: string | null;
  readonly label: ArgumentLabel | null;
  readonly supporters: readonly Supporter[];
  readonly attackers: readonly Attacker[];
  readonly flags: readonly SelectionFlag[];
}

export interface RecordBody {
  readonly recordVersion: typeof RECORD_VERSION;
  readonly polity: Polity;
  readonly motion: Motion;
  readonly motionRef: string;
  readonly motionClaimRef: string;
  readonly motionClaimLabel: ClaimLabel;
  readonly deliberation: Deliberation;
  readonly deliberationRef: string;
  readonly decision: Decision;
  readonly selection: SelectionReport;
  /** Every argument targeting the motion other than the selected one. Sorted by argument id. */
  readonly alternatives: readonly RelatedArgument[];
  readonly adapter: { readonly kind: 'fixture'; readonly fixtureRevision: string };
}

export interface Observation {
  readonly observedAt: string;
  readonly producer: string;
}

export interface DerivedRecord {
  readonly body: RecordBody;
  readonly observation: Observation;
}

export const PRODUCER = 'govern-chain/0.1.0' as const;

/**
 * Arguments that target a motion: those concluding the motion claim, plus
 * those with an edge into one of them. Returns the related-argument view,
 * sorted by argument id.
 */
export function argumentsTargeting(snapshot: Snapshot, motionClaimRef: string): readonly RelatedArgument[] {
  const index = indexSnapshot(snapshot);
  const relations = new Map<string, { relation: Relation; to: string }[]>();
  const add = (id: string, relation: Relation, to: string): void => {
    const list = relations.get(id) ?? [];
    list.push({ relation, to });
    relations.set(id, list);
  };
  for (const a of index.argumentsConcluding(motionClaimRef)) {
    add(a.id, 'CONCLUDES', motionClaimRef);
    for (const e of index.edgesInto(a.id)) add(e.from, e.type, a.id);
  }
  return [...relations.entries()]
    .sort(([a], [b]) => compareStrings(a, b))
    .map(([id, rels]) => ({
      argumentRef: id,
      label: (index.argument(id) as { label: ArgumentLabel }).label,
      relations: rels.sort((x, y) => compareStrings(x.relation, y.relation) || compareStrings(x.to, y.to)),
    }));
}

function resolveMotionClaim(snapshot: Snapshot, motion: Motion, explicit: string | undefined): string {
  if (explicit !== undefined) {
    if (!snapshot.claims.some((c) => c.id === explicit)) {
      throw new GovernChainError('MOTION_CLAIM_NOT_FOUND', `claim "${explicit}" is not in the snapshot`, { claim: explicit });
    }
    return explicit;
  }
  const matches = snapshot.claims.filter((c) => c.text === motion.text).map((c) => c.id);
  if (matches.length === 0) {
    throw new GovernChainError('MOTION_CLAIM_NOT_FOUND', `no claim states the motion text exactly`, { motion: refOf(motion) });
  }
  if (matches.length > 1) {
    throw new GovernChainError('MOTION_CLAIM_AMBIGUOUS', `claims ${matches.join(', ')} all state the motion text`, {
      motion: refOf(motion),
      candidates: matches,
    });
  }
  return matches[0] as string;
}

export function deriveRecord(
  snapshot: Snapshot,
  motion: Motion,
  selection: Selection | null,
  context: DeriveContext,
): DerivedRecord {
  // Re-construct through the prototype constructors: this rejects unknown and
  // enrollment slots instead of letting them ride into the record body.
  requirePrototype(motion, 'Motion');
  requirePrototype(context.polity, 'Polity');
  motion = makeMotion(motion);
  const polity = makePolity(context.polity);
  if (motion.polity !== polity.id) {
    throw new GovernChainError('PROTOTYPE_INVALID', `motion belongs to polity "${motion.polity}", context is "${polity.id}"`, {
      motion: refOf(motion),
    });
  }

  const pin = context.pinnedEvaluator;
  if (pin !== undefined) {
    if (pin.evaluatorId !== snapshot.evaluator.id || pin.evaluatorVersion !== snapshot.evaluator.version) {
      throw new GovernChainError(
        'EVALUATOR_MISMATCH',
        `snapshot was evaluated by ${snapshot.evaluator.id}@${snapshot.evaluator.version}, record is pinned to ${pin.evaluatorId}@${pin.evaluatorVersion}`,
        { pinned: { id: pin.evaluatorId, version: pin.evaluatorVersion }, actual: snapshot.evaluator },
      );
    }
    if (pin.commit !== undefined && pin.commit !== snapshot.commit) {
      throw new GovernChainError('COMMIT_MISMATCH', 'snapshot commit differs from the pinned commit', {
        pinned: pin.commit,
        actual: snapshot.commit,
      });
    }
  }

  const index = indexSnapshot(snapshot);
  const motionClaimRef = resolveMotionClaim(snapshot, motion, context.motionClaimRef);
  const motionClaim = index.claim(motionClaimRef) as { label: ClaimLabel };
  const targeting = argumentsTargeting(snapshot, motionClaimRef);
  const argumentRefs = targeting.map((t) => t.argumentRef);

  let report: SelectionReport;
  if (selection === null) {
    report = { argumentRef: null, source: null, label: null, supporters: [], attackers: [], flags: ['NO_SELECTION'] };
  } else {
    const selected = index.argument(selection.argumentRef);
    if (selected === undefined) {
      throw new GovernChainError('ARGUMENT_NOT_FOUND', `argument "${selection.argumentRef}" is not in the snapshot`, {
        argument: selection.argumentRef,
      });
    }
    if (!argumentRefs.includes(selected.id)) {
      throw new GovernChainError('ARGUMENT_NOT_TARGETING_MOTION', `argument "${selected.id}" does not target ${refOf(motion)}`, {
        argument: selected.id,
        motion: refOf(motion),
        targeting: argumentRefs,
      });
    }
    if (selected.label !== selection.reportedLabel) {
      throw new GovernChainError(
        'SELECTION_LABEL_MISMATCH',
        `argument "${selected.id}" is ${selected.label} under ${snapshot.evaluator.id}@${snapshot.evaluator.version}, selection reported ${selection.reportedLabel}`,
        { argument: selected.id, reported: selection.reportedLabel, actual: selected.label },
      );
    }
    const labelOf = (id: string): ArgumentLabel => (index.argument(id) as { label: ArgumentLabel }).label;
    const supporters: Supporter[] = index
      .edgesInto(selected.id)
      .filter((e) => e.type === 'SUPPORTS')
      .map((e) => ({ argumentRef: e.from, label: labelOf(e.from) }));
    const attackers: Attacker[] = index
      .edgesInto(selected.id)
      .filter((e) => e.type !== 'SUPPORTS')
      .map((e) => ({ argumentRef: e.from, type: e.type as Attacker['type'], label: labelOf(e.from) }));
    const flags: SelectionFlag[] = [];
    if (selected.label === 'rejected') flags.push('SELECTION_DEFEATED');
    if (selected.label === 'undecided') flags.push('SELECTION_UNDECIDED');
    if (attackers.some((a) => a.label !== 'rejected')) flags.push('SELECTION_CONTESTED');
    report = {
      argumentRef: selected.id,
      source: selection.source,
      label: selected.label,
      supporters,
      attackers,
      flags: flags.sort(compareStrings),
    };
  }

  const deliberation = makeDeliberation({
    commit: snapshot.commit,
    evaluatorId: snapshot.evaluator.id,
    evaluatorVersion: snapshot.evaluator.version,
    argumentRefs,
  });
  const deliberationRef = derivedId('deliberation', deliberation);
  const dissentRefs = sortedUnique(argumentRefs.filter((id) => id !== report.argumentRef));
  const motionRef = refOf(motion);
  const decisionCore = {
    motionRef,
    charterRef: polity.charterRef,
    deliberationRef,
    selectedArgumentRef: report.argumentRef,
  };
  const decision = makeDecision({
    id: derivedId('decision', decisionCore),
    ...decisionCore,
    status: 'advisory',
    dissentRefs,
  });

  const body: RecordBody = {
    recordVersion: RECORD_VERSION,
    polity,
    motion,
    motionRef,
    motionClaimRef,
    motionClaimLabel: motionClaim.label,
    deliberation,
    deliberationRef,
    decision,
    selection: report,
    alternatives: targeting.filter((t) => t.argumentRef !== report.argumentRef),
    adapter: { kind: 'fixture', fixtureRevision: snapshot.fixtureRevision },
  };
  return deepFreeze({
    body,
    observation: { observedAt: context.observedAt ?? new Date().toISOString(), producer: PRODUCER },
  }) as DerivedRecord;
}
