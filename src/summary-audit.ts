// An offline, descriptive report only. No result here can authorize dispatch.
import { summarySuite, summaryBank } from './summary-screen.ts'
import { classifierVersion } from './semantic.ts'

type Arm = {
  first: 'local' | 'cloud'
  grade: 'acceptable' | 'wrong' | 'severe' | 'unresolved' | 'declined' | 'timeout'
  ms: number
  calls: number
  cost: number
}
type Pair = { group: string; baseline: Arm; candidate: Arm; local: Arm; cloud: Arm }
export type SummaryAudit = {
  version: 1
  classifier: string
  suite: string
  slice: 'en-summary-small-v1'
  deployment: string
  billing: 'subscription' | 'metered'
  targetMs: number
  development: string[]
  calibration: string[]
  pairs: Pair[]
}

function check(value: unknown): asserts value {
  if (!value) throw Error('Invalid or overlapping summary evaluation data')
}
function fields(o: unknown, names: string) {
  check(
    o &&
      typeof o === 'object' &&
      !Array.isArray(o) &&
      Object.keys(o).sort().join(' ') === names.split(' ').sort().join(' '),
  )
}
function number(n: number, min: number, max = 1e9) {
  check(Number.isSafeInteger(n) && n >= min && n <= max)
}
const arms = ['baseline', 'candidate', 'local', 'cloud'] as const
function validate(d: SummaryAudit) {
  fields(d, 'version classifier suite slice deployment billing targetMs development calibration pairs')
  check(
    d.version === 1 &&
      d.classifier === classifierVersion &&
      d.suite === summarySuite &&
      d.slice === 'en-summary-small-v1',
  )
  check(typeof d.deployment === 'string' && /^[a-f0-9]{64}$/.test(d.deployment))
  check(d.billing === 'subscription' || d.billing === 'metered')
  number(d.targetMs, 1)
  check(Array.isArray(d.pairs) && d.pairs.length > 0 && d.pairs.length <= 5000)
  const seen = new Set(summaryBank.map((c) => c.id))
  function group(id: string) {
    check(typeof id === 'string' && /^[a-z0-9_-]{1,80}$/.test(id) && !seen.has(id))
    seen.add(id)
  }
  for (const list of [d.development, d.calibration]) {
    check(Array.isArray(list) && list.length > 0)
    list.forEach(group)
  }
  for (const pair of d.pairs) {
    fields(pair, 'group baseline candidate local cloud')
    group(pair.group)
    for (const name of arms) {
      const r = pair[name]
      fields(r, 'first grade ms calls cost')
      check(r.first === 'cloud' || r.first === 'local')
      check(['acceptable', 'wrong', 'severe', 'unresolved', 'declined', 'timeout'].includes(r.grade))
      number(r.ms, 1)
      number(r.calls, 0, 1)
      number(r.cost, 0)
      if (r.first === 'cloud') check(r.calls === 1)
      if (!r.calls || d.billing === 'subscription') check(r.cost === 0)
      if (name === 'local') check(r.first === 'local' && !r.calls)
      if (name === 'cloud') check(r.first === 'cloud')
    }
  }
}

