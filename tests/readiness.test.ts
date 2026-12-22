import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { reconcile } from '../scripts/history.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, plan, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { predict, selectNext } from '../src/profile.ts'
import { gateway } from '../src/router.ts'
import { fake, listen, post } from './fake.ts'
import { deploymentRegistry } from '../src/registry.ts'

const taskFor = (content: string) => analyze([{ role: 'user', content }])
const model: Deployment = {
  kind: 'local',
  model: 'one',
  origin: 'one',
  fingerprint: 'one',
  quality: 0.8,
  eta: 1,
  cost: 0,
}
test('M2 operation depth transfers to new numeric and ordering phrasing', () => {
  for (const [content, family, difficulty] of [
    ['What is 32 + 11?', 'math', 1],
    ['Compute 12 + 5 * 7.', 'math', 2],
    ['Evaluate (27 - 3) * 4 + 6.', 'math', 3],
    ['Divide 48 by 6, then add 9.', 'math', 2],
    ['Ari precedes Bo. Bo precedes Cy. Who is second?', 'reasoning', 2],
    ['Mia precedes Jay. Jay precedes Amy. Amy precedes Kai. Who is third?', 'reasoning', 3],
    ['Explain the history of 2023-10-02.', 'text', 1],
    ['Write a story about a race where Amy precedes Kai.', 'text', 1],
  ] as const) {
    const q = taskFor(content)
    assert.deepEqual([q.family, q.difficulty], [family, difficulty], content)
    assert.equal(q.check, undefined)
  }
})
test('M5 fresh queue must not be hidden by stale p95 on a busy deployment', () => {
  const q = taskFor('Say hello')
  const first = {
    ...model,
    eta: 5,
    queue: 4,
    operations: { samples: 30, outages: 0, retryable: 0, p95: { direct: 1.2 } },
  }
  const alt = { ...model, model: 'two', origin: 'two', fingerprint: 'two', eta: 2, cost: 10 }
  assert.equal(plan([first], q, {})?.p95, 5.2)
  assert.equal(plan([first, alt], q, { softTarget: 3, noRetry: true })?.first.model, 'two')
  assert.equal(plan([first], q, {})?.p95, 5.2)
})
test('M4 independent primary grades generalize across requests in the same bounded family only', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const q = taskFor('What is 30 + 2? Return only the number.')
  const other = taskFor('What is 12 + 7? Return only the number.')
  for (let i = 0; i < 24; i++) {
    const id = 'q' + i
    db.reserve(id, 0, 0, 'Balanced', {
      family: q.family,
      difficulty: q.difficulty,
      need: q.need,
      reviewBand: 'bounded-v1',
    })
    db.record(id, 1, 'local', 'unknown', 0, 0, 100, 'one', null)
    assert.throws(() => db.grade(id, false))
    db.finish(id, 0, 'ok')
    db.grade(id, false)
    assert.throws(() => db.grade(id, true))
  }
  const result = predict(model, other, db)
  assert.ok(result.quality! < 0.25)
  assert.equal(result.evidence?.production, 24)
  assert.equal(result.evidence?.source, 'reviewed')
  for (const task of [
    taskFor('What is 1 + 2 + 3? Return only the number.'),
    taskFor('Explain the math.'),
    taskFor('Calculate 3 + 1. Integer only.'),
  ])
    assert.equal(predict(model, task, db).evidence, undefined)
  for (const content of [
    'Evaluate 11 + 3 * 2. Return only the number.',
    'Evaluate (11 + 4) * 3 - 2. Return only the number.',
  ]) {
    const harder = taskFor(content)
    const caution = predict(model, harder, db)
    assert.equal(caution.evidence, undefined)
    assert.equal(caution.easierFailure, true)
    const alternative = { ...model, model: 'two', fingerprint: 'two', origin: 'two', eta: 2 }
    assert.equal(plan([caution, alternative], harder, { noRetry: true })?.first.model, 'two')
    assert.equal(plan([caution], harder, {})?.first.model, 'one')
  }
  assert.equal(predict({ ...model, fingerprint: 'changed' }, other, db).evidence, undefined)
  db.forget('one')
  assert.equal(predict(model, other, db).evidence, undefined)
})
test('M6 same-origin account totals reconcile without credentials or confusing reservations with charges', async (t) => {
  const primary: Deployment = {
    ...model,
    origin: 'https://example.org/v1',
    kind: 'cloud',
    provider: 'private',
    cost: 50,
  }
  const { models, connections } = deploymentRegistry(
    JSON.stringify([{ model: 'two', url: primary.origin, account: 'TEAM', group: 'team', cost: 7 }]),
    { ENVOY_REMOTE_TEAM_TOKEN: 'secondary-secret' },
    primary,
    'primary-secret',
  )
  const db = new Ledger()
  const server = gateway('', '', {
    models: [primary, ...models],
    connections,
    ledger: db,
    policy: { budget: 14 },
    cloudFetch: async (_, init) => {
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer secondary-secret')
      return Response.json({ choices: [{ message: { role: 'assistant', content: 'ok' } }] })
    },
  })
  const base = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  assert.equal((await post(base)).status, 200)
  assert.equal((await post(base)).status, 200)
  assert.equal((await post(base)).status, 429)
  assert.deepEqual(db.billing(), [{ account: 'TEAM', calls: 2, microdollars: 14 }])
})

test('M6 reconciliation reports extra, missing, unmatched or ambiguous account rows', () => {
  const line = { account: 'TEAM', calls: 3, microdollars: 45 }
  assert.deepEqual(reconcile([line], [line]), [])
  assert.deepEqual(reconcile([line], [{ ...line, calls: 2, microdollars: 40 }]), [
    { account: 'TEAM', calls: 1, microdollars: 5 },
  ])
  assert.equal(reconcile([line], [{ ...line, account: 'OTHER' }]).length, 2)
  assert.equal(reconcile([{ ...line, account: 'unattributed' }], []).length, 1)
  assert.throws(() => reconcile([], [line, line]))
  assert.throws(() => reconcile([], [{ ...line, microdollars: 1.5 }]))
})

