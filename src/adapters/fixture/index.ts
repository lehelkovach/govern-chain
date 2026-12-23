/**
 * Fixture adapter — a stand-in, not an integration.
 *
 * STATUS: FIXTURE STAND-IN. TruthApp and KnowShowGo are not installed in this
 * checkout, so per docs/BUILD-HANDOFF.md step 1 this adapter reads a
 * TruthApp-*shaped* snapshot from checked-in fixture bytes. It does not call
 * TruthApp, does not re-run an evaluator, and does not register prototypes
 * with KnowShowGo. When those repositories are available, the adapter
 * boundary (`readSnapshot` → `Snapshot`) is where the real export plugs in;
 * everything above it (R1, R2) consumes only `Snapshot`.
 *
 * What it reads: claims with per-claim labels (established / defeated / open),
 * arguments with per-argument labels (accepted / rejected / undecided) and
 * premise lists, SUPPORTS / REBUTS / UNDERCUTS edges between arguments,
 * grounding choices, the evaluator id + version that produced the labels,
 * and a commit hash over the whole graph.
 *
 * What it checks (strict): exact object keys, exact enumerations, unique ids,
 * every internal reference resolves, no self-edges or duplicate edges,
 * basis/sources consistency, and that `commit` equals the SHA-256 of the
 * canonical graph. A snapshot whose content was edited without recomputing the
 * commit is rejected (`FIXTURE_COMMIT_MISMATCH`). Deleting a claim another
 * argument references is rejected (`FIXTURE_DANGLING_REFERENCE`).
 *
 * What it does not check: evidence references are *external* to the graph.
 * A claim may cite evidence the snapshot does not carry; that is permissive
 * ingestion (TruthApp D10) and it is R2's job to report the gap, not the
 * reader's job to hide the claim.
 *
 * Labels are read as reported. This adapter never recomputes them: the
 * evaluator is TruthApp's, and the commit hash is what ties the reported
 * labels to the evaluator version that produced them.
 */
import { readFileSync } from 'node:fs';
import { GovernChainError } from '../../core/errors.js';
import { canonicalJson, compareStrings, deepFreeze, sha256Hex } from '../../core/canonical.js';
import {
  ARGUMENT_LABELS,
  CLAIM_BASES,
  CLAIM_LABELS,
  EDGE_TYPES,
  SNAPSHOT_FORMAT,
  type Argument,
  type ArgumentLabel,
  type Claim,
  type ClaimBasis,
  type ClaimLabel,
  type Edge,
  type EdgeType,
  type Evaluator,
  type Evidence,
  type Graph,
  type Grounding,
  type Snapshot,
} from './types.js';

export * from './types.js';

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;
const FIXTURE_REVISION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*@[1-9][0-9]*$/;
const HEX_64 = /^[0-9a-f]{64}$/;

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function invalid(path: string, message: string): GovernChainError {
  return new GovernChainError('FIXTURE_INVALID_SCHEMA', `${path}: ${message}`, { path });
}

function asObject(value: unknown, path: string, keys: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw invalid(path, 'expected an object');
  }
  const record = value as Record<string, unknown>;
  const actual = Object.keys(record);
  for (const k of actual) {
    if (!keys.includes(k)) throw invalid(path, `unknown property "${k}"`);
  }
  return record;
}

function requireKeys(record: Record<string, unknown>, path: string, keys: readonly string[]): void {
  for (const k of keys) {
    if (!(k in record)) throw invalid(path, `missing property "${k}"`);
  }
}

function asString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) throw invalid(path, 'expected a non-empty string');
  return value;
}

function asId(value: unknown, path: string): string {
  const s = asString(value, path);
  if (!ID_PATTERN.test(s)) throw invalid(path, `"${s}" is not a valid identifier`);
  return s;
}

function asEnum<T extends string>(value: unknown, path: string, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw invalid(path, `expected one of ${allowed.join(' | ')}`);
  }
  return value as T;
}

function asArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) throw invalid(path, 'expected an array');
  return value;
}

function asIdArray(value: unknown, path: string): string[] {
  const arr = asArray(value, path).map((v, i) => asId(v, `${path}[${i}]`));
  if (new Set(arr).size !== arr.length) throw invalid(path, 'contains duplicates');
  return [...arr].sort(compareStrings);
}

// ---------------------------------------------------------------------------
// Element readers
// ---------------------------------------------------------------------------

