import test from 'node:test'
import assert from 'node:assert/strict'
import { fake, listen, payload, post } from './fake.ts'
import { gateway } from '../src/router.ts'

test('bad inputs do not dispatch and failures do not retry', async (t) => {
  const f = await fake([500])
  t.after(f.close)
  const server = gateway(f.url, 'fixture')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const url = await listen(server)
  assert.equal((await post(url, { ...payload, stream: 'yes' })).status, 400)
  assert.equal((await post(url)).status, 502)
  assert.equal(f.requests.length, 1)
})
import { Ledger } from '../src/ledger.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
test('atomic budget, idempotent reconciliation, foreign keys and durable evidence', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ledger-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'ledger.db')
  const a = new Ledger(path),
    b = new Ledger(path)
  try {
    assert.ok(a.reserve('r', 100, 100, 'Balanced'))
    assert.ok(!b.reserve('s', 1, 100, 'Quality'))
    assert.throws(() => a.record('missing', 1, 'local', 'unknown', 0, 0))
    a.record('r', 1, 'local', 'invalid', 7, 10)
    assert.throws(() => b.record('r', 1, 'local', 'invalid', 7, 10))
    assert.ok(a.finish('r', 10, 'failed'))
    assert.ok(!b.finish('r', 0, 'ok'))
    assert.ok(!b.reserve('s', 91, 100, 'Quality'))
    assert.ok(b.reserve('s', 90, 100, 'Quality'))
  } finally {
    a.close()
    b.close()
  }
  const restored = new Ledger(path)
  try {
    assert.equal(restored.read('r')?.attempts.length, 1)
    assert.equal(restored.read('r')?.spent, 10)
    assert.equal(restored.read('s')?.state, 'running')
    assert.equal(restored.read('missing'), undefined)
  } finally {
    restored.close()
  }
})
test('interrupted migration rolls back', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE attempts(x)')
  assert.throws(() => Ledger.migrate(db))
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='requests'").get(), undefined)
  db.close()
})
test('evidence counts survive restart and deduplicate by attempt, revision, and task', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'evidence-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'scores.db')
  const ledger = new Ledger(path)
  try {
    for (let i = 0; i < 20; i++) {
      const id = 'request-' + i
      ledger.reserve(id, 0, 0, 'Balanced')
      ledger.record(id, 1, 'local', i < 18 ? 'verified' : 'invalid', 3, 0, 10, 'rev1', 'due')
      ledger.finish(id, 0, i < 18 ? 'ok' : 'failed')
    }
  } finally {
    ledger.close()
  }
  const saved = new Ledger(path)
  try {
    for (let i = 0; i < 2; i++)
      assert.deepEqual(saved.score('rev1', 'due', 0.8), { quality: 0.88, samples: 20 })
    assert.equal(saved.score('rev2', 'due', 0.8).samples, 0)
    assert.equal(saved.score('rev1', 'other', 0.8).samples, 0)
  } finally {
    saved.close()
  }
})
