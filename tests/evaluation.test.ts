import test from 'node:test'
import assert from 'node:assert/strict'
import { bank, check, runSuite } from '../src/evaluation.ts'
import { provider } from './fixtures.ts'

test('120 deterministic cases, known answers, no unchecked code execution', () => {
  const buckets = new Map<string, number>()
  assert.equal(bank.length, 120)
  assert.equal(new Set(bank.map((c) => c.id)).size, 120)
  for (const c of bank) {
    const key = c.family + c.level
    buckets.set(key, (buckets.get(key) ?? 0) + 1)
    if (c.family === 'coding') {
      assert.equal(check(c, 'any'), 'unsupported')
      continue
    }
    assert.equal(check(c, c.expected), 'pass', c.id)
    assert.equal(check(c, 'wrong'), 'fail', c.id)
  }
  assert.equal(buckets.size, 23)
  assert.equal(buckets.get('code_review1'), 9)
  assert.equal(buckets.get('reasoning3'), 8)
  assert.equal(buckets.get('continuity2'), 3)
})
test('scoring is independent of transport and skips unsupported cases', async (t) => {
  const trace: string[] = []
  const p = await provider('L', [{ text: bank[0].expected }, 503, { text: 'wrong' }], trace)
  t.after(p.close)
  const results = await runSuite(p.url, 'fixture', [
    ...bank.slice(0, 3),
    bank.find((c) => c.family === 'coding')!,
  ])
  assert.deepEqual(
    results.map((x) => x.outcome),
    ['pass', 'error', 'fail', 'unsupported'],
  )
  assert.deepEqual(trace, ['B', 'B', 'B'])
  assert.equal(JSON.parse(p.calls[0].raw).messages[0].content, bank[0].prompt)
})

import { manifest, quickCases } from '../src/evaluation.ts'
test('manifest is deterministic, covers the matrix and never exports reference answers', () => {
  assert.equal(manifest.cases.length, 120)
  assert.equal(quickCases.length, 10)
  assert.equal(new Set(quickCases.map((c) => c.id)).size, 10)
  for (const entry of manifest.cases) {
    assert.ok(!('expected' in entry))
    assert.ok(!('prompt' in entry))
    assert.equal(entry.version, entry.family === 'extraction' ? 2 : 1)
    assert.ok(entry.requires.includes('text'))
    assert.equal(entry.requires.includes('isolated-code'), entry.family === 'coding')
    assert.ok(entry.validator.endsWith('-v' + entry.version))
    assert.match(entry.digest, /^[a-f0-9]{64}$/)
  }
  assert.equal(new Set(manifest.cases.map((c) => c.digest)).size, 120)
})
test('validators accept whitespace and equivalent JSON numbers without accepting extra fields', () => {
  const c = bank.find((c) => c.id === 'extraction-1-1')!
  assert.equal(check(c, ' { "due": 20.00 } '), 'pass')
  for (const bad of [
    '{"due":20.0000000000000001}',
    '{}',
    'null',
    '[]',
    '{"due":"20"}',
    '{"due":20,"other":1}',
    '{"due":20.01}',
    '{"due":1,"due":20}',
  ])
    assert.equal(check(c, bad), 'fail', bad)
  const ambiguous = bank.find((c) => c.id === 'extraction-3-2')!
  assert.equal(check(ambiguous, '{"due":null}'), 'pass')
  assert.equal(check(ambiguous, '{"due":24}'), 'fail')
  const math = bank.find((c) => c.id === 'math-1-1')!
  assert.equal(check(math, ' 20 '), 'pass')
  assert.equal(check(math, '20.0'), 'fail')
  assert.equal(check(math, '21'), 'fail')
})

test('multi-turn probes send the full correction history without reference fields', async (t) => {
  const c = bank.find((c) => c.family === 'continuity')!
  const p = await provider('L', [{ text: c.expected }], [])
  t.after(p.close)
  const [row] = await runSuite(p.url, 'fixture', [c])
  assert.equal(row.outcome, 'pass')
  assert.deepEqual(JSON.parse(p.calls[0].raw).messages, [
    ...c.history!,
    { role: 'user', content: c.prompt },
  ])
  assert.equal(c.history!.length, 6)
})

test('new logic and state probes map to their measured difficulty bands', () => {
  for (const c of bank.filter(
    (c) =>
      c.id.startsWith('screen-') ||
      c.id.startsWith('logic-chain') ||
      c.id.startsWith('state-chain') ||
      c.id.startsWith('review-index'),
  )) {
    const task = analyze(probeMessages(c))
    assert.equal(task.family, c.family, c.id)
    assert.equal(task.difficulty, c.level, c.id)
    assert.ok(task.shortAnswer, c.id)
  }
})
import { analyze } from '../src/plan.ts'
import { probeMessages } from '../src/evaluation.ts'
test('structured probes compare values and types regardless of key order', () => {
  const c = bank.find((c) => c.family === 'transform')!
  assert.equal(check(c, '{"count":14,"item":"lime"}'), 'pass')
  assert.equal(check(c, '{"count":0,"count":14,"item":"lime"}'), 'fail')
  assert.equal(check(c, '{"count":"14","item":"lime"}'), 'fail')
  assert.equal(check(c, '{"count":14,"item":"lime","extra":1}'), 'fail')
})
