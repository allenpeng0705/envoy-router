# Time to the first local routing decision

On a Windows RTX 4090 with Strata Inkling-2-Mini SQ-20 already loaded, a fresh router profile qualified short ticket classifications in **2.464 seconds**. The full evaluation finished after 82.830 seconds, including the foreground checks and a quiet period. This is one run on one deployment. Downloading and loading weights are outside the measurement.

| Stage | Observation |
|---|---|
| Empty history | The planner selected the subscription for three held-out tickets. |
| First three synthetic tickets | All passed in 913, 633 and 673 ms. The planner selected local for all three held-out tickets. |
| Independent local checks | All three answers passed in 591, 730 and 851 ms. |
| Complete profile | 99 passed, six failed, 15 unsupported. The first three probes counted toward the 105 dispatches. All three routes remained local. |

The subscription candidate used the usual 0.95 quality prior. No cloud request was made. The test records planner decisions separately from the held-out local calls. See the [measurements](startup.json) and the [earlier live MiniMax comparison](screen.md).

## Behavior

Full profiling starts after 150 ms of quiet time. The default focus is ticket classification, which has short, objectively scored answers. A recent short request sent to the subscription can redirect the focus. Only the family label is needed to pick a synthetic input. Quick mode retains its original ten cases. Explicit idle settings and hourly limits apply throughout.

Three or four passing screen probes in the same family and difficulty band can provisionally qualify a short, non-complex task. Each probe must take at most 1.5 seconds, the estimated local time must also fit 1.5 seconds, and a current family error blocks early qualification. A failure revokes that shortcut. Standard scoring takes over at five samples. Hard tasks retain the nine-sample requirement for overriding the subscription prior. Deadline, relative speed and budget checks still apply.

Foreground work can interrupt a probe. Cancellation consumes a dispatch but contributes no score. The router never waits for a profile before serving a request. Heavy traffic can delay the screen, and a fast result in one family provides no early qualification in another.

## Reproduce

Start a trusted, loaded local endpoint and pass its loopback origin and advertised model ID.

```powershell
npm.cmd run test:startup -- http://127.0.0.1:18884 inkling-2-mini-sq-20
```

The test uses an empty in-memory ledger. For normal Strata use, set `LOCAL_EVAL=full` after verifying that the endpoint runs locally. See the [QuickStart](../../QuickStart.md).
