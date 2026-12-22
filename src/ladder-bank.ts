import { createHash } from 'node:crypto'
import { bank, manifest, probeMessages } from './evaluation.ts'
import { analyze } from './plan.ts'
import { anchors } from './ladder-anchors.ts'
import {
  difficulty,
  estimate,
  ladderVersion,
  targets,
  points,
  confidence,
  type Observation,
} from './ladder.ts'

// No changes to the historical M2 manifest, ledger or heuristic-v1 replay.
// Use the authored level, never the request heuristic, to grade probe coverage.
export const bindings = Object.freeze(
  manifest.cases.map((c) => {
    const d = difficulty(c.family, c.level)
    if (!d) throw Error('Unmapped probe')
    const item = bank.find((b) => b.id === c.id)!
    const tokens = analyze(probeMessages(item)).tokens - 512
    const contextBand =
      tokens <= 256 ? 'input0' : tokens <= 1024 ? 'input1' : tokens <= 4096 ? 'input2' : 'input3'
    const source = c.id.startsWith('logic-chain-') ? 'logic-chain' : c.family
    return Object.freeze({
      ...d,
      id: c.id,
      digest: c.digest,
      validator: c.validator,
      contextBand,
      group: manifest.suite + '-' + source,
      supported: !c.requires.includes('isolated-code'),
    })
  }),
)
export const ladderDigest = createHash('sha256')
  .update(
    JSON.stringify({
      version: ladderVersion,
      points,
      targets,
      confidence,
      anchors,
      bindings,
    }),
  )
  .digest('hex')

type Result = { id: string; digest: string; outcome: string }
export function probeReport(fingerprint: string, results: readonly Result[]) {
  const outcomes = new Map<string, string>()
  const index = new Map(bindings.map((b) => [b.id, b]))
  for (const r of results) {
    const binding = index.get(r.id)
    if (
      !binding ||
      binding.digest !== r.digest ||
      outcomes.has(r.id) ||
      !['pass', 'fail', 'unsupported', 'error'].includes(r.outcome) ||
      (!binding.supported && r.outcome !== 'unsupported')
    )
      throw Error('Invalid ladder probe result')
    outcomes.set(r.id, r.outcome)
  }
  const slices = new Map<string, Observation[]>()
  for (const b of bindings) {
    if (!b.supported) continue
    const scope = {
      version: ladderVersion,
      track: b.track,
      fingerprint,
      language: 'en',
      contextBand: b.contextBand,
      validator: b.validator,
    } as const
    const key = JSON.stringify(scope)
    const rows = slices.get(key) ?? []
    const outcome = outcomes.get(b.id)
    rows.push({
      scope,
      level: b.level,
      group: b.group,
      outcome: outcome === 'pass' || outcome === 'fail' ? outcome : 'unresolved',
    })
    slices.set(key, rows)
  }
  const curves = [...slices.values()].map((rows) => estimate(rows[0].scope, rows))
  const unsupported = [...new Set(anchors.map((a) => a.track))].filter(
    (t) => !curves.some((c) => c.scope.track === t),
  )
  return { version: ladderVersion, digest: ladderDigest, curves, unsupported }
}

if (import.meta.main)
  console.log(
    JSON.stringify(
      { version: ladderVersion, digest: ladderDigest, confidence, anchors, bindings },
      null,
      2,
    ),
  )
