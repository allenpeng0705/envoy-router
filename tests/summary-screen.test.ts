import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Ledger } from '../src/ledger.ts'
import { Scheduler } from '../src/scheduler.ts'
import {
  summaryBank,
  summarySuite,
  summaryProfile,
  screenSignal,
  nextSummary,
} from '../src/summary-screen.ts'
import { fresh } from '../src/profile.ts'
import { gateway } from '../src/router.ts'
import { gate, provider } from './fixtures.ts'
import { listen, post } from './fake.ts'
const model = {
  kind: 'local' as const,
  origin: '',
  model: 'test',
  fingerprint: 'stable',
  cost: 0,
  quality: 0.7,
}
test('M8.2 a matching phrase is never semantic verification', () => {
  const c = summaryBank[0]
  assert.equal(screenSignal(c, 'Nine crates on Monday, still unpaid.'), 'anchors')
  assert.equal(screenSignal(c, '9 crates Monday, payment received.'), 'conflict')
  assert.equal(screenSignal(c, '12 crates on Friday.'), 'unknown')
  assert.equal(screenSignal(c, 'Delivery Monday, nine boxes. Payment outstanding.'), 'unknown')
  assert.equal(screenSignal(c, '9 crates Monday, payment pending. An invented bonus is due.'), 'anchors')
  assert.equal(screenSignal(c, ''), 'empty')
  assert.equal(new Set(summaryBank.map((c) => c.id)).size, summaryBank.length)
})
test('M8.2 versioned evidence resumes after restart, isolates models and expires', () => {
  const dir = mkdtempSync(join(tmpdir(), 'envoy-summary-'))
  const path = join(dir, 'history.db')
  let db = new Ledger(path)
  try {
    const [a, b, c] = summaryBank
    for (let i = 0; i < 2; i++)
      db.saveProbe('stable', summarySuite, a.digest, { id: a.id, ms: 45, outcome: 'anchors' })
    db.saveProbe(
      'stable',
      summarySuite,
      b.digest,
      { id: b.id, ms: 40, outcome: 'unknown' },
      Date.now() - 7200000,
    )
    db.saveProbe('stable', 'stale', c.digest, { id: c.id, ms: 20, outcome: 'anchors' })
    db.close()
    db = new Ledger(path)
    assert.equal(summaryProfile(model, db).completed, 2)
    assert.equal(summaryProfile({ ...model, provisional: true }, db).completed, 1)
    assert.equal(summaryProfile({ ...model, fingerprint: 'new' }, db).completed, 0)
    assert.equal(nextSummary(model, db)?.id, c.id)
    assert.equal(fresh(model, db).length, 0)
    db.forget(model.fingerprint)
    assert.equal(summaryProfile(model, db).completed, 0)
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
test(
  'M8.2 gateway schedules synthetic local probes only, respects interruption and separate cap',
  { timeout: 6000 },
  async (t) => {
    const db = new Ledger()
    const pending = gate()
    const trace: string[] = []
    const l = await provider(
      'L',
      [{ text: 'discard', gate: pending }, { text: '9 crates Monday pending.' }],
      trace,
    )
    const b = await provider('C', [{ text: 'summary' }, { text: 'summary' }], trace)
    const m = { ...model, origin: l.url }
    const scheduler = new Scheduler(db, () => m, 'full', 30, 0, undefined, 2)
    const server = gateway('', '', {
      models: [
        m,
        {
          kind: 'cloud',
          model: 'sub',
          origin: b.url,
          subscription: true,
          eta: 1,
          cost: 0,
          quality: 0.95,
        },
      ],
      token: 'synthetic',
      ledger: db,
      policy: {},
      scheduler,
      summaryScreen: true,
    })
    const url = await listen(server)
    t.after(() => {
      pending.release()
      scheduler.stop()
      server.close()
      server.closeAllConnections()
      l.close()
      b.close()
    })
    const ask = () =>
      post(url, {
        model: 'auto',
        messages: [
          {
            role: 'user',
            content:
              'Summarize in 64 tokens. <source>The shipment carried PrivateMarker and arrived after the morning rush.</source>',
          },
        ],
      })
    assert.equal((await ask()).status, 200)
    await pending.entered
    assert.equal((await ask()).status, 200)
    await pending.closed.promise
    pending.release()
    while (summaryProfile(m, db).completed < 1) await delay(10)
    assert.deepEqual(trace, ['C', 'B', 'C', 'B'])
    assert.equal(scheduler.status().dispatched, 2)
    assert.equal(summaryProfile(m, db).eligible, false)
    for (const call of l.calls) {
      assert.ok(call.raw.includes(summaryBank[0].prompt))
      assert.ok(!call.raw.includes('PrivateMarker'))
    }
  },
)

test('M8.2 a complete summary screen cannot promote a route or satisfy mandatory verification', async (t) => {
  const ledger = new Ledger()
  for (const c of summaryBank)
    ledger.saveProbe(model.fingerprint, summarySuite, c.digest, { id: c.id, outcome: 'anchors', ms: 25 })
  const trace: string[] = []
  const local = await provider('L', [], trace)
  const cloud = await provider('C', [{ text: 'The shipment arrived.' }], trace)
  const policy = { requireVerified: true }
  const server = gateway('', '', {
    models: [
      { ...model, origin: local.url },
      {
        kind: 'cloud',
        model: 'remote',
        origin: cloud.url,
        quality: 0.95,
        cost: 0,
        subscription: true,
        eta: 1,
      },
    ],
    policy,
    ledger,
    token: 'synthetic',
  })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    local.close()
    cloud.close()
  })
  const request = {
    model: 'auto',
    messages: [
      {
        role: 'user',
        content:
          'Summarize in 64 tokens. <source>The shipment arrived after a delay on a foggy morning.</source>',
      },
    ],
  }
  assert.equal((await post(url, request)).status, 422)
  assert.deepEqual(trace, [])
  policy.requireVerified = false
  const result = await post(url, request)
  assert.equal(result.status, 200)
  const record = ledger.read(result.headers.get('x-request-id')!)!
  assert.equal(record.decision.semantic.reason, 'semantic_no_evidence')
  assert.equal(record.attempts[0].outcome, 'unknown')
  assert.deepEqual(trace, ['C'])
  assert.equal(ledger.learning.status().active, 'baseline')
})
