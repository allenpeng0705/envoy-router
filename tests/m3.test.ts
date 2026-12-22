import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { gateway } from '../src/router.ts'
import { Ledger } from '../src/ledger.ts'
import { privateEndpoint, generate } from '../src/adapter.ts'
import { turn } from '../src/session.ts'
import { plan, analyze } from '../src/plan.ts'
import { listen, payload, post } from './fake.ts'
import { event } from './m3.ts'
import { gate } from './fixtures.ts'
const end = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'

test('v5 migration preserves liability and permits a second local attempt', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'v5-'))

  const file = join(dir, 'db')
  const db = new DatabaseSync(file)
  db.exec(
    "CREATE TABLE requests(id TEXT PRIMARY KEY,strategy TEXT,reserved INTEGER,spent INTEGER,state TEXT,decision TEXT);INSERT INTO requests VALUES('r','Balanced',7,NULL,'running',NULL);CREATE TABLE attempts(id TEXT,ordinal INTEGER,kind TEXT,outcome TEXT,units INTEGER,charge INTEGER,elapsed_ms INTEGER,fingerprint TEXT,bucket TEXT,measurement TEXT,recorded INTEGER,PRIMARY KEY(id,ordinal),UNIQUE(id,kind));INSERT INTO attempts VALUES('r',1,'local','error',NULL,0,2,NULL,NULL,NULL,0);PRAGMA user_version=5",
  )
  db.close()
  const l = new Ledger(file)
  t.after(() => {
    l.close()
    rmSync(dir, { recursive: true, force: true })
  })
  assert.equal(l.remaining(10), 3)
  l.record('r', 2, 'local', 'verified', 2, 0)
  assert.equal(l.read('r')?.attempts.length, 2)
  assert.throws(() => l.record('r', 2, 'cloud', 'verified', 2, 0))
})

test('private endpoint requires HTTPS, pinned origin, isolated token and redirect refusal', async () => {
  for (const bad of ['http://example.org', 'https://u:p@example.org', 'https://example.org/x'])
    assert.throws(() => privateEndpoint(bad))
  const transport: typeof fetch = async (url, init) => {
    assert.equal(url, 'https://private.invalid/v1/chat/completions')
    assert.equal(init?.redirect, 'error')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer private')
    assert.deepEqual(JSON.parse(String(init?.body)).messages, payload.messages)
    return Response.json({ choices: [{ message: { content: 'ok' } }] })
  }
  const send = (token?: string) =>
    generate(
      'https://private.invalid',
      'model',
      payload.messages,
      AbortSignal.timeout(500),
      token,
      false,
      undefined,
      { privateHTTPS: true, transport },
    )
  await assert.rejects(send())
  assert.equal((await send('private')).choices[0].message.content, 'ok')
})

