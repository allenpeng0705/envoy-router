import { provider } from './fixtures.ts'
import { startGateway } from './scenarios.ts'
import { replaySemantic } from './semantic-replay.ts'
import frozen from '../docs/results/m8-shadow.json' with { type: 'json' }
import { spawnSync } from 'node:child_process'
import { schema } from '../src/score-snapshot.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Ledger } from '../src/ledger.ts'
import { gateway } from '../src/router.ts'
import { listen, post, fake } from './fake.ts'
import { analyze, type Deployment } from '../src/plan.ts'
import { predict } from '../src/profile.ts'

const q = analyze([{ role: 'user', content: 'Compute 3 + 4. Return only the number.' }])
const m: Deployment = {
  kind: 'local',
  model: 'private-model',
  fingerprint: 'private-revision',
  origin: 'private-url',
  quality: 0.7,
  eta: 1,
  cost: 0,
}
function pending(db: Ledger, id: string) {
  db.reserve(id, 0, 0, 'Balanced', {
    family: q.family,
    difficulty: q.difficulty,
    need: q.need,
    reviewBand: 'bounded-v1',
  })
  db.record(id, 1, 'local', 'unknown', 0, 0, 10, m.fingerprint)
  db.finish(id, 0, 'ok')
}
test('M9.0c delayed grades, same-clock corrections, idempotent delivery and restart', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'as-of-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'ledger.db')
  t.mock.method(Date, 'now', () => 1800000000000)
  let db = new Ledger(path, 1, true)
  try {
    pending(db, 'delayed')
    const read = (cut: number) =>
      db.reviewed(m.fingerprint!, 'bounded-v1', q.family, q.difficulty, q.need, 0, cut)
    const before = db.gradeCutoff()
    db.grade('delayed', true)
    const original = db.gradeCutoff()
    assert.equal(read(before).samples, 0)
    assert.equal(read(original).passes, 1)
    const corrected = db.correctGrade('delayed', original, false)
    assert.ok(corrected > original)
    db.close()
    db = new Ledger(path, 1, true)
    assert.equal(db.correctGrade('delayed', original, false), corrected)
    assert.throws(() => db.correctGrade('delayed', original, true))
    assert.deepEqual(read(corrected), { samples: 1, passes: 0 })
    assert.deepEqual(read(original), { samples: 1, passes: 1 })
    assert.equal(read(before).samples, 0)
    const last = db.correctGrade('delayed', corrected, true)
    assert.ok(last > corrected)
    assert.equal(read(corrected).passes, 0)
    assert.equal(read(last).passes, 1)
    db.forget(m.fingerprint!)
    assert.equal(read(original).samples, 0)
    assert.equal(db.gradeCutoff(), last)
  } finally {
    db.close()
  }
})
test('M9.0c replay rebuilds the reviewed profile at the original cutoff after drift and restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'route-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'ledger.db')
  const db = new Ledger(file, 1, true)
  const revisions = []
  for (let i = 0; i < 20; i++) {
    pending(db, 'old' + i)
    db.grade('old' + i, true)
    revisions.push(db.gradeCutoff())
  }
  const first = predict(m, q, db)
  const provider = await fake(['7'])
  const server = gateway('', '', {
    models: [{ ...m, origin: provider.url }],
    ledger: db,
    policy: { localOnly: true },
  })
  const base = await listen(server)
  let id = ''
  try {
    const response = await post(base, {
      model: 'auto',
      messages: [{ role: 'user', content: 'Compute 3 + 4. Return only the number.' }],
    })
    assert.equal(response.status, 200)
    id = response.headers.get('x-request-id')!
    for (let i = 0; i < 20; i++) db.correctGrade('old' + i, revisions[i], false)
    db.grade(id, false)
    assert.ok(predict(m, q, db).quality! < 0.25)
  } finally {
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
    provider.close()
  }
  const reopened = new Ledger(file, 1, true)
  try {
    const result = reopened.scores.replay(id)
    const report = spawnSync(process.execPath, ['scripts/history.ts', 'replay', file, id], {
      encoding: 'utf8',
    })
    assert.equal(report.status, 0, report.stderr)
    assert.equal(JSON.parse(report.stdout).matched, true)
    assert.doesNotMatch(report.stdout, /Compute|private-|127[.]0|Return only/)
    assert.ok(result?.coverage === 'full')
    assert.equal(result.matched, true)
    assert.equal(result.gradeCutoff, revisions[19])
    assert.equal(result.profiles[0].quality, first.quality)
    assert.equal(result.profiles[0].lower, first.evidence?.lower)
    assert.equal(provider.requests.length, 1)
    assert.equal(predict({ ...m, fingerprint: 'new' }, q, reopened).evidence, undefined)
    const raw = new DatabaseSync(file, { readOnly: true })
    assert.doesNotMatch(
      String(raw.prepare('SELECT payload FROM score_history WHERE id=?').get(id)?.payload),
      /Compute|private-|127[.]0|Return only/,
    )
    raw.close()
    reopened.forget(m.fingerprint!)
    assert.deepEqual(reopened.scores.replay(id), { coverage: 'erased' })
  } finally {
    reopened.close()
  }
})

