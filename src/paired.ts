import type { CapabilityShadow } from './capability.ts'
import type { Deployment, Route } from './plan.ts'

function id(m: Deployment) {
  return m.fingerprint ?? m.deploymentId ?? m.model
}

export function propose(
  baseline: Route,
  models: readonly Deployment[],
  compared: CapabilityShadow,
) {
  const baselineId = id(baseline.first)
  const keep = (reason: string, marginHolds = false) => ({
    fingerprint: baselineId,
    changed: false,
    marginHolds,
    reason,
  })
  if (compared.status === 'abstain') return keep('abstain')
  const holds = compared.candidates
    .map((candidate, index) => ({ candidate, model: models[index] }))
    .filter((row) => row.model && row.candidate.margin.status === 'holds')
  if (!holds.length) {
    const current = compared.candidates[models.findIndex((m) => id(m) === baselineId)]
    return keep('no-hold', current?.margin.status === 'holds')
  }
  holds.sort(
    (a, b) =>
      Number(a.model.kind === 'cloud') - Number(b.model.kind === 'cloud') ||
      id(a.model).localeCompare(id(b.model)),
  )
  const fingerprint = id(holds[0].model)
  return {
    fingerprint,
    changed: fingerprint !== baselineId,
    marginHolds: true,
    reason: 'holds',
  }
}

export type PairedCase = {
  id: string
  key: string
  answers: Record<string, string>
  baseline: string
  proposed: string
}

export function pairedOutcomes(rows: readonly PairedCase[]) {
  let gains = 0
  let losses = 0
  let ties = 0
  let incomplete = 0
  let changed = 0
  for (const row of rows) {
    const baseline = row.answers[row.baseline]
    const proposed = row.answers[row.proposed]
    if (baseline === undefined || proposed === undefined) {
      incomplete++
      continue
    }
    if (row.baseline !== row.proposed) changed++
    const baselineOk = baseline === row.key
    const proposedOk = proposed === row.key
    if (baselineOk === proposedOk) ties++
    else if (!baselineOk && proposedOk) gains++
    else losses++
  }
  return {
    n: rows.length,
    changed,
    gains,
    losses,
    ties,
    incomplete,
    eligible: false,
    shadowAgreementIsAccuracy: false,
  }
}
