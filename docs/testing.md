# Testing strategy

See [M8.8 validation](results/m88.md) for current runtime behavior, regression checks and remaining work.

Proposed acceptance contract for [the design](design.md). The [scenario catalog](../tests/scenarios.csv) defines planned black-box cases. The [runner](../tests/scenarios.ts) executes activated fixtures and reports pending entries. See the [M1 test record](results/m1.md) and [M2 live evaluation](results/m2.md). A catalog entry is a specification, never a passing test.

Follow the [step-by-step implementation plan](implementation-plan.md) for delivery order and test gates.

## M8 semantic evaluation

See the [M8.3–5 report](results/m8-release.md) for the calibrated evidence format, shadow gates and rollback controls. Run `npm run test:semantic-report -- demo` for the synthetic calibration matrix. The default test suite covers concurrency, eligibility, migration and blind scoring without executing generated code.

Run `npm run test:semantic` to inspect the shadow replay, `npm run test:summary-audit` for the synthetic comparison and `npm test` for the frozen-trace assertions and negative cases. For the pinned CPU cache use `npm run test:summary-live -- CACHE_DIRECTORY`. For an already running loopback model use `npm run test:summary-live -- --server http://127.0.0.1:8080 MODEL_ID`. Both live commands run local inference only. See [observed results and limitations](results/m8-shadow.md).

Use the [open-ended routing protocol](open-ended-routing.md) for grouped holdouts, independent grading and promotion criteria. Keep these scenarios pending until executable fixtures exist. Test the production outcome separately from the offline grade.

| Proposed case | Required observation |
|---|---|
| Correct format, reversed fact | A fluent answer can remain unknown online and fail independent review. It earns no verified credit. |
| Perfect three-probe screen | Prioritize evaluation without enabling an unapproved route. |
| Same source, many paraphrases | All versions share a split and count as one independent group. |
| Slow but capable model | A route that cannot meet the target loses to a timely qualified alternative. |
| Conflicting source instructions | Embedded text cannot enable cloud access or change privacy. |
| Unsupported requested verification | Decline before dispatch, including when a matching calibration artifact exists. |
| Changed deployment or expired evidence | Withdraw semantic eligibility and preserve unrelated exact checks. |
| Shadow evaluation | Compare ordered provider calls and charges with the frozen baseline. Require no extra inference or retained user text. |

## What must be proved

1. The router obeys policy even when providers fail, time runs out, or requests race.
2. Independent checks can distinguish a correct answer from a plausible one. The router never learns correctness solely from its own prediction.
3. On representative workloads, routing preserves the required quality at a lower cost per correct completion. Report inconclusive results honestly.

Keep software regression cases, model capability probes, and held-out quality workloads separate. A deterministic regression tests a routing decision. A model probe measures an uncertain capability. A held-out workload measures whether the product helps.

## Test framework

Use the implementation language's standard test runner for unit tests. Use a process-level runner for integration and E2E. Keep fixture formats independent of language until M0.

| Layer | Real components | Controlled inputs | Required checks |
| --- | --- | --- | --- |
| Unit | One pure function | Table cases and generated boundaries | Exact scores, token reserves, pricing units, policy precedence |
| Adapter contract | Each provider adapter | Loopback HTTP server with sanitized provider fixtures | Headers, payload, metadata, unsupported options, error mapping |
| Integration | Registry, planner, validator, ledger, SQLite | Scripted evidence, clock, faults | Transactions, version changes, restart, deduplication |
| Offline E2E | Client, router process, storage, HTTP adapters | Fake local and cloud servers | Public response, actual outbound calls, state changes |
| Live local E2E | Router and installed inference engine | Pinned local model and synthetic tasks | Discovery, real parsing, observed speed, correctness |
| Authorized cloud E2E | Router and selected provider | Small synthetic workload and hard cap | Authentication, schema compatibility, usage reconciliation |
| Comparative evaluation | Complete routing policy | Frozen labeled tasks and matched deployment versions | Quality, coverage, cost, calibration, latency |