test('affinity yields to context exhaustion, latency and revoked permission', () => {
  const task = analyze(payload.messages)
  const a = { kind: 'local' as const, model: 'a', origin: '', cost: 0, quality: 0.95, eta: 2 }
  const b = { ...a, kind: 'cloud' as const, cost: 1, fingerprint: 'b' }
  const policy = { affinity: 'b' }
  assert.equal(plan([a, b], task, policy)?.first, b)
  for (const change of [{ eta: 99 }, { context: 100 }])
    assert.equal(plan([a, { ...b, ...change }], task, policy)?.first, a)
  assert.equal(plan([a, b], task, { ...policy, localOnly: true })?.first, a)
})
test('session checks survive reopen and block an altered or replayed action', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sessions-'))

  const file = join(dir, 'db')
  let l = new Ledger(file)
  const x = { session: 'one', workspace: 'case', messages: payload.messages, local_only: true }
  const answer = {
    role: 'assistant',
    content: '',
    tool_calls: [{ id: 'id', type: 'function' as const, function: { name: 'run', arguments: '{}' } }],
  }
  turn(x, l)!.commit(answer, 'local')
  l.close()
  l = new Ledger(file)
  t.after(() => {
    l.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const y = {
    ...x,
    local_only: false,
    messages: [...x.messages, answer, { role: 'tool', content: 'done', tool_call_id: 'id' }],
    tools: [{ type: 'function' as const, function: { name: 'run' } }],
  }
  assert.ok(turn(y, l)?.restricted)
  assert.equal(turn(y, l)?.accept(answer), false)
  assert.equal(
    turn({ ...y, messages: [{ role: 'user', content: 'changed' }, answer, y.messages[2]] }, l),
    undefined,
  )
})

for (const mode of ['fallback', 'cancel', 'partial'])
  test('stream ' + mode + ' with billing and split UTF-8', { timeout: 7000 }, async (t) => {
    const g = gate()
    const first = createServer((req, res) => {
      if (mode === 'fallback') return res.destroy()
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(event('initial'))
      res.once('close', () => g.closed.resolve())
    })
    const origin = await listen(first)
    t.after(() => {
      first.close()
      first.closeAllConnections()
    })
    let calls = 0
    const remote = createServer(async (req, res) => {
      calls++
      const bytes = Buffer.from(event('猫') + end)
      const cut = bytes.indexOf('猫') + 1
      res.write(bytes.subarray(0, cut))
      await delay(10)
      res.end(bytes.subarray(cut))
    })
    const url = await listen(remote)
    t.after(() => {
      remote.close()
      remote.closeAllConnections()
    })
    const ledger = new Ledger()
    const server = gateway('', '', {
      models: [
        { kind: 'local', origin, model: 'local', cost: 2, quality: 0.8 },
        { kind: 'cloud', model: 'cloud', origin: url, cost: 10, quality: 0.99 },
      ],
      policy: { budget: 12 },
      ledger,
    })
    const base = await listen(server)
    t.after(() => {
      server.close()
      server.closeAllConnections()
    })
    const r = await post(base, { ...payload, stream: true })
    const key = r.headers.get('x-request-id')!
    if (mode === 'fallback') {
      await delay(25)
      assert.match(await r.text(), /猫[\s\S]*\[DONE\]/)
      assert.equal(ledger.read(key)?.spent, 12)
      assert.equal(calls, 1)
    } else {
      if (mode === 'cancel') await r.body!.cancel()
      else {
        first.closeAllConnections()
        assert.match(await r.text(), /stream_interrupted/)
      }
      await g.closed.promise
      for (let i = 0; i < 50 && ledger.read(key)?.state === 'running'; i++) await delay(10)
      assert.equal(ledger.read(key)?.state, mode === 'cancel' ? 'cancelled' : 'failed')
      assert.equal(ledger.read(key)?.spent, 2)
      assert.equal(calls, 0)
    }
  })

import { relay } from '../src/stream.ts'
import { EventEmitter } from 'node:events'
import type { ServerResponse } from 'node:http'
test('slow readers pause stream consumption until drain', async () => {
  const res = Object.assign(new EventEmitter(), {
    headersSent: false,
    writeHead() {
      this.headersSent = true
    },
    write(data: string) {
      sent.push(data)
      return sent.length !== 1
    },
  })
  const sent: string[] = []
  const done = relay(
    new Response(event('one') + event('two') + end),
    res as unknown as ServerResponse,
    AbortSignal.timeout(2000),
  )
  await delay(5)
  assert.equal(sent.length, 1)
  res.emit('drain')
  assert.equal((await done).choices[0].message.content, 'onetwo')
  assert.equal(sent.length, 3)
})

test(
  'cancellation before any chunk stops dispatch and releases the retry reservation',
  { timeout: 5000 },
  async (t) => {
    const g = gate()
    const local = createServer((req, res) => {
      res.once('close', () => g.closed.resolve())
      g.enter()
    })
    const origin = await listen(local)
    t.after(() => {
      local.close()
      local.closeAllConnections()
    })
    const ledger = new Ledger()
    let calls = 0
    const remote = createServer((req, res) => {
      calls++
      res.end()
    })
    const url = await listen(remote)
    t.after(() => {
      remote.close()
      remote.closeAllConnections()
    })
    const server = gateway('', '', {
      models: [
        { kind: 'local', origin, model: 'a', quality: 0.7, cost: 1 },
        { kind: 'cloud', origin: url, model: 'b', quality: 1, cost: 9 },
      ],
      policy: { budget: 10 },
      ledger,
    })
    const base = await listen(server)
    t.after(() => {
      server.close()
      server.closeAllConnections()
    })
    const ctrl = new AbortController()
    const request = fetch(base + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload, stream: true }),
      signal: ctrl.signal,
    })
    await g.entered
    ctrl.abort()
    await assert.rejects(request)
    await g.closed.promise
    assert.equal(calls, 0)
    assert.equal(ledger.remaining(10), 9)
  },
)

