# GovernChain implementation handoff

Start on dev. Read AGENTS.md and [DEV-LADDER](DEV-LADDER.md). The scope of the first implementation PR is R0–R2 only. Keep the illustrative tally below in documentation. No R3–R7 work until the author resolves each dependency in §3 of the ladder.

## Status, 23 December 2026

The first PR is implemented on `dev` in strict TypeScript (ESM, Node ≥ 22, zero runtime dependencies, `typescript` as the only dev dependency, pinned). `npm test` runs 54 tests with Node's built-in runner; `npm run demo -- explain meeting-day` and `npm run demo -- diff meeting-day@1 meeting-day@2` print the checked-in example, and `--json` prints the golden JSON under `examples/golden/`, which the CLI is tested against byte for byte.

TruthApp and KnowShowGo were not installed in the checkout, so step 1 fell to its fallback: `src/adapters/fixture/` is a strict reader for a TruthApp-shaped snapshot and is labelled as a stand-in in its module doc. No import paths from those repositories are pinned yet; the adapter boundary (`readSnapshot` → `Snapshot`) is where they will plug in, and R1/R2 consume only that boundary. Labels are read as reported and bound by a content commit (SHA-256 over the canonical graph), never recomputed here. The fixture revisions `meeting-day@1` and `meeting-day@2` are pinned by commit in `examples/meeting-day/case.json`.

Delivered: R0 prototypes with structural matching and typed ambiguity errors and no enrollment data; R1 `deriveRecord` with the existence, targeting, label and evaluator-pin checks, every alternative and the selection source recorded, contested / defeated / unselected flags, `status=advisory` always, deterministic body with observation time outside it; R2 `explain` and `diff` with cycle detection, unresolved dependencies, and a staging-blocked flag on missing evidence. The tests cover a support, a rebuttal, an undercut, two kinds of cycle, a missing argument, an altered evaluator version (rejected against the pin; flagged by diff when unpinned), reordered input, repeated runs, deletion of a referenced claim (rejected at three layers), and prototype ambiguity.

Not done, by rule: nothing from R3 up, no staging state machine, no admission store, no HumanKey or KeyChain client, and the Python tally below stays documentation. Rollback: revert the implementation commits; the design documents are unaffected.

## First PR • produce a reasoned record without taking a vote

1. Inspect [TruthApp](https://github.com/lehelkovach/truth-app) fixtures and evaluator exports and [KnowShowGo](https://github.com/lehelkovach/knowshowgo) prototype registration. Pin source revisions and record the actual supported import paths. Reuse those evaluators and prototype matching. If uninstalled, implement a strict fixture adapter and label it as such.
2. R0. Define prototypes for Polity(id, charterRef), Franchise(id, polity, policyRef), Motion(id, revision, polity, text, requestedEffect), Deliberation(commit, evaluatorId, evaluatorVersion, argumentRefs), Decision(id, motionRef, charterRef, deliberationRef, selectedArgumentRef, status, dissentRefs). Store immutable references. Resolve exactly one compatible prototype or return a typed error. Keep enrollment data out of this graph.
3. R1. Implement deriveRecord(snapshot, motion, selectedArgumentRef). Check that the supplied argument exists, targets this motion and has the reported label under the pinned evaluator. Record all alternatives and the source of selection. A contested or defeated selection must be flagged. No selection means unresolved. Emit status=advisory in every case. Never synthesize legal authority or discard a minority argument.
4. R2. Implement explain(id) and diff(a,b). Walk premises, evidence, grounding choices, support and attack edges with cycle detection. Show unresolved dependencies and what changed between revisions. Missing referenced evidence produces an incomplete explanation and blocks staging.
5. Deliver a local CLI and one checked-in example, plus golden JSON and plain-text output. Proposed commands are `npm test`, `npm run demo -- explain meeting-day` and `npm run demo -- diff meeting-day@1 meeting-day@2` if the sibling TypeScript stack is adopted. Add these scripts in the implementation PR. They are not present today.

Test a support, rebuttal, undercut, cycle, missing argument, altered evaluator version and reordered input. Repeated runs with the same pinned inputs must yield identical substantive records. Separate observation timestamps from the deterministic body. Verify deletion of a referenced claim cannot silently change the record.

## Later integration design • blocked

Draft → deliberation → frozen → open → closed → staged → active. Also allow withdrawn before opening, invalidated on a defective process, challenged before activation and superseded after a compensating revision. Only a named authority under the charter resolves a challenge. Keep state transitions append-only and use an expected revision guard. A later appeal creates a new event. Reopening requires a new motion revision.

For the toy example only, roster A/B/C has three unique active slots. Quorum is two thirds of eligible slots, abstention counts towards turnout, strict majority of decisive votes carries. A tie or no decisive votes fails. A challenge pauses activation independently. The following Python 3 example is an executable explanation of one possible policy. It has no identity or enforcement layer.

```python
def simulate(roster, rows):
    eligible = set(roster)
    if not eligible or len(eligible) != len(roster):
        raise ValueError("bad roster")
    seen = set()
    yes = no = 0
    for slot, choice in rows:
        if slot not in eligible or slot in seen:
            raise ValueError("invalid slot")
        if choice not in ("yes", "no", "abstain"):
            raise ValueError("invalid choice")
        seen.add(slot)
        yes += choice == "yes"
        no += choice == "no"
    if 3 * len(seen) < 2 * len(eligible):
        return "no quorum"
    return "carried" if yes > no else "failed"

roster = ["member-a", "member-b", "member-c"]
b = ("member-b", "yes")
assert simulate(roster, [b]) == "no quorum"
assert simulate(roster, [b, ("member-a", "no")]) == "failed"
assert simulate(roster, [b, ("member-a", "yes")]) == "carried"
assert simulate(roster, [(x, "abstain") for x in roster]) == "failed"
for bad in [[b, b], [("outsider", "yes")], [("member-a", "maybe")]]:
    try:
        simulate(roster, bad)
    except ValueError:
        continue
    raise AssertionError(bad)
```

Later test a member who loses a phone and recovers after voting. The new credential must resolve to the same eligibility slot. No second effect is permitted. For a fork copy licensed public rule revisions, parent pointer and public explanations only. Begin with an empty member list and no inherited mandates. Block asset migration until a separately approved settlement exists.

## Cross-repository handoff

[Contract and test cases](https://github.com/lehelkovach/key-chain-network/blob/741eee771a89d28a665d9941d0d3a0f1b06b6082/docs/INTEGRATION-PROFILE.md) · [HumanKey](https://github.com/lehelkovach/human-key-core/blob/b32a49d5af1538600d44f54417011c709abbef18/docs/SOVEREIGNTY-WHITEPAPER.md) · [KeyChain](https://github.com/lehelkovach/key-chain-network/blob/443b6bc681ccf5e77d5ed6251c879ee17c23006b/docs/SOVEREIGNTY-WHITEPAPER.md)

Use the pinned design snapshots above for context. Read [this project's white paper](SOVEREIGNTY-WHITEPAPER.md) and use the current checkout for implementation. Start with a failing fixture, make the smallest change that passes, then add denial cases. Keep fixture credentials synthetic and record any incompatible interfaces. Report the exact base commit, changed files, commands and results, remaining assumptions and rollback instructions in each implementation PR. A passing simulation is insufficient for production voting.
