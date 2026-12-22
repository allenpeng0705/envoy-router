import { deploymentRegistry, parseRegistry } from './registry.ts'
import { ModelCatalog } from './catalog.ts'
import { approvedRelease } from './summary-release.ts'
import { protocol } from './providers.ts'
import { apiBase } from './adapter.ts'
import { discoverLocal } from './discovery.ts'
import { openAI } from './cloud.ts'
import { gateway, localEndpoint } from './router.ts'
import { Ledger } from './ledger.ts'
import type { Deployment } from './plan.ts'

import { restoreDeployment } from './profile.ts'
import { supportedCount } from './evaluation.ts'
import { Scheduler } from './scheduler.ts'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { mkdirSync, readFileSync, statSync } from 'node:fs'

function number(name: string, fallback?: number) {
  const raw = process.env[name]
  if (!raw) return fallback
  const value = Number(raw)
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    value > Number.MAX_SAFE_INTEGER ||
    (name.endsWith('QUALITY') ? value > 1 : !Number.isSafeInteger(value))
  )
    throw Error('Invalid setting ' + name)
  return value
}

const {
  LOCAL_URL = '',
  LOCAL_MODEL = '',
  SECONDARY_URL = '',
  SECONDARY_MODEL = '',
  REMOTE_URL = '',
  REMOTE_MODEL = '',
  REMOTE_TOKEN,
  LOCAL_ONLY,
  BACKGROUND,
  PORT = '8787',
  LEDGER_PATH,
} = process.env
if (LOCAL_ONLY && !['0', '1'].includes(LOCAL_ONLY)) throw Error('LOCAL_ONLY must be 1 or 0')
const models: Deployment[] = []
function timing(prefix: string) {
  const rate = number(prefix + 'TOKENS_PER_SECOND')
  return rate
    ? {
        rate,
        load: number(prefix + 'LOAD_MS', 0)! / 1000,
        queue: number(prefix + 'QUEUE_MS', 0)! / 1000,
        prompt: number(prefix + 'PROMPT_MS', 0)! / 1000,
        overhead: number(prefix + 'OVERHEAD_MS', 0)! / 1000,
      }
    : undefined
}
const registryPath = process.env.DEPLOYMENT_REGISTRY
if (
  registryPath &&
  (LOCAL_URL ||
    SECONDARY_URL ||
    REMOTE_URL ||
    process.env.REMOTE_REGISTRY ||
    process.env.ENVOY_OPENAI === '1' ||
    statSync(registryPath).size > 65536)
)
  throw Error('Use one deployment registry up to 64 KiB without legacy endpoints')
const registry = registryPath
  ? parseRegistry(readFileSync(registryPath, 'utf8'), process.env)
  : undefined
const registryLocals = registry?.models.filter((m) => m.kind === 'local') ?? []
const privateRemote = registry
  ? registry.models.some((m) => m.kind === 'cloud')
  : process.env.ALLOW_PRIVATE_HTTPS === '1' && LOCAL_ONLY !== '1'
const subscription = privateRemote && process.env.REMOTE_BILLING === 'subscription'
if (subscription && process.env.REMOTE_COST && number('REMOTE_COST') !== 0)
  throw Error('Use metered billing when dispatches cost money')
const remoteOrigin =
  REMOTE_URL && (LOCAL_ONLY !== '1' || new URL(REMOTE_URL).protocol === 'http:')
    ? privateRemote
      ? apiBase(REMOTE_URL)
      : localEndpoint(REMOTE_URL)
    : ''
if (
  !registry &&
  privateRemote &&
  (!remoteOrigin ||
    !process.env.ENVOY_CLIENT_TOKEN?.trim() ||
    process.env.ENVOY_CLIENT_TOKEN === REMOTE_TOKEN ||
    (!subscription && !number('BUDGET')) ||
    !LEDGER_PATH ||
    LEDGER_PATH === ':memory:')
)
  throw Error(
    'Private HTTPS requires REMOTE_URL, distinct client token, durable ledger and budget or explicitly included subscription',
  )
