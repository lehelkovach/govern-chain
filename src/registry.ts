/**
 * Case registry: loads a checked-in example ("case") directory and resolves
 * motion references to (motion, snapshot, record, explanation) bundles.
 *
 * A case file is GovernChain-side configuration: which polity, which motion
 * revisions, which snapshot each one was deliberated in, the evaluator and
 * commit each record is pinned to, and the selection (if any) with its
 * source. It carries no roster and no member data; the reader rejects such
 * keys through the prototype constructors.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { GovernChainError } from './core/errors.js';
import { compareStrings } from './core/canonical.js';
import { ARGUMENT_LABELS, readSnapshotFile, type ArgumentLabel, type Snapshot } from './adapters/fixture/index.js';
import { franchise, motion as makeMotion, motionRef, parseMotionRef, polity as makePolity, type Franchise, type Motion, type Polity } from './prototypes/index.js';
import { deriveRecord, type DerivedRecord, type EvaluatorPin, type Selection } from './record/deriveRecord.js';
import { explainRecord, type Explanation } from './explain/explain.js';
import { diffResolved, type Diff, type ResolvedMotion } from './explain/diff.js';

export const CASE_FORMAT = 'govern-chain.case/1' as const;

export interface CaseMotion {
  readonly motion: Motion;
  readonly snapshotPath: string;
  readonly pin: EvaluatorPin;
  readonly selection: Selection | null;
}

export interface Case {
  readonly dir: string;
  readonly polity: Polity;
  readonly franchise: Franchise | null;
  readonly motions: readonly CaseMotion[];
}

function invalid(path: string, message: string): GovernChainError {
  return new GovernChainError('FIXTURE_INVALID_SCHEMA', `${path}: ${message}`, { path });
}

function obj(value: unknown, path: string, allowed: readonly string[], required: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw invalid(path, 'expected an object');
  const r = value as Record<string, unknown>;
  for (const k of Object.keys(r)) if (!allowed.includes(k)) throw invalid(path, `unknown property "${k}"`);
  for (const k of required) if (!(k in r)) throw invalid(path, `missing property "${k}"`);
  return r;
}

function str(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length === 0) throw invalid(path, 'expected a non-empty string');
  return value;
}

export function readCase(dir: string): Case {
  const file = join(dir, 'case.json');
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new GovernChainError('FIXTURE_INVALID_SCHEMA', `${file}: ${(err as Error).message}`, { path: file });
  }
  const root = obj(parsed, '$', ['format', 'note', 'polity', 'franchise', 'motions'], ['format', 'polity', 'motions']);
  if (root['format'] !== CASE_FORMAT) throw invalid('$.format', `expected "${CASE_FORMAT}"`);
  const pol = makePolity(root['polity'] as Polity);
  const fr = 'franchise' in root ? franchise(root['franchise'] as Franchise) : null;
  if (fr !== null && fr.polity !== pol.id) throw invalid('$.franchise.polity', `expected "${pol.id}"`);
  if (!Array.isArray(root['motions']) || root['motions'].length === 0) throw invalid('$.motions', 'expected a non-empty array');

  const motions: CaseMotion[] = root['motions'].map((entry, i) => {
    const path = `$.motions[${i}]`;
    const r = obj(entry, path, ['motion', 'snapshot', 'pin', 'selection'], ['motion', 'snapshot', 'pin', 'selection']);
    const m = makeMotion(r['motion'] as Motion);
    const pinRecord = obj(r['pin'], `${path}.pin`, ['commit', 'evaluatorId', 'evaluatorVersion'], ['commit', 'evaluatorId', 'evaluatorVersion']);
    const pin: EvaluatorPin = {
      commit: str(pinRecord['commit'], `${path}.pin.commit`),
      evaluatorId: str(pinRecord['evaluatorId'], `${path}.pin.evaluatorId`),
      evaluatorVersion: str(pinRecord['evaluatorVersion'], `${path}.pin.evaluatorVersion`),
    };
    let selection: Selection | null = null;
    if (r['selection'] !== null) {
      const s = obj(r['selection'], `${path}.selection`, ['argumentRef', 'reportedLabel', 'source'], ['argumentRef', 'reportedLabel', 'source']);
      const reportedLabel = str(s['reportedLabel'], `${path}.selection.reportedLabel`);
      if (!(ARGUMENT_LABELS as readonly string[]).includes(reportedLabel)) {
        throw invalid(`${path}.selection.reportedLabel`, `expected one of ${ARGUMENT_LABELS.join(' | ')}`);
      }
      selection = {
        argumentRef: str(s['argumentRef'], `${path}.selection.argumentRef`),
        reportedLabel: reportedLabel as ArgumentLabel,
        source: str(s['source'], `${path}.selection.source`),
      };
    }
    return { motion: m, snapshotPath: join(dirname(file), str(r['snapshot'], `${path}.snapshot`)), pin, selection };
  });

  const refs = motions.map((m) => motionRef(m.motion));
  if (new Set(refs).size !== refs.length) throw invalid('$.motions', 'duplicate motion revision');
  return { dir, polity: pol, franchise: fr, motions };
}

export interface RegistryOptions {
  /** Fixed observation time for every derivation (tests, reproducible demos). Default: now. */
  readonly observedAt?: string;
}

