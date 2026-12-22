import type { DatabaseSync } from 'node:sqlite'
import { checks, type Check } from './checks.ts'
import { gates } from './gates.ts'
import { digest } from './evolution.ts'
import {
  analyze,
  plan,
  type Deployment,
  type Policy,
  type Route,
  type Task,
  type Outcome,
} from './plan.ts'

type Result = { outcome: string; ms: number }
type Pair = { id: number; at: number; local: Result; remote: Result }
type Scope = { local: string; remote: string; localCost: number; remoteCost: number }
export type Replay = Scope & { template: string; quality: number; pairs: Pair[] }
type Template = 'invoice-v1' | Check
type Predictor = Scope & { probability: number; template?: Template }
function replayTemplate(value: string): Template | undefined {
  if (value === 'audit-subtotal-v1') return 'invoice-v1'
  return (Object.keys(checks) as Check[]).find((key) => value === 'audit-' + key)
}
type Trial = { correct: number; cost: number; ms: number; retry: number; localMs: number }
function metrics(rows: Trial[]) {
  const n = rows.length
  const correct = rows.reduce((s, x) => s + x.correct, 0)
  const cost = rows.reduce((s, x) => s + x.cost, 0)
  const times = rows.map((r) => r.ms).sort((a, b) => a - b)
  return {
    submitted: n,
    correct,
    coverage: 1,
    unknown: 0,
    falseAccepts: 0,
    cost,
    costPerCorrect: correct ? cost / correct : null,
    correctOnTime: rows.filter((r) => r.correct && r.ms <= gates.maxLatencyMs).length / n,
    p50: times[Math.ceil(n * 0.5) - 1],
    p95: times[Math.ceil(n * 0.95) - 1],
    retryRate: rows.reduce((s, x) => s + x.retry, 0) / n,
    localMs: rows.reduce((s, x) => s + x.localMs, 0),
  }
}
type Report = {
  version: string
  reason: string
  training: number
  family: string
  workload: string
  baseline?: ReturnType<typeof metrics>
  candidate?: ReturnType<typeof metrics>
  qualityLower?: number
  savingsMargin?: number
  prediction?: number
  observed?: number
  brier?: number
  overheadMs?: number
}
function predict(model: Predictor, models: Deployment[], task: Task, policy: Policy, base: Route) {
  // The predictor can only prefer an already legal local-first plan.
  if (
    (model.template && model.template !== 'invoice-v1'
      ? task.check?.key !== model.template
      : task.due === undefined || task.difficulty !== 2) ||
    policy.affinity ||
    policy.localOnly ||
    policy.noRetry ||
    models.some((m) => m.subscription) ||
    base.first.kind !== 'cloud'
  )
    return base
  const m = models.find((m) => m.kind === 'local' && m.fingerprint === model.local)
  if (
    !m ||
    m.provisional ||
    base.first.provisional ||
    m.fingerprint !== model.local ||
    base.first.fingerprint !== model.remote ||
    m.cost !== model.localCost ||
    base.first.cost !== model.remoteCost
  )
    return base
  if (model.localCost + (1 - model.probability) * model.remoteCost >= model.remoteCost) return base
  const local = plan(models, task, { ...policy, affinity: model.local })
  if (local?.first.fingerprint !== model.local || local.second?.fingerprint !== model.remote) return base
  return { ...local, expected: Math.round(model.localCost + (1 - model.probability) * model.remoteCost) }
}
function trial(r: Route, p: Pair, overhead: number): Trial {
  const local = r.first.kind === 'local'
  const first = local ? p.local : p.remote
  const retry = !!r.second && first.outcome === 'invalid'
  return {
    correct: Number((retry ? p.remote : first).outcome === 'verified'),
    cost: r.first.cost! + (retry ? r.second!.cost! : 0),
    ms: first.ms + (retry ? p.remote.ms : 0) + overhead,
    localMs: local ? first.ms : 0,
    retry: Number(retry),
  }
}

