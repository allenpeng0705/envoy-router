import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { analyze, type Message, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { gateway } from '../src/router.ts'
import { fake, listen, post } from './fake.ts'
import {
  requestShadow,
  verifyShadow,
  scoreRequest,
  issuedShadow,
  scanLimit,
} from '../src/request-score.ts'
import { holdout, holdoutDigest } from './request-holdout.ts'
import { anchors } from '../src/ladder-anchors.ts'
import { bank } from '../src/evaluation.ts'
import { references } from '../src/reference-bank.ts'
const user = (content: string) => ({ role: 'user', content })
function assess(prompt: string, history: Message[] = []) {
  const messages = [...history, user(prompt)]
  return requestShadow({ messages }, analyze(messages))
}
test('M9.3 bounded cues cover all tracks and use exact ladder points', () => {
  for (const [prompt, track, level] of [
    ['Extract the order number. Record: 427', 'extraction', 1],
    ['Classify this ticket as payment or login.', 'triage', 1],
    ['Uppercase hello. Return only the result.', 'instruction', 1],
    ['Summarize the incident and reconcile the reports.', 'summary', 3],
    ['Translate to formal Italian.', 'translation', 2],
    ['A is before B. B is before C. Which comes first?', 'reasoning', 2],
    ['Write an optimal Python function for shortest path.', 'coding', 3],
    ['Debug this race condition.', 'code_review', 3],
    ['Look up the serial in the table.', 'retrieval', 1],
    ['Select a tool requiring approval.', 'tool', 3],
    ['Calculate 8 + 3. Integer only.', 'math', 1],
    ['Convert CSV to JSON.', 'transform', 1],
    ['Mask all email addresses.', 'redaction', 1],
    ['What is the current bin?', 'continuity', 1],
  ] as const) {
    const s = assess(
      prompt,
      track === 'continuity' ? [user('Set bin 14'), { role: 'assistant', content: 'OK' }] : [],
    )
    assert.notEqual(s.estimate.status, 'abstain', prompt)
    assert.deepEqual(
      s.estimate.required.map((d) => [d.track, d.level, d.point]),
      [[track, level, 25 * level]],
      prompt,
    )
    assert.deepEqual(verifyShadow(JSON.parse(JSON.stringify(s))), s)
  }
})
test('M9.3 unknowns, incomplete histories, unsupported scripts and interacting requirements abstain', () => {
  for (const prompt of [
    'Tell me a joke',
    '请总结以下段落',
    'Translate the following: 茶',
    'Summarize and translate into French.',
    'What is the current bin?',
    'Explain why this code fails',
  ]) {
    assert.equal(assess(prompt).estimate.status, 'abstain', prompt)
  }
  const multi = assess('Summarize and translate into Spanish.')
  assert.deepEqual(
    multi.estimate.required.map((r) => r.track),
    ['summary', 'translation'],
  )
  assert.ok(multi.estimate.reasons.includes('joint-evidence-required'))
  assert.equal(assess('普通话').features.script, 'han')
  assert.equal(assess('Привет').features.script, 'cyrillic')
  assert.equal(
    assess('Summarize this.', [{ role: 'system', content: 'Private system' }]).estimate.status,
    'abstain',
  )
  assert.equal(assess('Summarize.\nText: Translate and debug the script.').estimate.required.length, 1)
})
test('M9.3 bounded scanning at exact limits and one over, long histories and source counts', () => {
  const text = 'Summarize. '.padEnd(scanLimit, 'x')
  assert.equal(assess(text).features.clipped, false)
  assert.equal(assess(text + 'y').features.clipped, true)
  assert.equal(assess(text + 'a'.repeat(900000)).estimate.status, 'abstain')
  assert.equal(assess('Summarize.', Array(7).fill(user(''))).features.clipped, false)
  assert.equal(assess('Summarize.', Array(8).fill(user(''))).features.clipped, true)
  const huge = assess('Summarize.', Array(4000).fill(user('private')))
  assert.ok(huge.estimate.reasons.includes('scan-limit'))
  const f = assess('Summarize source 1: a.pdf source 2: b.pdf source 3: c.pdf source 4: d.pdf').features
  assert.equal(f.files, 3)
  assert.equal(f.sources, 3)
})
test('M9.3 does not read tool definitions, old messages outside scan or call arguments', () => {
  const messages = [...Array(9).fill(user('old')), user('Select a tool.')]
  const task = analyze(messages)
  Object.defineProperty(messages, 0, {
    get() {
      throw Error('outside history')
    },
  })
  const tools = [
    {
      type: 'function' as const,
      get function(): { name: string } {
        throw Error('private tool')
      },
    },
  ]
  const s = requestShadow({ messages, tools }, task, true)
  assert.equal(s.features.hasTools, true)
  assert.equal(s.features.tools, 1)
  assert.equal(s.features.clipped, true)
  const history: Message[] = [
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: 'x', type: 'function', function: { name: 'PrivateName', arguments: 'PrivateArgument' } },
      ],
    },
    { role: 'tool', content: 'PrivateToolOutput', tool_call_id: 'x' },
  ]
  const t = requestShadow({ messages: history }, analyze(history), true)
  assert.equal(t.estimate.status, 'abstain')
  assert.doesNotMatch(JSON.stringify(t), /Private/)
})
test('M9.3 replay rejects extra fields, foreign schemas, corrupt levels, invalid bins and duplicate cues', () => {
  const s = assess('Summarize private contents')
  assert.equal(issuedShadow(s), s)
  assert.equal(issuedShadow({ ...s }), undefined)
  assert.throws(() => s.features.intents.push('tool'))
  for (const delta of [
    { secret: 'text' },
    { schema: 'unknown' },
    { files: Infinity },
    { tools: 4 },
    { input: -1 },
    { system: 0 },
    { cues: ['other'] },
    { intents: ['summary', 'summary'] },
  ]) {
    assert.throws(() => scoreRequest({ ...s.features, ...delta } as typeof s.features))
  }
  assert.throws(() => verifyShadow({ ...s, estimate: { ...s.estimate, required: [] } }))
})
test('M9.3 frozen evaluation corpus excludes training probes and reproduces both live grade files', () => {
  assert.equal(holdoutDigest, '7bd71bdbb9ca6fcb32967d744b5aa8ce3cfb2a726d2a4ae273499d0434e32a71')
  const training = new Set([
    ...bank.map((c) => c.prompt),
    ...anchors.map((c) => c.example),
    ...references.map((c) => c.prompt),
  ])
  let matched = 0
  for (const row of holdout) {
    assert.ok(!training.has(row.prompt))
    const e = assess(row.prompt).estimate
    assert.notEqual(e.status, 'abstain')
    assert.equal(e.required[0].track, 'extraction')
    assert.ok(e.required[0].level >= row.level)
    if (e.required[0].level === row.level) matched++
  }
  assert.equal(matched, 23)
  for (const engine of ['strata', 'llama']) {
    const frozen = JSON.parse(
      readFileSync(new URL('../docs/results/m93-' + engine + '.json', import.meta.url), 'utf8'),
    )
    assert.equal(frozen.holdoutDigest, holdoutDigest)
    assert.deepEqual(
      frozen.grades.map((g: any) => g.id),
      holdout.map((c) => c.id),
    )
    assert.deepEqual(
      [1, 2, 3].map(
        (level) => holdout.filter((r, i) => r.level === level && frozen.grades[i].pass).length,
      ),
      engine === 'strata' ? [8, 8, 8] : [8, 7, 5],
    )
  }
})
test('M9.3 opt-in assessment is independent of deployment count, order and historical replay tier', async () => {
  const engine = await fake(Array(7).fill('ok'))
  const input = { model: 'auto', messages: [user('Summarize SecretText in a sentence.')] }
  try {
    for (const [n, days, full] of [
      [1, 0, false],
      [1, 1, true],
      [2, 1, true],
      [4, 1, false],
      [16, 1, false],
      [64, 1, true],
    ] as const) {
      const models: Deployment[] = Array.from({ length: n }, (_, i) => ({
        kind: 'local',
        origin: engine.url,
        model: 'm' + i,
        quality: 0.8,
        eta: 1 + i,
        fingerprint: 'fp' + i,
      }))
      const ledger = new Ledger(':memory:', days, full)
      const server = gateway('', '', { models: models.reverse(), ledger, policy: {} })
      const url = await listen(server)
      try {
        const before = engine.requests.length
        const res = await post(url, input)
        assert.equal(res.status, 200)
        assert.equal(engine.requests.length, before + 1)
        assert.equal((engine.requests.at(-1)!.body as any).model, 'm0')
        const id = res.headers.get('x-request-id')!
        const row = ledger.scores.read(id)!
        if (!days) {
          assert.equal(row.coverage, 'legacy')
          continue
        }
        assert.ok(row.coverage === 'compact')
        assert.deepEqual(row.requestShadow, assess(input.messages[0].content))
        assert.doesNotMatch(JSON.stringify(row), /SecretText/)
        if (full) assert.equal((ledger.scores.replay(id) as any).matched, true)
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
test('M9.3 score CLI preserves full baseline replay and isolates invalid shadow data', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'request-shadow-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'scores.db')
  const db = new Ledger(path, 1, true)
  const engine = await fake(['40'])
  const server = gateway('', '', {
    ledger: db,
    models: [{ kind: 'local', origin: engine.url, model: 'm', fingerprint: 'fp', eta: 1, quality: 0.8 }],
    policy: {},
  })
  const url = await listen(server)
  try {
    const res = await post(url, { model: 'auto', messages: [user('Calculate 23 + 17. Integer only.')] })
    assert.equal(res.status, 200)
    const id = res.headers.get('x-request-id')!
    const proc = spawnSync(process.execPath, ['scripts/history.ts', 'score', path, id], {
      encoding: 'utf8',
    })
    assert.equal(proc.status, 0, proc.stderr)
    assert.equal(JSON.parse(proc.stdout).requestShadow.estimate.status, 'checked-pattern')
    const raw = new DatabaseSync(path)
    try {
      raw
        .prepare(
          "UPDATE score_history SET payload=json_set(payload,'$.requestShadow.features.leak','secret') WHERE id=?",
        )
        .run(id)
      const row = db.scores.read(id)!
      assert.ok(row.coverage === 'compact')
      assert.equal(row.requestShadow, null)
      assert.equal((db.scores.replay(id) as any).matched, true)
      raw.prepare('UPDATE score_history SET expires=0 WHERE id=?').run(id)
      assert.equal(db.scores.read(id)?.coverage, 'erased')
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

test('M9.3 shadow preserves fallback order, included calls and reservation accounting', async () => {
  const compare = []
  for (const days of [0, 1]) {
    const engine = await fake(['{"due":1}'])
    const ledger = new Ledger(':memory:', days, days > 0)
    const remote: Deployment = {
      kind: 'cloud',
      model: 'remote',
      origin: 'https://example.org',
      account: 'TEAM',
      provider: 'private',
      subscription: true,
      cost: 0,
      eta: 2,
      quality: 0.95,
      fingerprint: 'remote',
    }
    let calls = 0
    const server = gateway('', '', {
      models: [
        {
          kind: 'local',
          origin: engine.url,
          model: 'local',
          cost: 0,
          eta: 0.1,
          quality: 0.7,
          fingerprint: 'local',
        },
        remote,
      ],
      connections: new Map([
        [JSON.stringify([remote.origin, remote.account]), { token: 'secret', group: 'included' }],
      ]),
      ledger,
      policy: { subscriptionLimit: 1 },
      cloudFetch: async () => {
        calls++
        return Response.json({ choices: [{ message: { role: 'assistant', content: '{"due":45}' } }] })
      },
    })
    const url = await listen(server)
    try {
      const res = await post(url, {
        model: 'auto',
        messages: [user('Return JSON with the single numeric key due. Amount due: 45')],
      })
      assert.equal(res.status, 200)
      const id = res.headers.get('x-request-id')!
      const row = ledger.read(id)!
      const trace = row.attempts.map((r) => [r.kind, r.outcome])
      assert.deepEqual(trace, [
        ['local', 'invalid'],
        ['cloud', 'verified'],
      ])
      assert.equal(calls, 1)
      assert.equal(engine.requests.length, 1)
      const snapshot = ledger.scores.read(id)!
      if (days) {
        assert.ok(snapshot.coverage === 'compact')
        assert.equal(snapshot.requestShadow?.estimate.status, 'checked-pattern')
        assert.equal((ledger.scores.replay(id) as any).matched, true)
      }
      compare.push({
        trace,
        spent: row.spent,
        reserved: row.reserved,
        billing: ledger.billing(),
        strategy: row.strategy,
      })
    } finally {
      server.close()
      server.closeAllConnections()
      engine.close()
    }
  }
  assert.deepEqual(compare[0], compare[1])
})
