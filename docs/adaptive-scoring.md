# M9 — Adaptive capability and difficulty scoring

Start with the [history and scorer contracts](scoring-data.md) to support interchangeable rule-based and learned scorers, privacy-preserving evidence and historical replay.

Design proposal. [M9.3](results/m93.md) records request difficulty in shadow mode. [M9.4](results/m94.md) compares that descriptor with measured deployment curves. [M9.6](results/m96.md) records verified production outcomes without changing dispatch. [M9.7](results/m97.md) validates token estimates, latency limits, concurrent metered budgets and live recovery. [M9.8](results/m98.md) exercises upgrades, swaps, drift and compatible profile restoration. [M9.9](results/m99.md) compares changed decisions with independent paired outcomes and measures shortlisting against exhaustive selection. The later [paired evaluation](results/m9-complete.md) collected higher-level evidence and a frozen holdout. The [small/middle evaluation](results/m9-v2.md) then passed the quality gates and failed the latency gate. The [closer-speed Ollama evaluation](results/m9-v3.md) produced no changed decisions. Live dispatch still uses the baseline planner. Preserve M8 verification and release gates.

## 1. Decisions on the request path

1. Filter each deployment for authorization, privacy, availability, session continuity, feature support and context fit. Check these constraints independently for every retry.
2. Extract bounded features once. Map the request to essential dimensions and a difficulty per dimension. Flag missing information. No judge, provider call, embedding download or history scan on this path.
3. Compare each eligible deployment's capability against every required difficulty plus its current margin. An unsupported requirement cannot be offset by an unrelated strength.
4. Rank direct routes and feasible ordered pairs by quality, completion time and cost. Reserve worst-case spending, subscription allowance and retry time before dispatch. Prefer a timely local model when quality is comparable. A cloud subscription is neither proof of superiority nor permission to send private data.
5. Make one normal inference. Run cheap checks and allow at most one recovery if justified. Attribute each result to the deployment that produced it.

Target less than 1 ms median and 5 ms p95 for ordinary in-memory scoring. Measure cold and warm overhead separately, including token estimation and long inputs. Cache versioned profile snapshots and refresh them outside the request path. On a stale snapshot preserve the hard constraints and revert to the conservative baseline.

## 2. One scale for both sides

Use a 0–100 ladder per dimension. Start with extraction, classification, instruction following, summary, translation, reasoning, coding, debugging, retrieval, continuity and tool selection. Reserve unknown as a distinct state. A score of 80 is a difficulty level, never an 80% probability.

Anchor each ladder to independent, versioned task groups. Score capability as the highest supported difficulty meeting the family's reliability target on a monotone fitted success curve. Do not extrapolate past tested coverage. Record a lower confidence estimate in the same difficulty units. Keep the existing difficulty bands readable but do not fabricate fine-grained evidence from three coarse levels.

### M9.2 diagnostic contract

The [implementation](../src/ladder.ts) uses `difficulty-v1`. Levels 1, 2 and 3 correspond to **25, 50 and 75** on the 0–100 scale. These are ordinal reference locations chosen to leave space at both ends. No intermediate levels or endpoints are inferred. The scale does not measure equal increments in effort. The [reference bank](../src/ladder-anchors.ts) contains one separately authored example and answer or rubric per track and level. The examples define demands and stay outside evaluation. [Probe bindings](../src/ladder-bank.ts) use the authored level of each M2 fixture. The digest covers the reference groups, probe digests, mapping, targets and confidence. Change the version and review the frozen replay fixtures before changing those semantics.

| Dimension | Evidence tracks | Progression from 25 through 75 |
|---|---|---|
| Extraction | extraction | Explicit value, distractors, ambiguity |
| Classification | triage | Direct label, indirect intent, policy exceptions |
| Instruction following | instruction, transform, redaction | Single operation, composition, conditional operations |
| Summary | summary | One fact, exception, correction with uncertainty |
| Translation | translation | Literal, register, idiom with preservation |
| Reasoning | reasoning, math | Single relation, chained operation, interacting constraints |
| Coding | coding | Scalar function, iteration, algorithmic invariant |
| Debugging | code_review | Failing input, shared state, interleaving |
| Retrieval | retrieval | Key, multiple predicates, join with revision |
| Continuity | continuity | Latest change, scoped undo, dependent state |
| Tool selection | tool | Named operation, argument binding, abstention |

Tracks within a dimension never pool observations. A generic text or JSON request has no implied dimension. Unknown families and invalid levels return null. This dictionary describes single requirements. M9.3 must identify requirements and uncertainty independently of the candidate. Do not infer joint coverage from these scores.

**Estimation.** Use a fixed sample with the same fingerprint, version, track, validator, language and context band. The existing English probes use the same input bands as the v1 snapshots. Count each source group once per level. All variants must pass. Any known failure fails its group. Otherwise a missing grade or error leaves the group unresolved. Stop fitting at the first empty or unresolved level. Keep raw counts visible above that gap. A changed fingerprint, validator or band requires its own curve.

