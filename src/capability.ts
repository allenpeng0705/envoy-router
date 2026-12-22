import { intelligence } from './intelligence.ts'
import { probeReport } from './ladder-bank.ts'
import { fresh } from './profile.ts'
import { ladderVersion, tracks, type Point, type Track } from './ladder.ts'
import type { Ledger } from './ledger.ts'
import type { Deployment } from './plan.ts'
import { verifyShadow, type RequestShadow } from './request-score.ts'
import { candidateMargin, marginVersion } from './margin.ts'
import {
  productionEvidence,
  unexpectedFailure,
  validEvidence,
  type ProductionEvidence,
} from './evidence.ts'

export const compareVersion = 'capability-compare-v1'
export type Curve = Readonly<{
  source: 'probes' | 'references'
  track: Track
  language: string
  contextBand: string
  validator: string
  capability: Point | null
  lower: Point | null
}>
type Row = Readonly<{
  track: Track
  point: number
  source: Curve['source'] | null
  validator: string | null
  capability: Point | null
  lower: Point | null
  gap: number | null
  uncertainty: number | null
  conservativeGap: number | null
  status:
    | 'comparable'
    | 'exceeds'
    | 'below-bound'
    | 'insufficient-bound'
    | 'unmeasured'
    | 'missing-curve'
}>
const sources = ['probes', 'references'] as const
const bands = ['input0', 'input1', 'input2', 'input3'] as const
const id = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(v)
const point = (v: unknown): v is Point | null => v === null || v === 25 || v === 50 || v === 75
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid capability comparison')
}
function compact(
  source: Curve['source'],
  curve: {
    scope: { track: Track; language: string; contextBand: string; validator: string }
    capability: Point | null
    lower: Point | null
  },
): Curve {
  return {
    source,
    track: curve.scope.track,
    language: curve.scope.language,
    contextBand: curve.scope.contextBand,
    validator: curve.scope.validator,
    capability: curve.capability,
    lower: curve.lower,
  }
}
export function curves(m: Deployment, db: Ledger, now = Date.now()): Curve[] {
  if (!m.fingerprint) return []
  const probes = probeReport(
    m.fingerprint,
    fresh(m, db).filter((p) => p.updated <= now),
  ).curves.map((c) => compact('probes', c))
  const references = intelligence(m, db, now).curves.map((c) => compact('references', c))
  return [...probes, ...references]
}
function row(req: { track: Track; point: number }, curve?: Curve): Row {
  if (!curve)
    return {
      track: req.track,
      point: req.point,
      source: null,
      validator: null,
      capability: null,
      lower: null,
      gap: null,
      uncertainty: null,
      conservativeGap: null,
      status: 'missing-curve',
    }
  const capability = curve.capability
  const lower = curve.lower
  const status =
    capability === null
      ? 'unmeasured'
      : req.point > capability
        ? 'exceeds'
        : lower === null
          ? 'insufficient-bound'
          : req.point > lower
            ? 'below-bound'
            : 'comparable'
  return {
    track: req.track,
    point: req.point,
    source: curve.source,
    validator: curve.validator,
    capability,
    lower,
    gap: capability === null ? null : capability - req.point,
    uncertainty: capability === null || lower === null ? null : capability - lower,
    conservativeGap: lower === null ? null : lower - req.point,
    status,
  }
}
export function compareCapability(shadow: RequestShadow, measured: readonly Curve[]) {
  const clean = verifyShadow(shadow)
  if (clean.estimate.status === 'abstain' || clean.estimate.required.length !== 1)
    return {
      version: compareVersion,
      ladder: ladderVersion,
      status: 'abstain' as const,
      reasons: clean.estimate.reasons,
      rows: [] as Row[],
    }
  const req = clean.estimate.required[0]
  const band = bands[clean.features.input]
  const matched = measured.filter(
    (c) => c.track === req.track && c.language === 'en' && c.contextBand === band,
  )
  const rows = matched.length ? matched.map((c) => row(req, c)) : [row(req)]
  const measuredRows = rows.filter((r) => r.status !== 'unmeasured' && r.status !== 'missing-curve')
  const clears =
    measuredRows.length > 0 && measuredRows.every((r) => r.status === 'comparable' && (r.conservativeGap ?? -1) >= 0)
  return {
    version: compareVersion,
    ladder: ladderVersion,
    status: clears ? ('clears' as const) : ('insufficient' as const),
    reasons: clears ? [] : ['insufficient-evidence'],
    rows,
  }
}
export function capabilityShadow(
  shadow: RequestShadow,
  models: readonly Deployment[],
  db: Ledger,
  now = Date.now(),
) {
  const candidates = models.map((m, id) => {
    const measured = curves(m, db, now)
    const compared = compareCapability(shadow, measured)
    const production = productionEvidence(m, db, now)
    const withdrawn = unexpectedFailure(shadow, production)
    const status = withdrawn ? ('insufficient' as const) : compared.status
    const margin = withdrawn
      ? candidateMargin([], {
          request: shadow.estimate.status,
          provisional: !!m.provisional,
        })
      : candidateMargin(compared.rows, {
          request: shadow.estimate.status,
          provisional: !!m.provisional,
        })
    return {
      id,
      status,
      curves: measured,
      rows: compared.rows,
      production,
      margin: withdrawn ? { ...margin, status: 'insufficient' as const } : margin,
    }
  })
  const result = {
    version: compareVersion,
    ladder: ladderVersion,
    status: shadow.estimate.status === 'abstain' ? ('abstain' as const) : ('compared' as const),
    reasons: shadow.estimate.status === 'abstain' ? [...shadow.estimate.reasons] : [],
    candidates,
  }
  issued.add(result)
  return freeze(result)
}
export type CapabilityShadow = ReturnType<typeof capabilityShadow>
const issued = new WeakSet<object>()
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}
export function issuedCapability(value?: CapabilityShadow) {
  return value && issued.has(value) ? value : undefined
}
function validCurve(c: Curve) {
  check(
    c &&
      sources.includes(c.source) &&
      Object.hasOwn(tracks, c.track) &&
      id(c.language) &&
      bands.includes(c.contextBand as (typeof bands)[number]) &&
      id(c.validator) &&
      point(c.capability) &&
      point(c.lower) &&
      (c.lower === null || (c.capability !== null && c.lower <= c.capability)) &&
      Object.keys(c).length === 7,
  )
}
export function verifyCapability(value: CapabilityShadow, shadow: RequestShadow) {
  const clean = verifyShadow(shadow)
  check(
    value &&
      value.version === compareVersion &&
      value.ladder === ladderVersion &&
      Object.keys(value).length === 5 &&
      Array.isArray(value.candidates) &&
      value.candidates.length > 0 &&
      value.candidates.length <= 64,
  )
  const candidates = value.candidates.map((candidate, id) => {
    check(
      candidate &&
        candidate.id === id &&
        Object.keys(candidate).length === 6 &&
        Array.isArray(candidate.curves) &&
        candidate.curves.length <= 256,
    )
    candidate.curves.forEach(validCurve)
    const compared = compareCapability(clean, candidate.curves)
    check(JSON.stringify(candidate.rows) === JSON.stringify(compared.rows))
    check(validEvidence(candidate.production as ProductionEvidence))
    const withdrawn = unexpectedFailure(clean, candidate.production)
    const status = withdrawn ? 'insufficient' : compared.status
    check(candidate.status === status)
    check(typeof candidate.margin?.provisional === 'boolean')
    const margin = withdrawn
      ? {
          ...candidateMargin([], {
            request: clean.estimate.status,
            provisional: candidate.margin.provisional,
          }),
          status: 'insufficient' as const,
        }
      : candidateMargin(compared.rows, {
          request: clean.estimate.status,
          provisional: candidate.margin.provisional,
        })
    check(candidate.margin?.version === marginVersion)
    check(JSON.stringify(candidate.margin) === JSON.stringify(margin))
    return {
      id,
      status,
      curves: candidate.curves,
      rows: compared.rows,
      production: candidate.production,
      margin,
    }
  })
  const status = clean.estimate.status === 'abstain' ? ('abstain' as const) : ('compared' as const)
  const reasons = status === 'abstain' ? [...clean.estimate.reasons] : []
  check(value.status === status && JSON.stringify(value.reasons) === JSON.stringify(reasons))
  return { version: compareVersion, ladder: ladderVersion, status, reasons, candidates }
}
