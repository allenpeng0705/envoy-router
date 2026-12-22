import { digest } from './evolution.ts'
import { planEligible, type Task, type Deployment, type Policy, type Route } from './plan.ts'
import { posterior } from './profile.ts'
import { replayScores, type Snapshot, type Scorer } from './score-snapshot.ts'

export type DecisionContext = { policy: Policy; route: Route; gradeCutoff: number; baseline: boolean }
function summary(route: Route, primary: number, recovery?: number) {
  return {
    primary,
    recovery: recovery ?? null,
    strategy: route.strategy,
    reserved: route.reserve,
    expected: Number.isFinite(route.expected) ? route.expected : null,
    eta: route.eta ?? null,
    p95: route.p95 ?? null,
    cutoff: route.cutoff ?? null,
    coldTrial: !!route.coldTrial,
  }
}
// Preserve lexical ordering without serializing names, credentials or addresses.
function ranks(values: string[]) {
  const sorted = [...new Set(values)].sort((a, b) => a.localeCompare(b))
  return values.map((s) => String(sorted.indexOf(s)).padStart(3, '0'))
}
export function freezeDecision(
  snapshot: Snapshot,
  task: Task,
  models: Deployment[],
  context: DecisionContext,
) {
  const { policy: p, route, gradeCutoff } = context
  const origins = ranks(models.map((m) => m.origin)),
    names = ranks(models.map((m) => m.model)),
    accounts = ranks(models.map((m) => m.account ?? ''))
  const fp = (i: number) => 'd' + i
  const lookup = (value: string) => fp(models.findIndex((m) => m.fingerprint === value))
  const policy: Policy = {
    affinity: p.affinity ? lookup(p.affinity) : undefined,
    deadline: p.deadline,
    budget: p.budget,
    softTarget: p.softTarget,
    cloudRecovery: p.cloudRecovery,
    noRetry: p.noRetry,
    disableColdTrial: p.disableColdTrial,
    background: p.background,
    localOnly: p.localOnly,
    requireVerified: p.requireVerified,
    subscriptionLimit: p.subscriptionLimit,
  }
  const registry = digest(models.map((m) => m.fingerprint))
  const candidates = models.map((m, i) => {
    const e = m.evidence,
      o = m.operations
    const tails: Record<string, number> = {}
    if (o) {
      if (o.p95.direct !== undefined) tails.direct = o.p95.direct
      for (const other of models) {
        const key = other.fingerprint!
        if (Object.hasOwn(o.p95, key)) tails[lookup(key)] = o.p95[key]
      }
    }
    return {
      origin: origins[i],
      model: names[i],
      account: accounts[i],
      fingerprint: lookup(m.fingerprint!),
      subscription: m.subscription,
      secondary: m.secondary,
      easierFailure: m.easierFailure,
      ceiling: m.ceiling,
      recovery: m.recovery ? { samples: m.recovery.samples, failures: m.recovery.failures } : undefined,
      evidence: e
        ? {
            prior: m.fitPrior,
            early: e.early,
            benchmark: e.benchmark,
            production: e.production,
            verifiedPasses: e.verifiedPasses,
            source: e.source === 'band' ? 'band' : e.source === 'reviewed' ? 'reviewed' : 'default',
          }
        : undefined,
      tails,
    }
  })
  const data = {
    version: 'eligible-v1',
    ladder: 'heuristic-v1',
    calibration: null,
    registry,
    gradeCutoff,
    policy,
    complex: task.complex,
    labels: !!task.labels,
    candidates,
    recorded: summary(route, snapshot.choice.primary, snapshot.choice.recovery),
  }
  return { data, checksum: digest([snapshot, data]) }
}
type Frozen = ReturnType<typeof freezeDecision>
export function rebuildDecision(snapshot: Snapshot, frozen: Frozen, scorer?: Scorer) {
  const d = frozen.data
  if (
    d.version !== 'eligible-v1' ||
    d.ladder !== 'heuristic-v1' ||
    d.calibration !== null ||
    digest([snapshot, d]) !== frozen.checksum ||
    d.candidates.length !== snapshot.input.candidates.length
  )
    throw Error('Incompatible replay')
  const q = snapshot.input.request
  // The planner needs presence flags, never actual checked values or label names.
  const task: Task = {
    family: q.family,
    need: q.need as Task['need'],
    difficulty: q.difficulty as Task['difficulty'],
    complex: d.complex,
    shortAnswer: q.short,
    labels: d.labels ? ['a', 'b'] : undefined,
    check: undefined,
    due: q.checked ? 0 : undefined,
    tokens: 0,
    output: 0,
    json: false,
  }
  const models: Deployment[] = d.candidates.map((row, i) => {
    const c = snapshot.input.candidates[i],
      e = row.evidence
    const fit = e ? posterior(e.prior, e.verifiedPasses!, e.production - e.verifiedPasses!) : undefined
    if (fit && (fit.quality !== c.quality || fit.lower !== c.lower)) throw Error('Profile mismatch')
    return {
      kind: c.kind,
      origin: row.origin,
      model: row.model,
      account: row.account,
      fingerprint: row.fingerprint,
      subscription: row.subscription,
      secondary: row.secondary,
      easierFailure: row.easierFailure,
      ceiling: row.ceiling,
      recovery: row.recovery,
      eta: c.etaSeconds ?? undefined,
      queue: c.queueSeconds ?? undefined,
      cost: c.costMicrodollars ?? undefined,
      quality: fit?.quality ?? c.quality ?? undefined,
      samples: c.support ?? undefined,
      operations:
        c.samples === null
          ? undefined
          : { samples: c.samples, retryable: c.retryable!, outages: c.outages!, p95: row.tails },
      evidence: e && fit ? { ...e, ...fit } : undefined,
    }
  })
  const run = (scores?: Parameters<typeof planEligible>[3]) => {
    const route = planEligible(models, task, d.policy, scores)
    if (!route) throw Error('No replay route')
    return summary(
      route,
      models.indexOf(route.first),
      route.second ? models.indexOf(route.second) : undefined,
    )
  }
  const replayed = run()
  const alternate = scorer ? replayScores(snapshot.input, scorer) : undefined
  const shadow =
    alternate?.source === 'shadow'
      ? run(
          new Map(
            alternate.scores.map(({ id, effective, latency }) => [models[id], { effective, latency }]),
          ),
        )
      : undefined
  return {
    coverage: 'full' as const,
    matched: digest(replayed) === digest(d.recorded),
    gradeCutoff: d.gradeCutoff,
    registry: d.registry,
    profiles: models.map((m, id) => ({
      id,
      quality: m.quality ?? null,
      lower: m.evidence?.lower ?? null,
      samples: m.samples ?? null,
    })),
    replayed,
    shadow,
    shadowSource: alternate?.source,
  }
}
