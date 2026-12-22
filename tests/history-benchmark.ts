import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Ledger } from '../src/ledger.ts'
import { analyze, plan, type Deployment } from '../src/plan.ts'
const dir = mkdtempSync(join(tmpdir(), 'envoy-history-benchmark-'))
const task = analyze([{ role: 'user', content: 'Calculate 4 + 5. Integer only.' }])
const count = 100
function run(n: number, days: number, full = false) {
  const models: Deployment[] = Array.from({ length: n }, (_, i) => ({
    kind: i % 2 ? 'cloud' : 'local',
    model: String(i),
    fingerprint: String(i),
    origin: 'fixture',
    cost: 0,
    eta: 1,
    quality: 0.85,
  }))
  const file = join(dir, n + '-' + days + '-' + full + '.db')
  const db = new Ledger(file, days, full)
  const route = plan(models, task, {})!
  const latencies: number[] = []
  const startRss = process.memoryUsage().rss
  let peakRss = startRss
  const times = []
  try {
    for (let i = 0; i < count; i++) {
      const start = performance.now()
      const accepted = db.reserve(
        String(i),
        0,
        0,
        'Balanced',
        { family: 'math' },
        undefined,
        undefined,
        'default',
        undefined,
        () => [
          task,
          1,
          false,
          models,
          n,
          route.first,
          route.second,
          { policy: {}, route, gradeCutoff: 0, baseline: true },
        ],
      )
      times.push(performance.now() - start)
      assert.ok(accepted)
      db.finish(String(i), 0, 'ok')
      assert.equal(db.scores.read(String(i))?.coverage, days ? 'compact' : 'legacy')
      if (full) {
        const replayStart = performance.now()
        const replay = db.scores.replay(String(i))
        latencies.push(performance.now() - replayStart)
        assert.ok(replay?.coverage === 'full' && replay.matched)
      }
      peakRss = Math.max(peakRss, process.memoryUsage().rss)
    }
  } finally {
    db.close()
  }
  times.sort((a, b) => a - b)
  latencies.sort((a, b) => a - b)
  return {
    candidates: n,
    days,
    full,
    peakRss,
    startRss,
    replayMedianMs: latencies[49],
    replayP95Ms: latencies[94],
    bytes: statSync(file).size,
    medianMs: times[49],
    p95Ms: times[94],
  }
}
try {
  const runs = [1, 2, 4, 16, 64].flatMap((n) => [run(n, 0), run(n, 1), run(n, 1, true)])
  console.log(JSON.stringify({ node: process.version, count, runs }, null, 2))
} finally {
  rmSync(dir, { recursive: true, force: true })
}
