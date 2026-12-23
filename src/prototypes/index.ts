/**
 * R0 — GovernChain vocabulary.
 *
 * Five prototypes, defined as *shapes to be matched*, never as hard classes:
 * Polity, Franchise, Motion, Deliberation, Decision. This mirrors how
 * KnowShowGo seeds Logic IR primitives: an object is a Polity because it
 * carries the Polity slots, not because something stamped a type on it.
 *
 * Every constructor validates, freezes and returns an immutable value. Every
 * cross-object link is an opaque string reference (`charterRef`,
 * `motionRef`, ...), resolved elsewhere. Nothing here holds a pointer to a
 * live object.
 *
 * Enrollment data stays out of this graph. A Franchise names a *policy*, not
 * a roster: no member names, subjects, credentials or receipts appear in any
 * prototype, and the constructors reject objects that carry such slots.
 * Standing, admission and controller evidence belong to the admission store,
 * HumanKey and KeyChain (see docs/SOVEREIGNTY-WHITEPAPER.md and the
 * key-chain-network INTEGRATION-PROFILE); they are R3+ and not modelled here.
 */
import { GovernChainError } from '../core/errors.js';
import { deepFreeze } from '../core/canonical.js';

// ---------------------------------------------------------------------------
// Prototype values
// ---------------------------------------------------------------------------

export interface Polity {
  readonly id: string;
  readonly charterRef: string;
}

export interface Franchise {
  readonly id: string;
  /** Polity id. */
  readonly polity: string;
  /** Reference to the franchise *policy* (who may participate), never a roster. */
  readonly policyRef: string;
}

export interface Motion {
  readonly id: string;
  /** Positive integer. `${id}@${revision}` is the motion reference. */
  readonly revision: number;
  /** Polity id. */
  readonly polity: string;
  /** Exact proposition text. Matched exactly against a claim in the deliberation snapshot. */
  readonly text: string;
  /** What the motion asks the polity to do if it carries. Descriptive only at R0–R2. */
  readonly requestedEffect: string;
}

export interface Deliberation {
  /** Content hash of the evaluated argument graph (TruthApp commit). */
  readonly commit: string;
  readonly evaluatorId: string;
  readonly evaluatorVersion: string;
  /** All argument ids that target the motion, sorted. Minority arguments included. */
  readonly argumentRefs: readonly string[];
}

/**
 * The only status R1 may emit. Binding statuses (frozen, open, closed,
 * staged, active, ...) belong to R3+ and are blocked on P1–P7.
 */
export type DecisionStatus = 'advisory';

export interface Decision {
  readonly id: string;
  readonly motionRef: string;
  readonly charterRef: string;
  readonly deliberationRef: string;
  /** `null` when no argument was selected: the record is unresolved. */
  readonly selectedArgumentRef: string | null;
  readonly status: DecisionStatus;
  /** Every argument targeting the motion other than the selected one, sorted. Never pruned by label. */
  readonly dissentRefs: readonly string[];
}

// ---------------------------------------------------------------------------
// Prototype descriptors (the shapes used for matching)
// ---------------------------------------------------------------------------

export type SlotType = 'string' | 'positive-integer' | 'string-array' | 'string-or-null' | 'advisory-status';

export interface PrototypeDescriptor {
  readonly name: PrototypeName;
  readonly slots: Readonly<Record<string, SlotType>>;
}

export type PrototypeName = 'Polity' | 'Franchise' | 'Motion' | 'Deliberation' | 'Decision';

export const PROTOTYPES: readonly PrototypeDescriptor[] = deepFreeze([
  { name: 'Polity', slots: { id: 'string', charterRef: 'string' } },
  { name: 'Franchise', slots: { id: 'string', polity: 'string', policyRef: 'string' } },
  {
    name: 'Motion',
    slots: { id: 'string', revision: 'positive-integer', polity: 'string', text: 'string', requestedEffect: 'string' },
  },
  {
    name: 'Deliberation',
    slots: { commit: 'string', evaluatorId: 'string', evaluatorVersion: 'string', argumentRefs: 'string-array' },
  },
  {
    name: 'Decision',
    slots: {
      id: 'string',
      motionRef: 'string',
      charterRef: 'string',
      deliberationRef: 'string',
      selectedArgumentRef: 'string-or-null',
      status: 'advisory-status',
      dissentRefs: 'string-array',
    },
  },
] as PrototypeDescriptor[]);

