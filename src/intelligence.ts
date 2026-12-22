import type { Ledger } from './ledger.ts'
import type { Deployment } from './plan.ts'
import { checks, type Check } from './checks.ts'
import { difficulty, estimate, ladderVersion, tracks, type Track } from './ladder.ts'
import { references, referenceSuite, type Reference } from './reference-bank.ts'

// Frozen M9.2 group results by level. Exact names are weak hints, never identity.
const strata: Partial<Record<Track, string>> = {
  extraction: '111',
  instruction: '110',
  reasoning: '110',
  math: '111',
  code_review: '0',
  continuity: '11',
  triage: '1',
  redaction: '1',
  tool: '1',
  transform: '1',
  retrieval: '1',
}
const llama: Partial<Record<Track, string>> = {
  extraction: '000',
  instruction: '100',
  reasoning: '000',
  math: '000',
  code_review: '0',
  continuity: '10',
  triage: '0',
  redaction: '0',
  tool: '0',
  transform: '0',
  retrieval: '0',
}
export function prior(m: Deployment, track: Track, level: number) {
  const q = m.quality
  const valid = q !== undefined && Number.isFinite(q) && q >= 0 && q <= 1
  const base = valid ? q : 0.5
  const name = m.model.toLowerCase()
  const bench =
    m.kind !== 'local'
      ? undefined
      : name === 'inkling-2-mini-sq-20'
        ? strata
        : ['qwen3.5-0.8b', 'qwen/qwen3.5-0.8b', 'qwen3.5-0.8b-q4_k_m.gguf'].includes(name)
          ? llama
          : undefined
  const hint = bench?.[track]?.[level - 1]
  // Keep all priors weak, including high configured quality.
  return {
    source:
      hint === undefined
        ? valid
          ? 'deployment-quality'
          : 'neutral'
        : bench === strata
          ? 'm92-strata'
          : 'm92-llama',
    value: (1 + base + (hint === undefined ? 0 : Number(hint))) / (hint === undefined ? 3 : 4),
  }
}
function since(m: Deployment, now: number) {
  return now - (m.provisional ? 3600000 : 604800000)
}
type Signal = {
  track: Track
  level: number
  validator: string
  need: string
  passes: number
  samples: number
}
export function history(m: Deployment, db: Ledger, now: number) {
  const groups = new Map<string, Signal>()
  if (!m.fingerprint) return []
  for (const r of db.ladderHistory(m.fingerprint, since(m, now), now)) {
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
    if (
      typeof family !== 'string' ||
      typeof r.level !== 'number' ||
      typeof r.need !== 'string' ||
      !['cheap', 'standard', 'hard'].includes(r.need)
    )
      continue
    const d = difficulty(family, r.level)
    if (!d) continue
    const validator = reviewed ? 'review-bounded-v1' : String(bucket)
    const key = JSON.stringify([validator, d.track, r.level, r.need])
    const g = groups.get(key) ?? {
      track: d.track,
      level: r.level,
      validator,
      need: r.need,
      passes: 0,
      samples: 0,
    }
    g.samples++
    if (reviewed ? r.correct === 1 : r.outcome === 'verified') g.passes++
    groups.set(key, g)
  }
  return [...groups.values()].map((g) => {
    const seed = prior(m, g.track, g.level)
    // Repeated requests can change screening priority, never statistical support.
    return { ...g, prior: seed, screening: (2 * seed.value + g.passes) / (2 + g.samples) }
  })
}
function observed(m: Deployment, db: Ledger, now: number) {
  const seen = new Map<string, string>()
  if (m.fingerprint)
    for (const row of db.probes(m.fingerprint, referenceSuite, since(m, now))) {
      if (row.updated > now) continue
      const ref = byDigest.get(row.digest)
      if (ref?.id === row.id) seen.set(row.id, row.outcome)
    }
  return seen
}
const byDigest = new Map(references.map((r) => [r.digest, r]))
export function intelligence(m: Deployment, db: Ledger, now = Date.now()) {
  const seen = observed(m, db, now)
  const curves = []
  const seeds = []
  for (const track of Object.keys(tracks) as Track[]) {
    seeds.push({ track, levels: [1, 2, 3].map((level) => prior(m, track, level)) })
    const bank = references.filter((r) => r.track === track)
    if (!bank.length || !m.fingerprint) continue
    const scope = {
      version: ladderVersion,
      track,
      validator: track === 'extraction' ? 'explicit-number-v1' : 'reference-exact-v1',
      fingerprint: m.fingerprint,
      language: 'en',
      contextBand: 'input0',
    } as const
    const fitted = estimate(
      scope,
      bank.map((ref) => {
        const result = seen.get(ref.id)
        return {
          scope,
          level: ref.level,
          group: ref.id,
          outcome: result === 'pass' || result === 'fail' ? result : 'unresolved',
        }
      }),
    )
    curves.push(fitted)
  }
  return { suite: referenceSuite, diagnosticOnly: true, seeds, history: history(m, db, now), curves }
}
export function nextReference(m: Deployment, db: Ledger, target?: string, level = 1, now = Date.now()) {
  if (!m.fingerprint || m.kind !== 'local' || (m.maxOutput !== undefined && m.maxOutput < 128)) return
  const focus = target ? difficulty(target, level) : null
  const signals = history(m, db, now)
  if (!focus && !signals.length) return
  const seen = observed(m, db, now)
  let best: Reference | undefined,
    priority = 0
  for (const ref of references) {
    if (
      seen.has(ref.id) ||
      (m.context !== undefined &&
        m.context <
          Buffer.byteLength(ref.prompt) +
            8 +
            (ref.history ?? []).reduce((n, h) => n + 8 + Buffer.byteLength(h.content), 0) +
            512 +
            128)
    )
      continue
    const matching = signals.filter((s) => s.track === ref.track && s.level === ref.level)
    const direct = focus?.track === ref.track && focus.level === ref.level
    if (!matching.length && !direct) continue
    // Failures outrank mere frequency. Near-equal evidence favors the most uncertain band.
    const seed = prior(m, ref.track, ref.level)
    const score =
      (direct ? 4 : 0) +
      matching.reduce(
        (n, s) =>
          n +
          Math.min(s.samples, 8) +
          (s.passes < s.samples ? 12 : 0) +
          4 * s.screening * (1 - s.screening),
        0,
      ) +
      1 -
      Math.abs(seed.value - 0.5)
    if (score > priority) {
      best = ref
      priority = score
    }
  }
  return best
}
