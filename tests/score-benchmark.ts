import assert from 'node:assert/strict'
import { analyze, type Deployment } from '../src/plan.ts'
import { replayScores, ScoreBuffer, schema } from '../src/score-snapshot.ts'
const task = analyze([{ role: 'user', content: 'Calculate 4 + 5. Integer only.' }])
const samples = 1000
function stats(times: number[]) {
  times.sort((a, b) => a - b)
  return { medianMs: times[499], p95Ms: times[949] }
}
const runs = [1, 2, 4, 16, 64].map((count) => {
  const models: Deployment[] = Array.from({ length: count }, (_, i) => ({
    kind: i % 2 ? 'cloud' : 'local',
    model: String(i),
    origin: 'fixture',
    quality: 0.8,
    eta: 0.5 + i / 10,
    cost: i % 2 ? 5 : 0,
    operations: { samples: 10, outages: 1, retryable: 2, p95: {} },
  }))
  const buffer = new ScoreBuffer(1)
  const capture = [],
    replay = []
  let bytes = 0
  for (let i = -100; i < samples; i++) {
    const start = performance.now()
    buffer.capture(task, 1, false, models, count, models[0], models[1])
    const [row] = buffer.drain()
    const middle = performance.now()
    const result = replayScores(row.input)
    const end = performance.now()
    assert.equal(result.scores.length, count)
    if (i === 0) bytes = Buffer.byteLength(JSON.stringify(row))
    if (i >= 0) {
      capture.push(middle - start)
      replay.push(end - middle)
    }
  }
  assert.equal(buffer.dropped, 0)
  return { count, bytes, capture: stats(capture), replay: stats(replay) }
})
console.log(JSON.stringify({ schema, node: process.version, samples, runs }, null, 2))
