# Does subscription routing pick the right model?

The router improved on Qwen alone by two correct answers, but missed two compared with MiniMax alone. Profiling reduced average latency and avoided a slow retry. In this small test MiniMax alone won on both total correct answers and correct answers within five seconds. Automatic routing won on mean latency versus MiniMax.

| Mode | Correct | Correct within 5 s | Median | Mean | p95 | MiniMax calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Qwen only | 14/24 | 14 | 225 ms | 577 ms | 2,062 ms | 0 |
| MiniMax only | 18/24 | 17 | 1,327 ms | 2,064 ms | 4,547 ms | 24 |
| Automatic, fresh history | 16/24 | 15 | 191 ms | 844 ms | 2,848 ms | 4 |
| Automatic, local reference screen complete | 16/24 | 16 | 279 ms | 794 ms | 2,761 ms | 6 |

## Choice audit

Both baselines passed 11 cases. Qwen was faster on all 11, and the router chose it on all 11 in both runs. Neither baseline passed three cases. The other ten are the most informative for accuracy.

- **Fresh history** chose the only passing endpoint on 3/10. One of the seven misses recovered on retry. The router initially selected Qwen 21 times and MiniMax three times.
- **After profiling** it chose the only passing endpoint on 4/10. It chose Qwen 18 times and MiniMax six times. It missed a support ticket, two transformations, two email redactions and one code review. No retry ran.
- On math-3 the fresh router started locally and retried on MiniMax in 6,281 ms total. Profiling sent the request directly to MiniMax in 2,763 ms. On code_review-1 both baselines failed, yet both automatic runs passed using MiniMax. Single samples can disagree.
- The two baselines together had a passing answer on 21/24 cases. This is a retrospective coverage measure, not a guaranteed ceiling or an estimate of future performance.

See the complete [fresh audit](routing-cold.md), [profiled audit](routing-warm.md), [first three runs](routing-live.json) and [profiled requests](routing-profiled.json).

## Why it missed

The router overestimated completion time by more than 10 times on every request with an ETA, 22/22 fresh and 23/23 profiled. The implementation estimates 128 or 256 output tokens for many tiny answers. When a server omits generation timing, it derives throughput from output tokens divided by total elapsed time, including network and prompt processing. That can make a one-word cloud answer look extremely slow. Replaying the fresh planner offline with both model times unknown changed 20/24 first choices. That experiment shows sensitivity to the timing input, not that every changed choice would be better.

The local reference probes cover arithmetic but omit several other task families. The router had no independent correctness check for most of these live answers. A syntactically valid wrong answer usually ended the request with outcome unknown. The external scorer checked correctness only after the response. It never trained the router.

The next experiment should estimate time separately for short structured replies and long generation, collect independent probes for transformation, triage and redaction, and compare on new held-out examples. Keep this run frozen for regression checks. No production policy was changed for this experiment.

## Method and limits

The [live harness](../../tests/routing-live.ts) sent real HTTP chat requests to the production gateway with one or both deployments registered. Each mode used its own in-memory ledger. Inputs were the same [24 synthetic tasks](representative.md), three per family. The first three modes ran sequentially in a rotating order with offsets to avoid sending identical prompts back-to-back. Qwen3.5 0.8B Q4_K_M ran on llama.cpp b10331 CPU at temperature zero with a 4K context. MiniMax-M3 used the configured subscription endpoint and provider sampling defaults. Both used thinking off and a 256-token generation limit. Cloud transport settings were applied by the harness. No raw responses or credentials were saved.

The second automatic run used a restarted engine and the normal full local scheduler before testing. The 60 supported reference checks took 11.365 seconds, with 12 passes, 48 failures and no transport errors. The 15 unsupported code execution cases did not run. The comparison workload was never recorded as profile evidence. Per-request duration includes gateway, generation and retries, excluding setup, probes and subsequent diagnostics. The first three modes shared a llama.cpp process, so prefix caching may favor later requests. In particular, the fresh router's retrieval calls took 74–91 ms versus 883–890 ms in the local baseline. This is a single run per case, not a reliable estimate of small latency differences.

## Reproduce

Regenerate both tables offline without credentials.

~~~sh
npm run --silent compare:report -- docs/results/routing-live.json
npm run --silent compare:report -- docs/results/routing-live.json docs/results/routing-profiled.json
~~~

The following opt-in commands consume subscription requests. Use the configured MiniMax-M3 endpoint in ~/.envoy-router/validation.env and the pinned small CPU cache from QuickStart. Free port 8080 first. The second command reads the previous call count from dist/routing-live.json so this pair of runs can dispatch at most 48 cloud requests. This experiment used 34. Each new invocation of the initial comparison starts a new allowance.

~~~powershell
$env:ALLOW_SUBSCRIPTION_COMPARE = "1"
npm run compare:live -- "$env:LOCALAPPDATA/envoy-router-dev"
npm run compare:live -- "$env:LOCALAPPDATA/envoy-router-dev" --profiled
~~~
