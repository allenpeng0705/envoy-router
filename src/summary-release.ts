import { auditSummary, failureUpper, type SummaryAudit } from './summary-audit.ts'
import { digest } from './evolution.ts'
import { summaryProfile } from './summary-screen.ts'
import { plan, type Deployment, type Task, type Route, type Policy } from './plan.ts'
import type { Ledger } from './ledger.ts'

export type Review = {
  reviewer: string
  facts: boolean
  faithful: boolean
  concise: boolean
  critical: boolean
}
export type Calibration = { group: string; ms: number; reviews: Review[] }
export type Evidence = {
  audit: SummaryAudit
  calibration: Calibration[]
  remote: string
  remoteCost: number
  issued: number
  expires: number
  rubric: 'summary-blind-v1'
  incidents: number
}

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid summary release evidence')
}
const hash = (s: string) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)
export function grade(reviews: Review[]) {
  requireValid(Array.isArray(reviews) && [2, 3].includes(reviews.length))
  const seen = new Set<string>()
  const votes = reviews.map((r) => {
    requireValid(
      r &&
        Object.keys(r).sort().join(',') === 'concise,critical,facts,faithful,reviewer' &&
        typeof r.reviewer === 'string' &&
        /^[a-z0-9_-]{1,64}$/.test(r.reviewer) &&
        !seen.has(r.reviewer),
    )
    seen.add(r.reviewer)
    requireValid([r.facts, r.faithful, r.concise, r.critical].every((v) => typeof v === 'boolean'))
    return r.critical ? 'severe' : r.facts && r.faithful && r.concise ? 'acceptable' : 'wrong'
  })
  if (votes[0] === votes[1]) return votes[0]
  return votes.length === 3 ? votes[2] : 'unresolved'
}

// Calibration groups and holdout groups are disjoint. Estimate one probability
// per exact deployment/slice; never extrapolate across models or score bands.
export function calibrate(e: Evidence, now = Date.now()) {
  requireValid(
    e &&
      Object.keys(e).sort().join(',') ===
        'audit,calibration,expires,incidents,issued,remote,remoteCost,rubric',
  )
  requireValid(
    e.rubric === 'summary-blind-v1' &&
      hash(e.remote) &&
      e.remote !== e.audit.deployment &&
      Number.isSafeInteger(e.remoteCost) &&
      e.remoteCost >= 0 &&
      e.remoteCost <= 1e9 &&
      (e.audit.billing === 'subscription' ? e.remoteCost === 0 : e.remoteCost > 0) &&
      Number.isSafeInteger(e.incidents) &&
      e.incidents >= 0 &&
      Number.isSafeInteger(e.issued) &&
      Number.isSafeInteger(e.expires) &&
      e.issued <= now &&
      e.issued < e.expires &&
      e.expires - e.issued <= 30 * 86400000,
  )
  const report = auditSummary(e.audit)
  const groups = new Set(e.audit.calibration)
  requireValid(
    Array.isArray(e.calibration) && e.calibration.length === groups.size && groups.size <= 5000,
  )
  let missed = 0,
    severe = 0,
    unresolved = 0,
    disagreements = 0
  const durations = e.calibration
    .map((c) => {
      requireValid(
        c &&
          Object.keys(c).sort().join(',') === 'group,ms,reviews' &&
          groups.delete(c.group) &&
          Number.isSafeInteger(c.ms) &&
          c.ms > 0 &&
          c.ms <= 1e9,
      )
      const label = grade(c.reviews)
      if (grade(c.reviews.slice(0, 2)) === 'unresolved') disagreements++
      if (label === 'severe') severe++
      if (label === 'unresolved') unresolved++
      if (label !== 'acceptable' || c.ms > e.audit.targetMs) missed++
      return c.ms
    })
    .sort((a, b) => a - b)
  const n = durations.length
  const probability = 1 - missed / n
  const lower = 1 - failureUpper(missed, n)
  const localMs = durations[Math.ceil(0.95 * n) - 1]
  const blockers = [...report.blockers]
  if (n < 200 || lower < 0.95) blockers.push('calibration_quality')
  if (severe || unresolved || e.incidents) blockers.push('review_or_incident')
  if (e.expires <= now) blockers.push('expired')
  if (localMs > e.audit.targetMs || localMs > 1.1 * report.cloud.p95) blockers.push('local_latency')
  if (
    e.audit.pairs.some((p) =>
      [p.local, p.cloud, p.baseline, p.candidate].some((a) => a.cost !== a.calls * e.remoteCost),
    )
  )
    blockers.push('cost_mismatch')
  const changed = e.audit.pairs.filter(
    (p) => p.baseline.first === 'cloud' && p.candidate.first === 'local',
  )
  const actual = changed.map((p) =>
    Number(p.local.grade === 'acceptable' && p.local.ms <= e.audit.targetMs),
  )
  const brier = actual.length
    ? actual.reduce((n, y) => n + (probability - y) ** 2, 0) / actual.length
    : null
  const observed = actual.length ? actual.reduce<number>((n, y) => n + y, 0) / actual.length : null
  if (
    observed === null ||
    (actual.length > 0 && 1 - failureUpper(actual.filter((x) => !x).length, actual.length) < 0.95) ||
    Math.abs(observed - probability) > 0.05 ||
    changed.some((p) => p.local.grade === 'severe')
  )
    blockers.push('holdout_shift')
  const release = {
    id: digest(e, true),
    local: e.audit.deployment,
    remote: e.remote,
    remoteCost: e.remoteCost,
    billing: e.audit.billing,
    slice: e.audit.slice,
    issued: e.issued,
    expires: e.expires,
    targetMs: e.audit.targetMs,
    localMs,
    remoteMs: report.cloud.p95,
    routeMs: report.candidate.p95,
    lower: Math.min(lower, report.successLower),
  }
  return {
    release,
    report,
    blockers,
    calibration: { n, missed, severe, unresolved, disagreements, lower, probability, observed, brier },
  }
}