function readEvaluator(value: unknown, path: string): Evaluator {
  const r = asObject(value, path, ['id', 'version']);
  requireKeys(r, path, ['id', 'version']);
  return { id: asId(r['id'], `${path}.id`), version: asString(r['version'], `${path}.version`) };
}

function readClaim(value: unknown, path: string): Claim {
  const keys = ['id', 'text', 'basis', 'sources', 'label'];
  const r = asObject(value, path, keys);
  requireKeys(r, path, keys);
  const basis = asEnum<ClaimBasis>(r['basis'], `${path}.basis`, CLAIM_BASES);
  const sources = asIdArray(r['sources'], `${path}.sources`);
  if (basis === 'sourced' && sources.length === 0) throw invalid(path, 'a sourced claim must cite at least one source');
  if (basis !== 'sourced' && sources.length > 0) throw invalid(path, `a ${basis} claim must not cite sources`);
  return {
    id: asId(r['id'], `${path}.id`),
    text: asString(r['text'], `${path}.text`),
    basis,
    sources,
    label: asEnum<ClaimLabel>(r['label'], `${path}.label`, CLAIM_LABELS),
  };
}

function readGrounding(value: unknown, path: string): Grounding {
  const r = asObject(value, path, ['symbol', 'concept', 'candidates']);
  requireKeys(r, path, ['symbol', 'concept']);
  const symbol = asString(r['symbol'], `${path}.symbol`);
  if (r['concept'] === null) {
    if (!('candidates' in r)) throw invalid(path, 'an ungrounded symbol must list candidates');
    const candidates = asIdArray(r['candidates'], `${path}.candidates`);
    if (candidates.length < 2) throw invalid(path, 'ambiguity requires at least two candidates');
    return { symbol, concept: null, candidates };
  }
  if ('candidates' in r) throw invalid(path, 'a grounded symbol must not list candidates');
  return { symbol, concept: asId(r['concept'], `${path}.concept`) };
}

function compareGrounding(a: Grounding, b: Grounding): number {
  return compareStrings(a.symbol, b.symbol) || compareStrings(a.concept ?? '', b.concept ?? '');
}

function readArgument(value: unknown, path: string): Argument {
  const keys = ['id', 'premises', 'conclusion', 'label', 'grounding'];
  const r = asObject(value, path, keys);
  requireKeys(r, path, keys);
  const grounding = asArray(r['grounding'], `${path}.grounding`)
    .map((g, i) => readGrounding(g, `${path}.grounding[${i}]`))
    .sort(compareGrounding);
  for (let i = 1; i < grounding.length; i++) {
    const prev = grounding[i - 1] as Grounding;
    const cur = grounding[i] as Grounding;
    if (prev.symbol === cur.symbol && prev.concept === cur.concept) {
      throw invalid(`${path}.grounding`, `duplicate grounding entry for "${cur.symbol}"`);
    }
  }
  const premises = asIdArray(r['premises'], `${path}.premises`);
  if (premises.length === 0) throw invalid(path, 'an argument needs at least one premise');
  return {
    id: asId(r['id'], `${path}.id`),
    premises,
    conclusion: asId(r['conclusion'], `${path}.conclusion`),
    label: asEnum<ArgumentLabel>(r['label'], `${path}.label`, ARGUMENT_LABELS),
    grounding,
  };
}

function readEdge(value: unknown, path: string): Edge {
  const keys = ['type', 'from', 'to'];
  const r = asObject(value, path, keys);
  requireKeys(r, path, keys);
  return {
    type: asEnum<EdgeType>(r['type'], `${path}.type`, EDGE_TYPES),
    from: asId(r['from'], `${path}.from`),
    to: asId(r['to'], `${path}.to`),
  };
}

function compareEdges(a: Edge, b: Edge): number {
  return compareStrings(a.type, b.type) || compareStrings(a.from, b.from) || compareStrings(a.to, b.to);
}

function readEvidence(value: unknown, path: string): Evidence {
  const keys = ['id', 'title', 'locator', 'digest'];
  const r = asObject(value, path, keys);
  requireKeys(r, path, keys);
  return {
    id: asId(r['id'], `${path}.id`),
    title: asString(r['title'], `${path}.title`),
    locator: asString(r['locator'], `${path}.locator`),
    digest: asString(r['digest'], `${path}.digest`),
  };
}

