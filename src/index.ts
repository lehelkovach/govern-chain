/** Public surface of GovernChain R0–R2. */
export * from './core/errors.js';
export { canonicalJson, sha256Hex, derivedId, deepFreeze } from './core/canonical.js';
export * from './prototypes/index.js';
export * from './adapters/fixture/index.js';
export * from './record/deriveRecord.js';
export * from './explain/explain.js';
export * from './explain/diff.js';
export * from './registry.js';
export * from './render.js';
