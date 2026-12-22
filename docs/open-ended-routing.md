# M8 proposal — Routing open-ended work

**Status** See the [M8.1–2 replay](results/m8-shadow.md) and [M8.3–5 implementation report](results/m8-release.md). Calibration and guarded selection have been tested with synthetic approvals. No real semantic override or code runner is approved. The sections below describe the target design.

## Decision

Start with short, source-grounded summaries. They have a source against which reviewers can check omissions and inventions. Introduce creative writing and code generation as separate evaluation tracks. Each track must earn its own routing permissions. Keep the existing three strategies and two-attempt limit.

The router makes two different decisions.

1. **Before dispatch**, is this deployment likely to produce a useful answer to this kind of request within the available time?
2. **Before delivery**, is there a specific reason to reject this answer?

A model can qualify for the first decision while its individual answer remains unverified. A local model that passes all arithmetic checks has no summary evidence. A short request such as “Prove this algorithm terminates” can still require substantial reasoning. A second generation helps only if the system knows when to request it.

### What the user experiences

| Situation | Proposed behavior |
|---|---|
| First run with a local engine and an included subscription | Use the strongest eligible route for unfamiliar semantic work. Prioritize relevant synthetic local probes during idle time. Never delay the request to finish profiling. |
| Returning deployment with a current, validated profile | Reuse evidence immediately for matching requests. Compare quality and end-to-end time, including the risk of a retry. |
| Local only or confidential request | Keep data local. Return an answer marked unknown when permitted. If verification is mandatory and unavailable, decline before inference. |
| Cloud only | Use the selected authorized endpoint subject to the same quality, privacy, time and budget rules. No duplicate inference for scoring. |
| Neither route qualifies | Preserve hard constraints. For optional preferences, choose the strongest eligible route and disclose uncertainty. When no eligible route remains, return the existing admission error. |

**No setup by default.** No judge credentials, runtime reference answers, user ratings, or new billing configuration are required. Automatic evaluation can improve the routing decision without collecting user content. Some deployments may never qualify for autonomous semantic routing. Keep that state visible.

## 1. Define the work before scoring it

Extend [task analysis](../src/plan.ts) with a versioned descriptor. Run existing exact and label checks first when their full grammar matches. Derive task attributes locally without model calls. Use an explicit operation supplied by a trusted client if available, subject to consistency checks. An instruction inside quoted source material cannot authorize a change of destination or privacy.

| Attribute | First implementation |
|---|---|
| Family and subtype | Grounded summary, constrained creative draft, self-contained code generation, mixed, or unknown. Distinguish generation from code review and execution. |
| Scope | Single source or multiple sources, single turn or continuation, tool use, external facts required, ambiguous source boundary. |
| Input and output | Estimate source tokens and requested output separately. Reserve protocol overhead. Bucket source size at 512 and 2,048 tokens and requested output at 128 and 512. Keep actual counts for timing where available. |
| Difficulty | Raise for conflicting facts, exceptions, multi-step transformations, long dependencies, unfamiliar language, or strict simultaneous constraints. Never infer ease solely from prompt length. |
| Coverage | Exact value, allowed label, explicit structure, or none. Track semantic evaluation separately. |
| Uncertainty | Record unknown intent, unsupported language, novel combinations and missing measurements as reason codes. Avoid forcing a family assignment. |

**First eligible slice** — Single-turn, non-streaming English summary with one explicitly delimited source of up to 512 estimated tokens, output up to 128 tokens, no external facts, no tools or session state, and no high-consequence use indicated. If a bound cannot be established, leave this slice. Treat conflicting or instruction-like content conservatively. Language, size and risk detection are fallible. An estimated low risk never overrides an explicit restriction.

Keep ordinary chat, short exact answers and existing session behavior covered by regression tests. During shadow evaluation log which requests the new classifier would divert from today's cheap route. Once enabled, uncertain semantic requests use Quality. Requests with hard constraints remain subject to feasibility even under Quality.

## 2. Evidence by task family

