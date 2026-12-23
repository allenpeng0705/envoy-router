# M9.0 — History and scoring contracts

Working contract for [adaptive routing](adaptive-scoring.md). The running ledger uses schema 14. [M9.0a](results/m90.md) implements an optional in-memory subset for controlled tests. [M9.0b](results/m90b.md) adds optional durable capture of the same score vectors. [M9.0c](results/m90c.md) adds opt-in replay of the baseline planner after candidate admission. The names below describe logical records. They do not require a separate database, vector store, training service or bundled model.

The [M9.2 diagnostic ladder](results/m92.md) uses `difficulty-v1` and a separate content digest. Historical decisions retain `heuristic-v1` and their original bands. A task band alone cannot certify a new request score or relabel historical outcomes.

## M9 paired evaluation

The [paired evaluation](results/m9-complete.md) added independent extraction groups at levels 50 and 75 and a separate 240-item holdout. The [small/middle evaluation](results/m9-v2.md) used a new holdout on llama.cpp and Strata. The [closer-speed Ollama evaluation](results/m9-v3.md) used another holdout on `gemma4:latest` and `gemma4:12b`. Changed decisions are graded only with independent paired answers. Shadow agreement is not accuracy. All three frozen `adaptive-v1` runs stayed ineligible, so live dispatch stays on the baseline planner.

## M9.9 paired outcomes and shortlist comparison

Changed decisions are graded only with independent paired answers. Shadow agreement is not accuracy. A diagnostic shortlist is compared with exhaustive selection and does not enter live dispatch. At that step the extraction bank still could not hold the cold margin, and the paired sample could not activate a route.

## M9.8 identity restoration

Capability curves, production samples and timings follow the deployment fingerprint. A swap starts empty. Switching back restores only that fingerprint's still-fresh evidence. A provisional cloud alias keeps the drift penalty.

## M9.7 operating limits

Context admission adds a 128-token estimation guard and, for structured invoice requests, the serialized response schema. A deadline shorter than the planned ETA declines before dispatch. Metered reservations stay atomic under concurrency. These checks do not change shadow score authority.

## M9.6 production evidence

Each capability candidate stores `production-evidence-v1` primary and recovery samples. Successes never raise a bound. An unexpected verified primary failure withdraws a clearing comparison. Recovery stays separate.

## M9.5 margin shadow

Each capability candidate also stores a `margin-v1` diagnostic. It uses the frozen comparison rows, the request status and whether the deployment identity is provisional. Headroom is recorded only for comparable curves. A `holds` margin is not a routing decision.

## M9.4 capability shadow

The optional `capabilityShadow` object sits alongside `requestShadow`. It uses `capability-compare-v1` and the same `difficulty-v1` ladder. Capture freezes compact probe and reference curves for each admitted candidate, then compares them with the request requirement. Candidate IDs stay snapshot-local. Screening priors never enter the comparison. A candidate `clears` only when every measured compatible curve has a lower bound at least as high as the required point. Missing bounds, untested levels, context-band mismatches and abstentions stay insufficient. Shadow verification recomputes the comparison from the frozen curves and omits incompatible records. It cannot change the recorded route.

## M9.3 request shadow

The optional `requestShadow` object sits alongside the original candidate snapshot. It has its own `request-features-v1` dictionary, `request-rules-v1` scorer and `difficulty-v1` ladder. It is computed once before reservation for a request with history enabled. All replans reuse it. Missing identity or dropped capture retains the existing coverage semantics. Baseline replay uses only its original fields. Shadow verification reruns the deterministic rules against bounded features and omits incompatible estimates from use. It cannot replay text extraction.

| Feature | Representation |
| --- | --- |
| input, output, turns | Four bins each. Input uses admission estimate less the fixed 512 reserve, with inclusive boundaries 256, 1024 and 4096. Estimated output boundaries are 16, 128 and 512. Message count boundaries are 1, 3 and 8. |
| tools, sources, files, constraints, operations, numbers, relations | Integers from 0 to 3, with 3 meaning at least three. Tools counts declared functions. Other counts use lexical matches. These can miss implicit dependencies. |
| script | Coarse writing system signal. Latin script does not establish English fluency or identify the language. |
| clipped, continued, hasTools, system, checked, nonUser | Booleans for incomplete scanning, previous conversational turns, tool context, system instructions, deterministic check availability and final role. |
| intents, cues | Ordered, duplicate-free allowlists of inferred tracks and markers. See [rules](../src/request-score.ts). Never include matched text. |

