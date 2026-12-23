# Envoy Router quick start

## Routing controls

### Recovery and timing

Inspect `decision.scoring.recoveryValue` for the reliability score and `decision.scoring.unknownRecoveryTime` for an unmeasured fallback. Missing total ETA means the route lacks a timing estimate. View the [comparison and validation results](docs/results/m88.md) for the trade-offs.

### Optional semantic evaluation

Set `SEMANTIC_SHADOW=0` to skip the shadow descriptor, summary screening and release selection. The default shadow comparison runs locally without additional inference.

### Summary screen preview

Try a single user message such as `Summarize in 64 tokens. <source>The ferry arrived at noon on Monday.</source>`. Inspect `decision.semantic` in the request diagnostics for the proposed model kind, scope and reason. This is a shadow decision. Only the normal route runs.

To test the optional local screen, set `SEMANTIC_SCREEN=1` before starting the gateway with a trusted local deployment and full evaluation enabled. A matching summary request schedules three synthetic documents when idle, subject to its own SEMANTIC_EVAL_LIMIT. Inspect `summaryScreen` in `/router/profiles`. Quick or disabled evaluation skips these probes. Leave the setting unset to avoid additional summary work. The screen never resends your text. Its evidence cannot satisfy `REQUIRE_VERIFIED=1`.

### Semantic evaluation

Run `npm run test:semantic-report -- demo` for a synthetic calibration check, or `npm run test:semantic-report` to see the status of the creative and code tracks. No credentials are required. The [M8.3–5 report](docs/results/m8-release.md) documents the review workflow, activation and rollback controls. No production summary override is approved.

### Checked requests

The router checks supported arrival times, periodic signals, Python index bounds and first or last table matches. For example, try `For a 4-item list, is index -5 valid in Python? Return only yes or no.` Exact formats are listed in [checks.ts](src/checks.ts).

For supported two-label ticket and tool questions, leave automatic local evaluation enabled. The first request can go to your subscription while the router learns from synthetic probes during idle time. A decision with `coverage=label` checks the allowed response format. Its meaning remains unverified. Use `REQUIRE_VERIFIED=1` when only independently checked answers are acceptable. See the [follow-up results](docs/results/bounded-answers.md).

Cold trials are automatic with an eligible local model and included subscription. For supported, independently checkable answers the router can spend up to 1.5 seconds trying local before recovery. Set `COLD_TRIAL=0` to keep ordinary ranking without this extra exploration. Inspect the request decision for `checked_cold_trial` and `cutoffSeconds`. [See the evaluation and limitations](docs/results/cold-unfamiliar.md).

Defaults still allow open-ended requests. Keep the same durable ledger to reuse profiles. Back up the closed ledger before upgrading to schema 14. Restore that backup if downgrading.

- Set `SOFT_TARGET=5` for a five-second preference. `DEADLINE` sets the hard request time limit in seconds.
- Set `REQUIRE_VERIFIED=1` to accept only supported single-user, non-streaming requests without tools. Unsupported tasks return HTTP 422 before inference. Try `Calculate 23 + 17. Integer only.` or `Return JSON with the single numeric key due. Amount due: $23.50`.
- Unknown context defaults to a 4096-unit planning limit. If long inputs have no eligible route, set LOCAL_CONTEXT, SECONDARY_CONTEXT or REMOTE_CONTEXT to a confirmed runtime limit.
- Compatible adapters default to the remaining estimated window up to 4096 output tokens and require room for at least 512. Context fit also reserves a 128-token estimation guard, and structured invoice requests count the response schema. Set LOCAL_MAX_OUTPUT, SECONDARY_MAX_OUTPUT or REMOTE_MAX_OUTPUT to request a specific positive cap. Native Anthropic and direct OpenAI use 512. A route must fit the requested cap. A truncated answer fails validation.
- A checked cloud failure can retry once on a timely, qualified free local model. See [recovery limits](docs/alignment-review.md).
- Inspect `/router/profiles` for protocol, context and metadata source. Optionally point `CATALOG_FILE` to a trusted local JSON file like the following. Increase version on each replacement.

```json
{"version":1,"entries":[{"origin":"local","model":"my-model","context":8192,"asOf":"2026-12-21","source":"https://example.org/model-card"}]}
```

Use an exact model ID, optionally a revision, and either `local` or the exact configured HTTPS API base. The router polls every 30 seconds and retains its last valid copy. Source URLs document provenance and are never fetched. Runtime limits still apply.

For private HTTPS connections use the authorized billing and client-token settings below. DeepSeek uses `https://api.deepseek.com/v1`, Qwen uses the workspace base ending in `/compatible-mode/v1`, and Anthropic uses `https://api.anthropic.com/v1` with non-streaming text only. These three contracts have offline coverage. See [validation limits](docs/results/m5-m7.md).

## Getting started

Run commands from the repository root. The default setup supports two local slots and optional remote deployments. The optional deployment registry supports up to 64 deployments. Paid OpenAI access is disabled by default. The TypeScript service runs on Node.js 24.12+ with npm. Python 3 is optional for the example client. No Python packages or cloud credentials are needed.

## One local model and one cloud subscription

Choose this mode when requests to a specific cloud model are included in your plan. Configure the local engine as usual or let the gateway discover a single model on loopback port 8080 or 11434. The router uses only the cloud model you select.

Create ~/.envoy-router/validation.env outside the repository. Keep it private. The subscription launcher and the explicit cloud comparison read this file. Ordinary npm start does not.

~~~dotenv
OPENAI_BASE_URL=https://provider.example/v1
OPENAI_MODEL=your-selected-model
OPENAI_API_KEY=your-private-key
~~~

Run npm ci once and start the gateway with npm run start:subscription. The launcher uses the normal persistent ledger. It generates a separate local bearer token at ~/.envoy-router/client-token unless ENVOY_CLIENT_TOKEN is already set. Never send the provider key to the gateway as a client token.