function uniqueById<T extends { readonly id: string }>(items: readonly T[], kind: string): T[] {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) {
      throw new GovernChainError('FIXTURE_DUPLICATE_ID', `duplicate ${kind} id "${item.id}"`, { kind, id: item.id });
    }
    seen.add(item.id);
  }
  return [...items].sort((a, b) => compareStrings(a.id, b.id));
}

// ---------------------------------------------------------------------------
// Commit
// ---------------------------------------------------------------------------

/**
 * Canonical form of the graph: arrays sorted, keys sorted. Two snapshots that
 * differ only in the order of their arrays or object keys canonicalise to the
 * same bytes and therefore the same commit.
 */
export function canonicalGraph(graph: Graph): string {
  const body = {
    evaluator: { id: graph.evaluator.id, version: graph.evaluator.version },
    claims: [...graph.claims]
      .sort((a, b) => compareStrings(a.id, b.id))
      .map((c) => ({ id: c.id, text: c.text, basis: c.basis, sources: [...c.sources].sort(compareStrings), label: c.label })),
    arguments: [...graph.arguments]
      .sort((a, b) => compareStrings(a.id, b.id))
      .map((a) => ({
        id: a.id,
        premises: [...a.premises].sort(compareStrings),
        conclusion: a.conclusion,
        label: a.label,
        grounding: [...a.grounding].sort(compareGrounding).map((g) =>
          g.concept === null
            ? { symbol: g.symbol, concept: null, candidates: [...(g.candidates ?? [])].sort(compareStrings) }
            : { symbol: g.symbol, concept: g.concept },
        ),
      })),
    edges: [...graph.edges].sort(compareEdges).map((e) => ({ type: e.type, from: e.from, to: e.to })),
    evidence: [...graph.evidence]
      .sort((a, b) => compareStrings(a.id, b.id))
      .map((e) => ({ id: e.id, title: e.title, locator: e.locator, digest: e.digest })),
  };
  return canonicalJson(body);
}

/** SHA-256 hex over `canonicalGraph`. */
export function computeCommit(graph: Graph): string {
  return sha256Hex(canonicalGraph(graph));
}

// ---------------------------------------------------------------------------
// Snapshot reader
// ---------------------------------------------------------------------------

export interface ReadOptions {
  /**
   * When false, the stated commit is still required to be well-formed but is
   * not compared to the recomputed hash. Default true. Only tests should turn
   * this off (to construct a deliberately mismatched snapshot).
   */
  readonly verifyCommit?: boolean;
}

/**
 * Strictly read a snapshot from parsed JSON. Throws `GovernChainError` with
 * code FIXTURE_INVALID_SCHEMA, FIXTURE_DUPLICATE_ID, FIXTURE_DANGLING_REFERENCE
 * or FIXTURE_COMMIT_MISMATCH. The returned snapshot is deeply frozen and its
 * arrays are in canonical order regardless of input order.
 */
