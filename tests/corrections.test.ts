import { capabilityFamily } from '../src/plan.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { plan, analyze, type Deployment } from '../src/plan.ts'
import { Scheduler } from '../src/scheduler.ts'
import { Ledger } from '../src/ledger.ts'
import { fake } from './fake.ts'
import { setTimeout as delay } from 'node:timers/promises'
const task = analyze([{ role: 'user', content: 'Calculate 21 - 12. Integer only.' }])
const cloud: Deployment = {
  kind: 'cloud',
  model: 'C',
  origin: 'c',
  cost: 0,
  subscription: true,
  quality: 0.95,
  eta: 0.5,
}
const a: Deployment = {
  kind: 'local',
  model: 'A',
  origin: 'a',
  cost: 0,
  quality: 0.8,
  eta: 1,
  recovery: { samples: 12, failures: 5 },
}
const b: Deployment = { ...a, model: 'B', origin: 'b', recovery: { samples: 12, failures: 0 } }
test('M1 prefer reliable recovery in both directions regardless of order', () => {
  for (const pair of [
    [a, b],
    [b, a],
  ]) {
    assert.equal(plan([cloud, ...pair], task, {})?.second?.model, 'B')
    const primary = { ...a, model: 'P', origin: 'p', quality: 0.7, eta: 0.1 }
    const targets = pair.map((m) => ({ ...m, kind: 'cloud' as const, cost: 20 }))
    assert.equal(plan([primary, ...targets], task, {})?.second?.model, 'B')
  }
})
test('M1 isolated primary failures do not veto good recovery evidence', () => {
  const m = { ...b, operations: { samples: 100, outages: 1, retryable: 1, p95: {} } }
  assert.equal(plan([cloud, m], task, {})?.second?.model, 'B')
  assert.equal(
    plan([cloud, { ...m, operations: { ...m.operations, outages: 90, retryable: 90 } }], task, {})
      ?.second,
    undefined,
  )
})
test('M5 unknown recovery speed stays unknown and competes conservatively', () => {
  const primary = { ...a, quality: 0.7, eta: 0.1 }
  const unknown = { ...cloud, subscription: false, eta: undefined, cost: 10 }
  const r = plan([primary, unknown], task, {})!
  assert.equal(r.second, unknown)
  assert.equal(r.eta, undefined)
  const measured = { ...unknown, origin: 'm', model: 'M', eta: 2 }
  assert.equal(plan([primary, unknown, measured], task, {})?.second, measured)
})
test('M8 either probe allowance can be exhausted independently', { timeout: 5000 }, async (t) => {
  for (const [normal, semantic] of [
    [1, 1],
    [0, 1],
    [1, 0],
  ]) {
    const db = new Ledger(),
      p = await fake(['OK', 'OK', 'OK'])
    const model = { ...b, origin: p.url, fingerprint: 'fp' }
    const s = new Scheduler(db, () => model, 'full', 5, normal, undefined, semantic)
    try {
      s.changed()
      s.requestSummary()
      for (let i = 0; i < 80 && p.requests.length < normal + semantic; i++) await delay(10)
      await delay(80)
      assert.equal(p.requests.length, normal + semantic)
      assert.equal(s.status().summaryDispatched, semantic)
      assert.equal(s.status().capabilityDispatched, normal)
    } finally {
      s.stop()
      p.close()
      db.close()
    }
  }
})
import { bank, probeMessages } from '../src/evaluation.ts'
import { deploymentRegistry } from '../src/registry.ts'
import { predict } from '../src/profile.ts'
import { gateway } from '../src/router.ts'
import { listen, post } from './fake.ts'
test('M2 probe families and difficulty agree with request analysis across the bank', () => {
  for (const item of bank) {
    const t = analyze(probeMessages(item))
    assert.deepEqual([capabilityFamily(t), t.difficulty], [item.family, item.level], item.id)
  }
  for (const [content, level] of [
    ['Add 72 and 14', 1],
    ['Convert 6 hours and 3 minutes to seconds', 2],
    ['From 6 boxes of 8 parts remove 2. How many remain?', 3],
  ] as const) {
    const t = analyze([{ role: 'user', content }])
    assert.deepEqual([capabilityFamily(t), t.difficulty], ['math', level])
  }
})
test('M2 ordering questions and arithmetic paraphrases use the same difficulty scale', () => {
  for (const [content, family, level] of [
    ['Elm comes before Ash. Ash comes before Oak. Who is second?', 'reasoning', 2],
    ['Max is after Lea. Who comes first?', 'reasoning', 1],
    ['What is the sum of 18 and 27?', 'math', 1],
    ['Multiply 27 by 5.', 'math', 1],
    ['Write a story about a child who comes before dawn.', 'text', 1],
  ] as const) {
    const task = analyze([{ role: 'user', content }])
    assert.deepEqual([task.family, task.difficulty], [family, level], content)
  }
})
test('M4 recent timings can teach an unfamiliar family without inventing correctness', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const q = analyze([{ role: 'user', content: 'Write a sonnet about the sea.' }])
  const model = { ...a, eta: undefined, fingerprint: 'x' }
  for (let i = 0; i < 6; i++) {
    const id = String(i)
    db.reserve(id, 0, 0, 'Balanced', { family: q.family, difficulty: q.difficulty, need: q.need })
    db.record(id, 1, 'local', i === 5 ? 'timeout' : 'unknown', 0, 0, 500, 'x', null, {
      ms: i === 5 ? 90000 : 500,
    })
    db.finish(id, 0, i === 5 ? 'failed' : 'ok')
  }
  const learned = predict(model, q, db)
  assert.equal(learned.eta, 0.5)
  assert.equal(learned.evidence, undefined)
  assert.equal(predict(model, task, db).operations?.medianSeconds, undefined)
  db.forget('x')
  assert.equal(predict(model, q, db).eta, undefined)
})
test('M6 metered registry requires an explicit price and honors cumulative reservations', async (t) => {
  const primary = {
    ...cloud,
    origin: 'https://example.org/v1',
    provider: 'private' as const,
    subscription: false,
    cost: 50,
  }
  const entry = { account: 'B', group: 'b', model: 'second', url: 'https://second.example.org', cost: 7 }
  const load = (row: unknown) =>
    deploymentRegistry(JSON.stringify([row]), { ENVOY_REMOTE_B_TOKEN: 'other' }, primary, 'primary')
  for (const cost of [0, -1, undefined, 1.5]) assert.throws(() => load({ ...entry, cost }))
  const { models, connections } = load(entry)
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const calls: string[] = []
  const server = gateway('', '', {
    ledger: new Ledger(),
    models: [primary, ...models],
    connections,
    policy: { budget: 7 },
    cloudFetch: async (url, init) => {
      calls.push(String(url) + ' ' + new Headers(init?.headers).get('authorization'))
      assert.equal(calls.length, 1)
      entered.resolve()
      await release.promise
      return Response.json({ choices: [{ message: { role: 'assistant', content: 'ok' } }] })
    },
  })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const first = post(url)
  try {
    await Promise.race([entered.promise, first.then(() => assert.fail('missing provider call'))])
    assert.equal((await post(url)).status, 429)
  } finally {
    release.resolve()
  }
  assert.equal((await first).status, 200)
  assert.equal((await post(url)).status, 429)
  assert.deepEqual(calls, ['https://second.example.org/v1/chat/completions Bearer other'])
})
test('M5 recent tail reacts to sustained delay but ignores one outlier', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  for (let i = 0; i < 100; i++) {
    const id = String(i)
    db.reserve(id, 0, 0, 'Balanced', { family: 'text', difficulty: 1, need: 'cheap' })
    const ms = i < 98 ? 100 : 3000
    db.record(id, 1, 'local', 'unknown', 0, 0, ms, 'x', null, { ms, routeMs: ms })
    db.finish(id, 0, 'ok')
    if (i === 98) assert.equal(db.operations('x', 'text', 1, 'cheap').p95.direct, 0.1)
  }
  assert.equal(db.operations('x', 'text', 1, 'cheap').p95.direct, 3)
})
test('M3 provider reasoning metadata is removed before strict tool validation', async (t) => {
  const call = { id: 'call_1', type: 'function', function: { name: 'lookup_bin', arguments: '{}' } }
  const answer = {
    role: 'assistant',
    content: null,
    reasoning_content: 'provider-only',
    tool_calls: [call],
  }
  const server = gateway('', '', {
    models: [{ ...cloud, origin: 'https://example.org/v1', provider: 'private', tools: true }],
    token: 'dummy',
    policy: {},
    ledger: new Ledger(),
    cloudFetch: async () =>
      Response.json({ choices: [{ message: answer, finish_reason: 'tool_calls' }] }),
  })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const input = {
    model: 'auto',
    session: 'a',
    workspace: 'w',
    messages: [{ role: 'user', content: 'Find the bin' }],
    tools: [{ type: 'function', function: { name: 'lookup_bin' } }],
  }
  const r = await post(url, input)
  assert.equal(r.status, 200)
  assert.deepEqual((await r.json()).choices[0].message, {
    role: 'assistant',
    content: null,
    tool_calls: [call],
  })
  answer.tool_calls[0].function.name = 'undeclared'
  assert.equal((await post(url, { ...input, session: 'b' })).status, 422)
})
