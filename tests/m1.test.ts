import test from 'node:test'
import assert from 'node:assert/strict'
import { openAI, charge, sendOpenAI, quote } from '../src/cloud.ts'
import { analyze, plan } from '../src/plan.ts'
import { discoverLocal } from '../src/discovery.ts'
import { Ledger } from '../src/ledger.ts'
import { provider } from './fixtures.ts'
const task = analyze([{ role: 'user', content: 'Hello' }])
test('cloud is explicit and cannot use an arbitrary host', () => {
  assert.equal(openAI({ OPENAI_API_KEY: 'sentinel' }), undefined)
  assert.equal(openAI({ ENVOY_OPENAI: '1', LOCAL_ONLY: '1' }), undefined)
  assert.throws(() => openAI({ ENVOY_OPENAI: '1' }))
  assert.throws(() => openAI({ ENVOY_OPENAI: '1', OPENAI_API_KEY: 'x', BUDGET: '0' }))
  const cfg = openAI({
    ENVOY_OPENAI: '1',
    OPENAI_API_KEY: 'x',
    BUDGET: '50000',
    ENVOY_CLIENT_TOKEN: 'y',
  })!
  assert.equal(cfg.origin, 'https://api.openai.com')
  const priced = quote(cfg, task)
  assert.ok(priced.cost! < priced.ceiling!)
  assert.equal(plan([priced], task, { budget: priced.ceiling! - 1 }), undefined)
  assert.equal(plan([priced], task, { budget: priced.ceiling })?.reserve, priced.ceiling)
})
test('exact token price, ceiling rounding and missing usage', () => {
  assert.equal(charge({ prompt_tokens: 1, completion_tokens: 1 }), 1)
  assert.equal(charge({ prompt_tokens: 1000, completion_tokens: 1000 }), 750)
  assert.equal(charge({ prompt_tokens: -1, completion_tokens: 0 }), undefined)
  assert.equal(charge(undefined), undefined)
})
test('cloud contract pins destination and output size, never follows redirects', async () => {
  const out = await sendOpenAI('x', [], AbortSignal.timeout(1000), async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions')
    assert.equal(options?.redirect, 'error')
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer x')
    assert.equal(JSON.parse(String(options?.body)).max_completion_tokens, 512)
    return Response.json({ choices: [{ message: { content: 'ok' } }] })
  })
  assert.equal(out.choices[0].message.content, 'ok')
  await assert.rejects(
    sendOpenAI('x', [], AbortSignal.timeout(1000), async () => new Response(null, { status: 429 })),
  )
})
test('auto-discovery picks one answering local engine and respects the lowest context', async (t) => {
  const p = await provider('L', [], [])
  t.after(p.close)
  const db = new Ledger()
  t.after(() => db.close())
  const match = await discoverLocal([p.url], db)
  assert.equal(match?.model, 'fixture')
  assert.equal(match?.context, 8192)
  assert.equal(p.calls.length, 0)
})
import { gateway } from '../src/router.ts'
import { listen, payload } from './fake.ts'
test('authorized cloud usage settles exact cost, unknown usage retains the reservation', async (t) => {
  const cfg = openAI({
    ENVOY_OPENAI: '1',
    OPENAI_API_KEY: 'key',
    BUDGET: '20000',
    ENVOY_CLIENT_TOKEN: 'client',
  })!
  const ledger = new Ledger()
  let calls = 0
  const g = gateway('', '', {
    models: [cfg],
    ledger,
    policy: { budget: 20000 },
    clientToken: 'client',
    openAIKey: 'key',
    cloudFetch: async () => {
      calls++
      return Response.json({
        choices: [{ message: { content: 'ok' } }],
        usage:
          calls === 1 ? { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } : undefined,
      })
    },
  })
  const url = await listen(g)
  t.after(() => {
    g.close()
    g.closeAllConnections()
  })
  const send = (token = 'client') =>
    fetch(url + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify(payload),
    })
  assert.equal((await send('wrong')).status, 401)
  for (const amount of [21, 19508]) {
    const r = await send()
    assert.equal(r.status, 200)
    assert.equal(ledger.read(r.headers.get('x-request-id')!)?.spent, amount)
  }
  assert.equal((await send()).status, 429)
  assert.equal(calls, 2)
})
test('deterministic routing respects generated constraints regardless of enumeration order', () => {
  const a = { kind: 'local' as const, origin: 'a', model: 'a', cost: 1, eta: 7, quality: 0.7 }
  const b = { ...a, kind: 'cloud' as const, origin: 'b', model: 'b', cost: 4, eta: 3, quality: 0.95 }
  for (const budget of [0, 1, 3, 4, 5, 6])
    for (const deadline of [2, 3, 6, 7, 10, 11])
      for (const localOnly of [true, false]) {
        const policy = { budget, deadline, localOnly }
        const r = plan([a, b], task, policy)
        assert.deepEqual(r, plan([b, a], task, policy))
        if (r) {
          assert.ok(r.reserve <= budget)
          assert.ok(r.first.eta! <= deadline)
          if (localOnly) assert.ok(r.first.kind === 'local' && !r.second)
          if (r.second) assert.ok(r.first.eta! + r.second.eta! <= deadline)
        }
      }
})
test('configured throughput and queue time affect routing', () => {
  const a = {
    kind: 'local' as const,
    origin: 'a',
    model: 'a',
    cost: 1,
    quality: 0.95,
    timing: { rate: 1, queue: 5, load: 1, prompt: 2, overhead: 1 },
  }
  assert.equal(plan([a], task, {})?.eta, 265)
  assert.equal(plan([a], task, { deadline: 264 }), undefined)
})
test('ambiguous localhost providers are not silently selected', async (t) => {
  const a = await provider('L', [], []),
    b = await provider('L', [], [])
  const ledger = new Ledger()
  t.after(() => {
    a.close()
    b.close()
    ledger.close()
  })
  assert.equal(await discoverLocal([a.url, b.url], ledger), undefined)
})
test('a provider refusal with null content never triggers escalation', async (t) => {
  const trace: string[] = []
  const local = await provider(
    'L',
    [{ raw: JSON.stringify({ choices: [{ message: { refusal: 'declined', content: null } }] }) }],
    trace,
  )
  const cloud = await provider('C', [{ text: 'should not run' }], trace)
  t.after(local.close)
  t.after(cloud.close)
  const g = gateway('', '', {
    models: [
      { kind: 'local', origin: local.url, model: 'local', quality: 0.7, cost: 0 },
      { kind: 'cloud', origin: cloud.url, model: 'other', quality: 0.95, cost: 10 },
    ],
    policy: {},
    token: 'synthetic',
    ledger: new Ledger(),
  })
  t.after(() => {
    g.close()
    g.closeAllConnections()
  })
  const url = await listen(g)
  const r = await fetch(url + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  assert.equal(r.status, 422)
  assert.deepEqual(trace, ['L'])
})
