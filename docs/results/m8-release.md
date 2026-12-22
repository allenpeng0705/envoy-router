# M8.3–5 development report

**Deployment status** — No production release is approved. The shipping digest allowlist is empty. The live gateway continues to use baseline routing. Summary activation and rollback were exercised with test-only approvals and loopback providers. Neither a positive offline score nor a catalog entry authorizes traffic.

## M8.3 calibration

The [calibration evaluator](../../src/summary-release.ts) estimates one conservative success probability per exact deployment and short English summary slice. It has no transfer rule for unfamiliar models. The [synthetic comparison](m8-calibration.json) checks the implementation, including the approval boundary.

| Synthetic scenario | Numerical result | Approved |
|---|---|---|
| Favorable | Passed | No |
| Weak local answers | Failed calibration quality and held-out agreement | No |
| Slow local answers | Failed quality, latency and held-out agreement | No |
| Shifted holdout | Failed held-out agreement | No |
| Expired evidence | Rejected | No |

Run `npm run test:semantic-report -- demo`. For reviewed input use `npm run test:semantic-report -- summary FILE.json`. The [fixture constructor](../../tests/summary-fixture.ts) illustrates the input shape. Never promote its generated data.

- Use one frozen local and remote fingerprint per file, with exact billing mode, integer remote cost in microdollars, issued and expiry times in Unix milliseconds, rubric version and incident count. Maximum lifetime is 30 days. The current release gate accepts included subscriptions or fixed-price cloud recovery with zero-priced local work.
- Supply the [paired audit](m8-shadow.md) and a separate calibration row per declared calibration group. Each row has a group ID, complete elapsed milliseconds and two independent blinded reviews. Each review records a pseudonymous reviewer ID and booleans for required facts, faithfulness, concision and critical failures. Resolve a disagreement with a distinct third reviewer. An unresolved grade, a severe error or a reported incident blocks approval.
- Require at least 200 calibration groups and 200 **different** changed holdout groups. Preserve the original paired quality, regression, latency and benefit gates. Also require the lower bound for timely local success to reach 95% in calibration and on the changed holdout, and observed holdout success to be within five percentage points of calibration. Report the Brier score, which is mean squared probability error. This is a constant per-slice estimate. It cannot predict which individual answer is wrong.
- Offline checks cannot verify reviewer independence, renamed sources, deployment provenance or the absence of undisclosed incidents. The release review must check these and the raw evaluation process before pinning an immutable evidence digest in a distribution. No independent production corpus was available for this build.

## M8.4 activation and rollback

Back up the closed ledger before schema 10 migration. The migration adds a release table, one active version per local fingerprint and slice, and an attempt trigger. Restore the backup to downgrade. [Tests](../../tests/summary-release.test.ts) cover migration from schema 9, concurrent reservations, version supersession, recovery and restart.

- The server reads an optional `SEMANTIC_RELEASE` file at startup. An unreadable, unapproved or inconsistent file leaves the baseline in effect. `POLICY_BASELINE=1` and `SEMANTIC_BASELINE=1` disable summary overrides. The latter leaves the invoice learner alone. `SEMANTIC_REVOKE` accepts the 64-character digest of a previously activated release to suspend it on restart. Stop serving that file on all processes. Check `/router/policy` and the request decision's semantic fields.
- A qualifying release can change only a cloud-first, in-scope summary. Both deployments must be stable, with known context and matching fingerprints. Three fresh local screen results must contain the required phrases within the time target. A screen never certifies correctness. Timing uses the release p95 and any slower runtime estimate. Busy deployments, changed identity, mandatory verification, streams, tools, sessions and local-only requests prevent the override.
- Reuse the planner to check a Balanced local route with the original cloud recovery, context, quota, budget and deadline. Recheck release validity in the reservation statement. The first attempt has a bounded cutoff. Ordinary cancellation, refusal and recovery handling remains in force. Accepted summary text stays unknown.
- Two primary errors, timeouts or invalid results in the last 20 qualifying attempts suspend the release, including when cloud recovers both. Refusals and cancellations do not count. Suspension survives restart. A newer reviewed version may replace an older one. Operators must report confirmed semantic errors since a fluent wrong answer cannot generally be detected by the gateway. Forgetting a deployment clears its derived release state and preserves billing.

## M8.5 creative and code tracks

Both tracks are offline and cannot activate a routing policy.

| Live local creative screen | Compliant drafts | Observations |
|---|---:|---|
| [Strata Inkling-2-Mini](creative-gpu.json) | 2/3 | The harbor response met the visible constraints but reached the generation limit. |
| [llama.cpp Qwen3.5 0.8B CPU](creative-cpu.json) | 0/3 | One forbidden word and two line-count failures. |

The [three prompts](../../src/semantic-tracks.ts) require an exact phrase, line count and excluded word. Both runs used temperature zero and a 160-token limit. No cloud inference or human preference grading occurred. These numbers measure mechanical compliance only.

For an existing loopback engine run `npm run test:creative-live -- --server http://127.0.0.1:8080 MODEL_ID`. For the Windows pinned CPU cache use `npm run test:creative-live -- CACHE_DIRECTORY`.

To prepare **offline synthetic evaluation material only**, run `npm run --silent test:semantic-report -- blind INPUT.json PRIVATE_KEY.json > PACKET.json`. Use distinct new output paths. This command writes the supplied drafts to the packet. Keep the mapping file private. Each input row contains a neutral group ID, brief, local draft and baseline draft. The command randomizes and balances A/B positions. Remove identifying text from drafts and brief before preparing the packet.

After independent review, join votes to the key by group. Run `npm run test:semantic-report -- creative SCORED.json` with the [CreativePair](../../src/semantic-tracks.ts) array. Rate A and B from 1 to 5 in order of relevance, coherence, style and originality. Record preference as A, B or tie. Use two distinct reviewers and a third for disagreements. The provisional shadow checks require 200 groups, 40–60% local-first positions, no unresolved preferences, disagreement at most 25%, an upper bound on constraint violations of 5%, an upper bound on preference losses of 25%, at least as many wins as losses and no mean dimension deficit above 0.25. These thresholds are experimental.

Run `npm run test:semantic-report -- code` to inspect [code eligibility](m8-tracks.json). All 15 code cases remain unsupported. The evaluator accepts aggregate outcomes from reviewed runner IDs only. It separates infrastructure problems, timeouts and hidden-test failures. Passing a case requires positive hidden-test coverage and independent review. No runner is approved or bundled. No model-generated program is executed. A reviewed disposable execution environment, a larger independent corpus and genuine blind creative reviews remain release work.
