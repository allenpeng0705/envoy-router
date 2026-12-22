# Envoy Router design

See [M8.8 validation](results/m88.md) for current runtime behavior, regression checks and remaining work.

The [M9 review](m9-review.md) links the proposed multi-model scoring contracts and records where the running system still differs.

The [M8 proposal for open-ended routing](open-ended-routing.md) extends the evaluation and routing design to grounded summaries, creative drafts and code generation. It describes future behavior and separate release gates.

Revision 0.1 · Proposed · 2026-12-21

This document guides planning, implementation, and evaluation. A [local forwarding preview](../QuickStart.md) is available. Autonomous routing remains planned. Interface names, thresholds, test budgets, and storage choices below are proposals. Record changes to these decisions here alongside the implementation.

Follow the [step-by-step implementation plan](implementation-plan.md) for delivery order and test gates.

## 1. Product contract

A user has a local inference server and an authorized cloud model. They point their client at Envoy Router once, send an ordinary request, and get a response. The router discovers models, estimates their chances of success, chooses a strategy, checks the result, and learns from verified outcomes. No router-specific model table, benchmark run, or strategy selection is required from the user.

Minimize total cost per correctly completed task subject to privacy, quality, time, and budget constraints. Count failed attempts, validation, and retries. Track local compute separately when its monetary cost is unknown. A route that declines every hard task must not look successful. Measure coverage over all submitted tasks.

| Available endpoints | Expected behavior |
| --- | --- |
| None | Explain which connection is missing. Retry discovery in the background. |
| Local only | Serve eligible work locally. Report failures without sending data elsewhere. |
| Cloud only | Use the authorized model within budget. Skip local evaluation. |
| One of each | Choose either directly or plan a bounded fallback. This is the primary scenario. |
| Many | Apply the same eligibility and scoring rules to every deployment. |

First release scope is non-streaming, single-turn text and structured extraction. Later stages add more tasks, models, and sessions. Training model weights, installing inference servers, acquiring credentials, and executing arbitrary user-generated programs are outside the router's initial scope.

## 2. System boundaries

~~~mermaid
flowchart LR
    Client --> Gateway --> Analyzer --> Planner
    Discovery --> Registry --> Planner
    Catalog --> Registry
    Planner --> Executor --> Adapters
    Adapters --> Validator
    Validator -->|eligible retry| Planner
    Validator -->|terminal result| Gateway
    Validator --> History --> Scorer --> Planner
    Scheduler --> Benchmarks --> Adapters
    Benchmarks --> Scorer
    History --> Evolution --> Benchmarks
~~~

| Component | Owns | Output |
| --- | --- | --- |
| Gateway | Client compatibility, cancellation, request IDs | Normalized task and policy |
| Discovery and registry | Endpoint identity, availability, metadata provenance | Deployment snapshots |
| Analyzer | Task classification and difficulty features | Task profile with uncertainty |
| Evaluation engine | Test selection, validators, resource profiling | Versioned observations |
| Scorer | Priors, verified history, calibration | Success estimate and evidence |
| Planner | Eligibility, strategy, cost comparison | Ordered attempt plan or refusal reason |
| Executor and adapters | Provider translation, deadlines, usage accounting | Attempt results |
| History and evolution | Outcome events, regression cases, candidate policies | Reproducible updates |

Keep evaluation callable independently of the gateway. Benchmarks target a specific deployment directly. They never pass through normal routing or fallback, which would contaminate scores.

## 3. Discovery and automatic defaults

