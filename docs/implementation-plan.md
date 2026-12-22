# Envoy Router implementation plan

## Milestone assessment after M8.8

**Recommendation** — Keep M8.8 as the baseline for M9.0. Start with versioned history and replay in shadow mode. Keep semantic overrides disabled.

Alignment measures how well each milestone supports autonomous routing today. **Aligned** means the intended role is implemented. **Largely aligned** means the main behavior works within a narrower scope. **Partial** means a core adaptive capability is still missing. The last column tracks validation separately.

| Milestone | Alignment | Implemented today | Validation still needed |
| --- | --- | --- | --- |
| M1 — Gateway and routing | Aligned | Recovery ranking uses observed reliability. One primary outage no longer vetoes a proven fallback. Unmeasured retry time stays unknown. | Replicate recovery performance under live provider failures. |
| M2 — Capability evaluation | Largely aligned | The analyzer matches all 120 bank entries by family and difficulty. The three levels remain heuristic. | Test unfamiliar tasks and model changes against independently calibrated difficulty levels. Coding execution remains unsupported. |
| M3 — Streaming, sessions and tools | Aligned | llama.cpp and Strata passed live streaming, follow-up and synthetic client tool turns. | Complete the Ollama compatibility matrix. The archive download is incomplete. |
| M4 — Historical learning | Partial | Delivery reliability and timing adapt beyond templates. Correctness learning still depends on supported checks, and promoted policies remain narrowly scoped. | Verify learning on independent, time-separated production outcomes across deployments. |
| M5 — Correctness and performance | Largely aligned | Scoring incorporates availability, confidence and latency. Recent slowdowns affect tail estimates. Some thresholds remain fixed. | Repeat the controlled comparisons on unseen live workloads and measure accuracy against latency. |
| M6 — Metadata and providers | Largely aligned | Two local slots share evaluation. Multiple remote accounts support one billing mode per registry, either included or fixed-price metered. | Verify live provider contracts, account isolation and billing reconciliation. |
| M7 — Deterministic validation | Aligned | Verified values inform learning. Format-only responses stay unlabeled. Paired local replay passed 12 of 12 held-out synthetic cases. | Validate gains over independent production baselines before promotion. |
| M8 — Semantic evaluation | Aligned | Optional screening has a separate allowance. Normal routing requires no judge call. No production override is approved. | Require independent semantic grades before activation. Creative and code gates remain open. |

The [M8.8 report](results/m88.md) records the live, simulated and replay evidence. See the [M8.6 review](alignment-review.md), [earlier milestone evidence](results/m5-m7.md) and [original review](implementation-review.md) for historical comparisons.

## M8.6 — Align the current router

- [x] Separate model snapshots, deployment bindings, release pairs and primary versus recovery evidence.
- [x] Align output budgets, recheck fallback capacity, isolate subscription groups and test checked cloud-to-local recovery.
- [x] Record [runtime behavior and remaining M9 work](alignment-review.md). Keep semantic overrides disabled.

## M8.7 — Milestone hardening

- [x] M1–M2 Apply recovery reliability, isolate output caps and require matching difficulty evidence.
- [x] M3 Preserve tool history restrictions across follow-up turns.
- [x] M4–M5 Apply general delivery history and checked confidence in the baseline scorer. Keep metered replay scoped.
- [x] M6 Register additional included accounts, reserve cloud recovery atomically and rotate trusted local probes.
- [x] M7–M8 Limit invoice verification to isolated turns and support disabling semantic processing.
- [x] Exercise the offline regressions and pinned CPU workload. [Results and limitations](results/m87.md).
- [ ] Complete independent live engine, provider, tail-latency and semantic validation before expanding claims.

## M8.8 — Recovery, evidence and evaluation budgets

- [x] Score recovery reliability continuously, preserve unknown ETA and respond to changes in tail latency.
- [x] Check all probe bands, add family timing for unverified tasks, separate semantic probe allowances and extend the metered registry.
- [x] Verify streaming, session continuity and tool turns on llama.cpp and Strata. Exercise paired local history and the previous planner in [controlled comparisons](results/m88.md).
- [ ] Finish the independent live and production checks below. Keep the semantic release gate closed.

## M9 — Adaptive capability and difficulty scoring (proposed)

Follow the [scoring, context and recovery design](adaptive-scoring.md). Preserve M8 evidence requirements.

The [pre-implementation review](m9-review.md) records current limitations, migration order and release-blocking tests. Freeze identity and evidence semantics before tuning score weights.

