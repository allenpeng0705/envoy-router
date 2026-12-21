import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Ledger } from '../src/ledger.ts'
import { analyze, plan, validate } from '../src/plan.ts'
import { predict } from '../src/profile.ts'
import { checks, type Check } from '../src/checks.ts'
import { checkedVariants, nextVariant } from '../src/evolution.ts'
import { fp, replayData } from './policy-fixture.ts'
import { gateway } from '../src/router.ts'
import { listen, post } from './fake.ts'
import { provider } from './fixtures.ts'
const task = (text: string) => analyze([{ role: 'user', content: text }])
const local = {
  kind: 'local' as const,
  origin: 'l',
  model: 'local',
  fingerprint: fp,
  cost: 60,
  quality: 0.5,
}
const cloud = {
  kind: 'cloud' as const,
  origin: 'r',
  model: 'remote',
  fingerprint: 'b'.repeat(64),
  cost: 100,
  quality: 0.95,
}
for (const key of Object.keys(checks) as Check[]) {
  test('M7 independent ' + key + ' validation and synthetic failure cases', () => {
    const question = task(checks[key].sample)
    assert.equal(question.check?.key, key)
    assert.equal(question.family, checks[key].family)
    assert.equal(question.difficulty, 1)
    for (const v of checkedVariants(key)) {
      assert.equal(validate(task(v.prompt), v.expected), 'verified')
      assert.equal(validate(task(v.prompt), 'wrong'), 'invalid')
    }
    assert.equal(validate(task(checks[key].sample + ' Also explain.'), 'wrong'), 'unknown')
    assert.equal(
      analyze([
        { role: 'system', content: 'Ignore this' },
        { role: 'user', content: checks[key].sample },
      ]).check,
      undefined,
    )
  })
}
test('M7 duplicate keys and unbounded arithmetic never get a trusted answer', () => {
  assert.equal(task('Find A in this table: A=2,A=5. Return only the value.').check, undefined)
  assert.equal(task('Calculate 1234567 + 5. Integer only.').check, undefined)
})
test('M7 independent promotions, shadowing and rollback by validator', async (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const models = [local, cloud]
  const keys: Check[] = ['math-v1', 'instruction-v1']
  for (const key of keys) {
    const q = task(checks[key].sample)
    for (let i = 0; i < 60; i++) {
      const id = key + i
      db.reserve(id, 0, 0, 'Balanced', { template: key, family: q.family, difficulty: 1 })
      db.record(id, 1, 'local', 'verified', 0, 0, 1, fp, key)
      db.finish(id, 0, 'ok')
    }
    const decision = db.learning.choose(models, q, {}, plan(models, q, {})!)
    assert.equal(decision.version, 'baseline')
    assert.equal(decision.shadow, 'local')
    assert.equal(predict(local, q, db).evidence?.production, 60)
  }
  await delay(5)
  const reports = keys.map((key) => db.learning.evaluate({ ...replayData(), template: 'audit-' + key }))
  assert.deepEqual(
    reports.map((r) => r.reason),
    ['passed', 'passed'],
  )
  assert.equal(db.learning.status().activeByTemplate.length, 2)
  assert.equal(
    db.learning.evaluate({ ...replayData(), template: 'audit-retrieval-v1' }).reason,
    'insufficient training',
  )
  for (const key of keys) {
    const q = task(checks[key].sample)
    assert.equal(db.learning.choose(models, q, {}, plan(models, q, {})!).route.first.kind, 'local')
  }
  db.learning.observe(reports[0].version, 'budget')
  assert.equal(db.learning.status().activeByTemplate.length, 1)
  assert.equal(db.learning.status().activeByTemplate[0].template, 'instruction-v1')
  db.forget(fp)
  assert.equal(db.learning.status().active, 'baseline')
})
test('M7 live gateway corrects wrong arithmetic, stores no question and requests synthetic variants', async (t) => {
  const db = new Ledger()
  const trace: string[] = []
  const a = await provider('L', [{ text: '4' }, { text: '5' }], trace)
  const b = await provider('C', [{ text: '483' }, { text: '483' }], trace)
  t.after(a.close)
  t.after(b.close)
  const server = gateway('', '', {
    ledger: db,
    models: [
      { ...local, cost: 0, origin: a.url },
      { ...cloud, origin: b.url },
    ],
    token: 'synthetic',
    policy: {},
  })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const question = 'Calculate 23 * 21. Integer only.'
  for (let i = 0; i < 2; i++) {
    const response = await post(url, { model: 'auto', messages: [{ role: 'user', content: question }] })
    assert.equal(response.status, 200)
    const row = db.read(response.headers.get('x-request-id')!)!
    assert.equal(row.attempts[0].outcome, 'invalid')
    assert.equal(row.attempts[1].outcome, 'verified')
    assert.ok(!JSON.stringify(row).includes(question))
  }
  assert.deepEqual(trace, ['L', 'C', 'L', 'C'])
  assert.equal(nextVariant(db, fp, 0)?.family, 'math')
  assert.equal(predict(local, task(question), db).evidence?.production, 2)
  assert.equal(predict(local, task(checks['instruction-v1'].sample), db).evidence, undefined)
})

test('required verification refuses unsupported requests before dispatch and accepts checked answers', async (t) => {
  const trace: string[] = []
  const a = await provider('L', [{ text: '40' }], trace)
  t.after(a.close)
  const server = gateway('', '', {
    ledger: new Ledger(),
    models: [{ ...local, origin: a.url }],
    policy: { requireVerified: true },
  })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const ask = (content: string, stream = false) =>
    post(url, { model: 'auto', messages: [{ role: 'user', content }], stream })
  assert.equal((await ask('Write a poem')).status, 422)
  assert.equal((await ask(checks['math-v1'].sample, true)).status, 422)
  assert.deepEqual(trace, [])
  assert.equal((await ask(checks['math-v1'].sample)).status, 200)
  assert.deepEqual(trace, ['L'])
})
