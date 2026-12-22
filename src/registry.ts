import { createHash } from 'node:crypto'
import { apiBase, localEndpoint } from './adapter.ts'
import type { Deployment } from './plan.ts'
import { protocol } from './providers.ts'

export function deploymentRegistry(
  raw: string,
  env: NodeJS.ProcessEnv,
  primary: Deployment,
  token: string,
) {
  let entries
  try {
    entries = JSON.parse(raw)
  } catch {
    throw Error('Invalid registry JSON')
  }
  if (!Array.isArray(entries) || entries.length > 63 || !token)
    throw Error('Expected at most 63 additional deployments')
  const connections = new Map([[primary.origin, { token, group: 'default' }]])
  const models: Deployment[] = []
  const accounts = new Map<string, string>()
  const tokens = new Map([[token, JSON.stringify([primary.origin, 'default'])]])
  const seen = new Map([[token, new Set([primary.model])]])
  for (const e of entries) {
    if (
      !e ||
      typeof e !== 'object' ||
      Object.keys(e).some(
        (k) =>
          ![
            'url',
            'model',
            'account',
            'group',
            'context',
            'eta',
            'quality',
            'maxOutput',
            'cost',
          ].includes(k),
      ) ||
      typeof e.url !== 'string' ||
      !e.url.trim() ||
      typeof e.model !== 'string' ||
      !e.model.trim() ||
      typeof e.account !== 'string' ||
      !/^[A-Z][A-Z0-9_]{0,47}$/.test(e.account) ||
      typeof e.group !== 'string' ||
      !/^[a-z0-9_-]{1,48}$/.test(e.group) ||
      [e.context, e.maxOutput].some((v) => v !== undefined && (!Number.isSafeInteger(v) || v <= 0)) ||
      (primary.subscription ? e.cost !== undefined : !Number.isSafeInteger(e.cost) || e.cost <= 0) ||
      (e.eta !== undefined && (!Number.isFinite(e.eta) || e.eta <= 0)) ||
      (e.quality !== undefined && (!Number.isFinite(e.quality) || e.quality < 0 || e.quality > 1))
    )
      throw Error('Invalid deployment or billing mode')
    const origin = apiBase(e.url)
    const secret = env['ENVOY_REMOTE_' + e.account + '_TOKEN']
    const registered = seen.get(secret ?? '') ?? new Set<string>()
    const k = JSON.stringify([origin, e.account])
    if (
      !secret?.trim() ||
      secret === env.ENVOY_CLIENT_TOKEN ||
      registered.has(e.model) ||
      (accounts.has(e.account) && accounts.get(e.account) !== origin) ||
      (tokens.has(secret) && tokens.get(secret) !== JSON.stringify([origin, e.group]))
    )
      throw Error('Invalid deployment credential or duplicate binding')
    registered.add(e.model)
    seen.set(secret, registered)
    accounts.set(e.account, origin)
    tokens.set(secret, JSON.stringify([origin, e.group]))
    connections.set(k, { token: secret, group: e.group })
    models.push({
      kind: 'cloud',
      origin,
      account: e.account,
      model: e.model,
      provider: 'private',
      protocol: protocol(origin),
      subscription: !!primary.subscription,
      cost: primary.subscription ? 0 : e.cost,
      quality: e.quality ?? 0.95,
      eta: e.eta,
      context: e.context,
      maxOutput: e.maxOutput,
    })
  }
  return { models, connections }
}

// Keep the original subscription-only entry point fail-closed.
export function includedRegistry(
  raw: string,
  env: NodeJS.ProcessEnv,
  primary: Deployment,
  token: string,
) {
  if (!primary.subscription) throw Error('Expected included deployments')
  return deploymentRegistry(raw, env, primary, token)
}

const opaque = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24)
// Existing environment deployments use the same identity fields without
// changing their evidence fingerprints or exposing URLs.
export function registryIdentity(m: Deployment) {
  const connectionId = m.connectionId ?? opaque(m.kind, m.origin, m.account)
  return {
    connectionId,
    deploymentId: m.deploymentId ?? opaque(connectionId, m.model),
    resourceGroup: m.resourceGroup ?? opaque('resource', m.origin),
    failureDomain: m.failureDomain ?? opaque('failure', new URL(m.origin, 'http://localhost').origin),
  }
}
function check(value: unknown): asserts value {
  if (!value) throw Error('Invalid deployment registry')
}
const identifier = (x: unknown): x is string =>
  typeof x === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(x)