/**
 * Resolves motion references against a case. `name` alone resolves to the
 * highest revision; `name@n` to that revision. Records are derived lazily
 * and cached, so repeated lookups return the same frozen objects.
 */
export class Registry {
  private readonly cache = new Map<string, ResolvedMotion>();

  constructor(
    readonly theCase: Case,
    private readonly options: RegistryOptions = {},
  ) {}

  /** All motion references in the case, sorted by id then revision. */
  refs(): string[] {
    return [...this.theCase.motions]
      .sort((a, b) => compareStrings(a.motion.id, b.motion.id) || a.motion.revision - b.motion.revision)
      .map((m) => motionRef(m.motion));
  }

  /** Canonical `id@revision` for a reference that may omit the revision. */
  canonicalRef(ref: string): string {
    const parsed = parseMotionRef(ref);
    if (parsed !== null) {
      if (!this.theCase.motions.some((m) => m.motion.id === parsed.id && m.motion.revision === parsed.revision)) {
        throw new GovernChainError('UNKNOWN_REFERENCE', `no motion "${ref}" in case ${this.theCase.dir}`, { ref, known: this.refs() });
      }
      return ref;
    }
    const revisions = this.theCase.motions.filter((m) => m.motion.id === ref).map((m) => m.motion.revision);
    if (revisions.length === 0) {
      throw new GovernChainError('UNKNOWN_REFERENCE', `no motion "${ref}" in case ${this.theCase.dir}`, { ref, known: this.refs() });
    }
    return `${ref}@${Math.max(...revisions)}`;
  }

  resolve(ref: string): ResolvedMotion {
    const canonical = this.canonicalRef(ref);
    const cached = this.cache.get(canonical);
    if (cached !== undefined) return cached;
    const entry = this.theCase.motions.find((m) => motionRef(m.motion) === canonical) as CaseMotion;
    const snapshot: Snapshot = readSnapshotFile(entry.snapshotPath);
    const context = {
      polity: this.theCase.polity,
      pinnedEvaluator: entry.pin,
      ...(this.options.observedAt === undefined ? {} : { observedAt: this.options.observedAt }),
    };
    const record: DerivedRecord = deriveRecord(snapshot, entry.motion, entry.selection, context);
    const explanation: Explanation = explainRecord(record, snapshot);
    const resolved: ResolvedMotion = Object.freeze({ motion: entry.motion, snapshot, record, explanation });
    this.cache.set(canonical, resolved);
    return resolved;
  }

  explain(ref: string): Explanation {
    return this.resolve(ref).explanation;
  }

  diff(a: string, b: string): Diff {
    return diffResolved(this.resolve(a), this.resolve(b));
  }
}

export function loadCase(dir: string, options: RegistryOptions = {}): Registry {
  return new Registry(readCase(dir), options);
}
