import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ModelCatalog } from '../src/catalog.ts'
import { anthropic, protocol } from '../src/providers.ts'
import { generate, RateLimited, ProviderDeclined } from '../src/adapter.ts'
import { Ledger } from '../src/ledger.ts'
import { gateway } from '../src/router.ts'
import { listen, post } from './fake.ts'
test('M6 catalog binds model, revision and origin and preserves last good data on refresh and restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'source.json'),
    cache = join(dir, 'active.json')
  const catalog = new ModelCatalog(cache, file)
  const entry = {
    model: 'fixture',
    revision: 'r1',
    origin: 'local',
    context: 4096,
    source: 'https://example.org/model',
    asOf: '2026-12-01',
  }
  const m = {
    kind: 'local' as const,
    origin: 'http://127.0.0.1:9000',
    model: 'fixture',
    revision: 'r1',
    context: 8192,
  }
  const publish = (version: number, entries: unknown[]) =>
    writeFileSync(file, JSON.stringify({ version, entries }))
  publish(2, [entry])
  assert.ok(await catalog.refresh())
  assert.equal(catalog.apply(m).context, 4096)
  assert.equal(catalog.apply({ ...m, context: 1024 }).context, 1024)
  assert.equal(catalog.apply({ ...m, revision: 'r2' }).catalog, undefined)
  assert.equal(catalog.apply({ ...m, kind: 'cloud' }).catalog, undefined)
  assert.equal(catalog.apply({ ...m, model: 'Qwen3.5-9B' }).context, 8192)
  assert.equal(catalog.apply({ ...m, model: 'Qwen3.5-9B' }).catalog?.context, 262144)
  for (const entries of [
    [entry, entry],
    [{ ...entry, context: 0 }],
    [{ ...entry, cost: 0 }],
    [{ ...entry, source: 'https://user:secret@example.org/' }],
  ]) {
    publish(3, entries)
    assert.equal(await catalog.refresh(), false)
  }
  publish(1, [{ ...entry, context: 99999 }])
  assert.equal(await catalog.refresh(), false)
  writeFileSync(file, '{')
  const offline = new ModelCatalog(cache, file)
  await offline.refresh()
  assert.equal(offline.apply(m).context, 4096)
  assert.equal(offline.apply(m).cost, undefined)
})
test('M6 Anthropic contract translates system, usage and stop states and rejects unsafe redirects', async () => {
  const base = 'https://api.anthropic.com/v1'
  const messages = [
    { role: 'system', content: 'rules' },
    { role: 'user', content: 'q' },
  ]
  const call = (transport: typeof fetch) =>
    anthropic(base, 'model', messages, 'test-only', new AbortController().signal, transport)
  const data = await call(async (url, init) => {
    assert.equal(url, base + '/messages')
    assert.equal(init?.redirect, 'error')
    assert.equal(new Headers(init?.headers).get('x-api-key'), 'test-only')
    assert.equal(new Headers(init?.headers).get('authorization'), null)
    const body = JSON.parse(String(init?.body))
    assert.equal(body.system, 'rules')
    assert.deepEqual(body.messages, messages.slice(1))
    return Response.json({
      content: [{ type: 'text', text: 'ok' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 2, output_tokens: 3 },
    })
  })
  assert.equal(data.usage?.total_tokens, 5)
  assert.equal(data.choices[0].message.content, 'ok')
  await assert.rejects(
    call(async () => new Response('', { status: 429 })),
    RateLimited,
  )
  await assert.rejects(
    call(async () => Response.json({ stop_reason: 'refusal' })),
    ProviderDeclined,
  )
  await assert.rejects(
    call(async () => new Response('', { status: 401 })),
    ProviderDeclined,
  )
  assert.equal(protocol('https://api.anthropic.com.example.org/v1'), 'openai-compatible')
})
test('M6 text-only provider cannot receive streamed requests', async (t) => {
  let calls = 0
  const server = gateway('', '', {
    ledger: new Ledger(),
    models: [
      {
        kind: 'cloud',
        model: 'demo',
        origin: 'https://api.anthropic.com/v1',
        protocol: 'anthropic',
        cost: 0,
      },
    ],
    policy: {},
    cloudFetch: async () => {
      calls++
      return new Response()
    },
    token: 'test-only',
  })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  assert.equal(
    (await post(url, { model: 'auto', messages: [{ role: 'user', content: 'hello' }], stream: true }))
      .status,
    503,
  )
  assert.equal(calls, 0)
})
for (const [name, base, path] of [
  ['deepseek', 'https://api.deepseek.com', 'https://api.deepseek.com/chat/completions'],
  [
    'qwen',
    'https://demo.us-east-1.maas.aliyuncs.com/compatible-mode/v1',
    'https://demo.us-east-1.maas.aliyuncs.com/compatible-mode/v1/chat/completions',
  ],
]) {
  test('M6 ' + name + ' preserves approved HTTPS destination', async () => {
    assert.equal(protocol(base), name)
    await generate(
      base,
      'fixture',
      [{ role: 'user', content: 'ping' }],
      new AbortController().signal,
      'test-only',
      false,
      undefined,
      {
        privateHTTPS: true,
        apiURL: true,
        transport: async (url, init) => {
          assert.equal(url, path)
          assert.equal(init?.redirect, 'error')
          assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-only')
          return Response.json({ choices: [{ message: { content: 'ok' } }] })
        },
      },
    )
  })
}
