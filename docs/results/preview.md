# Historical preview test record

Superseded by the [M1 report](m1.md).

Working tree based on 8aeb4eb · Windows x64 · Node 26.2.0 · synthetic cases v1

## Reproduction

~~~sh
npm ci
npm test
npm run --silent test:report
npm run evaluate -- inkling-2-mini-sq-20 http://127.0.0.1:18884 full
~~~

The last command requires a running external model. The other tests use loopback fixtures. The Windows PowerShell wrapper check also passed. Node was selected for built-in HTTP cancellation, SQLite, child-process testing and direct TypeScript execution. Python clients can use HTTP without deploying a second router.

- 65 automated tests passed, including 27 active end-to-end scenarios. The [scenario report](scenarios.jsonl) covers all 26 M1 simulations plus E23. Sixteen scenarios remain pending. IDs use fixed inputs and controlled timing, without random sampling.
- Negative controls reject empty and intentionally failing suites, unexpected TCP destinations, extra or misordered calls, leaked synthetic markers and double billing. The offline guard applies to Node TCP sockets in test processes. It is not an OS network sandbox.
- The initial secondary adapter is a trusted loopback chat endpoint with a separate synthetic bearer token supplied by the operator. No paid calls were made. HTTP response tokens and fixed dispatch costs are recorded separately.
- The real Strata engine reported Inkling-2-Mini SQ-20 on CUDA with an 8K context. The smoke response matched OK. A separate gateway test discovered the model and verified the labeled invoice total of 45. The temporary server was stopped after testing.
- The [direct model evaluation](strata-smoke.json) passed 60 of 60 supported short synthetic prompts. Median 692 ms, nearest-rank p95 2290 ms, total 51.404 seconds. The 15 coding cases were unsupported. The prompts are closely related template variants. This run cannot establish general accuracy, real-world savings or a production latency guarantee.

## Outstanding gates

M1 stays open. The llama.cpp download failed during transfer and the GGUF connection timed out. The pinned llama.cpp live release check and Ollama compatibility remain unverified. Discovery requires an explicit loopback origin. Direct cloud adapters, automatic price and timing data, calibrated per-task probabilities, token-level billing and comparative workload baselines remain pending.

M2 has a standalone evaluation command and verified invoice evidence. Scores are derived from unique SQLite attempts with a prior weight of five. E23 checks 18 passes and two failures against a prior of 0.8 after restart. The remaining work includes automatic fingerprinting, independent coding isolation, background scheduling, automatic use of benchmarks and confidence intervals. Do not use this preview to authorize real spending.
