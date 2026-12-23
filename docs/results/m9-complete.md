# M9 paired evaluation and activation verdict

Tested the working tree based on `ceedfbb`. This step froze a candidate margin-hold policy, collected independent higher-level extraction evidence, graded a separate paired holdout on two local engines, and applied the frozen `adaptive-v1` gates. Live ranking stays on the baseline planner. Activation remains closed. M9 is not complete.

## Frozen contract

The candidate policy, evidence split, holdout and gates were written before the new live grading.

- Change a route only when the request is comparable, at least one admitted candidate has margin `holds`, and that candidate is not the baseline primary.
- Prefer a local holder, then stable ID.
- Keep exhaustive `plan()` as the live fallback. The M9.9 shortlist stays off the live path.
- Keep the provisional margin: buffer 10, request uncertainty 0 or 10, drift 10.
- Keep capability evidence separate from the paired holdout. Do not reuse the inspected request holdout or the original reference bank as the activation sample.
- Shadow agreement is not accuracy. Missing counterfactual answers are incomplete.

The frozen gates require 240 holdout rows, at least 200 changed decisions, a 95% quality lower bound, a 3% paired-loss upper bound at alpha 0.025, and proposed p95 no more than 1.1 times baseline p95.

The [holdout](../../src/adaptive-holdout.ts) has digest `1566a46dc7b5f3e77ca3cf9538106c093d2e98e4a556f4495101222990518af2`. The expanded [reference bank](../../src/reference-bank.ts) now has 270 unique items and digest `23b5918bdae60311a03eaefd82109335c98f27f5c8e857f18152c555e991feb4`. The original 80 extraction references stay at level 25. [New groups](../../src/extraction-levels.ts) add 80 level-50 and 80 level-75 extraction items.

## Live engines

Paid cloud stayed off. The live run used Ollama `gemma4:latest` on `127.0.0.1:11434` and Strata `inkling-2-mini-sq-20` on `127.0.0.1:18794`. Answers, grades, timings and fingerprints are in [m9-paired-live.json](m9-paired-live.json). No API key is stored there.

| Engine | Fingerprint | Provisional | Evidence | Holdout | Extraction lower bound |
| --- | --- | --- | --- | --- | --- |
| Ollama `gemma4:latest` | `09e04bef9017926312ea1ffd715b1ce60ef70b85eea8786ae387fe120af5cce1` | no | 216/240 | 214/240 | none |
| Strata `inkling-2-mini-sq-20` | `64505bdcc0b04e8c0bc2860f45a7b5d8e82eef96d42fac673f7baf75bb953506` | yes | 240/240 | 240/240 | 75 |

Ollama passed 67/80 at level 25, 80/80 at level 50 and 69/80 at level 75. The level-25 lower success bound is about 0.729, below 0.95, so the curve is censored and no extraction lower bound is issued. Higher-level passes cannot rescue that hole.

Strata passed 80/80 at every extraction level and earned lower bound 75. The identity is provisional, so the drift penalty still applies.

## Paired holdout

The baseline always chose Ollama because it was faster. Holdout prompts scored as heuristic, so request uncertainty is 10. Combined with the provisional drift penalty, a Strata hold needs headroom `75 - difficulty - 30`. Level-25 items can hold. Level-50 items cannot: `75 - 50 - 30 = -5`.

The proposal therefore switched to Strata on all 120 level-25 items and kept Ollama on all 120 level-50 items.

| Quantity | Value |
| --- | ---: |
| Holdout rows | 240 |
| Changed decisions | 120 |
| Gains | 5 |
| Losses | 0 |
| Incomplete | 0 |
| Quality lower bound | 0.970 |
| Loss upper bound | 0.03027 |
| Baseline p95 ms | 2951 |
| Proposed p95 ms | 2741 |

The five gains are cases where Ollama missed a level-25 holdout item and Strata answered it. Zero losses still leave a loss upper bound slightly above 3% on 120 changed rows. The sample also has only 120 changed decisions, below the frozen minimum of 200.

`evaluateAdaptive()` returns `eligible: false` with reasons `changed-short` and `regression`.

## Activation

The gates failed, so this step did not add an adaptive override. Dispatch remains on the baseline planner. A gateway test still sends a checked extraction request to the faster local engine.

## Regression checks

- `npm run test:adaptive` passed four tests covering the frozen bank and holdout, gate failure and success, a synthetic level-50 hold, the ineligible live report, and unchanged dispatch.
- The full offline suite passed 356 tests with zero failures and zero skips.
- [All 43 scenarios](m9-complete-report.jsonl) passed. The unfamiliar suite passed and semantic output matched the [frozen M8 result](m8-shadow.json).
- The [mixed fixture run](m9-complete-mixed.json) finished 2,000 requests with 400 retries and zero outstanding requests.
- A fresh extraction of `npm run package:m8` passed `npm ci --offline --ignore-scripts` and `npm test` with 356 passes, zero failures and zero skips.

M1 through M8 open live and production checks stay open. Independent paired evidence is still insufficient for a routing change. The later [small/middle evaluation](m9-v2.md) used a new holdout and also stayed ineligible. The [closer-speed Ollama evaluation](m9-v3.md) then produced no changed decisions.
