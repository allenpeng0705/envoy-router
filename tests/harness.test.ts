import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { gate, provider, Clock, verifyTrace } from './fixtures.ts'

test('runner fails on empty or broken suites and blocks external sockets', () => {
  for (const mode of ['empty', 'failure', 'external']) {
    const p = spawnSync(
      process.execPath,
      [
        '--import',
        './tests/offline.ts',
        '--input-type=module',
        '-e',
        mode === 'empty'
          ? "import {required} from './tests/fixtures.ts';required([])"
          : mode === 'failure'
            ? "import test from 'node:test'; test('bad',()=>{throw Error('intentional')})"
            : "import net from 'node:net';net.connect(443,'example.invalid')",
      ],
      { encoding: 'utf8' },
    )
    assert.equal(p.status, 1)
    assert.match(
      p.stdout + p.stderr,
      new RegExp({ empty: 'empty suite', failure: 'intentional', external: 'offline only' }[mode]!),
    )
  }
})

test('scripted providers isolate auth, capture traffic and simulate faults', async (t) => {
  const trace: string[] = []
  const local = await provider(
    'L',
    [{ text: 'hello', units: 7 }, { raw: '{' }, 429, 503, 'disconnect'],
    trace,
  )
  t.after(local.close)
  const cloud = await provider('C', [{ text: 'ok', units: 3 }], trace)
  t.after(cloud.close)
  const send = (url: string, key = '') =>
    fetch(url + '/v1/chat/completions', {
      method: 'POST',
      headers: key ? { authorization: key } : {},
      body: '{"model":"fixture"}',
    })
  assert.equal((await fetch(local.url + '/v1/models').then((r) => r.json())).data[0].id, 'fixture')
  assert.equal((await fetch(local.url + '/health')).status, 200)
  assert.equal((await send(local.url, 'Bearer synthetic')).status, 403)
  assert.equal((await send(cloud.url)).status, 403)
  assert.equal((await send(local.url).then((r) => r.json())).usage.total_tokens, 7)
  assert.equal((await send(cloud.url, 'Bearer synthetic')).status, 200)
  verifyTrace('L>C', trace, 10, local.units() + cloud.units())
  assert.throws(() => verifyTrace('C>L', trace, 10, 10))
  assert.throws(() => verifyTrace('L>C', trace, 10, 20))
  assert.throws(() => verifyTrace('L>C', trace, 10, 10, 'private-marker'))
  await assert.rejects(send(local.url).then((r) => r.json()))
  for (const code of [429, 503]) assert.equal((await send(local.url)).status, code)
  await assert.rejects(send(local.url))
  assert.equal((await send(local.url)).status, 409)
  assert.equal(local.calls[0].method, 'POST')
  assert.equal(local.calls[0].raw, '{"model":"fixture"}')
})

test('simultaneous requests and cancellation with a virtual clock', { timeout: 5000 }, async (t) => {
  const clock = new Clock(100)
  const pending = gate()
  const p = await provider('L', [{ text: 'late', gate: pending }, { text: 'ready' }], [])
  t.after(p.close)
  const c = new AbortController()
  const send = () =>
    fetch(p.url + '/v1/chat/completions', { method: 'POST', body: '{}', signal: c.signal })
  const first = send()
  await pending.entered
  assert.equal((await send()).status, 200)
  clock.advance(60000)
  c.abort()
  await assert.rejects(first)
  pending.release()
  assert.equal(clock.now, 60100)
})

import { catalog, checkIndex, fixtures, replay, startGateway } from './scenarios.ts'
import { existsSync } from 'node:fs'
test('catalog rejects invalid coverage and trace definitions', () => {
  const raw = 'E01,M1,a,b,-,c'
  assert.throws(() => catalog([raw, raw]))
  assert.throws(() => catalog([raw.replace('M1', 'M7')]))
  assert.throws(() => catalog([raw.replace(',-,', ',L**2,')]))
  assert.throws(() => checkIndex(catalog([raw]), {}, ['E01']))
  assert.throws(() => checkIndex(catalog([raw]), fixtures, ['E02']))
})
test(
  'process shutdown cleans scratch storage and replay is deterministic',
  { timeout: 15000 },
  async () => {
    const p = await startGateway({})
    await p.close()
    assert.ok(!existsSync(p.dir))
    assert.deepEqual(await replay('E02'), await replay('E02'))
  },
)
