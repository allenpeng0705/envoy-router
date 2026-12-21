import assert from 'node:assert/strict'
import test from 'node:test'
import { identity, posterior, profile, predict, selectNext } from '../src/profile.ts'
import { Ledger } from '../src/ledger.ts'
import { analyze } from '../src/plan.ts'
import { manifest, quickCases } from '../src/evaluation.ts'

const local = {
  kind: 'local' as const,
  origin: 'http://127.0.0.1:8080',
  model: 'alias',
  context: 4096,
  quality: 0.8,
}
const config = {
  revision: 'v1',
  quantization: 'q4',
  template: 'template',
  runtime: '1',
  sampling: { temperature: 0 },
}
test('identity is stable and configuration-sensitive, with provisional aliases', () => {
  const first = identity(local, config)
  assert.equal(first.provisional, false)
  assert.equal(first.fingerprint, identity({ ...local }, config).fingerprint)
  for (const change of [
    { revision: 'v2' },
    { quantization: 'q8' },
    { template: 'other' },
    { runtime: '2' },
    { sampling: { temperature: 1 } },
  ])
    assert.notEqual(first.fingerprint, identity(local, { ...config, ...change }).fingerprint)
  assert.notEqual(first.fingerprint, identity({ ...local, context: 8192 }, config).fingerprint)
  assert.ok(identity(local, {}).provisional)
})

test('posterior mean, quantiles and zero-count uncertainty', () => {
  const result = posterior(0.8, 18, 2)
  assert.equal(result.quality, 0.88)
  assert.ok(result.lower < 0.88 && result.upper > 0.88)
  const uniform = posterior(undefined, 0, 0)
  assert.ok(Math.abs(uniform.lower - 0.1) < 1e-6)
  assert.ok(Math.abs(uniform.upper - 0.9) < 1e-6)
  for (const n of [0, 1, 100, 50000]) {
    assert.ok(posterior(0.8, n, 0).upper <= 1)
    assert.ok(posterior(0.8, 0, n).lower >= 0)
  }
})

test('cached probes expire, stay isolated by fingerprint and replace rather than accumulate', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const model = { ...local, ...identity(local, config) }
  const sample = { id: quickCases[0].id, outcome: 'pass', ms: 400, rate: 12 }
  const key = manifest.cases.find((m) => m.id === sample.id)!.digest
  db.saveProbe(model.fingerprint, 'v1', key, sample, 100)
  db.saveProbe(model.fingerprint, 'v1', key, { ...sample, outcome: 'fail' }, 101)
  assert.equal(db.probes(model.fingerprint, 'v1', 0).length, 1)
  assert.equal(db.probes(model.fingerprint, 'v1', 102).length, 0)
  assert.equal(db.probes('other', 'v1', 0).length, 0)
  assert.equal(db.probes(model.fingerprint, 'v2', 0).length, 0)
  assert.equal(db.score(model.fingerprint, 'due-v1', 0.8).samples, 0)
  db.saveProbe(model.fingerprint, 'v1', key, sample)
  const task = analyze([
    { role: 'user', content: 'Return JSON with the single numeric key due. Amount due: $45' },
  ])
  const measured = predict(model, task, db)
  assert.equal(measured.evidence?.benchmark, 1)
  assert.ok(measured.eta! > 1)
  assert.equal(profile(model, db).counts.pass, 1)
  assert.equal(db.forget(model.fingerprint), 1)
  assert.equal(profile(model, db).counts.pass, 0)
})

test('adaptive scheduling keeps quick cases, avoids repeats and prioritizes weak families', () => {
  const done = quickCases.map((c) => ({
    id: c.id,
    outcome: c.family === 'math' ? 'fail' : 'pass',
    ms: 1,
  }))
  assert.equal(selectNext(done, 'quick'), undefined)
  const focused = [...done]
  for (let i = 0; i < 5; i++) {
    const probe = selectNext(focused, 'full', 'redaction')!
    assert.equal(probe.family, 'redaction')
    focused.push({ id: probe.id, outcome: 'pass', ms: 1 })
  }
  assert.notEqual(selectNext(focused, 'full', 'redaction')?.family, 'redaction')
  const next = selectNext(done, 'full')!
  assert.equal(next.family, 'math')
  assert.ok(!done.some((c) => c.id === next.id))
})
test('production evidence can be forgotten and rebuilt without releasing spend', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const model = { ...local, ...identity(local, config) }
  db.reserve('r', 20, 20, 'Balanced')
  db.record('r', 1, 'local', 'verified', 4, 20, 5, model.fingerprint, 'due-v1')
  db.finish('r', 20, 'ok')
  assert.equal(profile(model, db).invoice.production, 1)
  assert.equal(db.forget(model.fingerprint), 1)
  assert.equal(profile(model, db).invoice.production, 0)
  assert.equal(db.read('r')?.spent, 20)
  assert.equal(db.reserve('s', 1, 20, 'Quality'), false)
})
test('changing validator version or replacing prior cannot double-count a production observation', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const model = { ...local, ...identity(local, config) }
  db.reserve('r', 0, 0, 'Balanced')
  db.record('r', 1, 'local', 'verified', 4, 0, 5, model.fingerprint, 'due-v1')
  db.saveProbe(model.fingerprint, 'v1', 'outdated', { id: 'extraction-2-1', ms: 20, outcome: 'fail' })
  assert.equal(profile(model, db).invoice.benchmark, 0)
  const c = manifest.cases.find((c) => c.id === 'extraction-2-1')!
  db.saveProbe(model.fingerprint, 'v1', c.digest, { id: c.id, ms: 20, outcome: 'pass' })
  const before = profile(model, db).invoice
  db.saveProbe(model.fingerprint, 'v1', c.digest, { id: c.id, ms: 20, outcome: 'fail' })
  const after = profile(model, db).invoice
  assert.ok(before.quality > after.quality)
  assert.equal(after.production, 1)
  assert.equal(after.benchmark, 1)
})
test('unknown telemetry stays unknown and empty output does not imply zero speed', () => {
  const m = measure({ usage: { completion_tokens: 0 } }, 20)
  assert.equal(m.rate, undefined)
  assert.equal(m.loadMs, undefined)
  assert.equal(m.promptMs, undefined)
})
import { measure } from '../src/profile.ts'

