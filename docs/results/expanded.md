# Expanded local evaluation and routing audit

The updated router correctly sent all three held-out code reviews to the RTX 4090. Overall accuracy stayed at 23/24. The new run used more subscription calls and took longer. Local-only still had the best result on this small workload.

## Independent screens

| Screen | Strata Inkling-2-Mini SQ-20 on RTX 4090 | llama.cpp Qwen3.5 0.8B Q4_K_M on CPU |
|---|---:|---:|
| All runnable cases | 69/75 | 20/75 |
| Python indexing reviews | 8/9 | 5/9 |
| Level 3 reasoning | 4/8 | 2/8 |
| Seven-message state tracking | 3/3 | 1/3 |

The screen adds nine static Python questions, three logic puzzles and three conversations involving corrections, swaps and undo operations. The checker compares exact answers. Fifteen free-form coding cases still require an isolated runner and count as unsupported. The ten-case quick screen stays unchanged. The [CPU regression data](cpu-expanded.json) includes a restart check with zero repeated probes.

## How the router uses the measurements

For bounded hard tasks the router checks for at least nine same-difficulty examples, smoothed quality of at least 0.80 and an estimated local duration of at most five seconds. When those conditions hold, the subscription's unverified default quality contributes only the required quality floor to ranking. Measured cloud quality, deadline and budget checks still apply. Eight passes in nine trials give 9/11 after smoothing. Five passes give 6/11. These narrow reviews provide no score for open-ended coding.

For short answers, the router uses the median elapsed time of recent matching responses once two are available. It can use matching warm probes, other short replies or a pooled probe median when evidence is sparse. The history is scoped to the deployment. Configured timing still takes priority. Queue time is added separately. The response allowance used for context and spending stays unchanged.

## Held-out routing results

| Mode | Correct | Correct within 5 s | Median | Mean | Cloud calls |
|---|---:|---:|---:|---:|---:|
| GPU only | 24/24 | 24 | 1,113 ms | 1,082 ms | 0 |
| MiniMax-M3 only | 19/24 | 19 | 1,203 ms | 1,519 ms | 24 |
| Previous profiled router | 23/24 | 23 | 1,068 ms | 1,170 ms | 3 |
| Expanded profiled router | 23/24 | 22 | 1,116 ms | 2,241 ms | 18 |

The [new audit](gpu-expanded.md) reuses the [original baseline measurements](gpu-live.json). Only the automatic arm ran again after the 53.4-second GPU screen. The router used local for math and reviews. MiniMax failed one redaction and took 25.6 seconds on one triage request. The subscription quality prior still dominates several families without strong local evidence. Independent redaction, triage and transformation screens would help test that prior.

Across the 23 available estimates per run, median absolute error fell from 52.84 s to 0.328 s. Estimates exceeding ten times observed duration fell from 23 to zero. Four new requests took over twice their estimate. The selected providers differed across runs, so these are descriptive results. The benchmark has one observation per task per mode and cannot establish tail latency or general coding ability.

See [previous profiled data](gpu-profiled.json), [expanded profiled data](gpu-expanded.json) and [reproduction instructions](../../QuickStart.md#optional-gpu-comparison-with-minimax-m3). The low-end regression uses `npm run test:profile -- "CACHE_DIRECTORY"` with the pinned CPU cache.
