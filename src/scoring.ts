import type { Deployment, Task } from './plan.ts'

// Pure, deterministic scorer. No permissions, transport or database access.
export const scoringVersion = 'baseline-v4'
export function requirements(task: Task) {
  return task.need === 'hard'
    ? { weight: 0.85, floor: 0.8 }
    : task.need === 'cheap'
      ? { weight: 0.4, floor: 0.65 }
      : { weight: 0.65, floor: 0.7 }
}
export function assess(m: Deployment, task: Task) {
  const ops = m.operations
  const checked = !!task.check || task.due !== undefined
  // Checked invalid attempts already enter the capability posterior. Other
  // invalid outputs predict delivery problems, never semantic correctness.
  const failures = ops ? (checked ? ops.outages : ops.retryable) : 0
  const { quality, availability, effective, latency } = scoreInputs(
    m.quality ?? 0.5,
    m.eta ?? null,
    ops?.samples ?? 0,
    failures,
  )
  const confidence = m.evidence?.lower
  const margin = confidence === undefined ? undefined : Math.max(0, quality - confidence)
  return { quality, availability, effective, latency, margin, confidence }
}
export function subscriptionScore(value: ReturnType<typeof assess>, task: Task, capAccuracy: boolean) {
  const { weight, floor } = requirements(task)
  const accuracy = capAccuracy ? Math.min(value.effective, floor) : value.effective
  return weight * accuracy + (1 - weight) * value.latency
}

// Completed recoveries estimate delivery reliability, not semantic correctness.
// Shrink sparse histories towards primary capability and keep outages separate.
export function recoveryScore(m: Deployment, task: Task) {
  const r = m.recovery
  const ops = m.operations
  const blocked = !!(
    (r && r.failures >= 2 && r.failures * 2 >= r.samples) ||
    (ops && ops.outages >= 2 && ops.outages * 2 >= ops.samples)
  )
  const { effective } = assess(m, task)
  const delivery = 1 - (r?.failures ?? 0) / (4 + (r?.samples ?? 0))
  return { blocked, value: effective * delivery }
}
export function failureProbability(m: Deployment, task: Task) {
  const ops = m.operations
  return ops && ops.samples >= 5
    ? (ops.retryable + 1) / (ops.samples + 2)
    : 1 - assess(m, task).effective
}
export function completionTime(first: Deployment, second: Deployment | undefined, failure: number) {
  if (first.eta === undefined) return
  if (!second) return first.eta
  if (second.eta === undefined) return
  return first.eta + failure * second.eta
}

// Shared baseline arithmetic for dispatch and feature-only replay.
export function scoreInputs(quality: number, seconds: number | null, samples: number, failures: number) {
  const availability = samples >= 5 ? 1 - failures / (samples + 2) : 1
  return {
    quality,
    availability,
    effective: quality * availability,
    latency: seconds === null ? 0.6 : 1 / (1 + seconds / 5),
  }
}
