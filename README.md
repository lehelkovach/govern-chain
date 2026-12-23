# govern-chain

**Start here for the cyber-sovereignty design** · [White paper](docs/SOVEREIGNTY-WHITEPAPER.md) · [Coding agent handoff](docs/BUILD-HANDOFF.md) · [Shared test profile](https://github.com/lehelkovach/key-chain-network/blob/741eee771a89d28a665d9941d0d3a0f1b06b6082/docs/INTEGRATION-PROFILE.md)

These are proposals and acceptance criteria. The handoff's first PR (R0–R2) is
implemented here against a fixture adapter; everything from R3 up remains design.

**GovernChain** is a design for decentralized governance: turning an evaluated
argument graph plus a set of admitted members into a binding decision that
carries its reason.

This repository holds the design record and the first rungs of the
implementation. See [Status](#status) for exactly what runs.

## Documents

| Document | What it covers |
| --- | --- |
| [`docs/DEV-LADDER.md`](docs/DEV-LADDER.md) | The ladder. R0–R2 are implemented; R3–R7 are blocked on the seven questions in §3 |
| [`docs/BUILD-HANDOFF.md`](docs/BUILD-HANDOFF.md) | The implementation spec for the first PR, with a dated status paragraph |
| [`docs/SOVEREIGNTY-WHITEPAPER.md`](docs/SOVEREIGNTY-WHITEPAPER.md) | The constitutional case and the seven author's choices |
| [`AGENTS.md`](AGENTS.md) | Branch model, rules, language and test command for anyone — human or agent — working here |
| [`src/`](src/) | R0 prototypes, fixture adapter, R1 `deriveRecord`, R2 `explain` / `diff`, CLI |
| [`examples/meeting-day/`](examples/meeting-day/) | The checked-in case: one motion at two revisions, with pinned snapshots |
| [`examples/golden/`](examples/golden/) | Plain-text and JSON outputs the CLI is tested against byte for byte |

## Why this is not a blank page

The substrates governance needs already exist or are specified, in sibling
repositories. Who did what is split deliberately (see the
[white paper](docs/SOVEREIGNTY-WHITEPAPER.md) and the shared
[integration profile](https://github.com/lehelkovach/key-chain-network/blob/741eee771a89d28a665d9941d0d3a0f1b06b6082/docs/INTEGRATION-PROFILE.md)):

| Need | Substrate | State |
| --- | --- | --- |
| Evidence that a present person controlled *this* action | [`human-key-core`](https://github.com/lehelkovach/human-key-core) — a user-verified passkey assertion over the exact action, issued as a **ControllerReceipt**; consent-gated, revocable, rebindable | design only |
| Standing: who is admitted and eligible in a polity | GovernChain's own **admission store** (franchise snapshot, eligibility slots, suspensions). R3+, blocked on P1 | not built |
| Short-lived authority for exactly one action | [`key-chain-network`](https://github.com/lehelkovach/key-chain-network) — verifies the receipt and the standing check and issues a **Grant** bound to the action digest, audience and time window | design only |
| Personhood / uniqueness of persons, if a franchise policy requires it | An external, optional provider behind an adapter. **Not claimed by HumanKey**, not assumed by GovernChain | open (P1) |
| How disagreement is adjudicated without an authority | [`truth-app`](https://github.com/lehelkovach/truth-app) — grounded argumentation over SUPPORTS / REBUTS / UNDERCUTS, premise support, deterministic evaluators | working |
| The durable, provenance-bearing record | [`knowshowgo`](https://github.com/lehelkovach/knowshowgo) — immutable assertions, revisions, Logic IR with canonical hashing | working |

GovernChain composes them. It is not a fourth stack, and it keeps no second
claim store and no parallel identity model.

## What only the political philosophy settles

The ladder's §3 lists seven questions — standing, whether reputation may weight
a vote, what a constitutional overlay constrains, what legitimacy means, whether
a polity may be forked, what is non-delegable to an AI, and what a defeated
minority position is owed. Each is a fork where the engineering follows the
politics. They are left open rather than guessed.

## Status

**Implemented (R0–R2), 23 December 2026**, in strict TypeScript with zero
runtime dependencies. `npm test` runs 54 tests; `npm run demo -- explain
meeting-day` and `npm run demo -- diff meeting-day@1 meeting-day@2` print the
checked-in example.

- **R0 vocabulary** — Polity, Franchise, Motion, Deliberation, Decision as
  matchable, frozen prototypes; `matchPrototype` resolves exactly one or
  returns a typed ambiguity / no-match error. No enrollment data in the graph.
- **Fixture adapter** — a strict reader for a TruthApp-*shaped* snapshot
  (labels, edges, premises, grounding, evaluator, commit hash). TruthApp and
  KnowShowGo are not installed in this checkout, so this is a labelled
  stand-in, not an integration; labels are read, never recomputed.
- **R1 `deriveRecord`** — an advisory Decision pinned to commit and evaluator,
  with every alternative and the selection source recorded; contested,
  defeated and unselected cases flagged; deterministic body, timestamps
  outside it.
- **R2 `explain` / `diff`** — provenance walk with cycle detection, unresolved
  dependencies listed, missing evidence marks the explanation incomplete and
  sets a staging-blocked flag; diff between motion revisions.

**Blocked, unchanged:** R3 franchise, R4 voting, R5 constitutional overlay, R6
amendment, R7 exit, each on the question in the ladder's §3 that it names.
The illustrative tally in the handoff stays documentation. Nothing here
binds anyone: every record is `status: advisory`.
