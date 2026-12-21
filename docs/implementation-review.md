# Implementation review against the design and M0–M4 plan

> Historical review before M5. All four reproduced defects below now have regression tests. See the [current evidence and outstanding gates](results/m5-m7.md).

**Verdict — the milestone demos work, but the full design is incomplete.** The strongest supported use case is one profiled local model and one explicitly authorized OpenAI-compatible cloud endpoint. The largest outstanding risks concern routing decisions outside the tested templates. The implementation plan's checkmarks describe earlier delivery decisions. They should not be used alone to claim design coverage.

Reviewed the Windows working tree based on `8aeb4eb` with Node 26.2.0. The tree includes uncommitted files, so that commit alone cannot reproduce this review. Scope includes the [design](design.md), [plan](implementation-plan.md), [test strategy](testing.md), [scenario catalog](../tests/scenarios.csv), runtime, tests and saved reports. No new external inference was used.

## Findings in recommended fix order

### 1. High — Easy invoices can qualify harder invoices for Economy

[Router](../src/router.ts#L135), [profile scoring](../src/profile.ts), [ledger query](../src/ledger.ts#L313), design §6, M2.3.

The router stores the difficulty in the request but reads verified production outcomes by deployment and `due-v1` alone. I recorded 40 verified level-one invoices for a model with a 0.70 prior and no probes. A level-two invoice containing a subtotal moved from Balanced to Economy. Its 40 reported production samples were all level one. Its calculated lower bound was 0.931.

**Acceptance test** — record only level-one successes, restart, then request level two. Require zero same-band production samples and no Economy eligibility from those successes. Keep any broader prior explicitly separate. Repeat with mixed successes and failures, old ledger rows and deletion.

### 2. High — Weak metered routes can win on hard, unverifiable work

[Analysis](../src/plan.ts#L143), [planner](../src/plan.ts#L207), [validation](../src/plan.ts#L163), design §7, M1.5–7.

For “Implement a distributed scheduler with failover”, the analyzer returned hard with `complex=false`. With equal one-second estimates, local quality 0.20 and cost 0, and metered cloud quality 0.95 and cost 100, the planner chose Balanced, local first, expected cost 80. Any ordinary nonempty text can finish as unknown without triggering recovery. The planner uses one minus quality as retry probability despite lacking a checker for this request. Subscription mode has separate quality floors.

**Acceptance test** — vary check coverage and cost independently. Prefer a qualifying higher-quality option for weakly checked hard work. Keep unknown separate from success and estimate retry frequency from detectable failures. Preserve local-only and single-model behavior.

### 3. High — Adding a fallback can hide a cheaper valid plan

[Candidate generation](../src/plan.ts#L233), design §7, M1.5 and M3.1.

For a single verified amount, set all ETAs to one second. Use local A at quality 0.70 and cost 0, cloud C at 0.95 and 100, and secondary local B at 0.80 and 1,000. With A and C, the planner chose A then C at expected cost 30. Adding B changed the winner to direct C at 100. The eligible A then C plan disappeared because the planner takes the first feasible retry after sorting local alternatives first.

**Acceptance test** — enumerate all eligible direct and two-attempt routes, apply quality and time constraints, then compare expected costs. Adding a dominated candidate or permuting the registry must not worsen the selected plan.

### 4. High — An unknown fallback duration can receive no reserved time

[Cutoff calculation](../src/plan.ts#L246), [dispatch](../src/router.ts#L257), design §7, M1.5–7.

With an eight-second local estimate, unknown cloud duration, a ten-second deadline, quality 0.70/0.95 and costs 0/100, the selected local-first route had a ten-second first cutoff. A stalled primary can consume the entire deadline. The runtime still enforces the overall deadline. The missing protection is time for recovery. Local queue sampling also happens before planning, with no fresh slot check immediately before a secondary retry.

**Acceptance test** — distinguish best effort from guaranteed recovery. Require a defensible reserve when fallback is required, otherwise select a valid direct plan or decline. Change queue load between attempts and verify the second dispatch against remaining time.

## Milestone coverage

| Plan steps | Assessment | Evidence and remaining work |
|---|---|---|
| M0.1–3 | Implemented for offline development | Fake providers, clocks, barriers, SQLite and process tests. [CI](../.github/workflows/test.yml) defines three OS jobs. This review ran on Windows only. |
| M0.4 | Partial | All 43 IDs execute. [Scenario output](../tests/scenarios.ts) varies by scenario and lacks a uniform revision, fixture hash, expected trace, timing and reason record. Nightly load and randomized fault runs are absent. |
| M1.1, M1.4, M1.6 | Core implemented | SQLite migrations, reservations, chat API and diagnostics work. Direct OpenAI uses one pinned pricing entry. Private metered endpoints use configured costs. Health reports configuration, and the model list exposes only auto. |
| M1.2–3 | Partial | Loopback discovery and runtime limits work. The versioned multi-provider catalog, field provenance, atomic refresh, client connection import and complete mixed-task capability checks remain open. E19 tests malformed endpoint discovery and cached identity, not a catalog update. |
| M1.5, M1.7 | Partial | Strategy selection, deadlines, validation and one retry exist. See findings 2–4. General semantic verification, mandatory verification mode, trusted retry diagnostics, soft time targets and calibrated route p95 are missing. |
| M1.8 | Demonstrated | [Live and offline baselines](results/m1.md), packaging and instructions exist. Current live results cover narrow synthetic tasks. |
| M2.1–2 | Implemented with explicit skips | The original 75 cases grew to 120. There are 105 runnable probes and 15 unsupported execution cases, as allowed by M2.1. [Startup](results/startup.md) and [restart](results/cache.md) validate local profiling. |
| M2.3–4 | Partial | Fingerprinting, posterior intervals, idle evaluation, preemption and timing exist. See finding 1. Separate operational reliability, general production scoring, resource-aware scheduling and live long-output calibration remain incomplete. Only the primary local deployment receives automatic probes. |
| M3.1 | Partial | Primary plus secondary local and one cloud endpoint. Live evidence covers llama.cpp, Strata text and [MiniMax-M3](results/screen.md). Ollama remains fixture-only in the saved reports. Direct OpenAI has mock verification. No dedicated Anthropic, DeepSeek or Qwen cloud adapters. |
| M3.2–3 | Implemented for documented subset | [Sessions, client-run tools and streaming](results/m3.md) have regression coverage. Tool calls require a session and non-streaming requests. Live parity across engines is unverified. |
| M4.1–3 | Narrow implementation | [Synthetic variants, shadow scoring, promotion and rollback](results/m4.md) work for subtotal invoices with stable, fixed-cost deployments. Promotion requires supplied paired replay. Subscription routing bypasses the learner. The baseline is the rollback target. No general autonomous training or promotion across families. |

## Evidence from this review

| Command | Observed result |
|---|---|
| `npm test` | TypeScript passed. 166 tests passed, zero failed or skipped. |
| `npm run --silent test:report` | 43 distinct passing scenarios across M1–M4, split 26 / 9 / 4 / 4. These overlap the test suite. |
| `npm run --silent test:policy` | Synthetic quality regression rejected, qualifying replay accepted, rollback to baseline observed. |
| `npm run --silent test:mixed -- 2000` | 2,000 fixture requests, concurrency 10, 400 retries, zero outstanding reservations. Median 54.5 ms, p95 77.3 ms. |

The saved [105-probe comparison](results/screen.md) measured 24/24 correct with profiling, 19/24 with fresh automatic routing and 18/24 cloud-only. The later startup experiment tested three tickets with a simulated subscription candidate. A complete live cold-start comparison after the latest changes remains open. Neither result establishes general correctness or cost savings.

**Next release gate** — add regression tests for findings 1–4 before changing behavior. Repeat the offline suite, scenario replay and load test. Then compare the new planner with the old one on unseen workloads, including slow and inaccurate local models. Report unknown correctness, false accepts, timeouts, paired uncertainty and cost per verified completion separately.
