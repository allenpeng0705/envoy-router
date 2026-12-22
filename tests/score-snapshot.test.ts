import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { analyze, type Deployment } from '../src/plan.ts'
import { ScoreBuffer, replayScores, schema, type Scorer } from '../src/score-snapshot.ts'
import { replaySemantic } from './semantic-replay.ts'
import { gateway } from '../src/router.ts'
import { listen, post } from './fake.ts'
import { Ledger } from '../src/ledger.ts'

const a: Deployment = {
  kind: 'local',
  origin: 'PrivateURL',
  model: 'PrivateModel',
  fingerprint: 'PrivateFingerprint',
  quality: 0.8,
  cost: 0,
  eta: 0,
}
const b: Deployment = {
  kind: 'cloud',
  origin: 'PrivateRemote',
  model: 'PrivateCloud',
  account: 'PrivateAccount',
  cost: 5,
}
const task = analyze([
  { role: 'user', content: 'Return JSON with the single numeric key due. Amount due: $98317' },
])
function sample() {
  const buffer = new ScoreBuffer(1)
  buffer.capture(task, 1, false, [a, b], 2, a, b)
  return buffer.drain()[0]
}
test('M9 frozen v1 scores survive JSON and omit identifying fields, outcomes and answer values', () => {
  const row = sample()
  assert.deepEqual(row.choice, { primary: 0, recovery: 1 })
  assert.equal(row.input.request.family, 'extraction')
  assert.equal(row.input.candidates[0].etaSeconds, 0)
  assert.equal(row.input.candidates[1].etaSeconds, null)
  assert.equal(row.input.candidates[1].quality, null)
  assert.doesNotMatch(JSON.stringify(row), /Private|98317|Amount due|expected|outcome|prompt/i)
  const result = replayScores(JSON.parse(JSON.stringify(row.input)))
  assert.deepEqual(result, {
    source: 'rules',
    scores: [
      { id: 0, effective: 0.8, latency: 1 },
      { id: 1, effective: 0.5, latency: 0.6 },
    ],
  })
  assert.throws(() => replayScores({ ...row.input, schema: 'future' }))
  const extra = { ...row.input, answer: 'leak' }
  assert.throws(() => replayScores(extra))
  assert.throws(() =>
    replayScores({ ...row.input, candidates: [row.input.candidates[0], row.input.candidates[0]] }),
  )
})
test('M9 scorers see only frozen features, join by candidate ID and fall back on invalid output', () => {
  const { input } = sample()
  const one = { id: 0, effective: 0.6, latency: 0.9 },
    two = { id: 1, effective: 0.4, latency: 0.5 }
  const scorer: Scorer = {
    schema,
    score: (features) => {
      assert.ok(Object.isFrozen(features.candidates[0]))
      assert.ok(!('choice' in features))
      return [two, one]
    },
  }
  assert.deepEqual(replayScores(input, scorer), { source: 'shadow', scores: [one, two] })
  for (const scores of [
    [one],
    [one, one],
    [one, { ...two, id: 2 }],
    [one, { ...two, effective: NaN }],
    [one, { ...two, latency: Infinity }],
    [one, { ...two, effective: -1 }],
    [one, { ...two, secret: 'private' }],
  ]) {
    assert.deepEqual(replayScores(input, { schema, score: () => scores }), replayScores(input))
  }
  assert.deepEqual(
    replayScores(input, { schema: 'future', score: () => [one, two] }),
    replayScores(input),
  )
  assert.deepEqual(
    replayScores(input, {
      schema,
      score: () => {
        throw Error('private')
      },
    }),
    replayScores(input),
  )
})
test('M9 capture is bounded, fails closed on ambiguous identity and drains once', () => {
  const buffer = new ScoreBuffer(1)
  buffer.capture(task, 1, false, [a, a], 2, a)
  buffer.capture(task, 1, false, [a], 2, a)
  buffer.capture(task, 1, false, [b], 2, b)
  assert.equal(buffer.dropped, 2)
  const [row] = buffer.drain()
  assert.equal(row.input.candidates[0].kind, 'local')
  assert.equal(row.excluded, 1)
  assert.deepEqual(buffer.drain(), [])
})
test('M9 opt-in capture preserves all frozen M8 provider traces, usage, grades and charges', async () => {
  const buffer = new ScoreBuffer(17)
  const rows = await replaySemantic(buffer)
  const baseline = JSON.parse(
    readFileSync(new URL('../docs/results/m8-shadow.json', import.meta.url), 'utf8'),
  )
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), baseline)
  const captured = buffer.drain()
  assert.equal(captured.length, 17)
  assert.equal(buffer.dropped, 0)
  assert.doesNotMatch(JSON.stringify(captured), /PrivateMarker|SyntheticAnswer|127[.]0|synthetic/i)
  for (const c of captured) assert.equal(replayScores(c.input).scores.length, c.input.candidates.length)
})
test('M9 snapshot follows the final reservation and excludes withheld and exhausted candidates', async (t) => {
  const buffer = new ScoreBuffer(2)
  const db = new Ledger()
  const calls: string[] = []
  const models = ['A', 'B', 'C'].map((account, i) => ({
    ...b,
    account,
    model: account,
    origin: 'https://example.org/v1',
    provider: 'private' as const,
    subscription: true,
    cost: 0,
    eta: i + 1,
    context: i === 2 ? 1 : 4096,
    quality: 0.95,
  }))
  const connections = new Map(
    models.map((m) => [JSON.stringify([m.origin, m.account]), { token: m.account, group: m.account }]),
  )
  const server = gateway('', '', {
    models,
    connections,
    ledger: db,
    policy: { subscriptionLimit: 1 },
    scoreBuffer: buffer,
    cloudFetch: async (_, init) => {
      calls.push(new Headers(init?.headers).get('authorization')!)
      return Response.json({ choices: [{ message: { role: 'assistant', content: 'ok' } }] })
    },
  })
  const base = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  for (const status of [200, 200, 429]) assert.equal((await post(base)).status, status)
  assert.deepEqual(calls, ['Bearer A', 'Bearer B'])
  assert.deepEqual(
    buffer
      .drain()
      .map((c) => [
        c.excluded,
        c.input.candidates.length,
        c.input.candidates[c.choice.primary].etaSeconds,
      ]),
    [
      [1, 2, 1],
      [2, 1, 2],
    ],
  )
})

