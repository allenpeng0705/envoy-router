import { gateway } from '../src/router.ts'
import { Ledger } from '../src/ledger.ts'
import { listen } from './fake.ts'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  difficulty,
  estimate,
  distance,
  tracks,
  targets,
  points,
  ladderVersion,
  type Scope,
  type Observation,
} from '../src/ladder.ts'
import { anchors } from '../src/ladder-anchors.ts'
import { bindings, probeReport, ladderDigest } from '../src/ladder-bank.ts'
import { manifest, bank } from '../src/evaluation.ts'
import { binomialFailureUpper } from '../src/binomial.ts'

const scope: Scope = {
  version: ladderVersion,
  track: 'reasoning',
  validator: 'exact-v1',
  fingerprint: 'deployment1',
  language: 'en',
  contextBand: 'input0',
}
function sample(level: number, passes: number, failures = 0): Observation[] {
  return Array.from({ length: passes + failures }, (_, i) => ({
    scope,
    level,
    group: 'g' + level + '-' + i,
    outcome: i < passes ? 'pass' : 'fail',
  }))
}
test('M9.2 frozen version covers every level, track, probe and reference group', () => {
  assert.equal(ladderDigest, 'ba78809999d965767c2fab0afac493ea9719a1e2b549a63900efc0666363b5c6')
  assert.equal(new Set(Object.values(tracks)).size, 11)
  assert.equal(anchors.length, 42)
  assert.equal(new Set(anchors.map((a) => a.group)).size, anchors.length)
  for (const track of Object.keys(tracks)) {
    const cases = anchors.filter((a) => a.track === track)
    assert.deepEqual(
      cases.map((a) => a.point),
      [25, 50, 75],
    )
    for (const a of cases) {
      assert.ok(a.demand && a.reference && a.example)
      assert.ok(!bank.some((b) => b.prompt === a.example))
      assert.equal(a.target, targets[a.dimension])
      assert.equal(a.version, ladderVersion)
    }
  }
  assert.equal(bindings.length, 120)
  assert.equal(new Set(bindings.map((b) => b.id)).size, manifest.cases.length)
  for (const b of bindings) {
    const entry = manifest.cases.find((c) => c.id === b.id)!
    assert.equal(entry.digest, b.digest)
    assert.equal(b.point, points[entry.level - 1])
    assert.equal(entry.validator, b.validator)
    assert.equal(b.track, entry.family)
  }
})
test('M9.2 ambiguous and out-of-band requests stay unknown, specializations remain distinct', () => {
  for (const family of ['text', 'json', 'unknown', '__proto__', 'constructor', ''])
    assert.equal(difficulty(family, 1), null)
  for (const n of [-1, 0, 1.5, 4, NaN, Infinity]) assert.equal(difficulty('reasoning', n), null)
  assert.deepEqual(difficulty('invoice', 1), difficulty('extraction', 1))
  assert.equal(difficulty('triage', 2)?.dimension, 'classification')
  assert.equal(difficulty('code_review', 2)?.dimension, 'debugging')
  assert.equal(difficulty('math', 2)?.dimension, 'reasoning')
  assert.notEqual(difficulty('math', 2)?.track, difficulty('reasoning', 2)?.track)
})
test('M9.2 missing levels, errors, and sparse support never create bounds or interpolation', () => {
  for (const rows of [[], sample(2, 100), sample(3, 100), sample(1, 0, 4)]) {
    const c = estimate(scope, rows)
    assert.equal(c.lower, null)
    assert.equal(c.capability, null)
  }
  const sparse = estimate(scope, sample(1, 5))
  assert.equal(sparse.capability, 25)
  assert.equal(sparse.lower, null)
  assert.equal(distance(difficulty('reasoning', 1), sparse, scope), null)
  const hole = estimate(scope, [...sample(1, 100), ...sample(3, 200)])
  assert.equal(hole.lower, 25)
  assert.equal(hole.curve[2].fitted, null)
  assert.equal(distance(difficulty('reasoning', 3), hole, scope), null)
  const censored = estimate(scope, [
    ...sample(1, 100),
    { ...sample(1, 101)[100], outcome: 'unresolved' },
  ])
  assert.equal(censored.capability, null)
  assert.equal(censored.curve[0].unresolved, 1)
})
test('M9.2 weighted monotone fit pools adjacent violations, preserving raw lower bounds', () => {
  const rows = [...sample(1, 8, 2), ...sample(2, 30), ...sample(3, 4, 1)]
  const c = estimate(scope, rows)
  assert.deepEqual(
    c.curve.map((r) => r.fitted),
    [0.95, 0.95, 0.8],
  )
  assert.equal(c.capability, 50)
  assert.equal(c.lower, null)
  assert.deepEqual(c, estimate(scope, rows.reverse()))
  const cascade = estimate(scope, [...sample(1, 1, 1), ...sample(2, 2, 1), ...sample(3, 5)])
  assert.deepEqual(
    cascade.curve.map((r) => r.fitted),
    [0.8, 0.8, 0.8],
  )
})
test('M9.2 exact simultaneous limits and separate capability units charge uncertainty once', () => {
  assert.equal(estimate(scope, sample(1, 79)).lower, null)
  assert.equal(estimate(scope, sample(1, 80)).lower, 25)
  const c = estimate(scope, [...sample(1, 100), ...sample(2, 100), ...sample(3, 1)])
  assert.equal(c.capability, 75)
  assert.equal(c.lower, 50)
  assert.deepEqual(distance(difficulty('reasoning', 2), c, scope), {
    gap: 25,
    uncertainty: 25,
    conservativeGap: 0,
  })
  assert.equal(distance(difficulty('reasoning', 3), c, scope)?.conservativeGap, -25)
  assert.equal(estimate(scope, [...sample(1, 100), ...sample(2, 100), ...sample(3, 100)]).lower, 75)
  assert.ok(Math.abs(binomialFailureUpper(1, 2, 0.05) - Math.sqrt(0.95)) < 1e-12)
  assert.equal(binomialFailureUpper(5, 5, 0.01), 1)
  for (const alpha of [0, NaN, 1]) assert.throws(() => binomialFailureUpper(1, 5, alpha))
})
test('M9.2 variants collapse and disagreeing grades cannot inflate support', () => {
  const variants = Array<Observation>(5000).fill(sample(1, 1)[0])
  assert.equal(estimate(scope, variants).curve[0].total, 1)
  const conflict: Observation[] = [
    ...variants,
    { ...variants[0], outcome: 'fail' },
    { ...variants[0], outcome: 'unresolved' },
  ]
  assert.equal(estimate(scope, conflict).curve[0].passed, 0)
  assert.deepEqual(estimate(scope, conflict), estimate(scope, conflict.reverse()))
  assert.throws(() => estimate(scope, sample(1, 5001)))
})
test('M9.2 incompatible model, validator, task, language, context and version abstain', () => {
  const c = estimate(scope, sample(1, 100)),
    q = difficulty('reasoning', 1)!
  for (const field of Object.keys(scope)) {
    const other = { ...scope, [field]: field === 'track' ? 'math' : 'other' }
    assert.throws(() => estimate(scope, [{ ...sample(1, 1)[0], scope: other }]))
    assert.equal(distance(q, c, other), null)
  }
  assert.equal(distance(difficulty('math', 1), c, scope), null)
  assert.equal(distance({ ...q, target: 0.5 }, c, scope), null)
  assert.equal(distance(null, c, scope), null)
  for (const bad of [{ level: 4 }, { group: '' }, { outcome: 'verified' }, { group: 'a b' }])
    assert.throws(() => estimate(scope, [{ ...sample(1, 1)[0], ...bad } as Observation]))
})
const full = bindings.map(({ id, digest, supported }) => ({
  id,
  digest,
  outcome: supported ? 'pass' : 'unsupported',
}))
test('M9.2 complete synthetic sweep provides coverage but cannot certify a model', () => {
  const r = probeReport('model', full)
  assert.deepEqual([...r.unsupported].sort(), ['coding', 'summary', 'translation'])
  assert.ok(r.curves.every((c) => c.lower === null))
  assert.equal(r.curves.find((c) => c.scope.track === 'extraction')!.curve[0].total, 1)
  assert.equal(r.curves.find((c) => c.scope.track === 'reasoning')!.curve[2].total, 2)
  assert.deepEqual(probeReport('model', [...full].reverse()), r)
  const missing = probeReport('model', full.slice(1))
  assert.equal(missing.curves.find((c) => c.scope.track === 'extraction')!.capability, null)
  assert.doesNotMatch(JSON.stringify(r), /Amount due|Return only|prompt|expected/)
})
test('M9.2 stale, foreign, duplicated and unsupported evidence fails closed', () => {
  for (const bad of [{ id: 'unknown' }, { digest: 'old' }, { outcome: 'ok' }])
    assert.throws(() => probeReport('model', [{ ...full[0], ...bad }]))
  assert.throws(() => probeReport('model', [...full, full[0]]))
  assert.throws(() =>
    probeReport('model', [{ ...full.find((r) => r.outcome === 'unsupported')!, outcome: 'pass' }]),
  )
})