test('M9.0c four deployments, shared resources, paired answers, rate limit and revision swap', async () => {
  const ledger = new Ledger(':memory:', 1, true)
  const local = await fake(['{"due":48}', '{"due":42}', '{"due":53}', '{"due":54}'])
  const models: Deployment[] = [
    { ...m, origin: local.url, quality: 0.91, model: 'specialist', eta: 0.3, context: 2048 },
    { ...m, origin: local.url, model: 'backup', fingerprint: 'second', eta: 0.7, context: 2048 },
    ...['Z', 'A'].map((account) => ({
      kind: 'cloud' as const,
      model: 'invoice',
      fingerprint: 'revision-' + account,
      provider: 'private' as const,
      account,
      origin: 'https://example.org/v1',
      cost: 0,
      subscription: true,
      quality: 0.99,
      eta: 1,
      context: 16000,
    })),
  ]
  const connections = new Map(
    models
      .slice(2)
      .map((v) => [JSON.stringify([v.origin, v.account]), { token: v.account!, group: 'same' }]),
  )
  const remote: string[] = []
  const server = gateway('', '', {
    models,
    ledger,
    connections,
    policy: { subscriptionLimit: 5, disableColdTrial: true },
    cloudFetch: async (_, init) => {
      remote.push(new Headers(init?.headers).get('authorization')!)
      if (remote.length === 4) return new Response(null, { status: 429 })
      return Response.json({ choices: [{ message: { role: 'assistant', content: '{"due":49}' } }] })
    },
  })
  const base = await listen(server)
  const invoice = (n: number) => 'Return JSON with the single numeric key due. Amount due: $' + n
  const run = async (content: string, status = 200) => {
    const response = await post(base, { model: 'auto', messages: [{ role: 'user', content }] })
    assert.equal(response.status, status)
    const id = response.headers.get('x-request-id')!
    const result = ledger.scores.replay(id)
    assert.ok(result?.coverage === 'full')
    assert.equal(result.matched, true)
    return { id, result, row: ledger.read(id)! }
  }
  try {
    const simple = await run(invoice(48))
    assert.equal(simple.result.profiles.length, 4)
    assert.equal(simple.result.replayed.primary, 0)
    const damaged = await run(invoice(49))
    assert.deepEqual(
      damaged.row.attempts.map((a) => a.outcome),
      ['invalid', 'verified'],
    )
    assert.equal(damaged.result.replayed.recovery, 3)
    const ambiguous = await run('Extract JSON. Amount due: 23 Amount due: 49')
    assert.equal(ambiguous.result.replayed.primary, 3)
    const long = await run('Extract JSON. ' + 'x'.repeat(4500) + ' Amount due: 49')
    assert.equal(long.result.profiles.length, 2)
    assert.equal(long.result.replayed.primary, 1)
    const before = await run('Extract JSON. ' + 'x'.repeat(4500) + ' Amount due: 49', 429)
    assert.deepEqual(
      before.row.attempts.map((a) => a.outcome),
      ['error'],
    )
    const paused = await run(invoice(53))
    assert.equal(paused.result.profiles.length, 2)
    models[0].fingerprint = 'replacement'
    const swapped = await run(invoice(54))
    assert.notEqual(swapped.result.registry, paused.result.registry)
    assert.equal(swapped.result.profiles[0].samples, null)
    assert.deepEqual(remote, Array(4).fill('Bearer A'))
    assert.equal(local.requests.length, 4)
    assert.deepEqual(ledger.billing(), [{ account: 'A', calls: 4, microdollars: 0 }])
    // Frozen independent value keys for two records in the same source group.
    // Compare first attempts only. Do not credit a recovery to its primary.
    const pairs = [
      { row: simple, key: 48, answers: [48, 41, 48, 48] },
      { row: damaged, key: 49, answers: [42, 12, 49, 49] },
    ]
    let original = 0,
      alternate = 0
    for (const { row, key, answers } of pairs) {
      const r = ledger.scores.replay(row.id, {
        schema,
        score: (input) =>
          input.candidates.map((c) => ({
            id: c.id,
            effective: c.id === 3 ? 1 : 0,
            latency: c.id === 3 ? 1 : 0,
          })),
      })
      assert.ok(r?.coverage === 'full' && r.shadow)
      assert.equal(r.matched, true)
      assert.equal(r.shadow.primary, 3)
      original += Number(answers[r.replayed.primary] === key)
      alternate += Number(answers[r.shadow.primary] === key)
    }
    assert.deepEqual([original, alternate], [1, 2])
    assert.equal(remote.length + local.requests.length, 8)
    ledger.forget('revision-Z')
    assert.deepEqual(ledger.scores.replay(simple.id), { coverage: 'erased' })
    assert.equal(ledger.scores.replay(swapped.id)?.coverage, 'full')
  } finally {
    server.closeAllConnections()
    await new Promise<void>((r) => server.close(() => r()))
    local.close()
  }
})
test('M9.0c compact records, missing snapshots and unsupported versions cannot claim full replay', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'partial-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'ledger.db')
  const db = new Ledger(file, 1, true)
  try {
    assert.equal(db.scores.replay('missing'), undefined)
    pending(db, 'existing')
    assert.deepEqual(db.scores.replay('existing'), { coverage: 'legacy' })
    const route = { first: m, strategy: 'Balanced' as const, reserve: 0, expected: 0 }
    for (const baseline of [false, true]) {
      const id = String(baseline)
      db.reserve(id, 0, 0, 'Balanced', {}, undefined, undefined, 'default', undefined, () => [
        q,
        1,
        false,
        [m],
        1,
        m,
        undefined,
        { policy: {}, route, gradeCutoff: 0, baseline },
      ])
    }
    assert.deepEqual(db.scores.replay('false'), { coverage: 'compact' })
    const raw = new DatabaseSync(file)
    raw.exec(
      "UPDATE score_history SET payload=json_set(payload,'$.detail.data.version','unknown') WHERE id='true'",
    )
    raw.close()
    assert.deepEqual(db.scores.replay('true'), { coverage: 'dropped' })
  } finally {
    db.close()
  }
})

