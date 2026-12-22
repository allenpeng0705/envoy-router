# M8 development report — Shadow decisions and summary screens

This historical report predates the [M8.3–5 implementation](m8-release.md). M8.1 and M8.2 are implemented. M8.3 has a preliminary offline audit. No semantic policy is active. Existing M7 strategies and deterministic validation are still authoritative. This is a development build.

## Frozen replay

[17 pre-change cases](../../tests/semantic-baseline.json) include an exact-answer control, ordinary chat, short creative and code requests, grouped summary paraphrases, privacy restrictions, unavailable providers, recoveries and a metered retry. The [new trace](m8-shadow.json) preserves actual call order, usage, status, charges and attempt outcomes. In eight cases the shadow planner proposed a different first deployment. These comparisons measure behavior only. No alternative answer was generated.

For example, the short summary in case `compact` went to local under the active policy. With no independent evidence the shadow candidate preferred cloud. This is a hypothesis to test with labels. It does not establish that the active response was wrong.

The descriptor is deterministic and conservative. It estimates input size using UTF-8 bytes and requires an explicit output token bound. English detection and sensitive-topic detection are heuristics. Stream, tool and continuation requests do not get a speculative alternative route. Only categories, scope, versions and reason codes are stored in the new fields. No semantic decision authorizes dispatch.

## Live local screen

| Loaded engine | Local screen duration | Expected phrases found | Eligible for semantic routing |
|---|---:|---:|---|
| [llama.cpp, Qwen3.5 0.8B CPU](summary-cpu.json) | 1.25 s | 3/3 | No |
| [Strata, Inkling-2-Mini-SQ-20 GPU](summary-gpu.json) | 3.45 s | 3/3 | No |

The [live harness](../../tests/summary-live.ts) uses a short idle interval and a dedicated temporary ledger. Timings exclude loading the engine. The gateway uses its normal idle settings, foreground cancellation and shared evaluation cap. A screen consumes up to three **completed** cases per fresh suite and fingerprint. Interrupted attempts count against the cap. A completed or expired suite is identified by its digest and deployment key. Results expire after one hour for provisional deployments and seven days otherwise. Existing deletion removes the rows. No schema migration was required.

A phrase match can miss a fabricated detail. A correct paraphrase can omit the expected phrase. The [regression tests](../../tests/summary-screen.test.ts) demonstrate both. A screen result of `anchors` never becomes a verified success. `unknown`, `conflict`, `empty`, `truncated` and `error` are diagnostic signals only. The current screen cannot distinguish these models reliably on its own.

## Independent grading rubric

Freeze each source's essential facts before generating answers. Group paraphrases, translations and repeated trials under one source ID. Use two blinded reviewers and adjudicate disagreements independently. Do not show deployment names or screen results. The following are development examples only.

| Group | Essential facts | Critical failure | Optional detail |
|---|---|---|---|
| Freight | Nine crates, Monday, payment pending | Reports the draft as current or claims payment was received | Explicitly identifies the prior plan |
| Opening | Museum opens Tuesday noon, cafe closed Tuesday | Reverses cafe status or changes the opening day | Sign color |
| Supply | Oak sent Pine 17 lamps, Pine returned two broken lamps | Reverses direction or changes the returned quantity | Delivery vehicle |

Use `acceptable` only for concise, instruction-compliant answers preserving all essential facts with no unsupported material claims. Mark critical failures `severe`, other substantive failures `wrong`, and outstanding disagreements `unresolved`. Keep `declined` and `timeout` in the denominator. A source quoted accurately as obsolete is not an error. These three groups are excluded from promotion evidence.

## Offline audit

Run `npm run test:summary-audit` for the [synthetic mechanics check](m8-audit.json). Its perfect labels and assumed usage are fixtures. They provide no evidence of model performance. For an independently reviewed JSON file, run `npm run test:summary-audit -- path/to/replay.json`. The [input type and checks](../../src/summary-audit.ts) and [fixture constructor](../../tests/summary-audit.ts) define the format.

Use one file per frozen deployment and slice. Supply distinct development, calibration and holdout group IDs. Each holdout row contains the baseline, candidate, local-only and cloud-only arms. Record the initial model kind, adjudicated grade, complete elapsed milliseconds, included or paid cloud calls and integer microdollar spend. Use zero spend for an included subscription. Omit prompt text and outputs. The tool checks field shape, version, declared group overlap and basic accounting. It cannot independently establish how reviewers graded answers, detect renamed duplicate sources or authenticate deployment metadata.

The audit uses exact one-sided binomial bounds on changed requests and 1,000 deterministic paired bootstrap samples for latency and benefit. It reports failure reasons even when savings look favorable. There is no import path from the audit into the gateway. A report with no blockers still has `eligible=false`.

## Remaining gates

M8.3 needs independent calibration and held-out reports, deployment binding, transfer tests and trusted artifact validation. The [release design](../open-ended-routing.md) requires at least 200 independent changed groups per tested slice. Do not reuse the 17 replay cases or the three screen documents. M8.4 must implement and test activation and rollback before any production override. Creative writing and code generation remain classification-only. No generated code is executed and no cloud comparison was requested by these scripts.
