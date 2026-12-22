import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Ledger } from '../src/ledger.ts'
import { hardwareKey } from '../src/hardware.ts'
import { manifest } from '../src/evaluation.ts'
import { restoreDeployment, predict, fresh, selectNext } from '../src/profile.ts'
import { analyze, plan, type Deployment } from '../src/plan.ts'

const a = hardwareKey(['GPU A, 24000, 100', 'GPU B, 8000, 100'])
const b = hardwareKey(['GPU A, 24000, 101', 'GPU B, 8000, 101'])
const base = { hardware: a, revision: 'r1', backend: 'cuda', sampling: { temperature: 0, top_k: 20 } }
function bind(db: Ledger, settings: Record<string, unknown> = base) {
  const m: Deployment = {
    kind: 'local',
    origin: 'http://127.0.0.1:8080',
    model: 'alias',
    cost: 0,
    quality: 0.7,
  }
  restoreDeployment(m, settings, db)
  return m
}
const task = analyze([
  {
    role: 'user',
    content:
      'Classify this ticket as payment, login or defect. Return only the label. Cannot access my account.',
  },
])
const cases = manifest.cases.filter((c) => c.family === 'triage')
function save(db: Ledger, m: Deployment, now = Date.now()) {
  for (const c of cases)
    db.saveProbe(m.fingerprint!, manifest.suite, c.digest, { id: c.id, ms: 800, outcome: 'pass' }, now)
}
test('disk profiles restore before the first route and isolate changed hardware, revisions and settings', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'envoy-intelligence-'))
  const file = join(dir, 'profiles.db')
  let db = new Ledger(file)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const initial = bind(db)
  assert.equal(initial.cache?.change, 'first-seen')
  save(db, initial)
  db.close()
  db = new Ledger(file)
  const reversed = hardwareKey(['GPU B, 8000, 100', 'GPU A, 24000, 100'])
  const cached = bind(db, { ...base, hardware: reversed, sampling: { top_k: 20, temperature: 0 } })
  assert.equal(cached.cache?.change, 'unchanged')
  assert.equal(cached.cache?.restored, 5)
  const remote: Deployment = {
    kind: 'cloud',
    origin: '',
    model: 'cloud',
    subscription: true,
    cost: 0,
    quality: 0.95,
  }
  const choose = (m: Deployment) => plan([predict(m, task, db), remote], task, {})?.first.kind
  assert.equal(choose(cached), 'local')
  assert.equal(predict(cached, task, db).eta, 0.8)
  for (const [change, reason] of [
    [{ hardware: b }, 'hardware'],
    [{ hardware: hardwareKey(['GPU C, 8000, 100']) }, 'hardware'],
    [{ backend: 'cpu' }, 'model-or-settings'],
    [{ revision: 'r2' }, 'model-or-settings'],
    [{ hardware: b, revision: 'r2' }, 'model-and-hardware'],
  ] as const) {
    const changed = bind(db, { ...base, ...change })
    assert.equal(changed.cache?.change, reason)
    assert.equal(changed.cache?.restored, 0)
    assert.equal(choose(changed), 'cloud')
    assert.equal(predict(changed, task, db).eta, undefined)
    assert.equal(selectNext(fresh(changed, db), 'full')?.id, cases[0].id)
    assert.equal(choose(bind(db)), 'local')
  }
  assert.equal(db.forget(initial.fingerprint!), 5)
  assert.equal(bind(db).cache?.restored, 0)
})
test('expiry and changed case digests do not revive stale scores after rediscovery', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const m = bind(db)
  save(db, m, Date.now() - 8 * 86400000)
  assert.equal(bind(db).cache?.restored, 0)
  save(db, m, Date.now() - 2 * 3600000)
  assert.equal(bind(db).cache?.restored, 5)
  const alias = bind(db, { hardware: a })
  save(db, alias, Date.now() - 2 * 3600000)
  db.saveProbe(alias.fingerprint!, manifest.suite, 'old-validator', {
    id: cases[0].id,
    ms: 1,
    outcome: 'pass',
  })
  assert.equal(bind(db, { hardware: a }).cache?.restored, 0)
})
test('v7 migration preserves spending and prior history', () => {
  const db = new DatabaseSync(':memory:')
  try {
    Ledger.migrate(db)
    db.exec(
      "DROP TABLE deployment_keys; PRAGMA user_version=7;INSERT INTO requests VALUES('old','Balanced',40,35,'ok',NULL); INSERT INTO probes VALUES('fp','v1','d','{}',1)",
    )
    Ledger.migrate(db)
    assert.equal(db.prepare("SELECT spent FROM requests WHERE id='old'").get()?.spent, 35)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM probes').get()?.n, 1)
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 14)
  } finally {
    db.close()
  }
})

test('schema 10 snapshots survive a shared-endpoint upgrade and restart', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'envoy-upgrade-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'history.db')
  new Ledger(file).close()
  const raw = new DatabaseSync(file)
  raw.exec(
    'DROP TABLE snapshots; CREATE TABLE snapshots(origin TEXT PRIMARY KEY,model TEXT NOT NULL,context INTEGER,updated INTEGER NOT NULL) STRICT; PRAGMA user_version=10',
  )
  raw.prepare("INSERT INTO snapshots VALUES('local','A',4096,?)").run(Date.now())
  raw.close()
  const upgraded = new Ledger(file)
  upgraded.remember('local', 'B', 8192)
  upgraded.close()
  const restored = new Ledger(file)
  try {
    assert.equal(restored.cached('local', 'A')?.context, 4096)
    assert.equal(restored.cached('local', 'B')?.context, 8192)
    assert.equal(restored.cached('local'), undefined)
  } finally {
    restored.close()
  }
})