function compare(data: Replay, model: Predictor, report: Report) {
  const n = data.pairs.length
  const task = analyze([
    {
      role: 'user',
      content:
        model.template && model.template !== 'invoice-v1'
          ? checks[model.template].sample
          : 'Return JSON with the single numeric key due. Subtotal: 41 Amount due: 47',
    },
  ])
  const models: Deployment[] = [
    {
      kind: 'local',
      model: 'l',
      origin: '',
      fingerprint: model.local,
      cost: model.localCost,
      quality: data.quality,
    },
    {
      kind: 'cloud',
      model: 'r',
      origin: '',
      fingerprint: model.remote,
      cost: model.remoteCost,
      quality: 0.95,
    },
  ]
  const base = plan(models, task, {})!
  const a: Trial[] = [],
    b: Trial[] = []
  let overhead = 0
  for (const p of data.pairs) {
    const start = performance.now()
    const candidate = predict(model, models, task, {}, base)
    const elapsed = performance.now() - start
    overhead += elapsed
    a.push(trial(base, p, 0))
    b.push(trial(candidate, p, elapsed))
  }
  report.overheadMs = overhead
  report.baseline = metrics(a)
  report.candidate = metrics(b)
  report.prediction = model.probability
  report.observed = data.pairs.filter((p) => p.local.outcome === 'verified').length / n
  report.brier =
    data.pairs.reduce(
      (s, p) => s + (Number(p.local.outcome === 'verified') - model.probability) ** 2,
      0,
    ) / n
  // A one-sided bound on all failures also bounds paired losses. For
  // zero failures use the exact binomial limit, otherwise Hoeffding.
  const radius = Math.sqrt(Math.log(1 / gates.alpha) / (2 * n))
  const failure = 1 - report.candidate.correct / n
  const upper = failure === 0 ? 1 - gates.alpha ** (1 / n) : Math.min(1, failure + radius)
  report.qualityLower = -upper
  // Pairwise margin implies savings per correct completion when the
  // quality lower bound holds, even if the baseline is always correct.
  const factor = (1 - gates.minSavings) * gates.minQuality
  const maxCost = model.localCost + model.remoteCost
  report.savingsMargin =
    a.reduce((s, r, i) => s + factor * r.cost - b[i].cost, 0) / n - (1 + factor) * maxCost * radius
  if (upper > gates.maxQualityLoss || 1 - upper < gates.minQuality) return 'quality'
  if (report.candidate.p95 > gates.maxLatencyMs) return 'latency'
  if (report.savingsMargin <= 0 || !report.baseline.correct) return 'savings'
  return 'passed'
}

