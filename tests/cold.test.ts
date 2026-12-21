import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, plan, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { gateway } from '../src/router.ts'
import { gate, provider } from './fixtures.ts'
import { listen, post } from './fake.ts'
import { manifest } from '../src/evaluation.ts'
import { selectNext } from '../src/profile.ts'
import { Scheduler } from '../src/scheduler.ts'

const local: Deployment = {
  kind: 'local',
  model: 'small',
  origin: '',
  fingerprint: 'local',
  cost: 0,
  quality: 0.7,
}
const sub: Deployment = {
  kind: 'cloud',
  model: 'included',
  origin: '',
  fingerprint: 'cloud',
  subscription: true,
  cost: 0,
  quality: 0.95,
  eta: 1,
}
const messages = [{ role: 'user' as const, content: 'Calculate 783 - 194. Integer only.' }]
const task = analyze(messages)

test('unknown speed caps exploratory work and recent failures break cheap ties', () => {
  const remote = { ...sub, eta: undefined }
  const first = plan([local, remote], task, {})!
  assert.equal(first.cutoff, 1.5)
  assert.equal(first.coldTrial, true)
  const failed = { ...local, operations: { samples: 1, outages: 1, retryable: 1, p95: {} } }
  assert.equal(plan([failed, remote], task, {})?.first.kind, 'cloud')
  assert.ok(!plan([local, remote], task, { deadline: 2 })?.coldTrial)
  assert.equal(plan([failed, remote], task, { localOnly: true })?.first.kind, 'local')
})

test('bounded exploration protects recovery time and only uses eligible checked routes', () => {
  const pair = [local, sub]
  assert.equal(plan(pair, task, { disableColdTrial: true })?.first.kind, 'cloud')
  const r = plan(pair, task, { deadline: 1.8 })!
  assert.equal(r.coldTrial, true)
  assert.equal(r.second, sub)
  assert.ok(Math.abs(r.cutoff! - 0.7) < 0.001)
  for (const policy of [
    { softTarget: 1.1 },
    { noRetry: true },
    { localOnly: true },
    { affinity: 'cloud' },
  ])
    assert.ok(!plan(pair, task, policy)?.coldTrial)
  for (const m of [
    { ...local, eta: 9 },
    { ...local, queue: 4 },
    { ...local, quality: 0.2 },
    { ...local, cost: 4 },
    { ...local, context: 3 },
  ])
    assert.equal(plan([m, sub], task, {})?.first.kind, 'cloud')
  assert.ok(!plan([local, { ...sub, subscription: false }], task, {})?.coldTrial)
  assert.ok(
    !plan(
      pair,
      analyze([{ role: 'user', content: 'Calculate the next eclipse. Return only a date.' }]),
      {},
    )?.coldTrial,
  )
})
test('a slow local attempt times out, recovers once and does not repeat on the next request', async (t) => {
  const db = new Ledger()
  const block = gate(),
    trace: string[] = []
  const l = await provider('L', [{ text: '589', gate: block }], trace)
  const c = await provider('C', [{ text: '589' }, { text: '589' }], trace)
  const server = gateway('', '', {
    ledger: db,
    token: 'synthetic',
    models: [
      { ...local, origin: l.url },
      { ...sub, origin: c.url, eta: 0.5 },
    ],
    policy: {},
  })
  const url = await listen(server)
  t.after(() => {
    block.release()
    server.close()
    server.closeAllConnections()
    l.close()
    c.close()
  })
  for (const expected of [['timeout', 'verified'], ['verified']]) {
    const r = await post(url, { messages, model: 'auto' })
    assert.equal(r.status, 200)
    const row = db.read(r.headers.get('x-request-id')!)!
    assert.deepEqual(
      row.attempts.map((a) => a.outcome),
      expected,
    )
  }
  assert.deepEqual(trace, ['L', 'C', 'C'])
})
test('a new request changes the startup band without forgetting prior screens or exceeding the cap', (t) => {
  const db = new Ledger()
  const s = new Scheduler(db, () => local, 'full', 10000, 4)
  t.after(() => {
    s.stop()
    db.close()
  })
  for (const c of manifest.cases.filter((c) => c.family === 'triage').slice(0, 3))
    db.saveProbe('local', manifest.suite, c.digest, { id: c.id, ms: 400, outcome: 'pass' })
  s.changed()
  assert.equal(s.status().startupRemaining, 0)
  s.prioritize('extraction', 2)
  assert.equal(s.status().startupRemaining, 3)
  const rows = db.probes('local', manifest.suite, 0)
  const next = selectNext(rows, 'full', 'extraction', 2)!
  assert.equal(next.family, 'extraction')
  assert.equal(next.level, 2)
  s.prioritize('triage')
  assert.equal(s.status().startupRemaining, 0)
  assert.equal(s.status().limit, 4)
})
