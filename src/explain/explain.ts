/**
 * R2 — provenance of a decision.
 *
 * `explainRecord(record, snapshot)` walks back from the arguments that target
 * the motion through premises, the arguments that establish those premises,
 * the evidence the premises cite, the grounding choices made inside each
 * argument, and the SUPPORTS / REBUTS / UNDERCUTS edges into each argument.
 * The walk follows reasons in one direction (towards what an argument rests
 * on), keeps a path stack, and reports any cycle it meets instead of looping.
 *
 * Everything the walk could not settle is listed under `unresolved`:
 * assumptions, open claims, undecided arguments, ambiguous grounding,
 * equivocation (one symbol bound to two concepts in one argument — TruthApp
 * W001), and evidence a claim cites that the snapshot does not carry.
 *
 * Missing evidence makes the explanation *incomplete* and sets
 * `stagingBlocked`. Staging itself is R3+ and does not exist here; the flag
 * is what a later rung must honour. The other unresolved kinds are shown, not
 * blocking: an open assumption is a fact about the deliberation, and the
 * record exists to show it.
 */
import { GovernChainError } from '../core/errors.js';
import { canonicalJson, compareStrings, deepFreeze } from '../core/canonical.js';
import {
  indexSnapshot,
  type Argument,
  type ArgumentLabel,
  type Claim,
  type ClaimBasis,
  type ClaimLabel,
  type EdgeType,
  type Evaluator,
  type Grounding,
  type Snapshot,
  type SnapshotIndex,
} from '../adapters/fixture/index.js';
import type { DerivedRecord, Observation, SelectionReport } from '../record/deriveRecord.js';
import { PRODUCER } from '../record/deriveRecord.js';

export const EXPLANATION_VERSION = 'govern-chain.explanation/1' as const;

export interface ExplainedSource {
  readonly evidenceRef: string;
  readonly resolved: boolean;
  readonly title: string | null;
}

export interface ExplainedClaim {
  readonly claimRef: string;
  readonly text: string;
  readonly basis: ClaimBasis;
  readonly label: ClaimLabel;
  readonly sources: readonly ExplainedSource[];
  /** Arguments in the snapshot that conclude this claim. */
  readonly concludedBy: readonly string[];
}

export interface ExplainedEdge {
  readonly argumentRef: string;
  readonly type: EdgeType;
  readonly label: ArgumentLabel;
}

export interface ExplainedArgument {
  readonly argumentRef: string;
  readonly label: ArgumentLabel;
  readonly conclusion: string;
  readonly premises: readonly string[];
  readonly grounding: readonly Grounding[];
  /** Edges into this argument (what supports or attacks it). */
  readonly incoming: readonly ExplainedEdge[];
  /** Edges out of this argument (what it supports or attacks). Listed, not walked. */
  readonly outgoing: readonly { readonly argumentRef: string; readonly type: EdgeType }[];
}

export type Unresolved =
  | { readonly kind: 'assumption'; readonly claimRef: string }
  | { readonly kind: 'open-claim'; readonly claimRef: string }
  | { readonly kind: 'undecided-argument'; readonly argumentRef: string }
  | { readonly kind: 'missing-evidence'; readonly claimRef: string; readonly evidenceRef: string }
  | { readonly kind: 'ambiguous-grounding'; readonly argumentRef: string; readonly symbol: string; readonly candidates: readonly string[] }
  | { readonly kind: 'equivocation'; readonly argumentRef: string; readonly symbol: string; readonly concepts: readonly string[] };