Fit nonincreasing group success rates by weighted isotonic regression, weighting each level by its resolved group count. The point estimate is the highest fitted level meeting the declared target. All dimensions initially use a provisional 95% target. Compute separate exact one-sided binomial lower success limits on **unpooled** group counts using an error budget of 0.05 divided by three. Report the highest contiguous prefix whose limits meet the target, capped at the point estimate. Without such a prefix the lower difficulty bound is null. With all successes, 79 independent groups at one level fall short and 80 suffice under this rule. This example illustrates the statistical requirement, never a startup probe budget.

The 95% simultaneous coverage applies to the three levels of one fixed curve under independent representative groups within each level. It does not cover sequential peeking, model selection or all deployments jointly. The current synthetic groups cannot establish real-world calibration. The [verification report](results/m92.md) describes the gap. Only compare compatible, measured levels with a lower bound. `distance` reports the raw gap, model uncertainty and their difference. The caller must still check permissions, operating limits and joint evidence.

### M9.2b adaptive evaluation

[Screening](../src/intelligence.ts) and [reference tasks](../src/reference-bank.ts) use separate evidence paths. A model starts with a weak estimate per track and level. Given configured quality q (neutral 0.5 if absent), two neutral observations and one quality observation yield (1 + q) / 3. For exact recognized local model names, a frozen M9.2 group result h contributes at most one further observation, giving (1 + q + h) / 4. Even a perfect hint cannot create a confidence bound. Removing or replacing an engine discards its deployment-specific signals through fingerprint isolation. Name hints may persist across revisions as weak priors.

The ledger reads at most 128 recent attempts per fingerprint within the last seven days, or one hour for provisional deployments. Use only primary value checks and independently graded bounded outcomes. Separate validators, needs, families and levels. Apply the current corrected grade once. The screening estimate is (2 × prior + passes) / (2 + samples). Repeated work can influence probe choice. It cannot enter the confidence calculation because existing production records cannot establish independent groups, language or exact context compatibility.

Full evaluation retains startup and targeted baseline probes. During remaining baseline work one dispatch in four per model can draw from the separate bank. Once the baseline and existing failure variants finish, any remaining budget can serve this bank. Prioritize recent relevant failures, demand and uncertain results. A foreground request interrupts the worker. A cancelled probe contributes no grade. No demand means no additional probes. Unknown grades stay unresolved until fresh evidence is available. This extension has no cloud inference path.

The [M9.2b report](results/m92b.md) records the statistical assumptions. The benchmark covers literal one-number records only. Its 80 distinct fixtures share a task construction and were authored together. Treat bounds as conditional benchmark diagnostics. Independent production validation and more diverse sources remain necessary before using them for routing.

### M9.5 margin contract

[M9.5](results/m95.md) applies this formula in shadow mode with provisional constants: buffer 10, request uncertainty 0 or 10, and drift penalty 10 for a provisional identity. Missing bounds stay insufficient. A held margin does not change dispatch.

### Future margin policy

For each essential dimension:

```text
model uncertainty = max(0, estimated capability - lower capability bound)
margin = minimum buffer + model uncertainty + request uncertainty + drift penalty
headroom = estimated capability - difficulty - margin
eligible = every essential headroom >= 0
```

This charges estimation uncertainty once. Do not subtract the margin from the lower bound again. Keep required scores above 100 infeasible. Treat missing bounds as insufficient evidence for autonomous promotion. Existing bounded trials for exact answers can still collect evidence under their own safeguards. A mixed task needs joint coverage when interactions matter. Never multiply marginal success rates as if independent.

Example with illustrative scores: a local model at 72 faces difficulty 58. A cold margin of 20 gives −6 headroom. Consistent relevant evidence reduces the margin to 10 and yields +4. A detected regression adds 12 points and withdraws eligibility. Context, privacy, verification and latency checks still apply at every stage.

## 3. Separate evidence for every deployment

| Evidence | Permitted use |
|---|---|
| Published model metadata, versioned benchmarks, model family and hardware | Conservative starting estimates with provenance. Never substitute advertised context for the loaded runtime limit. |
| Local synthetic probes | Establish coverage, identify weak bands and collect speed estimates. Correlated variants count as one source group for confidence. |
| Verified outcomes from either provider | Update matching capability and uncertainty. Keep primary and recovery observations separate because retries see harder traffic. |
| Timeouts, outages, queueing, throttling and cost | Update availability and time estimates. Do not count a network error as a reasoning error. |
| Unknown answers, judge opinions and user behavior | Keep separate. Silence, continued use and HTTP success cannot reduce the correctness margin. |