| Family | Synthetic local screen | Independent release evaluation | What a production check can establish |
|---|---|---|---|
| Grounded summary | Short documents with dates, amounts, negations, corrected numbers and distractors. Change entity names and ordering. | Blinded reviewers check required facts, entity relationships, contradictions, unsupported claims and useful compression. | Parseable structure and explicit limits. A new number is a warning unless the contract explicitly forbids derived or reformatted numbers. |
| Creative draft | Briefs with required phrases, exclusions, line counts, tone and audience. Include constraints that compete. | Blinded comparison with ties allowed. Rate relevance, coherence, style and originality separately from mechanical compliance. | Exact constraints such as line count. Fluency and keyword overlap cannot certify quality. |
| Code generation | Small pure functions with language, interface and examples. Include off-by-one and malformed input cases. | Trusted offline runner with hidden tests and resource limits, plus review for requirements outside the tests. | Parsing or a matching signature alone gives structure coverage. Passing tests measures only their defined scope. |

**Example summary fixture.** The draft says “12 crates on Friday”. A correction says “9 crates on Monday, payment still pending”. A passing answer preserves the count, day and payment status without presenting the superseded plan as current. “9 crates on Monday, payment received” passes a number check and fails the semantic rubric. Include an answer quoting both plans accurately, a correct paraphrase and a concise answer missing the pending payment. This tests the evaluator as well as the model.

For summaries, define required and optional facts before inference. A pass requires all required facts, no material contradiction or unsupported claim, and adherence to mandatory instructions. Missing critical facts and invented commitments are severe errors. For creative work, a valid draft can still lose a preference comparison. For code, untested behavior stays unknown.

Code execution is out of scope for the gateway. Until a separate isolated runner is reviewed and available, report executable cases as unsupported. Never run generated code on the host. The runner design must provide disposable isolation, no credentials, no network or host mounts, bounded CPU, memory, output and wall time, and teardown after every case. Infrastructure failures are not model failures.

## 3. Build useful evidence without user intervention

1. **Restore** a compatible profile on startup. Match the deployment fingerprint, model revision, engine configuration, quantization, generation settings, evaluator version, task slice and suite digest. A model change invalidates transferred eligibility. A hardware or queue change requires renewed latency evidence. If identity is provisional, keep it in shadow for semantic use.
2. **Screen** a newly requested family with up to three short, synthetic examples under the existing idle scheduler and hourly dispatch cap. Foreground work interrupts probes. Resume missing cases only. A slow or failed screen can disqualify a route early. Three successes may prioritize further evaluation but cannot prove semantic competence.
3. **Profile** using a versioned bank with answer keys, adversarial distractors and matched negative examples. Count unique source groups. Repetitions estimate consistency and timing, never additional independent successes. Do not generate benchmark prompts from private requests.
4. **Calibrate offline** against independently labeled outputs from multiple strong, weak, slow and shifted deployments. One candidate is a simple monotone mapping from screen results and input characteristics to a conservative pass estimate. Compare it against a family-only baseline before adding complexity. Use separate development, calibration and final holdout groups. Leave whole model families out when testing transfer.
5. **Distribute** a versioned, read-only calibration artifact with the router release. Include model/configuration support, feature ranges, sample counts, quality bounds, timing coverage, evaluator digest, expiration and release report ID. Only a matching artifact that passed release gates can enable automatic local preference. A user-editable context catalog cannot supply this authorization. First release permits exact tested deployment configurations only. Unseen architectures remain in shadow until a transfer rule independently passes the same gates.
6. **Observe** actual latency, timeouts, refusals, deterministic failures and recoveries. Use these to update availability and timing, or suspend eligibility. Never count silence, HTTP success or absence of a retry as semantic approval. Requalification after a semantic regression requires fresh independent evidence.

The release team owns calibrated artifacts. An installation can select one automatically. Without a compatible artifact it can still learn speed and screen capability locally. It must not infer a high semantic score from its own ungraded traffic. No automatic cloud comparisons, training jobs, or external metadata downloads are added.

### Optional evaluators and feedback

See the [semantic judge discussion draft](semantic-judge.md) for the proposed offline pilot, calibration gates and review workflow.

Start with independent human labels for the release corpus. Have two reviewers grade randomized, anonymous answers using the same frozen rubric. Resolve disagreements with a third review. Keep unresolved items visible and block promotion if the planned evaluation cannot be completed.

A future judge must be calibrated separately by family, language and candidate model. Run negative controls with plausible factual reversals, verbosity changes, swapped answer order and instructions embedded in the source. Report disagreement, abstention and false acceptance against human labels. A model grading itself, a repeated generation, embedding similarity and voluntary feedback are weak signals. None can write verified success or directly promote a route. Default production path makes zero judge calls. Any future cloud judge requires separate authorization and accounting.

## 4. Admission, ranking and recovery

