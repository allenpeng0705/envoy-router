import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fixture, review } from './summary-fixture.ts'
import {
  calibrate,
  grade,
  approvedRelease,
  chooseSummary,
  type Evidence,
} from '../src/summary-release.ts'
import { digest } from '../src/evolution.ts'
import { summaryBank, summarySuite } from '../src/summary-screen.ts'
import { Ledger } from '../src/ledger.ts'
import { analyze, plan, type Deployment } from '../src/plan.ts'
import { gateway } from '../src/router.ts'
import { listen, post } from './fake.ts'
import { provider } from './fixtures.ts'

const testRelease = (data = fixture()) => approvedRelease(data, new Set([digest(data, true)]))!
const local: Deployment = {
  kind: 'local',
  cost: 0,
  model: 'l',
  origin: '',
  fingerprint: 'a'.repeat(64),
  provisional: false,
  eta: 0.7,
  quality: 0.7,
  context: 4096,
}
const cloud: Deployment = {
  kind: 'cloud',
  cost: 0,
  model: 'c',
  origin: '',
  fingerprint: 'b'.repeat(64),
  provisional: false,
  eta: 1,
  quality: 0.95,
  context: 4096,
  subscription: true,
}
const messages = [
  {
    role: 'user',
    content:
      'Summarize in 64 tokens. <source>The new shipment arrived on Tuesday morning after a long delay.</source>',
  },
]
function screen(db: Ledger) {
  for (const c of summaryBank)
    db.saveProbe(local.fingerprint!, summarySuite, c.digest, { id: c.id, ms: 600, outcome: 'anchors' })
}
test('M8.3 reviewers are distinct, disagreements require adjudication and trust is separate', () => {
  assert.throws(() => grade([review('a'), review('a')]))
  assert.equal(grade([review('a'), review('b', false)]), 'unresolved')
  assert.equal(grade([review('a'), review('b', false), review('c')]), 'acceptable')
  const data = fixture()
  assert.equal(approvedRelease(data), undefined)
  const pins = new Set([digest(data, true)])
  assert.ok(approvedRelease(data, pins))
  data.calibration[0].reviews[0].facts = false
  assert.equal(approvedRelease(data, pins), undefined)
  assert.ok(calibrate(data).blockers.includes('review_or_incident'))
  data.calibration[0].group = 'dev'
  assert.throws(() => calibrate(data))
})
test('M8.3 weak, slow, incident, expired and transferred deployments stay unapproved', () => {
  for (const change of [
    (d: Evidence) => d.calibration.forEach((c) => c.reviews.forEach((r) => (r.facts = false))),
    (d: Evidence) => d.calibration.forEach((c) => (c.ms = 1400)),
    (d: Evidence) => d.incidents++,
    (d: Evidence) => (d.expires = Date.now() - 1),
    (d: Evidence) => d.audit.pairs.slice(0, 20).forEach((p) => (p.local.grade = 'wrong')),
  ]) {
    const data = fixture()
    change(data)
    assert.equal(testRelease(data), undefined)
  }
})
test('M8.4 screen, context, model identity, timing, deadline and privacy gates', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const r = testRelease(),
    task = analyze(messages)
  const choose = (m = local, p = {}) =>
    chooseSummary(r, db, [m, cloud], task, p, plan([local, cloud], task, {})!)
  assert.equal(choose(), undefined)
  screen(db)
  for (const m of [
    { ...local, queue: 1 },
    { ...local, context: 2 },
    { ...local, eta: 100 },
    { ...local, provisional: true },
    { ...local, fingerprint: 'c'.repeat(64) },
  ])
    assert.equal(choose(m), undefined)
  for (const p of [
    { localOnly: true },
    { deadline: 1.5 },
    { requireVerified: true },
    { softTarget: 0.2 },
    { noRetry: true },
  ])
    assert.equal(choose(local, p), undefined)
  assert.equal(choose()?.first.kind, 'local')
  assert.equal(choose()?.second?.kind, 'cloud')
  db.suspendSummary(r.id, 'severe')
  assert.equal(choose(), undefined)
})
test('M8.4 two recovered primary failures suspend an approved slice across connections and restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'envoy-m8-'))
  const path = join(dir, 'history.db')
  const ledger = new Ledger(path),
    other = new Ledger(path)
  const release = testRelease(),
    trace: string[] = []
  const l = await provider('L', [{ text: 'Local draft' }, 503, 503], trace)
  const c = await provider(
    'C',
    [{ text: 'Recovery' }, { text: 'Recovery' }, { text: 'Baseline' }],
    trace,
  )
  const service = gateway('', '', {
    summaryRelease: release,
    ledger,
    policy: {},
    models: [
      { ...local, origin: l.url },
      { ...cloud, origin: c.url },
    ],
    token: 'synthetic',
  })
  const url = await listen(service)
  t.after(() => {
    l.close()
    c.close()
    other.close()
    rmSync(dir, { recursive: true, force: true })
  })
  screen(ledger)
  try {
    for (const expected of ['local', 'local', 'local', 'cloud']) {
      const response = await post(url, { model: 'auto', messages })
      assert.equal(response.status, 200)
      const row = ledger.read(response.headers.get('x-request-id')!)!
      assert.equal(row.decision.modelKind, expected)
      assert.equal(row.attempts.at(-1)?.outcome, 'unknown')
    }
    assert.deepEqual(trace, ['L', 'L', 'C', 'L', 'C', 'C'])
    assert.equal(other.summaryStatus(release.id), 'operational_regression')
  } finally {
    service.closeAllConnections()
    await new Promise<void>((resolve) => service.close(() => resolve()))
  }
  const restored = new Ledger(path)
  try {
    assert.equal(restored.admitSummary(release), false)
    restored.forget(release.local)
    assert.equal(other.summaryStatus(release.id), 'screening')
  } finally {
    restored.close()
  }
})

