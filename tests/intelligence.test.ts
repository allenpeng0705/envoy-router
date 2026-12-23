import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { references, referenceSuite, extraction, gradeReference } from '../src/reference-bank.ts'
import { intelligence, history, nextReference, prior } from '../src/intelligence.ts'
import { Ledger } from '../src/ledger.ts'
import { Scheduler } from '../src/scheduler.ts'
import { bank, manifest } from '../src/evaluation.ts'
import { gateway } from '../src/router.ts'
import { fake, listen, post } from './fake.ts'
import { gate, provider } from './fixtures.ts'
import type { Deployment } from '../src/plan.ts'

const m: Deployment = {
  kind: 'local',
  origin: 'http://127.0.0.1:1234',
  fingerprint: 'fp',
  model: 'inkling-2-mini-sq-20',
  quality: 0.7,
}
const lower = (db: Ledger, d = m, now = Date.now()) =>
  intelligence(d, db, now).curves.find((c) => c.scope.track === 'extraction')!
function record(
  db: Ledger,
  id: string,
  outcome: 'invalid' | 'verified' | 'unknown' | 'error',
  bucket: string | null = 'math-v1',
) {
  db.reserve(id, 0, 0, 'Balanced', {
    family: 'math',
    difficulty: 1,
    need: 'cheap',
    reviewBand: 'bounded-v1',
  })
  db.record(id, 1, 'local', outcome, 0, 0, 1, 'fp', bucket)
  db.finish(id, 0, outcome === 'invalid' ? 'failed' : 'ok')
}
test('M9.2b frozen references are unique, separate from M2 and exactly graded', () => {
  assert.equal(
    createHash('sha256').update(JSON.stringify(references)).digest('hex'),
    '23b5918bdae60311a03eaefd82109335c98f27f5c8e857f18152c555e991feb4',
  )
  assert.equal(references.length, 270)
  assert.equal(new Set(references.map((r) => r.id)).size, 270)
  assert.equal(new Set(references.map((r) => r.prompt)).size, 270)
  assert.equal(new Set(extraction.map((r) => r.expected)).size, 80)
  for (const ref of references) {
    assert.ok(!bank.some((c) => c.prompt === ref.prompt))
    assert.equal(gradeReference(ref, ref.expected), 'pass')
    assert.equal(gradeReference(ref, ref.expected + ' extra'), 'fail')
    if (ref.track === 'continuity') assert.ok(ref.history?.length)
  }
})
test('M9.2b priors only provide weak hints and never fill empty bounds', () => {
  const db = new Ledger()
  try {
    assert.equal(prior(m, 'math', 1).source, 'm92-strata')
    assert.equal(prior({ ...m, kind: 'cloud' }, 'math', 1).source, 'deployment-quality')
    assert.equal(
      prior({ ...m, model: 'alias-inkling-2-mini-sq-20' }, 'math', 1).source,
      'deployment-quality',
    )
    assert.equal(prior({ ...m, quality: NaN }, 'translation', 1).value, 0.5)
    assert.ok(prior(m, 'math', 1).value > prior({ ...m, model: 'Qwen3.5-0.8B' }, 'math', 1).value)
    assert.ok(intelligence(m, db).curves.every((c) => c.capability === null && c.lower === null))
  } finally {
    db.close()
  }
})
test('M9.2b live reference replay, expiry, digest mismatch, incomplete evidence and deployment replacement', () => {
  for (const engine of ['strata', 'llama']) {
    const { rows, suite, fingerprint, provisional } = JSON.parse(
      readFileSync(new URL('../docs/results/m92b-' + engine + '.json', import.meta.url), 'utf8'),
    )
    const model = { ...m, fingerprint, provisional }
    const db = new Ledger()
    try {
      assert.equal(suite, referenceSuite)
      const now = Date.now()
      assert.equal(rows.length, 80)
      for (const row of rows.slice(1)) db.saveProbe(fingerprint, suite, row.digest, row, now)
      db.saveProbe(fingerprint, suite, 'obsolete', rows[0], now)
      assert.equal(lower(db, model).curve[0].unresolved, 1)
      assert.equal(lower(db, model).lower, null)
      db.saveProbe(fingerprint, suite, rows[0].digest, rows[0], now)
      const c = lower(db, model)
      assert.equal(c.curve[0].total, 80)
      assert.equal(c.lower, engine === 'strata' ? 25 : null)
      assert.equal(lower(db, { ...model, fingerprint: 'new' }).lower, null)
      assert.equal(lower(db, model, now + 604800001).lower, null)
      assert.equal(lower(db, model, now - 1).lower, null)
      db.saveProbe(fingerprint, suite, rows[0].digest, { ...rows[0], outcome: 'fail' }, now)
      assert.equal(lower(db, model).lower, null)
      db.saveProbe(fingerprint, suite, rows[0].digest, { ...rows[0], outcome: 'error' }, now)
      assert.equal(lower(db, model).curve[0].unresolved, 1)
    } finally {
      db.close()
    }
  }
})
test('M9.2b trusted history survives restart, corrections replace grades and forgetting erases signals', () => {
  const dir = mkdtempSync(join(tmpdir(), 'signals-')),
    file = join(dir, 'cache.db')
  let db = new Ledger(file)
  try {
    record(db, 'yes', 'verified')
    record(db, 'no', 'invalid')
    record(db, 'outage', 'error')
    record(db, 'unverified', 'unknown', null)
    record(db, 'reviewed', 'unknown', null)
    db.grade('reviewed', true)
    db.close()
    db = new Ledger(file)
    const read = () => history(m, db, Date.now())
    assert.equal(read().length, 2)
    assert.equal(read().find((s) => s.validator === 'math-v1')?.samples, 2)
    const review = () => read().find((s) => s.validator === 'review-bounded-v1')!
    const before = review()
    db.correctGrade('reviewed', db.gradeRevision('reviewed'), false)
    assert.equal(review().samples, 1)
    assert.equal(review().passes, 0)
    assert.ok(review().screening < before.screening)
    assert.equal(history({ ...m, provisional: true }, db, Date.now() + 3601000).length, 0)
    assert.equal(history({ ...m, fingerprint: 'other' }, db, Date.now()).length, 0)
    assert.equal(nextReference(m, db, 'extraction')?.track, 'math')
    db.forget('fp')
    assert.deepEqual(read(), [])
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
test('M9.2b repeated verified requests stay bounded and cannot certify any group', () => {
  const db = new Ledger()
  try {
    for (let i = 0; i < 150; i++) record(db, 'r' + i, 'verified')
    assert.equal(history(m, db, Date.now())[0].samples, 128)
    assert.ok(intelligence(m, db).curves.every((c) => c.lower === null))
    assert.equal(nextReference({ ...m, kind: 'cloud' }, db), undefined)
    assert.equal(nextReference({ ...m, context: 256 }, db), undefined)
    assert.equal(nextReference({ ...m, maxOutput: 16 }, db), undefined)
  } finally {
    db.close()
  }
})
test('M9.2b a real gateway verification updates screening with one dispatch and no prompt retention', async () => {
  const engine = await fake(['40'])
  const db = new Ledger()
  const server = gateway('', '', { models: [{ ...m, origin: engine.url }], ledger: db, policy: {} })
  const url = await listen(server)
  try {
    const prompt = 'Calculate 23 + 17. Integer only.'
    assert.equal(
      (await post(url, { model: 'auto', messages: [{ role: 'user', content: prompt }] })).status,
      200,
    )
    const rows = await (await fetch(url + '/router/ladders')).json()
    assert.equal(rows[0].screening.history[0].passes, 1)
    assert.ok(!JSON.stringify(rows).includes(prompt))
    assert.equal(engine.requests.length, 1)
  } finally {
    server.close()
    server.closeAllConnections()
    engine.close()
  }
})
function seed(db: Ledger) {
  for (const c of manifest.cases)
    if (c.family !== 'coding')
      db.saveProbe('fp', manifest.suite, c.digest, { id: c.id, outcome: 'pass', ms: 100 })
}
test('M9.2b full idle probes follow demand and honor per-window budget, quick mode stays unchanged', async () => {
  for (const mode of ['quick', 'full'] as const) {
    const engine = await fake(['6', '17', '28'])
    const db = new Ledger()
    seed(db)
    const scheduler = new Scheduler(db, () => ({ ...m, origin: engine.url }), mode, 1, 2)
    try {
      scheduler.changed()
      scheduler.prioritize('extraction', 1)
      for (let i = 0; i < 100 && mode === 'full' && db.probes('fp', referenceSuite, 0).length < 2; i++)
        await delay(10)
      await delay(60)
      assert.equal(engine.requests.length, mode === 'full' ? 2 : 0)
      assert.equal(scheduler.status().capabilityDispatched, engine.requests.length)
      if (mode === 'full') {
        assert.deepEqual(
          db.probes('fp', referenceSuite, 0).map((r) => r.outcome),
          ['pass', 'pass'],
        )
        assert.equal(nextReference(m, db, 'extraction')!.id, extraction[2].id)
      }
    } finally {
      scheduler.stop()
      db.close()
      engine.close()
    }
  }
})
test('M9.2b foreground interruption aborts a new probe without grading it', async () => {
  const g = gate()
  const engine = await provider('L', [{ text: '6', gate: g }], [])
  const db = new Ledger()
  seed(db)
  const s = new Scheduler(db, () => ({ ...m, origin: engine.url }), 'full', 1, 1)
  try {
    s.changed()
    s.prioritize('extraction', 1)
    await Promise.race([
      g.entered,
      delay(2000, undefined, { ref: false }).then(() => assert.fail('probe missing')),
    ])
    s.begin()
    g.release()
    for (let i = 0; i < 50 && s.status().running; i++) await delay(10)
    assert.equal(s.status().running, false)
    assert.equal(db.probes('fp', referenceSuite, 0).length, 0)
  } finally {
    g.release()
    s.stop()
    db.close()
    engine.close()
  }
})

test('M9.2b model-name hints agree with frozen independent engine reports', () => {
  for (const [engine, name] of [
    ['strata', 'inkling-2-mini-sq-20'],
    ['llama', 'Qwen3.5-0.8B'],
  ]) {
    const { report } = JSON.parse(
      readFileSync(new URL('../docs/results/m92-' + engine + '.json', import.meta.url), 'utf8'),
    )
    for (const c of report.curves)
      for (const [i, r] of c.curve.entries()) {
        const result = prior({ ...m, model: name, quality: 0.5 }, c.scope.track, i + 1)
        assert.equal(result.source, r.total ? 'm92-' + engine : 'deployment-quality')
        assert.equal(result.value, r.total ? (r.passed === r.total ? 0.625 : 0.375) : 0.5)
      }
  }
})
test('M9.2b without demand the extension stays idle, and a recovery is never a primary success', () => {
  const db = new Ledger()
  try {
    assert.equal(nextReference(m, db), undefined)
    db.reserve('pair', 0, 0, 'Balanced', { family: 'math', difficulty: 1, need: 'cheap' })
    db.record('pair', 1, 'local', 'invalid', 0, 0, 1, 'fp', 'math-v1')
    db.record('pair', 2, 'cloud', 'verified', 0, 0, 1, 'fallback', 'math-v1')
    db.finish('pair', 0, 'ok')
    assert.equal(history(m, db, Date.now())[0].passes, 0)
    assert.deepEqual(history({ ...m, fingerprint: 'fallback' }, db, Date.now()), [])
    assert.equal(nextReference(m, db)?.track, 'math')
  } finally {
    db.close()
  }
})