The extractor reads at most eight recent messages and 4,096 UTF-16 code units in total, newest first. It reuses existing admission size estimates. It does not inspect tool definitions or arguments. These bounds apply to the additional assessment. Existing request parsing, validation and context accounting still process the full request. Truncated, unsupported and mixed requests can retain diagnostic requirements while abstaining. No language model, database lookup or remote call is involved in computing the estimate. A stored estimate includes required tracks and points, uncertainty categories, an out-of-distribution flag and abstention reasons. These are diagnostic signals without calibrated success probabilities.

## Current score input v1

The [implementation](../src/score-snapshot.ts) uses `envoy-score-v1` with `baseline-v4`. Unknown versions and extra fields invalidate replay. Candidate IDs are zero-based indices local to a single snapshot. A scorer receives frozen inputs and returns exactly one pair of finite values in [0, 1] for each ID, in any order. A failed or incompatible optional scorer falls back to the baseline calculation. Use trusted synchronous scorer code only in offline tests.

| Fields | Meaning |
| --- | --- |
| family, difficulty, need, checked, tools, short | Capability family, existing heuristic level 1–3, routing need and three booleans. Checked means a value check is available before inference. |
| inputBand, outputBand, turnBand | Bands 0–3 with inclusive upper edges of 256/1024/4096 for estimated input units, 16/128/512 for estimated output tokens, and 1/3/8 for message count. Band 3 is above the final edge. Input uses the gateway byte estimate minus its 512-unit reserve. |
| kind, quality, lower, support | Deployment kind, quality estimate, lower confidence bound and evidence count. |
| etaSeconds, queueSeconds, costMicrodollars | Expected primary duration including any queue, current queue delay and quoted cost in integer microdollars. |
| samples, outages, retryable | Recent operational sample and failure counts. Missing numeric inputs are null. Zero remains an observation. |
| effective, latency | Baseline outputs for availability-adjusted quality and normalized speed. Neither is a calibrated success probability. |

A snapshot keeps the selected primary and planned recovery IDs plus an exclusion count outside the scoring input. IDs reveal no connection or credential. No outcome, grade or provider response enters the input. The candidate list covers individual admission checks after replanning. Pair eligibility and full policy state stay outside the scorer input. The separate `eligible-v1` record includes the anonymized ordering of origins, model names and accounts, snapshot-local deployment aliases, recovery and timing inputs, policy constraints, a registry digest, the ladder version and the recorded plan for comparison. No learned calibration is active. The replay command reruns the baseline on this admitted set. It never repeats admission against current resources.

A full capture reads candidate profiles and the grade revision cutoff in a single SQLite read transaction. The snapshot stores the prior and sufficient evidence counts for each fitted quality estimate. Replay recomputes the posterior and checks the original quality and lower bound. Operational counts, timing observations and the warning from easier math are frozen. Historical reconstruction covers the profiles used in the decision. It cannot rebuild arbitrary uncaptured timestamps or historical raw probe sets.

Schema 14 keeps ordered grade revisions. The current grade remains one row per request. Its revision history uses an increasing sequence for visibility and a UTC availability time in milliseconds. Grades imported from older ledgers have unknown availability. Only post-migration cutoffs can establish their visibility. The event sequence orders grades, while the existing score history sequence orders captured reservations.

## What we need to answer later

For any retained decision, we should be able to explain what was known at the time, which deployments were feasible, why one was chosen, what happened on each attempt, and which later evidence changed the next decision. A new scorer should be able to replay the same inputs without seeing the answer.

Start with one local SQLite ledger, bounded in-memory scoring snapshots and an offline reader. Keep the existing requests, attempts, probes and billing records authoritative for what actually ran. Schema 10 stores selected decision details as JSON and measurements on attempts. It does not provide a complete historical feature vector for every candidate. Never reconstruct a missing historical prediction from today's profile.

## 1. Separate observations, estimates and policy