~~~powershell
$headers = @{ Authorization = "Bearer " + (Get-Content -Raw "$HOME/.envoy-router/client-token").Trim() }
Invoke-RestMethod http://127.0.0.1:8787/router/profiles -Headers $headers
$body = @{ model="auto"; messages=@(@{role="user";content="Hello"}) } | ConvertTo-Json -Depth 5
Invoke-RestMethod http://127.0.0.1:8787/v1/chat/completions -Headers $headers -ContentType application/json -Method Post -Body $body
~~~

Subscription mode requires no spending cap. Set REMOTE_DAILY_CALLS if you want an explicit request limit. LOCAL_ONLY=1 or local_only on a request keeps inference local. Use the metered configuration below for pay-as-you-go services. See [live results and routing defaults](docs/results/representative.md).

## Deployment registry

Use this option to select specific models on one or more engines. In a fresh shell with no legacy endpoint settings, save the following as `models.json`. Replace `my-model` with the exact ID returned by your engine at `/v1/models`. Add a deployment for each additional model on that connection.

~~~json
{
  "version": 1,
  "connections": [
    {"id": "engine", "kind": "local", "url": "http://127.0.0.1:8080"}
  ],
  "deployments": [
    {"id": "desktop", "connection": "engine", "model": "my-model"}
  ]
}
~~~

~~~powershell
$env:DEPLOYMENT_REGISTRY = (Resolve-Path ./models.json).Path
npm start
~~~

Check `GET http://127.0.0.1:8787/router/profiles` and send chat requests to `auto`. Restart after editing the file. The router refreshes local availability every 30 seconds. Missing models are excluded. The file replaces automatic endpoint selection and cannot be combined with `LOCAL_URL`, `SECONDARY_URL`, `REMOTE_URL`, `REMOTE_REGISTRY` or direct OpenAI mode.

- Use UTF-8 JSON up to 64 KiB with 1–64 connections and 1–64 deployments. IDs start with a letter or digit and allow letters, digits, hyphens and underscores up to 48 characters. Use unique stable IDs in each list. Duplicate targets are rejected. File order does not set priority.
- Local connections use HTTP on 127.0.0.1. Optional connection fields `resourceGroup` and `failureDomain` label shared hardware and outages. They do not enforce concurrency or failover rules.
- Optional deployment fields include `revision`, `context` and `maxOutput` in tokens, `eta` in seconds, `quality` from 0 to 1 and boolean `tools`. Update the revision when replacing weights behind a stable name. The smaller of advertised and configured context limits applies.
- Trusted local deployments share one idle evaluation worker and one `EVAL_LIMIT` budget. Use `LOCAL_EVAL=full` to opt other known local engines into evaluation or `LOCAL_EVAL=off` to disable probes.

### Add an included subscription

Add a connection such as `{"id":"hosted","kind":"cloud","url":"https://provider.example/v1","account":"TEAM","quotaGroup":"included"}` and a deployment such as `{"id":"assistant","connection":"hosted","model":"your-model"}`. Use only endpoints covered by your subscription. A cloud-only list also works.

Set `ALLOW_PRIVATE_HTTPS=1`, `REMOTE_BILLING=subscription` and a persistent `LEDGER_PATH`. Supply distinct secrets through the environment for `ENVOY_CLIENT_TOKEN` and `ENVOY_REMOTE_TEAM_TOKEN`. Send the client token as a bearer token to the gateway. Keep credentials out of the registry. Each cloud connection needs a unique account name (uppercase letters, digits and underscores, starting with a letter) and its own token.

Use the same lowercase `quotaGroup` for accounts sharing an allowance. The group shares cooldowns and the optional `REMOTE_DAILY_CALLS` limit. Set `CLOUD_RECOVERY=1` for cloud-to-cloud recovery. To run locally without cloud credentials, set `LOCAL_ONLY=1` with at least one local deployment. For metered accounts use the separate `REMOTE_REGISTRY` setup.

## Compare real endpoints

Run each command with the corresponding local server running. Omit the model ID only when exactly one model is listed. These commands send 24 synthetic tasks directly to a single endpoint without fallback.

~~~sh
npm run validate -- llama.cpp http://127.0.0.1:8080
npm run validate -- strata http://127.0.0.1:18884
npm run validate -- ollama http://127.0.0.1:11434 MODEL_ID
~~~

To use the results for local routing, set LEDGER_PATH to the same persistent database as the gateway and append --record to a local command. Keep the same URL, context and revision. Results appear under workload in GET /router/profiles and contribute to matching capability scores. A provisional fingerprint expires after one hour. The standard reference suite and production counts stay separate.

For a standalone Windows x64 Ollama CPU test, npm run validate:ollama downloads the pinned archive and Qwen GGUF into the development cache if needed. Allow several GB for extraction. Results are written to dist/workload-ollama.json. Run `npm run validate:ollama -- --compatibility` to also check streaming, session follow-up and a synthetic client tool exchange before shutdown. Check the exit status and console output for those additional checks.

### Additional included accounts

Skip this section for one subscription. For extra included models, point `REMOTE_REGISTRY` at a trusted local JSON file before running `npm run start:subscription`. Each entry is an authorized destination for user prompts. The router reads the file at startup. Protect it against changes by other users.

```json
[
  {"url":"https://provider.example/v1","model":"team-model","account":"TEAM","group":"team","context":8192,"eta":2}
]
```

Replace the example URL and model. Supply the key through the process environment variable `ENVOY_REMOTE_TEAM_TOKEN`. Use `ENVOY_REMOTE_TEAM_REVISION` to identify an updated deployment. Keep credentials outside the JSON. Use a stable uppercase account ID and a lowercase quota group. Multiple models on the same account use the same ID and group. The primary account uses group `default`. Use a new account ID when switching accounts. Optional `eta` is in seconds, `quality` is between 0 and 1 and `maxOutput` is a positive token count.

`REMOTE_DAILY_CALLS` applies independently to each group. Models in the same group share the limit and throttle cooldown. Set `CLOUD_RECOVERY=1` to allow a second included provider for a checked single-turn request when a suitable local recovery is unavailable. Both candidate calls must fit the allowance. Leave this off to avoid sending the same request to two cloud providers. A second attempt never follows a provider refusal. See the [M8.7 results](docs/results/m87.md).

### Additional metered accounts

