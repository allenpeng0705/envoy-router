import { replaySemantic } from './semantic-replay.ts'
import frozen from '../docs/results/m8-shadow.json' with { type: 'json' }
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { Ledger } from '../src/ledger.ts'
import { analyze, type Deployment } from '../src/plan.ts'
import { gateway } from '../src/router.ts'
import { startGateway } from './scenarios.ts'
import { fake, listen, post } from './fake.ts'
import { replayScores } from '../src/score-snapshot.ts'

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'score-history-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'history.db')
}
const a: Deployment = {
  kind: 'local',
  model: 'SecretModel',
  origin: 'SecretURL',
  fingerprint: 'SecretPrimary',
  quality: 0.75,
  cost: 0,
}
const b: Deployment = {
  ...a,
  kind: 'cloud',
  model: 'other',
  fingerprint: 'SecretAlternate',
  account: 'SecretAccount',
  cost: 7,
}
const task = analyze([{ role: 'user', content: 'Calculate 999 + 34. Integer only.' }])
function book(db: Ledger, id: string, limit = 100, models = [a, b]) {
  return db.reserve(
    id,
    7,
    limit,
    'Balanced',
    { accounts: [null, 'REMOTE'] },
    undefined,
    undefined,
    'default',
    undefined,
    () => [task, 1, false, models, models.length, models[0], models[1]],
  )
}
test('M9.0b schema 12 upgrade and closed backup preserve earlier billing with explicit missing history', (t) => {
  const path = setup(t)
  const old = new Ledger(path)
  book(old, 'legacy')
  old.finish('legacy', 5, 'ok')
  old.close()
  const raw = new DatabaseSync(path)
  raw.exec('DROP TABLE IF EXISTS score_history; PRAGMA user_version=12')
  raw.close()
  copyFileSync(path, path + '.backup')
  for (const file of [path, path + '.backup']) {
    const db = new Ledger(file, 1)
    try {
      assert.deepEqual(db.scores.read('legacy'), { coverage: 'legacy' })
      assert.equal(db.remaining(20), 15)
      assert.equal(db.scores.read('absent'), undefined)
    } finally {
      db.close()
    }
  }
})
test('M9.0b capture is off by default and only valid bounded retention can enable it', (t) => {
  for (const days of [-1, 0.5, Infinity, 366]) assert.throws(() => new Ledger(':memory:', days))
  const db = new Ledger()
  t.after(() => db.close())
  assert.ok(book(db, 'off'))
  assert.equal(db.scores.read('off')?.coverage, 'legacy')
})
test('M9.0b time ties, second writer, budget failure, interrupted settlement and alternate deletion', (t) => {
  const path = setup(t)
  const one = new Ledger(path, 2),
    two = new Ledger(path, 2)
  try {
    t.mock.method(Date, 'now', () => 1800000000000)
    assert.ok(book(one, 'first', 14))
    one.record('first', 1, 'local', 'invalid', 1, 0, 2, a.fingerprint)
    assert.ok(book(two, 'second', 14))
    assert.equal(book(one, 'third', 14), false)
    assert.equal(two.scores.read('third'), undefined)
    const x = one.scores.read('first')!,
      y = two.scores.read('second')!
    assert.ok(x.coverage === 'compact' && y.coverage === 'compact')
    assert.ok(x.sequence < y.sequence)
    assert.equal(x.captured, y.captured)
    assert.equal(replayScores(x.snapshot.input).scores[0].effective, 0.75)
    assert.deepEqual(x.snapshot.choice, { primary: 0, recovery: 1 })
    assert.doesNotMatch(JSON.stringify(x), /Secret|999|1033/)
    two.finish('second', 0, 'ok')
  } finally {
    one.close()
    two.close()
  }
  const raw = new DatabaseSync(path)
  assert.doesNotMatch(
    JSON.stringify(raw.prepare('SELECT * FROM score_history').all()),
    /Secret|999|1033/,
  )
  raw.close()
  const reopened = new Ledger(path)
  try {
    assert.equal(reopened.remaining(14), 7)
    assert.equal(reopened.scores.read('first')?.coverage, 'compact')
    reopened.record('first', 2, 'cloud', 'verified', 1, 7, 3, b.fingerprint)
    reopened.finish('first', 7, 'ok')
    reopened.forget(b.fingerprint!)
    assert.deepEqual(reopened.scores.read('second'), { coverage: 'erased' })
    assert.deepEqual(reopened.scores.read('first'), { coverage: 'erased' })
    assert.deepEqual(reopened.billing(), [{ account: 'REMOTE', calls: 1, microdollars: 7 }])
  } finally {
    reopened.close()
  }
})
test('M9.0b expiry removes vectors and bindings even after capture is switched off', (t) => {
  const path = setup(t)
  let now = 1800000000000
  t.mock.method(Date, 'now', () => now)
  const db = new Ledger(path, 1)
  book(db, 'old')
  db.close()
  now += 86400000
  const next = new Ledger(path)
  assert.deepEqual(next.scores.read('old'), { coverage: 'erased' })
  assert.equal(next.remaining(10), 3)
  next.close()
  const raw = new DatabaseSync(path)
  assert.equal(raw.prepare('SELECT payload FROM score_history').get()?.payload, null)
  assert.equal(raw.prepare('SELECT bindings FROM score_history').get()?.bindings, null)
  raw.close()
})
test('M9.0b storage failure and missing identity drop capture without losing or duplicating reservations', (t) => {
  const path = setup(t)
  const db = new Ledger(path, 1)
  try {
    assert.ok(book(db, 'missing', 14, [{ ...a, fingerprint: undefined }]))
    const raw = new DatabaseSync(path)
    raw.exec(
      "CREATE TRIGGER broken BEFORE INSERT ON score_history BEGIN SELECT RAISE(ABORT,'unavailable'); END",
    )
    raw.close()
    assert.ok(book(db, 'failed', 14))
    for (const id of ['missing', 'failed']) assert.deepEqual(db.scores.read(id), { coverage: 'dropped' })
    assert.equal(db.remaining(14), 0)
    assert.equal(book(db, 'rejected', 14), false)
  } finally {
    db.close()
  }
})
test('M9.0b gateway captures the final reserved candidates and replays without contacting providers', async (t) => {
  const path = setup(t),
    ledger = new Ledger(path, 1)
  const models = ['A', 'B'].map((account, i) => ({
    ...b,
    account,
    fingerprint: account,
    model: account,
    origin: 'https://example.org/v1',
    provider: 'private' as const,
    subscription: true,
    cost: 0,
    eta: 1 + i,
    quality: 0.95,
  }))
  const connections = new Map(
    models.map((m) => [
      JSON.stringify([m.origin, m.account]),
      { group: m.account, token: 'Secret' + m.account },
    ]),
  )
  let calls = 0
  const server = gateway('', '', {
    models,
    connections,
    ledger,
    policy: { subscriptionLimit: 1 },
    cloudFetch: async () => {
      calls++
      return Response.json({ choices: [{ message: { role: 'assistant', content: 'SecretAnswer' } }] })
    },
  })
  const url = await listen(server)
  try {
    for (const n of [2, 1]) {
      const response = await post(url)
      assert.equal(response.status, 200)
      const id = response.headers.get('x-request-id')!
      const row = ledger.scores.read(id)!
      assert.ok(row.coverage === 'compact')
      assert.equal(row.snapshot.input.candidates.length, n)
      const result = spawnSync(process.execPath, ['scripts/history.ts', 'score', path, id], {
        encoding: 'utf8',
      })
      assert.equal(result.status, 0, result.stderr)
      assert.equal(JSON.parse(result.stdout).scores.length, n)
      assert.doesNotMatch(result.stdout, /Secret|example.org/)
    }
    assert.equal((await post(url)).status, 429)
    assert.equal(calls, 2)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('M9.0b durable capture retains the frozen M8 traces with no extra provider calls', async () => {
  const rows = await replaySemantic(undefined, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), frozen)
})
test('M9.0b sudden process exit after attempt one preserves the original reservation', (t) => {
  const path = setup(t)
  const child = spawnSync(
    process.execPath,
    [
      '--import',
      './tests/offline.ts',
      '--input-type=module',
      '-e',
      `
   import {Ledger} from './src/ledger.ts'
   import {analyze} from './src/plan.ts'
   const db=new Ledger(process.argv[1],1)
   const a={kind:'cloud',model:'a',origin:'a',cost:9,fingerprint:'x'}
   db.reserve('interrupted',9,10,'Balanced',{accounts:['primary']},undefined,undefined,'default',undefined,
    ()=>[analyze([{role:'user',content:'Hello'}]),1,false,[a],1,a])
   db.record('interrupted',1,'cloud','unknown',5,9,15,'x')
   process.exit(19)
 `,
      path,
    ],
    { encoding: 'utf8' },
  )
  assert.equal(child.status, 19, child.stderr)
  const db = new Ledger(path)
  try {
    assert.equal(db.scores.read('interrupted')?.coverage, 'compact')
    assert.equal(db.read('interrupted')?.state, 'running')
    assert.equal(db.remaining(10), 1)
    assert.throws(() => book(db, 'interrupted', 20))
    assert.equal(db.finish('interrupted', 9, 'ok'), true)
    assert.equal(db.finish('interrupted', 9, 'ok'), false)
    assert.deepEqual(db.billing(), [{ account: 'primary', calls: 1, microdollars: 9 }])
  } finally {
    db.close()
  }
})
test('M9.0b corrupted data cannot replay and explicit purge preserves settled account totals', (t) => {
  const file = setup(t)
  const db = new Ledger(file, 1)
  for (const id of ['ok', 'bad']) {
    book(db, id)
    db.record(id, 1, 'local', 'error', 0, 0, 3, a.fingerprint)
    db.record(id, 2, 'cloud', 'verified', 0, 7, 15, b.fingerprint)
    db.finish(id, 7, 'ok')
  }
  db.close()
  const raw = new DatabaseSync(file)
  raw.exec("UPDATE score_history SET payload='{}' WHERE id='bad'")
  assert.equal(raw.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok')
  raw.close()
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/history.ts', args[0], file, ...args.slice(1)], {
      encoding: 'utf8',
    })
  assert.deepEqual(JSON.parse(run('score', 'bad').stdout), { coverage: 'dropped' })
  assert.equal(JSON.parse(run('purge-scores').stdout).erased, 2)
  assert.equal(JSON.parse(run('purge-scores').stdout).erased, 0)
  const reopened = new Ledger(file, 1)
  try {
    assert.deepEqual(reopened.scores.read('ok'), { coverage: 'erased' })
    assert.deepEqual(reopened.billing(), [{ account: 'REMOTE', calls: 2, microdollars: 14 }])
  } finally {
    reopened.close()
  }
})

test('M9.0b two independent gateways race for one funded call on the same ledger', async () => {
  const remote = await fake(['ok', 'ok'])
  const config = {
    SCORE_HISTORY_DAYS: '1',
    REMOTE_URL: remote.url,
    REMOTE_TOKEN: 'synthetic',
    REMOTE_MODEL: 'fixture',
    REMOTE_COST: '7',
    BUDGET: '7',
  }
  const first = await startGateway(config)
  try {
    const second = await startGateway(config, false, first.dir)
    try {
      const responses = await Promise.all([post(first.url), post(second.url)])
      assert.deepEqual(responses.map((r) => r.status).sort(), [200, 429])
      assert.equal(remote.requests.length, 1)
      const raw = new DatabaseSync(join(first.dir, 'fixture.db'), { readOnly: true })
      try {
        assert.equal(raw.prepare('SELECT count(*) AS n FROM score_history').get()?.n, 1)
        assert.equal(raw.prepare('SELECT sum(spent) AS n FROM requests').get()?.n, 7)
        assert.equal(raw.prepare('SELECT count(*) AS n FROM requests').get()?.n, 1)
      } finally {
        raw.close()
      }
    } finally {
      await second.close(true)
    }
  } finally {
    await first.close()
    remote.close()
  }
})