- [ ] M9.0 Implement the [history and scorer contracts](scoring-data.md). Freeze versioned features, separate predictions from labels and test replay, retention, deletion and scorer fallback before dispatch changes.
- [ ] M9.1–3 Extend the included-account registry, define shared difficulty ladders, bounded feature extraction and shadow request scoring. Preserve existing setup defaults.
- [ ] M9.4–6 Build deployment-specific capability estimates, adaptive margins and evidence updates for both local and cloud models.
- [ ] M9.7 Validate provider token estimates and latency limits, validate metered account budgets under concurrency and verify all four recovery directions across live engines.
- [ ] M9.8 Exercise upgrades, downgrades, cloud swaps, drift and compatible profile restoration.
- [ ] M9.9 Compare changed decisions against independent paired outcomes. Benchmark 1–64 deployments and compare shortlisting with exhaustive route selection before activation.

## M8 — Open-ended routing (in development)

Follow the [design and acceptance criteria](open-ended-routing.md). Start in shadow mode. M8 does not close the outstanding M5–M7 validation items.

- [x] M8.1 Freeze the baseline, classify semantic tasks locally and compare shadow decisions with identical actual dispatch traces. [17-case replay](results/m8-shadow.json).
- [x] M8.2 Build source-grouped summary fixtures, independent grading rubrics, interruptible screens and persistent versioned profiles. [Local screen results](results/m8-shadow.md).
- [x] M8.3a Add offline paired metrics, leakage checks, exact quality bounds and paired bootstrap intervals. This stage cannot activate a policy.
- [x] M8.3b Add independent reviewer aggregation, deployment-specific calibration, artifact validation and weak, slow, shifted and expired fixtures. [Evidence](results/m8-release.md).
- [ ] M8.3c Validate on independent human-graded calibration and held-out production groups. No transfer to unfamiliar deployments is approved.
- [x] M8.4a Implement release-bound activation, baseline precedence, deletion, migration, recovery and durable rollback. Exercise with loopback providers and test-only approvals.
- [ ] M8.4b Review a real evidence artifact before enabling any production override.
- [x] M8.5a Define creative and code gates. Add blind review preparation, live constraint checks and offline runner report scoring.
- [ ] M8.5b Collect independent creative reviews and validate a disposable isolated runner and expanded hidden tests. Keep both tracks in shadow.

## M5 — Routing correctness and time

- [x] Revisit six unchecked requests. Add four independent value checks and exercise two label choices before and after idle evaluation on both local engines. [Evidence](results/bounded-answers.md).

- [x] Freeze first choices on 16 new tasks, compare checked cold routing on two live local engines, and simulate incorrect and slow attempts. [Evidence](results/cold-unfamiliar.md).

- [x] Isolate difficulty bands, protect hard unverified work, compare all eligible recoveries and reserve positive fallback time under deadlines.
- [x] Include outages, retry duration and current local queues. Run fresh and profiled comparisons with independent baselines.
- [x] Compare against the previous planner on simulated slow and inaccurate deployments and assess tail coverage. [M8.8 results](results/m88.md).
- [ ] Replicate tail calibration on unseen live deployments.

## M6 — Model metadata and providers

- [x] Add provenance, exact matching, atomic updates, restart recovery and malformed catalog tests.
- [x] Exercise DeepSeek, Qwen and Anthropic contracts offline, including restrictions on unsupported features.
- [ ] Validate provider accounts live and complete the Ollama matrix.

## M7 — Checked learning

- [x] Extend deterministic validation, synthetic variants, shadowing, replay and isolated rollback across four additional templates.
- [x] Run live local checks and opt-in mandatory verification tests.
- [x] Replay a frozen split of synthetic requests measured on two local deployments. [Paired results](results/m88-paired.json).
- [ ] Measure production learning with independent time-separated paired outcomes.

## Earlier release record

M1 release checks passed. See the [release evidence](results/m1.md). Paid cloud testing remains conditional on authorization. M2 is complete. See [local evaluation evidence](results/m2.md) for the live test and limitations. M3 passed its 39 active scenarios. See the [compatibility matrix and release evidence](results/m3.md) for remaining live verification gaps. M4 passed all 43 scenarios. The [guarded learning report](results/m4.md) documents synthetic promotion and rollback. Real deployments retain the baseline without qualifying paired evidence.

Use this checklist alongside the [design](design.md), [testing strategy](testing.md), and [E2E catalog](../tests/scenarios.csv). The design defines behavior, the CSV defines black-box expectations, and this plan orders the work. Resolve discrepancies in the same change as the affected tests.

**First usable release** is M1. A client can send one non-streaming extraction request to a running local server and an already authorized cloud connection. The router predicts completion time, chooses a route, checks the answer, retries at most once, and explains the outcome. M2 replaces provisional evidence with automatic evaluation. M3 expands compatibility and sessions. M4 introduces guarded learning.