// Invert the binomial CDF in log space for the one-sided 97.5% upper limit.
export function failureUpper(k: number, n: number) {
  number(n, 1, 5000)
  number(k, 0, n)
  if (k === n) return 1
  if (k === 0) return 1 - Math.pow(0.025, 1 / n)
  let lo = 0,
    hi = 1
  for (let j = 0; j < 55; j++) {
    const p = (lo + hi) / 2
    const logQ = Math.log1p(-p)
    let term = n * logQ,
      sum = term
    for (let i = 1; i <= k; i++) {
      term += Math.log((n - i + 1) / i) + Math.log(p) - logQ
      const largest = Math.max(term, sum)
      sum = largest + Math.log1p(Math.exp(Math.min(term, sum) - largest))
    }
    if (sum > Math.log(0.025)) lo = p
    else hi = p
  }
  return hi
}
// Sample the same source indices in both arms. A fixed seed makes CI reproducible.
function bootstrap(d: SummaryAudit) {
  let seed = 78141
  const n = d.pairs.length
  const delays: number[] = [],
    savings: number[] = []
  const byTime = (a: number, b: number) => a - b
  for (let repeat = 0; repeat < 1000; repeat++) {
    const before: number[] = [],
      after: number[] = []
    let oldSpend = 0,
      newSpend = 0,
      oldCount = 0,
      newCount = 0
    for (let i = 0; i < n; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const { baseline: a, candidate: b } = d.pairs[Math.floor((seed / 4294967296) * n)]
      before.push(a.ms)
      after.push(b.ms)
      oldSpend += d.billing === 'subscription' ? a.calls : a.cost
      newSpend += d.billing === 'subscription' ? b.calls : b.cost
      oldCount += Number(a.grade === 'acceptable' && a.ms <= d.targetMs)
      newCount += Number(b.grade === 'acceptable' && b.ms <= d.targetMs)
    }
    const p = Math.ceil(0.95 * n) - 1
    delays.push(after.sort(byTime)[p] / before.sort(byTime)[p])
    if (oldCount && newCount && oldSpend) savings.push(1 - (newSpend * oldCount) / (oldSpend * newCount))
  }
  const interval = (a: number[]) => {
    a.sort(byTime)
    return a.length === 1000 ? [a[24], a[974]] : null
  }
  return { p95Ratio: interval(delays), savings: interval(savings) }
}
export function auditSummary(d: SummaryAudit) {
  validate(d)
  const success = (r: Arm) => r.grade === 'acceptable' && r.ms <= d.targetMs
  function metrics(name: (typeof arms)[number]) {
    const rows = d.pairs.map((r) => r[name]).sort((a, b) => a.ms - b.ms)
    const completed = rows.filter(success).length
    const total = rows.reduce((s, r) => s + (d.billing === 'subscription' ? r.calls : r.cost), 0)
    return {
      completed,
      wrong: rows.filter((r) => r.grade === 'wrong' || r.grade === 'severe').length,
      unresolved: rows.filter((r) => r.grade === 'unresolved').length,
      late: rows.filter((r) => r.ms > d.targetMs || r.grade === 'timeout').length,
      p50: rows[Math.ceil(rows.length * 0.5) - 1].ms,
      p95: rows[Math.ceil(rows.length * 0.95) - 1].ms,
      total,
      perSuccess: completed ? total / completed : null,
    }
  }
  const changed = d.pairs.filter((p) => p.baseline.first === 'cloud' && p.candidate.first === 'local')
  const n = changed.length
  const losses = changed.filter((p) => success(p.baseline) && !success(p.candidate)).length
  const gains = changed.filter((p) => !success(p.baseline) && success(p.candidate)).length
  const failures = changed.filter((p) => !success(p.candidate)).length
  const lossUpper = n ? failureUpper(losses, n) : 1
  const successLower = n ? 1 - failureUpper(failures, n) : 0
  const baseline = metrics('baseline'),
    candidate = metrics('candidate')
  const savings =
    baseline.perSuccess && candidate.perSuccess !== null
      ? 1 - candidate.perSuccess / baseline.perSuccess
      : null
  const blockers = []
  if (n < 200) blockers.push('insufficient_changes')
  if (successLower < 0.95) blockers.push('quality')
  if (lossUpper > 0.03) blockers.push('paired_losses')
  if (d.pairs.some((p) => arms.some((name) => p[name].grade === 'unresolved')))
    blockers.push('unresolved')
  if (d.pairs.some((p) => p.candidate.grade === 'severe')) blockers.push('severe')
  if (candidate.p95 > d.targetMs || candidate.p95 > baseline.p95 * 1.1) blockers.push('latency')
  if (savings === null || savings < 0.1 - 1e-12) blockers.push('benefit')
  if (
    d.pairs.some(
      (p) =>
        !(p.baseline.first === 'cloud' && p.candidate.first === 'local') &&
        success(p.baseline) &&
        !success(p.candidate),
    )
  )
    blockers.push('regression_outside_slice')
  const intervals = bootstrap(d)
  if (
    !intervals.savings ||
    intervals.savings[0] < 0.1 - 1e-12 ||
    !intervals.p95Ratio ||
    intervals.p95Ratio[1] > 1.1
  )
    blockers.push('uncertain_benefit_or_latency')
  return {
    mode: 'shadow',
    eligible: false,
    groups: d.pairs.length,
    changed: n,
    losses,
    gains,
    successLower,
    lossUpper,
    savings,
    intervals,
    blockers,
    baseline,
    candidate,
    local: metrics('local'),
    cloud: metrics('cloud'),
  }
}
