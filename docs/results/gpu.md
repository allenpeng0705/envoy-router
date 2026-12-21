# RTX 4090 routing audit

Strata Inkling-2-Mini SQv2-20 passed all 24 synthetic tasks on this Windows host. The [earlier 0.8B CPU baseline](routing.md) passed 14. Both the model and inference setup changed, so the difference cannot be attributed to GPU acceleration alone.

| Mode | Passed within 5 s | Mean | p95 | Cloud calls |
|---|---:|---:|---:|---:|
| Strata only | 24/24 | 1,082 ms | 1,544 ms | 0 |
| MiniMax-M3 only | 19/24 | 1,519 ms | 2,904 ms | 24 |
| Automatic, fresh history | 22/24 | 1,194 ms | 2,450 ms | 3 |
| Automatic, after profiling | 23/24 | 1,170 ms | 2,440 ms | 3 |

Both automatic runs chose local for the same 21 cases and MiniMax for all three code reviews. All 21 local answers passed each time. MiniMax changed its answer on code_review-1 from failing to passing, which explains the extra point after profiling. It consistently missed code_review-2. Local passed all three reviews and was faster on both reviews where both baselines passed.

The next experiment should add independent code-review probes and check the resulting policy on held-out reviews. Also investigate completion-time estimates. Every recorded routing estimate exceeded ten times its observed duration. Repeat the comparisons before changing defaults. A single run per arm on short, checkable tasks says little about long coding sessions.

## Measurement

Strata served an 8,192-token context with all 3,072 experts in VRAM. Total GPU usage during serving was about 21.4 GiB. The server was already loaded. Local temperature was zero, MiniMax thinking was disabled and each generation was capped at 256 tokens.

The first run interleaved three separate histories across eight task families. The second repeated only automatic routing after a 41.4 s local screen with 56 passes, four failures and 15 unsupported probes. Request times exclude setup and screening. Baseline outcomes were used only for offline scoring.

See the [fresh audit](gpu-cold.md), [profiled audit](gpu-warm.md), [first run data](gpu-live.json), [second run data](gpu-profiled.json) and [reproduction instructions](../../QuickStart.md#optional-gpu-comparison-with-minimax-m3).