if (LOCAL_URL && remoteOrigin === localEndpoint(LOCAL_URL)) throw Error('Use distinct endpoints')
const secondaryOrigin = SECONDARY_URL ? localEndpoint(SECONDARY_URL) : ''
if (
  secondaryOrigin &&
  (secondaryOrigin === remoteOrigin ||
    (LOCAL_URL &&
      secondaryOrigin === localEndpoint(LOCAL_URL) &&
      (!LOCAL_MODEL || !SECONDARY_MODEL || LOCAL_MODEL === SECONDARY_MODEL)))
)
  throw Error('Use distinct secondary endpoint')
function add(kind: Deployment['kind'], url: string, model: string, secondary = false) {
  const prefix = secondary ? 'SECONDARY_' : kind === 'local' ? 'LOCAL_' : 'REMOTE_'

  if (url && model)
    models.push({
      kind,
      origin: kind === 'cloud' ? remoteOrigin : localEndpoint(url),
      secondary,
      tools: process.env[prefix + 'TOOLS'] === '1',
      protocol: kind === 'cloud' && privateRemote ? protocol(remoteOrigin) : undefined,
      provider: kind === 'cloud' && privateRemote ? 'private' : undefined,
      model,
      context: number(prefix + 'CONTEXT'),
      maxOutput: number(prefix + 'MAX_OUTPUT'),
      subscription: kind === 'cloud' && subscription,
      cost:
        kind === 'cloud' && subscription ? 0 : number(prefix + 'COST', kind === 'local' ? 0 : undefined),
      timing: timing(prefix),
      eta: number(prefix + 'ETA'),
      quality: number(prefix + 'QUALITY', secondary ? 0.9 : kind === 'local' ? 0.7 : 0.95),
      samples: number(prefix + 'SAMPLES', 0),
    })
}
const cacheDir = join(homedir(), '.envoy-router')
if (!LEDGER_PATH) mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
const scoreMode = process.env.SCORE_HISTORY_MODE ?? 'compact'
if (!['compact', 'full'].includes(scoreMode)) throw Error('Invalid SCORE_HISTORY_MODE')
const ledger = new Ledger(
  LEDGER_PATH || join(cacheDir, 'history.db'),
  number('SCORE_HISTORY_DAYS', 0),
  scoreMode === 'full',
)
const catalog = new ModelCatalog(
  join(LEDGER_PATH ? dirname(LEDGER_PATH) : cacheDir, 'catalog-v1.json'),
  process.env.CATALOG_FILE,
)
await catalog.refresh()
const mode = process.env.LOCAL_EVAL ?? 'auto'
if (!['auto', 'off', 'quick', 'full'].includes(mode)) throw Error('Invalid LOCAL_EVAL')
let trusted = false,
  secondaryTrusted = false
const probeIds = new Set<string>()
function registrySource(template: Deployment) {
  return () =>
    probeIds.has(template.deploymentId!)
      ? models.find((m) => m.deploymentId === template.deploymentId)
      : undefined
}
const scheduler = new Scheduler(
  ledger,
  registryLocals[0]
    ? registrySource(registryLocals[0])
    : () => (trusted ? models.find((m) => m.kind === 'local' && !m.secondary) : undefined),
  mode === 'quick' ? 'quick' : 'full',
  number('EVAL_IDLE_MS'),
  number('EVAL_LIMIT', supportedCount),
  registryLocals[1]
    ? registrySource(registryLocals[1])
    : () => (secondaryTrusted ? models.find((m) => m.secondary) : undefined),
  number('SEMANTIC_EVAL_LIMIT', 3),
  registryLocals.slice(2).map(registrySource),
)
const revisions = (m: Deployment, metadata: Record<string, unknown> = {}) => {
  restoreDeployment(
    m,
    {
      ...metadata,
      override: m.deploymentId
        ? m.revision
        : m.account
          ? process.env['ENVOY_REMOTE_' + m.account + '_REVISION']
          : process.env[
              m.secondary
                ? 'SECONDARY_REVISION'
                : m.kind === 'local'
                  ? 'LOCAL_REVISION'
                  : 'REMOTE_REVISION'
            ],
    },
    ledger,
  )
}
const direct = openAI(process.env)
if (direct && (!LEDGER_PATH || LEDGER_PATH === ':memory:'))
  throw Error('Direct OpenAI requires a persistent LEDGER_PATH')
