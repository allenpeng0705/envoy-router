# Persistent local capability profiles

On an RTX 4090 running Strata Inkling-2-Mini SQ-20, a restarted gateway restored all 105 eligible probes with **zero repeated evaluations**. The first held-out ticket passed. Its routing decision used five matching ticket examples and a 653 ms completion estimate from the stored probes.

| Measurement | Result |
|---|---:|
| Initial screen after gateway startup | 79.201 s |
| Passed / failed / errors | 99 / 6 / 0 |
| Restart to first profile read | 369 ms |
| Restored / repeated | 105 / 0 |

The restart time includes spawning a new gateway process, discovery, database startup and the first profile read. The local engine stayed loaded. The test used a temporary on-disk SQLite database and disabled cloud routing. This is one Windows observation. See the [raw measurements](cache-live.json).

## When the gateway reevaluates

Discovery compares stable hardware and model settings at startup and on each refresh. On a new fingerprint, the router isolates both scores and timings. The scheduler cancels obsolete probes and evaluates missing or expired cases when permitted. Returning to a matching deployment restores its still-valid evidence. A changed case digest invalidates the corresponding result.

The database stores hashed deployment keys. Hardware detection uses NVIDIA model, total memory and driver when available, with Windows video-controller or Linux DRM fallback. Apple Silicon uses the CPU model and memory. The router cannot detect changes the engine and host do not expose. A hidden weight replacement behind an unchanged alias needs a revision override for immediate detection.

Automated tests cover a model revision switch and return, simulated GPU and driver changes, backend changes, expired probes, changed validators, forgetting a profile and migration from database version 7 to 8. No physical GPU swap was performed.

## Reproduce

Use a trusted loopback endpoint and its advertised model ID. The test evaluates all supported cases, restarts the gateway, checks the profile and sends one synthetic ticket.

```powershell
npm.cmd run test:cache -- http://127.0.0.1:18884 inkling-2-mini-sq-20
```

See [profile settings and freshness limits](../../QuickStart.md#reusing-local-profiles).