For fixed-price HTTPS deployments, use the metered setup with ordinary npm start. Set `ALLOW_PRIVATE_HTTPS=1`, `REMOTE_BILLING=metered`, a positive `BUDGET`, a positive `REMOTE_COST`, a persistent `LEDGER_PATH` and a separate `ENVOY_CLIENT_TOKEN`. Configure the primary REMOTE_URL, REMOTE_TOKEN and REMOTE_MODEL. Supply REMOTE_REGISTRY as above, adding a positive integer `cost` in microdollars to each entry. For example, `"cost":125` reserves and charges 125 microdollars per dispatch. This is a configured fixed cost. It cannot enforce a provider's variable token bill.

Use one billing mode per registry. Included entries must omit cost. Metered entries share the global budget and cannot trigger cloud-to-cloud recovery.

### Live comparison

For an intentional live comparison using an included subscription, run the following in a separate PowerShell terminal. This consumes up to 24 provider requests. The gateway does not run the comparison automatically.

~~~powershell
$env:ALLOW_PAID_VALIDATION = "1"
$env:VALIDATION_BILLING = "subscription"
npm run validate -- cloud
~~~

For metered validation omit VALIDATION_BILLING and set VALIDATION_BUDGET and VALIDATION_CALL_MAX in microdollars to a per-run limit and a trusted upper bound per call. Reservations count failed attempts. Provider billing and limits remain external.

## Try it without a model

In the first terminal run

~~~sh
npm ci
npm test
npm run demo
~~~

Wait for “Demo ready.” In another terminal run

~~~sh
python examples/chat.py
~~~

Expected output is **Hello from the simulated local model!** This exercises HTTP forwarding with a fixed reply. Stop the demo with Ctrl+C before starting the real service.

For a Python-free client, save the following as chat.json.

~~~json
{"model":"auto","messages":[{"role":"user","content":"Say hello."}]}
~~~

~~~sh
curl -H "Content-Type: application/json" --data-binary "@chat.json" http://127.0.0.1:8787/v1/chat/completions
~~~

Use curl.exe in Windows PowerShell if curl resolves to an alias.

## Automatic discovery

Start your local engine, then run npm start. The gateway checks 127.0.0.1 ports 8080 and 11434 for a single model and reads optional llama.cpp properties. If both endpoints qualify, specify LOCAL_URL. Specify LOCAL_MODEL as well if the server lists several models. Discovery refreshes every 30 seconds. Restart to change explicit settings. AUTO_DISCOVER=0 disables default probes.

Use trusted servers only. LOCAL_ONLY=1 excludes cloud routes, including OpenAI. A second local model remains eligible. A local process may still forward requests independently.

## Connect a real local model

Start your inference engine separately. It must accept unauthenticated POST requests at /v1/chat/completions on 127.0.0.1. Replace the port and model ID below with your engine's actual values. Use the origin without /v1. Keep the router and engine on different ports.

**PowerShell**

~~~powershell
$env:LOCAL_URL = "http://127.0.0.1:8080"
$env:LOCAL_MODEL = "your-model-id"
npm start
~~~

**macOS or Linux**

~~~sh
LOCAL_URL=http://127.0.0.1:8080 LOCAL_MODEL=your-model-id npm start
~~~

Run the same client again. The router replaces auto with LOCAL_MODEL and sends the messages to your server. To use a different router port, set PORT in both terminals. Only use this unauthenticated preview on a trusted local machine.

## Troubleshooting

- GET http://127.0.0.1:8787/health reports whether an endpoint is configured. When /v1/models returns exactly one model you can omit LOCAL_MODEL. Startup allows up to 1.5 seconds for local metadata. Explicit models can still run without a listing. A conflicting listing, a cloud suffix or reported remote hosting blocks the local route. Only configure loopback services you trust to keep prompts local.
- 400 means the client request is invalid. Send JSON with model auto and messages. Browser-origin requests and unsupported options are rejected.
- 503 means no eligible route. Check configuration, prices and context limits.
- 502 means generation or validation failed. 504 means a deadline was infeasible or timed out. The default attempt timeout is 180 seconds without a longer configured ETA.

## Inspect difficulty and capability

With the gateway running, request `GET /router/ladders`. Supply the same client bearer token as for `/router/profiles` if authentication is enabled. The endpoint reads the current deployment fingerprints and fresh probe results. It makes no model calls and writes no grades.

~~~powershell
$headers = @{}
if ($env:ENVOY_CLIENT_TOKEN) {
  $headers.Authorization = "Bearer $env:ENVOY_CLIENT_TOKEN"
}
$rows = Invoke-RestMethod http://127.0.0.1:8787/router/ladders -Headers $headers
foreach ($row in $rows) {
  $row.deploymentId
  $row.report.curves | Select-Object @{Name='Track';Expression={$_.scope.track}}, capability, lower
}
~~~

A blank report indicates missing deployment identity. Each curve shows its task track, reliability target, confidence level, supported difficulty estimate (`capability`) and lower confidence limit in difficulty points (`lower`). A blank lower limit means the router lacks evidence for a confident comparison. For example, 50 with no lower limit means the model reached the middle reference level in this sample. It says nothing about a 50% success rate. The `unsupported` list identifies tracks without automatic grades. No routing settings change.

Use `npm run --silent ladder` to print the reference tasks, version, digest and probe bindings offline. Run `npm run test:ladder` for regression tests, including replay of saved grades. To deliberately run 105 synthetic probes on an already running local engine, use `npm run --silent test:ladder-live -- http://127.0.0.1:8080 my-model`. Replace the model ID with its exact local name. This standalone test leaves the gateway ledger untouched. See the [validation report](docs/results/m92.md).

### Inspect adaptive evaluation

The same response includes `screening`. Its `seeds` list gives the starting estimate and source by track in ascending level order. Its `history` list shows updated estimates from recent checked primary attempts and trusted downstream grades. Both are screening signals. Only the separate `screening.curves` list describes measured performance on the new reference bank. It stays separate from the original `report.curves`.