import { plan } from '../src/plan.ts'
test('bounded hard requests can trust measured local performance without promoting open-ended coding', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const model = { ...local, quality: 0.7, cost: 0, ...identity(local, config) }
  const cloud = {
    kind: 'cloud' as const,
    model: 'paid',
    origin: 'remote',
    quality: 0.95,
    subscription: true,
    cost: 0,
  }
  const task = analyze([
    { role: 'user', content: 'Review this code. Answer only safe or unsafe. xs[3]' },
  ])
  const choose = (m = predict(model, task, db)) => plan([m, cloud], task, {})?.first.kind
  assert.equal(choose(), 'cloud')
  const cases = manifest.cases.filter((c) => c.family === 'code_review')
  function screen(passes: number) {
    cases.forEach((c, i) =>
      db.saveProbe(model.fingerprint, manifest.suite, c.digest, {
        id: c.id,
        ms: i === 0 ? 20000 : 900,
        rate: 1,
        outcome: i < passes ? 'pass' : 'fail',
      }),
    )
  }
  screen(7)
  assert.equal(choose(), 'cloud')
  screen(8)
  const predicted = predict(model, task, db)
  assert.equal(predicted.eta, 0.9)
  assert.equal(choose(), 'local')
  assert.equal(choose({ ...predicted, eta: 20 }), 'cloud')
  const open = analyze([{ role: 'user', content: 'Review this code and explain how to refactor it.' }])
  assert.equal(predict(model, open, db).evidence, undefined)
  assert.equal(plan([predict(model, open, db), cloud], open, {})?.first.kind, 'cloud')
  assert.equal(predict({ ...model, eta: 22, queue: 3 }, task, db).eta, 25)
})
test('one short foreground reply does not extrapolate the whole response allowance', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const model = { ...local, ...identity(local, config) }
  db.reserve('time', 0, 0, 'Balanced')
  db.record('time', 1, 'local', 'unknown', 0, 0, 1750, model.fingerprint, null, {
    ms: 1750,
    shortFamily: 'math',
    rate: 1,
  })
  db.finish('time', 0, 'ok')
  const task = analyze([{ role: 'user', content: 'Calculate 6*9. Integer only.' }])
  assert.equal(task.output, 256)
  assert.equal(predict(model, task, db).eta, 1.75)
  assert.equal(predict(model, { ...task, shortAnswer: false }, db).eta, 256)
})

test('pinned 0.8B screen keeps hard reviews on a qualified subscription despite fast replies', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const model = { ...local, cost: 0, ...identity(local, config) }
  const fixture = JSON.parse(
    readFileSync(new URL('../docs/results/cpu-expanded.json', import.meta.url), 'utf8').trim(),
  )
  for (const c of manifest.cases.filter((c) => c.family === 'code_review')) {
    const sample = fixture.cases.find((x: { id: string }) => x.id === c.id)
    db.saveProbe(model.fingerprint, manifest.suite, c.digest, sample)
  }
  const task = analyze([{ role: 'user', content: 'Check this function. Choose only safe or unsafe.' }])
  const measured = predict(model, task, db)
  assert.equal(measured.evidence?.benchmark, 9)
  assert.ok(measured.eta! < 0.2)
  assert.equal(
    plan(
      [
        measured,
        {
          kind: 'cloud',
          origin: '',
          model: 'remote',
          cost: 0,
          quality: 0.95,
          eta: 2,
          subscription: true,
        },
      ],
      task,
      {},
    )?.first.kind,
    'cloud',
  )
})
import { readFileSync } from 'node:fs'