| Layer | Examples | Update rule |
|---|---|---|
| Observations | Prompt length band, detected operations, measured wait, validator result, runtime context | Record source, observation time and when the observation became available. Corrections supersede earlier evidence. |
| Estimates | Task difficulty, model capability, uncertainty, expected time, probability of a detected failure | Record scorer and calibration versions. Preserve the estimate used at dispatch. Recomputable profiles live separately. |
| Policy | Minimum margin, risk tolerance, context and privacy rules, budget, ranking weights | Version independently. A preference change must not relabel earlier outcomes. |
| Decision | Eligible set, limiting dimension, selected deployment and fallback, strategy | Record the actual choice separately from any shadow proposal. |
| Outcome | Attempts, grades, spent units and final completion | Link to the precise attempt. A successful recovery never turns the first attempt into a success. |

The same request features can be scored by rules today and by a small pretrained model later. The same model prediction can be tested with different margins without retraining it.

## 2. Proposed records and keys

Use opaque local IDs. Use UTC time for joins and expiry, monotonic elapsed milliseconds for durations, integer microdollars with explicit currency for normalized spend, separate token counts and subscription calls. Missing is distinct from zero. Every immutable revision carries a schema version.

| Record | Key and important fields | Purpose |
|---|---|---|
| Connection and deployment | connection ID, deployment ID, revision ID, model fingerprint, effective interval, resource, billing and failure groups | A stable deployment slot can point to different model revisions over time. Credentials remain in connection configuration outside history. |
| Runtime revision | runtime ID, deployment revision, engine, hardware class, context, quantization, generation settings, timing epoch | Separate hardware timing changes from answer-affecting changes. Use existing fingerprint rules as a conservative boundary until equivalence is proved. |
| Feature dictionary | feature schema ID, stable field IDs, names, types, ranges, missing rules, units, extraction cost and privacy class | Never reuse an ID for a different meaning. Keep low-cardinality enums and versioned bins. |
| Decision inputs | request ID, decision ordinal, observed time, feature schema, feature values, missing flags, applicable policy ID and candidate snapshot ID | Freeze inputs before dispatch. Record a new ordinal for a replan. Do not retain user text. |
| Candidate snapshot | snapshot ID, deployment revision IDs, runtime and profile versions, catalog and price versions | Reuse unchanged membership and metadata across requests. Keep excluded candidates identifiable through reason codes. |
| Candidate estimates | decision ID, candidate ID, scorer ID, dimension requirements, capability, margin components, latency bounds, cost range, eligibility and reason codes | Record what was predicted, including rejected alternatives where retained. Never assign an outcome to an uncalled candidate. |
| Route decision | decision ID, primary and alternate IDs, strategy, reservation reference, decision reason, optional shadow choice | Link to requests. Record score time separately from inference time. |
| Attempt observation | existing request ID and ordinal, deployment revision, decision ID, actual queue, load, prompt, generation and validation times, finish reason, usage | Record actual execution once. Store absent telemetry as unknown. Keep failed and cancelled attempts. |
| Evidence | evidence ID, attempt or synthetic case ID, source, validator and rubric versions, coverage, grade, occurred time, available time, superseded ID | One authoritative current grade per evaluation contract and attempt. Keep disagreements, weak signals and outages separate. |
| Profile revision | deployment revision, dimension, difficulty band, language, context band, epoch, evidence cutoff, support counts, fitted capability, bounds, timing and drift state | Derived snapshot. Store provenance and publish atomically. Persist only observed combinations. |
| Scorer and release | scorer ID, feature and ladder versions, supported slices, calibration ID, artifact digest, evaluation report, status, predecessor | Keep model weights, policy approval and rollback independent. |

Index decisions by time, observations by deployment and time, evidence by attempt and availability, and profiles by revision and slice. Enforce unique attempt ordinals and idempotent evidence ingestion. Keep candidate detail out of the billing transaction when possible. Commit the chosen route and minimal replay inputs with reservation. Use a bounded queue for optional detail and record drops. Never lose accounting or block inference because verbose telemetry is full.

## 3. Feature contract and scorer boundary

The first implementation should expose typed TypeScript interfaces. The following sketch describes data flow, not an executable API.