test('M8.4 concurrent rollback rejects stale reservations, supersession and forged runtime objects', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'envoy-withdraw-'))
  const path = join(dir, 'history.db')
  const a = new Ledger(path),
    b = new Ledger(path)
  t.after(() => {
    a.close()
    b.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const data = fixture()
  const r = testRelease(data)
  screen(a)
  const task = analyze(messages)
  assert.equal(
    chooseSummary({ ...r }, a, [local, cloud], task, {}, plan([local, cloud], task, {})!),
    undefined,
  )
  assert.ok(a.admitSummary(r))
  assert.ok(b.admitSummary(r))
  const independent = { ...r, remote: 'other', id: 'other-pair' }
  assert.ok(b.admitSummary(independent))
  assert.ok(a.admitSummary(r))
  b.suspendSummary(r.id, 'operator')
  assert.equal(b.summaryStatus(independent.id), 'active')
  assert.equal(a.reserve('stale', 0, 0, 'Balanced', {}, undefined, r.id), false)
  assert.ok(!a.admitSummary(r))
  const replacement = testRelease({ ...data, issued: data.issued + 1 })
  assert.ok(b.admitSummary(replacement))
  assert.ok(!a.admitSummary(r))
  assert.equal(b.admitSummary(replacement, replacement.expires), false)
})
test('M8.4 rolling window drops a failure after 20 later primary outcomes', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const release = testRelease()
  assert.ok(db.admitSummary(release))
  for (let i = 0; i <= 21; i++) {
    const id = String(i)
    db.reserve(id, 0, 0, 'Balanced', { semantic: { release: release.id } }, undefined, release.id)
    db.record(id, 1, 'local', i % 20 === 0 || i === 21 ? 'timeout' : 'unknown', 0, 0, 100, release.local)
    db.finish(id, 0, 'ok')
    assert.equal(db.summaryStatus(release.id), i === 21 ? 'operational_regression' : 'active')
  }
})

test('M8.4 fixed-price recovery requires the complete reservation', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const data = fixture()
  data.audit.billing = 'metered'
  data.remoteCost = 25
  for (const p of data.audit.pairs)
    for (const arm of [p.local, p.cloud, p.baseline, p.candidate]) arm.cost = arm.calls * 25
  const release = testRelease(data)
  const remote = { ...cloud, subscription: false, cost: 25 }
  const task = analyze(messages)
  const baseline = plan([remote], task, {})!
  screen(db)
  const choose = (budget: number) =>
    chooseSummary(release, db, [local, remote], task, { budget }, baseline)
  assert.equal(choose(24), undefined)
  assert.equal(choose(25)?.reserve, 25)
})
test('M8.4 schema 9 upgrades without changing billing or request history', () => {
  const dir = mkdtempSync(join(tmpdir(), 'envoy-ledger-'))
  const path = join(dir, 'history.db')
  const first = new Ledger(path)
  first.reserve('old', 5, 10, 'Balanced')
  first.finish('old', 5, 'ok')
  first.close()
  const raw = new DatabaseSync(path)
  raw.exec('DROP TRIGGER summary_observe; DROP TABLE summary_releases; PRAGMA user_version=9')
  raw.close()
  const next = new Ledger(path)
  try {
    assert.equal(next.read('old')?.spent, 5)
    assert.equal(next.remaining(10), 5)
    assert.ok(next.admitSummary(testRelease()))
  } finally {
    next.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
