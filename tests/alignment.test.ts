import test from 'node:test'
import assert from 'node:assert/strict'
import { Ledger } from '../src/ledger.ts'
import { analyze, plan, type Deployment } from '../src/plan.ts'
import { restoreDeployment } from '../src/profile.ts'
import { gateway } from '../src/router.ts'
import { provider, gate } from './fixtures.ts'
import { post, listen, fake } from './fake.ts'
const a: Deployment = {
  kind: 'local',
  model: 'A',
  origin: 'http://127.0.0.1:8080',
  cost: 0,
  quality: 0.8,
  eta: 1,
}
const b: Deployment = { ...a, model: 'B' }
const c: Deployment = {
  kind: 'cloud',
  model: 'C',
  origin: 'https://example.org',
  subscription: true,
  cost: 0,
  quality: 0.95,
  eta: 0.5,
}
const messages = [{ role: 'user', content: 'Calculate 21 - 12. Integer only.' }]
const task = analyze(messages)
test('same endpoint stores two distinct models without guessing an ambiguous cached identity', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  db.remember(a.origin, 'A', 4096)
  db.remember(a.origin, 'B', 8192)
  assert.equal(db.cached(a.origin), undefined)
  assert.equal(db.cached(a.origin, 'A')?.context, 4096)
  db.invalidate(a.origin, 'A')
  assert.equal(db.cached(a.origin, 'B')?.context, 8192)
})
test('restoring A after B at the same endpoint preserves A identity', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const bind = (m: Deployment) => {
    const x = { ...m }
    restoreDeployment(x, { hardware: 'gpu', revision: 'v1' }, db)
    return x.cache?.change
  }
  assert.equal(bind(a), 'first-seen')
  assert.equal(bind(b), 'first-seen')
  assert.equal(bind(a), 'unchanged')
})
test('recovery grades stay separate from primary grades in both directions', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  for (const [first, second] of [
    [a, c],
    [c, a],
  ]) {
    db.reserve(first.model, 0, 0, 'Balanced', { difficulty: 1 })
    db.record(first.model, 1, first.kind, 'invalid', 0, 0, 10, first.model, 'math-v1')
    db.record(first.model, 2, second.kind, 'verified', 0, 0, 20, second.model, 'math-v1')
    db.finish(first.model, 0, 'ok')
  }
  for (const m of [a, c]) {
    assert.deepEqual(db.evidence(m.model, 'math-v1'), { samples: 1, passes: 0 })
    assert.deepEqual(db.evidence(m.model, 'math-v1', 0, 1, 2), { samples: 1, passes: 1 })
  }
})
test('equally suitable models sharing a URL have deterministic tie-breaking', () => {
  assert.equal(plan([b, a], task, {})?.first.model, plan([a, b], task, {})?.first.model)
})
test('admission reserves actual output cap and avoids unbounded long input', () => {
  const fit = task.tokens - 512 + 1024 + 128
  const m = { ...a, context: fit, maxOutput: 1024 }
  assert.ok(plan([m], task, {}))
  assert.equal(plan([{ ...m, context: fit - 1 }], task, {}), undefined)
  const long = analyze([{ role: 'user', content: '长'.repeat(4096) }])
  assert.equal(plan([a, { ...c, context: 32000 }], long, {})?.first.kind, 'cloud')
  assert.equal(plan([a], long, {}), undefined)
})
test('a checked cloud error can recover on a qualified local model', async (t) => {
  const trace: string[] = []
  const l = await provider('L', [{ text: '9' }], trace)
  const r = await provider('C', [{ text: '8' }], trace)
  const server = gateway('', '', {
    models: [
      { ...a, origin: l.url },
      { ...c, origin: r.url },
    ],
    policy: {},
    ledger: new Ledger(),
    token: 'synthetic',
  })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    l.close()
    r.close()
  })
  assert.equal((await post(url, { model: 'auto', messages })).status, 200)
  assert.deepEqual(trace, ['C', 'L'])
})
test('honors retry exclusions, deadlines and alternate context', () => {
  for (const policy of [{ noRetry: true }, { deadline: 1 }, { disableColdTrial: true }]) {
    assert.equal(plan([a, c], task, policy)?.second, undefined)
  }
  assert.equal(plan([{ ...a, eta: 43200 }, c], task, {})?.second, undefined)
  assert.equal(plan([{ ...a, eta: undefined }, c], task, {})?.second, undefined)
  assert.equal(plan([{ ...a, context: 100 }, c], task, {})?.second, undefined)
  assert.equal(
    plan([a, c], analyze([{ role: 'user', content: 'Tell me a story' }]), {})?.second,
    undefined,
  )
})
test('quota reservations isolate groups and include in-flight requests', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const reserve = (id: string, group: string) =>
    db.reserve(id, 0, 0, 'Balanced', {}, 1, undefined, group)
  assert.ok(reserve('one', 'x'))
  assert.equal(reserve('two', 'x'), false)
  assert.ok(reserve('three', 'y'))
  db.record('one', 1, 'cloud', 'error', 0, 0, 1)
  db.finish('one', 0, 'failed')
  assert.equal(reserve('four', 'x'), false)
})
test('a throttled account cannot leak its credential or block another account', async (t) => {
  const x = await fake([429]),
    y = await fake(['9'])
  const models = [
    { ...c, origin: x.url, maxOutput: 1000 },
    { ...c, origin: y.url, eta: 3 },
  ]
  const ledger = new Ledger()
  t.after(() => {
    x.close()
    y.close()
  })
  assert.throws(() => gateway('', '', { models, policy: {}, ledger, token: 'shared' }), /credentials/)
  const connections = new Map([
    [x.url, { token: 'first', group: 'x' }],
    [y.url, { token: 'second', group: 'y' }],
  ])
  const server = gateway('', '', { models, policy: {}, ledger, connections })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  assert.equal((await post(url, { model: 'auto', messages })).status, 429)
  assert.equal((await post(url, { model: 'auto', messages })).status, 200)
  assert.deepEqual(
    x.requests.map((r) => r.token),
    ['Bearer first'],
  )
  assert.equal((x.requests[0].body as { max_tokens: number }).max_tokens, 1000)
  assert.deepEqual(
    y.requests.map((r) => r.token),
    ['Bearer second'],
  )
})
test('shrinking a recovery window during the primary call prevents dispatch', async (t) => {
  const blocker = gate(),
    trace: string[] = []
  const local = await provider('L', [{ text: '9' }], trace)
  const cloud = await provider('C', [{ text: '8', gate: blocker }], trace)
  const models = [
    { ...a, origin: local.url, context: 8192 },
    { ...c, origin: cloud.url },
  ]
  const server = gateway('', '', { models, policy: {}, ledger: new Ledger(), token: 'synthetic' })
  const url = await listen(server)
  t.after(() => {
    blocker.release()
    server.close()
    server.closeAllConnections()
    local.close()
    cloud.close()
  })
  const response = post(url, { model: 'auto', messages })
  await blocker.entered
  models[0].context = 64
  blocker.release()
  assert.equal((await response).status, 502)
  assert.deepEqual(trace, ['C'])
})
