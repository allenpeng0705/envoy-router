import test from 'node:test'
import assert from 'node:assert/strict'
import { localEndpoint, valid } from '../src/router.ts'
import { payload } from './fake.ts'
import { readFileSync } from 'node:fs'

test('only loopback inference without credentials', () => {
  assert.equal(localEndpoint('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080')
  for (const url of ['http://example.org', 'http://user@127.0.0.1', 'http://127.0.0.1/x'])
    assert.throws(() => localEndpoint(url))
})
test('reject unsupported payloads before inference', () => {
  assert.ok(valid(payload))
  for (const x of [
    null,
    {},
    { ...payload, stream: 'yes' },
    { ...payload, tools: [] },
    { ...payload, messages: [null] },
  ])
    assert.ok(!valid(x))
})
test('scenario catalog has 43 unique ordered IDs', () => {
  const rows = readFileSync('tests/scenarios.csv', 'utf8').trim().split(/\r?\n/).slice(1)
  assert.equal(rows.length, 43)
  rows.forEach((row, i) => assert.equal(row.split(',')[0], 'E' + String(i + 1).padStart(2, '0')))
})
import { plan, estimate, analyze, validate, type Deployment } from '../src/plan.ts'
const local: Deployment = {
  kind: 'local',
  origin: 'http://127.0.0.1:8080',
  model: 'local',
  eta: 43200,
  cost: 0,
  quality: 0.96,
  samples: 30,
  context: 8192,
}
const cloud: Deployment = {
  ...local,
  kind: 'cloud',
  origin: 'http://127.0.0.1:9090',
  model: 'cloud',
  eta: 180,
  cost: 100000,
}
const task = analyze([
  { role: 'user', content: 'Return JSON with the single numeric key due. Amount due: $45' },
])
test('time and price constrain even high quality local routes', () => {
  assert.equal(plan([local, cloud], task, {})?.first.kind, 'cloud')
  assert.equal(plan([local, cloud], task, { background: true, deadline: 50400 })?.first.kind, 'local')
  assert.equal(plan([local], task, { deadline: 240 }), undefined)
  assert.equal(plan([local, cloud], task, { localOnly: true })?.first.kind, 'local')
  assert.equal(plan([cloud], task, { budget: 99999 }), undefined)
  assert.equal(plan([{ ...cloud, cost: undefined }], task, { budget: 100000 }), undefined)
  assert.equal(plan([cloud], task, { budget: 100000 })?.first.kind, 'cloud')
  assert.equal(estimate({ queue: 2, load: 3, prompt: 1, rate: 10, output: 50, overhead: 1 }), 12)
  assert.equal(estimate({ queue: 2, load: 3, prompt: 1, rate: 0, output: 50, overhead: 1 }), undefined)
})
test('quality, timing and fallback reserves', () => {
  const fast = { ...local, eta: 30, quality: 0.7, cost: 20000 }
  const chosen = plan([fast, cloud], task, { deadline: 240 })!
  assert.equal(chosen.second?.kind, 'cloud')
  assert.equal(chosen.cutoff, 60)
  assert.equal(chosen.expected, 50000)
  assert.equal(chosen.reserve, 120000)
  assert.equal(plan([fast, cloud], task, { budget: 100000 })?.first.kind, 'cloud')
  assert.equal(plan([{ ...fast, eta: 90 }, cloud], task, { deadline: 240 })?.first.kind, 'cloud')
  assert.equal(plan([{ ...fast, context: task.tokens + 127 }], task, {}), undefined)
  assert.ok(plan([{ ...fast, context: task.tokens + 128 }], task, {}))
})
test('invoice verification never awards correctness for format alone', () => {
  assert.equal(validate(task, '{"due":45}'), 'verified')
  assert.equal(validate(task, '{"due":42}'), 'invalid')
  assert.equal(validate(task, 'not json'), 'invalid')
  assert.equal(validate(analyze([{ role: 'user', content: 'Extract JSON' }]), '{"due":42}'), 'unknown')
  assert.equal(
    validate(analyze([{ role: 'user', content: 'JSON Amount due: 4 Amount due: 5' }]), '{"due":4}'),
    'unknown',
  )
})
test('only require the due key when the invoice prompt explicitly requests it', () => {
  const invoice = 'Subtotal: $42 Amount due: $45'
  const generic = analyze([{ role: 'user', content: 'Extract JSON. ' + invoice }])
  assert.equal(validate(generic, '{"subtotal":42,"amount":45}'), 'unknown')
  const explicit = analyze([
    { role: 'user', content: 'Return JSON with the single numeric key due. ' + invoice },
  ])
  assert.equal(validate(explicit, '{"due":45}'), 'verified')
  assert.equal(validate(explicit, '{"due":42}'), 'invalid')
})
test('reliable local can still recover a detected failure if there is enough time', () => {
  const route = plan(
    [
      { ...local, eta: 2 },
      { ...cloud, eta: 3 },
    ],
    task,
    { deadline: 10 },
  )
  assert.equal(route?.first.kind, 'local')
  assert.equal(route?.second?.kind, 'cloud')
  assert.equal(
    plan(
      [
        { ...local, eta: 2 },
        { ...cloud, eta: 3 },
      ],
      task,
      { deadline: 4 },
    )?.second,
    undefined,
  )
})
test('an unknown cloud price is not a free route', () => {
  assert.equal(
    plan(
      [
        { ...local, eta: 2, quality: 0.6 },
        { ...cloud, cost: undefined, eta: 3 },
      ],
      task,
      {},
    )?.first.kind,
    'local',
  )
})