## Working agreement

Take the unchecked steps in order. Each step should fit a reviewable change. Split large steps internally without removing the exit tests. Never ship an intermediate build that lacks its milestone's safety controls.

1. Write a failing test for the specified behavior. Record expected outputs independently of production code. Include at least one success, one failure, and relevant boundaries.
2. Implement the smallest complete behavior through the real interfaces. Add contract tests for each external boundary and migration tests for every schema change.
3. Run focused tests, the full offline suite, and every E2E ID activated so far. Exercise the new path in a fresh process when externally observable. A fix must include its reproducer.
4. Review the actual call trace, stored events, and client response. Check for secret leakage, unintended network calls, duplicate billing, and false correctness credit.
5. Save the revision, commands, seed, counts, failures and artifact location in the change record. Update docs and mark the step complete only after its gates pass. Report blocked live tests separately. Keep the milestone open if required evidence is missing.

At every stage run without paid services by default. Live cloud calls require explicit authorization and a spending cap. A simulated provider proves client behavior, never live compatibility.

## M0 · Build confidence in the test framework

**Dependency** — none. No router or real provider is needed. Deliver a reproducible harness before implementing routing.

- [x] **M0.1 · Bootstrap the repository and test commands.** Compare candidate runtimes for HTTP cancellation, SQLite transactions, process testing, packaging, and Windows/Linux support. Record the choice and pin dependencies. Create source, fixtures, and test directories. Define one documented command each for unit, contract, integration, offline E2E, all offline, and explicit live runs. Add CI for a clean checkout.  
  **Verify** a passing smoke test, a deliberately failing test in a harness self-test, nonzero exit on failure, and zero provider credentials required. Verify test discovery catches an empty required suite. Record deferred suites explicitly.
- [x] **M0.2 · Build two fake HTTP providers.** Bind ephemeral loopback ports. Implement discovery, health, model metadata, chat responses, request capture and synthetic usage. Add fault scripts for malformed data, 429, 5xx, disconnects, delayed responses, and unavailable servers.  
  **Verify** with a scripted client. Compare raw method, path, body, credentials and ordered calls. Reject extra calls and misdirected credentials. Ensure fixtures reset between cases.
- [x] **M0.3 · Add process isolation and deterministic controls.** Create temporary stores, seeded clocks, request barriers, watchdogs, a test-only crash trigger, and a mock billing ledger. Restrict offline jobs to loopback. Never expose fault controls in production builds.  
  **Verify** repeated runs yield identical normalized traces. Exercise two racing clients, forced process death, cancellation, network denial, and cleanup after failure. Detect intentionally doubled charges.
- [x] **M0.4 · Turn the CSV into an executable test index.** Define a fixture schema with environment, initial evidence, policy, input, provider script, expected trace, status, usage, and final state. Load IDs from the CSV. Track activation per step, validate uniqueness and milestone membership, and emit machine-readable verdicts.  
  **Verify** reject duplicate IDs, missing active fixtures, malformed call expressions, wrong order, leaked test markers, and unexpected skips. Exercise the harness with a scripted client. Report all router cases as pending until they run against the router.

**Exit** — from a clean checkout, demonstrate deterministic replay and each negative control failing for its intended reason. Publish the exact commands and a sample report. Select and document the first cloud adapter and trusted connection source before M1.

## M1 · Route one task end to end

**Dependency** — M0. Implement the internal path first, then expose the gateway. Initially seed scores from fixtures or catalog defaults. Do not use future benchmark results in cold-start tests.

- [x] **M1.1 · Define core contracts and storage.** Create typed request, policy, deployment snapshot, task profile, candidate plan, attempt, validator result, usage, and evidence records. Distinguish unknown, zero, and unsupported. Implement versioned SQLite migrations and request/attempt IDs.  
  **Verify** round trips, foreign keys, unique attempt ordinals, rollback after interrupted migration, and safe reopen. Ensure credentials and prompt bodies are absent from persisted records.
- [x] **M1.2 · Implement adapter and discovery boundaries.** Define discover, describe, health, and generate operations with deadlines and cancellation. Start with generic OpenAI-compatible HTTP, llama.cpp metadata, and one authorized cloud connection. Probe only known loopback addresses or configured endpoints. Use safe catalog snapshots, provenance and runtime limits.  
  **Verify** adapter fixtures with and without model listings, optional metadata, unsupported required features, absent credentials, stale cache, malformed refresh, and provider errors. Confirm no cloud token reaches a local server. Unknown identity gets provisional evidence only.
