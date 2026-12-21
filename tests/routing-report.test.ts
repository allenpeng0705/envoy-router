import assert from 'node:assert/strict'
import test from 'node:test'
import { comparisonTarget, schedule, type Measurement } from './routing-live.ts'
import { audit, summarize, report } from './routing-report.ts'
import { suite, workload } from '../src/workloads.ts'

test('each live arm sees every task once and occupies each order position equally', () => {
  const steps = schedule(workload.length)
  assert.equal(steps.length, 72)
  for (const mode of ['auto', 'local', 'cloud']) {
    const slots = [0, 0, 0]
    const cases = new Set()
    steps.forEach((s, i) => {
      if (s.mode === mode) {
        slots[i % 3]++
        cases.add(s.index)
      }
    })
    assert.deepEqual(slots, [8, 8, 8])
    assert.equal(cases.size, 24)
  }
})
function row(mode: Measurement['mode'], ms: number, correct = true): Measurement {
  return {
    mode,
    ms,
    correct,
    id: 'sample',
    family: 'sample',
    trace: [mode === 'auto' ? 'local' : mode],
    status: 200,
    outcomes: ['unknown'],
    reason: '',
    need: '',
  }
}
test('audit evaluates first choice separately from retries and answer variability', () => {
  const a = row('local', 120, false),
    b = row('cloud', 300),
    r = row('auto', 420)
  assert.deepEqual(audit(a, b, { ...r, trace: ['local', 'cloud'] }), {
    verdict: 'missed sole pass',
    changed: false,
  })
  assert.ok(audit(a, b, r).changed)
  assert.equal(audit(a, { ...b, correct: false }, r).verdict, 'neither passed')
  assert.equal(audit({ ...a, correct: true }, b, { ...r, trace: ['cloud'] }).verdict, 'slower pass')
  assert.equal(audit({ ...a, correct: true }, b, r).verdict, 'fast or tied')
  assert.throws(() => report({ suite, calls: 0, rows: [] }))
})
test('timings include failed answers and use nearest-rank p95', () => {
  const stats = summarize([
    row('local', 130),
    row('local', 100),
    row('local', 300),
    row('local', 8000, false),
  ])
  assert.equal(stats.median, 215)
  assert.equal(stats.p95, 8000)
  assert.equal(stats.correct, 3)
})

test('live comparisons isolate explicit loopback models from the pinned baseline', () => {
  const url = 'http://127.0.0.1:18884'
  assert.equal(comparisonTarget('cache').model, 'm1-pinned')
  assert.deepEqual(comparisonTarget(url, 'qwen:9b'), {
    origin: url,
    model: 'qwen:9b',
    prefix: 'dist/routing-qwen-9b',
    external: true,
  })
  for (const id of [undefined, '--profiled', '../secret', 'alias:cloud', 'alias-cloud'])
    assert.throws(() => comparisonTarget(url, id))
  assert.throws(() => comparisonTarget('http://example.org', 'local'))
})
