# M9 pre-implementation review

See [M8.8 validation](results/m88.md) for current runtime behavior, regression checks and remaining work.

**Conclusion** The product direction is coherent. Proceed with the [history contract](scoring-data.md) and [multi-deployment design](adaptive-scoring.md) in shadow mode. Production changes still need evidence. The review reran TypeScript checks and all 218 offline tests successfully. These establish a baseline for M8. No new live comparison was performed.

## Fixed product requirements

- A single eligible model remains usable. Additional models, training, downloads, external judges and new credentials are optional.
- Normal scoring is local, bounded and provider-free. No second inference solely to decide or grade a normal request. Explicit background evaluation and a justified recovery are separate activities.
- Privacy, context, authorization, verification, budget and deadlines override predictions. Stronger local models can qualify for more work. A weaker replacement inherits no confidence.
- Reliability is scoped to the task and deployment. A learned score cannot confer permission. Existing [M8 release requirements](results/m8-release.md) still apply to semantic overrides.

## Findings and tests required before switching routing

| Priority | Observed implementation | Required change and acceptance test |
|---|---|---|
| P0 | [Ledger](../src/ledger.ts) snapshots use origin as the primary key. [Profile binding](../src/profile.ts) also indexes an endpoint independently of model ID. | Store connection, slot and deployment revisions separately. Register A and B at the same origin, restart during discovery failure, replace A, then restore it. B must retain its own context, trust and timings. |
| P0 | [Gateway](../src/router.ts) uses a shared private remote token and cooldown. Subscription reservations count calls by day. | Bind secrets and quotas to explicit groups. Test two accounts and two models sharing an account. A throttle must affect only the correct group. Reserve both slots for same-account recovery and prevent credential crossover. |
| P0 | [Planner](../src/plan.ts) accepts unknown context and uses a byte estimate with a fixed 512 allowance. The [compatible adapter](../src/adapter.ts), [native provider](../src/providers.ts) and [direct cloud adapter](../src/cloud.ts) enforce different output caps. | Share one provider-specific request budget between admission and serialization. Separate predicted generation length from the enforced maximum. Test exact fit, one token over, unknown context, Unicode, tool schemas and a fallback with a different tokenizer. Never silently truncate. |
| P0 | [Ledger evidence](../src/ledger.ts) counts verified and invalid attempts across ordinals. A success after fallback can influence primary estimates. | Attribute the grade to its actual attempt and role. Test local failure followed by cloud success. Require one primary failure, one conditional recovery success and one route completion. Reverse the direction and repeat. |
| P0 | [Planning](../src/plan.ts) creates alternatives only after a local primary. [Summary approval](../src/summary-release.ts) binds one pair and the active index scopes by local deployment and slice. | Test all four recovery directions. Include a third unrelated model and verify it cannot activate, suspend or inherit another pair's release. Keep at most two attempts. |
| P1 | [Gateway](../src/router.ts) polls structured local slots during request processing. [Server](../src/server.ts) points the evaluation scheduler at a single primary local model. | Use age-bounded shared resource snapshots for ranking. Revalidate the chosen route at dispatch. Compare 1–64 candidates, stalled endpoints, shared-GPU switching and evaluation starvation. Measure total routing overhead as well as numeric scoring. |
| P1 | Schema 10 retains selected decision details but lacks a full versioned candidate history. Existing forgetting clears selected learning keys and timings. | Implement capture completeness, explicit retention and deletion lineage. Test corrected labels, interrupted writes, restarts, replay after erasure, and retained billing totals. Do not claim exact replay of legacy records. |
| P1 | The [M8 screen](results/m8-shadow.md) found all expected phrases on both engines. The [creative evaluation](results/m8-release.md) measures compliance only. | Keep semantic success unknown. Test a fluent falsehood that contains every required phrase. Require independently graded changed routes before reducing semantic margins. |

## Score semantics to freeze

A capability point denotes a location on a versioned difficulty ladder for one dimension. Fit a reliability curve on independent source groups. Estimate capability at a declared reliability target, then apply uncertainty exactly once. Never combine this definition with a formula that assumes equal capability and difficulty means 50% success. A missing bound is an abstention. Hard permission and capacity failures have no numeric trade-off.

Use a common task descriptor for all candidates. Compare scores within the same dimension, ladder version and reliability target. Use measured joint-task evidence for combinations. Preserve separate operational, correctness and uncertainty estimates. When evidence is scarce use static priors for ranking and screening, with no unsupported semantic promotion.

## First vertical test

Freeze one source-grouped extraction workload. Simulate two local models sharing a GPU and two cloud models sharing a subscription. Include an ambiguous request, a local specialist, a long context, a damaged answer, a rate limit and a revision swap. Capture all candidates in the test ledger. Reproduce the original route from the frozen snapshot, compare a different scorer without provider calls, then evaluate changed choices using independently graded paired fixtures. Delete one deployment and confirm its history cannot reappear on rebuild.

**Exit criteria** No production dispatch differences during shadow capture, no extra inference, exact accounting, correct attribution, reproducible complete records, explicit incomplete records and measured memory, storage and latency. Only then begin score tuning and performance comparisons. Keep the rule scorer as the default until a replacement demonstrates an advantage.