~~~powershell
foreach ($row in $rows) {
  $row.deploymentId
  $row.screening.history | Format-Table track,level,validator,need,samples,passes,screening
  $row.screening.curves | Where-Object { $_.scope.track -eq 'extraction' } |
    Select-Object capability,lower -ExpandProperty curve
}
~~~

With full local evaluation enabled, demand and errors guide idle probes within `EVAL_LIMIT`. The existing startup checks retain priority. No cloud model is probed. Use `LOCAL_EVAL=quick` to skip the additional bank or `LOCAL_EVAL=off` to disable evaluation. A small budget or short-lived provisional fingerprint can leave the bank incomplete. Missing evidence stays unknown.

Run `npm run test:intelligence` for offline tests. To intentionally measure the short single-number extraction benchmark, run `npm run --silent test:reference-live -- http://127.0.0.1:8080 my-model` with a running local model. This makes 80 local requests in a standalone process. It does not seed the gateway cache. [See the measured limits](docs/results/m92b.md).

## Development

Run npm test for type checking and all offline tests. Target a layer with npm run test:unit, test:contract, test:integration, or test:e2e. The offline tests use simulated providers. Real inference is an optional manual smoke test using the steps above.

Run npm run test:harness for the framework. Run npm run --silent test:report for one JSON line per catalog scenario, including pending cases.

## Two-endpoint simulation

Both endpoints must be distinct HTTP origins on 127.0.0.1. Use a trusted test server accepting a synthetic bearer token for the second endpoint. It simulates the cloud role. An upstream proxy can still forward data externally. Use synthetic inputs only.

~~~powershell
$env:LOCAL_URL = "http://127.0.0.1:8080"
$env:LOCAL_MODEL = "router-test"
$env:REMOTE_URL = "http://127.0.0.1:8081"
$env:REMOTE_MODEL = "second-model"
$env:REMOTE_TOKEN = "synthetic"
$env:REMOTE_COST = "100000"
$env:LOCAL_ETA = "43200"
$env:REMOTE_ETA = "180"
npm start
~~~

This simulates a 12-hour local estimate versus 3 minutes on the second endpoint. It should choose the second endpoint immediately. Set BACKGROUND=1 and DEADLINE=50400 before restarting to allow 14 hours. LOCAL_ONLY=1 disables the second endpoint. These settings apply to all requests.

- LOCAL_COST, REMOTE_COST and BUDGET use integer microdollars. Costs are fixed test charges per dispatched attempt, including failures. The budget applies across the ledger lifetime. Set prices explicitly for budget tests.
- LOCAL_ETA, REMOTE_ETA and DEADLINE are whole seconds. Without an ETA, set LOCAL_TOKENS_PER_SECOND or REMOTE_TOKENS_PER_SECOND to estimate generation time from task size. The same prefixes accept LOAD_MS, QUEUE_MS, PROMPT_MS and OVERHEAD_MS. If neither is set, routing uses measured token throughput where available. Wall time alone remains diagnostic because short probes cannot predict long completions. LOCAL_CONTEXT and REMOTE_CONTEXT set token ceilings. Input sizing uses a conservative UTF-8 byte estimate plus a reserve.
- LOCAL_QUALITY and REMOTE_QUALITY are provisional probabilities (defaults 0.70 and 0.95). History defaults to ~/.envoy-router/history.db. Override LEDGER_PATH to choose another SQLite file or use :memory: for a temporary local-only experiment. Set LOCAL_REVISION or REMOTE_REVISION if a deployment does not advertise stable version metadata. Update it when changing the underlying weights.
- GET /router/profiles shows invoice scores. Use the x-request-id response header with GET /router/requests/ID to inspect strategy, costs, validation, elapsed times and retries.

Try this user message verbatim to exercise the supported numeric invoice check.

~~~text
Return JSON with the single numeric key due. Subtotal: $42 Amount due: $45
~~~

The validator expects {"due":45}. The supported user template accepts up to 13 whole digits and two decimal places. Duplicate keys and rounding mismatches fail verification. Invalid output can trigger one eligible retry. HTTP 400, 401, 403 and 422 responses stop fallback and return 422. Other JSON tasks can pass syntax checks while semantic correctness remains unknown.

## Optional OpenAI connection

Only enable this when you authorize sending messages to OpenAI, including automatic retries. Supply OPENAI_API_KEY and a separate ENVOY_CLIENT_TOKEN via your secret manager. Never commit either value. Unset REMOTE_URL and LOCAL_ONLY in this mode.

Set ENVOY_OPENAI=1, LEDGER_PATH to a writable SQLite file and BUDGET to a positive integer number of microdollars. For example, 100000 represents USD 0.10 across that ledger's lifetime. Start with npm start. For cloud-only operation set AUTO_DISCOVER=0 and unset LOCAL_URL. All gateway requests require a bearer token. The Python example reads ENVOY_CLIENT_TOKEN from its environment. It never needs the provider key.

