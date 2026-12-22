import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { restoreDeployment, predict } from '../src/profile.ts'
import { gateway } from '../src/router.ts'
import { fake, listen, post } from './fake.ts'
import { requestShadow } from '../src/request-score.ts'
import { extraction, referenceSuite } from '../src/reference-bank.ts'
import { manifest } from '../src/evaluation.ts'
import { capabilityShadow, curves } from '../src/capability.ts'
import { productionEvidence } from '../src/evidence.ts'
import { nextReference } from '../src/intelligence.ts'

const user = (content: string) => ({ role: 'user', content })
const prompt = 'Extract the order number. Record: 427'
const task = analyze([user(prompt)])
const timingTask = analyze([
  user(
    'Classify this ticket as payment, login or defect. Return only the label. Cannot access my account.',
  ),
])
const hardware = 'gpu-a'
const base = { hardware, revision: 'strong-v1', quantization: 'q4' }

function local(extra: Partial<Deployment> = {}): Deployment {
  return {
    kind: 'local',
    origin: 'http://127.0.0.1:8080',
    model: 'specialist',
    context: 4096,
    cost: 0,
    quality: 0.9,
    ...extra,
  }
}
function bind(db: Ledger, settings: Record<string, unknown> = base, extra: Partial<Deployment> = {}) {
  const model = local(extra)
  restoreDeployment(model, settings, db)
  return model
}
function passReferences(db: Ledger, fingerprint: string) {
  for (const ref of extraction)
    db.saveProbe(fingerprint, referenceSuite, ref.digest, { id: ref.id, outcome: 'pass', ms: 40 })
}
function passTiming(db: Ledger, fingerprint: string) {
  for (const c of manifest.cases.filter((row) => row.family === timingTask.family))
    db.saveProbe(fingerprint, manifest.suite, c.digest, { id: c.id, outcome: 'pass', ms: 800 })
}
function assess() {
  return requestShadow({ messages: [user(prompt)] }, task)
}
function attempt(db: Ledger, id: string, fingerprint: string, outcome: 'verified' | 'invalid') {
  db.reserve(id, 0, 0, 'Balanced', {
    family: 'extraction',
    difficulty: 1,
    need: 'cheap',
    reviewBand: 'bounded-v1',
  })
  db.record(id, 1, 'local', outcome, 0, 0, 1, fingerprint, 'due-v1')
  db.finish(id, 0, outcome === 'verified' ? 'ok' : 'failed')
}

test('M9.8 upgrades and downgrades start empty, and switching back restores a compatible profile', () => {
  const db = new Ledger()
  const original = bind(db)
  passReferences(db, original.fingerprint!)
  passTiming(db, original.fingerprint!)
  attempt(db, 'ok', original.fingerprint!, 'verified')
  const shadow = assess()
  assert.equal(capabilityShadow(shadow, [original], db).candidates[0].status, 'clears')
  assert.equal(productionEvidence(original, db).primary[0]?.passes, 1)
  assert.ok(predict(original, timingTask, db).eta !== undefined)

  const upgraded = bind(db, { ...base, revision: 'strong-v2' })
  assert.notEqual(upgraded.fingerprint, original.fingerprint)
  assert.equal(upgraded.cache?.change, 'model-or-settings')
  assert.equal(upgraded.cache?.restored, 0)
  assert.ok(curves(upgraded, db).every((c) => c.capability === null && c.lower === null))
  assert.equal(capabilityShadow(shadow, [upgraded], db).candidates[0].status, 'insufficient')
  assert.deepEqual(productionEvidence(upgraded, db).primary, [])
  assert.equal(predict(upgraded, timingTask, db).eta, undefined)

  const downgraded = bind(db, { ...base, revision: 'weak-v0', quantization: 'q2' })
  assert.notEqual(downgraded.fingerprint, original.fingerprint)
  assert.notEqual(downgraded.fingerprint, upgraded.fingerprint)
  assert.ok(curves(downgraded, db).every((c) => c.lower === null))
  assert.equal(capabilityShadow(shadow, [downgraded], db).candidates[0].status, 'insufficient')
  assert.deepEqual(productionEvidence(downgraded, db).primary, [])

  const restored = bind(db)
  assert.equal(restored.fingerprint, original.fingerprint)
  assert.equal(
    restored.cache?.restored,
    manifest.cases.filter((row) => row.family === timingTask.family).length,
  )
  assert.ok(predict(restored, timingTask, db).eta !== undefined)
  assert.equal(capabilityShadow(shadow, [restored], db).candidates[0].status, 'clears')
  assert.equal(productionEvidence(restored, db).primary[0]?.passes, 1)
  db.close()
})

