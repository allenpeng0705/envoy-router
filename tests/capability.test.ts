import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { analyze, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { gateway } from '../src/router.ts'
import { fake, listen, post } from './fake.ts'
import { requestShadow } from '../src/request-score.ts'
import { extraction, referenceSuite } from '../src/reference-bank.ts'
import { bindings } from '../src/ladder-bank.ts'
import { manifest } from '../src/evaluation.ts'
import {
  capabilityShadow,
  compareCapability,
  curves,
  issuedCapability,
  verifyCapability,
} from '../src/capability.ts'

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
function passReferences(db: Ledger, fingerprint: string, rows = extraction) {
  for (const ref of rows)
    db.saveProbe(fingerprint, referenceSuite, ref.digest, { id: ref.id, outcome: 'pass', ms: 1 })
}

test('M9.4 empty, sparse and screened evidence never invent a comparable bound', () => {
  const db = new Ledger()
  const model = local('fp')
  const empty = curves(model, db)
  assert.ok(empty.length)
  assert.ok(empty.every((c) => c.capability === null && c.lower === null))
  const easy = assess('Extract the order number. Record: 427')
  assert.notEqual(easy.estimate.status, 'abstain')
  const blank = compareCapability(easy, empty)
  assert.equal(blank.status, 'insufficient')
  assert.ok(blank.rows.every((r) => r.status === 'unmeasured' || r.status === 'missing-curve'))
  const probes = bindings.filter((b) => b.track === 'extraction' && b.level === 1)
  for (const b of probes)
    db.saveProbe('fp', manifest.suite, b.digest, { id: b.id, outcome: 'pass', ms: 1 })
  const sparse = compareCapability(easy, curves(model, db))
  assert.equal(sparse.status, 'insufficient')
  assert.ok(sparse.rows.some((r) => r.source === 'probes' && r.capability === 25 && r.lower === null))
  assert.ok(sparse.rows.every((r) => r.status !== 'comparable'))
  assert.equal(
    compareCapability(easy, curves(local('other'), db)).rows.every((r) => r.capability === null),
    true,
  )
})

test('M9.4 independent reference groups can compare a matching request and reject a harder one', () => {
  const db = new Ledger()
  passReferences(db, 'fp')
  const model = local('fp')
  const easy = assess('Extract the order number. Record: 427')
  const matched = compareCapability(easy, curves(model, db))
  const row = matched.rows.find((r) => r.source === 'references' && r.track === 'extraction')
  assert.equal(row?.capability, 25)
  assert.equal(row?.lower, 25)
  assert.equal(row?.status, 'comparable')
  assert.equal(row?.conservativeGap, 0)
  assert.equal(matched.status, 'clears')
  const harder = assess(
    'Extract the amount due. Record: Subtotal 42. Tax 3. Amount due 45.',
  )
  assert.equal(harder.estimate.required[0]?.point, 50)
  const missed = compareCapability(harder, curves(model, db))
  assert.equal(missed.status, 'insufficient')
  assert.equal(
    missed.rows.find((r) => r.source === 'references' && r.track === 'extraction')?.status,
    'exceeds',
  )
})

test('M9.4 abstentions, joint requirements, context bands and cloud priors stay incomparable', () => {
  const db = new Ledger()
  passReferences(db, 'fp')
  const measured = curves(local('fp'), db)
  for (const prompt of ['Tell me a joke', '请总结以下段落', 'Summarize and translate into Spanish.']) {
    const shadow = assess(prompt)
    assert.equal(shadow.estimate.status, 'abstain', prompt)
    assert.equal(compareCapability(shadow, measured).status, 'abstain', prompt)
  }
  const long = requestShadow(
    { messages: [user('Extract the order number. Record: 427' + ' x'.repeat(400))] },
    analyze([user('Extract the order number. Record: 427' + ' x'.repeat(400))]),
  )
  assert.ok(long.features.input > 0)
  assert.equal(compareCapability(long, measured).status, 'insufficient')
  assert.ok(
    compareCapability(long, measured).rows.every(
      (r) => r.status === 'missing-curve' || r.status === 'unmeasured',
    ),
  )
  const cloud = curves(
    {
      kind: 'cloud',
      origin: 'https://example.org',
      model: 'inkling-2-mini-sq-20',
      fingerprint: 'cloud',
      quality: 0.95,
    },
    db,
  )
  assert.ok(cloud.every((c) => c.capability === null && c.lower === null))
  assert.equal(compareCapability(assess('Extract the order number. Record: 427'), cloud).status, 'insufficient')
})

test('M9.4 replay rejects extra fields and only issued comparisons persist', () => {
  const db = new Ledger()
  passReferences(db, 'fp')
  const shadow = assess('Extract the order number. Record: 427')
  const issued = capabilityShadow(shadow, [local('fp')], db)
  assert.equal(issuedCapability(issued), issued)
  assert.equal(issuedCapability({ ...issued }), undefined)
  assert.deepEqual(verifyCapability(JSON.parse(JSON.stringify(issued)), shadow), issued)
  assert.throws(() =>
    verifyCapability({ ...issued, secret: 'text' } as typeof issued, shadow),
  )
  assert.throws(() =>
    verifyCapability(
      {
        ...issued,
        candidates: issued.candidates.map((c) => ({ ...c, status: 'clears', extra: 1 })),
      } as typeof issued,
      shadow,
    ),
  )
})

test('M9.4 opt-in capture compares candidates without changing dispatch or storing prompts', async () => {
  const engine = await fake(['427', '427'])
  const models: Deployment[] = [
    local('fp0', { origin: engine.url, model: 'm0', deploymentId: 'one' }),
    {
      kind: 'cloud',
      origin: 'https://example.org',
      model: 'remote',
      fingerprint: 'fp1',
      eta: 2,
      quality: 0.95,
      cost: 0,
      subscription: true,
      account: 'TEAM',
      provider: 'private',
    },
  ]
  const prompt = 'Extract the order number. Record: 427'
  const input = { model: 'auto', messages: [user(prompt)] }
  try {
    for (const days of [0, 1]) {
      const ledger = new Ledger(':memory:', days, days > 0)
      passReferences(ledger, 'fp0')
      const server = gateway('', '', {
        models,
        ledger,
        policy: { subscriptionLimit: 4 },
        connections: new Map([
          [JSON.stringify(['https://example.org', 'TEAM']), { token: 'secret', group: 'included' }],
        ]),
        cloudFetch: async () => {
          throw Error('unexpected cloud')
        },
      })
      const url = await listen(server)
      try {
        const before = engine.requests.length
        const res = await post(url, input)
        assert.equal(res.status, 200)
        assert.equal(engine.requests.length, before + 1)
        assert.equal((engine.requests.at(-1)!.body as { model: string }).model, 'm0')
        const id = res.headers.get('x-request-id')!
        const row = ledger.scores.read(id)!
        if (!days) {
          assert.equal(row.coverage, 'legacy')
          continue
        }
        assert.equal(row.coverage, 'compact')
        if (row.coverage !== 'compact') throw Error('expected compact capture')
        assert.equal(row.capabilityShadow?.candidates[0]?.status, 'clears')
        assert.equal(row.capabilityShadow?.candidates[1]?.status, 'insufficient')
        assert.doesNotMatch(JSON.stringify(row), /Record: 427|secret|example.org/)
        assert.equal((ledger.scores.replay(id) as { matched?: boolean }).matched, true)
        const ladders = await fetch(url + '/router/ladders')
        const listed = await ladders.json()
        assert.equal(listed[0].capability.curves.some((c: { lower: number | null }) => c.lower === 25), true)
        ledger.forget('fp0')
        assert.equal(ledger.scores.read(id)?.coverage, 'erased')
      } finally {
        server.close()
        server.closeAllConnections()
      }
    }
  } finally {
    engine.close()
  }
})

test('M9.4 score CLI prints the frozen comparison and drops a corrupted payload', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'capability-shadow-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'scores.db')
  const db = new Ledger(path, 1, true)
  passReferences(db, 'fp')
  const engine = await fake(['427'])
  const server = gateway('', '', {
    ledger: db,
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
    const id = res.headers.get('x-request-id')!
    const proc = spawnSync(process.execPath, ['scripts/history.ts', 'score', path, id], {
      encoding: 'utf8',
    })
    assert.equal(proc.status, 0, proc.stderr)
    const printed = JSON.parse(proc.stdout)
    assert.equal(printed.capabilityShadow.candidates[0].status, 'clears')
    const raw = new DatabaseSync(path)
    try {
      raw
        .prepare(
          "UPDATE score_history SET payload=json_set(payload,'$.capabilityShadow.candidates[0].status','clears','$.capabilityShadow.leak','secret') WHERE id=?",
        )
        .run(id)
      const stored = db.scores.read(id)
      assert.equal(stored?.coverage, 'compact')
      if (stored?.coverage !== 'compact') throw Error('expected compact capture')
      assert.equal(stored.capabilityShadow, null)
      assert.equal((db.scores.replay(id) as { matched?: boolean }).matched, true)
    } finally {
      raw.close()
    }
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      server.closeAllConnections()
    })
    engine.close()
  }
})