export interface ExplanationBody {
  readonly explanationVersion: typeof EXPLANATION_VERSION;
  readonly decisionRef: string;
  readonly motionRef: string;
  readonly motionText: string;
  readonly requestedEffect: string;
  readonly motionClaimRef: string;
  readonly motionClaimLabel: ClaimLabel;
  readonly status: 'advisory';
  readonly commit: string;
  readonly evaluator: Evaluator;
  readonly selection: SelectionReport;
  /** Walk entry points: the selected argument first, then every other argument targeting the motion. */
  readonly roots: readonly string[];
  /** Walk order (depth-first from the roots). */
  readonly walkOrder: readonly string[];
  readonly arguments: readonly ExplainedArgument[];
  readonly claims: readonly ExplainedClaim[];
  /** Each cycle as the sequence of argument ids on the path, closing on the first. */
  readonly cycles: readonly (readonly string[])[];
  readonly unresolved: readonly Unresolved[];
  readonly missingEvidence: readonly string[];
  readonly complete: boolean;
  readonly stagingBlocked: boolean;
  readonly stagingBlockedReasons: readonly string[];
}

export interface Explanation {
  readonly body: ExplanationBody;
  readonly observation: Observation;
}

class Walker {
  readonly visitedArguments = new Map<string, ExplainedArgument>();
  readonly visitedClaims = new Map<string, ExplainedClaim>();
  readonly order: string[] = [];
  readonly cycles: string[][] = [];
  readonly unresolved: Unresolved[] = [];
  private readonly stack: string[] = [];
  private readonly cycleKeys = new Set<string>();

  constructor(private readonly index: SnapshotIndex) {}

  visitArgument(id: string): void {
    const onStack = this.stack.indexOf(id);
    if (onStack >= 0) {
      const cycle = [...this.stack.slice(onStack), id];
      const key = canonicalJson([...new Set(cycle)].sort(compareStrings));
      if (!this.cycleKeys.has(key)) {
        this.cycleKeys.add(key);
        this.cycles.push(cycle);
      }
      return;
    }
    if (this.visitedArguments.has(id)) return;
    const argument = this.index.argument(id) as Argument;
    this.order.push(id);
    this.stack.push(id);

    const labelOf = (ref: string): ArgumentLabel => (this.index.argument(ref) as Argument).label;
    this.visitedArguments.set(id, {
      argumentRef: id,
      label: argument.label,
      conclusion: argument.conclusion,
      premises: argument.premises,
      grounding: argument.grounding,
      incoming: this.index.edgesInto(id).map((e) => ({ argumentRef: e.from, type: e.type, label: labelOf(e.from) })),
      outgoing: this.index.edgesFrom(id).map((e) => ({ argumentRef: e.to, type: e.type })),
    });

    if (argument.label === 'undecided') this.unresolved.push({ kind: 'undecided-argument', argumentRef: id });
    this.checkGrounding(argument);

    for (const premise of argument.premises) this.visitClaim(premise, true);
    this.visitClaim(argument.conclusion, false);
    for (const edge of this.index.edgesInto(id)) this.visitArgument(edge.from);

    this.stack.pop();
  }

  private checkGrounding(argument: Argument): void {
    const bySymbol = new Map<string, string[]>();
    for (const g of argument.grounding) {
      if (g.concept === null) {
        this.unresolved.push({
          kind: 'ambiguous-grounding',
          argumentRef: argument.id,
          symbol: g.symbol,
          candidates: g.candidates ?? [],
        });
      } else {
        const list = bySymbol.get(g.symbol) ?? [];
        list.push(g.concept);
        bySymbol.set(g.symbol, list);
      }
    }
    for (const [symbol, concepts] of bySymbol) {
      if (concepts.length > 1) {
        this.unresolved.push({ kind: 'equivocation', argumentRef: argument.id, symbol, concepts: [...concepts].sort(compareStrings) });
      }
    }
  }

  /** `walkSupport`: premises are walked into the arguments that conclude them; conclusions are recorded only. */
  private visitClaim(id: string, walkSupport: boolean): void {
    if (!this.visitedClaims.has(id)) {
      const claim = this.index.claim(id) as Claim;
      const sources: ExplainedSource[] = claim.sources.map((ref) => {
        const ev = this.index.evidence(ref);
        if (ev === undefined) this.unresolved.push({ kind: 'missing-evidence', claimRef: id, evidenceRef: ref });
        return { evidenceRef: ref, resolved: ev !== undefined, title: ev?.title ?? null };
      });
      if (claim.basis === 'assumption') this.unresolved.push({ kind: 'assumption', claimRef: id });
      else if (claim.label === 'open') this.unresolved.push({ kind: 'open-claim', claimRef: id });
      this.visitedClaims.set(id, {
        claimRef: id,
        text: claim.text,
        basis: claim.basis,
        label: claim.label,
        sources,
        concludedBy: this.index.argumentsConcluding(id).map((a) => a.id),
      });
    }
    if (walkSupport) {
      for (const a of this.index.argumentsConcluding(id)) this.visitArgument(a.id);
    }
  }
}

