import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { gateway } from '../src/router.ts'
import { fake, listen, post } from './fake.ts'
import { requestShadow } from '../src/request-score.ts'
import { extraction, referenceSuite } from '../src/reference-bank.ts'
import { capabilityShadow, curves } from '../src/capability.ts'
import { productionEvidence } from '../src/evidence.ts'

const user = (content: string) => ({ role: 'user', content })
const local = (fingerprint: string, extra: Partial<Deployment> = {}): Deployment => ({
  kind: 'local',
  origin: 'http://127.0.0.1:9',
  model: 'local',
  fingerprint,
  eta: 1,
  quality: 0.8,
  ...extra,
})
function assess(prompt: string) {
  const messages = [user(prompt)]
  return requestShadow({ messages }, analyze(messages))
}
function passReferences(db: Ledger, fingerprint: string) {
  for (const ref of extraction)
    db.saveProbe(fingerprint, referenceSuite, ref.digest, { id: ref.id, outcome: 'pass', ms: 1 })
}
function attempt(
  db: Ledger,
  id: string,
  fingerprint: string,
  outcome: 'verified' | 'invalid' | 'unknown' | 'error',
  family: string,
  level: number,
  bucket: string | null,
  ordinal: 1 | 2 = 1,
  kind: 'local' | 'cloud' = 'local',
  finish = true,
) {
  if (ordinal === 1)
    db.reserve(id, 0, 0, 'Balanced', { family, difficulty: level, need: 'cheap', reviewBand: 'bounded-v1' })
  db.record(id, ordinal, kind, outcome, 0, 0, 1, fingerprint, bucket)
  if (finish) db.finish(id, 0, outcome === 'invalid' || outcome === 'error' ? 'failed' : 'ok')
}

test('M9.6 verified primary outcomes update production evidence without creating bounds', () => {
  const db = new Ledger()
  const model = local('fp')
  attempt(db, 'ok', 'fp', 'verified', 'math', 1, 'math-v1')
  attempt(db, 'bad', 'fp', 'invalid', 'math', 1, 'math-v1')
  attempt(db, 'skip', 'fp', 'unknown', 'math', 1, null)
  attempt(db, 'down', 'fp', 'error', 'math', 1, 'math-v1')
  const evidence = productionEvidence(model, db)
  assert.equal(evidence.primary.length, 1)
  assert.deepEqual(evidence.primary[0], {
    track: 'math',
    level: 1,
    validator: 'math-v1',
    samples: 2,
    passes: 1,
    failures: 1,
  })
  assert.equal(evidence.recovery.length, 0)
  assert.ok(curves(model, db).every((c) => c.lower === null))
  assert.equal(productionEvidence(local('other'), db).primary.length, 0)
})

test('M9.6 recovery, corrections, cloud grades and forgetting stay isolated', () => {
  const db = new Ledger()
  attempt(db, 'primary', 'cloud', 'invalid', 'extraction', 1, 'due-v1', 1, 'cloud', false)
  attempt(db, 'primary', 'fp', 'verified', 'extraction', 1, 'due-v1', 2, 'local')
  const cloud = productionEvidence(
    { kind: 'cloud', origin: 'https://example.org', model: 'remote', fingerprint: 'cloud' },
    db,
  )
  assert.equal(cloud.primary[0]?.failures, 1)
  assert.equal(cloud.recovery.length, 0)
  const localRecovery = productionEvidence(local('fp'), db)
  assert.equal(localRecovery.primary.length, 0)
  assert.equal(localRecovery.recovery[0]?.passes, 1)
  attempt(db, 'review', 'fp', 'unknown', 'math', 1, null)
  db.grade('review', true)
  assert.equal(productionEvidence(local('fp'), db).primary[0]?.passes, 1)
  db.correctGrade('review', db.gradeRevision('review'), false)
  assert.equal(productionEvidence(local('fp'), db).primary[0]?.failures, 1)
  db.forget('fp')
  assert.equal(productionEvidence(local('fp'), db).primary.length, 0)
  assert.equal(productionEvidence(local('fp'), db).recovery.length, 0)
})

test('M9.6 an unexpected verified failure withdraws a previously clearing comparison', () => {
  const db = new Ledger()
  passReferences(db, 'fp')
  const shadow = assess('Extract the order number. Record: 427')
  const before = capabilityShadow(shadow, [local('fp')], db)
  assert.equal(before.candidates[0].status, 'clears')
  attempt(db, 'miss', 'fp', 'invalid', 'extraction', 1, 'due-v1')
  const after = capabilityShadow(shadow, [local('fp')], db)
  assert.equal(after.candidates[0].status, 'insufficient')
  assert.ok(after.candidates[0].production.primary.some((r) => r.failures === 1))
  assert.equal(after.candidates[0].margin.status, 'insufficient')
  passReferences(db, 'fp2')
  attempt(db, 'hard-fail', 'fp2', 'invalid', 'extraction', 3, 'due-v1')
  assert.equal(capabilityShadow(shadow, [local('fp2')], db).candidates[0].status, 'clears')
})

test('M9.6 capture records production evidence without changing dispatch', async () => {
  const engine = await fake(['427'])
  const ledger = new Ledger(':memory:', 1, true)
  passReferences(ledger, 'fp')
  const server = gateway('', '', {
    ledger,
    models: [local('fp', { origin: engine.url, model: 'm' })],
    policy: {},
  })
  const url = await listen(server)
  try {
    const res = await post(url, {
      model: 'auto',
      messages: [user('Extract the order number. Record: 427')],
    })
    assert.equal(res.status, 200)
    assert.equal((engine.requests.at(-1)!.body as { model: string }).model, 'm')
    const id = res.headers.get('x-request-id')!
    const row = ledger.scores.read(id)!
    assert.equal(row.coverage, 'compact')
    if (row.coverage !== 'compact') throw Error('expected compact capture')
    assert.equal(row.capabilityShadow?.candidates[0]?.status, 'clears')
    assert.deepEqual(row.capabilityShadow?.candidates[0]?.production.primary, [])
    const ladders = await (await fetch(url + '/router/ladders')).json()
    assert.ok(Array.isArray(ladders[0].production.primary))
  } finally {
    server.close()
    server.closeAllConnections()
    engine.close()
  }
})
