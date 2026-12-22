import { apiBase } from './adapter.ts'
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
