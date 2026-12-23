import { binomialFailureUpper } from './binomial.ts'

// Frozen before any new live grading. A new contract needs a new version and holdout.
export const adaptiveGates = Object.freeze({
  version: 'adaptive-v1',
  slice: 'extraction',
  holdout: 240,
  minChanged: 200,
  minQuality: 0.95,
  maxQualityLoss: 0.03,
  alpha: 0.025,
  maxLatencyRatio: 1.1,
})

export type AdaptiveRow = {
  id: string
  changed: boolean
  baselineOk?: boolean
  proposedOk?: boolean
  baselineMs?: number
  proposedMs?: number
}

function lowerSuccess(passes: number, n: number) {
  return 1 - binomialFailureUpper(n - passes, n, adaptiveGates.alpha)
}

export function evaluateAdaptive(rows: readonly AdaptiveRow[]) {
  const incomplete = rows.filter(
    (row) => row.baselineOk === undefined || row.proposedOk === undefined,
  ).length
  const changed = rows.filter((row) => row.changed && row.baselineOk !== undefined && row.proposedOk !== undefined)
  const losses = changed.filter((row) => row.baselineOk && !row.proposedOk).length
  const gains = changed.filter((row) => !row.baselineOk && row.proposedOk).length
  const proposedPasses = changed.filter((row) => row.proposedOk).length
  const qualityLower = changed.length ? lowerSuccess(proposedPasses, changed.length) : 0
  const lossUpper = changed.length ? binomialFailureUpper(losses, changed.length, adaptiveGates.alpha) : 1
  const timed = changed.filter(
    (row) => Number.isFinite(row.baselineMs) && Number.isFinite(row.proposedMs),
  )
  const p95 = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b)
    return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)]
  }
  const baselineP95 = timed.length ? p95(timed.map((row) => row.baselineMs!)) : undefined
  const proposedP95 = timed.length ? p95(timed.map((row) => row.proposedMs!)) : undefined
  const reasons: string[] = []
  if (rows.length < adaptiveGates.holdout) reasons.push('holdout-short')
  if (incomplete) reasons.push('incomplete')
  if (changed.length < adaptiveGates.minChanged) reasons.push('changed-short')
  if (qualityLower < adaptiveGates.minQuality) reasons.push('quality')
  if (lossUpper > adaptiveGates.maxQualityLoss) reasons.push('regression')
  if (
    baselineP95 === undefined ||
    proposedP95 === undefined ||
    proposedP95 > baselineP95 * adaptiveGates.maxLatencyRatio
  )
    reasons.push('latency')
  return {
    version: adaptiveGates.version,
    n: rows.length,
    changed: changed.length,
    gains,
    losses,
    incomplete,
    qualityLower,
    lossUpper,
    baselineP95,
    proposedP95,
    eligible: reasons.length === 0,
    reasons,
    shadowAgreementIsAccuracy: false,
  }
}