/**
 * Slot names that would carry enrollment data into the governance graph.
 * Any object presenting one of these is rejected by the constructors.
 */
export const ENROLLMENT_SLOTS: readonly string[] = deepFreeze([
  'member',
  'members',
  'memberName',
  'name',
  'roster',
  'subject',
  'subjects',
  'credential',
  'credentials',
  'passkey',
  'receipt',
  'receipts',
  'grant',
  'email',
  'eligibilitySlot',
]);

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

export type MatchResult =
  | { readonly ok: true; readonly prototype: PrototypeName }
  | {
      readonly ok: false;
      readonly code: 'PROTOTYPE_AMBIGUOUS';
      readonly candidates: readonly PrototypeName[];
    }
  | {
      readonly ok: false;
      readonly code: 'PROTOTYPE_NONE';
      /** Per prototype, the first slot that failed to match. */
      readonly reasons: Readonly<Record<PrototypeName, string>>;
    };

function slotAccepts(type: SlotType, value: unknown): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string' && value.length > 0;
    case 'positive-integer':
      return typeof value === 'number' && Number.isInteger(value) && value > 0;
    case 'string-array':
      return Array.isArray(value) && value.every((v) => typeof v === 'string' && v.length > 0);
    case 'string-or-null':
      return value === null || (typeof value === 'string' && value.length > 0);
    case 'advisory-status':
      return value === 'advisory';
  }
}

function firstSlotFailure(descriptor: PrototypeDescriptor, obj: Record<string, unknown>): string | null {
  for (const [slot, type] of Object.entries(descriptor.slots)) {
    if (!(slot in obj)) return `missing slot "${slot}"`;
    if (!slotAccepts(type, obj[slot])) return `slot "${slot}" is not ${type}`;
  }
  return null;
}

function subsumes(wider: PrototypeDescriptor, narrower: PrototypeDescriptor): boolean {
  const w = Object.keys(wider.slots);
  const n = Object.keys(narrower.slots);
  return w.length > n.length && n.every((slot) => slot in wider.slots);
}

/**
 * Resolve exactly one compatible prototype by structural match.
 *
 * An object is compatible with a prototype when every slot of the prototype
 * is present with an acceptable value. Extra slots do not disqualify (this is
 * matching, not typing). When several prototypes are compatible, the most
 * specific wins: a candidate whose slots are a strict subset of another
 * candidate's slots is dropped (a Decision carries `id` and `charterRef`, so
 * it is also Polity-shaped, but it is a Decision). What remains after that is
 * genuine ambiguity — two prototypes neither of which contains the other, as
 * with an object that carries both Polity and Franchise slots — and it is
 * reported, never silently resolved.
 */
export function matchPrototype(obj: unknown, registry: readonly PrototypeDescriptor[] = PROTOTYPES): MatchResult {
  const reasons: Partial<Record<PrototypeName, string>> = {};
  let candidates: PrototypeName[] = [];
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    for (const d of registry) reasons[d.name] = 'not a plain object';
    return { ok: false, code: 'PROTOTYPE_NONE', reasons: reasons as Record<PrototypeName, string> };
  }
  const record = obj as Record<string, unknown>;
  for (const d of registry) {
    const failure = firstSlotFailure(d, record);
    if (failure === null) candidates.push(d.name);
    else reasons[d.name] = failure;
  }
  if (candidates.length > 1) {
    const byName = new Map(registry.map((d) => [d.name, d] as const));
    candidates = candidates.filter((name) => {
      const self = byName.get(name) as PrototypeDescriptor;
      const subsumedBy = candidates.find((other) => other !== name && subsumes(byName.get(other) as PrototypeDescriptor, self));
      if (subsumedBy !== undefined) reasons[name] = `subsumed by ${subsumedBy}`;
      return subsumedBy === undefined;
    });
  }
  if (candidates.length === 1) return { ok: true, prototype: candidates[0] as PrototypeName };
  if (candidates.length > 1) return { ok: false, code: 'PROTOTYPE_AMBIGUOUS', candidates: deepFreeze(candidates) };
  return { ok: false, code: 'PROTOTYPE_NONE', reasons: deepFreeze(reasons as Record<PrototypeName, string>) };
}