Keep hard constraints in [plan](../src/plan.ts) and every dispatch in [router](../src/router.ts). Score feasible routes only.

1. Filter by authorization, privacy, context, feature support, deadline, available quota and worst-case spending. Mandatory verification rejects unsupported tasks before dispatch. Neither an artifact nor an allowed label provides per-answer verification.
2. For an unfamiliar or hard semantic request, use **Quality**. Prefer the strongest eligible deployment under current priors and independent evidence. No exploratory local attempt on unchecked work just because a cloud retry is available.
3. For a matching validated slice, use **Balanced**. Compare the conservative end-to-end probability of an acceptable answer by the target time. Account for input processing, output generation, queueing, validation and any recovery. Do not use short-answer timing for a long summary. If timing evidence is insufficient, stay with Quality.
4. For a subscription, prefer local only after quality gates pass and its predicted p95 fits the target and is within the validated latency margin of the direct route. Break comparable ties by fewer included calls. For metered cloud, minimize expected spend per acceptable completion subject to the same gates. **Economy** remains limited to existing independently checked work in M8.
5. Recheck identity, queue, remaining time, reservation and cancellation before a second dispatch. Permit one retry for transport failures, truncation where recoverable or an objective contract breach. Preserve the original request and its restrictions. Never forward a rejected draft by default. Never retry a policy refusal, after streaming output, or to duplicate a side effect.
6. Record the actual result and coverage. A good-looking answer with no independent verification remains `unknown`. Do not convert estimated probability into a verified label.

For two-attempt planning, estimate from paired observations on the same task distribution:

```text
P(success by target) =
    P(first accepted, correct and on time)
  + P(retry triggered) × P(recovery correct and on time | retry triggered)

E(total time) = E(first attempt and validation)
              + P(retry triggered) × E(additional time | retry triggered)
```

A wrong answer that passed format validation belongs to neither success term. Estimate p95 from complete route observations or paired replay. Do not add percentiles or assume independent model failures. If conditional recovery data is sparse, do not award an assumed benefit for retry.

**Worked example with hypothetical data.** Out of 100 requests, a local model returns 90 answers that pass format checks. Reviewers find that 84 of those are correct and timely. Ten requests trigger a retry, eight of which succeed on time. The route delivers 92 acceptable completions, consumes ten cloud calls and silently returns six wrong answers. Even if this route is faster and uses far fewer calls, its observed success rate already falls below the proposed 95% floor. A format-only report would have hidden all six errors.

## 5. State, diagnostics and rollback

Proposed additions to the current SQLite schema are additive. Keep existing exact validator buckets and invoice learning untouched.

| Record | Fields and lifecycle |
|---|---|
| Semantic profile | Deployment fingerprint, slice, classifier/suite/evaluator versions, unique groups, pass/fail/unknown/unsupported counts, calibrated lower bound, artifact ID and expiry. |
| Timing profile | Hardware and runtime identity, input/output bands, warm state, queue, total duration including failed attempts and validation, observed sample count. Separate successful completion times from timeout rates. |
| Policy activation | Baseline and candidate versions, slice, eligibility state, immutable evaluation report reference, activated time, rollback reason. Atomic per deployment and slice. |
| Decision trace | Existing request ID, chosen strategy, coverage, decision reason, evidence source, estimated time, uncertainty, fallback trigger and shadow route. No source, answer, embeddings or raw user feedback. |

Proposed states are `unassessed → screening → shadow → eligible`. Any state can become `suspended`. A changed model starts unassessed. An expired artifact returns to shadow. Initial activation needs both a matching approved artifact and passing runtime checks. A shadow decision is a computation only. It never sends the request to a second provider. A counterfactual answer is unavailable unless separately collected on authorized offline fixtures.

Use existing profile, policy and request diagnostics. Example reasons include `semantic_no_evidence`, `semantic_out_of_scope`, `semantic_timing_unknown`, `semantic_local_qualified` and `semantic_suspended`. Explain missing evidence without exposing user content. Forgetting a deployment deletes derived profiles, associations and active policies while preserving required billing records. Test migration from schema 9, crash recovery, concurrent activation, deletion and a supported rollback path before enabling writes.

Suspend the affected slice immediately on a confirmed severe semantic error, a privacy or budget breach, evaluator integrity failure, or identity mismatch. Initial operational trigger for review is two timeouts or objective contract failures in the last 20 attempts. Apply the existing global rollback override first. Disable semantic overrides independently of deterministic routing. Never auto-resume a policy suspended for a safety violation.

