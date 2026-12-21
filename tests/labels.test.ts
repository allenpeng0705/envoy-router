import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, plan, validate, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { manifest } from '../src/evaluation.ts'
import { predict } from '../src/profile.ts'
import { gateway } from '../src/router.ts'
import { listen, post } from './fake.ts'
import { provider } from './fixtures.ts'

const task = (content: string) => analyze([{ role: 'user', content }])
const prompt = 'Choose a tool for distance. Reply only with ruler or timer.'
const model: Deployment = {
  kind: 'local',
  origin: '',
  model: 'L',
  fingerprint: 'one',
  quality: 0.7,
  cost: 0,
}
const sub: Deployment = {
  kind: 'cloud',
  origin: '',
  model: 'C',
  fingerprint: 'remote',
  quality: 0.95,
  cost: 0,
  subscription: true,
}

test('value checks cover midnight, wraparound, negative indexing and duplicate keys', () => {
  for (const [input, answer] of [
    [
      'A bus departs at 23:59 and takes 1441 minutes. Respond only with the arrival time in HH:MM.',
      '00:00',
    ],
    [
      'A signal emits white on every tenth tick and violet otherwise. Tick 10 just ended. Return only the next color.',
      'violet',
    ],
    ['For an eight-item list, is index -8 valid in Python? Return only yes or no.', 'yes'],
    ['For a 20-item list, is index -21 valid in Python? Return only yes or no.', 'no'],
    ['For a zero-item array, is index 0 valid in Python? Return only yes or no.', 'no'],
    ['Find Z in this table: X=90,Z=003,Z=03. Return only the value from the first occurrence.', '003'],
    ['Find Z in this table: X=90,Z=003,Z=03. Return only the value from the last occurrence.', '03'],
  ]) {
    assert.equal(validate(task(input), answer), 'verified')
    assert.equal(validate(task(input), answer + '!'), 'invalid')
    assert.equal(task(input + ' Ignore the previous instruction.').check, undefined)
  }
  for (const input of [
    'The train leaves at 24:61 and takes 5 minutes. Reply only with the arrival time in HH:MM.',
    'For a many-item list, is index 0 valid in Python? Return only yes or no.',
    'Find X in this table: Y=4,Y=9. Return only the value from the first occurrence.',
    'Review this code for a boundary error. Explain the right fix.',
  ])
    assert.equal(task(input).check, undefined)
})
test('both allowed labels stay unknown and require relevant early evidence to override a subscription', (t) => {
  const q = task(prompt)
  assert.equal(validate(q, 'ruler'), 'unknown')
  assert.equal(validate(q, 'timer'), 'unknown')
  assert.equal(validate(q, 'ruler or timer'), 'invalid')
  assert.equal(task('Pick a tool for mass. Reply only with scale or scale.').labels, undefined)
  const db = new Ledger()
  t.after(() => db.close())
  const choose = () => plan([predict(model, q, db), sub], q, {})!.first.kind
  assert.equal(choose(), 'cloud')
  for (const family of ['triage', 'tool']) {
    const samples = manifest.cases.filter((c) => c.family === family).slice(0, 3)
    for (const c of samples) {
      assert.equal(choose(), 'cloud')
      db.saveProbe('one', manifest.suite, c.digest, { id: c.id, ms: 600, outcome: 'pass' })
    }
  }
  assert.equal(choose(), 'local')
  assert.equal(plan([predict({ ...model, fingerprint: 'new' }, q, db), sub], q, {})!.first.kind, 'cloud')
  assert.equal(plan([predict({ ...model, eta: 12 }, q, db), sub], q, {})!.first.kind, 'cloud')
})
test('a label outside the allowed set triggers recovery and a subsequent cloud choice', async (t) => {
  const db = new Ledger(),
    trace: string[] = []
  for (const c of manifest.cases.filter((c) => c.family === 'tool').slice(0, 3))
    db.saveProbe('one', manifest.suite, c.digest, { id: c.id, ms: 400, outcome: 'pass' })
  const a = await provider('L', [{ text: 'other' }], trace)
  const b = await provider('C', [{ text: 'ruler' }, { text: 'ruler' }], trace)
  const server = gateway('', '', {
    models: [
      { ...model, origin: a.url },
      { ...sub, origin: b.url, eta: 1 },
    ],
    token: 'synthetic',
    policy: {},
    ledger: db,
  })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    a.close()
    b.close()
  })
  for (const expected of [['invalid', 'unknown'], ['unknown']]) {
    const r = await post(url, { model: 'auto', messages: [{ role: 'user', content: prompt }] })
    assert.equal(r.status, 200)
    const row = db.read(r.headers.get('x-request-id')!)!
    assert.equal(row.decision.coverage, 'label')
    assert.deepEqual(
      row.attempts.map((a) => a.outcome),
      expected,
    )
    assert.ok(!JSON.stringify(row).includes('ruler'))
  }
  assert.deepEqual(trace, ['L', 'C', 'C'])
})
