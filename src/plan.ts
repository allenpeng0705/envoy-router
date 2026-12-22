import {
  assess,
  requirements,
  subscriptionScore,
  recoveryScore,
  failureProbability,
  completionTime,
} from './scoring.ts'
import { independentCheck, checks, labelOptions } from './checks.ts'
export type Strategy = 'Economy' | 'Balanced' | 'Quality'
export type Outcome = 'declined' | 'unknown' | 'verified' | 'invalid' | 'error' | 'timeout' | 'cancelled'
export type Deployment = {
  deploymentId?: string
  connectionId?: string
  resourceGroup?: string
  failureDomain?: string
  kind: 'local' | 'cloud'
  origin: string
  account?: string
  model: string
  context?: number
  maxOutput?: number
  revision?: string
  catalog?: { version: number; source: string; asOf: string; context: number }
  protocol?: 'anthropic' | 'deepseek' | 'qwen' | 'openai-compatible'
  fingerprint?: string
  cache?: { change: string; restored: number; loadedAt: number }
  provisional?: boolean
  recovery?: { samples: number; failures: number }
  operations?: {
    medianSeconds?: number
    samples: number
    outages: number
    retryable: number
    p95: Record<string, number>
  }
  easierFailure?: boolean
  fitPrior?: number
  observedRate?: number
  queue?: number
  evidence?: {
    early?: boolean
    benchmark: number
    production: number
    verifiedPasses?: number
    source: string
    lower: number
    upper: number
    quality: number
  }
  timingSource?: string
  provider?: 'openai' | 'private'
  ceiling?: number
  timing?: Omit<Timing, 'output'>
  tools?: boolean
  secondary?: boolean
  subscription?: boolean
  structured?: boolean
  cost?: number
  eta?: number
  quality?: number
  samples?: number
}
export type Policy = {
  cloudRecovery?: boolean
  disableColdTrial?: boolean
  requireVerified?: boolean
  affinity?: string
  subscriptionLimit?: number
  noRetry?: boolean
  localOnly?: boolean
  background?: boolean
  softTarget?: number
  deadline?: number
  budget?: number
}
export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } }
export type Message = { role: string; content: string; tool_calls?: ToolCall[]; tool_call_id?: string }
type Timing = {
  queue: number
  load: number
  prompt: number
  output: number
  rate: number
  overhead: number
}
export function estimate(t: Timing) {
  if (t.rate <= 0 || Object.values(t).some((v) => !Number.isFinite(v) || v < 0)) return undefined
  return t.queue + t.load + t.prompt + t.output / t.rate + t.overhead
}