The adapter pins [GPT-4o mini](https://developers.openai.com/api/docs/models/gpt-4o-mini) and uses standard text prices of USD 0.15 per million input tokens and USD 0.60 per million output tokens. Check pricing before use. It reserves 19508 microdollars per call for the full context and 512 output tokens, then settles reported usage rounded up to a microdollar. Missing usage retains the full charge. This local estimate does not enforce an account-wide billing limit. The adapter has offline contract coverage only.

## Reproduce M1 checks

Run npm run baseline for scripted invoices and npm run package:m1 for a standalone source archive with lockfile. Extract dist/envoy-router-m1.tar.gz into an empty folder and run npm ci followed by npm test.

For the live check run npm run setup:local -- --action install --cpu --small. Free ports 8080 and 11434 and supply the cache directory printed by setup.

~~~sh
npm run baseline -- --live "CACHE_DIRECTORY"
~~~

This verifies the pinned archive and weights, starts llama.cpp on port 8080, runs auto-discovery with a scripted cloud, and stops its own process. See the [M1 report](docs/results/m1.md).

## M4 automatic evaluation and policy safety

No new settings are required. The primary local scheduler can run three additional synthetic checks after repeated subtotal failures. LOCAL_EVAL=off pauses new probes. Inspect variants in GET /router/profiles and the current version and gates in GET /router/policy. Diagnostics at GET /router/requests/ID include the selected version and, when available, the alternative endpoint kind under shadow.

Learning currently covers single-turn, non-streaming invoices with a subtotal and a matching independent answer check. Shadow scoring never sends a second request. Promotion requires a trusted, later workload with measured results for both endpoints. The router never purchases these measurements automatically. Without that evidence the baseline remains active.

Run npm run test:policy for an isolated synthetic rejection, promotion and rollback. See the [M4 report and replay format](docs/results/m4.md) before setting POLICY_REPLAY. Restart with POLICY_BASELINE=1 to restore baseline routing. For distribution run npm run package:m4, extract dist/envoy-router-m4.tar.gz into an empty directory and run npm ci followed by npm test.

## M3 routing and sessions

For a second local model, use another loopback port or set LOCAL_URL and SECONDARY_URL to the same server with distinct explicit LOCAL_MODEL and SECONDARY_MODEL values. This example keeps all inference local. The secondary must advertise a model through /v1/models. Set SECONDARY_MODEL when its listing has multiple IDs.

~~~powershell
$env:LOCAL_ONLY = "1"
$env:LOCAL_URL = "http://127.0.0.1:8080"
$env:SECONDARY_URL = "http://127.0.0.1:8081"
npm start
~~~

The registry refreshes every 30 seconds. The secondary starts with a provisional quality of 0.90 and can use SECONDARY_QUALITY, SECONDARY_COST, SECONDARY_CONTEXT, SECONDARY_REVISION and the same timing settings as the primary. Both trusted local slots share a single background probe limit and take turns. Optional summary screening targets the primary. A stronger eligible local model can recover a failed request within the two-attempt limit.

Send this body to POST /v1/chat/completions to start a local conversation. Choose a fresh session ID for each new conversation.

~~~json
{
  "model": "auto",
  "workspace": "example",
  "session": "invoice-001",
  "local_only": true,
  "stream": true,
  "messages": [
    {"role": "user", "content": "Return JSON with the single numeric key due. Amount due: $45"}
  ]
}
~~~

Read the server-sent data events. Concatenate choices[0].delta.content and wait for [DONE] before treating the result as final. An error event with code stream_interrupted or an early disconnect means the answer is incomplete. Once output starts, no alternative provider can continue that stream. Incomplete calls retain their maximum estimated charge.

For the next turn, reuse workspace and session, resend the exact messages, append the assistant response as a role and content pair, then append the next user message. The router checks a stored digest, rechecks context and permissions and favors the previous deployment when eligible. HTTP 409 indicates a busy session, stale history or an unresolved action. A session restricted to local use stays restricted. Without session IDs, local_only applies to just that request. A workspace is a client-provided namespace. Keep separate gateways and ledgers for mutually untrusted users.

For client-run functions, explicitly set LOCAL_TOOLS, SECONDARY_TOOLS or REMOTE_TOOLS to 1 only for compatible endpoints. Use a session, set stream to false and provide an OpenAI-style tools array. The router accepts a single function call. Validate arguments and permissions on the client, deduplicate by action ID and execute once. Resend the assistant tool_calls message followed by a tool message with matching tool_call_id and nonempty content only after confirming completion. If the outcome is ambiguous, reconcile externally before continuing. The router rejects repeated IDs and identical function arguments in the same session. Requests offering tools never retry. Direct OpenAI tools are currently disabled.

### Authorized private HTTPS endpoint

To authorize a remote OpenAI-compatible service, unset LOCAL_ONLY and ENVOY_OPENAI. Set ALLOW_PRIVATE_HTTPS=1, REMOTE_URL to its HTTPS API base (including any version prefix), REMOTE_MODEL, REMOTE_COST in microdollars per call, a positive BUDGET and a persistent LEDGER_PATH. Supply REMOTE_TOKEN and a distinct ENVOY_CLIENT_TOKEN via a secret manager. Authenticate gateway requests with the client bearer token. The remote receives permitted message history and its own bearer token. Redirects are disabled. There is no network discovery of private providers.

See the [compatibility matrix, migration notes and load results](docs/results/m3.md). Run npm run package:m3 to build dist/envoy-router-m3.tar.gz.

## M2 automatic evaluation

Start a trusted local llama.cpp server on port 8080 and run npm start. Use the chat API immediately. Full profiling starts with three focused probes after 150 ms of idle time on a fresh deployment. The ten-case quick screen and remaining supported cases follow in the background. Each request goes directly to the local deployment. An interactive request interrupts an in-flight probe. Completed cases survive restarts.

~~~sh
curl http://127.0.0.1:8787/router/profiles
~~~

Look for counts, cases, scheduler status, scores by family and difficulty, and timing. Each score shows its source, sample counts and the 10th and 90th posterior percentiles. For unconstrained generation the invoice score combines benchmark results and independently verified invoice outcomes. Schema-constrained invoices use the configured prior and verified production outcomes separately from raw extraction probes. The legacy due field summarizes production evidence using the configured prior alone. Model errors, unknown answers and skipped probes do not count as verified successes.

| Variable | Default | Behavior |
| --- | --- | --- |
| LOCAL_EVAL | auto | Automatically profile recognized llama.cpp deployments and local Ollama tags on 11434. Use off to disable probes, quick for the ten-case screen, or full for the complete supported suite on a trusted local endpoint. |
| EVAL_IDLE_MS | 150 during full startup, then 3000 | Quiet period in milliseconds before starting or resuming after foreground traffic. An explicit value overrides both phases. Quick mode defaults to 3000. |
| EVAL_LIMIT | 105 | Maximum ordinary capability probes per process per hour, including interrupted probes |
| SEMANTIC_EVAL_LIMIT | 3 | Separate hourly allowance for optional summary probes, including interrupted probes. Zero disables these probes. |

The initial focus is ticket triage. A short request routed to the subscription can redirect the next probes to its family. Check scheduler.startupRemaining and scores in /router/profiles. See the [cold-start measurement](docs/results/startup.md) for the early routing rules. Only synthetic prompts are sent for evaluation. A continuous stream of requests can delay the screen. Check /router/profiles before comparing a new deployment with a profiled one.

For Strata or another generic server, verify that the selected model runs locally before explicitly setting LOCAL_EVAL=quick or full. A generic loopback proxy may itself forward requests elsewhere. These trust settings apply to both local deployments. There is no evaluation fallback. Disabling new probes keeps existing evidence available.

### Reusing local profiles

The gateway stores profile evidence in ~/.envoy-router/history.db unless LEDGER_PATH is set. Keep that file across restarts. An in-memory ledger loses its evidence when the process exits. The gateway discovers the deployment before accepting requests and checks again every 30 seconds.

Inspect GET /router/profiles. The cache.restored field counts matching, unexpired pass and fail results loaded when a deployment was selected. cache.loadedAt is a Unix timestamp in milliseconds. cache.change reports first-seen, unchanged, hardware, model-or-settings or model-and-hardware. The counts field shows current progress. Switching back to a previous configuration can restore its saved results even when cache.change indicates a change.

Model identity includes the endpoint, model ID, context, reported revision, quantization, runtime and available backend settings. The hardware key includes stable CPU, RAM and available GPU information. Free VRAM and current utilization are excluded. Hardware discovery is best effort. Revisionless aliases reuse results for one hour. Known revisions can reuse them for seven days. If a server silently replaces weights under an unchanged alias, set LOCAL_REVISION to a stable identifier and update it whenever the weights change.

The new hardware-aware keys require one fresh evaluation for deployments profiled by earlier versions. The database upgrade preserves historical rows and spending records. The scheduler runs only on eligible primary local deployments and respects LOCAL_EVAL, idle time and hourly limits. See the [restart measurement](docs/results/cache.md).

To clear a profile, stop the gateway and run npm run forget -- FINGERPRINT using the complete fingerprint and the same ledger. This removes learning records and preserves spending records. The next eligible idle period will rebuild the profile.

To reproduce the [M2 live report](docs/results/m2.md), install the small CPU model as described above and leave ports 8080 and 11434 free.

~~~sh
npm run test:profile -- "CACHE_DIRECTORY"
npm run package:m2
~~~

The package command produces dist/envoy-router-m2.tar.gz. Extract into an empty folder and run npm ci followed by npm test.

## Evaluate an external model

Run these directly against the engine port. Replace MODEL_ID with the served name.

~~~sh
npm run evaluate -- MODEL_ID http://127.0.0.1:8080 quick
npm run evaluate -- MODEL_ID http://127.0.0.1:8080 full
~~~

Inspect case IDs, digests, capability requirements and checker versions offline with npm run --silent evaluate -- --manifest. Quick sends 10 synthetic prompts. Full sends 105, including nine bounded Python reviews, three additional logic puzzles, three seven-message conversations and 30 probes for ticket triage, redaction, JSON transformation, tool selection, retrieval and state tracking. It reports 15 unsupported free-form coding cases. See the [105-probe comparison](docs/results/screen.md). Both run sequentially with a 30-second timeout per prompt. Generated code is never executed. Evaluation is independent of production evidence and has no fallback. See the [Strata run](docs/results/preview.md).
## Test external engines during development

Envoy Router contains no model weights or inference runtime. Start an engine yourself with a locally available model. Use a local-only deployment for offline testing. An engine may load its own weights on first request. The smoke test never installs an engine, pulls a model, or manages its lifecycle.

Run one command per server, replacing MODEL_ID with the actual served ID. If the server supports it, inspect GET /v1/models on its origin for IDs. No separate npm start is needed.

~~~sh
npm run test:live -- llama.cpp MODEL_ID
npm run test:live -- strata MODEL_ID
npm run test:live -- ollama MODEL_ID
~~~

| Profile | Default origin | Server documentation |
| --- | --- | --- |
| llama.cpp | http://127.0.0.1:8080 | [llama-server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md) |
| strata | http://127.0.0.1:8080 | [Niko1221/Strata](https://github.com/Niko1221/Strata) |
| ollama | http://127.0.0.1:11434 | [Ollama OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility) |

Run llama.cpp and Strata separately on their default port or assign one a different port. For example, if Strata is already listening on 8081, run:

~~~sh
npm run test:live -- strata MODEL_ID http://127.0.0.1:8081
~~~

The test starts a temporary loopback gateway, sends one synthetic chat through it, then closes the gateway. It uses the command arguments independently of LOCAL_URL and LOCAL_MODEL. The profile supplies a label and default port. Confirm which process owns the port yourself, since compatible servers can answer the same request.

A nonempty chat response passes the transport check. The JSON report includes elapsedMs and exactOK. A false exactOK indicates a deviation from the requested answer and does not fail transport. Unreachable engines, HTTP errors, timeouts and missing text fail the command. One sample includes possible cold start and cannot establish model quality or throughput.
## Portable local engine setup

Use the same commands on Windows, macOS and Linux. Start with Node.js and npm as above. Installation also needs curl and tar (Windows uses the built-in tar with ZIP support). No EnvoyHome checkout, Python environment or model files are required to preview a plan.

~~~sh
npm run setup:local
npm run setup:local -- --engine strata
~~~

These offline previews show the detected platform, memory budget, model, archive sizes and cache location. They do not download or start anything. The default is llama.cpp because it covers the most platforms and has a small smoke-test model.

### First real request

For the smallest download, start a local CPU server in terminal one.

~~~sh
npm run setup:local -- --action start --small --cpu
~~~

After the server starts listening, run this in terminal two.

~~~sh
npm run test:live -- llama.cpp router-test
~~~

Stop the server with Ctrl+C. To test the automatically recommended model and backend instead, omit both overrides.

~~~sh
npm run setup:local -- --action start
~~~

Use --action install to download without serving. For the normal gateway use LOCAL_MODEL=router-test and LOCAL_URL=http://127.0.0.1:8080 as described above. The gateway does not manage the engine.

### Strata

~~~sh
npm run setup:local -- --engine strata --action install
npm run setup:local -- --engine strata --action start --port 8081
~~~

Install verifies the control CLI and runs its plan. Start allows Strata to obtain its own runtime packs and weights, potentially tens of GB. Check the model ID on the running endpoint, then substitute that ID below.

~~~sh
curl http://127.0.0.1:8081/v1/models
npm run test:live -- strata MODEL_ID http://127.0.0.1:8081
~~~

### Selection rules

| Host | llama.cpp release target | Strata control CLI |
| --- | --- | --- |
| Windows x64 | CUDA 12.4 with matching runtime libraries or CPU | x64 |
| Windows ARM64 | CPU | No pinned build |
| Linux x64 | Ubuntu Vulkan for detected NVIDIA GPUs or CPU | x86_64 |
| Linux ARM64 | Ubuntu CPU | aarch64 |
| macOS Apple Silicon | Metal | ARM64 |
| macOS Intel | CPU | No pinned build |

Selection uses the architecture of the installed Node runtime. Prefer a native build. GPU detection uses free memory reported by nvidia-smi on device zero. Missing NVIDIA telemetry or less than 3 GiB free selects CPU on Windows and Linux. Other discrete GPUs currently use the CPU profile. If drivers or Vulkan are unavailable, retry llama.cpp with --cpu. Linux binaries require a compatible Ubuntu-style environment. Unsupported hosts can still run the gateway against an existing compatible server.

| Qwen3.5 Q4_K_M tier | CPU budget | NVIDIA free VRAM | Apple Silicon unified RAM |
| --- | --- | --- | --- |
| 9B | — | 16 GiB | 32 GiB |
| 4B | 18 GiB | 8 GiB | 8 GiB |
| 2B | 5 GiB | 5 GiB | 5 GiB |
| 0.8B | 2 GiB | 3 GiB | 2 GiB |

Use the highest qualifying row. CPU budget is 75% of detected RAM. Strata selects Inkling-2-Mini SQ-10, SQ-15 or SQ-20 at 12, 16 or 20 GiB of budget. It uses unified RAM on Apple Silicon, eligible NVIDIA memory when at least 12 GiB is free, otherwise the host CPU budget. Its CLI controls acceleration. These fit estimates do not guarantee throughput or account for every competing workload.

### Downloads and storage

The [release catalog](scripts/releases.json) pins llama.cpp b10331, Strata v0.2.29 and four GGUF revisions. Selection is dynamic while versions stay reproducible. Cached archives and GGUFs are size- and SHA-256-checked. Interrupted transfers use .part files. If a server rejects resuming, discard only the affected partial file and retry. Strata handles its own subsequent downloads.

Use --cache PATH for a custom directory. Defaults are envoy-router-dev under Windows LocalAppData, macOS ~/Library/Caches, or Linux XDG_CACHE_HOME (normally ~/.cache). The PowerShell wrapper remains available for existing Windows commands. To skip downloads entirely use npm run demo.

### Optional GPU comparison with MiniMax-M3

Start a local OpenAI-compatible server with a model that fits your GPU. Verify GPU offload in its logs. Substitute its loopback origin and advertised model ID below. The example uses the [RTX 4090 audit](docs/results/gpu.md) deployment. Set OPENAI_MODEL to MiniMax-M3 and OPENAI_BASE_URL to https://api.minimaxi.com/v1 in the validation file along with OPENAI_API_KEY. Only opt in if your subscription covers these synthetic requests. The pair allows up to 48 cloud calls.

```powershell
$env:ALLOW_SUBSCRIPTION_COMPARE = '1'
try {
  npm.cmd run compare:live -- http://127.0.0.1:18884 inkling-2-mini-sq-20
  if ($LASTEXITCODE -eq 0) {
    npm.cmd run compare:live -- http://127.0.0.1:18884 inkling-2-mini-sq-20 --profiled
  }
} finally {
  Remove-Item Env:ALLOW_SUBSCRIPTION_COMPARE
}
npm.cmd run compare:report -- dist/routing-inkling-2-mini-sq-20-live.json dist/routing-inkling-2-mini-sq-20-profiled.json
```

Keep the same model and server for both runs. The second run reuses the first run's baselines. Archive the JSON before repeating a run with the same model ID. File names replace colons in IDs with hyphens.

## Test recovery and latency with two local engines

Install the small pinned llama.cpp test runtime and leave port 8080 free. Start a separate OpenAI-compatible local engine on loopback. Replace the cache path, origin and model ID below with your local values. The example uses PowerShell.

```powershell
npm run setup:local -- --action install --cpu --small
npm run --silent test:foundation-live -- "$env:LOCALAPPDATA/envoy-router-dev" http://127.0.0.1:18884 inkling-2-mini-sq-20
```

The test starts and stops the pinned CPU engine. It injects four failures or refusals, measures 60 invoice requests per engine and generates three blinded creative pairs. The second server stays running. No cloud credential is needed. See the [validation report](docs/results/foundation.md) for timing units and the offline review procedure.

## Independent outcomes and billing

Back up the closed ledger before the first start with schema 14. For a downgrade, restore the pre-upgrade backup. The history commands use an existing upgraded database. Substitute your actual ledger path and request ID.

```sh
npm run --silent history -- grade history.db REQUEST_ID pass
npm run --silent history -- billing history.db
npm run --silent history -- billing history.db invoice.json
```

When an independent downstream check knows whether a short answer was correct, it can call `ledger.grade(requestId, correct)` from trusted application code or invoke the grade command with `pass` or `fail`. Obtain the ID from the response header `x-request-id`. The grade applies once to a supported single-turn primary answer after settlement. Never treat delivery alone as a pass. No HTTP grading endpoint is exposed. With no grades, the router continues using its probes, deterministic checks and timing history.

For billing, supply an array of whole-ledger totals for settled cloud attempts, for example `[{"account":"primary","calls":2,"microdollars":14}]`. Additional accounts use their registry names. Keep each account name stable across the comparison period. The report counts failed attempts too. Compare against matching provider records for the same period and units. A nonzero exit signals differences, pending requests or invalid input. Older unattributed cloud records require separate reconciliation. The command never changes charges or contacts providers.

See the [evaluation and billing report](docs/results/readiness.md) for eligibility, evidence limits and reproducible comparisons.

## Optional score history

New score snapshots are **off by default**. The first gateway start upgrades the existing ledger to schema 14 even when capture is off. Back up the closed database before upgrading. Use the original backup to downgrade.

Set `SCORE_HISTORY_DAYS` to an integer from 1 to 365 to keep compact candidate scores. Use `LEDGER_PATH` to select the database. In PowerShell, the following example enables seven days of retention for your existing gateway configuration.

```powershell
$env:SCORE_HISTORY_DAYS = '7'
npm start
```

Use the actual ledger path and the `x-request-id` response header to replay the two recorded baseline score components locally. This requires no model call.

```sh
npm run --silent history -- score history.db REQUEST_ID
```

The output identifies the selected primary and planned recovery by snapshot-local IDs. A compact record supplies scores for each candidate. Legacy, dropped and erased records report coverage only. This command does not infer correctness or rerun the full routing policy.

Unset both `SCORE_HISTORY_DAYS` and `SCORE_HISTORY_MODE` and restart to stop new capture. Each existing snapshot retains its original expiry. To erase **all retained scoring vectors and deployment bindings** from the specified ledger, run the following explicit command.

```sh
npm run --silent history -- purge-scores history.db
```

The command preserves billing, request IDs, grades, existing routing history and expiry markers. It does not disable future collection. Erasure is logical. Backup files, database journals and previously copied outputs may still contain earlier data. See [the evaluation report](docs/results/m90b.md) for measurements and limits.

## Inspect request difficulty

Enable [optional score history](#optional-score-history) and restart. Send a normal chat request and take its ID from the `x-request-id` response header. Use the database configured in `LEDGER_PATH`.

~~~powershell
$row = npm run --silent history -- score history.db REQUEST_ID | ConvertFrom-Json
$row.requestShadow.estimate
$row.requestShadow.estimate.required | Format-Table track,dimension,level,point
$row.requestShadow.features
~~~

Both compact and full history include this assessment. With history disabled, the gateway skips it. Older snapshots can lack the field. A null field means the stored assessment failed validation. The CLI validates the saved assessment against the versioned features without contacting a model. The normal score retention, deletion and expiry controls apply.

- `checked-pattern` indicates a recognized deterministic check. The answer still needs verification.
- `heuristic` indicates a tentative rule-based estimate. A point value of 50 denotes the middle difficulty band.
- `abstain` indicates insufficient support. Check `reasons` even when some requirements were identified. For example, a combined summary and translation needs evidence that a model can handle both together.

No assessment changes the route. Run `npm run test:request-score` for offline tests or `npm run test:request-benchmark` to measure the local cost. The optional `npm run --silent test:request-live -- http://127.0.0.1:8080 my-model` makes 24 synthetic requests to the named local engine. It leaves the gateway ledger unchanged.

## Compare request difficulty with capability

Enable [optional score history](#optional-score-history), send a request and read the same score record used for request difficulty. Candidate IDs match the frozen snapshot order.

~~~powershell
$row = npm run --silent history -- score history.db REQUEST_ID | ConvertFrom-Json
$row.capabilityShadow.candidates | ForEach-Object {
  $_.id
  $_.status
  $_.rows | Format-Table track,point,source,capability,lower,conservativeGap,status
  $_.margin.status
  $_.margin.rows | Format-Table source,margin,headroom,status
  $_.production.primary | Format-Table track,level,validator,samples,passes,failures
}
~~~

`GET /router/ladders` also includes compact `capability.curves` for each deployment. A candidate `clears` only when every measured compatible curve has a lower bound at least as high as the request point. The nested `margin` then subtracts a provisional buffer, model uncertainty, request uncertainty and drift penalty. Sparse probes, missing bounds and abstained requests stay `insufficient`. `GET /router/ladders` also includes `production` primary and recovery samples. Verified failures can withdraw a clearing comparison. Production successes never create a lower bound. None of these results change the route. Run `npm run test:capability`, `npm run test:margin` and `npm run test:evidence` for offline tests. See the [M9.4 report](docs/results/m94.md), [M9.5 report](docs/results/m95.md) and [M9.6 report](docs/results/m96.md). Token, latency, budget and recovery checks are in the [M9.7 report](docs/results/m97.md). Upgrade, swap and restoration checks are in the [M9.8 report](docs/results/m98.md). Paired outcome, selection benchmark and shortlist checks are in the [M9.9 report](docs/results/m99.md). Run `npm run test:select` for the offline comparison. The later [paired evaluation](docs/results/m9-complete.md) graded a frozen holdout on two local engines and left activation closed. The [small/middle evaluation](docs/results/m9-v2.md) then met the quality gates and failed the latency gate. The [closer-speed Ollama evaluation](docs/results/m9-v3.md) produced no changed decisions. Run `npm run test:adaptive` for the offline gates.

## Decision replay and grade corrections

For new baseline decisions, enable full capture before starting the gateway. The example uses PowerShell. Full mode requires a positive retention period. The default mode with retention enabled is compact.

```powershell
$env:SCORE_HISTORY_DAYS = '7'
$env:SCORE_HISTORY_MODE = 'full'
npm start
```

Replay an existing decision using the actual ledger path and request ID. The replay command opens the ledger read-only and makes no inference call.

```sh
npm run --silent history -- replay history.db REQUEST_ID
```

A full result compares the reconstructed route with the recorded route. Check `matched`, the selected candidate IDs, timing, strategy and reservation. The candidate set is frozen after admission. Replay cannot reconstruct past network state or determine whether another model would have answered correctly. Compact snapshots and overrides without baseline inputs report partial coverage. See the [M9.0c report](docs/results/m90c.md).

To correct an existing independent grade, first read the current revision. Substitute the returned revision number for REVISION and use `pass` or `fail` for the corrected result.

```sh
npm run --silent history -- revision history.db REQUEST_ID
npm run --silent history -- correct history.db REQUEST_ID REVISION fail
```

Corrections can affect future routing. The original decision snapshot stays frozen. The command rejects stale changes and accepts an immediate retry of the same correction without adding another grade. Grade revisions follow the existing grade retention rules. Purging scoring snapshots leaves them intact. Forgetting the associated deployment removes the grades and their revisions.
