import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { plan, analyze, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { digest } from '../src/evolution.ts'
import { readFileSync } from 'node:fs'

// Compare the two planners against exactly the same deterministic outcomes.
// Each version reads its own chronological history and uses its own planner.
const file = resolve(process.argv[2], 'src', 'plan.ts')
const prior = await import(pathToFileURL(file).href)
const priorLedger = await import(pathToFileURL(resolve(process.argv[2], 'src', 'ledger.ts')).href)
const task = analyze([{ role: 'user', content: 'Calculate 453 - 88. Integer only.' }])
const p95 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
const run = (choose: typeof plan, scenario: string) => {
  const db: Ledger = choose === plan ? new Ledger() : new priorLedger.Ledger()
  const first: Deployment = {
    kind: 'cloud',
    origin: 'primary',
    model: 'primary',
    fingerprint: 'first',
    eta: 0.5,
    quality: 0.95,
    subscription: true,
    cost: 0,
  }
  const a: Deployment = {
    kind: 'local',
    origin: 'a',
    model: 'a',
    fingerprint: 'a',
    quality: 0.82,
    cost: 0,
    eta: scenario === 'slow' ? 75 : 0.75,
  }
  const b: Deployment = { ...a, origin: 'b', model: 'b', fingerprint: 'b', eta: 1 }
  const test: number[] = []
  let missed = 0,
    correct = 0,
    predicted = 0,
    within = 0
  try {
    for (let i = 0; i < 200; i++) {
      const key = String(i),
        fail = i % 3 === 0
      const models = [first, a, b].map((m) => ({
        ...m,
        operations: db.operations(m.fingerprint!, task.family, task.difficulty, task.need),
        recovery: db.recovery(m.fingerprint!, task.family, task.difficulty, task.check!.key),
      }))
      const route = choose(models, task, {})!
      assert.equal(route.first.model, 'primary')
      const target = route.second?.model
      const retry = fail && !!target
      const good =
        !fail || (retry && !(scenario === 'inaccurate' && target === 'a' && Math.floor(i / 3) % 4 === 3))
      const primaryMs = 500 + ((i * 17) % 53) + (scenario === 'drift' && i >= 100 ? 500 : 0)
      const total = primaryMs + (retry ? (target === 'a' ? a.eta! : b.eta!) * 1000 : 0)
      if (i >= 100) {
        test.push(total)
        correct += Number(good)
        missed += Number(total > 2500)
        if (route.p95 !== undefined) {
          predicted++
          within += Number(total <= route.p95 * 1000)
        }
      }
      db.reserve(key, 0, 0, 'Balanced', {
        family: task.family,
        need: task.need,
        difficulty: task.difficulty,
      })
      db.record(
        key,
        1,
        'cloud',
        fail ? 'invalid' : 'verified',
        0,
        0,
        primaryMs,
        'first',
        task.check!.key,
        { ms: primaryMs, routeMs: primaryMs, plannedFallback: target },
      )
      if (retry)
        db.record(
          key,
          2,
          'local',
          good ? 'verified' : 'invalid',
          0,
          0,
          total - primaryMs,
          target,
          task.check!.key,
          { ms: total - primaryMs, routeMs: total },
        )
      db.finish(key, 0, good ? 'ok' : 'failed')
    }
    return {
      requests: test.length,
      correct,
      over2500ms: missed,
      observedP95Ms: p95(test),
      predicted,
      withinPredictedP95: within,
    }
  } finally {
    db.close()
  }
}
console.log(
  JSON.stringify(
    {
      previousPlanDigest: digest(readFileSync(file, 'utf8')),
      warmup: 100,
      results: ['slow', 'inaccurate', 'healthy', 'drift'].map((scenario) => ({
        scenario,
        previous: run(prior.plan, scenario),
        current: run(plan, scenario),
      })),
    },
    null,
    2,
  ),
)
