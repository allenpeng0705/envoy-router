# MiniMax-M3 and Strata after 105 local probes

The profiled router completed all 24 short tasks correctly on the RTX 4090 without contacting MiniMax. With no local evidence or idle time for evaluation, it sent every task to MiniMax. This makes profile availability important for deployments with steady traffic.

| Arm | Passed | Mean | p95 | Cloud requests |
|---|---:|---:|---:|---:|
| Strata Inkling-2-Mini SQ-20 | 24/24 | 1,134 ms | 1,615 ms | 0 |
| MiniMax-M3 | 18/24 | 1,375 ms | 2,819 ms | 24 |
| Automatic with fresh history | 19/24 | 1,473 ms | 2,789 ms | 24 |
| Automatic after full profiling | 24/24 | 1,053 ms | 1,471 ms | 0 |

## Interpretation

The [previous profiled run](expanded.md) used 18 cloud requests and passed 23 cases. In the [new audit](screen-warm.md), local was faster or tied on 15 cases and was the only passing baseline on six. MiniMax passed faster on one transformation and two tool selections. With a single observation per case, small timing differences can reflect load and cache effects. This workload does not measure arbitrary coding or long agent sessions.

The [fresh run](screen-cold.md) interleaved three independent histories on the same 24 tasks. MiniMax varied between the two arms that used it. Together they consumed the 48-call comparison allowance. The two later profiled runs reused the baselines. The cloud guard sat behind the planner, so a cloud dispatch would have failed the run. Neither profiled pass attempted one.

## Evaluation and timing

The full local screen now has 105 runnable cases and 15 unsupported code-generation cases. The ten quick probes are unchanged. Five additional examples each cover ticket classification, masking emails, transforming data, choosing tools, record retrieval and corrections across turns. Test prompts and labels are separate from the routing workload. Both screens passed 99/105, including the 30 new cases. The final screen took 77.5 seconds before the timed requests.

For short answers, an unverified subscription prior can compete at the task quality floor when a timely local deployment clears that floor on the same difficulty band. Standard work requires five samples and hard work nine. Local time must be at most five seconds and within the speed guard relative to measured subscription time. Measured cloud quality, explicit deadlines and budget constraints remain in force.

The first pass pooled all probe times with early live observations. Median absolute timing error was 391 ms. The final estimator gives the probe median one vote, blends early typical replies, and switches to the family median at three live samples. Repeated stalls can add up to one typical duration of headroom. Median absolute error fell to 190 ms on the repeat, although two requests took over twice their estimates. This was a tuning run on the same tasks. Independent workloads are needed to assess generalization.

The full scheduler now prioritizes a recently cloud-routed short task family after the quick screen. It sends only synthetic probes during idle time. On a verified local Strata server, set `LOCAL_EVAL=full` and inspect `/router/profiles` for completion. The default hourly dispatch limit rose from 75 to 105. Explicit limits still apply.

See the [QuickStart](../../QuickStart.md#optional-gpu-comparison-with-minimax-m3), [fresh measurements](screen-live.json), [first profiled pass](screen-before-timing.json) and [final profiled pass](screen-profiled.json).
