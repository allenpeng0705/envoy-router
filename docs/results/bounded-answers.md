# What changed for the six previously unchecked requests

The [original comparison](cold-unfamiliar.md) sent all six to the subscription candidate. Inspection found four requests with independently calculable answers and two with explicit choices. None required unrestricted text generation.

## Cold gateway

Same 16 requests, empty ledger per deployment, engines already loaded, no scheduler, one-second remote estimate. The remote endpoint is an offline loopback fixture with the correct response. All returned answers matched the separate answer key in this run.

| Local engine | Local completions before → now | Wrong local answers caught | Fixture calls before → now |
|---|---:|---:|---:|
| [Strata Inkling-2-Mini](labels-gpu-routed.json) | 10 → 14 | 0 | 6 → 2 |
| [llama.cpp Qwen3.5 0.8B CPU](labels-cpu-routed.json) | 2 → 3 | 7 | 14 → 13 |

Cases 11–14 cover midnight arithmetic, periodic signals, Python index validity and explicit first or last occurrence. Strata passed all four in 601–623 ms each. The CPU model passed the indexing question. Three wrong answers were rejected and recovered. All four grammars have separate evidence keys. Strata passed [24 synthetic variants](labels-variants.json) across eight grammars. These checks exercise known formats, including tasks used to develop the rules. They do not estimate generalization to arbitrary prose.

## Label choices after idle evaluation

The ticket and tool choices have no independent answer key in production. Their output must be one of two explicit labels. Either allowed label remains unknown, even when it is wrong. Invalid labels can trigger ordinary recovery. A label choice never earns verified credit. With mandatory verification enabled these requests are rejected before inference.

The follow-up experiment used a fresh ledger for each family. A different first question went to the fixture, triggering normal idle scheduling. The harness waited for three synthetic probes before submitting the original question and a new question with the other answer position. Production requests do not wait for probes. The three-probe limit isolates the early decision. Full background profiling normally continues.

| Engine | Triage probes | Tool probes | Four follow-ups |
|---|---:|---:|---|
| [Strata](labels-gpu-followup.json) | 3/3 | 3/3 | 4 local, 4 correct, 599–612 ms per answer |
| [llama.cpp](labels-cpu-followup.json) | 1/3 | 1/3 | 4 fixture |

The [GPU](labels-default-gpu-followup.json) and [CPU](labels-default-cpu-followup.json) repeated the same choices with no configured remote timing and a simulated 900 ms response. The initial screen itself costs local compute. Three fast passes are provisional evidence. A valid but semantically wrong choice can still get through. The first request in an unfamiliar family can still go to cloud. The two experiments use separate ledgers and should not be combined into a claim of 16 immediate local completions.

## Reproduce

Run `npm run test:unfamiliar` for [isolated planner decisions](labels-plan.json). For a running trusted Strata server and the pinned CPU cache respectively, use:

```powershell
npm run test:unfamiliar -- --server http://127.0.0.1:18884 inkling-2-mini-sq-20 --followup
npm run test:unfamiliar -- "$env:LOCALAPPDATA/envoy-router-dev" --followup
```

Append `--unknown-speed` for the delayed fixture. Replace `--followup` with `--routed` for the 16-request sequence. Live model output varies. [Automated tests](../../tests/labels.test.ts) cover ambiguity, invalid recovery, model changes, cross-family evidence and slow estimates. No external inference was used.