// Recognize intent independently of the exact prompts in the validation bank.
const familyRules: [string, RegExp][] = [
  [
    'coding',
    /\b(?:write|build|create|generate|implement)\b[^.\n]{0,64}\b(?:function|program|script|class|algorithm)\b/i,
  ],
  [
    'reasoning',
    /\b(?:(?:is|comes) (?:before|after)|precedes|follows)\b[^?]{0,300}\b(?:which|who (?:is|comes|was|goes) (?:the )?(?:first|second|third|last))\b/i,
  ],
  ['math', /\b(?:add|subtract|divide|multiply|sum of)\s+\d+|\b\d+\s+(?:packs|groups|boxes)\s+of\s+\d+/i],
  ['redaction', /\b(?:redact|mask|anonymize)\b.{0,60}\b(?:emails?|e-mail|addresses)\b/i],
  ['triage', /\b(?:classify|route|categorize|triage)\b.{0,60}\btickets?\b/i],
  ['transform', /\b(?:convert|transform|normalize)\b.{0,60}\b(?:csv|contact|spreadsheet)\b/i],
  ['tool', /\b(?:select|choose|pick)\b.{0,45}\b(?:function|tool)\b/i],
  ['code_review', /\b(?:review|check|audit)\b.{0,30}\b(?:code|function|snippet)\b|\bcode review\b/i],
  [
    'retrieval',
    /\busing only the records\b|\b(?:find|retrieve|look up)\b.{0,80}\b(?:records|table|dataset)\b/i,
  ],
]
export function analyze(messages: Message[]) {
  const text = messages.at(-1)?.content ?? ''
  const json =
    /\b(?:extract|return|respond (?:with|in))\b[^.\n]{0,60}\bjson\b/i.test(text) || /^JSON\b/i.test(text)
  const amounts = [...text.matchAll(/\bamount due\s*:\s*\$?(\d+(?:\.\d{1,2})?)(?=\s|$|[.;](?:\s|$))/gi)]
  // Deliberately narrow: only the supported extraction template has an oracle.
  const due =
    messages.length === 1 &&
    messages[0].role === 'user' &&
    json &&
    /^return json with the single numeric key due\.\s*(?:subtotal:\s*\$?\d+(?:\.\d{1,2})?\s+)?amount due:\s*\$?\d+(?:\.\d{1,2})?$/i.test(
      text.trim(),
    ) &&
    amounts.length === 1 &&
    amounts[0][1].split('.')[0].length <= 13
      ? Number(amounts[0][1])
      : undefined
  const tokens = messages.reduce(
    (n, m) =>
      n +
      8 +
      Buffer.byteLength(m.content ?? '') +
      (m.tool_calls || m.tool_call_id ? Buffer.byteLength(JSON.stringify(m)) : 0),
    512,
  )
  const output = due !== undefined ? 16 : json ? 128 : 256
  // Only count symbolic operators inside a bounded, explicitly requested expression.
  const expression =
    /^(?:what is|compute|evaluate|calculate)\s+([\d()+*/\s-]{3,160})[?.!](?:\s|$)/i.exec(text)?.[1]
  const operators = expression && /\d/.test(expression) ? (expression.match(/[+*/-]/g)?.length ?? 0) : 0
  const specialized =
    (operators ? 'math' : undefined) ??
    familyRules.find(([, pattern]) => pattern.test(text))?.[0] ??
    (messages.length > 1 &&
    /\b(?:what is the current|latest value|last correction|updated value)\b/i.test(text)
      ? 'continuity'
      : undefined)
  const check = messages.length === 1 && messages[0].role === 'user' ? independentCheck(text) : undefined
  const family = check
    ? checks[check.key].family
    : (specialized ??
      (due !== undefined
        ? 'invoice'
        : json
          ? 'json'
          : /\b(?:calculate|arithmetic|convert|multiply)\b/i.test(text)
            ? 'math'
            : /\b(?:deduce|logic|reasoning)\b/i.test(text)
              ? 'reasoning'
              : /\b(?:uppercase|reverse|copy exactly)\b/i.test(text)
                ? 'instruction'
                : 'text'))
  const demanding =
    !check &&
    /\b(?:refactor|implement|architect|prove|research)\b|step by step|重构|架构|深入研究/i.test(text)
  // Derive the operation count from the instruction, never a benchmark ID.
  const ordering =
    family === 'reasoning' ? (text.match(/\b(?:before|after|precedes|follows)\b/gi)?.length ?? 0) : 0
  const steps =
    family === 'math'
      ? Math.max(operators, text.match(/\b(?:add|divide|multiply|subtract)\s+\d+/gi)?.length ?? 0)
      : 0
  const compound =
    !check &&
    ((family === 'instruction' && /\b(?:join|combine)\b/i.test(text)) ||
      (family === 'coding' && /\b(?:count|filter|divisible|iterate)\b/i.test(text)) ||
      (family === 'math' && /\bconvert\b.*\d+\s+\w+\s+and\s+\d+/i.test(text)) ||
      steps >= 2 ||
      ordering >= 2)
  const constrained =
    !check &&
    (steps >= 3 ||
      ordering >= 3 ||
      (family === 'instruction' && compound && /\b(?:keep|filter|remove)\b/i.test(text)) ||
      (family === 'coding' && /\b(?:shortest|longest|optimal|concurrent)\b/i.test(text)) ||
      (family === 'math' && /\b(?:packs|groups|boxes)\b.*\b(?:remove|subtract|remain)\b/i.test(text)) ||
      (family === 'reasoning' && ordering > 0 && /\bnot (?:first|last)\b/i.test(text)) ||
      (json && /\b(?:amount|total)\s+pending\b/i.test(text)))
  const difficulty =
    constrained ||
    demanding ||
    amounts.length > 1 ||
    tokens > 4096 ||
    (family === 'reasoning' &&
      /\b(?:logic puzzle|exactly one|deduce|constraints|multi-step)\b/i.test(text))
      ? 3
      : compound ||
          (!check && /subtotal|pending|estimate/i.test(text)) ||
          (family === 'continuity' && messages.length >= 7)
        ? 2
        : 1
  // Preserve output for reservation and context checks. Short-answer timing is learned separately.
  const shortAnswer =
    tokens <= 4096 &&
    (check !== undefined ||
      due !== undefined ||
      ((family === 'code_review'
        ? /\b(?:answer|choose|reply|return|respond)(?: with)? only\b[^.\n]{1,80}\bor\b/i.test(text)
        : family === 'transform'
          ? tokens <= 1024 && /\bto json\b/i.test(text)
          : [
              'math',
              'triage',
              'retrieval',
              'continuity',
              'reasoning',
              'tool',
              'redaction',
              'instruction',
            ].includes(family) && /\b(?:only|exactly)\b/i.test(text)) &&
        !/\b(?:explain|implement|essay|detailed|refactor|rewrite|step by step)\b/i.test(text)))
  const need =
    difficulty === 3 || (family === 'code_review' && !check)
      ? 'hard'
      : text.length <= 80 && messages.length === 1
        ? 'cheap'
        : 'standard'
  return {
    check,
    labels:
      messages.length === 1 && messages[0].role === 'user' ? labelOptions(text, family) : undefined,
    shortAnswer,
    need,
    json,
    due,
    tokens,
    output,
    difficulty,
    family,
    complex: amounts.length > 1 || tokens > 4096,
  }
}
export type Task = ReturnType<typeof analyze>
export function capabilityFamily({ family }: Task) {
  return family === 'invoice' || family === 'json' ? 'extraction' : family
}
// Independent downstream grades only transfer between bounded requests.
export function reviewBand(t: Task) {
  if (!t.shortAnswer || t.check || t.due !== undefined || t.complex || t.json || t.labels) return
  if (
    ['math', 'reasoning', 'retrieval', 'instruction', 'redaction', 'transform', 'triage'].includes(
      t.family,
    )
  )
    return 'bounded-v1'
}
export function validate(t: Task, text: string): Outcome {
  if (!text.trim()) return 'invalid'
  if (t.check) return t.check.expected === text.trim() ? 'verified' : 'invalid'
  if (t.labels) return t.labels.includes(text.trim()) ? 'unknown' : 'invalid'
  if (!t.json) return 'unknown'
  try {
    if (t.due !== undefined) return exactDue(text, t.due) ? 'verified' : 'invalid'
    JSON.parse(text)
    return 'unknown'
  } catch {
    return 'invalid'
  }
}