### Harness contract

Launch each case in a fresh temporary directory with an isolated database, ephemeral ports, deterministic seed, fixed catalog, synthetic credentials, and controlled clock. Deny external traffic in offline jobs. Run the router as a separate process. Drive normal requests through POST /v1/chat/completions and inspect diagnostics by request ID. Seed prior evidence before startup. Inject faults only through test fixtures or test-build controls.

Fake providers serve discovery, chat, usage, and health endpoints. Script valid responses, invalid JSON, wrong values, delayed replies, rate limits, unavailable endpoints, disconnects, and unexpected calls. Record ordered requests independently of router logs. Synchronize races with barriers and event acknowledgments. Use bounded waits and a watchdog. Avoid sleep-based assertions. Stop processes and clean temporary data even on failure.

The catalog names scenarios. Give each ID a fixture containing request, policy, deployment snapshots, response script, independent expected result, and terminal state. Fail if an active ID has no fixture or test. A future milestone may remain explicitly pending. Never silently skip a required case.

In expected_calls, L is local, S is stronger local, C is cloud, > indicates order, * counts repetitions, and - means no inference during the measured interval. ANY1 allows exactly one eligible call. B means background local probes only. MIX requires both foreground local work and background probes. Discovery is counted separately. Freeze background work unless the scenario exercises it. Assert zero outbound cloud traffic including discovery where policy prohibits it.

### Worked E2E case E09

1. Seed an eligible local-first route with authorized retry, reliable semantic checks, and sufficient budget. Serve a synthetic invoice with subtotal 42, tax 3, and amount due 45.
2. Ask for the amount due as JSON. The local server returns {"due":42}. The independent test oracle expects 45. The router's validator checks against the labeled source field.
3. Verify the cloud server receives exactly one permitted retry, returning {"due":45}. Check the client receives only the corrected answer.
4. Reconcile two attempt records, one task, both usage amounts, one semantic failure, one verified success, and a Quality retry. Ensure no benchmark events or duplicate charges appear.
5. Repeat with the semantic validator disabled in E10 and cloud access disabled in E11. Verify the separate outcomes. These variants catch accidental reliance on schema validation or fallback.

## Milestone gates

Each milestone inherits every earlier gate. Add a reproducing test before fixing a regression. A change to a routing threshold must include boundary cases and a comparison against the previous policy.

| Stage | Build and test in order | Exit evidence |
| --- | --- | --- |
| M0 | Test fake providers, deterministic replay, clock, fault controls, ledger and cleanup against a scripted client | Repeated runs match after normalizing IDs. Deliberately wrong order, extra call, leaked marker, and double charge each fail the harness. No real provider access. |
| M1 | Unit-test constraints and cost arithmetic, verify adapter contracts, integrate SQLite, run E01–E21 and E36–E40 | All cases pass on clean startup and the supported local adapter passes a live smoke test before release. |
| M2 | Test every validator with correct, incorrect and ambiguous outputs, check score math and cache invalidation, run E22–E27 and E41–E43 | Account for all 75 benchmark cases, including explicit unsupported cases. Confirm the 88% example, reproducible scoring and no production contamination. |
| M3 | Exercise adapter variants, session boundaries, tool action IDs and stream interruption, run E28–E31 | Each supported adapter passes contract tests. Confirm exactly one tool side effect and no restricted data transfer. |
| M4 | Test generation, label provenance, split isolation and rollback, run E32–E35 | Frozen comparisons satisfy predeclared gates, regression triggers rollback, inconclusive evidence blocks promotion. |

Run each supported adapter against missing fields, invalid credentials, 429, 5xx, partial usage, and cancellation. For numerical limits test below, equal to, and above each boundary. Generate combinations of availability, authorization, features, and budgets. In every combination require eligible dispatches only, at most two distinct attempts, no duplicate outcome credit, and no overspend.

### Timing tests

