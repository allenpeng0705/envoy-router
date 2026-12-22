import { binomialFailureUpper } from './binomial.ts'

// Diagnostic only. Ordering is meaningful within a track and version.
export const ladderVersion = 'difficulty-v1'
export const points = Object.freeze([25, 50, 75] as const)
export type Point = (typeof points)[number]
export const tracks = Object.freeze({
  extraction: 'extraction',
  triage: 'classification',
  instruction: 'instruction',
  summary: 'summary',
  translation: 'translation',
  reasoning: 'reasoning',
  coding: 'coding',
  code_review: 'debugging',
  retrieval: 'retrieval',
  continuity: 'continuity',
  tool: 'tool',
  math: 'reasoning',
  transform: 'instruction',
  redaction: 'instruction',
} as const)
export type Track = keyof typeof tracks
export type Dimension = (typeof tracks)[Track]
export const targets: Readonly<Record<Dimension, number>> = Object.freeze({
  extraction: 0.95,
  classification: 0.95,
  instruction: 0.95,
  summary: 0.95,
  translation: 0.95,
  reasoning: 0.95,
  coding: 0.95,
  debugging: 0.95,
  retrieval: 0.95,
  continuity: 0.95,
  tool: 0.95,
})
function trackFor(family: string): Track | null {
  if (typeof family !== 'string') return null
  if (family === 'invoice') return 'extraction'
  if (family === 'classification') return 'triage'
  if (family === 'debugging') return 'code_review'
  return Object.hasOwn(tracks, family) ? (family as Track) : null
}
export function difficulty(family: string, level: number) {
  const track = trackFor(family)
  if (!track || !Number.isInteger(level) || level < 1 || level > points.length) return null
  const dimension = tracks[track]
  return {
    version: ladderVersion,
    dimension,
    track,
    target: targets[dimension],
    level,
    point: points[level - 1],
  } as const
}
export type Scope = Readonly<{
  version: typeof ladderVersion
  track: Track
  fingerprint: string
  language: string
  contextBand: string
  validator: string
}>
export type Observation = Readonly<{
  scope: Scope
  level: number
  group: string
  outcome: 'pass' | 'fail' | 'unresolved'
}>
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid or incompatible ladder evidence')
}
const id = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(v)
const fields = ['version', 'track', 'fingerprint', 'language', 'contextBand', 'validator'] as const
function sameScope(a: Scope, b: Scope) {
  return b && fields.every((key) => a[key] === b[key])
}

// Weighted pool-adjacent-violators fit, nonincreasing with difficulty.
function fit(rows: { passed: number; total: number }[]) {
  const blocks: { passed: number; total: number; length: number }[] = []
  for (const row of rows) {
    let block = { ...row, length: 1 }
    while (blocks.length) {
      const prev = blocks.at(-1)!
      if (prev.passed * block.total >= block.passed * prev.total) break
      blocks.pop()
      block = {
        passed: prev.passed + block.passed,
        total: prev.total + block.total,
        length: prev.length + block.length,
      }
    }
    blocks.push(block)
  }
  return blocks.flatMap((b) => Array<number>(b.length).fill(b.passed / b.total))
}
export const confidence = 0.95
export function estimate(scope: Scope, observations: readonly Observation[]) {
  check(
    scope &&
      scope.version === ladderVersion &&
      fields.every((k) => id(scope[k])) &&
      Object.hasOwn(tracks, scope.track),
  )
  const dimension = tracks[scope.track],
    target = targets[dimension]
  const groups = points.map(() => new Map<string, Observation['outcome']>())
  for (const row of observations) {
    check(row && sameScope(scope, row.scope) && id(row.group) && difficulty(scope.track, row.level))
    check(row.outcome === 'pass' || row.outcome === 'fail' || row.outcome === 'unresolved')
    const bucket = groups[row.level - 1]
    const previous = bucket.get(row.group)
    // Require all variants to pass. A known failure is definitive even with missing variants.
    bucket.set(
      row.group,
      previous === 'fail' || row.outcome === 'fail'
        ? 'fail'
        : previous === 'unresolved' || row.outcome === 'unresolved'
          ? 'unresolved'
          : 'pass',
    )
    check(bucket.size <= 5000)
  }
  const rows = groups.map((bucket, i) => {
    const outcomes = [...bucket.values()]
    const passed = outcomes.filter((x) => x === 'pass').length
    const unresolved = outcomes.filter((x) => x === 'unresolved').length
    const total = bucket.size - unresolved
    // Simultaneous one-sided limits across all anchors of this one curve.
    const lowerSuccess =
      total && !unresolved
        ? 1 - binomialFailureUpper(total - passed, total, (1 - confidence) / points.length)
        : null
    return { point: points[i], passed, total, unresolved, lowerSuccess }
  })
  // A hole or unresolved group censors the remaining prefix. Never bridge missing levels.
  const gap = rows.findIndex((r) => r.lowerSuccess === null)
  const rates = fit(gap < 0 ? rows : rows.slice(0, gap))
  const curve = rows.map((r, i) => ({ ...r, fitted: rates[i] ?? null }))
  let capability: Point | null = null,
    lower: Point | null = null
  for (const row of curve) {
    if (row.fitted === null || row.fitted < target) break
    capability = row.point
  }
  for (const row of curve) {
    if (
      capability === null ||
      row.point > capability ||
      row.lowerSuccess === null ||
      row.lowerSuccess < target
    )
      break
    lower = row.point
  }
  return { scope: { ...scope }, dimension, target, confidence, curve, capability, lower }
}
export type Estimate = ReturnType<typeof estimate>

// Comparable distance only. Buffer, drift, joint evidence and admission are separate policy concerns.
export function distance(request: ReturnType<typeof difficulty>, model: Estimate, expected: Scope) {
  if (
    !request ||
    !model ||
    !expected ||
    !sameScope(expected, model.scope) ||
    !Array.isArray(model.curve)
  )
    return null
  const { track, version, dimension, target, point, level } = request
  if (
    !Object.hasOwn(tracks, track) ||
    !points.includes(point) ||
    version !== ladderVersion ||
    version !== model.scope.version ||
    track !== model.scope.track ||
    dimension !== model.dimension ||
    dimension !== tracks[track] ||
    target !== targets[dimension] ||
    target !== model.target ||
    model.confidence !== confidence ||
    difficulty(track, level)?.point !== point ||
    model.lower === null ||
    model.capability === null ||
    !points.includes(model.lower) ||
    !points.includes(model.capability) ||
    model.lower > model.capability ||
    model.curve[level - 1]?.point !== point ||
    !Number.isFinite(model.curve[level - 1]?.fitted)
  )
    return null
  return {
    gap: model.capability - point,
    uncertainty: model.capability - model.lower,
    conservativeGap: model.lower - point,
  }
}