// Only reviewed digests in the distribution are trusted. No release has
// independent production evidence yet. A replay or model catalog cannot opt in.
const reviewed: ReadonlySet<string> = new Set()
const validated = new WeakSet<object>()
export function approvedRelease(
  data: Evidence,
  allowed: ReadonlySet<string> = reviewed,
  now = Date.now(),
) {
  if (!allowed.has(digest(data, true))) return
  const result = calibrate(data, now)
  if (!result.blockers.length) {
    const release = Object.freeze(result.release)
    validated.add(release)
    return release
  }
}
export type Release = NonNullable<ReturnType<typeof approvedRelease>>

export function chooseSummary(
  r: Release,
  db: Ledger,
  models: Deployment[],
  task: Task,
  policy: Policy,
  base: Route,
) {
  if (
    !validated.has(r) ||
    base.first.kind !== 'cloud' ||
    base.first.fingerprint !== r.remote ||
    policy.localOnly ||
    policy.requireVerified ||
    policy.affinity ||
    policy.noRetry ||
    task.complex ||
    task.json ||
    task.shortAnswer ||
    task.need === 'hard'
  )
    return
  const local = models.find((m) => m.kind === 'local' && !m.secondary && m.fingerprint === r.local)
  const remote = base.first
  if (
    !local ||
    local.provisional !== false ||
    remote.provisional !== false ||
    local.cost !== 0 ||
    remote.cost !== r.remoteCost ||
    !!remote.subscription !== (r.billing === 'subscription') ||
    !local.context ||
    !remote.context ||
    local.queue
  )
    return
  const profile = summaryProfile(local, db)
  if (!profile.cases.every((c) => c.outcome === 'anchors' && c.ms && c.ms > 0 && c.ms <= r.targetMs))
    return
  const target = Math.min(r.targetMs / 1000, policy.softTarget ?? Infinity, policy.deadline ?? Infinity)
  const upper = Math.max(r.localMs / 1000, local.eta ?? 0, r.routeMs / 1000)
  const fallback = Math.max(r.remoteMs / 1000, remote.eta ?? 0)
  if (upper > target || upper > 1.1 * Math.min(r.remoteMs / 1000, remote.eta ?? Infinity)) return
  // Preserve the planner's context, funds and deadline checks. Affinity here
  // only selects an already feasible local-first route with the same recovery.
  const route = plan(
    [
      { ...local, eta: upper },
      { ...remote, eta: fallback },
    ],
    task,
    { ...policy, affinity: r.local, disableColdTrial: true },
  )
  if (
    route?.first.fingerprint !== r.local ||
    route.second?.fingerprint !== r.remote ||
    route.strategy !== 'Balanced' ||
    (route.p95 ?? 0) > target
  )
    return
  if (!db.admitSummary(r)) return
  return { ...route, cutoff: Math.min(route.cutoff ?? Infinity, target) }
}
