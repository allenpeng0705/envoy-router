import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { Ledger } from '../src/ledger.ts'
import { Learning } from '../src/learning.ts'
import { variants } from '../src/evolution.ts'
import { seed, replayData, fp } from './policy-fixture.ts'
import { analyze, plan } from '../src/plan.ts'
import { gateway } from '../src/router.ts'
import { listen, post } from './fake.ts'
import { provider } from './fixtures.ts'

test('synthetic checks are reproducible, independent and quarantined', () => {
  const x = variants(2)
  assert.deepEqual(x, variants(20))
  assert.equal(variants(1).accepted.length, 0)
  assert.deepEqual(x.quarantine, ['duplicate', 'ambiguous'])
  assert.deepEqual(
    x.accepted.map((c) => c.expected),
    ['{"due":307}', '{"due":412}', '{"due":null}'],
  )
})
test('holdout gates reject missing outcomes, time leakage, wrong templates, latency and insufficient savings', async (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  seed(db)
  await delay(4)
  const data = replayData()
  const check = (d: typeof data, reason: string) => assert.equal(db.learning.evaluate(d).reason, reason)
  check({ ...data, template: 'invoice-v1' }, 'incomplete or overlapping holdout')
  check({ ...data, pairs: data.pairs.map((x) => ({ ...x, at: 1 })) }, 'insufficient training')
  check({ ...data, pairs: data.pairs.slice(0, 199) }, 'insufficient pairs')
  check(
    { ...data, pairs: data.pairs.map((x) => ({ ...x, local: { ...x.local, ms: 5001 } })) },
    'latency',
  )
  check(
    { ...data, pairs: data.pairs.map((x) => ({ ...x, remote: { ...x.remote, outcome: 'unknown' } })) },
    'incomplete or overlapping holdout',
  )
  check(
    { ...data, pairs: [data.pairs[0], ...data.pairs.slice(0, -1)] },
    'incomplete or overlapping holdout',
  )
  check({ ...data, localCost: 98 }, 'savings')
  assert.equal(db.learning.status().active, 'baseline')
})

test('activation is atomic, upgrades v6 and rolls back immediately for hard violations', async () => {
  const sql = new DatabaseSync(':memory:')
  try {
    Ledger.migrate(sql)
    sql.exec('DROP TABLE policies; PRAGMA user_version=6')
    Ledger.migrate(sql)
    const learning = new Learning(sql)
    sql.exec(
      "CREATE TRIGGER interrupt BEFORE INSERT ON policies BEGIN SELECT RAISE(ABORT,'simulated interrupted activation'); END",
    )
    const d = replayData()
    for (let i = 0; i < 50; i++) {
      sql
        .prepare("INSERT INTO requests VALUES(?,'Balanced',0,0,'ok',?)")
        .run(String(i), JSON.stringify({ difficulty: 2, template: 'invoice-v1' }))
      sql
        .prepare("INSERT INTO attempts VALUES(?,1,'local','verified',0,0,1,?,'due-v1',NULL,10)")
        .run(String(i), fp)
    }
    assert.throws(() => learning.evaluate(d), /simulated/)
    assert.equal(learning.status().active, 'baseline')
    sql.exec('DROP TRIGGER interrupt')
    for (const event of ['privacy', 'budget'] as const) {
      const report = learning.evaluate({ ...d, localCost: event === 'privacy' ? 60 : 59 })
      assert.equal(report.reason, 'passed')
      learning.observe(report.version, event)
      assert.equal(learning.status().active, 'baseline')
    }
  } finally {
    sql.close()
  }
})