test('M9.2 authenticated audit reads fresh matching probes only, with no provider dispatch', async () => {
  const db = new Ledger()
  const models = [
    {
      kind: 'local' as const,
      origin: 'http://127.0.0.1:6666',
      model: 'private-model',
      fingerprint: 'fp1',
      provisional: true,
      deploymentId: 'engine1',
    },
    {
      kind: 'cloud' as const,
      origin: 'https://example.org',
      model: 'private-other',
      fingerprint: 'fp2',
      provisional: false,
      deploymentId: 'engine2',
    },
  ]
  let calls = 0
  const server = gateway('', '', {
    models,
    policy: {},
    ledger: db,
    clientToken: 'client',
    cloudFetch: async () => {
      calls++
      throw Error('unexpected')
    },
  })
  const url = (await listen(server)) + '/router/ladders'
  const auth = { headers: { authorization: 'Bearer client' } }
  const read = async () => {
    const response = await fetch(url, auth)
    assert.equal(response.status, 200)
    const rows = await response.json()
    assert.doesNotMatch(JSON.stringify(rows), /private-|example.org|127.0.0.1|prompt|expected|client/)
    assert.deepEqual(
      rows.map((r: any) => r.deploymentId),
      ['engine1', 'engine2'],
    )
    return rows.map(
      (r: any) => r.report?.curves.find((c: any) => c.scope.track === 'extraction').capability,
    )
  }
  try {
    assert.equal((await fetch(url)).status, 401)
    assert.deepEqual(await read(), [null, null])
    const cases = bindings.filter((b) => b.track === 'extraction' && b.level === 1)
    for (const b of cases) {
      const result = { id: b.id, outcome: 'pass', ms: 1 }
      db.saveProbe('fp1', manifest.suite, b.digest, result, Date.now() - 3700000)
      db.saveProbe('fp2', manifest.suite, b.digest, result, Date.now() - 3700000)
      db.saveProbe('fp1', manifest.suite, 'old-' + b.digest, result)
      db.saveProbe('fp1', 'another-suite', b.digest, result)
    }
    assert.deepEqual(await read(), [null, 25])
    for (const b of cases)
      db.saveProbe('fp1', manifest.suite, b.digest, { id: b.id, outcome: 'pass', ms: 1 })
    assert.deepEqual(await read(), [25, 25])
    db.saveProbe('fp1', manifest.suite, cases[0].digest, { id: cases[0].id, outcome: 'fail', ms: 1 })
    assert.deepEqual(await read(), [null, 25])
    models[1] = { ...models[1], fingerprint: 'replaced' }
    assert.deepEqual(await read(), [null, null])
    assert.equal(calls, 0)
  } finally {
    server.close()
    server.closeAllConnections()
  }
})