test('standard short tasks use independent evidence, preserving measured cloud and time constraints', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const model = { ...local, quality: 0.7, cost: 0, ...identity(local, config) }
  const remote = {
    kind: 'cloud' as const,
    model: 'sub',
    origin: '',
    subscription: true,
    cost: 0,
    quality: 0.95,
  }
  const task = analyze([
    {
      role: 'user',
      content:
        'Classify this ticket into payments, application, support or authentication. Return only one label.',
    },
  ])
  assert.equal(task.need, 'standard')
  const probes = manifest.cases.filter((c) => c.family === 'triage')
  const choose = () => plan([predict(model, task, db), remote], task, {})?.first.kind
  for (const c of probes) {
    assert.equal(choose(), 'cloud')
    db.saveProbe(model.fingerprint, manifest.suite, c.digest, { id: c.id, ms: 1800, outcome: 'pass' })
  }
  const measured = predict(model, task, db)
  assert.equal(choose(), 'local')
  assert.equal(plan([measured, { ...remote, eta: 0.5 }], task, {})?.first.kind, 'cloud')
  assert.equal(
    plan([measured, { ...remote, evidence: { ...measured.evidence!, quality: 0.95 } }], task, {})?.first
      .kind,
    'cloud',
  )
  assert.equal(plan([measured, remote], task, { deadline: 1 })?.first.kind, 'cloud')
  assert.equal(plan([measured, remote], { ...task, shortAnswer: false }, {})?.first.kind, 'cloud')
  for (const p of probes.slice(0, 2))
    db.saveProbe(model.fingerprint, manifest.suite, p.digest, { id: p.id, ms: 1800, outcome: 'fail' })
  assert.equal(choose(), 'cloud')
})
test('family probes damp one stall and repeated slow replies add bounded headroom', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const model = { ...local, ...identity(local, config) }
  const task = analyze([{ role: 'user', content: 'Mask emails and return only the result.' }])
  for (const c of manifest.cases.filter((c) => c.family === 'redaction')) {
    db.saveProbe(model.fingerprint, manifest.suite, c.digest, { id: c.id, ms: 1000, outcome: 'pass' })
  }
  let id = 0
  function add(ms: number) {
    const key = String(++id)
    db.reserve(key, 0, 0, 'Balanced')
    db.record(key, 1, 'local', 'unknown', 0, 0, ms, model.fingerprint, null, {
      ms,
      shortFamily: 'redaction',
    })
    db.finish(key, 0, 'ok')
  }
  add(25000)
  add(1000)
  assert.equal(predict(model, task, db).eta, 1)
  add(1000)
  add(1000)
  add(25000)
  assert.equal(predict(model, task, db).eta, 2)
  assert.equal(predict({ ...model, eta: 0.8 }, task, db).eta, 0.8)
})

test('full startup focuses on one band and then resumes the quick matrix without repeats', () => {
  const rows: { id: string; outcome: string; ms: number }[] = []
  for (let i = 0; i < 3; i++) {
    const c = selectNext(rows, 'full')!
    assert.equal(c.family, 'triage')
    assert.ok(!rows.some((r) => r.id === c.id))
    rows.push({ id: c.id, outcome: 'pass', ms: 800 })
  }
  assert.equal(selectNext(rows, 'full')?.id, quickCases[0].id)
  assert.equal(selectNext([], 'full', 'redaction')?.family, 'redaction')
  assert.equal(selectNext([], 'quick', 'redaction')?.id, quickCases[0].id)
})

test('early qualification is fast, same-band, reversible and limited to bounded requests', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const model = { ...local, quality: 0.7, cost: 0, ...identity(local, config) }
  const remote = {
    kind: 'cloud' as const,
    model: 'sub',
    origin: '',
    subscription: true,
    cost: 0,
    quality: 0.95,
  }
  const task = analyze([
    {
      role: 'user',
      content: 'Classify this ticket as a payment, login or application problem. Return only one label.',
    },
  ])
  const probes = manifest.cases.filter((c) => c.family === 'triage')
  const save = (i: number, ms = 850, outcome = 'pass') => {
    const c = probes[i]
    db.saveProbe(model.fingerprint, manifest.suite, c.digest, {
      id: c.id,
      ms,
      outcome,
      phase: i ? 'warm' : 'first',
    })
  }
  const choice = (request = task) => plan([predict(model, request, db), remote], request, {})?.first.kind
  save(0)
  save(1)
  assert.equal(choice(), 'cloud')
  save(2, 1501)
  assert.equal(choice(), 'cloud')
  save(2)
  assert.equal(choice(), 'local')
  assert.equal(choice({ ...task, need: 'hard' }), 'cloud')
  assert.equal(choice({ ...task, shortAnswer: false }), 'cloud')
  assert.equal(choice({ ...task, family: 'tool' }), 'cloud')
  assert.equal(choice({ ...task, difficulty: 2 }), 'cloud')
  save(3, 500, 'error')
  assert.equal(choice(), 'cloud')
  save(3, 500, 'fail')
  assert.equal(choice(), 'cloud')
})