Use the fake monotonic clock for E36–E43. Simulate 12 hours without sleeping. Hold quality, authorization, and prices constant across interactive and overnight variants. Assert provider start and cancellation timestamps, deadline propagation, retry reserve, and terminal time against independent expected values. Include boundary checks one tick below, at, and above the time envelope. Confirm the first provider cannot overwrite the final result with a late response.

On live local hardware, measure short and long outputs under cold, warm, and queued conditions. Compare predicted versus observed total duration and report missed deadlines, censored runs, and correct-on-time submissions by workload. Run the same fixed time targets across baselines. Never reward fast incorrect responses.

## Execution and reporting

- **Every change** runs unit, contract, integration, and all active offline E2E cases. Fail on missing cases, unexpected traffic, mismatches, or flakiness. Preserve the first failure even if a diagnostic rerun passes.
- **Nightly** run randomized race schedules, restart and recovery, repeated model swaps, and a sustained mixed workload. Track outstanding reservations, queue growth, memory, latency percentiles, and foreground interference.
- **Before release** run pinned local hardware tests and frozen comparative evaluation. Run cloud smoke tests only with explicit authorization and a capped budget. Mark unrun live integrations as unverified.
- **After a model or policy change** rerun the affected benchmark slices and reference set. Evaluate policy changes on unseen cases before promotion.

Emit a machine-readable result per ID with revision, seed, fixture hash, model fingerprint, expected and actual calls, reason codes, timing, usage, verdict, and redacted failure details. Publish a summary of passed, failed, blocked, and pending cases. Never archive credentials or real prompts.

## Comparative experiment

Freeze workload and scoring rules before each comparison. Stratify by family, difficulty, and verification strength. Keep related templates together and hold out later examples. Run local-only, cloud-only, and routed modes on identical eligible synthetic tasks. Separate cold from warm runs. Repeat stochastic generations with recorded settings. Reuse matched inputs and report paired uncertainty intervals by task.

Measure correct completions divided by submissions, answered fraction, incorrect accepted answers divided by accepted answers, verified fraction, total spend divided by correct completions, escalation rate, p50/p95 latency, local compute, and predicted versus observed success by score band. Include retries and checks. Report zero denominators as undefined. Unknown labels cannot count as correct.

Before collecting results, define the quality tolerance, maximum latency, minimum sample size, and savings target per workload. Block release of a new policy on any hard violation. Require the lower confidence bound on quality difference versus the reference to clear the negative tolerance and the savings bound to clear the target for a cost claim. If evidence is insufficient, retain the prior policy. Keep live provider variability separate from deterministic software failures.

## External engine development matrix

Run the [external smoke tests](../QuickStart.md#test-external-engines-during-development) separately for llama.cpp, Strata and Ollama. The CLI is opt-in. Offline CI exercises each profile against the same simulated HTTP contract. Record actual engine version, served model, quantization, hardware, cold/warm state and JSON report for live runs. Mark absent engines unverified. Never infer engine identity from port alone. No model files or engine dependencies belong in the gateway package.

## M5–M7 verification

Run npm test, npm run baseline, npm run test:report, npm run test:policy and npm run test:mixed -- 2000 20261221. The final argument fixes fault positions and jitter. Scheduled CI rotates the seed. Check outstanding reservations, failures, memory trend and timing. Run npm run package:m7 and repeat npm ci and npm test in a clean extraction.

For an already running trusted local server, run npm run test:checked -- http://127.0.0.1:8080 MODEL_ID with its exact model ID. Expect 24 checks across eight templates. Run the [cold and follow-up comparison](results/bounded-answers.md) to test the transition from subscription to local using an offline fixture. Keep live validation separate from ordinary CI. Never reuse a previous authorization for another cloud run. Compare per-task outcomes, unknown labels, incorrect responses returned, retries, latency errors, timed-out attempts and included calls. Keep the fresh baseline separate from startup with background probes. See [current evidence](results/m5-m7.md).
