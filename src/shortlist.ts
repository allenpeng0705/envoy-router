import { plan, type Deployment, type Policy, type Route, type Task } from './plan.ts'

export const smallPool = 4
const keep = 4

function id(m: Deployment) {
  return m.deploymentId ?? [m.origin, m.account ?? '', m.model, m.fingerprint ?? ''].join('\0')
}
function quality(a: Deployment, b: Deployment) {
  return (b.quality ?? 0) - (a.quality ?? 0) || id(a).localeCompare(id(b))
}
function eta(a: Deployment, b: Deployment) {
  return (a.eta ?? Infinity) - (b.eta ?? Infinity) || id(a).localeCompare(id(b))
}
function cost(a: Deployment, b: Deployment) {
  return (a.cost ?? Infinity) - (b.cost ?? Infinity) || id(a).localeCompare(id(b))
}
function routeId(route?: Route) {
  if (!route) return ''
  return id(route.first) + '>' + (route.second ? id(route.second) : '')
}

export function exhaustive(models: Deployment[], task: Task, p: Policy) {
  return plan(models, task, p)
}

export function shortlist(models: readonly Deployment[]) {
  if (models.length <= smallPool) return models.slice()
  const kept = new Map<string, Deployment>()
  const add = (m: Deployment) => kept.set(id(m), m)
  for (const m of [...models].sort(quality).slice(0, keep)) add(m)
  for (const m of [...models].sort(eta).slice(0, keep)) add(m)
  for (const m of [...models].sort(cost).slice(0, keep)) add(m)
  const domains = new Set<string>()
  for (const m of models) {
    const domain = m.failureDomain ?? m.resourceGroup ?? m.origin
    if (domains.has(domain)) continue
    domains.add(domain)
    add(m)
  }
  if (!kept.size && models[0]) add(models[0])
  return models.filter((m) => kept.has(id(m)))
}

export function compareSelection(full?: Route, kept?: Route) {
  const matched = routeId(full) === routeId(kept)
  const primaryMatched = !!full && !!kept && id(full.first) === id(kept.first)
  const recoveryMatched =
    (full?.second ? id(full.second) : '') === (kept?.second ? id(kept.second) : '')
  return { matched, lost: !matched, primaryMatched, recoveryMatched }
}
