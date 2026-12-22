# M9.0 — History and scoring contracts

Design proposal for [adaptive routing](adaptive-scoring.md). Schema 10 remains the running implementation. The names below describe logical records. They do not require a separate database, vector store, training service or bundled model.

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
2. Add a forward migration from schema 11. Legacy data remains readable and carries explicit missing coverage. Do not invent absent evidence. Test upgrade, restart, concurrent writes, interrupted commits, forgetting and restoration from a closed-ledger backup.
3. Verify the example above, corrected labels, unobserved alternatives, late evidence, clock ties and cross-deployment isolation. Rebuilding a profile at a historical cutoff must reproduce its original inputs or report incomplete provenance.
4. Run rule and optional learned scorers side by side on identical snapshots without a second provider call. Test invalid artifacts, scorer failure, model downgrades, cloud swaps, stale capacity and rollback. No learned scorer can promote itself.
5. Require independent evidence of improved decisions within the latency and storage budgets before activation. Keep the rule-only installation fully functional indefinitely.

## 7. Replay contract and migration order

Define three distinct operations. **Decision replay** reruns the old policy against frozen inputs to check reproducibility. **Shadow comparison** runs a new scorer over compatible features to discover changes. **Outcome comparison** requires independently observed paired answers to determine whether those changes help. Never report shadow agreement or disagreement as accuracy.

Each decision records a monotonically ordered ledger cutoff, registry revision, feature schema, scorer version, policy version, calibration version, ladder version and capture tier. Bind eligibility, timing, quotas, price and queue observations to the same snapshot. Record observation age and availability separately. For simultaneous events use commit sequence for visibility, wall time for expiry. An earlier observation arriving late cannot enter an earlier decision. Corrections replace the affected contribution once, including after restart.

Capture completeness is one of full, compact, dropped, legacy or erased. Full means all policy inputs for that scorer were retained, including its tie-break seed if applicable. A missing snapshot, erased feature or unavailable artifact downgrades replay completeness. Incomplete rows can still support compatible timing or accounting queries. Replays must never call live providers to fill missing data.

Migration order is additive schema, dual capture, reconciliation, shadow reads and finally opt-in policy activation. Maintain one authoritative billing writer. Make the join between a request and its chosen route durable even on crash. Test duplicate events, clock ties, a crash between attempt and settlement, and deletion followed by replay. Legacy grades with insufficient scope remain historical evidence only.
