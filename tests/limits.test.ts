import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { analyze, plan, fitsContext, outputBudget, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { gateway } from '../src/router.ts'
import { fake, listen, post } from './fake.ts'

const guard = 128
const schema = Buffer.byteLength(
  JSON.stringify({
    type: 'json_schema',
    json_schema: {
      name: 'invoice',
      strict: true,
      schema: {
        type: 'object',
        properties: { due: { type: 'number' } },
        required: ['due'],
        additionalProperties: false,
      },
    },
  }),
)
const ask = (content: string) => [{ role: 'user', content }]
const bytes = (messages: { role: string; content: string }[], tools?: unknown) =>
  messages.reduce((n, m) => n + 8 + Buffer.byteLength(m.content), 512) +
  (tools ? Buffer.byteLength(JSON.stringify(tools)) : 0)
const local = (extra: Partial<Deployment> = {}): Deployment => ({
  kind: 'local',
  origin: 'http://127.0.0.1:9',
  model: 'local',
  cost: 0,
  quality: 0.8,
  eta: 1,
  fingerprint: 'local',
  ...extra,
})
const cloud = (extra: Partial<Deployment> = {}): Deployment => ({
  kind: 'cloud',
  origin: 'https://example.org',
  model: 'cloud',
  subscription: true,
  cost: 0,
  quality: 0.95,
  eta: 0.5,
  fingerprint: 'cloud',
  ...extra,
})
const math = ask('Calculate 21 - 12. Integer only.')
const mathTask = analyze(math)
const invoice = ask('Return JSON with the single numeric key due. Amount due: $45')
const invoiceTask = analyze(invoice)

test('M9.7 token estimates count bytes, schema overhead and a 128-token guard', () => {
  const short = ask('Hi')
  assert.equal(analyze(short).tokens, bytes(short))
  assert.equal(analyze(short).tokens - 512, 10)
  const tools = [{ type: 'function', function: { name: 'lookup', parameters: { type: 'object' } } }]
  assert.equal(bytes(short, tools), bytes(short) + Buffer.byteLength(JSON.stringify(tools)))
  const wide = local({ context: 4096, maxOutput: 512 })
  const need = (task: typeof mathTask, m: Deployment) =>
    task.tokens -
    512 +
    (m.structured && task.due !== undefined ? schema : 0) +
    outputBudget(m, task) +
    guard
  assert.equal(fitsContext({ ...wide, context: need(mathTask, wide) }, mathTask), true)
  assert.equal(fitsContext({ ...wide, context: need(mathTask, wide) - 1 }, mathTask), false)
  const structured = local({ context: 4096, maxOutput: 512, structured: true })
  assert.equal(fitsContext({ ...structured, context: need(invoiceTask, structured) }, invoiceTask), true)
  assert.equal(
    fitsContext({ ...structured, context: need(invoiceTask, structured) - 1 }, invoiceTask),
    false,
  )
  assert.equal(plan([{ ...wide, context: mathTask.tokens + guard }], mathTask, {}) !== undefined, true)
  assert.equal(plan([{ ...wide, context: mathTask.tokens + guard - 1 }], mathTask, {}), undefined)
  const long = analyze(ask('长'.repeat(4096)))
  assert.equal(plan([local(), cloud({ context: 32000 })], long, {})?.first.kind, 'cloud')
  assert.equal(plan([local()], long, {}), undefined)
})

test('M9.7 latency limits reject a late primary and keep recovery inside the deadline', async (t) => {
  const fast = local({ eta: 2, quality: 0.7 })
  const slow = local({ origin: 'http://127.0.0.1:8', model: 'slow', eta: 4, quality: 0.95, fingerprint: 'slow' })
  assert.equal(plan([slow], mathTask, { deadline: 4 })?.first.model, 'slow')
  assert.equal(plan([slow], mathTask, { deadline: 3 }), undefined)
  const pair = plan([fast, cloud({ eta: 1 })], mathTask, { deadline: 3 })!
  assert.ok(pair.first.eta! + (pair.second?.eta ?? 0) <= 3)
  assert.equal(plan([cloud({ eta: 2 })], mathTask, { deadline: 1 }), undefined)

  const late = createServer(async (_req, res) => {
    await delay(1500)
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '9' } }] }))
  })
  const url = await listen(late)
  const server = gateway('', '', {
    models: [local({ origin: url, eta: 1 })],
    policy: { deadline: 1, localOnly: true },
    ledger: new Ledger(),
  })
  const gatewayUrl = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    late.close()
    late.closeAllConnections()
    server.closeAllConnections()
  })
  const response = await post(gatewayUrl, { model: 'auto', messages: math })
  assert.equal(response.status, 504)
})

