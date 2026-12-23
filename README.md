# envoy-router

See the [current milestone assessment](docs/implementation-plan.md#milestone-assessment-after-m88) for implementation status, remaining validation and the recommended next step.

**[M9.0c decision replay](docs/results/m90c.md)** reproduces baseline choices offline from frozen profiles and policy inputs. See [replay and grade corrections](QuickStart.md#decision-replay-and-grade-corrections) for opt-in setup.

**[M9.0b durable scoring history](docs/results/m90b.md)** is opt-in. See the [history controls](QuickStart.md#optional-score-history) for retention, local replay and erasure. Back up the closed ledger before upgrading to schema 14.

**[Capability, history, latency and billing](docs/results/readiness.md)** covers operation counts, learning from downstream checks and per-account reconciliation. See [independent outcomes and billing](QuickStart.md#independent-outcomes-and-billing).

**[M1 through M8 validation](docs/results/foundation.md)** covers live local recovery, timing, rollback and outstanding evidence. The [M9.0 scoring snapshot](docs/results/m90.md) is available for offline testing. Normal routing still uses the existing rules.

**[M8.8 routing corrections and validation](docs/results/m88.md)** covers recovery reliability, latency estimates, metered accounts, separate evaluation allowances and live llama.cpp and Strata checks.

**[M8.7 hardening and validation](docs/results/m87.md)** covers recovery history, profile isolation, checked confidence, additional subscription accounts and optional semantic evaluation. See the [QuickStart](QuickStart.md#additional-included-accounts).

**[M8.6 alignment review](docs/alignment-review.md)** covers shared endpoints, output limits, separate recovery evidence and checked cloud-to-local fallback.

**[M8.3–5 development report](docs/results/m8-release.md)** — Summary calibration, guarded rollback and offline creative and code evaluations are available. No production override or code runner is approved.

**[M8 shadow evaluation](docs/results/m8-shadow.md)** — The router now records what it would choose for open-ended requests without calling another provider. The optional [summary screen](QuickStart.md#summary-screen-preview) runs synthetic local probes. Both features leave production model selection unchanged.

**[Cold-start routing on 16 tasks](docs/results/bounded-answers.md)** — With empty history, Strata completed 14 requests locally and the 0.8B CPU model completed three. After three successful background probes per family, Strata also handled the two label choices in a separate test. Both experiments used a simulated subscription endpoint.

**[M5–M7 validation](docs/results/m5-m7.md)** — The profiled router passed 24/24 checks locally. With no profile it chose cloud on all 24 and passed 17. Keep automatic local evaluation enabled and persist the ledger across restarts. See [routing controls](QuickStart.md#routing-controls).

A router for local and cloud language models. Its goal is to lower the **cost per successfully completed task** while meeting the user's quality and completion-time requirements.

When can a small local model do the job? Envoy Router aims to answer that question using the task, the models available, and evidence from previous attempts. Sometimes trying a cheaper model first saves money. Sometimes it adds delay and a second bill.

**One local model and one cloud subscription** — Run npm run start:subscription with an OpenAI-compatible API base, model ID and key. The router weighs correctness and completion time without requiring a spending cap for included calls. See the [QuickStart](QuickStart.md) and [live 24-case comparison](docs/results/representative.md) and [routing decision audit](docs/results/routing.md).

The [profile restart test](docs/results/cache.md) restored all 105 results before the first request with zero repeat probes. The [cold-start experiment](docs/results/startup.md) measured the first usable family profile in 2.46 seconds on a loaded RTX 4090 deployment. The [105-probe MiniMax comparison](docs/results/screen.md) shows how routing changes after local profiling. The [RTX 4090 routing audit](docs/results/gpu.md) compares Strata Inkling-2-Mini with MiniMax-M3 and checks whether profiling changed the router's choices. The [expanded evaluation](docs/results/expanded.md) compares the 75-probe GPU and low-end CPU profiles and measures updated routing decisions.

**M4** adds automatic local failure probes, shadow scoring and guarded promotion for subtotal invoices. The [M4 report](docs/results/m4.md) explains when the baseline stays active.

**M3** adds a stronger local fallback, session continuity, client-run tool history and streaming. See the [compatibility matrix and verification report](docs/results/m3.md). Start with the [QuickStart](QuickStart.md), [M2 live report](docs/results/m2.md) and [M1 routing baseline](docs/results/m1.md). Later sections describe the broader target design.

See the [detailed design](docs/design.md) for evaluation, routing rules, interfaces, and acceptance tests.

See the [testing strategy](docs/testing.md) and [E2E scenario catalog](tests/scenarios.csv) for milestone release criteria.

Follow the [step-by-step implementation plan](docs/implementation-plan.md) for delivery order and test gates.

## First run with no router configuration

The common setup is one running local model and one cloud model already connected to the client. Start Envoy Router and send the first request. No model registration, score entry, strategy selection, or benchmark wait is required.

1. **Discover available models.** Check known local server addresses on loopback and reuse the cloud provider and model authorized for this client. Never forward cloud credentials to local endpoints. If only one model is available, use it when eligible. If neither is available, explain how to connect one.
2. **Build the registry automatically.** Read endpoint metadata first. For example, [llama.cpp server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) exposes server properties through `/props`. The [OpenAI model list](https://developers.openai.com/api/reference/resources/models/methods/list) provides model identifiers that the router can match against a catalog.
3. **Fill gaps from a bundled catalog.** Match provider, model ID, and revision against versioned profiles built from official model cards and pricing pages. Refresh the cache periodically outside the request path. Record the source and date for each property. Use the smaller of the published context limit and the configured runtime limit.
4. **Route immediately.** Use provisional task scores from the matching profile or a low-confidence model family estimate. For an unknown model, start with short, verifiable work that fits known limits. Leave unsupported claims about features and pricing unknown. Never assume an unknown price is zero or authorize cloud use from a discovered credential alone.
5. **Calibrate in the background.** Run local checks when resources permit. Replace provisional estimates with deployment-specific evidence as it accumulates. Learn from authorized cloud requests without running paid cloud benchmarks by default.

For example, if a model card advertises 128K tokens but the local server is configured for 8K, use 8K for routing. A long request can go directly to an eligible cloud model without waiting for a local failure.

## Example

Suppose you have a local model served by llama.cpp and a paid cloud model.

- **Extract invoice fields into JSON.** Try the local model if it has a good record on similar inputs. Check the schema and compare values with the source. If a check fails, send the original task and the failed checks to the cloud model, provided the data may leave the machine.
- **Investigate a bug across several files.** Start with the stronger model if the local model cannot fit the relevant context or has struggled with similar debugging tasks. Keep related follow-up turns together so the investigation retains its context.

A valid JSON response can still contain the wrong amount. The router needs a way to distinguish a successful API call from a successful task.

## Model registry

For several models on one engine or across engines, use the optional [deployment registry](QuickStart.md#deployment-registry). It supports up to 64 local and included-subscription deployments. Existing single-model and two-slot setups need no changes. See the [M9.1 verification report](docs/results/m91.md).

Each entry describes a model as deployed at a particular endpoint. Possible backends include local engines such as llama.cpp and Strata, and cloud providers such as OpenAI, DeepSeek, Anthropic, and Qwen.

| Property | How the router uses it |
| --- | --- |
| Model ID, endpoint, local or cloud, availability | Identify reachable models and apply data-sharing rules |
| Context window and output limit | Check that the input, history, and expected answer fit |
| Supported features | Match requirements such as tool calls or structured output |
| Input and output prices, optional local running cost | Estimate the cost of each attempt |
| Capability scores by task type | Estimate which models can handle extraction, summarization, coding, and other tasks |

## Inspect request difficulty

[Shadow assessment](QuickStart.md#inspect-request-difficulty) records task requirements on the same scale as capability probes when score history is enabled. [Capability comparison](QuickStart.md#compare-request-difficulty-with-capability) then checks those requirements against each admitted deployment's measured curves. Both steps use local rules and add no inference calls. The current router continues to make the dispatch decision. See [M9.3 results](docs/results/m93.md), [M9.4 results](docs/results/m94.md), [M9.5 results](docs/results/m95.md), [M9.6 results](docs/results/m96.md), [M9.7 results](docs/results/m97.md), [M9.8 results](docs/results/m98.md), [M9.9 results](docs/results/m99.md) , the [paired evaluation](docs/results/m9-complete.md), the [small/middle evaluation](docs/results/m9-v2.md) and the [closer-speed Ollama evaluation](docs/results/m9-v3.md).

## How the router learns what a model can do

[M9.2](docs/results/m92.md) gives model probes and task difficulty a shared, versioned scale. [Inspect a deployment](QuickStart.md#inspect-difficulty-and-capability) from existing evidence without running inference. The estimates are diagnostic. The baseline still selects models. [M9.2b](docs/results/m92b.md) uses weak starting estimates and verified history to prioritize additional local checks during idle time.

The router estimates **how likely each available model is to succeed on this particular task**. A short request to reconcile contradictory totals can be harder than a long request to copy a single labeled field.

### 1. Evaluate new and changed local models automatically

When a local model appears or changes, fingerprint its weights or reported revision, quantization, prompt template, and inference settings where available. Run a small versioned suite locally in the background. Cache results by fingerprint and suite version. If the identity is uncertain, periodically rerun a few reference cases to detect changes.

Each test contains a prompt, input, expected result, and scoring rule. For example, the following cases share the instruction “Return the final amount due as JSON. Use null if the amount is missing or ambiguous.”

| Difficulty | Input | Expected JSON | Check |
| --- | --- | --- | --- |
| Direct | Amount due $42 | `{"due":42}` | Parse and compare |
| Distractors | Subtotal $42. Tax $3. Amount due $45. | `{"due":45}` | Ignore subtotal and tax |
| Missing value | Estimate $42. Final amount pending. | `{"due":null}` | Reject invented amounts |

Record passes, failures, latency, and sample counts by task type and difficulty. No one needs to assign capability scores by hand. Until there is enough evidence, treat the model as uncertain and favor tasks with reliable checks.

### 2. Estimate difficulty before choosing a model

Infer the task type from the request. Look for observable signals such as input length, competing values, dependent steps, tool requirements, and prior failed attempts. Estimate how well the result can be checked separately from how hard it is to produce.

Start with simple rules. As verified outcomes accumulate, train a lightweight predictor to estimate success for each model using these signals. Compare predictions with actual outcomes on later tasks before replacing the rules.

One possible initial scoring rule gives benchmark results the weight of five observations. If a model passes 80% of the relevant benchmark and then succeeds on 18 of 20 comparable verified requests, its estimated success rate is **(5 × 0.80 + 18) / (5 + 20) = 88%**. The weight is illustrative. Keep evidence counts visible and treat sparse results cautiously. With no relevant benchmark or history, report an unknown score.

### 3. Learn from real work

For each attempt, record the model fingerprint, task features, strategy, predicted success, validation outcome, failure reason, latency, and cost. Keep raw prompts and responses out of logs by default. Count only verified results toward correctness. Track outages separately and leave unverified answers unlabeled. A successful fallback does not give the first model credit.

Routing affects the evidence collected. A model that never receives harder tasks cannot demonstrate improvement. Periodically run bounded local tests on representative synthetic cases for underexplored categories.

### 4. Improve the evaluation suite automatically

Group recurring errors by task features and generate synthetic variants from test templates. For example, repeated confusion between subtotals and final totals could trigger cases with reordered fields and different currencies. Compute expected answers independently from the generated data. Reject duplicates and cases without a reliable answer. Version the additions and rerun affected evaluations.

Keep a fixed reference suite for comparisons across versions and separate held-out cases for testing routing changes. Adopt a new routing policy only if it meets the quality target and improves cost or reliability on unseen cases. Keep the previous policy available for rollback.

## How long will a correct answer take?

A local model may reliably finish in 12 hours while an authorized cloud model takes 3 minutes. For interactive work, route directly to the cloud when quality and budget allow. For an overnight job with enough time, the cheaper local model may be preferable.

Before dispatch, estimate queueing, model loading, prompt processing, generation, validation and any retry. Compare full completion times across eligible routes. A fast first token can still lead to a long wait. Learn speed separately from correctness for each deployment and current load. If only a slow local model is allowed, report its estimated duration and respect any hard deadline.

## Automatic strategy selection

The router chooses a strategy for each request and reassesses it after a failed check. Users can set hard limits on spending and data sharing without choosing a strategy or scoring models.

| Strategy | When to use it | Routing behavior |
| --- | --- | --- |
| Economy | Strong evidence that a cheap model can handle a readily checked task | Try the cheapest model meeting quality and time targets |
| Balanced | Several routes look viable, with different costs and failure rates | Compare expected total costs, including fallback, among routes meeting quality and time targets |
| Quality | Mistakes are costly, verification is weak, or a previous attempt failed | Prefer the eligible model with the best evidence of success on similar work |

For example, a routine invoice may start in Economy. If the extracted total fails a consistency check, switch to Quality for the retry. A later invoice with competing totals may start in Balanced as the router learns from these failures. No strategy can override a local-only rule or spending limit.

## Routing and fallback

1. **Filter candidates.** Exclude models that violate privacy rules, lack required features, or cannot fit the request. If none qualify, explain why.
2. **Choose a starting model.** Apply the automatically selected strategy using the current scores and evidence counts.
3. **Check the result.** Detect endpoint errors, timeouts, and truncated output. Run task-specific checks when available, such as schema validation or caller-provided tests. If quality cannot be verified, apply the quality policy automatically. Report any remaining uncertainty.
4. **Escalate once in the first version.** If an attempt fails, try a stronger eligible model within the remaining budget. Preserve the original request and relevant history. Never automatically repeat a tool action that may already have taken effect.
5. **Report the outcome.** Show the selection reason, attempts, checks, estimated cost, and any unresolved failure.

With only one local or cloud model, the same checks apply. If it fails and no fallback exists, return the failure. With multiple models, fallback depends on suitability for the task and can stay entirely local.

## When is a cheaper first attempt worthwhile?

Suppose a cheaper attempt costs $0.02 and a stronger attempt costs $0.10. If 30% of cheaper attempts require escalation, the average cost is $0.02 + 0.30 x $0.10 = **$0.05 per request**. At 80% escalation, the cost matches going directly to the stronger model. A slow first attempt can make the route unacceptable even at 30% escalation.

This example assumes the fallback costs the same as a direct call. In practice, extra context can raise that cost, and undetected mistakes can make a cheap route look better than it is.

## First milestone

Automatically discover one local endpoint and reuse one authorized cloud model. Support either alone and ship a small offline catalog. Implement automatic local evaluation, rule-based strategy selection, one fallback, and score updates from verified outcomes. Enforce local-only and budget limits. Defer learned prediction and automatic test generation until the baseline is measurable. Begin with structured extraction because the results can be checked against known answers.

Run the same representative tasks through local-only, cloud-only, and routed configurations where permitted. Compare correctness, total cost divided by successful tasks, latency, and escalation rate. Review incorrect answers that passed validation before expanding to more task types, more endpoints, and multi-turn workflows.
For development, [test an external llama.cpp, Strata or Ollama server](QuickStart.md#test-external-engines-during-development). Envoy Router does not ship models or inference engines.
Windows, Linux and macOS developers can [preview hardware recommendations and download an external test server](QuickStart.md#portable-local-engine-setup).
