import assert from 'node:assert/strict'
import { smoke } from './baseline.ts'
import { generate, localEndpoint } from '../src/adapter.ts'
import { analyze, plan, reviewBand, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { predict } from '../src/profile.ts'
const [cache, url, name] = process.argv.slice(2)
assert.ok(cache && url && name)
const models: Deployment[] = ['m1-pinned', name].map((model, i) => ({
  kind: 'local',
  cost: 0,
  origin: i ? localEndpoint(url) : 'http://127.0.0.1:8080',
  model,
  fingerprint: model,
  quality: 0.75,
}))
const split = 20
const variant = process.argv.includes('--original') ? 0 : 1
// Expected values and operation counts are independent of the router.
const rows = Array.from({ length: 36 }, (_, i) => {
  const a = 23 + 7 * i + (i >= split ? 17 * variant : 0),
    b = 11 + 3 * i + (i >= split ? 8 * variant : 0),
    c = 2 + (i % 4)
  const [expression, value, level] =
    i < 20
      ? ([a + ' * ' + b, a * b, 1] as const)
      : i < 28
        ? ([b + ' * ' + a, b * a, 1] as const)
        : i < 32
          ? ([a + ' + ' + b + ' * ' + c, a + b * c, 2] as const)
          : (['(' + a + ' - ' + b + ') * ' + c + ' + 7', (a - b) * c + 7, 3] as const)
  const content =
    (i < 20 ? 'What is ' + expression + '?' : 'Evaluate ' + expression + '.') +
    ' Return only the number.'
  return { messages: [{ role: 'user', content }], value: String(value), level }
})
await smoke(
  cache,
  async () => {
    const db = new Ledger()
    const results = []
    try {
      for (const [i, item] of rows.entries()) {
        const q = analyze(item.messages)
        assert.equal(q.difficulty, item.level)
        assert.equal(q.check, undefined)
        const route = plan(
          models.map((m) => predict(m, q, db)),
          q,
          { localOnly: true, noRetry: true },
        )!
        const attempts = []
        for (const m of models) {
          const start = performance.now()
          const answer = (
            await generate(
              m.origin,
              m.model,
              item.messages,
              AbortSignal.timeout(20000),
              undefined,
              false,
              128,
              { temperature: 0 },
            )
          ).choices[0]
          const ms = Math.round(performance.now() - start)
          const correct =
            answer.finish_reason !== 'length' && answer.message.content.trim() === item.value
          attempts.push({ model: m.model, ms, correct })
          if (i >= split) continue
          const id = m.model + i
          assert.ok(reviewBand(q))
          db.reserve(id, 0, 0, 'Balanced', {
            family: q.family,
            difficulty: q.difficulty,
            need: q.need,
            reviewBand: reviewBand(q),
          })
          db.record(id, 1, 'local', 'unknown', 0, 0, ms, m.fingerprint, null, {
            ms,
            routeMs: ms,
            shortFamily: q.family,
          })
          db.finish(id, 0, 'ok')
          db.grade(id, correct)
        }
        results.push({
          i,
          level: item.level,
          attempts,
          selected: route.first.model,
          eta: route.eta,
          p95: route.p95,
          source: route.first.evidence?.source,
        })
      }
      console.log(JSON.stringify({ split, variant, results }, null, 2))
    } finally {
      db.close()
    }
  },
  128,
)