// Check the numeric token before floating-point rounding can hide extra cents.
// JSON.parse has already validated the syntax but silently merges duplicate keys.
export function exactDue(text: string, expected: number | null) {
  const value = JSON.parse(text)
  if (
    value?.due !== expected ||
    Object.keys(value).length !== 1 ||
    text.indexOf(':') !== text.lastIndexOf(':')
  )
    return false
  if (expected === null) return true
  const token = text.slice(text.indexOf(':') + 1, text.lastIndexOf('}')).trim()
  const [mantissa, exponent = '0'] = token.toLowerCase().split('e')
  const [whole, fraction = ''] = mantissa.split('.')
  const digits = (whole + fraction).replace(/^-?0*/, '')
  if (!digits) return expected === 0
  const significant = digits.replace(/0+$/, '')
  const scale = Number(exponent) - fraction.length + digits.length - significant.length
  const cents = String(Math.round(expected * 100))
  return significant === cents.replace(/0+$/, '') && scale + 2 === cents.length - significant.length
}

export type Route = {
  coldTrial?: boolean
  first: Deployment
  second?: Deployment
  strategy: Strategy
  cutoff?: number
  expected: number
  p95?: number
  reserve: number
  eta?: number
}
export const estimationGuard = 128
export const invoiceFormat = {
  type: 'json_schema',
  json_schema: {
    name: 'invoice',
    strict: true,
    schema: {
      type: 'object',
      properties: { due: { type: 'number' } },
      required: ['due'],
      additionalProperties: false,
    },
  },
} as const
export function inputTokens(m: Deployment, task: Task) {
  return (
    task.tokens -
    512 +
    (m.structured && task.due !== undefined ? Buffer.byteLength(JSON.stringify(invoiceFormat)) : 0)
  )
}
export function outputBudget(m: Deployment, task: Task) {
  if (m.protocol === 'anthropic' || m.provider === 'openai') return 512
  return (
    m.maxOutput ??
    Math.max(512, Math.min(4096, (m.context ?? 4096) - inputTokens(m, task) - estimationGuard))
  )
}
export function fitsContext(m: Deployment, task: Task) {
  const cap = outputBudget(m, task)
  const limit = m.context ?? 4096
  return (
    Number.isSafeInteger(cap) &&
    cap > 0 &&
    Number.isSafeInteger(limit) &&
    inputTokens(m, task) + cap + estimationGuard <= limit
  )
}
function distinct(a: Deployment, b: Deployment) {
  return (
    (a.kind !== b.kind || a.origin !== b.origin || a.model !== b.model || a.account !== b.account) &&
    (!a.fingerprint || a.fingerprint !== b.fingerprint)
  )
}
// Observed route time excludes the current queue. A fallback queue matters
// only on paths where the fallback is attempted.
function routeTail(first: Deployment, second?: Deployment) {
  const tail = first.operations?.p95[second?.fingerprint ?? 'direct']
  if (tail === undefined) return
  return tail + (first.queue ?? 0)
}
export function eligibleModels(models: Deployment[], task: Task, p: Policy) {
  return models
    .map((m) =>
      m.eta === undefined && m.timing
        ? { ...m, eta: estimate({ ...m.timing, output: task.output }) }
        : m,
    )
    .filter(
      (m) =>
        (!p.localOnly || m.kind === 'local') &&
        fitsContext(m, task) &&
        (p.deadline === undefined || m.eta === undefined || m.eta <= p.deadline) &&
        (p.budget === undefined || (m.cost !== undefined && (m.ceiling ?? m.cost) <= p.budget)),
    )
}
export function plan(models: Deployment[], task: Task, p: Policy): Route | undefined {
  return planEligible(eligibleModels(models, task, p), task, p)
}
// Replay starts after admission. It cannot authorize a provider call.
type ShadowScores = ReadonlyMap<Deployment, { effective: number; latency: number }>
export function planEligible(
  eligible: Deployment[],
  task: Task,
  p: Policy,
  shadow?: ShadowScores,
): Route | undefined {
  const route = selectPrimary(eligible, task, p, shadow)
  if (
    !route ||
    route.first.kind !== 'cloud' ||
    p.noRetry ||
    p.affinity ||
    p.disableColdTrial ||
    (!task.check && task.due === undefined)
  )
    return route
  // A mechanically checked recovery must not change the primary election.
  const budget = Math.min(p.deadline ?? Infinity, p.softTarget ?? Infinity)
  const primaryEta = route.first.eta ?? 0
  const timelyLimit =
    p.background || p.softTarget !== undefined ? Infinity : Math.max(primaryEta * 2, primaryEta + 5)
  const recovery = eligible
    .filter(
      (m) =>
        (m.kind === 'local' || (p.cloudRecovery && route.first.subscription && m.subscription)) &&
        distinct(m, route.first) &&
        !recoveryScore(m, task).blocked &&
        m.eta !== undefined &&
        m.eta > 0 &&
        m.eta <= timelyLimit &&
        m.cost === 0 &&
        (m.ceiling ?? 0) === 0 &&
        (m.quality ?? 0) >= 0.8 &&
        (!Number.isFinite(budget) ||
          (!!m.eta && !!route.first.eta && m.eta + route.first.eta <= budget)),
    )
    .sort(
      (a, b) =>
        Number(a.kind === 'cloud') - Number(b.kind === 'cloud') ||
        recoveryScore(b, task).value - recoveryScore(a, task).value ||
        (a.eta ?? Infinity) - (b.eta ?? Infinity) ||
        a.origin.localeCompare(b.origin) ||
        a.model.localeCompare(b.model) ||
        (a.account ?? '').localeCompare(b.account ?? ''),
    )[0]
  if (!recovery) return route
  const failure = failureProbability(route.first, task)
  return {
    ...route,
    second: recovery,
    cutoff: p.deadline === undefined ? undefined : p.deadline - recovery.eta!,
    eta: completionTime(route.first, recovery, failure),
    p95: routeTail(route.first, recovery),
  }
}
function selectPrimary(
  eligible: Deployment[],
  task: Task,
  p: Policy,
  shadow?: ShadowScores,
): Route | undefined {
  const scores = new Map(
    eligible.map((m) => [m, shadow ? { ...assess(m, task), ...shadow.get(m) } : assess(m, task)]),
  )
  const quality = (m: Deployment) => scores.get(m)!.effective
  const qualifying = eligible.filter((m) => quality(m) >= 0.9)
  const fastest = Math.min(...(qualifying.length ? qualifying : eligible).map((m) => m.eta ?? Infinity))
  const limit =
    p.background || p.softTarget !== undefined ? Infinity : Math.max(fastest * 2, fastest + 5)
  const smart = eligible.some((m) => m.subscription)
  const timely = eligible.filter((m) => (smart && m.eta === undefined) || (m.eta ?? Infinity) <= limit)
  const strongest = [...timely].sort((a, b) => quality(b) - quality(a))[0]
  if (!strongest) return
  const plans: Route[] = []
  for (const first of timely) {
    const q = quality(first)
    const strategy: Strategy =
      task.complex || (task.need === 'hard' && (!smart || !task.shortAnswer))
        ? 'Quality'
        : (task.due !== undefined || task.check) &&
            (first.evidence?.lower ?? q) >= 0.9 &&
            (first.samples ?? 0) >= 20
          ? 'Economy'
          : 'Balanced'
    if (strategy === 'Quality' && q < quality(strongest)) continue
    const alternatives =
      first.kind === 'local' && !p.noRetry
        ? eligible
            .filter(
              (m) =>
                distinct(first, m) &&
                !recoveryScore(m, task).blocked &&
                m.cost !== undefined &&
                (m.eta === undefined || m.eta <= limit) &&
                (m.kind === 'local' ? quality(m) > q : quality(m) >= q),
            )
            .sort((a, b) => Number(a.kind === 'cloud') - Number(b.kind === 'cloud'))
        : []
    const initial = first.ceiling ?? first.cost ?? 0
    const slice = (m: Deployment) => (p.deadline === undefined ? undefined : p.deadline - (m.eta ?? 0))
    const feasible = alternatives.filter((m) => {
      if (p.deadline !== undefined && (m.eta ?? 0) <= 0) return false
      const cutoff = slice(m)
      return (
        (p.budget === undefined || initial + (m.ceiling ?? m.cost!) <= p.budget) &&
        (cutoff === undefined || (cutoff > 0 && (first.eta ?? 0) <= cutoff))
      )
    })
    if (!feasible.length && alternatives.length && q < 0.9) continue
    // Prefer coverage when affordable, but rank every feasible recovery path.
    for (const retry of feasible.length ? feasible : [undefined]) {
      const reserve = initial + (retry?.ceiling ?? retry?.cost ?? 0)
      const cutoff = retry ? slice(retry) : p.deadline
      const failure = failureProbability(first, task)
      const p95 = routeTail(first, retry)
      const eta = completionTime(first, retry, failure)
      const expected =
        first.cost === undefined ? Infinity : Math.round(first.cost + failure * (retry?.cost ?? 0))
      plans.push({
        first,
        second: retry,
        strategy,
        cutoff,
        expected,
        reserve,
        p95,
        eta,
      })
    }
  }
  // Like EnvoyHome, apply a task-specific capability floor after eligibility.
  // Included calls compete on quality and time, with local ties for simple work.
  const { floor } = requirements(task)
  // Compare bounded requests with the same difficulty band. A default cloud
  // prior should not outweigh strong measurements on a timely local model.
  const demonstrated =
    task.shortAnswer &&
    !task.complex &&
    plans.some(
      ({ first: m }) =>
        m.kind === 'local' &&
        m.evidence !== undefined &&
        ((m.evidence.production >= 20 && m.evidence.lower >= floor) ||
          (m.evidence.source === 'band' &&
            (m.evidence.benchmark >= (task.need === 'hard' ? 9 : 5) ||
              (task.need !== 'hard' && m.evidence.early && m.eta !== undefined && m.eta <= 1.5)))) &&
        quality(m) >= floor &&
        m.eta !== undefined &&
        m.eta <= 5 &&
        !plans.some(
          (r) =>
            r.first.subscription &&
            r.first.eta !== undefined &&
            m.eta! > Math.max(r.first.eta * 2, r.first.eta + 1),
        ),
    )
  const score = (r: Route) => {
    const m = r.first
    return subscriptionScore(
      scores.get(m)!,
      task,
      task.need === 'cheap' || (demonstrated && !!m.subscription && !m.evidence),
    )
  }
  const qualified = smart
    ? plans.filter(({ first }) => {
        const score = scores.get(first)!
        // Use the lower bound once enough independently checked attempts exist.
        // Unmeasured candidates keep their prior and the bounded cold-trial rules.
        return (
          (first.evidence && first.evidence.production >= 20
            ? first.evidence.lower * score.availability
            : score.effective) >= floor
        )
      })
    : []
  const pool = qualified.length ? qualified : plans
  // A measured failure signal cannot override timing, affinity or eligibility.
  const caution = (m: Deployment) => Number(!!m.easierFailure || quality(m) < 0.5)
  const useCaution = pool.some((r) => r.first.easierFailure || r.first.evidence?.source === 'reviewed')
  // A missing recovery estimate must never appear as a free retry.
  // Use a planning allowance only for ranking, keeping reported ETA unknown.
  const allowance = Math.max(5, ...timely.map((m) => m.eta ?? 0))
  const estimateRoute = (r: Route) =>
    (r.p95 === undefined ? r.eta : Math.max(r.p95, r.eta ?? 0)) ??
    (r.first.eta !== undefined && r.second
      ? r.first.eta + failureProbability(r.first, task) * allowance
      : Infinity)
  const bound = p.softTarget ?? limit
  const onTime = pool.filter(
    (r) =>
      estimateRoute(r) <= bound ||
      (p.softTarget === undefined && r.first.eta === undefined && r.p95 === undefined),
  )
  const ranked = (onTime.length ? onTime : pool).sort(
    (a, b) =>
      (!onTime.length ? estimateRoute(a) - estimateRoute(b) : 0) ||
      (p.affinity
        ? Number(b.first.fingerprint === p.affinity) - Number(a.first.fingerprint === p.affinity)
        : 0) ||
      (useCaution ? caution(a.first) - caution(b.first) : 0) ||
      (smart ? score(b) - score(a) : 0) ||
      (smart ? Number(a.first.kind === 'cloud') - Number(b.first.kind === 'cloud') : 0) ||
      a.expected - b.expected ||
      (a.first.kind === 'local' && b.first.kind === 'local' && a.first.evidence && b.first.evidence
        ? quality(b.first) - quality(a.first)
        : 0) ||
      Number(!!a.first.secondary) - Number(!!b.first.secondary) ||
      (b.second ? recoveryScore(b.second, task).value : 0) -
        (a.second ? recoveryScore(a.second, task).value : 0) ||
      estimateRoute(a) - estimateRoute(b) ||
      a.first.kind.localeCompare(b.first.kind) ||
      a.first.origin.localeCompare(b.first.origin) ||
      a.first.model.localeCompare(b.first.model) ||
      (a.first.account ?? '').localeCompare(b.first.account ?? '') ||
      (a.second?.kind === 'local' ? 0 : 1) - (b.second?.kind === 'local' ? 0 : 1) ||
      (a.second?.origin ?? '').localeCompare(b.second?.origin ?? '') ||
      (a.second?.model ?? '').localeCompare(b.second?.model ?? '') ||
      (a.second?.account ?? '').localeCompare(b.second?.account ?? ''),
  )
  const best = ranked[0]
  if (task.labels && best?.first.kind === 'local' && !p.affinity) {
    const remote = ranked.find((r) => r.first.subscription)
    const m = best.first
    // Require relevant evidence even when a short request would win a cheap tie.
    if (
      remote &&
      (m.evidence?.source !== 'band' ||
        !(m.evidence.early || (m.evidence.benchmark >= 5 && quality(m) >= 0.8)) ||
        m.operations?.retryable ||
        !m.eta ||
        m.eta > 5)
    )
      return remote
  }
  // Learn from a real request only when the answer can be independently
  // checked before delivery and an included recovery is already feasible.
  if (
    !smart ||
    !best ||
    p.disableColdTrial ||
    p.affinity ||
    task.need === 'hard' ||
    !task.shortAnswer ||
    !(task.check || task.due !== undefined)
  )
    return best
  // An unknown cloud duration otherwise ties a cold local prior on cheap work.
  // Do not let that tie erase a recent timeout or failed answer.
  if (
    best.first.kind === 'local' &&
    best.first.operations?.retryable &&
    best.first.operations.samples < 5 &&
    best.second?.subscription
  ) {
    const recovery = ranked.find((r) => r.first === best.second)
    if (recovery) return recovery
  }
  const trial = ranked.find(
    ({ first, second }) =>
      first.kind === 'local' &&
      first.fingerprint &&
      !first.secondary &&
      first.cost === 0 &&
      !first.queue &&
      !first.operations?.retryable &&
      (!first.evidence
        ? !first.samples
        : first.evidence.production > 0 &&
          first.evidence.production < 5 &&
          first.evidence.verifiedPasses === first.evidence.production &&
          !first.evidence.benchmark) &&
      second?.subscription &&
      !second.evidence &&
      second.cost === 0 &&
      (best.first === first || best.first === second),
  )
  if (!trial?.second) return best
  const remote = trial.second
  const budget = Math.min(p.deadline ?? Infinity, p.softTarget ?? Infinity)
  if (Number.isFinite(budget) && !remote.eta) return best
  const cutoff = Math.min(1.5, remote.eta ?? Infinity, budget - (remote.eta ?? 0) - 0.1)
  if (cutoff < 0.25 || (trial.first.eta ?? 0) > cutoff) return best
  return { ...trial, coldTrial: true, cutoff }
}
