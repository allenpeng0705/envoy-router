# M2, M4, M5 and M6 implementation assessment

The [milestone table](../implementation-plan.md#milestone-assessment-after-m88) separates design alignment from release approval. These changes cover the existing gateway and local evaluation workflow. The subsequent [M9.0 review](m90.md) opened shadow development.

## Live local comparison

The [comparison harness](../../tests/readiness-live.ts) chooses a model before collecting the two answers. It runs both local engines to make the baselines comparable. Each engine gets 20 training cases and the same 16 held-out cases. An independent arithmetic calculation supplies the training grades. The test freezes the ledger for the remaining eight one-step and eight multi-step cases. It stores timing and correctness without answer text. No cloud endpoint or judge was involved.

| Run | CPU correct | GPU correct | Selected correct | Total selected inference time |
| --- | --- | --- | --- | --- |
| [Initial rule](readiness-first.json) | 0/16 | 16/16 | 8/16 | 6.826 s |
| [New operands after correction](readiness-live.json) | 1/16 | 16/16 | 16/16 | 9.817 s |
| [Original operands after correction](readiness-recheck.json) | 0/16 | 16/16 | 16/16 | 9.784 s |

The CPU model was Qwen 3.5 0.8B on llama.cpp. The GPU model was Inkling 2 Mini on Strata. In the changed-operand run, CPU alone took 2.661 s. The router selected Strata every time, matching its accuracy and cost in inference time. Times sum the selected calls and exclude the other baseline, gateway overhead and profile preparation. The experiment shows a correction on this workload, with no advantage over using Strata alone. The original cases were used to diagnose the problem. The changed operands share the same task design.

With the [two local engines prepared](../../QuickStart.md#test-recovery-and-latency-with-two-local-engines), run the following in PowerShell. Append `--original` to repeat the original questions with the current planner.

```powershell
npm run --silent test:readiness-live -- "$env:LOCALAPPDATA/envoy-router-dev" http://127.0.0.1:18884 inkling-2-mini-sq-20
```

## Rules and limits

- **M2** counts operations in explicitly requested arithmetic expressions and ordering instructions. These counts estimate difficulty and provide no correctness label. A requested band with three available probes can now be scheduled before unrelated checks. Qualification thresholds stay unchanged. Difficulty across unrelated families still needs external calibration.
- **M4** accepts one trusted downstream grade for a successfully delivered, unverified primary answer. The gateway limits eligibility to bounded single-user requests in math, reasoning, retrieval, instruction, redaction, transform and triage. JSON, fixed-choice labels, sessions, streaming, tool use and retries are excluded. No answer text is stored. Grades do not rewrite attempt outcomes, promote a paired policy or activate a semantic override.
- Estimates require at least 20 grades from the newest 100 matching the fingerprint, family, difficulty and need within seven days, or one hour for provisional identities. The existing posterior combines them with the matching probe estimate or prior. A changed fingerprint starts separately. Forgetting a fingerprint removes grades while retaining charges. For harder math without matching probes or enough grades, the router lowers priority if the 90th percentile of accuracy for at least 20 cheap one-step grades falls below 50%. Easier successes never establish harder competence. This warning was calibrated on a narrow experiment and needs broader validation.
- **M5** adds the current primary queue to the historical route p95. When both are known, time comparisons use the higher of that prediction and the expected duration. Eligibility, time targets and session affinity take precedence over the warning. The earlier [invoice benchmark](foundation.md) remains a separate measurement of tail coverage.
- **M6** stores the account alias for each planned cloud position and aggregates only recorded cloud attempts on settled requests. The [offline command](../../scripts/history.ts) compares whole-ledger costs and call counts against supplied totals. This is a consistency check. Live provider billing rules may differ, particularly for failures. Existing ledgers upgrade to schema 12. See [backup and usage instructions](../../QuickStart.md#independent-outcomes-and-billing).

## Verification

All 266 automated tests passed after a fresh offline installation of the source package. The [regressions](../../tests/readiness.test.ts) cover unseen wording, scheduling, rejection of duplicate grades, gateway routing, restart, erasure, changed deployments, queue delays, time targets, same-origin accounts and fallback billing. All [43 scenarios](readiness-report.jsonl) passed. The [mixed simulation](readiness-mixed.json) completed 2,000 requests with 400 retries and no outstanding reservations. The 17 semantic traces matched the frozen baseline. No paid calls were made.