test('tools never reserve a retry and unsupported tool endpoints are filtered', async (t) => {
  const ledger = new Ledger()
  let n = 0
  const a = createServer((req, res) => {
    n++
    res.writeHead(503).end()
  })
  const origin = await listen(a)
  t.after(() => {
    a.close()
    a.closeAllConnections()
  })
  const options = {
    models: [
      { kind: 'local' as const, origin, model: 'x', tools: false, cost: 0, quality: 0.7 },
      { kind: 'cloud' as const, origin, model: 'y', tools: false, quality: 0.95, cost: 3 },
    ],
    ledger,
    policy: { budget: 3 },
  }
  const server = gateway('', '', options)
  const base = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const input = {
    ...payload,
    workspace: 'w',
    session: 's',
    tools: [{ type: 'function' as const, function: { name: 'save' } }],
  }
  assert.equal((await post(base, input)).status, 503)
  assert.equal(n, 0)
  options.models.forEach((m) => (m.tools = true))
  const result = await post(base, input)
  assert.equal(result.status, 502)
  assert.equal(n, 1)
  assert.equal(ledger.read(result.headers.get('x-request-id')!)?.reserved, 0)
  const session = turn(input, ledger)!
  const answer = {
    role: 'assistant',
    content: '',
    tool_calls: [{ id: 'call', type: 'function' as const, function: { name: 'save', arguments: '{}' } }],
  }
  assert.ok(session.accept(answer))
  session.commit(answer, 'x')
  const follow = await post(base, {
    ...input,
    tools: undefined,
    messages: [...input.messages, answer, { role: 'tool', tool_call_id: 'call', content: 'done' }],
  })
  assert.equal(follow.status, 502)
  assert.equal(n, 2)
  assert.equal(ledger.read(follow.headers.get('x-request-id')!)?.reserved, 0)
})

test('revoking session access persists even when no subsequent request succeeds', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const x = { ...payload, session: 's', workspace: 'w' }
  const reply = { role: 'assistant', content: 'first' }
  turn(x, db)!.commit(reply, 'cloud')
  const follow = { ...x, messages: [...payload.messages, reply, ...payload.messages] }
  assert.equal(turn(follow, db)?.restricted, false)
  assert.equal(turn({ ...follow, local_only: true }, db)?.restricted, true)
  assert.equal(turn(follow, db)?.restricted, true)
})

import { discoverLocal } from '../src/discovery.ts'
test('secondary discovery follows availability, ambiguous listings and model changes', async (t) => {
  let ids = ['first']
  const server = createServer((req, res) => {
    if (req.url !== '/v1/models' || !ids.length) return void res.writeHead(503).end()
    res.end(JSON.stringify({ data: ids.map((id) => ({ id })) }))
  })
  const origin = await listen(server)
  const db = new Ledger()
  t.after(() => {
    server.close()
    server.closeAllConnections()
    db.close()
  })
  assert.equal((await discoverLocal([origin], db))?.model, 'first')
  ids = []
  assert.equal(await discoverLocal([origin], db), undefined)
  ids = ['first', 'second']
  assert.equal(await discoverLocal([origin], db), undefined)
  assert.equal((await discoverLocal([origin], db, 'second'))?.model, 'second')
})

