/**
 * Shape of a TruthApp-style evaluated snapshot as this fixture adapter reads it.
 *
 * These types describe fixture bytes, not TruthApp's live export. See
 * `./index.ts` for the adapter's status as a stand-in.
 */

export const SNAPSHOT_FORMAT = 'govern-chain.fixture-snapshot/1' as const;

export type ClaimBasis = 'sourced' | 'assumption' | 'derived';
export type ClaimLabel = 'established' | 'defeated' | 'open';
export type ArgumentLabel = 'accepted' | 'rejected' | 'undecided';
export type EdgeType = 'SUPPORTS' | 'REBUTS' | 'UNDERCUTS';

export const CLAIM_BASES: readonly ClaimBasis[] = ['sourced', 'assumption', 'derived'];
export const CLAIM_LABELS: readonly ClaimLabel[] = ['established', 'defeated', 'open'];
export const ARGUMENT_LABELS: readonly ArgumentLabel[] = ['accepted', 'rejected', 'undecided'];
export const EDGE_TYPES: readonly EdgeType[] = ['SUPPORTS', 'REBUTS', 'UNDERCUTS'];

export interface Evaluator {
  readonly id: string;
  readonly version: string;
}

export interface Claim {
  readonly id: string;
  readonly text: string;
  readonly basis: ClaimBasis;
  /** Evidence ids. External references: may be absent from `evidence` (then reported as missing by explain). Sorted. */
  readonly sources: readonly string[];
  /** Per-claim label under the pinned evaluator. */
  readonly label: ClaimLabel;
}

export interface Grounding {
  readonly symbol: string;
  /** Concept id, or null when grounding stopped at ambiguity (D16). */
  readonly concept: string | null;
  /** Present only when `concept` is null: the candidates grounding could not choose between. Sorted. */
  readonly candidates?: readonly string[];
}

export interface Argument {
  readonly id: string;
  /** Claim ids. Sorted. */
  readonly premises: readonly string[];
  /** Claim id. */
  readonly conclusion: string;
  /** Per-argument label under the pinned evaluator. */
  readonly label: ArgumentLabel;
  /** Term grounding choices made inside this argument. Sorted by symbol, then concept. */
  readonly grounding: readonly Grounding[];
}

export interface Edge {
  readonly type: EdgeType;
  /** Argument id. */
  readonly from: string;
  /** Argument id. */
  readonly to: string;
}

export interface Evidence {
  readonly id: string;
  readonly title: string;
  readonly locator: string;
  /** Content digest of the evidence as the exporter saw it. Opaque here. */
  readonly digest: string;
}

/** The content the commit hash binds. */
export interface Graph {
  readonly evaluator: Evaluator;
  readonly claims: readonly Claim[];
  readonly arguments: readonly Argument[];
  readonly edges: readonly Edge[];
  readonly evidence: readonly Evidence[];
}

export interface Snapshot extends Graph {
  readonly format: typeof SNAPSHOT_FORMAT;
  /** Pinned fixture revision label, `name@n`. Not part of the commit. */
  readonly fixtureRevision: string;
  /** SHA-256 (hex) over the canonical graph. Verified on read. */
  readonly commit: string;
}
