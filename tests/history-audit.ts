import assert from 'node:assert/strict'
import { smoke } from './baseline.ts'
import { generate, localEndpoint } from '../src/adapter.ts'
import { capabilityFamily, analyze, validate, plan, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { predict } from '../src/profile.ts'
import { readFileSync } from 'node:fs'
import { digest } from '../src/evolution.ts'

// Independent answer key. Learn only from the earlier half. Never train on evaluation cases.
const cases = [
  ['Calculate 301 - 67. Integer only.', '234'],
  ['Uppercase basalt. Return only the result.', 'BASALT'],
  ['Find N in this table: N=019,R=091. Return only the value.', '019'],
  ['Calculate 213 * 7. Integer only.', '1491'],
  ['Uppercase marble. Return only the result.', 'MARBLE'],
  ['Find G in this table: A=52,G=25. Return only the value.', '25'],
  ['Calculate 402 - 93. Integer only.', '309'],
  ['Uppercase copper. Return only the result.', 'COPPER'],
  ['Find K in this table: K=912,L=921. Return only the value.', '912'],
  ['Calculate 157 * 13. Integer only.', '2041'],
  ['Uppercase granite. Return only the result.', 'GRANITE'],
  ['Find Q in this table: A=75,Q=057. Return only the value.', '057'],
  ['Calculate 8402 - 1625. Integer only.', '6777'],
  ['Uppercase amethyst. Return only the result.', 'AMETHYST'],
  ['Find Z in this table: Y=772,Z=727. Return only the value.', '727'],
  ['Calculate 341 * 27. Integer only.', '9207'],
  ['Uppercase pumice. Return only the result.', 'PUMICE'],
  ['Find V in this table: V=081,T=108. Return only the value.', '081'],
  ['Calculate 670 - 824. Integer only.', '-154'],
  ['Uppercase obsidian. Return only the result.', 'OBSIDIAN'],
  ['Find T in this table: K=508,T=805. Return only the value.', '805'],
  ['Calculate 86 * 42. Integer only.', '3612'],
  ['Uppercase zircon. Return only the result.', 'ZIRCON'],
  ['Find J in this table: J=010,F=100. Return only the value.', '010'],
]
const split = 12
async function collect(origin: string, model: string) {
  const rows = []
  for (const [i, [content, answer]] of cases.entries()) {
    const messages = [{ role: 'user', content }]
    const start = performance.now()
    const result = await generate(
      localEndpoint(origin),
      model,
      messages,
      AbortSignal.timeout(20000),
      undefined,
      false,
      96,
      { temperature: 0 },
    )
    const choice = result.choices[0]
    const value = choice.message.content.trim()
    const correct = choice.finish_reason !== 'length' && value === answer
    const task = analyze(messages)
    assert.ok(task.check)
    assert.equal(choice.finish_reason !== 'length' && validate(task, value) === 'verified', correct)
    rows.push({ i, correct, ms: Math.round(performance.now() - start) })
  }
  console.log(JSON.stringify({ model, suite: digest(cases), split, rows }, null, 2))
}
function compare(paths: string[]) {
  const db = new Ledger()
  const inputs = paths.map((p) => JSON.parse(readFileSync(p, 'utf8')))
  assert.equal(inputs.length, 2)
  assert.notEqual(inputs[0].model, inputs[1].model)
  const models: Deployment[] = inputs.map(({ model, rows, suite, split: cut }) => {
    assert.equal(suite, digest(cases))
    assert.equal(cut, split)
    assert.equal(rows.length, cases.length)
    for (const [i, row] of rows.entries()) {
      assert.equal(row.i, i)
      assert.equal(typeof row.correct, 'boolean')
      assert.ok(Number.isFinite(row.ms) && row.ms >= 0)
      if (i >= split) continue
      const task = analyze([{ role: 'user', content: cases[i][0] }])
      const id = model + i
      db.reserve(id, 0, 0, 'Balanced', {
        family: task.family,
        need: task.need,
        difficulty: task.difficulty,
      })
      db.record(
        id,
        1,
        'local',
        row.correct ? 'verified' : 'invalid',
        null,
        0,
        row.ms,
        model,
        task.check!.key,
        { ms: row.ms, shortFamily: capabilityFamily(task) },
      )
      db.finish(id, 0, row.correct ? 'ok' : 'failed')
    }
    return { kind: 'local', model, origin: model, fingerprint: model, cost: 0, quality: 0.7 }
  })
  const rows = cases.slice(split).map(([content], j) => {
    const task = analyze([{ role: 'user', content }])
    const learned = models.map((m) => predict(m, task, db))
    const route = plan(learned, task, {})!
    const i = split + j
    const result = (m: Deployment) => inputs.find((x) => x.model === m.model).rows[i]
    const first = result(route.first)
    const second = !first.correct && route.second ? result(route.second) : undefined
    return {
      i,
      family: task.family,
      primary: route.first.model,
      correct: first.correct || !!second?.correct,
      retry: !!second,
      ms: first.ms + (second?.ms ?? 0),
    }
  })
  console.log(
    JSON.stringify(
      {
        suite: digest(cases),
        split,
        individual: inputs.map((x) => ({
          model: x.model,
          correct: x.rows.slice(split).filter((r: { correct: boolean }) => r.correct).length,
        })),
        rows,
      },
      null,
      2,
    ),
  )
  db.close()
}
const [mode, ...args] = process.argv.slice(2)
if (mode === 'compare') compare(args)
else if (mode === 'cpu') await smoke(args[0], () => collect('http://127.0.0.1:8080', 'm1-pinned'), 96)
else if (mode === 'server') await collect(args[0], args[1])
else throw Error('Use cpu CACHE, server URL MODEL or compare FILE FILE')