## 6. Evaluation and release gates

**Proposed thresholds for the first summary slice.** Freeze them before opening the holdout. These are engineering targets, not measured results. The [M4 invoice gates](../src/gates.ts) do not authorize semantic deployment.

- Compare a frozen current router, candidate router, local-only and selected cloud-only on the same independently authored source groups. Include both capable and weak local engines, delayed queues, wrong-but-fluent answers, unfamiliar domains, short hard requests, and shifted model settings. Evaluate empty history, partial profiles, restored profiles and drift separately.
- Use one independently sampled request per source group for the primary statistical test. Group paraphrases, follow-ups and repeats with their source. Split by source, generator and time before fitting. Maintain an untouched replacement holdout for every revision. No promotion based on repeated peeking.
- Capture both model outputs only on authorized fixtures. Randomize order and isolate ledger histories. Reuse answers for offline policy replay only when the exact prompt, settings and deployment match. Confirm latency in a live gateway test with queueing and cancellation. A perfect loopback fixture can test plumbing only.
- Record correct and timely completions over **all eligible requests**, wrong accepted answers, severe errors, unnecessary cloud calls, recovery rate, declines, unresolved grades, p50/p95, deadline misses, total calls, local compute and spend per acceptable completion. A refusal or timeout is not a pass. Report label coverage separately. Require sufficient evidence for the subset whose route changes, so unchanged cloud selections cannot hide a weak policy.

| Gate | Initial acceptance rule |
|---|---|
| Evidence | At least 200 independent paired source groups in the target slice where the proposed policy changes a cloud decision to local. Freeze the selection rule before grading. Also report uncompromised results over the full sample. Insufficient data keeps the policy in shadow. |
| Absolute success | One-sided lower confidence bound on acceptable, on-time candidate completions at least 95% on changed routes. |
| Regression | One-sided upper bound at most 3% on baseline successes lost to the candidate, per changed request. Count paired losses without offsetting gains. Report gains separately. |
| Critical errors | Zero observed severe errors, unauthorized calls, data leaks, budget overruns or repeat side effects. Report the uncertainty around zero observations. |
| Latency | Candidate p95 within the declared target and no more than 10% above baseline p95. Include validation, cold loads, retries and probe interference. Report deadline failures separately. |
| Benefit | At least 10% fewer included calls per acceptable completion, or 10% lower metered cost per acceptable completion as applicable, on the full prespecified workload. Report evaluation overhead separately. |

For the two quality bounds use exact one-sided binomial limits at 2.5% each for one prespecified slice. For example, zero paired losses in 200 independent changes gives an upper bound of about 1.83%. Three perfect startup probes would still allow a loss rate above 70% by this calculation. They cannot justify activation. Adjust for additional simultaneous promotion claims before testing. Treat p95 and savings as operational gates and report paired source-group bootstrap intervals. If intervals are inconclusive, collect a fresh prespecified evaluation. Never pool a failing hardware or model configuration into a passing group.

## 7. Delivery and test order

| Step | Implementation boundary | Required tests before moving on |
|---|---|---|
| M8.1 | Task descriptor and shadow decision logging. Freeze the prior planner and define grouped fixtures. No dispatch change. | Short difficult prompts, misleading keywords in source text, long input, unsupported languages, mixed intent, unavailable models, identical dispatch traces and zero added provider calls. |
| M8.2 | Summary screen, rubric, versioning and persistence. | Fact reversals, missed corrections, paraphrases, duplicate groups, interruptions, stale models, unsupported cases, restart restoration and deletion. |
| M8.3 | Offline paired replay, artifact validation and calibration. | Weak, slow and shifted deployments, forged or expired metadata, insufficient labels, threshold boundaries, held-out model families and evidence leakage. |
| M8.4 | Enable approved summary slices with fail-closed rollback. | End-to-end no-evidence, qualified, local-only, cloud-only, mandatory verification, unknown timing, recovery, refusal, stream, cancellation, exhausted quota, policy rollback and concurrent restart scenarios. |
| M8.5 | Independently develop creative and code tracks. | Blind preference and disagreement reports for creative work. Isolated execution review and hidden-test evidence for code. Both remain shadow-only until their own gates are defined and passed. |

**First deliverable** A deterministic, offline summary replay with an unchanged dispatch trace, an explicit unknown state, and a report showing which decisions would change and why. This lets the team evaluate classification mistakes before buying any cloud comparisons.
