import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { analyze } from '../src/plan.ts'
import { gateway } from '../src/router.ts'
import { Ledger } from '../src/ledger.ts'
import { listen, post } from './fake.ts'

const strataOrigin = process.argv[2] ?? 'http://127.0.0.1:18794'
const strataModel = process.argv[3] ?? 'inkling-2-mini-sq-20'
const ollamaOrigin = process.argv[4] ?? 'http://127.0.0.1:11434'
const ollamaModel = process.argv[5] ?? 'gemma4:latest'
const launch =
  process.env.STRATA_API_KEY ??
  JSON.parse(
    readFileSync(
      process.env.STRATA_LAUNCH ??
        `${process.env.HOME}/.envoyhome/local-engine/strata-xdg/state/strata/launch/sq-20-128k.json`,
      'utf8',
    ),
  ).api_key
assert.equal(typeof launch, 'string')

const math = [{ role: 'user', content: 'Calculate 21 - 12. Integer only.' }]
const invoice = [{ role: 'user', content: 'Return JSON with the single numeric key due. Amount due: $45' }]
const short = [{ role: 'user', content: 'Hi' }]
const cjk = [{ role: 'user', content: '只返回数字：' + '发票金额是四十五元。'.repeat(20) }]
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

async function proxy(target: string, key: string | undefined, rewrite?: (body: any) => any) {
  const calls: unknown[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks)
    if (req.url === '/v1/chat/completions') calls.push(JSON.parse(raw.toString() || '{}'))
    const upstream = await fetch(target + req.url, {
      method: req.method,
      headers: {
        'content-type': 'application/json',
        ...(key ? { authorization: 'Bearer ' + key } : {}),
      },
      body: req.method === 'POST' ? raw : undefined,
    })
    const text = await upstream.text()
    if (rewrite && req.url === '/v1/chat/completions' && upstream.ok) {
      const body = rewrite(JSON.parse(text))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
      return
    }
    res.writeHead(upstream.status, { 'content-type': 'application/json' })
    res.end(text)
  })
  return { url: await listen(server), calls, close: () => server.close() }
}

async function usage(origin: string, model: string, messages: typeof math, key?: string, structured = false) {
  const body: Record<string, unknown> = {
    model,
    messages,
    max_tokens: 32,
    temperature: 0,
  }
  if (structured)
    body.response_format = {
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
    }
  const response = await fetch(origin + '/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(key ? { authorization: 'Bearer ' + key } : {}),
    },
    body: JSON.stringify(body),
  })
  assert.equal(response.status, 200)
  const data = await response.json()
  const prompt = data.usage?.prompt_tokens
  assert.equal(Number.isSafeInteger(prompt), true)
  const estimate = analyze(messages).tokens - 512 + (structured ? schema : 0)
  return { prompt, estimate, bound: estimate + 128, ok: prompt <= estimate + 128 }
}

function wrong(body: any) {
  const message = body?.choices?.[0]?.message
  if (message) message.content = '8'
  return body
}

