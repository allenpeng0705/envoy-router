import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, plan, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { gateway } from '../src/router.ts'
import { fake, listen, post } from './fake.ts'
import { requestShadow } from '../src/request-score.ts'
import { extraction, referenceSuite } from '../src/reference-bank.ts'
import { capabilityShadow } from '../src/capability.ts'
import { exhaustive, shortlist, compareSelection } from '../src/shortlist.ts'
import { pairedOutcomes, propose } from '../src/paired.ts'

const user = (content: string) => ({ role: 'user', content })
const prompt = 'Extract the order number. Record: 427'
const task = analyze([user(prompt)])
const local = (id: number, extra: Partial<Deployment> = {}): Deployment => ({
  kind: 'local',
  origin: 'http://127.0.0.1:' + (8000 + id),
  model: 'm' + id,
  deploymentId: 'd' + id,
  fingerprint: 'fp' + id,
  cost: 0,
  quality: 0.7,
  eta: 1 + id / 100,
  failureDomain: 'gpu-' + (id % 3),
  ...extra,
})
function pool(n: number) {
  return Array.from({ length: n }, (_, i) =>
    local(i, i === n - 1 ? { quality: 0.95, eta: 0.4 } : {}),
  )
}
function varied(n: number) {
  return Array.from({ length: n }, (_, i) =>
    local(i, { quality: i === 0 ? 0.7 : 0.7 + (i % 5) / 20, eta: 0.4 + i / 100 }),
  )
}
function passReferences(db: Ledger, fingerprint: string) {
  for (const ref of extraction)
    db.saveProbe(fingerprint, referenceSuite, ref.digest, { id: ref.id, outcome: 'pass', ms: 1 })
}

test('M9.9 shortlist matches exhaustive selection on small pools and reports lost opportunities', () => {
  for (const n of [1, 2, 4]) {
    const models = pool(n)
    const full = exhaustive(models, task, {})
    const kept = shortlist(models)
    assert.equal(kept.length, n)
    assert.equal(compareSelection(full, exhaustive(kept, task, {})).matched, true)
  }
  const models = pool(16)
  const full = exhaustive(models, task, {})!
  const kept = shortlist(models)
  assert.ok(kept.length < models.length)
  assert.ok(kept.length >= 1)
  const compared = compareSelection(full, exhaustive(kept, task, {}))
  assert.equal(compared.matched, true)
  assert.equal(compared.lost, false)
  const dropped = models.filter((m) => m.deploymentId !== full.first.deploymentId).slice(0, 3)
  const lost = compareSelection(full, exhaustive(dropped, task, {}))
  assert.equal(lost.matched, false)
  assert.equal(lost.lost, true)
  const wide = varied(64)
  const wideFull = exhaustive(wide, task, {})!
  const wideKept = shortlist(wide)
  assert.ok(wideKept.length < wide.length)
  const wideCompared = compareSelection(wideFull, exhaustive(wideKept, task, {}))
  assert.equal(wideCompared.primaryMatched, true)
  assert.equal(wideCompared.recoveryMatched, false)
  assert.equal(wideCompared.lost, true)
  const reversed = [...models].reverse()
  assert.equal(exhaustive(reversed, task, {})?.first.deploymentId, full.first.deploymentId)
})

test('M9.9 paired outcomes use independent answers and never treat shadow agreement as accuracy', () => {
  const db = new Ledger()
  passReferences(db, 'fp1')
  const models = [
    local(0, { quality: 0.7, eta: 0.5 }),
    local(1, { quality: 0.95, eta: 1 }),
  ]
  const shadow = requestShadow({ messages: [user(prompt)] }, task)
  const compared = capabilityShadow(shadow, models, db)
  const baseline = plan(models, task, {})!
  const proposed = propose(baseline, models, compared)
  assert.equal(baseline.first.fingerprint, 'fp0')
  assert.equal(compared.candidates[1].status, 'clears')
  assert.equal(compared.candidates[1].margin.status, 'short')
  assert.equal(proposed.fingerprint, 'fp0')
  assert.equal(proposed.changed, false)
  const report = pairedOutcomes([
    {
      id: 'gain',
      key: '427',
      answers: { fp0: '000', fp1: '427' },
      baseline: 'fp0',
      proposed: 'fp1',
    },
    {
      id: 'loss',
      key: '427',
      answers: { fp0: '427', fp1: '111' },
      baseline: 'fp0',
      proposed: 'fp1',
    },
    {
      id: 'tie',
      key: '427',
      answers: { fp0: '427', fp1: '427' },
      baseline: 'fp0',
      proposed: 'fp0',
    },
    {
      id: 'missing',
      key: '427',
      answers: { fp0: '427' },
      baseline: 'fp0',
      proposed: 'fp1',
    },
  ])
  assert.equal(report.gains, 1)
  assert.equal(report.losses, 1)
  assert.equal(report.ties, 1)
  assert.equal(report.incomplete, 1)
  assert.equal(report.eligible, false)
  assert.equal(report.shadowAgreementIsAccuracy, false)
  db.close()
})

test('M9.9 selection stays stable from 1 to 64 deployments and does not change dispatch', async (t) => {
  for (const n of [1, 2, 4, 16, 64]) {
    const models = pool(n)
    const first = exhaustive(models, task, {})!.first.deploymentId
    assert.equal(exhaustive([...models].reverse(), task, {})!.first.deploymentId, first)
    const start = performance.now()
    exhaustive(models, task, {})
    const ms = performance.now() - start
    assert.ok(ms < 50, n + ' deployments took ' + ms + ' ms')
  }

  const engine = await fake(['427'])
  const ledger = new Ledger(':memory:', 1, true)
  const models = [
    local(0, { origin: engine.url, model: 'live', eta: 0.4 }),
    local(1, { quality: 0.95 }),
  ]
  passReferences(ledger, 'fp1')
  const server = gateway('', '', { ledger, models, policy: {} })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    engine.close()
  })
  const response = await post(url, { model: 'auto', messages: [user(prompt)] })
  assert.equal(response.status, 200)
  assert.equal(engine.requests.length, 1)
  assert.equal((engine.requests[0].body as { model: string }).model, 'live')
})
