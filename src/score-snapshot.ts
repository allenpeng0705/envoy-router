import { capabilityFamily, type Deployment, type Task } from './plan.ts'
import { scoreInputs, scoringVersion } from './scoring.ts'

// Version the complete input dictionary independently of the routing policy.
export const schema = 'envoy-score-v1'
const families = [
  'extraction',
  'math',
  'reasoning',
  'text',
  'coding',
  'code_review',
  'redaction',
  'retrieval',
  'transform',
  'instruction',
  'triage',
  'continuity',
  'tool',
]
type RequestFeatures = Readonly<{
  family: string
  difficulty: number
  need: string
  checked: boolean
  tools: boolean
  short: boolean
  inputBand: number
  outputBand: number
  turnBand: number
}>
type CandidateFeatures = Readonly<{
  id: number
  kind: 'local' | 'cloud'
  quality: number | null
  lower: number | null
  etaSeconds: number | null
  queueSeconds: number | null
  costMicrodollars: number | null
  samples: number | null
  outages: number | null
  retryable: number | null
  support: number | null
}>
export type Features = Readonly<{
  schema: string
  rules: string
  request: RequestFeatures
  candidates: readonly CandidateFeatures[]
}>
type Score = { id: number; effective: number; latency: number }
export interface Scorer {
  readonly schema: string
  score(features: Features): readonly Score[]
}
export type Snapshot = {
  input: Features
  excluded: number
  choice: { primary: number; recovery?: number }
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Incompatible score snapshot')
}
const unit = (x: number) => Number.isFinite(x) && x >= 0 && x <= 1
const count = (x: number) => Number.isSafeInteger(x) && x >= 0
const duration = (x: number) => Number.isFinite(x) && x >= 0
function fields(value: object, keys: string[]) {
  check(
    value &&
      typeof value === 'object' &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => Object.hasOwn(value, k)),
  )
}
function freeze(input: Features) {
  fields(input, ['schema', 'rules', 'request', 'candidates'])
  check(input.schema === schema && input.rules === scoringVersion)
  const q = input.request
  fields(q, [
    'family',
    'difficulty',
    'need',
    'checked',
    'tools',
    'short',
    'inputBand',
    'outputBand',
    'turnBand',
  ])
  check(
    families.includes(q.family) &&
      [1, 2, 3].includes(q.difficulty) &&
      ['cheap', 'standard', 'hard'].includes(q.need),
  )
  check([q.checked, q.tools, q.short].every((x) => typeof x === 'boolean'))
  check([q.inputBand, q.outputBand, q.turnBand].every((x) => count(x) && x <= 3))
  check(
    Array.isArray(input.candidates) &&
      input.candidates.length > 0 &&
      input.candidates.length <= 64 &&
      Object.keys(input.candidates).length === input.candidates.length,
  )
  for (const [id, c] of input.candidates.entries()) {
    fields(c, [
      'id',
      'kind',
      'quality',
      'lower',
      'etaSeconds',
      'queueSeconds',
      'costMicrodollars',
      'samples',
      'outages',
      'retryable',
      'support',
    ])
    check(c.id === id && ['local', 'cloud'].includes(c.kind))
    check([c.quality, c.lower].every((x) => x === null || unit(x)))
    check([c.etaSeconds, c.queueSeconds].every((x) => x === null || duration(x)))
    check(
      [c.samples, c.outages, c.retryable, c.costMicrodollars, c.support].every(
        (x) => x === null || count(x),
      ),
    )
    check(
      c.samples === null
        ? c.outages === null && c.retryable === null
        : c.outages !== null &&
            c.retryable !== null &&
            c.outages <= c.retryable &&
            c.retryable <= c.samples,
    )
    Object.freeze(c)
  }
  Object.freeze(input.candidates)
  Object.freeze(q)
  return Object.freeze(input)
}

// Optional scorers run offline. They never see the actual choice or attempt labels.
export function replayScores(raw: Features, scorer?: Scorer) {
  const input = freeze(structuredClone(raw))
  if (scorer) {
    try {
      check(scorer.schema === schema)
      const results = scorer.score(input)
      check(Array.isArray(results) && results.length === input.candidates.length)
      const byId = new Map<number, Score>()
      for (const result of results) {
        fields(result, ['id', 'effective', 'latency'])
        const { id, effective, latency } = result
        check(count(id) && id < results.length && !byId.has(id) && unit(effective) && unit(latency))
        byId.set(id, { id, effective, latency })
      }
      check(byId.size === input.candidates.length)
      return { source: 'shadow', scores: input.candidates.map((c) => byId.get(c.id)!) }
    } catch {
      // Ignore incompatible or failed optional scorers. Do not retain error text.
    }
  }
  return {
    source: 'rules',
    scores: input.candidates.map((c) => {
      const failures = input.request.checked ? c.outages : c.retryable
      const { effective, latency } = scoreInputs(
        c.quality ?? 0.5,
        c.etaSeconds,
        c.samples ?? 0,
        failures ?? 0,
      )
      return { id: c.id, effective, latency }
    }),
  }
}
const band = (n: number, a: number, b: number, c: number) => (n <= a ? 0 : n <= b ? 1 : n <= c ? 2 : 3)

// Opt-in, in-memory test capture. No writer, client endpoint or model access.
export class ScoreBuffer {
  private rows: Snapshot[] = []
  private limit: number
  dropped = 0
  constructor(limit: number) {
    check(count(limit) && limit > 0 && limit <= 10000)
    this.limit = limit
  }
  drain() {
    const rows = this.rows
    this.rows = []
    return rows
  }
  capture(
    task: Task,
    turns: number,
    tools: boolean,
    models: Deployment[],
    total: number,
    first: Deployment,
    second?: Deployment,
  ) {
    try {
      check(
        this.rows.length < this.limit && models.length <= 64 && count(total) && total >= models.length,
      )
      const index = (m: Deployment) => {
        const matches = models.flatMap((v, i) =>
          v.kind === m.kind &&
          v.origin === m.origin &&
          v.model === m.model &&
          v.account === m.account &&
          v.fingerprint === m.fingerprint
            ? [i]
            : [],
        )
        check(matches.length === 1)
        return matches[0]
      }
      const primary = index(first)
      const recovery = second ? index(second) : undefined
      check(primary !== recovery)
      const request = {
        family: capabilityFamily(task),
        difficulty: task.difficulty,
        need: task.need,
        checked: !!task.check || task.due !== undefined,
        tools,
        short: task.shortAnswer,
        inputBand: band(task.tokens - 512, 256, 1024, 4096),
        outputBand: band(task.output, 16, 128, 512),
        turnBand: band(turns, 1, 3, 8),
      }
      const candidates = models.map((m, id) => ({
        id,
        kind: m.kind,
        quality: m.quality ?? null,
        lower: m.evidence?.lower ?? null,
        etaSeconds: m.eta ?? null,
        queueSeconds: m.queue ?? null,
        costMicrodollars: m.cost ?? null,
        samples: m.operations?.samples ?? null,
        outages: m.operations?.outages ?? null,
        retryable: m.operations?.retryable ?? null,
        support: m.samples ?? null,
      }))
      const input = freeze({ schema, rules: scoringVersion, request, candidates })
      this.rows.push({ input, excluded: total - models.length, choice: { primary, recovery } })
    } catch {
      this.dropped++
    }
  }
}