async function recover(
  models: Parameters<typeof gateway>[2] extends infer O
    ? O extends { models: infer M }
      ? M
      : never
    : never,
  connections: Map<string, { token: string; group: string }> | undefined,
  policy: Record<string, unknown>,
) {
  const ledger = new Ledger()
  const server = gateway('', '', { models, policy, ledger, connections })
  const url = await listen(server)
  try {
    const start = performance.now()
    const response = await post(url, { model: 'auto', messages: math })
    const id = response.headers.get('x-request-id')
    const row = id ? ledger.read(id) : undefined
    return {
      status: response.status,
      ms: Math.round(performance.now() - start),
      kinds: row?.attempts.map((a) => a.kind) ?? [],
      outcomes: row?.attempts.map((a) => a.outcome) ?? [],
    }
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

const tokens = {
  ollamaShort: await usage(ollamaOrigin, ollamaModel, short),
  ollamaCjk: await usage(ollamaOrigin, ollamaModel, cjk),
  ollamaMath: await usage(ollamaOrigin, ollamaModel, math),
  strataShort: await usage(strataOrigin, strataModel, short, launch),
  strataCjk: await usage(strataOrigin, strataModel, cjk, launch),
  strataInvoice: await usage(strataOrigin, strataModel, invoice, launch, true),
}
for (const row of Object.values(tokens)) assert.equal(row.ok, true)

const ollama = await proxy(ollamaOrigin, undefined)
const strata = await proxy(strataOrigin, launch)
const ollamaWrong = await proxy(ollamaOrigin, undefined, wrong)
const strataWrong = await proxy(strataOrigin, launch, wrong)
try {
  const blocked = await recover(
    [
      {
        kind: 'local',
        origin: ollama.url,
        model: ollamaModel,
        cost: 0,
        quality: 0.9,
        eta: 2,
        fingerprint: 'ollama',
      },
    ],
    undefined,
    { localOnly: true, deadline: 1 },
  )
  assert.equal(blocked.status, 504)
  assert.equal(ollama.calls.length, 0)

  const timed = await recover(
    [
      {
        kind: 'local',
        origin: strata.url,
        model: strataModel,
        cost: 0,
        quality: 0.9,
        eta: 2,
        fingerprint: 'strata',
      },
    ],
    undefined,
    { localOnly: true, deadline: 60 },
  )
  assert.equal(timed.status, 200)
  assert.ok(timed.ms < 60000)

  const ll = await recover(
    [
      {
        kind: 'local',
        origin: ollamaWrong.url,
        model: ollamaModel,
        cost: 0,
        quality: 0.7,
        eta: 1,
        fingerprint: 'ollama',
      },
      {
        kind: 'local',
        origin: strata.url,
        model: strataModel,
        cost: 0,
        quality: 0.95,
        eta: 1,
        fingerprint: 'strata',
        secondary: true,
      },
    ],
    undefined,
    { localOnly: true, deadline: 60 },
  )
  assert.equal(ll.status, 200)
  assert.deepEqual(ll.kinds, ['local', 'local'])

  const lc = await recover(
    [
      {
        kind: 'local',
        origin: ollamaWrong.url,
        model: ollamaModel,
        cost: 0,
        quality: 0.7,
        eta: 1,
        fingerprint: 'ollama',
      },
      {
        kind: 'cloud',
        origin: strata.url,
        model: strataModel,
        cost: 0,
        ceiling: 0,
        subscription: true,
        quality: 0.95,
        eta: 1,
        fingerprint: 'strata',
      },
    ],
    new Map([[strata.url, { token: 'cloud', group: 'live' }]]),
    { deadline: 60 },
  )
  assert.equal(lc.status, 200)
  assert.deepEqual(lc.kinds, ['local', 'cloud'])

  const cl = await recover(
    [
      {
        kind: 'local',
        origin: ollama.url,
        model: ollamaModel,
        cost: 0,
        quality: 0.8,
        eta: 1,
        fingerprint: 'ollama',
      },
      {
        kind: 'cloud',
        origin: strataWrong.url,
        model: strataModel,
        cost: 0,
        subscription: true,
        quality: 0.95,
        eta: 0.5,
        fingerprint: 'strata',
      },
    ],
    new Map([[strataWrong.url, { token: 'cloud', group: 'live' }]]),
    { deadline: 60 },
  )
  assert.equal(cl.status, 200)
  assert.deepEqual(cl.kinds, ['cloud', 'local'])

  const cc = await recover(
    [
      {
        kind: 'cloud',
        origin: ollamaWrong.url,
        model: ollamaModel,
        cost: 0,
        subscription: true,
        quality: 0.95,
        eta: 0.4,
        fingerprint: 'ollama',
      },
      {
        kind: 'cloud',
        origin: strata.url,
        model: strataModel,
        cost: 0,
        ceiling: 0,
        subscription: true,
        quality: 0.9,
        eta: 1,
        fingerprint: 'strata',
      },
    ],
    new Map([
      [ollamaWrong.url, { token: 'one', group: 'a' }],
      [strata.url, { token: 'two', group: 'b' }],
    ]),
    { cloudRecovery: true, deadline: 60 },
  )
  assert.equal(cc.status, 200)
  assert.deepEqual(cc.kinds, ['cloud', 'cloud'])

  console.log(
    JSON.stringify(
      {
        engines: {
          ollama: { origin: ollamaOrigin, model: ollamaModel },
          strata: { origin: strataOrigin, model: strataModel },
        },
        tokens,
        latency: { blocked, timed },
        recovery: { ll, lc, cl, cc },
        cloud: 'live local engines in the cloud role on loopback; no paid provider',
      },
      null,
      2,
    ),
  )
} finally {
  ollama.close()
  strata.close()
  ollamaWrong.close()
  strataWrong.close()
}