test('M9.8 hardware-only changes reset timing and capability until the old profile returns', () => {
  const db = new Ledger()
  const original = bind(db)
  passReferences(db, original.fingerprint!)
  passTiming(db, original.fingerprint!)
  assert.ok(predict(original, timingTask, db).eta !== undefined)
  const moved = bind(db, { ...base, hardware: 'gpu-b' })
  assert.equal(moved.cache?.change, 'hardware')
  assert.equal(moved.cache?.restored, 0)
  assert.ok(curves(moved, db).every((c) => c.lower === null))
  assert.equal(predict(moved, timingTask, db).eta, undefined)
  const back = bind(db)
  assert.equal(back.fingerprint, original.fingerprint)
  assert.equal(capabilityShadow(assess(), [back], db).candidates[0].status, 'clears')
  assert.ok(predict(back, timingTask, db).eta !== undefined)
  db.close()
})

test('M9.8 cloud swaps stay isolated, provisional aliases keep a drift penalty, and paid probes stay off', () => {
  const db = new Ledger()
  const first: Deployment = {
    kind: 'cloud',
    origin: 'https://example.org/v1',
    model: 'alias',
    account: 'TEAM',
    context: 8192,
    cost: 0,
    subscription: true,
    quality: 0.95,
    eta: 1,
  }
  restoreDeployment(first, { revision: 'cloud-a' }, db)
  passReferences(db, first.fingerprint!)
  assert.equal(first.provisional, false)
  const held = capabilityShadow(assess(), [first], db).candidates[0]
  assert.equal(held.status, 'clears')
  assert.equal(held.margin.rows.find((r) => r.driftPenalty !== null)?.driftPenalty, 0)

  const swapped: Deployment = { ...first, account: 'OTHER' }
  restoreDeployment(swapped, { revision: 'cloud-b' }, db)
  assert.notEqual(swapped.fingerprint, first.fingerprint)
  assert.equal(capabilityShadow(assess(), [swapped], db).candidates[0].status, 'insufficient')
  assert.deepEqual(productionEvidence(swapped, db).primary, [])
  assert.equal(nextReference(swapped, db, 'extraction', 1), undefined)

  const alias: Deployment = { ...first, model: 'floating' }
  restoreDeployment(alias, {}, db)
  assert.equal(alias.provisional, true)
  passReferences(db, alias.fingerprint!)
  const drifted = capabilityShadow(assess(), [alias], db).candidates[0]
  assert.equal(drifted.status, 'clears')
  assert.equal(drifted.margin.provisional, true)
  assert.equal(drifted.margin.rows.find((r) => r.driftPenalty !== null)?.driftPenalty, 10)
  db.close()
})

test('M9.8 drift withdraws a restored profile, and a swap does not change dispatch', async (t) => {
  const db = new Ledger()
  const original = bind(db)
  passReferences(db, original.fingerprint!)
  attempt(db, 'miss', original.fingerprint!, 'invalid')
  const withdrawn = capabilityShadow(assess(), [original], db).candidates[0]
  assert.equal(withdrawn.status, 'insufficient')
  const upgraded = bind(db, { ...base, revision: 'strong-v2' })
  assert.equal(capabilityShadow(assess(), [upgraded], db).candidates[0].status, 'insufficient')
  const restored = bind(db)
  assert.equal(capabilityShadow(assess(), [restored], db).candidates[0].status, 'insufficient')
  db.close()

  const engine = await fake(['427', '427'])
  const ledger = new Ledger(':memory:', 1, true)
  const model = local({ origin: engine.url, model: 'm' })
  restoreDeployment(model, base, ledger)
  passReferences(ledger, model.fingerprint!)
  const server = gateway('', '', { ledger, models: [model], policy: {} })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    engine.close()
  })
  const first = await post(url, { model: 'auto', messages: [user(prompt)] })
  assert.equal(first.status, 200)
  const before = ledger.scores.read(first.headers.get('x-request-id')!)!
  assert.equal(before.coverage, 'compact')
  if (before.coverage !== 'compact') throw Error('expected compact capture')
  assert.equal(before.capabilityShadow?.candidates[0]?.status, 'clears')

  restoreDeployment(model, { ...base, revision: 'strong-v2' }, ledger)
  const second = await post(url, { model: 'auto', messages: [user(prompt)] })
  assert.equal(second.status, 200)
  assert.equal(engine.requests.length, 2)
  const after = ledger.scores.read(second.headers.get('x-request-id')!)!
  assert.equal(after.coverage, 'compact')
  if (after.coverage !== 'compact') throw Error('expected compact capture')
  assert.equal(after.capabilityShadow?.candidates[0]?.status, 'insufficient')
  assert.equal((engine.requests[1].body as { model: string }).model, 'm')
})
