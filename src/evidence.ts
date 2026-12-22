import { checks, type Check } from './checks.ts'
import { difficulty, tracks, type Track } from './ladder.ts'
import type { Ledger } from './ledger.ts'
import type { Deployment } from './plan.ts'
import type { RequestShadow } from './request-score.ts'

export const evidenceVersion = 'production-evidence-v1'
export type Sample = Readonly<{
  track: Track
  level: number
  validator: string
  samples: number
  passes: number
  failures: number
}>
function since(m: Deployment, now: number) {
  return now - (m.provisional ? 3600000 : 604800000)
}
function collect(m: Deployment, db: Ledger, now: number, ordinal: 1 | 2) {
  const groups = new Map<string, { track: Track; level: number; validator: string; passes: number; samples: number }>()
  if (!m.fingerprint) return []
  for (const r of db.ladderHistory(m.fingerprint, since(m, now), now, ordinal)) {
    const bucket = r.bucket
    const reviewed = bucket === null && r.band === 'bounded-v1' && (r.correct === 1 || r.correct === 0)
    if (
      !reviewed &&
      !(typeof bucket === 'string' && (bucket === 'due-v1' || Object.hasOwn(checks, bucket)))
    )
      continue
    const family = reviewed
      ? r.family
      : bucket === 'due-v1'
        ? 'extraction'
        : checks[bucket as Check].family
    if (typeof family !== 'string' || typeof r.level !== 'number') continue
    const d = difficulty(family, r.level)
    if (!d) continue
    const validator = reviewed ? 'review-bounded-v1' : String(bucket)
    const key = JSON.stringify([validator, d.track, r.level])
    const g = groups.get(key) ?? {
      track: d.track,
      level: r.level,
      validator,
      passes: 0,
      samples: 0,
    }
    g.samples++
    if (reviewed ? r.correct === 1 : r.outcome === 'verified') g.passes++
    groups.set(key, g)
  }
  return [...groups.values()].map((g) => ({
    ...g,
    failures: g.samples - g.passes,
  }))
}
export function productionEvidence(m: Deployment, db: Ledger, now = Date.now()) {
  return {
    version: evidenceVersion,
    primary: collect(m, db, now, 1),
    recovery: collect(m, db, now, 2),
  }
}
export type ProductionEvidence = ReturnType<typeof productionEvidence>
export function unexpectedFailure(shadow: RequestShadow, evidence: ProductionEvidence) {
  if (shadow.estimate.status === 'abstain' || shadow.estimate.required.length !== 1) return false
  const req = shadow.estimate.required[0]
  return evidence.primary.some(
    (row) => row.track === req.track && row.level <= req.level && row.failures > 0,
  )
}
export function validEvidence(evidence: ProductionEvidence) {
  const sample = (row: Sample) =>
    row &&
    Object.hasOwn(tracks, row.track) &&
    Number.isInteger(row.level) &&
    row.level >= 1 &&
    row.level <= 3 &&
    typeof row.validator === 'string' &&
    Number.isSafeInteger(row.samples) &&
    Number.isSafeInteger(row.passes) &&
    Number.isSafeInteger(row.failures) &&
    row.samples === row.passes + row.failures &&
    row.samples > 0 &&
    Object.keys(row).length === 6
  return (
    evidence &&
    evidence.version === evidenceVersion &&
    Object.keys(evidence).length === 3 &&
    Array.isArray(evidence.primary) &&
    Array.isArray(evidence.recovery) &&
    evidence.primary.length <= 128 &&
    evidence.recovery.length <= 128 &&
    evidence.primary.every(sample) &&
    evidence.recovery.every(sample)
  )
}