/** Like `matchPrototype` but throws a `GovernChainError` on failure. */
export function requirePrototype(obj: unknown, expected?: PrototypeName): PrototypeName {
  const result = matchPrototype(obj);
  if (!result.ok) {
    if (result.code === 'PROTOTYPE_AMBIGUOUS') {
      throw new GovernChainError('PROTOTYPE_AMBIGUOUS', `object matches ${result.candidates.join(', ')}`, {
        candidates: result.candidates,
      });
    }
    throw new GovernChainError('PROTOTYPE_NONE', 'object matches no prototype', { reasons: result.reasons });
  }
  if (expected !== undefined && result.prototype !== expected) {
    throw new GovernChainError('PROTOTYPE_INVALID', `expected ${expected}, object matches ${result.prototype}`, {
      expected,
      actual: result.prototype,
    });
  }
  return result.prototype;
}

// ---------------------------------------------------------------------------
// Constructors: validate exactly, reject enrollment data, freeze.
// ---------------------------------------------------------------------------

function construct<T extends object>(name: PrototypeName, input: object): T {
  const descriptor = PROTOTYPES.find((d) => d.name === name) as PrototypeDescriptor;
  const record = input as Record<string, unknown>;
  const enrollment = Object.keys(record).filter((k) => ENROLLMENT_SLOTS.includes(k));
  if (enrollment.length > 0) {
    throw new GovernChainError('PROTOTYPE_INVALID', `${name} must not carry enrollment data (${enrollment.join(', ')})`, {
      prototype: name,
      slots: enrollment,
    });
  }
  const unknown = Object.keys(record).filter((k) => !(k in descriptor.slots));
  if (unknown.length > 0) {
    throw new GovernChainError('PROTOTYPE_INVALID', `${name} has unknown slots (${unknown.join(', ')})`, {
      prototype: name,
      slots: unknown,
    });
  }
  const failure = firstSlotFailure(descriptor, record);
  if (failure !== null) {
    throw new GovernChainError('PROTOTYPE_INVALID', `${name}: ${failure}`, { prototype: name });
  }
  const out: Record<string, unknown> = {};
  for (const slot of Object.keys(descriptor.slots)) {
    const v = record[slot];
    out[slot] = Array.isArray(v) ? [...v] : v;
  }
  return deepFreeze(out) as T;
}

export function polity(input: Polity): Polity {
  return construct<Polity>('Polity', input);
}

export function franchise(input: Franchise): Franchise {
  return construct<Franchise>('Franchise', input);
}

export function motion(input: Motion): Motion {
  return construct<Motion>('Motion', input);
}

export function deliberation(input: Deliberation): Deliberation {
  const value = construct<Deliberation>('Deliberation', input);
  const sorted = [...value.argumentRefs].sort();
  if (sorted.some((v, i) => v !== value.argumentRefs[i]) || new Set(sorted).size !== sorted.length) {
    throw new GovernChainError('PROTOTYPE_INVALID', 'Deliberation.argumentRefs must be sorted and unique', {
      prototype: 'Deliberation',
    });
  }
  return value;
}

export function decision(input: Decision): Decision {
  const value = construct<Decision>('Decision', input);
  const sorted = [...value.dissentRefs].sort();
  if (sorted.some((v, i) => v !== value.dissentRefs[i]) || new Set(sorted).size !== sorted.length) {
    throw new GovernChainError('PROTOTYPE_INVALID', 'Decision.dissentRefs must be sorted and unique', {
      prototype: 'Decision',
    });
  }
  if (value.selectedArgumentRef !== null && value.dissentRefs.includes(value.selectedArgumentRef)) {
    throw new GovernChainError('PROTOTYPE_INVALID', 'Decision.selectedArgumentRef must not also appear in dissentRefs', {
      prototype: 'Decision',
    });
  }
  return value;
}

/** `${id}@${revision}` */
export function motionRef(m: Pick<Motion, 'id' | 'revision'>): string {
  return `${m.id}@${m.revision}`;
}

/** Parse `id@revision`; returns null when the string is not a motion reference. */
export function parseMotionRef(ref: string): { id: string; revision: number } | null {
  const at = ref.lastIndexOf('@');
  if (at <= 0 || at === ref.length - 1) return null;
  const id = ref.slice(0, at);
  const revision = Number(ref.slice(at + 1));
  if (!Number.isInteger(revision) || revision <= 0) return null;
  return { id, revision };
}
