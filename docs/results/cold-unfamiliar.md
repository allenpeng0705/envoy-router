# Cold routing on unfamiliar requests

> Historical baseline. See the [expanded checks and follow-up experiment](bounded-answers.md) for current behavior.

The [16 cases](../../tests/unfamiliar.ts) were written and the [previous choices](cold-before.json) recorded before changing the planner. They are now regression fixtures. Ten use familiar validator formats with new values, including negative subtraction, leading zeros, mixed case, masking and subtotal distractors. Six use other instructions such as a midnight train arrival, indexing and dispatch classification. The evaluator uses separate hand-entered answers. No prompt is added to the local probe bank.

## Results

| Local deployment | Direct correct | Direct correct on checkable subset | First local attempts in gateway | Verified locally | Recovered by fixture | Total fixture calls |
|---|---:|---:|---:|---:|---:|---:|
| [Strata Inkling-2-Mini-SQ-20](cold-gpu.json) | 16/16 | 10/10 | 10 | 10 | 0 | 6 |
| [llama.cpp Qwen3.5 0.8B CPU](cold-cpu.json) | 4/16 | 3/10 | 6 | 2 | 4 | 14 |

Each gateway started with an empty in-memory ledger and a running local engine. No background scheduler was attached, so the results isolate foreground learning. The subscription was a loopback server returning known correct answers. No external requests or subscription calls were made by the benchmark. Two settings were tested.

- A one-second configured remote estimate. The old planner picked cloud on all 16 isolated requests. The [new planner](cold-after.json) tried local on ten and left the six unsupported requests on cloud. The [GPU gateway](gpu-routed.json) and [CPU gateway](cpu-routed.json) accumulated history across the sequence. The direct files report model answers and separate hypothetical choices at capture time, before the change for CPU and after it for GPU. Use the paired planner reports for comparison.
- No initial speed estimates, with a simulated 900 ms remote delay. [GPU](gpu-default.json) and [CPU](cpu-default.json) reproduced the same counts. Strata's ten local attempts took 604–906 ms. Four wrong CPU answers added 126–174 ms each before successful recovery. The next request in each of these four families went directly to the fixture. This also skipped a retrieval task the CPU had solved in isolation. In an initial sensitivity run with effectively instantaneous loopback responses the CPU tried local only once, then favored the fast fixture.

All 16 returned answers matched the test key in each gateway run. Six per run remained unknown to the router. The fixture guarantees correct recovery, so this does not establish real cloud accuracy or latency, generalization to open-ended tasks, or an improvement on the [earlier MiniMax workload](m5-m7.md). Both engines were already loaded. Cold refers to routing history.

## Policy

For a bounded, independently checkable, non-hard single request, consider a zero-cost primary local deployment with an eligible included subscription fallback. Exclude streams, sessions and tool requests. Require a fingerprint, no benchmark evidence, and either no production samples or fewer than five with every answer verified. Normal eligibility, quota reservation, quality and timing filters remain in force. A recent retryable failure blocks the trial. Normal ranking still applies outside the trial. A missing cloud ETA under a configured time bound disables exploration.

Cap the primary attempt at 1.5 seconds or the estimated cloud duration, whichever is shorter. Also hold back the cloud estimate plus 100 ms under a time target and skip trials with less than 250 ms left. Declines are terminal. Model responses never become verified merely by succeeding at transport. The full scheduler separately prioritizes the requested family and difficulty and restores short idle delays for up to three missing probes without increasing its dispatch limit.

## Reproduction

Run `npm run test:unfamiliar` to replay isolated decisions offline. For local inference, use one of the following from the repository root.

```powershell
npm run test:unfamiliar -- "$env:LOCALAPPDATA/envoy-router-dev"
npm run test:unfamiliar -- --server http://127.0.0.1:18884 inkling-2-mini-sq-20
```

Append `--routed` to either command to test the gateway and append `--unknown-speed` as well to simulate 900 ms cloud latency without an initial estimate. The first command uses the pinned Windows CPU cache and needs port 8080 free. The second expects a running trusted loopback server. The [slow-provider tests](../../tests/cold.test.ts) cover cancellation, recovery, deadlines and changed probe priorities. [Load replay](cold-mixed.json) used 2,000 fixture requests with 400 retries and zero outstanding reservations.
