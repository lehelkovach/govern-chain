/**
 * Typed errors. Every failure in this codebase is a `GovernChainError` with a
 * stable `code`, so callers (and tests) can branch on the code rather than on
 * message text.
 */

export type ErrorCode =
  // R0 prototypes
  | 'PROTOTYPE_AMBIGUOUS'
  | 'PROTOTYPE_NONE'
  | 'PROTOTYPE_INVALID'
  // fixture adapter
  | 'FIXTURE_INVALID_SCHEMA'
  | 'FIXTURE_DANGLING_REFERENCE'
  | 'FIXTURE_DUPLICATE_ID'
  | 'FIXTURE_COMMIT_MISMATCH'
  // R1
  | 'MOTION_CLAIM_NOT_FOUND'
  | 'MOTION_CLAIM_AMBIGUOUS'
  | 'ARGUMENT_NOT_FOUND'
  | 'ARGUMENT_NOT_TARGETING_MOTION'
  | 'EVALUATOR_MISMATCH'
  | 'SELECTION_LABEL_MISMATCH'
  | 'SNAPSHOT_MISMATCH'
  | 'COMMIT_MISMATCH'
  // registry / CLI
  | 'UNKNOWN_REFERENCE'
  | 'USAGE';

export class GovernChainError extends Error {
  readonly code: ErrorCode;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: ErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'GovernChainError';
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

export function isGovernChainError(err: unknown, code?: ErrorCode): err is GovernChainError {
  if (!(err instanceof GovernChainError)) return false;
  return code === undefined || err.code === code;
}
