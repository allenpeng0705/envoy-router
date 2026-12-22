import { checks } from './checks.ts'
import { workload, suite } from './workloads.ts'
import { digest } from './evolution.ts'
import { createHash } from 'node:crypto'
import { arch, cpus, platform, totalmem } from 'node:os'
import { bank, manifest, quickCases, type Case } from './evaluation.ts'
import type { Ledger, Probe, Measurement } from './ledger.ts'
import { reviewBand, capabilityFamily, type Deployment, type Task } from './plan.ts'

const host = [platform(), arch(), cpus()[0]?.model, totalmem()]
const hour = 3600000
const versions = new Map<string, { digest: string; family: string; level: number }>(
  manifest.cases.map((c) => [c.id, c]),
)
for (const c of workload) versions.set(c.id, { digest: digest(c), family: c.family, level: 1 })
function workloadRows(m: Deployment, ledger: Ledger) {
  return m.fingerprint
    ? ledger
        .probes(m.fingerprint, suite, Date.now() - (m.provisional ? hour : 7 * 24 * hour))
        .filter((p) => versions.get(p.id)?.digest === p.digest)
    : []
}
function hash(value: unknown) {
  return createHash('sha256')
    .update(
      JSON.stringify(value, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest('hex')
}
export function identity(m: Deployment, metadata: Record<string, unknown>) {
  const { hardware, ...settings } = metadata
  const fingerprint =
    m.kind === 'local'
      ? hash(['local-v2', m.origin, m.model, m.context, hardware ?? host, settings])
      : hash([
          m.kind,
          m.origin,
          m.model,
          m.context,
          host,
          Object.keys(metadata)
            .sort()
            .map((k) => [k, metadata[k]]),
        ])
  const scoped = m.account ? hash(['account-v1', fingerprint, m.account]) : fingerprint
  const contract = m.maxOutput === undefined ? scoped : hash(['output-v1', scoped, m.maxOutput])
  return { fingerprint: contract, provisional: !metadata.revision && !metadata.override }
}

// Bind only live discoveries. A cached URL alone cannot validate a model revision.
export function restoreDeployment(m: Deployment, metadata: Record<string, unknown>, ledger: Ledger) {
  const previous = m.fingerprint
  m.revision =
    typeof metadata.override === 'string'
      ? metadata.override
      : typeof metadata.revision === 'string'
        ? metadata.revision
        : undefined
  const { hardware, ...settings } = metadata
  Object.assign(m, identity(m, metadata))
  if (previous === m.fingerprint && m.cache) return
  m.cache = undefined
  if (m.kind !== 'local' || typeof hardware !== 'string') return
  const change = ledger.bindDeployment(
    hash([m.origin, m.model]),
    m.fingerprint!,
    hardware,
    hash([m.model, m.context, settings, ...(m.maxOutput === undefined ? [] : [m.maxOutput])]),
  )
  const restored = fresh(m, ledger).filter((r) => r.outcome === 'pass' || r.outcome === 'fail').length
  m.cache = { change, restored, loadedAt: Date.now() }
}

export function fresh(m: Deployment, ledger: Ledger) {
  if (!m.fingerprint) return []
  const since = Date.now() - (m.provisional ? hour : 7 * 24 * hour)
  return ledger
    .probes(m.fingerprint, manifest.suite, since)
    .filter(
      (p) =>
        versions.get(p.id)?.digest === p.digest &&
        (p.outcome !== 'error' || Date.now() - p.updated < 60000),
    )
}

// Incomplete beta via continued fraction and log-gamma. Quantiles use
// bisection on the bounded probability domain, including one-sided evidence.
function logGamma(z: number): number {
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z)
  const coeff = [
    676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406, 12.507343278686905,
    -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7,
  ]
  let sum = 0.9999999999998099
  for (let i = 0; i < coeff.length; i++) sum += coeff[i] / (z + i)
  const t = z + 6.5
  return 0.5 * Math.log(2 * Math.PI) + (z - 0.5) * Math.log(t) - t + Math.log(sum)
}
function betaCDF(x: number, a: number, b: number, logScale: number): number {
  if (x <= 0 || x >= 1) return x
  if (x > (a + 1) / (a + b + 2)) return 1 - betaCDFLeft(1 - x, b, a, logScale)
  return betaCDFLeft(x, a, b, logScale)
}
function betaCDFLeft(x: number, a: number, b: number, scale: number) {
  const safe = (n: number) => (Math.abs(n) < 1e-100 ? 1e-100 : n)
  let c = 1,
    d = 1 / safe(1 - ((a + b) * x) / (a + 1)),
    f = d
  for (let i = 1; i <= 256; i++) {
    const k = 2 * i
    const even = (i * (b - i) * x) / ((a + k - 1) * (a + k))
    const odd = (-(a + i) * (a + b + i) * x) / ((a + k) * (a + k + 1))
    for (const term of [even, odd]) {
      d = 1 / safe(1 + term * d)
      c = safe(1 + term / c)
      f *= c * d
    }
    if (Math.abs(c * d - 1) < 1e-12) break
  }
  return (Math.exp(scale + a * Math.log(x) + b * Math.log1p(-x)) * f) / a
}
export function posterior(prior: number | undefined, passes: number, failures: number) {
  const weight = prior === undefined ? 2 : 5
  const base = Math.min(0.999, Math.max(0.001, prior ?? 0.5))
  const a = passes + weight * base,
    b = failures + weight * (1 - base)
  const scale = logGamma(a + b) - logGamma(a) - logGamma(b)
  function quantile(p: number) {
    let lo = 0,
      hi = 1
    for (let i = 0; i < 44; i++) {
      const mid = (lo + hi) / 2
      if (betaCDF(mid, a, b, scale) < p) lo = mid
      else hi = mid
    }
    return (lo + hi) / 2
  }
  return { quality: a / (a + b), lower: quantile(0.1), upper: quantile(0.9) }
}
export function selectNext(
  done: Probe[],
  mode: 'quick' | 'full',
  target?: string,
  level = 1,
): Case | undefined {
  const seen = new Set(done.map((c) => c.id))
  // Establish one useful band before spreading the remaining work across families.
  if (mode === 'full' && (target || done.length < 3)) {
    const focus = target ?? 'triage'
    const candidates = bank.filter(
      (c) => c.family === focus && c.level === level && c.family !== 'coding',
    )
    const count =
      focus === 'code_review' ? 9 : candidates.every((c) => c.id.startsWith('screen-')) ? 3 : 5
    // A small band can still supply useful measurements. Scheduling it does
    // not lower the planner's evidence requirements.
    if (candidates.filter((c) => seen.has(c.id)).length < Math.min(candidates.length, count))
      return candidates.find((c) => !seen.has(c.id))
  }
  const quick = quickCases.find((c) => !seen.has(c.id))
  if (quick || mode === 'quick') return quick
  const score = (c: Case) => {
    const family = done.filter((r) => versions.get(r.id)?.family === c.family)
    const last = versions.get(family.at(-1)?.id ?? '')
    const adjacent = Math.abs((last?.level ?? 2) - c.level) === 1
    return (
      (target === c.family ? 100 : 0) +
      family.filter((r) => r.outcome === 'fail').length * 3 -
      family.length +
      (adjacent ? 1 : 0)
    )
  }
  return bank
    .filter((c) => c.family !== 'coding' && !seen.has(c.id))
    .sort((a, b) => score(b) - score(a))[0]
}
function evidence(
  m: Deployment,
  ledger: Ledger,
  rows: Probe[],
  family: string,
  level: number,
  production: boolean,
  aggregate = false,
  bucket = 'due-v1',
) {
  // The suite measures unconstrained text. A schema changes the generation
  // contract, so use verified production outcomes for constrained invoices.
  const relevant =
    production && m.structured && bucket === 'due-v1'
      ? []
      : rows.filter((r) => versions.get(r.id)?.family === family && ['pass', 'fail'].includes(r.outcome))
  const band = relevant.filter((r) => versions.get(r.id)?.level === level)
  const sample = band
  const early =
    !rows.some((r) => r.outcome === 'error' && versions.get(r.id)?.family === family) &&
    band.length >= 3 &&
    band.length < 5 &&
    band.every((r) => r.id.startsWith('screen-') && r.outcome === 'pass' && r.ms > 0 && r.ms <= 1500)
  const verified =
    production && m.fingerprint
      ? ledger.evidence(
          m.fingerprint,
          bucket,
          m.provisional ? Date.now() - hour : 0,
          aggregate ? undefined : level,
        )
      : { samples: 0, passes: 0 }
  const prior = sample.length
    ? (sample.filter((r) => r.outcome === 'pass').length + 1) / (sample.length + 2)
    : m.quality
  return {
    prior,
    ...posterior(prior, verified.passes, verified.samples - verified.passes),
    early,
    production: verified.samples,
    verifiedPasses: verified.passes,
    benchmark: sample.length,
    source: band.length ? 'band' : 'default',
  }
}
function nonnegative(x: unknown): number | undefined {
  return typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : undefined
}
export function measure(result: any, ms: number): Measurement {
  const outputTokens = nonnegative(result?.usage?.completion_tokens)
  const loadMs = nonnegative(result?.timings?.load_ms)
  const promptMs = nonnegative(result?.timings?.prompt_ms)
  const rate =
    nonnegative(result?.timings?.predicted_per_second) ||
    (outputTokens && ms > 0 ? (1000 * outputTokens) / ms : undefined)
  return { ms, outputTokens, rate, promptMs, loadMs }
}
function median(values: (number | undefined)[]) {
  const sorted = values.filter((x): x is number => x !== undefined).sort((a, b) => a - b)
  if (!sorted.length) return
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
function timing(m: Deployment, ledger: Ledger, rows: Probe[], shortFamily?: string) {
  const live = m.fingerprint ? ledger.recent(m.fingerprint, Date.now() - hour) : []
  const warm = rows.filter((r) => r.phase === 'warm' && ['pass', 'fail'].includes(r.outcome))
  const background = warm.length ? warm : rows.filter((r) => ['pass', 'fail'].includes(r.outcome))
  const shortLive = shortFamily ? live.filter((r) => r.shortFamily && r.ms > 0) : []
  const same = shortLive.filter((r) => r.shortFamily === shortFamily)
  let matching = shortFamily
    ? background.filter((r) => versions.get(r.id)?.family === shortFamily && r.ms > 0)
    : []
  if (shortFamily && matching.length < 3)
    matching = rows.filter(
      (r) =>
        versions.get(r.id)?.family === shortFamily && ['pass', 'fail'].includes(r.outcome) && r.ms > 0,
    )
  // Back sparse family observations with independent warm samples.
  // Avoid averaging a single stall with one typical request.
  const enough = same.length >= 3
  const useProbes = !enough && matching.length >= 3
  const foreground = enough || useProbes ? same : shortLive
  const fromLive = foreground.length >= (shortFamily === 'extraction' ? 2 : 1)
  // Give the probe median one vote as real timings arrive. An isolated stall
  // is handled by the tail allowance below, not the typical service time.
  let shortMs: number | undefined
  if (useProbes) {
    const reference = median(matching.map((r) => r.ms))!
    const normal = fromLive ? foreground.filter((r) => r.ms <= 2 * reference) : []
    shortMs = (reference + normal.reduce((total, r) => total + r.ms, 0)) / (1 + normal.length)
  } else if (fromLive) shortMs = median(foreground.map((r) => r.ms))
  else if (shortFamily && background.length >= 3) shortMs = median(background.map((r) => r.ms))
  // Report typical wall time. Reserve bounded headroom for repeated tail
  // delays in planning, without letting a single outlier dominate the estimate.
  const recentShort = (enough || useProbes ? same : shortLive).slice(0, 12)
  const delayed = shortMs === undefined ? [] : recentShort.filter((r) => r.ms > 2 * shortMs)
  const headroomMs =
    shortMs !== undefined && delayed.length >= 2
      ? Math.min(
          shortMs,
          ((median(delayed.map((r) => r.ms))! - shortMs) * delayed.length) / recentShort.length,
        )
      : 0
  const liveRate = median(live.map((r) => r.rate))
  const rate = liveRate ?? median(background.map((r) => r.rate))
  return {
    headroomMs,
    shortMs,
    fromLive,
    live: live.length,
    firstProbeMs: rows.find((r) => r.phase === 'first')?.ms,
    rate,
    liveRate,
    foregroundMs: median(live.map((r) => r.ms)),
    idleMs: median(background.map((r) => r.ms)),
    promptMs: median([...live, ...background].map((r) => r.promptMs)),
    loadMs: median(rows.map((r) => r.loadMs)),
  }
}

export function predict(m: Deployment, task: Task, ledger: Ledger, allowReview = true): Deployment {
  if (!m.fingerprint) return m
  const rows = fresh(m, ledger)
  const family = capabilityFamily(task)
  const bounded = task.family !== 'code_review' || task.shortAnswer
  const extra = workloadRows(m, ledger).filter((p) => versions.get(p.id)?.family === family)
  let info = evidence(
    m,
    ledger,
    bounded ? [...rows, ...extra] : [],
    family,
    task.difficulty,
    task.due !== undefined || !!task.check,
    false,
    task.check?.key,
  )
  const band = allowReview ? reviewBand(task) : undefined
  let easierFailure = false
  if (band) {
    const since = Date.now() - (m.provisional ? hour : 7 * 24 * hour)
    const history = ledger.reviewed(m.fingerprint, band, task.family, task.difficulty, task.need, since)
    if (history.samples >= 20) {
      const estimate = posterior(
        info.benchmark ? info.quality : m.quality,
        history.passes,
        history.samples - history.passes,
      )
      info = {
        ...info,
        ...estimate,
        prior: info.benchmark ? info.quality : m.quality,
        source: 'reviewed',
        early: false,
        production: history.samples,
        verifiedPasses: history.passes,
      }
    } else if (!info.benchmark && task.family === 'math' && task.difficulty > 1) {
      const easier = ledger.reviewed(m.fingerprint, band, task.family, 1, 'cheap', since)
      easierFailure =
        easier.samples >= 20 &&
        posterior(m.quality, easier.passes, easier.samples - easier.passes).upper < 0.5
    }
  }
  const { prior, ...fit } = info
  const stats = timing(m, ledger, rows, task.shortAnswer ? family : undefined)
  const inferred = stats.rate
    ? { rate: stats.rate, queue: 0, prompt: (stats.promptMs ?? 0) / 1000, load: 0, overhead: 0 }
    : undefined
  const speed = m.timing ?? inferred
  const operations = ledger.operations(m.fingerprint, task.family, task.difficulty, task.need)
  const observed = !m.timing && !task.shortAnswer ? operations.medianSeconds : undefined
  const duration =
    m.eta ??
    observed ??
    (!m.timing && stats.shortMs !== undefined
      ? (stats.shortMs + stats.headroomMs) / 1000
      : speed
        ? speed.load + speed.prompt + speed.queue + speed.overhead + task.output / speed.rate
        : NaN)
  const eta = Number.isFinite(duration) ? duration + (m.queue ?? 0) : undefined
  const timingSource =
    m.eta !== undefined || m.timing
      ? 'configured'
      : observed !== undefined
        ? 'foreground'
        : stats.shortMs !== undefined
          ? stats.fromLive
            ? 'foreground'
            : 'probe'
          : stats.liveRate
            ? 'foreground'
            : stats.rate
              ? 'probe'
              : 'provisional'
  return {
    ...m,
    eta,
    timingSource,
    recovery: ledger.recovery(
      m.fingerprint,
      task.family,
      task.difficulty,
      task.check?.key ?? (task.due === undefined ? null : 'due-v1'),
    ),
    operations,
    observedRate: stats.rate,
    ...(easierFailure ? { easierFailure } : {}),
    ...(info.production || info.benchmark
      ? {
          quality: info.quality,
          samples: info.production + info.benchmark,
          evidence: fit,
          fitPrior: prior,
        }
      : {}),
  }
}

export function profile(m: Deployment, ledger: Ledger) {
  const rows = fresh(m, ledger)
  const counts = { pass: 0, fail: 0, error: 0, unsupported: 0, pending: 0 }
  const cases = manifest.cases.map((c) => {
    const r = rows.find((p) => p.id === c.id)
    const outcome = r?.outcome ?? (c.family === 'coding' ? 'unsupported' : 'pending')
    counts[outcome as keyof typeof counts]++
    return {
      id: c.id,
      validator: c.validator,
      outcome,
      ...(outcome === 'unsupported' ? { reason: 'isolated-code runner unavailable' } : {}),
      ...r,
    }
  })
  const measured = workloadRows(m, ledger)
  const scores = [...new Set([...bank, ...workload].map((c) => c.family))].flatMap((family) =>
    [1, 2, 3].map((level) => ({
      family,
      level,
      ...evidence(m, ledger, [...rows, ...measured], family, level, false),
    })),
  )
  return {
    cache: m.cache,
    fingerprint: m.fingerprint,
    provisional: m.provisional,
    suite: manifest.suite,
    counts,
    workload: measured,
    cases,
    scores,
    checked: Object.entries(checks).map(([key, c]) => ({
      key,
      ...evidence(m, ledger, rows, c.family, 1, true, false, key),
    })),
    invoice: evidence(m, ledger, rows, 'extraction', 2, true, true),
    invoiceBands: [1, 2, 3].map((level) => ({
      level,
      ...evidence(m, ledger, rows, 'extraction', level, true),
    })),
    timing: timing(m, ledger, rows),
  }
}