- [x] **M1.3 · Analyze requests and filter candidates.** Parse messages, reserve output and protocol tokens, classify extraction difficulty, assess validator coverage, and apply policy before ranking. Keep authorization separate from model discovery.  
  **Verify** mixed and unknown tasks, distractors, missing fields, conflicting totals, context below/equal/above limit, inaccessible cloud and no eligible deployment. Check every rejection reason without recording input text.
- [x] **M1.4 · Build pricing and reservations.** Normalize billing units, use fixed precision, compute expected spend for ranking and conservative upper bounds for admission. Reserve atomically across clients. Reconcile actual usage, including failed calls. Retain uncertain liabilities until resolved.  
  **Verify** unknown prices under a cap, simultaneous reservations, cancellation before dispatch, timeout after dispatch, duplicate reconciliation, restart, and output rounding. Reproduce the design's $0.05 expected versus $0.12 worst-case example.
- [x] **M1.5 · Implement autonomous planning.** Estimate queue, load, prompt, generation, validation and retry time. Apply interactive and background time envelopes and reserve fallback time before cost ranking. Rank eligible single and two-attempt plans. Apply Quality before Economy, otherwise Balanced. Record strategy, evidence, uncertainty and stable tie-breaks. Limit retries to distinct deployments.  
  **Verify** exact threshold boundaries, monotonic budget filtering, ties, sparse scores, one candidate, and no viable plan. Use generated candidate sets to assert no prohibited route ever wins. Check the scorer against independently calculated examples.
- [x] **M1.6 · Add the gateway and first vertical slice.** Bind locally. Implement health, model listing, non-streaming chat, request IDs and redacted diagnostics. Reject unsupported options. Wire discovery, planner, reservation, one dispatch and reconciliation. Start before background profiling completes.  
  **Activate** E01, E02, E03, E04, E05, E06, E07, E16, E17, E18, E19, E20, E36, E37, E38.  
  **Verify** fresh startup, both single-provider paths, all strategies, budget races, secrets, context and cached profiles. Assert actual HTTP traffic independently of diagnostics.
- [x] **M1.7 · Validate and recover.** Separate syntax, schema, independent value checks and unknown correctness. Support one eligible Quality retry with trusted diagnostics. Recheck remaining time, consent, budget and cancellation before dispatch. Add attempt-level evidence and terminal status.  
  **Activate** E08, E09, E10, E11, E12, E13, E14, E15, E21, E39, E40.  
  **Verify** wrong totals, timeouts, both attempts failing, no retry after cancellation, and no fallback across a privacy boundary. Reconcile both usage records with one final result. Never count a retry success twice.
- [x] **M1.8 · Validate the first release.** Package the service and document how to point a client at it. Prepare a frozen synthetic extraction workload and baseline report for local-only, cloud-only and routed runs.  
  **Verify** all 26 active cases on clean startup, then run a pinned llama.cpp smoke test with no manual model registration. Use a simulated cloud for offline comparisons. State which results came from real inference. Validate a live cloud integration only when authorized.

**Exit** — reproduce one correct local answer, one direct cloud decision, one successful recovery and one prohibited retry through the public API. Archive redacted traces and the baseline. Make no live savings claim from scripted costs.

## M2 · Measure the actual local deployment

**Dependency** — stable M1 traces and validators. Evaluate deployments directly so fallback cannot inflate a benchmark score.

- [x] **M2.1 · Create the benchmark bank.** Version 75 cases across five families, three bands and five cases per cell. Implement deterministic answer checkers and a manifest of required capabilities. Keep reference answers outside model inputs.  
  **Verify** counts and stable IDs, malformed outputs, alternative valid formatting, numerical tolerances, ambiguous cases and deliberately incorrect answers. Require isolated no-network execution for code tests. Report unsupported cases explicitly until isolation is available.
- [x] **M2.2 · Add fingerprinting and direct evaluation.** Key results by deployment configuration, suite, case and validator version. Run a quick 10-case screen, cache identical runs, and avoid paid background traffic.  
  **Activate** E22, E26, E27.  
  **Verify** alias changes, quantization changes, missing metadata, cache expiry, failed local probes and unchanged restart. Confirm probe results never enter production history.
- [x] **M2.3 · Persist and replay scoring evidence.** Separate priors from verified production updates. Add posterior intervals, score provenance, version isolation, deduplication, deletion and replay. Update planning to consume measured scores.  
  **Activate** E23, E24.  
  **Verify** the 18/20 example gives 0.88 with prior mean 0.80 and weight 5. Test empty data, all passes, all failures, unknown labels, changed priors, crash recovery, duplicate events, and rebuild after deletion.