const UNRESOLVED_ORDER: readonly Unresolved['kind'][] = [
  'missing-evidence',
  'undecided-argument',
  'open-claim',
  'assumption',
  'ambiguous-grounding',
  'equivocation',
];

function unresolvedRef(u: Unresolved): string {
  return 'claimRef' in u ? u.claimRef : u.argumentRef;
}

/** Deduplicate and order: by kind (most blocking first), then by the claim or argument, then canonically. */
function sortUnresolved(items: readonly Unresolved[]): Unresolved[] {
  const keyed = items.map((u) => [canonicalJson(u), u] as const);
  const seen = new Set<string>();
  return keyed
    .filter(([k]) => (seen.has(k) ? false : (seen.add(k), true)))
    .sort(
      ([ka, a], [kb, b]) =>
        UNRESOLVED_ORDER.indexOf(a.kind) - UNRESOLVED_ORDER.indexOf(b.kind) ||
        compareStrings(unresolvedRef(a), unresolvedRef(b)) ||
        compareStrings(ka, kb),
    )
    .map(([, u]) => u);
}

export function explainRecord(record: DerivedRecord, snapshot: Snapshot): Explanation {
  const { body } = record;
  if (snapshot.commit !== body.deliberation.commit) {
    throw new GovernChainError('SNAPSHOT_MISMATCH', 'snapshot commit is not the commit the record was derived from', {
      record: body.deliberation.commit,
      snapshot: snapshot.commit,
    });
  }
  const index = indexSnapshot(snapshot);
  const selected = body.selection.argumentRef;
  const roots = [
    ...(selected === null ? [] : [selected]),
    ...body.deliberation.argumentRefs.filter((id) => id !== selected),
  ];
  const walker = new Walker(index);
  for (const root of roots) walker.visitArgument(root);

  const unresolved = sortUnresolved(walker.unresolved);
  const missingEvidence = [
    ...new Set(unresolved.flatMap((u) => (u.kind === 'missing-evidence' ? [u.evidenceRef] : []))),
  ].sort(compareStrings);
  const reasons = unresolved.flatMap((u) =>
    u.kind === 'missing-evidence' ? [`MISSING_EVIDENCE ${u.evidenceRef} cited by ${u.claimRef}`] : [],
  );
  const complete = missingEvidence.length === 0;

  const explanation: ExplanationBody = {
    explanationVersion: EXPLANATION_VERSION,
    decisionRef: body.decision.id,
    motionRef: body.motionRef,
    motionText: body.motion.text,
    requestedEffect: body.motion.requestedEffect,
    motionClaimRef: body.motionClaimRef,
    motionClaimLabel: body.motionClaimLabel,
    status: body.decision.status,
    commit: snapshot.commit,
    evaluator: snapshot.evaluator,
    selection: body.selection,
    roots,
    walkOrder: walker.order,
    arguments: [...walker.visitedArguments.values()].sort((a, b) => compareStrings(a.argumentRef, b.argumentRef)),
    claims: [...walker.visitedClaims.values()].sort((a, b) => compareStrings(a.claimRef, b.claimRef)),
    cycles: walker.cycles,
    unresolved,
    missingEvidence,
    complete,
    stagingBlocked: !complete,
    stagingBlockedReasons: reasons,
  };
  return deepFreeze({
    body: explanation,
    observation: { observedAt: record.observation.observedAt, producer: PRODUCER },
  }) as Explanation;
}