1. On startup, read the cached registry and check known loopback endpoints with short timeouts. Use explicit adapters for llama.cpp and, after protocol verification, Strata. Do not scan the network. Reuse provider connections explicitly available to the client. A provider account listing many models does not authorize all of them.
2. Fetch model IDs, health, configured context, supported features, and runtime details where available. Start with [llama.cpp server properties](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) and [OpenAI model listing](https://developers.openai.com/api/reference/resources/models/methods/list). Add DeepSeek, Anthropic, and Qwen adapters incrementally. Verify each adapter with recorded, sanitized fixtures.
3. Match exact provider, model, and revision against a bundled catalog derived from official model cards, pricing pages, and documented evaluations. Store source URL, retrieval date, units, and version for each field. Validate updates, replace atomically, and retain the previous working copy. Offline startup uses cached data. Never include user prompts or private model paths in catalog requests.
4. Prefer effective runtime limits over optimistic published limits. Reserve space for the response and protocol overhead. Use conservative family estimates for missing capability data. Unknown features cannot satisfy mandatory requirements. Unknown price cannot satisfy a hard spending cap without a trusted upper bound.
5. Use a deployment fingerprint covering endpoint identity, model revision or digest, quantization, template, runtime version, context settings, and sampling profile. Treat aliases as mutable. On change, open a new evidence record, retain the old one, and schedule probes. If identity is incomplete, mark uncertainty and periodically rerun reference cases.
6. Serve requests without waiting for benchmarks. Rediscover after endpoint failures and periodically with backoff. Keep cloud credentials isolated by provider. Default to local-only when permission to transmit a request is unclear.

A cloud model can start with catalog estimates and learn from ordinary authorized requests. Paid background evaluations are disabled by default. An advertised 128K local model running with an 8K context receives an 8K ceiling, including output reserve.

## 4. Task analysis

Predict success per deployment and task. Difficulty is an input to that prediction. Start with deterministic features so classification is cheap, reproducible, and available offline.

| Signal | Examples | Routing implication |
| --- | --- | --- |
| Task family | Extraction, code, math, reasoning, instruction following | Select relevant evidence |
| Difficulty | Number of dependent operations, ambiguity, distractors, constraints | Select difficulty band |
| Scale | Input tokens, expected output, number of documents | Filter context and estimate cost |
| Required features | JSON schema, tools, language, modality | Filter unsupported endpoints |
| Verification | Known answer, executable check, partial check, none | Estimate risk of undetected errors |
| Continuity | Prior attempts, conversation dependencies, tool state | Preserve state and avoid repeated errors |

Initial bands are L1 for a direct operation, L2 for multiple constraints or competing values, and L3 for dependent steps or ambiguity. Split harder work into L4 and L5 only after collecting enough examples. A short contradictory invoice can be harder than a long document with one labeled amount.

Use caller-provided structured requirements when available. Otherwise infer them from request structure and content. For mixed tasks, require all necessary features and use conservative estimates for weakly supported subtasks. Record unknown classifications explicitly. Later train a small local predictor on verified examples, with time-separated validation and a rule-based fallback. Include classifier latency and compute in comparisons.

## 5. Local evaluation engine

### 5.1 Test bank

Start with 5 families × 3 bands × 5 cases = 75 cases. This is a screening suite. Five results in a cell give limited evidence. Store cases as versioned data with stable IDs, generator seeds where applicable, input, expected answer, scoring rule, timeout, output limit, and required features.

| Family | L1 | L2 | L3 | Primary check |
| --- | --- | --- | --- | --- |
| Instruction following | One format constraint | Several constraints | Conditional rules | Deterministic predicates |
| Extraction | Direct field | Distractors | Conflicting or missing fields | Parsed values and schema |
| Reasoning | Ordering | Linked deductions | Multiple interacting constraints | Independent solution checker |
| Mathematics | Arithmetic | Unit conversion | Multi-step calculation | Exact value or declared tolerance |
| Coding | Simple function | Boundary cases | Repair a defect | Isolated, hidden unit tests |

Example case in JSON format

~~~json
{
  "id": "extraction.due.002",
  "version": 1,
  "family": "extraction",
  "level": 2,
  "prompt": "Return only JSON with numeric key due. Subtotal $42. Tax $3. Amount due $45.",
  "expected": {"due": 45},
  "validator": "strict_json_equal_v1",
  "max_output_tokens": 64,
  "timeout_ms": 10000
}
~~~

Send only the prompt and inference parameters to the model. Reject extra keys, prose, or a string in place of a number for this case. Ignore JSON whitespace and key order. Record invalid output as a failed check. A broken validator produces an unknown outcome and a diagnostic.

Future suites cover summarization with required facts, translation, debugging, tool argument generation, long-context retrieval at varying positions, conversation state, and repeated-run consistency. Treat semantic similarity and model judges as weak signals until calibrated against trusted labels. Never run generated code on the host. Skip execution tests until an isolated runner provides no network or secrets, disposable storage, and resource limits.

### 5.2 Scheduling and performance

| Phase | Proposed budget | Trigger |
| --- | --- | --- |
| Static profile | No inference | Discovery |
| Quick screen | 10 cases drawn from the suite | New local fingerprint |
| Standard | Remaining applicable cases up to 75 total | Idle capacity |
| Extended | Optional bank of 200+ cases | Persistent uncertainty and spare resources |
| Targeted | Small batches within a compute budget | Drift or recurring verified failures |

Start at medium difficulty and probe neighboring levels based on results. Keep a fixed common subset for comparison. Report scores by band so adaptive sampling cannot inflate overall results. Reuse identical runs across phases. Record skipped cases separately. Pause background work for interactive demand, avoid unloading an active model, and resume from checkpoints. Use one background request at a time initially.

Track cold load, time to first token when observable, generation throughput, total duration, peak RAM and VRAM when available, effective context, timeouts, and output consistency. Record hardware and inference settings. Separate endpoint outages from wrong answers. Include outages in route reliability and latency estimates.

## 6. Scoring and evidence

Maintain a score per deployment, task family, difficulty band, and compatible validator version. Keep benchmark counts separate from production counts. Back off to a broader family estimate when samples are sparse. Display source, freshness, sample sizes, and uncertainty alongside the mean.

For binary verified outcomes use a Beta prior with mean p0 and weight w. Obtain p0 from relevant local checks, otherwise a comparable catalog profile, otherwise a weak family prior. Smooth small benchmark samples to avoid certainty at zero or one. With no evidence use Beta(1,1) and flag the estimate as unknown. Do not interpret unrelated public leaderboard scores as task success probabilities.

~~~text
alpha = w * p0 + verified_successes
beta  = w * (1 - p0) + verified_failures
estimated_success = alpha / (alpha + beta)
~~~

For p0 = 0.80 and w = 5, 18 successes and 2 failures produce 22 / 25 = 0.88. The weight is an initial tuning choice. A newly completed benchmark replaces the prior, then production evidence is reapplied once. Never count the same case as both sources. Use a lower posterior quantile for cautious decisions and show an interval. Validate calibration empirically because real requests are correlated and selectively routed.

| Observation | Treatment |
| --- | --- |
| Independent answer check passes or fails | Update corresponding correctness count |
| Valid JSON with unverified content | Update format score only |
| Timeout, endpoint outage | Update operational reliability |
| User correction or judge opinion | Store separately as weak feedback |
| No complaint, conversation continues | Unknown correctness |
| Retry succeeds | Credit only the successful attempt and record task recovery |

A live request usually lacks a reference answer. Track check coverage and estimated false acceptance using held-out labeled cases. A request that passes a format check is not necessarily correct. Keep unknown outcomes out of verified accuracy denominators.

## 7. Autonomous routing

### Completion time is a routing constraint

Estimate speed and correctness independently for every deployment, including cloud endpoints. A model can be accurate but too slow for the current request. Compute timing eligibility before selecting any strategy, including Economy.

~~~text
attempt time = queue wait + cold load + network overhead + prompt processing
             + predicted generated tokens / sustained generation rate + validation
mean route time = mean time(A) + P(retry after A) * mean time(B given retry)
~~~

Use seconds and tokens per second. Count hidden reasoning tokens where measurable. If observed time to first token already includes queueing, loading, transport and prompt processing, add only remaining generation and validation. Include gateway overhead once. Estimate output length by task family, difficulty and output limit. When internal work is opaque, fit end-to-end durations directly.

**Measurement.** Keep recent timings by deployment, hardware, input/output sizes, concurrency and warm/cold state. Refresh queue and residency at dispatch. Use observed wait or outstanding work divided by available throughput when the engine exposes no queue. Measure cloud congestion too. Separate idle benchmark speed from loaded service performance. Record cancellations and timeouts as incomplete observations, never as fast completions or proof of incorrectness.

**Cold start.** Use conservative catalog or hardware priors with an uncertainty flag, then short local probes and production measurements. Never divide by an unknown rate. Prefer a measured timely option over an unbounded estimate for interactive use when quality permits. With no estimates, allow a bounded attempt under the request deadline and report uncertainty. Decline if a mandatory admission bound cannot be established.

**Automatic time policy.** Default ordinary chat to interactive. Treat explicitly scheduled or background work as delay-tolerant. Never infer permission to wait overnight from a long prompt. First filter by hard constraints and quality policy. For each remaining route estimate its p95 completion time from comparable traces or replay of joint attempt and retry durations. During cold start label conservative estimates as provisional. Do not add separate p95s and call the sum a route p95.

- For interactive work without a supplied time target, initially keep routes within twice the fastest qualifying estimate, allowing at least 5 seconds of extra slack for short tasks. In seconds the ceiling is max(2 × fastest, fastest + 5). These are testable defaults. A caller's soft target replaces this heuristic.
- For background work allow slower plans within the job window. Apply any hard deadline in both modes. If no route meets a soft target, choose the fastest qualifying route and flag the expected delay. If no route fits a hard deadline, return a deadline error before dispatch. A latency estimate is probabilistic. Enforce the actual deadline with a monotonic clock.
- Rank only within this time envelope using the strategies below. Never spend beyond the cap or send local-only data externally to improve speed. With only a slow eligible model and no hard deadline, disclose its ETA and proceed.

**Retry time.** For a plan relying on fallback, reserve time for the second attempt and validation before starting the first. If the first attempt cannot reasonably fit the remaining slice, select a direct route. Recheck progress, queue load, remaining funds and time before any retry. Cancel a stalled first attempt at its cutoff. Retry only when safe, with no committed stream or uncertain tool effects. Keep billing liability for incomplete calls. Never silently start a parallel cloud request.

**Example.** With comparable correctness, local at 43,200 seconds and cloud at 180 seconds, the default interactive ceiling is 360 seconds. Cloud wins before price ranking. With a 14-hour background window the same local route can win on cost. With a 240-second deadline and a 180-second fallback reserve, at most 60 seconds remain for a local attempt including overhead.

Record predicted and observed duration, confidence, queue state, timing cutoff and selection reason in redacted diagnostics. Compare p50/p95 end-to-end time, deadline misses, prediction error, and the fraction of all submissions independently verified correct within the target. Report unknown correctness separately. Evaluate all policies against the same fixed workload targets to prevent moving the goalposts.


### Strategy choice

Privacy, authorization, supported features, context, deadlines, and hard spending limits apply to every attempt. Strategy changes cannot relax them. The following decision order resolves overlapping strategies.

1. **Quality** for high error impact, weak validation with substantial uncertainty, or a failed attempt. Prefer the strongest supported evidence of success among eligible choices.
2. **Economy** for readily checked tasks where the cheaper model has enough evidence to clear the quality target conservatively. Prefer the lowest expected cost.
3. **Balanced** for remaining cases. Compare single attempts and bounded fallback plans. Prefer the cheapest plan meeting the quality target, breaking ties by predicted completion time and then stable deployment ID.

For an initial experiment use a 90% target, the 10th posterior percentile for Economy, and a minimum of 20 comparable verified outcomes for that strategy. These are hypotheses to test, not service guarantees. Use Balanced or Quality during cold start. If no plan meets a soft target, choose the strongest eligible plan and expose uncertainty. Decline if a mandatory guarantee cannot be satisfied.

### Cost and quality model

~~~text
attempt cost = input tokens * input rate + predicted output tokens * output rate
             + measured local cost where priced + validation cost
expected cost(A then B) = cost(A) + P(retry after A) * cost(B given retry)
plan success = P(correct accepted A)
             + P(retry after A) * P(correct accepted B given retry)
~~~

Normalize prices to a common currency per token. Include any extra retry context. Estimate retry probability from observed validator and outage events. Incorrect answers can escape detection, and hard cases can defeat both models. Do not assume every error triggers fallback or that attempts are independent. With sparse evidence avoid promising a quality boost from retry.

Example with illustrative prices and sufficient time for both attempts

| Plan | Expected spend | Worst-case spend |
| --- | ---: | ---: |
| Strong model directly | $0.10 | $0.10 |
| Cheap first, 30% retry | $0.05 | $0.12 |
| Cheap first, 80% retry | $0.10 | $0.12 |

With a hard $0.10 cap the two-attempt plan is ineligible even at 30% retry. Reserve a conservative upper bound using output limits and provider billing rules before execution. Reconcile actual usage afterward. Use atomic reservations across concurrent requests.

### Attempt lifecycle

~~~text
profile = analyze(request)
eligible = filter(registry.snapshot(), profile, policy)
plan = choose(eligible, evidence, remaining_budget, deadline)
for attempt in plan, at most two distinct deployments:
    recheck eligibility, cancellation, time, and spend
    execute with timeout and validate
    record attempt and reconcile usage
    if accepted: return result with verification status
    if cancelled or unsafe to replay: stop
    if retryable: reassess in Quality mode within reserved limits
return explicit terminal status
~~~

Retry transient outages, truncation when a better context fit exists, malformed required output, or failed task checks. An unverified answer can be returned with an uncertainty flag when permitted. If verification is mandatory, stop unless another route can actually supply it. Never retry a policy refusal to bypass restrictions. Preserve original instructions and trusted validation diagnostics. Do not forward private local history to a cloud fallback without authorization.

For multi-turn work, retain the selected deployment while it remains suitable. Recheck context and permissions on each turn. Preserve tool call IDs and completed actions across a switch. Never replay an action with unknown side effects. Once streamed content has reached the client, report interruption instead of silently substituting a different answer.

## 8. Interfaces and persistence

Start with a local service and SQLite. Keep the evaluator and routing logic usable in-process. Bind to loopback by default. The proposed gateway supports a documented subset of OpenAI-style chat requests. Reject unsupported options explicitly.

| Interface | Purpose |
| --- | --- |
| POST /v1/chat/completions | Text chat with logical model auto, optional sessions, streaming or non-streaming client-run tool calls |
| GET /v1/models | Logical routing target and permitted models |
| GET /health | Readiness and endpoint health without credentials |
| GET /router/profiles | Local diagnostic view of capabilities and evidence |
| GET /router/requests/{id} | Authorized, redacted explanation of a routing decision |

~~~json
{
  "model": "auto",
  "messages": [
    {"role": "user", "content": "Extract the amount due as JSON. Amount due $45."}
  ],
  "stream": false
}
~~~

Keep normal client responses compatible. Return a request ID in a header and expose decision details through local diagnostics. Include strategy, reason codes, deployment IDs, estimated and observed usage, check coverage, and terminal status. Distinguish invalid request, no eligible model, exhausted budget, verification failure, timeout, and cancellation.

| Stored entity | Key and important fields |
| --- | --- |
| deployments | Fingerprint, provider, capabilities, effective limits, last seen |
| catalog_profiles | Model revision, field, value, source, fetched time |
| benchmark_runs | Run ID, fingerprint, suite and case version, seed, checker status, metrics |
| requests | Request ID, task features, policy version, outcome, elapsed time |
| attempts | Request ID and ordinal, deployment, strategy, prediction, reason, usage, cost |
| evidence | Unique event ID, attempt, label source, scope, validator version, outcome |
| scores | Deployment and task bucket, prior, counts, interval, updated time |
| policy_versions | Version, parameters, holdout metrics, active flag, rollback reference |

Persist attempt events before updating derived scores. Deduplicate by event ID and rebuild scores from events after interruption. Store no raw prompts, responses, credentials, or private paths in routine telemetry. Keep diagnostics local and support retention limits and deletion. Recompute affected scores after deletion. Scope histories by user or workspace if shared use is added.

## 9. Continuous improvement

1. Aggregate recurring failure patterns from minimal features, such as confusing an estimate with a final amount. Avoid storing the original invoice.
2. Generate synthetic variants with changed amounts, field order, irrelevant text, and missing values. Derive expected answers from independent generator data.
3. Reject duplicates, ambiguous labels, and uncheckable cases. Keep generated training cases separate from a frozen reference suite and unseen acceptance cases. Split related templates together to limit leakage.
4. Run affected tests locally under idle budgets. Probe underrepresented categories with synthetic tasks. Do not experiment on sensitive user requests or silently buy cloud evaluations.
5. Compare candidate rules or predictors on later verified data and controlled replay with known outcomes for each candidate model. Historical logs alone cannot reveal how unselected models would have performed.
6. Activate only versions passing the release gates. Retain the previous version and automatically roll back on quality, privacy, or budget regressions. Expose insufficient evidence instead of promoting an untested policy.

## 10. Delivery plan and acceptance tests

| Milestone | Deliverable | Exit test |
| --- | --- | --- |
| M0 · Replay harness | Mock local and cloud adapters, deterministic fixtures, cost ledger | Simulate errors, latency, and billing without network calls |
| M1 · Vertical slice | Time-aware planning, one local and one authorized cloud adapter, discovery, extraction, SQLite, automatic strategies and one retry | Start without router configuration, route before probes finish, verify correct and malformed outputs |
| M2 · Evaluation | Independent runner, 75-case bank, fingerprinting, scoring, idle scheduling | Swap model revision, preserve old scores, pause probes under load, reproduce the 88% scoring example |
| M3 · Broader routing | Multiple endpoints, provider adapters, context and session handling | Select a stronger local fallback, preserve history, prevent duplicate tool actions |
| M4 · Adaptive learning | Synthetic case generation, local predictor, version gates and rollback | Reject a regressive candidate and recover the previous policy automatically |

The [testing strategy](testing.md) defines the harness, milestone gates, and [E2E scenarios](../tests/scenarios.csv). Each milestone inherits the preceding tests.

### Required regression scenarios

- No endpoints, cloud only, local only, both, and unavailable primary. No request loops or duplicate billing events.
- Local-only request fails validation while a powerful cloud endpoint is healthy. Assert zero cloud calls.
- Local context advertised as 128K but configured for 8K. Reject oversized input before inference.
- Correct JSON with an incorrect amount. A semantic check fails. A schema-only check leaves correctness unknown.
- Local failure followed by successful cloud retry. Record two attempts, one completed task, and both costs.
- Deadline expires or caller cancels before retry. No second invocation.
- Unknown prices under a hard cap, concurrent requests competing for budget, and stale catalog updates. No overspend or silent zero pricing.
- Duplicate outcome event, interrupted score update, and changed model alias. No double counting or inherited deployment history.
- Background probes and user traffic compete for resources. Foreground requests take priority.

### Measuring whether routing helps

Compare local-only, cloud-only, and routed runs on the same labeled workloads with matched inference settings and permitted data. Include both cold-start and warmed-up results. Use mock billing in CI and explicitly budget any real cloud comparison.

Report correct completions per submitted task, total spend per correct completion, coverage, false acceptance, escalation rate, p50 and p95 latency, local compute time, and calibration by predicted probability band. Report unknown outcomes separately. If there are zero correct completions, cost per success is undefined. Break results down by task category to expose regressions hidden by averages.

Before promoting a policy, require zero hard-constraint violations, no regression beyond a predeclared quality tolerance, and evidence of lower cost or better reliability within the latency budget. Report sample sizes and uncertainty. Keep the baseline when evidence is inconclusive.

## 11. Decisions to validate during implementation

- Verify the Strata discovery contract and how each client conveys authorized cloud connections.
- The preview uses TypeScript on Node.js for HTTP cancellation, the built-in test runner and a path to SQLite. Python clients use the same HTTP contract. Revisit a separate SDK only if client needs justify it.
- Set workload-specific quality tolerances, idle budgets, retention periods, and acceptable latency using baseline measurements.
- Decide how to price local energy and hardware time. Until then report them separately from provider charges.
- Choose an isolated execution environment before enabling coding tests. Open-ended answer grading remains experimental.

## M5–M7 implementation boundaries

This section supersedes earlier rollout assumptions for the current build. See [release checks](results/m5-m7.md).

The planner estimates outage frequency and retry probability from up to 100 settled primary attempts over one hour for a deployment, family, difficulty and need. It starts using observed rates after five samples. After 20 successful routes per fallback identity it can use empirical end-to-end p95, including retries. This is conditional on completion. Failures still affect reliability. Deadline checks reserve retry time and repeat at dispatch. Soft targets guide ranking.

Catalog entries constrain context only. An exact revision takes priority over a generic match. The smallest available runtime, bundled and matched limit wins. Metadata cannot authorize a destination, set price, grant features or certify quality.

Two-label ticket and tool selections have a separate format check. For a fresh request with an eligible subscription alternative, the planner requires same-band evidence even on a short label request. Three or four fast successful screen probes can qualify early. Otherwise at least five benchmark observations and quality of 0.8 are required. Recent retryable failures, unknown local timing or an estimate over five seconds prevent the label preference. Ordinary ranking and time constraints still apply. Only returned label membership is checked, so accepted choices remain unknown. No labels or expected answers are stored in the decision.

Production correctness evidence uses the deployment fingerprint, validator version and difficulty. In addition to the invoice grammar, [checks](../src/checks.ts) cover bounded arithmetic, ASCII uppercasing, lookup in a table with unique keys, masking one simple email, arrival times, periodic signals, Python sequence indexing and explicit occurrence selection. Two invalid answers can schedule synthetic variants without retaining the original input. Other answers can remain unknown. Mandatory verification rejects unsupported tasks, tools and streaming before dispatch.

The fixed-cost learner uses up to 200 recent labeled primary attempts per template and needs at least 40 training examples. At startup POLICY_REPLAY can supply one local JSON replay of 200–5,000 independent later pairs. Use audit-subtotal-v1, audit-math-v1, audit-instruction-v1, audit-retrieval-v1, audit-redaction-v1, audit-arrival-v1, audit-cycle-v1, audit-index-v1 or audit-occurrence-v1 as template. See [format](../tests/policy-fixture.ts) and [thresholds](../src/gates.ts). Promotion and rollback are isolated by template. Inspect activeByTemplate on /router/policy. POLICY_BASELINE=1 resets active policies. Subscription routing uses observed evidence independently. No background cloud calls are made to generate missing pairs.