Key evidence by provider or engine, model revision, quantization, generation settings, validator and ladder version, language, difficulty and context band. Track hardware, runtime configuration, warm state and concurrency for timing. Retain feature bins and aggregates without raw prompts or outputs.

On any model swap, restore only compatible fresh evidence. A stronger model earns wider coverage through short probes followed by adaptive tests near the uncertain boundary. A weaker model never inherits the stronger model's trust. Switching back restores its own profile if still valid. A cloud alias without a stable revision uses conservative short-lived priors and drift monitoring. Do not probe a paid endpoint automatically. Hardware-only changes reset timing and require capability checks when execution settings may affect quality.

Shrink margins gradually after independent, relevant successes. Widen immediately on unexpected verified failures, stale identity or distribution changes. Require fresh supporting evidence before recovery. Cap the influence of repeated tasks and discount stale observations. Evaluate margin changes on held-out groups with a frozen baseline. Historical outcomes alone cannot reveal how an unselected model would have performed.

## 4. Context is a hard constraint

For each model compute the smallest applicable total context limit from runtime discovery, trusted configuration and model metadata. Enforce separate input and output limits as well.

```text
required = serialized input tokens + reserved generation tokens + estimation guard
fits = required <= effective total context
```

Include system instructions, entire permitted history, tool schemas and results, templates and provider-specific overhead exactly once. Prefer a locally available matching tokenizer. Otherwise use a conservative upper bound; near a boundary with no reliable bound, decline that candidate. The generation reservation must match the enforced output cap. Recalculate for the alternate provider. Never silently truncate or summarize input.

For example, 7,600 input tokens plus 1,024 reserved output and 128 guard require 8,752 tokens. Skip an 8,192-token local deployment without calling it. An authorized 32,768-token cloud deployment can serve the request if it also fits that provider's tokenization and limits. If neither fits, return a clear context error. Local-only restrictions never relax. A provider context rejection invalidates the cached limit and triggers rediscovery.

## 5. Recovery in either direction

| Trigger | Recovery rule |
|---|---|
| Invalid independently checked value, malformed mandatory format, incomplete generation | Try a distinct capable candidate with a credible reason to succeed. A local specialist may recover a cloud mistake. |
| Timeout, outage or rate limit | Try an eligible alternate if enough time remains. Preserve quota cooldown and charge the actual attempt. |
| Context rejection | Try only a deployment with confirmed capacity for the full request. |
| Fluent answer with unknown correctness | Do not retry merely because it is unknown. Return with uncertainty when allowed. Decline before dispatch if mandatory verification is unavailable. |
| Policy refusal, cancellation, emitted stream bytes or possible repeated tool side effect | Stop. Never bypass a refusal or duplicate effects. |

Before dispatching the alternate, recheck fingerprint, permissions, session state, queue, budget, quota, context and remaining deadline. Send the original authorized request, never the rejected answer by default. A fallback succeeds only when it satisfies the same acceptance contract. Record both outcomes, total elapsed time and cost. Do not credit the primary for a recovery. No third attempt.

Local-only, cloud-only and single-deployment installations must still work. If no model clears a soft quality target, choose the strongest feasible route with explicit uncertainty where allowed. Hard constraints always win.

## 6. Multiple local and cloud deployments

The unit of selection is a deployment. The same model on a loaded GPU, a CPU server and a cloud endpoint has three different performance profiles. One provider can expose several models. Local and cloud describe access, privacy and billing, never rank.

### Registry and compatibility

Keep single-model and one-local-plus-one-cloud setup unchanged. Map existing settings into the same registry used by an optional deployment list. Support any mix, including several models at one endpoint. Assign each connection a stable ID and bind each deployment to one connection and model ID. Reject duplicate IDs and deduplicate aliases of the same underlying target. Discovery cannot invent authorization or import keys.

| Scope | State and ownership |
|---|---|
| Connection | Approved origin, protocol, credential reference, allowed destinations and data policies. Resolve credentials only for the selected connection. |
| Deployment | Model ID, revision, fingerprint, runtime limits, capabilities, timing distributions, evidence freshness and eligibility by task slice. |
| Resource group | Shared GPU or engine, residency, available memory, concurrency, queue and model-switch time. A registered model is not necessarily loaded. |
| Billing group | Subscription or metered account, remaining quota, pricing, currency and reservations. Several models can draw from one subscription. |
| Failure domain | Endpoint, network or provider incident. Distinguish model-specific errors from a shared outage or account-wide rate limit. |

Use separate identifiers for these groups. A shared endpoint need not imply a shared quota. Do not pool unrelated model outcomes. Keep keys and raw URLs out of decision traces. Pin a request to a registry snapshot and revalidate its selected deployment before each dispatch. Replacing a deployment invalidates its eligibility independently. Session affinity follows the deployment fingerprint and never bypasses permissions.