const input = {
  model: 'auto',
  messages: [
    {
      role: 'user',
      content: 'Return JSON with the single numeric key due. Subtotal: 41 Amount due: 47',
    },
  ],
}
for (const recovered of [false, true])
  test('gateway shadows and rolls back repeated primary failures, recovered=' + recovered, async (t) => {
    const ledger = new Ledger()
    seed(ledger)
    for (let i = 0; i < 60; i++) {
      // Same difficulty but outside the single-turn training subset (e.g. streamed).
      const id = 'other-subtotal' + i
      ledger.reserve(id, 0, 0, 'Balanced', { difficulty: 2, family: 'invoice' })
      ledger.record(id, 1, 'local', 'invalid', 0, 0, 10, fp, 'due-v1')
      ledger.finish(id, 0, 'failed')
    }
    await delay(5)
    const data = replayData()
    const trace: string[] = []
    const good = { text: '{"due":47}' }
    const failure = recovered ? { text: '{"due":0}' } : 403
    const a = await provider('L', [good, failure, failure], trace)
    const b = await provider('C', [good, good, good, good], trace)
    t.after(a.close)
    t.after(b.close)
    const models = [
      { kind: 'local' as const, model: 'l', origin: a.url, fingerprint: fp, quality: 0.5, cost: 60 },
      {
        kind: 'cloud' as const,
        model: 'r',
        origin: b.url,
        fingerprint: data.remote,
        quality: 0.95,
        cost: 100,
      },
    ]
    const server = gateway('', '', { models, ledger, policy: {}, token: 'synthetic' })
    const url = await listen(server)
    t.after(() => {
      server.close()
      server.closeAllConnections()
    })
    const first = await post(url, input)
    assert.equal(first.status, 200)
    assert.equal(ledger.read(first.headers.get('x-request-id')!)?.decision.shadow, 'local')
    assert.deepEqual(trace, ['C'])
    assert.equal(ledger.learning.evaluate(data).reason, 'passed')
    const task = analyze(input.messages)
    for (const policy of [{ budget: 100 }, { localOnly: true }, { deadline: 5 }]) {
      const candidates = models.map((m) => ({ ...m, eta: m.kind === 'local' ? 10 : 2 }))
      const base = plan(candidates, task, policy)!
      assert.equal(
        ledger.learning.choose(candidates, task, policy, base).route.first.kind,
        base.first.kind,
      )
    }
    assert.equal((await post(url, input)).status, 200)
    for (let i = 0; i < 2; i++) {
      const r = await post(url, input)
      assert.equal(r.status, recovered ? 200 : 422)
      const row = ledger.read(r.headers.get('x-request-id')!)!
      assert.equal(row.spent, recovered ? 160 : 60)
      assert.equal(row.state, recovered ? 'ok' : 'failed')
      if (i === 0) assert.notEqual(ledger.learning.status().active, 'baseline')
    }
    assert.equal(ledger.learning.status().active, 'baseline')
    assert.equal((await post(url, input)).status, 200)
    assert.deepEqual(trace, recovered ? ['C', 'L', 'L', 'C', 'L', 'C', 'C'] : ['C', 'L', 'L', 'L', 'C'])
    assert.equal(ledger.learning.status().active, 'baseline')
  })

test('equivalent replay key ordering cannot reactivate a rolled back version', async (t) => {
  const ledger = new Ledger()
  t.after(() => ledger.close())
  seed(ledger)
  await delay(5)
  const data = replayData()
  const result = ledger.learning.evaluate(data)
  ledger.learning.observe(result.version, 'budget')
  const { pairs, ...rest } = data
  const repeated = ledger.learning.evaluate({ pairs, ...rest })
  assert.equal(repeated.version, result.version)
  assert.equal(ledger.learning.status().active, 'baseline')
})

test('the configured server exposes insufficient evidence without a network call', async (t) => {
  const { startGateway } = await import('./scenarios.ts')
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'replay-'))
  const path = join(dir, 'pairs.json')
  writeFileSync(path, JSON.stringify(replayData()))
  const p = await startGateway({ POLICY_REPLAY: path })
  t.after(async () => {
    await p.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const status = await fetch(p.url + '/router/policy').then((r) => r.json())
  assert.equal(status.active, 'baseline')
  assert.equal(status.last.reason, 'insufficient training')
})

test('settlement counts an outcome once and manual rollback keeps billing intact', async (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  seed(db)
  await delay(3)
  const result = db.learning.evaluate(replayData())
  assert.equal(result.reason, 'passed')
  db.reserve('failed', 10, 10, 'Balanced')
  for (let i = 0; i < 2; i++)
    assert.equal(db.settle('failed', 10, 'failed', result.version, 'invalid'), i === 0)
  assert.equal(db.learning.status().active, result.version)
  db.learning.reset()
  assert.equal(db.learning.status().active, 'baseline')
  assert.equal(db.learning.status().last?.reason, 'operator rollback')
  assert.equal(db.remaining(10), 0)
})
