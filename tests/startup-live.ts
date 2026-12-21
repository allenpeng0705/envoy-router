import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Ledger } from '../src/ledger.ts'
import { Scheduler } from '../src/scheduler.ts'
import { fresh, identity, predict, profile } from '../src/profile.ts'
import { analyze, plan, type Deployment } from '../src/plan.ts'
import { discoverLocal } from '../src/discovery.ts'
import { supportedCount } from '../src/evaluation.ts'
import { workload, runWorkload } from '../src/workloads.ts'

const [url, model] = process.argv.slice(2)
assert.ok(url && model, 'Provide a trusted local origin and loaded model ID')
const db = new Ledger()
const match = await discoverLocal([url], db, model)
assert.ok(match?.model === model)
const local: Deployment = {
  kind: 'local',
  origin: match.origin,
  model,
  quality: 0.7,
  cost: 0,
  structured: match.structured,
  context: match.context,
}
Object.assign(local, identity(local, match.metadata ?? {}))
// The subscription is a planner candidate only. No cloud credentials or transport.
const cloud: Deployment = {
  kind: 'cloud',
  origin: '',
  model: 'subscription',
  quality: 0.95,
  subscription: true,
  cost: 0,
}
const scheduler = new Scheduler(db, () => local, 'full')
const cases = workload.filter((c) => c.family === 'triage')
const routes = () =>
  cases.map((c) => {
    const task = analyze(c.messages)
    return plan([predict(local, task, db), cloud], task, {})?.first.kind
  })
const before = routes()
const start = performance.now()
const elapsed = () => Math.round(performance.now() - start)
async function waitFor(count: number) {
  while (fresh(local, db).length < count) {
    assert.ok(elapsed() < 360000, 'Screen timed out')
    await delay(10)
  }
}
try {
  scheduler.changed()
  await waitFor(3)
  scheduler.begin()
  const initial = {
    ms: elapsed(),
    samples: fresh(local, db).map(({ id, outcome, ms }) => ({ id, outcome, ms })),
    routes: routes(),
  }
  console.error(JSON.stringify(initial))
  const answers = await runWorkload({ engine: 'local', url, model }, cases)
  scheduler.end()
  await waitFor(supportedCount)
  const complete = {
    ms: elapsed(),
    counts: profile(local, db).counts,
    dispatched: scheduler.status().dispatched,
    routes: routes(),
  }
  console.log(JSON.stringify({ model, before, initial, localChecks: answers.rows, complete }, null, 2))
} finally {
  scheduler.stop()
  db.close()
}
