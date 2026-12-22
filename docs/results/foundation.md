# M1 through M8 validation

At the time of this run, M9 was on hold. The [assessment](../implementation-plan.md#milestone-assessment-after-m88) lists the evidence still needed. All new inference here ran on loopback with synthetic inputs. No cloud calls, deployment promotion or semantic activation occurred.

## Recovery and time estimates

See the [first run](foundation-live.json), [repeat](foundation-final.json) and [test procedure](../../QuickStart.md#test-recovery-and-latency-with-two-local-engines). A proxy altered the response after real llama.cpp inference. In both runs a wrong number, a disconnect and HTTP 503 each led to one verified Strata recovery. HTTP 403 stopped after the first call with gateway status 422. The refusal row has good set to false because there was no invoice answer. These are controlled failures. Real provider incidents remain untested.

The [harness](../../tests/foundation-live.ts) starts fresh history per engine and run. Each uses the same 60 synthetic numeric inputs, 20 for warmup followed by 40 measurements. The ms field measures elapsed routing time through the final attempt. The p95 field is the prediction in seconds made before dispatch. Coverage counts measured requests at or below that estimate.

| Engine | Correct across both runs | Observed p95 in ms by run | Coverage by run |
| --- | --- | --- | --- |
| llama.cpp CPU, Qwen 3.5 0.8B | 120/120 | 306, 297 | 37/40, 38/40 |
| Strata GPU, Inkling 2 Mini SQv2-20 | 120/120 | 645, 640 | 38/40, 40/40 |

The small CPU model was faster for this short checked response. The runs use different models, repeat one template and do not establish tail calibration for other tasks or hardware.

## Router regressions

- M2 gained cases for ordering questions and arithmetic wording outside the bank. Independently calibrated difficulty labels are still missing.
- M4 now observes the primary outcome once per settled promoted request. Two invalid primary answers in the rollback window restore the baseline even when recovery succeeds. In the gateway test each recovered request still settles successfully with 160 units spent across both attempts. Production learning needs independently graded, time-separated observations.
- M6 reserves the final seven units for an in-flight metered request. The test rejects a concurrent request and a later request without another provider call. Real account isolation and invoice reconciliation remain open.
- The clean package passed 256 tests. All [43 scenarios](foundation-report.jsonl) passed. Revision identifies the base commit with working tree changes. The [simulation](foundation-mixed.json) ran 2,000 requests with 400 retries and zero outstanding reservations. The [unfamiliar workload](foundation-unfamiliar.json) ran 16 cases. All 17 semantic replay traces matched the [frozen baseline](m8-shadow.json).
- M3 still needs Ollama. The pinned archive transfer resumed after an interruption. The validator now supports the full [compatibility check](../../QuickStart.md) after verification. No Ollama result has been recorded yet. M7 still needs independent production comparisons against single-model baselines. The [previous local comparison](m88.md) used synthetic examples.

## M8 blinded pilot

Each live test writes a new directory under dist. Keep private-key.json with the coordinator. Give each independent reviewer only review.json and a copy of ballot.json. Preserve packetId and group order. Enter a distinct pseudonymous reviewer ID using lowercase letters, digits, underscores or hyphens. For each group choose A, B or tie and rate both drafts from 1 to 5 for relevance, coherence, style and originality in that order. Higher is better. A third reviewer can resolve disagreements.

Run the following in the project root, replacing DIR with the generated directory and using the completed ballots. Add the third ballot last if available.

```sh
npm run --silent test:semantic-report -- pilot DIR/review.json DIR/private-key.json DIR/one.json DIR/two.json
```

The report checks that ballots match the packet and key, computes draft constraints and rejects duplicate reviewer IDs. IDs cannot establish real reviewer independence. No votes were supplied. Three groups cannot meet the 200-group creative gate. Summary release requires separate independent grades. Code execution remains disabled pending a reviewed isolated runner and hidden tests.