- [x] **M2.4 · Schedule probes and profile resources.** Resume remaining cases at idle, with one background call at a time. Record timing, token throughput, resource availability and operational failures. Add targeted probes and bounded adaptive sampling while retaining the fixed reference subset.  
  **Activate** E25, E41, E42, E43.  
  **Verify** foreground priority with barriers, bounded work, pause/resume, no duplicate completed cases, missing telemetry and resource contention. Update estimates from measured throughput, queue depth and residency. Check cold-start uncertainty and long-output predictions. Compare foreground latency with profiling enabled and disabled.

**Exit** — 35 active cases pass. Produce a real local profile with every case accounted for by outcome or skip reason, sample counts, uncertainty, deployment identity and cold/warm timings. Demonstrate that changing a model changes the evidence used by routing.

## M3 · Expand engines and continuous tasks

**Dependency** — M2. Keep engine-specific code inside adapters. A missing optional API should disable only dependent features.

- [x] **M3.1 · Add multiple deployments and engine compatibility.** Verify Strata's actual API against a running instance or authoritative fixtures. Reuse the generic adapter where possible. Add native adapters only for demonstrated gaps. Extend provider coverage incrementally. Include authorized private endpoints as a separate trust boundary.  
  **Activate** E28.  
  **Verify** each adapter against the shared contract suite, capability omissions, default-model operation, credential isolation, health changes and stronger local fallback. Keep unverified engines labeled experimental.
- [x] **M3.2 · Preserve sessions and side effects.** Track conversation affinity, permitted history, tool IDs and action completion. Recompute context and permissions at each turn. Block unsafe replay.  
  **Activate** E29, E31.  
  **Verify** cross-provider follow-up, ambiguous tool completion, context exhaustion, revoked consent, workspace isolation, and exactly one observed tool action.
- [x] **M3.3 · Support streaming.** Handle incremental decoding, backpressure, cancellation, partial billing, and interruption. Retry only before any output is committed and only if otherwise safe.  
  **Activate** E30.  
  **Verify** split Unicode chunks, disconnect before and after first output, slow readers, client cancellation and no mixed-provider stream.

**Exit** — 39 active cases pass. Publish a compatibility matrix by engine version, tested features and live verification status. Run a sustained mixed workload and check reservations, memory and queue growth.

## M4 · Learn and promote safely

**Dependency** — M3 and enough independently verified outcomes. Insufficient evidence keeps the previous policy active.

- [x] **M4.1 · Generate targeted cases.** Group redacted failure features, synthesize variants, compute independent labels and quarantine ambiguous or duplicate cases. Split by template family and time before training.  
  **Activate** E32.  
  **Verify** deterministic regeneration, independent labels, unchanged reference hashes, no private markers and no overlap between training and acceptance templates.
- [x] **M4.2 · Train and compare candidate policies.** Start with the existing rules as baseline. Train a lightweight local predictor only with eligible labels. Freeze workload, quality tolerance, latency limit, sample minimum and cost target before comparison. Include predictor overhead.  
  **Activate** E33, E35.  
  **Verify** reject cheaper but less accurate policies outside tolerance, sparse evidence, biased replay with missing counterfactuals, and excessive latency. Report calibration, coverage and paired uncertainty by task family.
- [x] **M4.3 · Version, activate and roll back.** Persist policy metadata and evaluation reports. Shadow candidate decisions without duplicate provider calls. Switch atomically after passing gates and retain a known-good version.  
  **Activate** E34.  
  **Verify** promotion, simulated quality regression, rollback across restart, interrupted activation, and continued enforcement of hard constraints independently of learned outputs.

**Exit** — all 43 cases pass. Demonstrate a rejected candidate and a successful rollback. A release may retain the baseline when no learned policy qualifies.

## Release evidence

Use this record for every milestone. Keep synthetic and live measurements separate.

| Field | Required evidence |
| --- | --- |
| Reproduction | Revision, operating system, runtime, commands, seeds and fixture hashes |
| Coverage | Active IDs, pass/fail/blocked/pending counts, unsupported cases and reasons |
| Safety | Actual destination trace, reservation reconciliation, redaction and replay checks |
| Quality | Correct submissions, unknown labels, coverage, false accepts and per-family results |
| Efficiency | Spend per correct completion, retry rate, p50/p95 latency, ETA error, correct-on-time rate and local compute |
| Decision | Passed gates, unresolved risks, rollback version and next unchecked step |

Run the full offline suite on every change. Schedule fault permutations, races and sustained loads nightly once the harness exists. Recheck live compatibility before advertising support. Any hard policy violation blocks release regardless of average quality or cost.
