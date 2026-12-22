# M8.6 alignment review

This historical review predates the [M8.7 fixes and remaining limits](results/m87.md).

The router should make a fast local prediction before generation. One eligible model is enough. A second model is useful only when it improves the decision or recovers a failed attempt. No judge call is required. This record updates the [original gap analysis](m9-review.md).

## What runs now

| Area | Decision | Current behavior and evidence |
| --- | --- | --- |
| Discovery and profiles | Keep and repair | Schema 11 keys cached snapshots by endpoint and model. Live hardware and settings still determine the fingerprint. Separate aliases keep separate bindings. An ambiguous listing requires a name. Shared listings ignore endpoint-wide generation properties. A cached identity alone cannot validate a revision. |
| Request scoring | Keep as baseline | Task rules, local probes, measured timings, checked production outcomes and task-specific thresholds drive selection. Stable model IDs break otherwise equal endpoint ties. No auxiliary inference runs to rank candidates. Structured local load checks can still require HTTP. |
| Capacity | Replace the inconsistent output allowance | The planner and gateway use the same output budget. Recheck identity and capacity before dispatch, including recovery. The estimate counts UTF-8 input bytes, message overhead and tool data. The 4096 unknown-window limit is a routing heuristic. Templates, provider overhead and tokenizers can still cause a provider rejection. The router does not trim the input. |
| Outcome evidence | Separate by role | Only first attempts inform primary accuracy, recent timings and failure gates. Recovery grades are queryable by ordinal. Route duration still includes both attempts. Unknown outcomes do not earn verified credit. Existing grades are read with the new filter without rewriting history. |
| Recovery | Extend cautiously | Keep local-to-local and local-to-cloud paths. After electing cloud for a checkable single-turn request, allow one free local recovery with quality at least 0.8, positive ETA, no recent retryable primary failures and sufficient time. Interactive recovery normally allows at most the larger of twice cloud ETA and cloud ETA plus five seconds. A configured target or deadline must cover both estimates. No reverse retry for streams, tools, sessions, disabled trials, refusals or open-ended output. |
| Accounts | Isolate | The embedded gateway accepts trusted connections keyed by exact remote origin. Shared subscription groups share a cooldown and daily allowance. Separate groups have independent reservations under the same configured daily limit. A lone token cannot span several private origins. Direct OpenAI remains separate. The CLI still exposes one remote connection. |
| M4 and M8 | Keep narrowly scoped | Retain gated replay for supported checked workloads. Summary approvals are scoped to local fingerprint, remote fingerprint and slice. The production allowlist remains empty. Semantic shadow decisions, phrase checks and creative compliance do not certify correctness. A semantic judge remains optional research. |

## Reassessment against the eight recommendations

Passing an earlier milestone establishes its original contract. The expanded adaptive routing requirements need separate acceptance tests.

| Milestone | Assessment | What still needs proof or implementation |
| --- | --- | --- |
| M1 gateway | Partial generalization | Preserve admission and the two-attempt limit. Use recovery-specific reliability when ranking alternatives. Cloud-to-cloud reservation is still absent. |
| M2 evaluation | Partial | The [analyzer](../src/plan.ts) assigns difficulty and need separately. [Profiles](../src/profile.ts) use family results when an exact band is missing. Verify that easier examples cannot qualify harder tasks by themselves. |
| M3 continuity | Preserved | Keep session privacy, stream integrity and tool replay restrictions. Complete live streaming and tool checks across engines, including Ollama. |
| M4 history | Partial | [Policy promotion](../src/learning.ts) requires a supported template and exactly two candidates. The [gateway](../src/router.ts) skips that path when subscription candidates exist. Ordinary timing and verified outcome updates still work. |
| M5 routing | Partial | Quality floors, time estimates and cold trials remain separate rules. Compare the unified scorer against the baseline on unfamiliar slow and inaccurate deployments, including tail latency. |
| M6 providers | Partial | The gateway can separate remote origins. The CLI has one remote slot and the [scheduler](../src/server.ts) evaluates the primary local model. Test multiple accounts, provider parity and fair scheduling. |
| M7 validation | Supporting role implemented | Exact checks produce evidence. Format compliance alone leaves correctness unknown. Measure policy learning on independent time-separated examples. |
| M8 semantics | Mostly aligned | The local shadow descriptor runs automatically. Extra screening is optional and no production override is approved. Independent semantic grades are needed only before promoting a semantic policy. |

### Reproduced gaps to fix before changing the scorer

1. **Recovery reliability.** In a fresh in-memory ledger, record 20 failed requests for the checked arithmetic prompt “Calculate 21 - 12. Integer only.” Each has a cloud error and an invalid local recovery. Use a new cloud primary with quality 0.95 and ETA 0.5 seconds and the same free local model with quality 0.8 and ETA 1 second. The ledger returns 0 passes in 20 recovery samples, yet the planner still selects that local recovery. Add a regression requiring suppression or replacement of the failing recovery while keeping primary grades unchanged. Test expiry and recovery after new evidence.
2. **Generation settings.** With identical origin, model and metadata, changing the configured output cap from 16 to 4096 returns the same fingerprint. Record the generation contract separately from stable model identity. Test that truncations under one cap cannot depress confidence under a different cap and that returning to a compatible configuration restores its evidence.
3. **Score consistency.** “Write a poem” and “Prove the Riemann hypothesis” both receive text difficulty 1. The latter receives hard need, which protects some decisions. Test that capability comparisons and history use the same difficulty definition as request scoring.

These probes were run offline. The 58 existing focused tests across alignment, M3, M5, M6, M7 and summary release passed. They do not assert the new acceptance conditions above.

## Remaining work before adaptive scoring

1. Start [M9.0](scoring-data.md) from schema 11. Capture versioned candidate features, exclusions, score components, role and label provenance. Verify replay, erasure and retention before learning from this data. Historical rows lack complete counterfactuals.
2. Keep the baseline active while testing shared difficulty scales, calibrated margins and drift on independent workloads. A future small scorer must be replaceable and must abstain on unsupported inputs. A score cannot authorize an endpoint or override a hard limit.
3. Extend the registry to independent accounts at one origin, atomic two-cloud reservations and cloud-to-cloud recovery. Move slot polling off the critical path and schedule background probes fairly across devices. Validate provider-specific token accounting, switching latency and 1–64 candidate overhead.
4. Recheck changed decisions against independent outcomes before activation. Simulated routing traces show which model ran. They cannot establish real-world correctness or GPU speed.

## Reproduction

Run npm test, npm run test:report, npm run test:unfamiliar, npm run test:semantic and npm run test:mixed -- 2000 8601. See [alignment regressions](../tests/alignment.test.ts), [disk migration](../tests/persistence.test.ts) and [approval isolation](../tests/summary-release.test.ts). The tests use loopback providers. No subscription or external judge is needed.