test('M9.0c full replay reproduces all frozen M8 gateway traces and charges', async () => {
  const actual = await replaySemantic(undefined, 1, true)
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), frozen)
})
test('M9.0c upgrade and concurrent correction leave old profile reads coherent', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'revisions-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'ledger.db')
  const old = new Ledger(file)
  pending(old, 'grade')
  old.grade('grade', true)
  old.close()
  const raw = new DatabaseSync(file)
  raw.exec(
    'DROP TRIGGER grade_added; DROP TRIGGER grade_changed; DROP TABLE grade_events; PRAGMA user_version=13',
  )
  raw.close()
  const a = new Ledger(file, 1, true),
    b = new Ledger(file)
  const read = () => a.reviewed(m.fingerprint!, 'bounded-v1', q.family, q.difficulty, q.need, 0)
  try {
    const initial = a.gradeRevision('grade')
    const snap = a.profileSnapshot(() => {
      assert.equal(read().passes, 1)
      b.correctGrade('grade', initial, false)
      return read()
    })
    assert.equal(snap.gradeCutoff, initial)
    assert.equal(snap.value.passes, 1)
    assert.equal(read().passes, 0)
    const run = (...args: string[]) =>
      spawnSync(process.execPath, ['scripts/history.ts', args[0], file, 'grade', ...args.slice(1)], {
        encoding: 'utf8',
      })
    const revision = JSON.parse(run('revision').stdout)
    assert.equal(revision.correct, 0)
    assert.equal(run('correct', String(initial), 'pass').status, 1)
    const update = run('correct', String(revision.revision), 'pass')
    assert.equal(update.status, 0, update.stderr)
    assert.equal(JSON.parse(update.stdout).revision, a.gradeCutoff())
    assert.equal(read().passes, 1)
    assert.deepEqual(JSON.parse(run('replay').stdout), { coverage: 'legacy' })
  } finally {
    b.close()
    a.close()
  }
})

test('M9.0c configured full capture can replay paid-unit recovery after both providers stop', async () => {
  const local = await provider('L', [{ text: '{"due":10}' }], [])
  const remote = await fake(['{"due":15}'])
  const app = await startGateway({
    LOCAL_URL: local.url,
    LOCAL_MODEL: 'fixture',
    REMOTE_URL: remote.url,
    REMOTE_MODEL: 'fixture',
    REMOTE_TOKEN: 'synthetic',
    REMOTE_COST: '7',
    BUDGET: '7',
    SCORE_HISTORY_MODE: 'full',
    SCORE_HISTORY_DAYS: '1',
  })
  let id = ''
  try {
    const r = await post(app.url, {
      model: 'auto',
      messages: [
        { role: 'user', content: 'Return JSON with the single numeric key due. Amount due: $15' },
      ],
    })
    assert.equal(r.status, 200)
    id = r.headers.get('x-request-id')!
    assert.equal(local.calls.length, 1)
    assert.equal(remote.requests.length, 1)
  } finally {
    local.close()
    remote.close()
    await app.close(true)
  }
  try {
    const file = join(app.dir, 'fixture.db')
    const report = spawnSync(
      process.execPath,
      ['--import', './tests/offline.ts', 'scripts/history.ts', 'replay', file, id],
      { encoding: 'utf8' },
    )
    assert.equal(report.status, 0, report.stderr)
    const row = JSON.parse(report.stdout)
    assert.equal(row.coverage, 'full')
    assert.equal(row.matched, true)
    assert.equal(row.replayed.reserved, 7)
    assert.equal(row.replayed.primary, 0)
    assert.equal(row.replayed.recovery, 1)
    const raw = new DatabaseSync(file, { readOnly: true })
    try {
      assert.deepEqual(Ledger.billing(raw), [{ account: 'primary', calls: 1, microdollars: 7 }])
      assert.equal(raw.prepare('SELECT spent FROM requests WHERE id=?').get(id)?.spent, 7)
    } finally {
      raw.close()
    }
  } finally {
    rmSync(app.dir, { recursive: true, force: true })
  }
})