const fingerprint = (s: string) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
function validPair(p: Pair, index: number) {
  return (
    p?.id === index &&
    Number.isSafeInteger(p.at) &&
    p.at > 0 &&
    p.at <= Date.now() &&
    [p.local, p.remote].every(
      (r) =>
        r &&
        ['verified', 'invalid', 'declined'].includes(r.outcome) &&
        Number.isSafeInteger(r.ms) &&
        r.ms >= 0 &&
        Object.keys(r).length === 2,
    ) &&
    Object.keys(p).length === 4
  )
}
export class Learning {
  private db: DatabaseSync
  constructor(db: DatabaseSync) {
    this.db = db
  }
  private training(fp: string, before: number, template: Template) {
    const row = this.db
      .prepare(
        `SELECT count(*) n,coalesce(sum(outcome='verified'),0) passes FROM
 (SELECT a.outcome FROM attempts a JOIN requests r ON a.id=r.id
 WHERE fingerprint=? AND a.kind='local' AND a.bucket=? AND a.ordinal=1
 AND a.outcome IN ('verified','invalid') AND a.recorded<? AND r.state IN ('ok','failed')
 AND coalesce(json_extract(decision,'$.billing'),'standard')='standard'
 AND json_extract(decision,'$.template')=? AND json_extract(decision,'$.difficulty')=?
 ORDER BY a.recorded DESC,a.rowid DESC LIMIT 200)`,
      )
      .get(
        fp,
        template === 'invoice-v1' ? 'due-v1' : template,
        before,
        template,
        template === 'invoice-v1' ? 2 : 1,
      )!
    const n = Number(row.n)
    return { n, probability: (Number(row.passes) + 1) / (n + 2) }
  }
  status() {
    const row = this.db.prepare('SELECT version FROM policies WHERE active=1').get()
    const latest = this.db.prepare('SELECT report FROM policies ORDER BY rowid DESC LIMIT 1').get()
    return {
      activeByTemplate: this.db
        .prepare(
          "SELECT coalesce(json_extract(parameters,'$.template'),'invoice-v1') AS template,version FROM policies WHERE active=1 ORDER BY template",
        )
        .all(),
      active: row ? String(row.version) : 'baseline',
      last: latest ? (JSON.parse(String(latest.report)) as Report) : undefined,
      gates,
    }
  }
  evaluate(data: Replay): Report {
    if (
      !data ||
      !fingerprint(data.local) ||
      !fingerprint(data.remote) ||
      data.local === data.remote ||
      !Array.isArray(data.pairs) ||
      data.pairs.length > gates.maxPairs ||
      !Number.isFinite(data.quality) ||
      data.quality < 0 ||
      data.quality > 1 ||
      ![data.localCost, data.remoteCost, data.localCost + data.remoteCost].every(
        (c) => Number.isSafeInteger(c) && c >= 0,
      )
    )
      throw Error('Invalid replay')
    const workload = digest(data, true)
    const version = digest([gates, workload])
    const existing = this.db.prepare('SELECT report FROM policies WHERE version=?').get(version)
    if (existing) return JSON.parse(String(existing.report))
    const template = replayTemplate(data.template)
    const valid = Object.keys(data).length === 7 && !!template && data.pairs.every(validPair)
    const train = this.training(
      data.local,
      valid && data.pairs.length ? Math.min(...data.pairs.map((x) => x.at)) : 0,
      template ?? 'invoice-v1',
    )
    const model = {
      template,
      local: data.local,
      remote: data.remote,
      localCost: data.localCost,
      remoteCost: data.remoteCost,
      probability: train.probability,
    }
    const report: Report = {
      version,
      workload,
      reason: '',
      training: train.n,
      family: template && template !== 'invoice-v1' ? checks[template].family : 'invoice/subtotal',
    }
    report.reason = !valid
      ? 'incomplete or overlapping holdout'
      : train.n < gates.minTrain
        ? 'insufficient training'
        : data.pairs.length < gates.minPairs
          ? 'insufficient pairs'
          : compare(data, model, report)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (
        report.reason === 'passed' &&
        this.status().activeByTemplate.some((row) => row.template === template)
      )
        report.reason = 'already active'
      this.db
        .prepare('INSERT INTO policies(version,parameters,report,active) VALUES(?,?,?,?)')
        .run(version, JSON.stringify(model), JSON.stringify(report), Number(report.reason === 'passed'))
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
    return report
  }
  choose(models: Deployment[], task: Task, policy: Policy, base: Route) {
    // The old paired model optimizes per-call expense. Included accounts use
    // observed quality, availability and time instead of synthetic savings.
    if (models.some((m) => m.subscription)) return { route: base, version: 'baseline' }
    const template = task.check?.key ?? 'invoice-v1'
    const active = this.db
      .prepare(
        "SELECT version,parameters FROM policies WHERE active=1 AND coalesce(json_extract(parameters,'$.template'),'invoice-v1')=?",
      )
      .get(template)
    if (active) {
      const route = predict(JSON.parse(String(active.parameters)), models, task, policy, base)
      if (route !== base) return { route, version: String(active.version), shadow: base.first.kind }
    }
    const ordered = [...models].sort((a, b) => (a.fingerprint ?? '').localeCompare(b.fingerprint ?? ''))
    const l = base.first.kind === 'local' ? base.first : ordered.find((m) => m.kind === 'local'),
      r = base.first.kind === 'cloud' ? base.first : ordered.find((m) => m.kind === 'cloud')
    if (l?.fingerprint && r?.fingerprint && l.cost !== undefined && r.cost !== undefined) {
      const t = this.training(l.fingerprint, Date.now() + 1, template)
      if (t.n >= gates.minTrain) {
        const shadow = predict(
          {
            template,
            local: l.fingerprint,
            remote: r.fingerprint,
            localCost: l.cost,
            remoteCost: r.cost,
            probability: t.probability,
          },
          models,
          task,
          policy,
          base,
        )
        return { route: base, version: 'baseline', shadow: shadow.first.kind }
      }
    }
    return { route: base, version: 'baseline' }
  }
  reset() {
    this.db.exec(
      "UPDATE policies SET active=0,report=json_set(report,'$.reason','operator rollback') WHERE active=1",
    )
  }
  observe(version: string, outcome: Outcome | 'privacy' | 'budget') {
    if (version === 'baseline' || outcome === 'cancelled' || outcome === 'unknown') return
    const hard = outcome === 'privacy' || outcome === 'budget'
    const row = this.db.prepare('SELECT recent FROM policies WHERE version=? AND active=1').get(version)
    if (!row) return
    const recent = (String(row.recent) + (outcome === 'verified' ? '1' : '0')).slice(-gates.window)
    const rollback = hard || recent.split('0').length - 1 >= gates.rollbackFailures
    this.db
      .prepare(
        `UPDATE policies SET recent=?,active=?,report=CASE WHEN ? THEN json_set(report,'$.reason',?) ELSE report END WHERE version=? AND active=1`,
      )
      .run(recent, Number(!rollback), Number(rollback), hard ? outcome : 'quality regression', version)
  }
}