```ts
interface Scorer {
  readonly manifest: ScorerManifest
  scoreTask(input: RequestFeatures): TaskEstimate
  scoreCandidates(input: RequestFeatures, task: TaskEstimate,
    candidates: readonly CandidateFeatures[]): readonly CandidateEstimate[]
}
```

- Request features include estimated input and requested output bands, turn depth, source and file counts, languages, operations, constraints, code presence, tool requirements and ambiguity. Separate facts from inferred intent. Exact lengths needed for admission can remain transient.
- Task estimates contain essential dimensions, difficulty per dimension, confidence or abstention, unknown requirements and out-of-distribution flags. Score a request once per scorer, independent of candidate count.
- Candidate features contain compatible priors, profile support, freshness, runtime load, current capacity and observed reliability. Use a shared feature dictionary for local and cloud. Neither location nor parameter count alone determines correctness.
- Candidate estimates contain capability by dimension, uncertainty, optional calibrated probability of acceptable completion, predicted latency and reason codes. Omit probabilities until calibrated. A 70-point capability score is not 70% success.
- The policy owns hard constraints, margins, confidence thresholds, reservations, fallback and final ranking. The scorer cannot authorize a connection, relax privacy, enlarge a context window or dispatch inference.

Every output must identify its candidate by snapshot-local ID. Reject duplicate, missing, foreign and non-finite results. Never zip by array position. A manifest declares compatible feature, dimension, ladder and calibration versions, required inputs, missing-value behavior and supported slices. If a required value is unavailable, abstain or use the rule scorer. Preserve rejected candidates outside the model so a scorer cannot reintroduce them.

Separate optional text encoding from the numeric interface. An encoder may emit task features in memory. It has no history writer or network access. Record the encoder version and allowed coarse outputs only. A historical row without required encoder inputs can test a compatible downstream ranker, but cannot evaluate a new encoder. Mark that replay partial.

Start with transparent rules. Later compare a small tabular model against those rules using the identical feature matrix. A compact pretrained language encoder is a separate optional path for intent or difficulty. It may inspect bounded text locally in memory only. It cannot recover historical text from numeric features. Training or replay requiring text must use synthetic, licensed or explicitly opted-in corpora. Do not silently begin storing prompts, token IDs or embeddings.

A pretrained task model can estimate required skills. An outcome model estimates success for a particular deployment given those requirements. An optional answer evaluator runs offline and produces separate weak evidence. Do not interpret any of these as the others.

### Example of an observed decision

A local extractor clears the extraction threshold by six points. An authorized cloud alternate also fits. Attempt one returns an incorrect amount in 310 ms. The independent value check fails. Attempt two on cloud returns the correct amount in 840 ms.

| Learning view | Records contributed |
|---|---|
| Request difficulty | One feature vector and one original prediction. No automatic hard label from one failure. |
| First-attempt accuracy | One local failure for this exact validator and difficulty band. |
| Recovery accuracy | One cloud success conditional on local failure. No cloud-first success sample. |
| Whole-route utility | One correct completion with two attempts, actual wall time including validation and one cloud call. |
| Other deployments | Predictions if captured. No correctness labels. |

## 4. Learning safely

Build as-of datasets from a consistent read snapshot. For a decision at time T, features may use only evidence available before T. Outcomes and later corrections join as labels after features are frozen. Do not use the winning model, fallback event, observed latency or final grade as pre-dispatch features.

Maintain separate targets for verified correctness, availability, latency distribution, detected retry probability and whole-route success by deadline. A timeout is a deadline miss and a censored duration, not an observed semantic failure. Unknown answers remain unlabeled. Session continuation and silence never promote a model. Keep primary, fallback, synthetic and human-reviewed samples distinguishable.

Selection bias matters. Historical logs mostly show the chosen model. Record the candidate set, exclusions, selection policy and actual sampling probability if a randomized experiment exists. Deterministic choices provide no evidence for unchosen outcomes. Use controlled paired synthetic workloads to estimate counterfactual quality. Never train a router simply to imitate its previous choices.

Split by source group and time. Keep related variants and turns together. Hold out whole deployments and model families to test transfer. Keep final approval sets separate from development and calibration. Evaluate quality and latency on changed routes and on the full workload. Track unknown coverage, false local acceptance, unnecessary cloud calls, p95, calibration error and cost per acceptable completion.