test('M4 gateway records only eligible answers and changes routing after independent validation', async (t) => {
  const a = await fake(Array(21).fill('0')),
    b = await fake(['25'])
  const db = new Ledger()
  const models = [
    { ...model, origin: a.url },
    { ...model, model: 'two', fingerprint: 'two', origin: b.url, eta: 2, secondary: true },
  ]
  const server = gateway('', '', { models, policy: { localOnly: true, noRetry: true }, ledger: db })
  const base = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    a.close()
    b.close()
  })
  const ask = (content: string) => post(base, { model: 'auto', messages: [{ role: 'user', content }] })
  const unrelated = await ask('Write a poem about snow.')
  assert.throws(() => db.grade(unrelated.headers.get('x-request-id')!, true))
  for (let i = 0; i < 20; i++) {
    const response = await ask('Compute ' + (i + 3) + ' + 1. Return only the number.')
    assert.equal(response.status, 200)
    const answer = (await response.json()).choices[0].message.content
    db.grade(response.headers.get('x-request-id')!, answer === String(i + 4))
  }
  const fresh = await ask('Evaluate 12 + 13. Return only the number.')
  assert.equal((await fresh.json()).choices[0].message.content, '25')
  assert.equal(a.requests.length, 21)
  assert.equal(b.requests.length, 1)
})
test('M4 v11 upgrade, restart, minimum support, rollback after new failures and erasure', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'envoy-grade-'))
  const file = join(dir, 'ledger.sqlite')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  new Ledger(file).close()
  const raw = new DatabaseSync(file)
  raw.exec('DROP TABLE grades; PRAGMA user_version=11')
  raw.close()
  let db = new Ledger(file)
  const q = taskFor('Evaluate 9 * 13. Return only the number.')
  const harder = taskFor('Evaluate 2 * 4 + 3. Return only the number.')
  try {
    for (let i = 0; i < 120; i++) {
      const id = 'case' + i
      db.reserve(id, 0, 0, 'Balanced', {
        family: q.family,
        difficulty: q.difficulty,
        need: q.need,
        reviewBand: 'bounded-v1',
      })
      db.record(id, 1, 'local', 'unknown', 0, 0, 30, model.fingerprint, null)
      db.finish(id, 0, 'ok')
      db.grade(id, i < 20)
      if (i === 18) assert.equal(predict(model, q, db).evidence, undefined)
      if (i === 19) {
        db.close()
        db = new Ledger(file)
        assert.ok(predict(model, q, db).evidence!.lower > 0.8)
        assert.equal(predict(model, harder, db).evidence, undefined)
        assert.equal(predict(model, harder, db).easierFailure, undefined)
        assert.equal(predict(model, q, db, false).evidence, undefined)
      }
    }
    assert.equal(predict(model, q, db).evidence?.verifiedPasses, 0)
    assert.equal(predict(model, q, db).evidence?.production, 100)
    db.forget('one')
    assert.equal(predict(model, q, db).evidence, undefined)
  } finally {
    db.close()
  }
})
test('M5 a warning cannot force an otherwise late model ahead of an on-time one', () => {
  const q = taskFor('What is 12 * 4 + 1? Return only the number.')
  const first = { ...model, easierFailure: true }
  const second = { ...model, model: 'two', origin: 'two', fingerprint: 'two', eta: 6 }
  for (const policy of [{ deadline: 3 }, { softTarget: 3 }]) {
    assert.equal(plan([first, second], q, { ...policy, noRetry: true })?.first.model, 'one')
  }
})

test('M6 billing command rejects unresolved reservations and reconciles a fallback after restart', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'envoy-bill-'))
  const file = join(dir, 'ledger.sqlite'),
    invoice = join(dir, 'invoice.json')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const run = () =>
    spawnSync(process.execPath, ['scripts/history.ts', 'billing', file, invoice], { encoding: 'utf8' })
  const db = new Ledger(file)
  try {
    writeFileSync(invoice, '[]')
    db.reserve('inflight', 10, 20, 'Balanced', { accounts: [null, 'SECOND'] })
    db.record('inflight', 1, 'local', 'error', 0, 0, 23, 'x')
    db.record('inflight', 2, 'cloud', 'unknown', 0, 7, 10, 'y')
    const pending = run()
    assert.equal(pending.status, 1)
    assert.equal(JSON.parse(pending.stdout).pending, 1)
    db.finish('inflight', 7, 'ok')
    db.forget('y')
  } finally {
    db.close()
  }
  assert.equal(run().status, 1)
  writeFileSync(invoice, JSON.stringify([{ account: 'SECOND', calls: 1, microdollars: 7 }]))
  const matched = run()
  assert.equal(matched.status, 0, matched.stderr)
  assert.deepEqual(JSON.parse(matched.stdout), { differences: [], pending: 0 })
})

test('M2 an explicit request for a sparse band runs all available probes first', () => {
  const done: { id: string; outcome: string; ms: number }[] = []
  for (let i = 0; i < 3; i++) {
    const next = selectNext(done, 'full', 'continuity', 2)!
    assert.equal(next.family, 'continuity')
    assert.equal(next.level, 2)
    assert.ok(!done.some((r) => r.id === next.id))
    done.push({ id: next.id, outcome: 'pass', ms: 10 })
  }
  assert.notEqual(selectNext(done, 'full', 'continuity', 2)?.family, 'continuity')
})
