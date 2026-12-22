import test from 'node:test'
import assert from 'node:assert/strict'
import { auditSummary, failureUpper } from '../src/summary-audit.ts'
import { synthetic } from './summary-audit.ts'

test('M8.3 exact bounds and changed-route denominator do not authorize dispatch', () => {
  assert.ok(Math.abs(failureUpper(0, 200) - 0.01827534035) < 1e-8)
  assert.ok(Math.abs(failureUpper(1, 2) - Math.sqrt(0.975)) < 1e-12)
  assert.equal(failureUpper(3, 3), 1)
  assert.ok(failureUpper(0, 3) > 0.7)
  const data = synthetic()
  const report = auditSummary(data)
  assert.deepEqual(report.blockers, [])
  assert.equal(report.eligible, false)
  assert.equal(report.changed, 200)
  assert.equal(report.groups, 250)
  assert.equal(report.savings, 0.8)
  assert.deepEqual(report.intervals.p95Ratio, [1, 1])
  assert.ok(report.intervals.savings![0] < 0.8 && report.intervals.savings![1] > 0.8)
  data.pairs[0].candidate = { ...data.pairs[0].cloud }
  assert.ok(auditSummary(data).blockers.includes('insufficient_changes'))
})
test('M8.3 fluent errors, slow routes and incomplete grades block a favorable report', () => {
  const data = synthetic()
  data.pairs[0].candidate.grade = 'severe'
  data.pairs[1].baseline.grade = 'wrong'
  data.pairs[2].candidate.grade = 'unresolved'
  for (const p of data.pairs.slice(3, 30)) p.candidate.ms = 1800
  const result = auditSummary(data)
  assert.equal(result.gains, 1)
  assert.equal(result.losses, 29)
  for (const key of ['quality', 'paired_losses', 'severe', 'latency', 'unresolved'])
    assert.ok(result.blockers.includes(key))
})
test('M8.3 rejects group leakage, shifted metadata, impossible usage and unexpected fields', () => {
  for (const change of [
    (d: ReturnType<typeof synthetic>) => (d.pairs[0].group = 'cal'),
    (d: ReturnType<typeof synthetic>) => (d.pairs[0].group = d.pairs[1].group),
    (d: ReturnType<typeof synthetic>) => (d.pairs[0].group = 'summary-opening'),
    (d: ReturnType<typeof synthetic>) => (d.suite = 'old'),
    (d: ReturnType<typeof synthetic>) => (d.pairs[0].cloud.calls = 0),
    (d: ReturnType<typeof synthetic>) => Object.assign(d.pairs[0], { prompt: 'private' }),
  ]) {
    const data = synthetic()
    change(data)
    assert.throws(() => auditSummary(data))
  }
})
test('M8.3 metered evaluation includes retry spend', () => {
  const d = synthetic()
  d.billing = 'metered'
  for (const p of d.pairs) {
    p.baseline.cost = p.cloud.cost = 30
    p.candidate.calls = 1
    p.candidate.cost = 30
  }
  assert.ok(auditSummary(d).blockers.includes('benefit'))
})