const origins = LOCAL_URL
  ? [LOCAL_URL]
  : process.env.AUTO_DISCOVER === '0'
    ? []
    : ['8080', '11434']
        .filter(
          (port) =>
            port !== PORT &&
            'http://127.0.0.1:' + port !== remoteOrigin &&
            'http://127.0.0.1:' + port !== secondaryOrigin,
        )
        .map((port) => 'http://127.0.0.1:' + port)
let refreshing = false
async function refreshRegistry() {
  if (!registry || refreshing) return
  refreshing = true
  try {
    const batch = new Map<string, Promise<any>>()
    const matches = await Promise.all(
      registryLocals.map((m) => discoverLocal([m.origin], ledger, m.model, false, undefined, batch)),
    )
    const next: Deployment[] = []
    const trustedIds = new Set<string>()
    for (const [i, m] of registryLocals.entries()) {
      const match = matches[i]
      if (!match?.metadata) continue
      const updated = {
        ...m,
        structured: match.structured,
        context: match.context ? Math.min(m.context ?? Infinity, match.context) : m.context,
      }
      revisions(updated, match.metadata)
      next.push(updated)
      if (mode !== 'off' && (match.structured || match.localTag || mode === 'quick' || mode === 'full'))
        trustedIds.add(m.deploymentId!)
    }
    probeIds.clear()
    for (const id of trustedIds) probeIds.add(id)
    models.splice(0, models.length, ...next, ...registry.models.filter((m) => m.kind === 'cloud'))
    scheduler.changed()
  } finally {
    refreshing = false
  }
}
async function refreshSecondary() {
  if (!secondaryOrigin) return
  const match = await discoverLocal([secondaryOrigin], ledger, SECONDARY_MODEL)
  const old = models.findIndex((m) => m.secondary)
  if (old >= 0) models.splice(old, 1)
  secondaryTrusted = false
  if (!match) {
    scheduler.changed()
    return
  }
  add('local', match.origin, match.model, true)
  const m = models.at(-1)!
  if (match.context) m.context = Math.min(m.context ?? Infinity, match.context)
  m.structured = match.structured
  revisions(m, match.metadata)
  secondaryTrusted =
    mode !== 'off' &&
    !!match.metadata &&
    (match.structured || match.localTag || mode === 'quick' || mode === 'full')
  scheduler.changed()
}
async function refresh() {
  let rejected = false
  const match = await discoverLocal(origins, ledger, LOCAL_MODEL, !!LOCAL_URL, () => {
    rejected = true
  })
  if (!match) {
    trusted = false
    const previous = models.findIndex((m) => m.kind === 'local' && !m.secondary)
    if (previous >= 0 && (rejected || !(LOCAL_URL && LOCAL_MODEL))) models.splice(previous, 1)
    else if (previous >= 0) {
      // Preserve a manually configured endpoint, but retire unconfirmed evidence.
      const unknown = { ...models[previous], structured: false, context: number('LOCAL_CONTEXT') }
      revisions(unknown)
      models[previous] = unknown
    }
    scheduler.changed()
    return
  }
  if (!models.some((m) => m.kind === 'local' && !m.secondary)) add('local', match.origin, match.model)
  const local = models.find((m) => m.kind === 'local' && !m.secondary)
  if (!local) return
  const updated = {
    ...local,
    origin: match.origin,
    model: match.model,
    structured: match.structured,
    context: match.context
      ? Math.min(number('LOCAL_CONTEXT') ?? Infinity, match.context)
      : number('LOCAL_CONTEXT'),
  }
  revisions(updated, match.metadata)
  models[models.indexOf(local)] = updated
  trusted =
    mode !== 'off' &&
    !!match.metadata &&
    (match.structured || match.localTag || mode === 'quick' || mode === 'full')
  scheduler.changed()
}
if (LOCAL_URL && LOCAL_MODEL) {
  add('local', LOCAL_URL, LOCAL_MODEL)
  revisions(models[0])
}
// Resolve local versus remote metadata before accepting any user prompt.
if (registry) await refreshRegistry()
else {
  await refresh()
  await refreshSecondary()
}
if (direct) models.push({ ...direct, eta: number('REMOTE_ETA'), timing: timing('REMOTE_') })
if (REMOTE_URL && LOCAL_ONLY !== '1') {
  if (!REMOTE_MODEL || !REMOTE_TOKEN) throw Error('Explicit REMOTE_MODEL and REMOTE_TOKEN required')
  if (privateRemote && !subscription && number('REMOTE_COST') === undefined)
    throw Error('Private HTTPS requires REMOTE_COST')
  add('cloud', REMOTE_URL, REMOTE_MODEL)
}
let connections = registry?.connections
if (process.env.REMOTE_REGISTRY && LOCAL_ONLY !== '1') {
  const file = process.env.REMOTE_REGISTRY
  if (
    !privateRemote ||
    (!subscription && (process.env.REMOTE_BILLING !== 'metered' || !number('REMOTE_COST'))) ||
    statSync(file).size > 65536
  )
    throw Error(
      'Registry requires explicit subscription or metered HTTPS billing and a file up to 64 KiB',
    )
  const registry = deploymentRegistry(
    readFileSync(file, 'utf8'),
    process.env,
    models.find((m) => m.kind === 'cloud')!,
    REMOTE_TOKEN!,
  )
  models.push(...registry.models)
  connections = registry.connections
}
for (const m of models) if (m.kind === 'cloud') revisions(m)
// Optional controlled replay is read locally. No provider is called for comparison.
const replayPath = process.env.POLICY_REPLAY
if (process.env.POLICY_BASELINE === '1') ledger.learning.reset()
else if (replayPath) {
  if (statSync(replayPath).size > 2097152) throw Error('Replay exceeds 2 MiB')
  ledger.learning.evaluate(JSON.parse(readFileSync(replayPath, 'utf8')))
}
function loadRelease() {
  const path = process.env.SEMANTIC_RELEASE
  if (!path || process.env.POLICY_BASELINE === '1' || process.env.SEMANTIC_BASELINE === '1') return
  try {
    if (statSync(path).size > 8388608) throw Error()
    const release = approvedRelease(JSON.parse(readFileSync(path, 'utf8')))
    if (release) return release
  } catch {
    /* Untrusted evidence must not block startup or change the active baseline. */
  }
  console.error('Unapproved summary evidence. Retaining baseline.')
}
const semanticShadow = process.env.SEMANTIC_SHADOW !== '0'
const summaryRelease = semanticShadow ? loadRelease() : undefined
const revoked = process.env.SEMANTIC_REVOKE
if (revoked) {
  if (!/^[a-f0-9]{64}$/.test(revoked)) throw Error('Expected a summary release ID')
  ledger.suspendSummary(revoked, 'operator')
}
const server = gateway(LOCAL_URL, LOCAL_MODEL, {
  semanticShadow,
  summaryRelease: summaryRelease?.id === revoked ? undefined : summaryRelease,
  summaryScreen:
    process.env.SEMANTIC_SCREEN === '1' || (!!summaryRelease && summaryRelease.id !== revoked),
  models,
  catalog,
  scheduler,
  token: REMOTE_TOKEN,
  connections,
  openAIKey: direct ? process.env.OPENAI_API_KEY : undefined,
  clientToken: direct || privateRemote ? process.env.ENVOY_CLIENT_TOKEN : undefined,
  ledger,
  policy: {
    cloudRecovery: subscription && !!connections && process.env.CLOUD_RECOVERY === '1',
    localOnly: LOCAL_ONLY === '1',
    background: BACKGROUND === '1',
    softTarget: number('SOFT_TARGET'),
    requireVerified: process.env.REQUIRE_VERIFIED === '1',
    disableColdTrial: process.env.COLD_TRIAL === '0',
    deadline: number('DEADLINE'),
    budget: number('BUDGET'),
    subscriptionLimit: subscription ? number('REMOTE_DAILY_CALLS') : undefined,
  },
})
server.listen(Number(PORT), '127.0.0.1', () => {
  const address = server.address()
  if (address && typeof address !== 'string') console.log('http://127.0.0.1:' + address.port)
})

const update = setInterval(() => {
  void Promise.all(
    registry
      ? [refreshRegistry(), catalog.refresh()]
      : [refresh(), refreshSecondary(), catalog.refresh()],
  ).catch(() => console.error('Discovery refresh failed'))
}, 30000)
update.unref()
server.once('close', () => clearInterval(update))