import { openAI } from '../src/cloud.ts'
test('stream billing settles reported usage and retains maximum liability on interruption', async (t) => {
  const model = openAI({
    ENVOY_OPENAI: '1',
    OPENAI_API_KEY: 'upstream',
    ENVOY_CLIENT_TOKEN: 'sentinel',
    BUDGET: '50000',
  })!
  const ledger = new Ledger()
  let attempts = 0
  const server = gateway('', '', {
    ledger,
    models: [model],
    clientToken: 'sentinel',
    openAIKey: 'upstream',
    policy: { budget: 50000 },
    cloudFetch: async (url, init) => {
      attempts++
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer upstream')
      const body = JSON.parse(String(init?.body))
      assert.equal(body.stream_options.include_usage, true)
      const usage =
        'data: {"choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":10,"total_tokens":1010}}\n\n'
      return new Response(
        event('ok') + (attempts === 1 ? end.replace('data: [DONE]', usage + 'data: [DONE]') : ''),
      )
    },
  })
  const base = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  for (const expected of [156, 19508]) {
    const response = await post(base, { ...payload, stream: true })
    assert.match(await response.text(), expected === 156 ? /\[DONE\]/ : /stream_interrupted/)
    const row = ledger.read(response.headers.get('x-request-id')!)!
    assert.equal(row.spent, expected)
    assert.equal(row.attempts[0].units, expected === 156 ? 1010 : null)
  }
  assert.equal(attempts, 2)
})

test('a failed initial private session cannot be retried as public', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const x = { ...payload, session: 'first', workspace: 'w' }
  assert.ok(turn({ ...x, local_only: true }, db)?.restricted)
  const retry = turn(x, db)!
  assert.ok(retry.restricted)
  retry.commit({ role: 'assistant', content: 'ok' }, 'local')
})

test('a costly secondary cannot hide a viable cloud retry', () => {
  const a = { kind: 'local' as const, model: 'a', origin: '', cost: 1, quality: 0.7, eta: 1 }
  const b = { ...a, model: 'b', secondary: true, quality: 0.91, cost: 10 }
  const c = { ...b, model: 'c', kind: 'cloud' as const, secondary: false, cost: 6, quality: 0.99 }
  const result = plan([a, b, c], analyze(payload.messages), { budget: 10 })
  assert.equal(result?.first, a)
  assert.equal(result?.second, c)
})

test('unexpected tool calls in a stream stop fallback before any text', async (t) => {
  const first = createServer((req, res) =>
    res.end('data: {"choices":[{"delta":{"tool_calls":[{}]}}]}\n\n'),
  )
  const origin = await listen(first)
  t.after(() => {
    first.close()
    first.closeAllConnections()
  })
  let calls = 0
  const second = createServer((req, res) => {
    calls++
    res.end(event('unsafe') + end)
  })
  const url = await listen(second)
  t.after(() => {
    second.close()
    second.closeAllConnections()
  })
  const server = gateway('', '', {
    models: [
      { kind: 'local', origin, model: 'a', cost: 0, quality: 0.7 },
      { kind: 'cloud', origin: url, model: 'b', cost: 1, quality: 1 },
    ],
    ledger: new Ledger(),
    policy: {},
  })
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const r = await post(await listen(server), { ...payload, stream: true })
  assert.equal(r.status, 422)
  assert.equal(calls, 0)
})

import { spawnSync } from 'node:child_process'
test('a remote endpoint cannot be redeclared as local under local-only routing', () => {
  const result = spawnSync(process.execPath, ['--import', './tests/offline.ts', 'src/server.ts'], {
    timeout: 2500,
    encoding: 'utf8',
    env: {
      SystemRoot: process.env.SystemRoot,
      LEDGER_PATH: ':memory:',
      PORT: '0',
      LOCAL_ONLY: '1',
      LOCAL_URL: 'http://127.0.0.1:1',
      LOCAL_MODEL: 'm',
      REMOTE_URL: 'HTTP://127.0.0.1:1/',
    },
  })
  assert.match(result.stderr, /Use distinct endpoints/)
  assert.equal(result.stdout, '')
})
