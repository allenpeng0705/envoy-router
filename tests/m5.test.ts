import test from 'node:test'
import assert from 'node:assert/strict'
import { plan, analyze, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { predict } from '../src/profile.ts'
const l: Deployment = {
  kind: 'local',
  origin: 'a',
  model: 'A',
  quality: 0.7,
  cost: 0,
  eta: 1,
  fingerprint: 'local',
}
const c: Deployment = { kind: 'cloud', origin: 'c', model: 'C', quality: 0.95, cost: 100, eta: 1 }
const b: Deployment = {
  ...l,
  origin: 'b',
  model: 'B',
  fingerprint: 'other',
  quality: 0.8,
  cost: 1000,
  secondary: true,
}
const invoice = (subtotal = false) =>
  analyze([
    {
      role: 'user',
      content:
        'Return JSON with the single numeric key due. ' +
        (subtotal ? 'Subtotal: $5 ' : '') +
        'Amount due: $6',
    },
  ])
test('M5 simple successes cannot promote harder invoices', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  for (let i = 0; i < 40; i++) {
    const id = String(i)
    db.reserve(id, 0, 0, 'Balanced', { difficulty: 1, family: 'invoice' })
    db.record(id, 1, 'local', 'verified', 0, 0, 100, 'local', 'due-v1')
    db.finish(id, 0, 'ok')
  }
  const harder = predict(l, invoice(true), db)
  assert.equal(harder.evidence?.production ?? 0, 0)
  assert.equal(plan([harder], invoice(true), {})?.strategy, 'Balanced')
  assert.equal(predict(l, invoice(), db).evidence?.production, 40)
})
test('M5 hard unverified work prioritizes quality even with metered cloud', () => {
  const task = analyze([{ role: 'user', content: 'Implement a distributed scheduler with failover' }])
  const models = [{ ...l, quality: 0.2 }, c]
  assert.equal(plan(models, task, {})?.first.model, 'C')
  assert.equal(plan(models, task, { localOnly: true })?.first.model, 'A')
})
test('M5 compare every affordable fallback independent of order', () => {
  for (const models of [
    [l, c],
    [l, b, c],
    [c, l, b],
    [b, c, l],
  ]) {
    const r = plan(models, invoice(), {})!
    assert.deepEqual([r.first.model, r.second?.model, r.expected], ['A', 'C', 30])
  }
})
test('M5 no zero reservation for unknown fallback duration', () => {
  for (const eta of [undefined, 0]) {
    const r = plan(
      [
        { ...l, eta: 8 },
        { ...c, eta },
      ],
      invoice(),
      { deadline: 10 },
    )!
    assert.equal(r.first.model, 'C')
    assert.equal(r.second, undefined)
  }
})
test('route latency includes both attempts, excludes cancelled work and does not mix fallback targets', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const task = invoice()
  for (let i = 0; i < 21; i++) {
    const id = String(i)
    db.reserve(id, 100, undefined, 'Balanced', {
      family: task.family,
      difficulty: task.difficulty,
      need: task.need,
    })
    db.record(id, 1, 'local', i === 20 ? 'cancelled' : 'timeout', 0, 0, 2000, 'local', 'due-v1', {
      ms: 2000,
      plannedFallback: 'fallback',
      routeMs: 2000,
    })
    if (i !== 20)
      db.record(id, 2, 'cloud', 'verified', 0, 100, 3000, 'fallback', 'due-v1', {
        ms: 3000,
        routeMs: 5000,
      })
    db.finish(id, i === 20 ? 0 : 100, i === 20 ? 'cancelled' : 'ok')
  }
  const p = predict(l, task, db)
  assert.equal(p.operations?.samples, 20)
  assert.equal(p.operations?.outages, 20)
  assert.equal(p.operations?.p95.fallback, 5)
  assert.equal(p.operations?.p95.direct, undefined)
  assert.equal(p.evidence, undefined)
  assert.equal(
    plan([p, { ...c, fingerprint: 'fallback' }], task, { softTarget: 4 })?.first.kind,
    'cloud',
  )
  db.forget('fallback')
  assert.deepEqual(predict(l, task, db).operations?.p95, {})
})
test('a queue surge before the second local call prevents a late retry', async (t) => {
  const pending = gate(),
    trace: string[] = []
  const load = { queue: 0 }
  const a = await provider('L', [{ text: 'wrong', gate: pending }], trace)
  const backup = await provider('L', [{ text: '{"due":6}' }], trace, load)
  const service = gateway('', '', {
    models: [
      { ...l, origin: a.url },
      { ...b, origin: backup.url, structured: true, cost: 0 },
    ],
    ledger: new Ledger(),
    policy: { deadline: 5 },
  })
  const url = await listen(service)
  t.after(() => {
    pending.release()
    service.close()
    service.closeAllConnections()
    a.close()
    backup.close()
  })
  const result = post(url, {
    model: 'auto',
    messages: [{ role: 'user', content: 'Return JSON with the single numeric key due. Amount due: $6' }],
  })
  await pending.entered
  load.queue = 90000
  pending.release()
  assert.equal((await result).status, 504)
  assert.equal(backup.calls.length, 0)
})
import { gate, provider } from './fixtures.ts'
import { listen, post } from './fake.ts'
import { gateway } from '../src/router.ts'