Start margins conservatively. Reduce only for the matching slice after sufficient independent successes and stable calibration. Widen quickly after unexpected verified errors or drift. A model replacement creates a new revision. A previously known revision may restore compatible evidence. A changed provider alias with uncertain identity stays provisional. Maintain older snapshots for rollback within retention limits.

## 5. Privacy, storage and performance

Default to local-only history. Do not persist prompts, answers, embeddings, raw endpoints, API keys, file paths, tools' arguments or free-form errors in the new records. Treat derived features as sensitive. Keep existing billing and session retention separate. Provide independent controls for history collection, export, retention, deletion and optional model training. Export requires an explicit action and a versioned allowlist.

Use two capture tiers. The compact tier records the chosen route, alternate, version IDs, bounded features and rejection counts. The detailed tier records all candidate vectors on sampled decisions and controlled offline runs. Record sampling and completeness. Compact rows alone may not support exact replay. Never silently fill missing candidates. At 10,000 decisions per day and 32 candidates, full capture creates 320,000 candidate records daily. Sampling 1% reduces detailed rows to about 3,200. Measure actual bytes, write latency and compaction before fixing defaults.

Forgetting a deployment must remove its candidate details, derived profiles, cached scores and relevant training examples, scrub associations and invalidate affected locally trained artifacts. Preserve required billing totals. Track dataset lineage so deleted evidence cannot return during a rebuild. Explicitly account for backups and exported copies in deletion documentation.

Keep scoring snapshots in memory. Update profiles asynchronously and swap a complete version atomically. A new scorer loads only after compatibility, integrity, resource and output checks. On unsupported schema, stale input, invalid number, timeout or unavailable optional runtime, use the rule scorer. Always recheck current hard constraints. Benchmark end-to-end selection and telemetry separately at 1, 2, 4, 16 and 64 deployments. Retain the proposed ordinary scoring targets of under 1 ms median and 5 ms p95 with no remote calls.

## 6. Delivery gates before changing dispatch

1. Document and test feature schema v1, missing values, units, version changes and log redaction. Freeze an M8 replay with unchanged provider calls and charges.
2. Add a forward migration from schema 12, including upgrade coverage for schema 11. Legacy data remains readable and carries explicit missing coverage. Do not invent absent evidence. Test upgrade, restart, concurrent writes, interrupted commits, forgetting and restoration from a closed-ledger backup.
3. Verify the example above, corrected labels, unobserved alternatives, late evidence, clock ties and cross-deployment isolation. Rebuilding a profile at a historical cutoff must reproduce its original inputs or report incomplete provenance.
4. Run rule and optional learned scorers side by side on identical snapshots without a second provider call. Test invalid artifacts, scorer failure, model downgrades, cloud swaps, stale capacity and rollback. No learned scorer can promote itself.
5. Require independent evidence of improved decisions within the latency and storage budgets before activation. Keep the rule-only installation fully functional indefinitely.

## 7. Replay contract and migration order

Define three distinct operations. **Decision replay** reruns the old policy against frozen inputs to check reproducibility. **Shadow comparison** runs a new scorer over compatible features to discover changes. **Outcome comparison** requires independently observed paired answers to determine whether those changes help. Never report shadow agreement or disagreement as accuracy.

Each decision records a monotonically ordered ledger cutoff, registry revision, feature schema, scorer version, policy version, calibration version, ladder version and capture tier. Bind eligibility, timing, quotas, price and queue observations to the same snapshot. Record observation age and availability separately. For simultaneous events use commit sequence for visibility, wall time for expiry. An earlier observation arriving late cannot enter an earlier decision. Corrections replace the affected contribution once, including after restart.

Capture completeness is one of full, compact, dropped, legacy or erased. Full means all policy inputs for that scorer were retained, including its tie-break seed if applicable. A missing snapshot, erased feature or unavailable artifact downgrades replay completeness. Incomplete rows can still support compatible timing or accounting queries. Replays must never call live providers to fill missing data.

Migration order is additive schema, dual capture, reconciliation, shadow reads and finally opt-in policy activation. Maintain one authoritative billing writer. Make the join between a request and its chosen route durable even on crash. Test duplicate events, clock ties, a crash between attempt and settlement, and deletion followed by replay. Legacy grades with insufficient scope remain historical evidence only.