test('M9 optional capture errors cannot strand a reservation or change a provider call', async () => {
  const buffer = new ScoreBuffer(1)
  buffer.capture = () => {
    throw Error('injected capture failure')
  }
  const rows = await replaySemantic(buffer)
  assert.deepEqual(
    JSON.parse(JSON.stringify(rows)),
    JSON.parse(readFileSync(new URL('../docs/results/m8-shadow.json', import.meta.url), 'utf8')),
  )
  assert.equal(buffer.dropped, 17)
})
test('M9 snapshot boundaries and baseline arithmetic preserve missing and observed zero values', () => {
  const buffer = new ScoreBuffer(10)
  const measured = { ...a, operations: { samples: 8, outages: 1, retryable: 3, p95: {} }, eta: 5 }
  for (const [i, n] of [256, 257, 1024, 1025, 4096, 4097].entries()) {
    buffer.capture(
      { ...task, tokens: n + 512, output: [16, 17, 128, 129, 512, 513][i] },
      [1, 2, 3, 4, 8, 9][i],
      false,
      [measured],
      1,
      measured,
    )
  }
  for (const [i, row] of buffer.drain().entries()) {
    const q = row.input.request
    const expected = [0, 1, 1, 2, 2, 3][i]
    assert.deepEqual([q.inputBand, q.outputBand, q.turnBand], [expected, expected, expected])
    const [score] = replayScores(row.input).scores
    assert.equal(score.effective, 0.8 * 0.9)
    assert.equal(score.latency, 0.5)
    assert.equal(
      replayScores({ ...row.input, request: { ...q, checked: false } }).scores[0].effective,
      0.8 * 0.7,
    )
  }
  const huge = Array.from({ length: 65 }, (_, i) => ({ ...a, model: String(i) }))
  buffer.capture(task, 1, false, huge, 65, huge[0])
  buffer.capture(task, 1, false, huge.slice(0, 64), 65, huge[0])
  assert.equal(buffer.dropped, 1)
  assert.equal(buffer.drain()[0].input.candidates.length, 64)
})
