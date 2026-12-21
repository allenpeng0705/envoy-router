# Live workload comparison and subscription routing

The common setup is one local endpoint and one selected cloud model. The router decides where to run each request. It never searches the cloud account for a cheaper replacement. Subscription routing borrows the eligibility checks and task classes from EnvoyHome's mix-router.ts, need-class.ts and model-score.ts. Its ranking uses measured capability and completion time.

## Live results

Windows x64, Node 26.2.0. These are real deployments processing synthetic tasks. The [24-case workload](../../src/workloads.ts) sends one request per case with a 30-second timeout, 256 output tokens and no retry. Tools are simulated argument selection. Code review uses defect classification without executing generated code. Conversation cases supply a correction in the history. All three reports share the same workload digest.

| Family | llama.cpp | Strata | MiniMax |
| --- | ---: | ---: | ---: |
| Ticket routing | 2/3 | 3/3 | 3/3 |
| Data transformation | 1/3 | 3/3 | 3/3 |
| Function selection | 3/3 | 3/3 | 1/3 |
| Lookup in 40 records | 3/3 | 3/3 | 3/3 |
| Conversation corrections | 3/3 | 3/3 | 3/3 |
| Code review | 1/3 | 3/3 | 2/3 |
| Arithmetic | 0/3 | 3/3 | 1/3 |
| Email redaction | 1/3 | 3/3 | 2/3 |
| **Correct within five seconds** | **14/24** | **24/24** | **18/24** |
| Median time | 193 ms | 1,016 ms | 1,964 ms |
| p95 time | 2,008 ms | 1,461 ms | 3,284 ms |

- [llama.cpp b10331](workload-llama.json) ran Qwen3.5 0.8B Q4_K_M on CPU with 4K context and reasoning off.
- [Strata Inkling engine 0.1.83](workload-strata.json) ran Inkling-2-Mini SQ-20 with CUDA, 8K context and drafting off. A second run with recording enabled also scored 24/24. A separate gateway process read all 24 outcomes from the temporary ledger.
- [MiniMax-M3](workload-minimax.json) used the configured OpenAI-compatible endpoint. The run used 24 requests with 6,211 reported input tokens and 170 output tokens. Thinking was disabled for these short exact-answer checks per the [MiniMax compatibility guide](https://platform.minimaxi.com/docs/api-reference/text-openai-api). Normal gateway calls leave thinking at the provider default. No billing data was queried.
- Ollama has offline coverage. Its live run awaits the Windows archive. The Windows x64 helper verifies the Ollama 0.40.25 archive and small GGUF, imports it under a separate model directory, runs on loopback port 18941 and writes dist/workload-ollama.json. Other platforms can use the generic validation command with an existing server.

Local requests used temperature zero. The cloud used provider defaults. Exact text checks can reject equivalent phrasing. JSON comparisons allow key reordering while rejecting extra or duplicate fields for these fixtures. The reports contain case IDs, status, latency and available token counts. They omit messages, responses, endpoint URLs and credentials. Results measure the combined model, runtime, hardware and network. Different weights and three cases per family limit generalization. These are direct endpoint tests and do not establish router savings or qualify for M4 policy promotion.

## Subscription policy

The selected prepaid model has zero modeled incremental dispatch cost. No budget or artificial daily ceiling is required. Use this mode only for included calls. The router cannot infer an account's remaining quota, prevent provider-side overages or verify billing from an API key.

Privacy, required tools, available context, configured deadlines, explicit limits and session constraints apply before scoring. Capability floors are advisory if no route qualifies. Simple tasks require a provisional score of 0.65. Above that threshold speed decides, with a local tie break. Standard tasks use a 0.70 floor and 65% capability weight. Hard tasks use a 0.80 floor and 85% capability weight. Remaining weight goes to time. These are starter heuristics. The subscription bypasses the price-based M4 promotion path.

REMOTE_DAILY_CALLS optionally caps subscription requests per UTC day per ledger. Pending fallbacks reserve a slot and unused slots are released on settlement. The gateway pauses subscription routing for 60 seconds after an HTTP 429. The direct validation runner is separate and limited to one 24-case suite per invocation. A metered private endpoint still requires a dispatch price and a budget.