### Evaluation without multiplying overhead

- Maintain a capability matrix indexed by deployment fingerprint, task dimension, difficulty, language and context band. Share benchmark definitions and versioned static priors. Keep observed accuracy and timing scoped to compatible deployments.
- Give cold models conservative defaults. Prioritize synthetic probes where additional evidence could change a real decision. Rotate among under-observed deployments to prevent starvation. Apply a global evaluation budget and one scheduler per shared resource group. Avoid evicting a busy model for a probe.
- Learn from ordinary calls to the selected models. No background cloud probes without separate authorization. Distinguish recovery samples from first attempts. Never infer that an unselected model would have failed.
- Maintain independent eligibility and suspension for each approved local/remote pair and task slice. Existing M8 approval for one pair cannot be applied to another.

### Ranking and recovery

1. Read cached snapshots. Filter all candidates by hard constraints and calculate per-dimension headroom. Compute context fit separately for every provider. Exclude uncertain capacity near the limit. No synchronous model discovery, remote token counting or health polling per candidate.
2. Estimate completion time using model load or swap, queue, prompt processing, generation and validation. Keep time to first token separate from total duration. A model loaded on a busy GPU may be slower than an unloaded alternative. Retain the existing deadline and quality safeguards.
3. Rank qualifying candidates according to strategy. Quality prioritizes conservative success probability. Balanced favors timely acceptable completions, then lower usage and spend. Economy minimizes expected cost per acceptable completion within existing verification restrictions. Keep included calls, currency and local compute distinct. Compare similar candidates by session continuity, residency and stable ID. Avoid switching for improvements smaller than measurement uncertainty.
4. Evaluate direct routes and distinct ordered recovery routes. For small pools use exhaustive comparison as a reference. For larger pools shortlist by quality, timing, cost and independent failure domains before pairing. Preserve at least one feasible option under hard restrictions. Compare shortlist decisions with the exhaustive reference and measure lost opportunities. Never dispatch a race to discover the winner.
5. Permit local → local, local → cloud, cloud → local and cloud → cloud. Choose a recovery appropriate to the observed failure. An account throttle excludes siblings on that quota. An invalid value can justify retrying a different specialist on the same healthy endpoint. Include switch costs and correlated failures. Preserve the two-attempt ceiling.
6. Atomically reserve worst-case charges and call slots for both attempts by billing group and global budget. A same-subscription pair can need two slots. Release unused reservations on settlement. If an alternate becomes unavailable, replace its reservation atomically before using a different authorized target or stop. Never reuse a primary credential on a different connection.

Record redacted per-deployment exclusion reasons, limiting dimension, score confidence, context headroom, predicted duration, estimated usage, chosen ID, recovery ID and actual outcomes. Bound detailed diagnostics for large pools. Keep full comparison available in offline replay.

### Worked example

Illustrative estimates for a two-second interactive target. All candidates are authorized. An unloaded coding model shares the GPU with a resident general model.

| Deployment | Coding headroom | Effective context | Estimated completion |
|---|---:|---:|---:|
| Resident local general | −8 | 8K | 0.5 s |
| Local coding specialist | +12 | 32K | 4.2 s cold, 0.8 s resident |
| Included cloud A | +6 | 64K | 1.4 s |
| Metered cloud B | +15 | 128K | 1.7 s |

For a 6K coding request under Balanced with comparable validated reliability, A can win while the specialist is cold. Once resident, the specialist can win. For an 80K request only B fits. If metered use is disallowed, decline instead of truncating. If A is throttled, B is a recovery option only if independently eligible and enough time and funds remain.

## 7. Rollout and evidence

Start with a frozen replay of actual M8 decisions. Store proposed candidate kind, limiting dimension, headroom, reason, timing estimate and alternate without dispatching a shadow call. Test both upgrade and downgrade order, including a cloud swap and changing back to a cached model.

Run permutation tests with 1, 2, 4, 16 and 64 deployments. Include same-endpoint model IDs, shared GPU eviction, independent and shared quotas, cross-provider credential isolation, all four recovery directions, simultaneous reservations for the last slot, expired snapshots and removal mid-request. Require stable decisions under registry reordering, no double billing and no extra inference. Benchmark the complete selection path as well as the scorer.

Require boundary tests at exact context fit and one token over, unknown capacity, multilingual input, long histories, output reservation, tool overhead and no authorized alternative. Exercise local-to-cloud and cloud-to-local recovery, double failure, cancellation, streaming, refusal, quota exhaustion and privacy changes between attempts. Confirm no extra provider call on ordinary successful requests.

Report verified error rate, unknown coverage, recovery success, unnecessary cloud calls, missed local opportunities, deadline misses, scoring overhead and cost per acceptable completion. Use independent paired fixtures to assess changed routes. Keep activation per deployment and slice, with immediate rollback for critical regressions.