function fields(row: unknown, allowed: string[]): asserts row is Record<string, unknown> {
  check(
    row &&
      typeof row === 'object' &&
      !Array.isArray(row) &&
      Object.keys(row).every((k) => allowed.includes(k)),
  )
}
type Connection = {
  id: string
  kind: Deployment['kind']
  origin: string
  account?: string
  resourceGroup?: string
  failureDomain?: string
}
export function parseRegistry(raw: string, env: NodeJS.ProcessEnv) {
  try {
    const data: unknown = JSON.parse(raw)
    fields(data, ['version', 'connections', 'deployments'])
    check(data.version === 1 && Array.isArray(data.connections) && Array.isArray(data.deployments))
    check(
      data.connections.length > 0 &&
        data.connections.length <= 64 &&
        data.deployments.length > 0 &&
        data.deployments.length <= 64,
    )
    const approved = new Map<string, Connection>()
    const connections = new Map<string, { token: string; group: string }>()
    const aliases = new Set<string>(),
      accounts = new Set<string>(),
      tokens = new Set<string>()
    for (const row of data.connections) {
      fields(row, ['id', 'kind', 'url', 'resourceGroup', 'failureDomain', 'account', 'quotaGroup'])
      const { id, kind, url, resourceGroup, failureDomain, account, quotaGroup } = row
      check(identifier(id) && !approved.has(id) && typeof url === 'string' && url.trim() === url)
      check(kind === 'local' || kind === 'cloud')
      check(resourceGroup === undefined || identifier(resourceGroup))
      check(failureDomain === undefined || identifier(failureDomain))
      const origin = kind === 'local' ? localEndpoint(url) : apiBase(url)
      if (kind === 'local') {
        check(account === undefined && quotaGroup === undefined && !aliases.has(origin))
        aliases.add(origin)
        approved.set(id, { id, kind, origin, resourceGroup, failureDomain })
      } else {
        check(
          typeof account === 'string' &&
            /^[A-Z][A-Z0-9_]{0,47}$/.test(account) &&
            !accounts.has(account),
        )
        check(typeof quotaGroup === 'string' && /^[a-z0-9_-]{1,48}$/.test(quotaGroup))
        accounts.add(account)
        approved.set(id, { id, kind, origin, resourceGroup, failureDomain, account })
        if (env.LOCAL_ONLY === '1') continue
        check(
          env.ALLOW_PRIVATE_HTTPS === '1' &&
            env.REMOTE_BILLING === 'subscription' &&
            env.LEDGER_PATH?.trim() &&
            env.LEDGER_PATH !== ':memory:' &&
            env.ENVOY_CLIENT_TOKEN?.trim(),
        )
        const token = env['ENVOY_REMOTE_' + account + '_TOKEN']
        check(
          token &&
            /^[!-~]+$/.test(token) &&
            token !== env.ENVOY_CLIENT_TOKEN!.trim() &&
            !tokens.has(token),
        )
        tokens.add(token)
        connections.set(JSON.stringify([origin, account]), { token, group: quotaGroup })
      }
    }
    const models: Deployment[] = [],
      ids = new Set<string>(),
      targets = new Set<string>()
    for (const row of data.deployments) {
      fields(row, [
        'id',
        'connection',
        'model',
        'context',
        'maxOutput',
        'eta',
        'quality',
        'tools',
        'revision',
      ])
      const { id, connection, model, context, maxOutput, eta, quality, tools, revision } = row
      check(identifier(id) && !ids.has(id) && identifier(connection))
      ids.add(id)
      const c = approved.get(connection)
      check(
        c &&
          typeof model === 'string' &&
          model.length > 0 &&
          model.trim() === model &&
          !/[\x00-\x1f\x7f]/.test(model),
      )
      const target = JSON.stringify([connection, model])
      check(!targets.has(target))
      targets.add(target)
      check(
        context === undefined ||
          (typeof context === 'number' && Number.isSafeInteger(context) && context > 0),
      )
      check(
        maxOutput === undefined ||
          (typeof maxOutput === 'number' && Number.isSafeInteger(maxOutput) && maxOutput > 0),
      )
      check(eta === undefined || (typeof eta === 'number' && Number.isFinite(eta) && eta > 0))
      check(quality === undefined || (typeof quality === 'number' && quality >= 0 && quality <= 1))
      check(
        revision === undefined ||
          (typeof revision === 'string' && /^[a-zA-Z0-9_.-]{1,128}$/.test(revision)),
      )
      check(tools === undefined || typeof tools === 'boolean')
      const cloud = c.kind === 'cloud'
      if (!cloud) check(!/[-:]cloud$/i.test(model))
      if (cloud && env.LOCAL_ONLY === '1') continue
      const d: Deployment = {
        kind: c.kind,
        model,
        origin: c.origin,
        connectionId: connection,
        deploymentId: id,
        resourceGroup: c.resourceGroup,
        failureDomain: c.failureDomain,
        account: c.account,
        cost: 0,
        subscription: cloud,
        quality: quality ?? (cloud ? 0.95 : 0.7),
        context,
        maxOutput,
        eta,
        tools,
        revision,
        provider: cloud ? 'private' : undefined,
        protocol: cloud ? protocol(c.origin) : undefined,
      }
      models.push({ ...d, ...registryIdentity(d) })
    }
    check(models.length)
    models.sort((a, b) => (a.deploymentId! < b.deploymentId! ? -1 : 1))
    return { models, connections }
  } catch {
    throw Error('Invalid deployment registry or missing account authorization')
  }
}
