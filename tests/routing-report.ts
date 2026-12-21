import { supportedCount } from '../src/evaluation.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { analyze, plan } from '../src/plan.ts'
import { suite, workload } from '../src/workloads.ts'
import type { Measurement } from './routing-live.ts'

export function audit(local: Measurement, cloud: Measurement, auto: Measurement) {
  const selected = auto.trace[0] === 'local' ? local : cloud
  const other = selected === local ? cloud : local
  const changed = auto.trace.length === 1 && selected.correct !== auto.correct
  const verdict =
    !local.correct && !cloud.correct
      ? 'neither passed'
      : !selected.correct
        ? 'missed sole pass'
        : !other.correct
          ? 'chose sole pass'
          : selected.ms - other.ms > Math.max(100, other.ms * 0.1)
            ? 'slower pass'
            : 'fast or tied'
  return { verdict, changed }
}
export function summarize(rows: Measurement[]) {
  const times = rows.map((x) => x.ms).sort((a, b) => a - b)
  return {
    correct: rows.filter((x) => x.correct).length,
    within5: rows.filter((x) => x.ms <= 5000 && x.correct).length,
    median: (times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2,
    mean: Math.round(times.reduce((a, b) => a + b, 0) / times.length),
    p95: times[Math.ceil(times.length * 0.95) - 1],
    total: times.reduce((a, b) => a + b, 0),
    cloud: rows.filter((x) => x.trace.includes('cloud')).length,
  }
}
export function report(data: { suite: string; calls: number; rows: Measurement[]; profiled?: boolean }) {
  const { rows } = data
  assert.equal(data.suite, suite)
  assert.equal(rows.length, workload.length * 3)
  assert.equal(rows.filter((x) => x.trace.includes('cloud')).length, data.calls)
  const stats = ['local', 'cloud', 'auto'].map(
    (mode) => [mode, summarize(rows.filter((x) => x.mode === mode))] as const,
  )
  const tasks = workload.map((c) => {
    const get = (mode: string) => {
      const group = rows.filter((x) => x.id === c.id && x.mode === mode)
      assert.equal(group.length, 1)
      const row = group[0]
      assert.ok(row.trace.length === 1 || row.trace.join(',') === 'local,cloud')
      if (mode !== 'auto') assert.deepEqual(row.trace, [mode])
      return row
    }
    const local = get('local'),
      cloud = get('cloud'),
      auto = get('auto')
    return { id: c.id, local, cloud, auto, ...audit(local, cloud, auto) }
  })
  const predicted = tasks.filter((x) => x.auto.eta !== undefined)
  const over = predicted.filter((x) => x.auto.eta! * 1000 > 10 * x.auto.ms)
  const errors = predicted.map(({ auto }) => Math.abs(auto.ms - 1000 * auto.eta!)).sort((a, b) => a - b)
  const middle = Math.floor(errors.length / 2)
  const diagnostic = [
    ...(errors.length
      ? [
          'Median absolute timing error was ' +
            Math.round((errors[middle] + errors[Math.floor((errors.length - 1) / 2)]) / 2) +
            ' ms. ' +
            predicted.filter(({ auto }) => auto.ms > 2000 * auto.eta!).length +
            ' requests took more than twice their estimate.',
        ]
      : []),
    over.length +
      ' of ' +
      predicted.length +
      ' routed estimates exceeded 10 times the actual request duration.',
  ]
  if (!data.profiled) {
    const different = tasks.filter((x, i) => {
      const alternative = plan(
        [
          { kind: 'local', origin: '', model: 'local', quality: 0.7, cost: 0 },
          { kind: 'cloud', origin: '', model: 'cloud', subscription: true, quality: 0.95, cost: 0 },
        ],
        analyze(workload[i].messages),
        {},
      )
      return alternative?.first.kind !== x.auto.trace[0]
    })
    diagnostic.push(
      'Replaying the cold planner with both timing estimates unset changed ' +
        different.length +
        ' first choices. This measures sensitivity to timing, without further inference.',
    )
  }
  const fmt = (x: Measurement) => (x.correct ? '✓' : '✗') + ' ' + x.ms
  return [
    data.profiled ? '# Routing after the local reference screen' : '# Routing from a fresh history',
    '',
    'Times are end-to-end milliseconds. ✓ means the answer passed the independent checker. Each mode used a separate history. Only the automatic gateway could retry.',
    '',
    '| Mode | Correct | Correct within 5 s | Median | Mean | p95 | Total | Cloud calls |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...stats.map(([mode, x]) => '| ' + mode + ' | ' + Object.values(x).join(' | ') + ' |'),
    '',
    'The decision column compares the initial choice with the two independent baseline runs. When both passed, differences within 100 ms or 10% of the faster time count as ties. An asterisk indicates a single-attempt routed answer passed differently from its matching baseline. Timing and generation can vary across calls.',
    '',
    '| Case | Local | MiniMax | Route | Routed | Decision |',
    '|---|---:|---:|---|---:|---|',
    ...tasks.map(
      (x) =>
        '| ' +
        [
          x.id,
          fmt(x.local),
          fmt(x.cloud),
          x.auto.trace.join(' → '),
          fmt(x.auto),
          x.verdict + (x.changed ? ' *' : ''),
        ].join(' | ') +
        ' |',
    ),
    '',
    ...diagnostic,
    '',
    ...[...new Set(tasks.map((x) => x.verdict))].map(
      (v) => '- ' + tasks.filter((x) => x.verdict === v).length + ' ' + v,
    ),
  ].join('\n')
}
if (import.meta.main) {
  const base = JSON.parse(readFileSync(process.argv[2] ?? 'dist/routing-live.json', 'utf8'))
  if (process.argv[3]) {
    const warm = JSON.parse(readFileSync(process.argv[3], 'utf8'))
    assert.equal(warm.suite, base.suite)
    assert.equal(warm.localModel, base.localModel)
    assert.equal(warm.origin, base.origin)
    assert.ok([60, 75, supportedCount].includes(warm.probes?.counts?.pass + warm.probes?.counts?.fail))
    assert.ok(warm.rows.every((x: Measurement) => x.mode === 'auto'))
    base.profiled = true
    base.rows = base.rows.filter((x: Measurement) => x.mode !== 'auto').concat(warm.rows)
    base.calls = workload.length + warm.calls
  }
  console.log(report(base))
}