test('M9.2 exhaustive small curves stay monotone and never claim a bound above the estimate', () => {
  for (let a = 0; a <= 3; a++)
    for (let b = 0; b <= 4; b++)
      for (let c = 0; c <= 5; c++) {
        const result = estimate(scope, [
          ...sample(1, a, 3 - a),
          ...sample(2, b, 4 - b),
          ...sample(3, c, 5 - c),
        ])
        const [x, y, z] = result.curve.map((r) => r.fitted!)
        assert.ok(x >= y && y >= z && z >= 0 && x <= 1)
        assert.ok(Math.abs(x * 3 + y * 4 + z * 5 - a - b - c) < 1e-10)
        assert.ok((result.lower ?? 0) <= (result.capability ?? 0))
      }
})

test('M9.2 replay local engine reports from frozen grades without inference', () => {
  for (const engine of ['strata', 'llama']) {
    const file = new URL('../docs/results/m92-' + engine + '.json', import.meta.url)
    const { counts, outcomes, report } = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(report.digest, ladderDigest)
    assert.deepEqual(Object.keys(outcomes).sort(), bindings.map((b) => b.id).sort())
    const results = bindings.map(({ id, digest }) => ({ id, digest, outcome: outcomes[id] }))
    for (const key of ['pass', 'fail', 'unsupported', 'error']) {
      assert.equal(counts[key], results.filter((r) => r.outcome === key).length)
    }
    assert.equal(counts.error, 0)
    assert.deepEqual(probeReport(report.curves[0].scope.fingerprint, results), report)
  }
})
