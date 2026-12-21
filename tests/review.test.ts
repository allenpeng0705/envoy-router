import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { analyze, validate, plan, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { gateway } from '../src/router.ts'
import { discoverLocal } from '../src/discovery.ts'
import { provider } from './fixtures.ts'
import { listen, post } from './fake.ts'
import { startGateway } from './scenarios.ts'

const content = 'Return JSON with the single numeric key due. Amount due: $45'
const task = analyze([{ role: 'user', content }])
const local: Deployment = { kind: 'local', model: 'fixture', origin: '', cost: 0, eta: 1, quality: 0.92 }
const cloud: Deployment = { kind: 'cloud', model: 'fixture', origin: '', cost: 10, quality: 0.98 }

test('only exact, unambiguous user extractions earn verification', () => {
  for (const value of ['{"due":0,"due":45}', '{"due":45.00000000000000001}'])
    assert.equal(validate(task, value), 'invalid')
  assert.equal(validate(task, '{ "due": 45.00 }'), 'verified')
  assert.equal(analyze([{ role: 'assistant', content }]).due, undefined)
  assert.equal(
    analyze([{ role: 'user', content: content.replace('45', '9007199254740993') }]).due,
    undefined,
  )
})

test('measuring local speed preserves a permitted fallback with unknown latency', () => {
  assert.equal(plan([local, cloud], task, {})?.second, cloud)
  assert.equal(plan([local, cloud], task, { localOnly: true })?.second, undefined)
  assert.equal(plan([local, cloud], task, { budget: 0 })?.second, undefined)
})

for (const status of [403, 429, 503, 200])
  test('fallback and budget after local HTTP ' + status, async (t) => {
    const trace: string[] = []
    const l = await provider('L', [status === 200 ? { text: 'ok' } : status], trace)
    const c = await provider('C', [{ text: 'ok' }], trace)
    t.after(l.close)
    t.after(c.close)
    const ledger = new Ledger()
    if (status === 200) assert.ok(ledger.reserve('busy', 10, 10, 'Balanced'))
    const server = gateway('', '', {
      models: [
        { ...local, origin: l.url },
        { ...cloud, origin: c.url, eta: 2 },
      ],
      ledger,
      policy: { budget: 10 },
      token: 'synthetic',
    })
    t.after(() => {
      server.close()
    })
    const res = await post(await listen(server))
    assert.equal(res.status, status === 403 ? 422 : 200)
    assert.deepEqual(trace, status === 403 || status === 200 ? ['L'] : ['L', 'C'])
  })

test('explicit local-only routing and cache respect remote model metadata', async (t) => {
  let calls = 0
  const server = createServer((req, res) => {
    if (req.method === 'POST') calls++
    res.end(JSON.stringify({ data: [{ id: 'fixture', remote_host: 'remote' }] }))
  })
  const url = await listen(server)
  t.after(() => {
    server.close()
  })
  const db = new Ledger()
  t.after(() => db.close())
  db.remember(url, 'fixture', 8192)
  assert.equal(await discoverLocal([url], db, 'fixture', true), undefined)
  assert.equal(db.cached(url), undefined)
  const p = await startGateway({ LOCAL_URL: url, LOCAL_MODEL: 'fixture', LOCAL_ONLY: '1' })
  t.after(() => p.close())
  assert.equal((await post(p.url)).status, 503)
  assert.equal(calls, 0)
})

import { predict, profile } from '../src/profile.ts'
import { manifest, quickCases } from '../src/evaluation.ts'

test('raw extraction probes do not score constrained decoding or predict long output from wall time alone', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const m = { ...local, eta: undefined, fingerprint: 'fixture', structured: true }
  const c = quickCases.find((x) => x.family === 'extraction')!
  const entry = manifest.cases.find((x) => x.id === c.id)!
  db.saveProbe(m.fingerprint, manifest.suite, entry.digest, { id: c.id, outcome: 'fail', ms: 2 })
  assert.equal(profile(m, db).counts.fail, 1)
  assert.equal(profile(m, db).invoice.benchmark, 0)
  assert.equal(predict(m, task, db).quality, m.quality)
  const prediction = predict(m, analyze([{ role: 'user', content: 'Write a long article' }]), db)
  assert.equal(prediction.eta, undefined)
  assert.equal(prediction.timingSource, 'provisional')
})

test('storage faults return an error without terminating the gateway', async (t) => {
  const db = new Ledger()
  const server = gateway('', '', {
    models: [{ ...local, fingerprint: 'fixture' }],
    ledger: db,
    policy: {},
  })
  t.after(() => {
    server.close()
  })
  const url = await listen(server)
  db.recent = () => {
    throw Error('private-marker')
  }
  for (const res of [await post(url), await fetch(url + '/router/profiles')]) {
    assert.equal(res.status, 500)
    assert.ok(!(await res.text()).includes('private-marker'))
  }
  assert.equal((await fetch(url + '/health')).status, 200)
})

test('Economy requires evidence for the selected deployment', () => {
  const result = plan(
    [
      { ...local, quality: 0.6 },
      { ...cloud, eta: 2, samples: 40 },
    ],
    task,
    {},
  )
  assert.equal(result?.first.kind, 'local')
  assert.equal(result?.strategy, 'Balanced')
})

test('explicit cloud suffix cannot enter the local cache even when metadata is offline', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const url = 'http://127.0.0.1:1'
  db.remember(url, 'fixture:cloud')
  return discoverLocal([url], db, 'fixture:cloud', true).then((match) => {
    assert.equal(match, undefined)
    assert.equal(db.cached(url), undefined)
  })
})