export function readSnapshot(input: unknown, options: ReadOptions = {}): Snapshot {
  const keys = ['format', 'fixtureRevision', 'commit', 'evaluator', 'claims', 'arguments', 'edges', 'evidence'];
  const root = asObject(input, '$', keys);
  requireKeys(root, '$', keys);

  if (root['format'] !== SNAPSHOT_FORMAT) throw invalid('$.format', `expected "${SNAPSHOT_FORMAT}"`);
  const fixtureRevision = asString(root['fixtureRevision'], '$.fixtureRevision');
  if (!FIXTURE_REVISION_PATTERN.test(fixtureRevision)) throw invalid('$.fixtureRevision', 'expected "name@n"');
  const commit = asString(root['commit'], '$.commit');
  if (!HEX_64.test(commit)) throw invalid('$.commit', 'expected 64 lowercase hex characters');

  const evaluator = readEvaluator(root['evaluator'], '$.evaluator');
  const claims = uniqueById(asArray(root['claims'], '$.claims').map((c, i) => readClaim(c, `$.claims[${i}]`)), 'claim');
  const args = uniqueById(
    asArray(root['arguments'], '$.arguments').map((a, i) => readArgument(a, `$.arguments[${i}]`)),
    'argument',
  );
  const evidence = uniqueById(
    asArray(root['evidence'], '$.evidence').map((e, i) => readEvidence(e, `$.evidence[${i}]`)),
    'evidence',
  );
  const edges = asArray(root['edges'], '$.edges')
    .map((e, i) => readEdge(e, `$.edges[${i}]`))
    .sort(compareEdges);

  if (claims.length === 0) throw invalid('$.claims', 'a snapshot needs at least one claim');

  // Referential integrity. Evidence references are deliberately *not* checked here.
  const claimIds = new Set(claims.map((c) => c.id));
  const argIds = new Set(args.map((a) => a.id));
  const dangling = (kind: string, from: string, to: string): GovernChainError =>
    new GovernChainError('FIXTURE_DANGLING_REFERENCE', `${kind} "${from}" references missing "${to}"`, { kind, from, to });
  for (const a of args) {
    for (const p of a.premises) if (!claimIds.has(p)) throw dangling('argument premise', a.id, p);
    if (!claimIds.has(a.conclusion)) throw dangling('argument conclusion', a.id, a.conclusion);
    if (a.premises.includes(a.conclusion)) throw invalid(`$.arguments(${a.id})`, 'an argument may not conclude its own premise');
  }
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i] as Edge;
    if (!argIds.has(e.from)) throw dangling('edge source', `${e.type}`, e.from);
    if (!argIds.has(e.to)) throw dangling('edge target', `${e.type}`, e.to);
    if (e.from === e.to) throw invalid('$.edges', `self-edge on "${e.from}"`);
    if (i > 0 && compareEdges(edges[i - 1] as Edge, e) === 0) {
      throw invalid('$.edges', `duplicate edge ${e.type} ${e.from} -> ${e.to}`);
    }
  }

  const graph: Graph = { evaluator, claims, arguments: args, edges, evidence };
  if (options.verifyCommit !== false) {
    const actual = computeCommit(graph);
    if (actual !== commit) {
      throw new GovernChainError('FIXTURE_COMMIT_MISMATCH', 'stated commit does not match the canonical graph', {
        stated: commit,
        computed: actual,
      });
    }
  }

  return deepFreeze({ format: SNAPSHOT_FORMAT, fixtureRevision, commit, ...graph }) as Snapshot;
}

/** Read and strictly validate a snapshot from a JSON file. */
export function readSnapshotFile(path: string, options: ReadOptions = {}): Snapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new GovernChainError('FIXTURE_INVALID_SCHEMA', `${path}: ${(err as Error).message}`, { path });
  }
  return readSnapshot(parsed, options);
}

// ---------------------------------------------------------------------------
// Indexed view (read-only helpers over a Snapshot)
// ---------------------------------------------------------------------------

export interface SnapshotIndex {
  readonly snapshot: Snapshot;
  claim(id: string): Claim | undefined;
  argument(id: string): Argument | undefined;
  evidence(id: string): Evidence | undefined;
  /** Edges whose `to` is the argument, canonical order. */
  edgesInto(argumentId: string): readonly Edge[];
  /** Edges whose `from` is the argument, canonical order. */
  edgesFrom(argumentId: string): readonly Edge[];
  /** Arguments whose conclusion is the claim, canonical order. */
  argumentsConcluding(claimId: string): readonly Argument[];
}

export function indexSnapshot(snapshot: Snapshot): SnapshotIndex {
  const claims = new Map(snapshot.claims.map((c) => [c.id, c] as const));
  const args = new Map(snapshot.arguments.map((a) => [a.id, a] as const));
  const evidence = new Map(snapshot.evidence.map((e) => [e.id, e] as const));
  const into = new Map<string, Edge[]>();
  const from = new Map<string, Edge[]>();
  for (const e of snapshot.edges) {
    (into.get(e.to) ?? into.set(e.to, []).get(e.to))?.push(e);
    (from.get(e.from) ?? from.set(e.from, []).get(e.from))?.push(e);
  }
  const concluding = new Map<string, Argument[]>();
  for (const a of snapshot.arguments) {
    (concluding.get(a.conclusion) ?? concluding.set(a.conclusion, []).get(a.conclusion))?.push(a);
  }
  const none: readonly never[] = Object.freeze([]);
  return {
    snapshot,
    claim: (id) => claims.get(id),
    argument: (id) => args.get(id),
    evidence: (id) => evidence.get(id),
    edgesInto: (id) => into.get(id) ?? none,
    edgesFrom: (id) => from.get(id) ?? none,
    argumentsConcluding: (id) => concluding.get(id) ?? none,
  };
}