test('M9.7 concurrent metered reservations cannot spend the last units twice', async (t) => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let calls = 0
  const remote = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer synthetic') {
      res.writeHead(403).end()
      return
    }
    calls++
    entered.resolve()
    await release.promise
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '9' } }] }))
  })
  const origin = await listen(remote)
  const ledger = new Ledger()
  const server = gateway('', '', {
    models: [
      cloud({
        origin,
        subscription: false,
        cost: 7,
        ceiling: 7,
        quality: 0.95,
      }),
    ],
    policy: { budget: 7 },
    ledger,
    token: 'synthetic',
  })
  const url = await listen(server)
  t.after(() => {
    release.resolve()
    server.close()
    server.closeAllConnections()
    remote.close()
    remote.closeAllConnections()
  })
  const first = post(url, { model: 'auto', messages: math })
  await entered.promise
  assert.equal((await post(url, { model: 'auto', messages: math })).status, 429)
  release.resolve()
  assert.equal((await first).status, 200)
  assert.equal((await post(url, { model: 'auto', messages: math })).status, 429)
  assert.equal(calls, 1)
  assert.equal(ledger.remaining(7), 0)
})

async function recover(
  t: { after: (fn: () => void) => void },
  models: Deployment[],
  servers: { close: () => void }[],
  policy: Record<string, unknown>,
  connections?: Map<string, { token: string; group: string }>,
) {
  const ledger = new Ledger()
  const server = gateway('', '', { models, policy, ledger, connections })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    for (const s of servers) {
      s.close()
      if ('closeAllConnections' in s) (s as { closeAllConnections: () => void }).closeAllConnections()
    }
  })
  const response = await post(url, { model: 'auto', messages: math })
  const row = ledger.read(response.headers.get('x-request-id')!)!
  return { status: response.status, kinds: row.attempts.map((a) => a.kind), outcomes: row.attempts.map((a) => a.outcome) }
}

test('M9.7 all four recovery directions keep two attempts and stop after refusal', async (t) => {
  const localA = await fake(['8', '9'])
  const localB = await fake(['9'])
  const cloudA = await fake(['8'])
  const cloudB = await fake(['9'])
  t.after(() => {
    localA.close()
    localB.close()
    cloudA.close()
    cloudB.close()
  })

  const ll = await recover(
    t,
    [
      local({ origin: localA.url, model: 'A', quality: 0.7, fingerprint: 'a' }),
      local({ origin: localB.url, model: 'B', quality: 0.95, fingerprint: 'b', secondary: true }),
    ],
    [],
    { localOnly: true },
  )
  assert.equal(ll.status, 200)
  assert.deepEqual(ll.kinds, ['local', 'local'])

  const lcLocal = await fake(['8'])
  const lcCloud = await fake(['9'])
  const lc = await recover(
    t,
    [
      local({ origin: lcLocal.url, quality: 0.7 }),
      cloud({ origin: lcCloud.url, subscription: false, cost: 5, ceiling: 5 }),
    ],
    [lcLocal, lcCloud],
    { budget: 10 },
    new Map([[lcCloud.url, { token: 'synthetic', group: 'paid' }]]),
  )
  assert.equal(lc.status, 200)
  assert.deepEqual(lc.kinds, ['local', 'cloud'])

  const clCloud = await fake(['8'])
  const clLocal = await fake(['9'])
  const cl = await recover(
    t,
    [
      local({ origin: clLocal.url, quality: 0.8, eta: 1 }),
      cloud({ origin: clCloud.url, quality: 0.95, eta: 0.5 }),
    ],
    [clCloud, clLocal],
    {},
    new Map([[clCloud.url, { token: 'synthetic', group: 'included' }]]),
  )
  assert.equal(cl.status, 200)
  assert.deepEqual(cl.kinds, ['cloud', 'local'])

  const ccA = await fake(['8'])
  const ccB = await fake(['9'])
  const cc = await recover(
    t,
    [
      cloud({ origin: ccA.url, model: 'C1', fingerprint: 'c1', eta: 0.4 }),
      cloud({ origin: ccB.url, model: 'C2', fingerprint: 'c2', eta: 1, quality: 0.9 }),
    ],
    [ccA, ccB],
    { cloudRecovery: true },
    new Map([
      [ccA.url, { token: 'one', group: 'a' }],
      [ccB.url, { token: 'two', group: 'b' }],
    ]),
  )
  assert.equal(cc.status, 200)
  assert.deepEqual(cc.kinds, ['cloud', 'cloud'])

  const refused = await fake([403])
  const spare = await fake(['9'])
  const stop = await recover(
    t,
    [
      local({ origin: refused.url, quality: 0.7 }),
      local({
        origin: spare.url,
        model: 'B',
        quality: 0.95,
        fingerprint: 'spare',
        secondary: true,
      }),
    ],
    [refused, spare],
    { localOnly: true },
  )
  assert.equal(stop.status, 422)
  assert.deepEqual(stop.kinds, ['local'])
  assert.equal(spare.requests.length, 0)
})
