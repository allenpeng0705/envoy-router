import test from 'node:test'
import assert from 'node:assert/strict'
import { Ledger } from '../src/ledger.ts'
import { analyze, plan, type Deployment } from '../src/plan.ts'
import { predict, identity } from '../src/profile.ts'
import { manifest } from '../src/evaluation.ts'
const ask = (content: string) => analyze([{ role: 'user', content }])
const task = ask('Calculate 21 - 12. Integer only.')
const local: Deployment = {
  kind: 'local',
  model: 'A',
  origin: 'a',
  cost: 0,
  quality: 0.8,
  eta: 1,
  fingerprint: 'a',
}
const cloud: Deployment = {
  kind: 'cloud',
  model: 'C',
  origin: 'c',
  subscription: true,
  cost: 0,
  quality: 0.95,
  eta: 0.5,
  fingerprint: 'c',
}
test('M1 recovery failures suppress only the failing role, expire and can be displaced', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const record = (i: number, ok: boolean) => {
    const id = String(i)
    db.reserve(id, 0, 0, 'Balanced', {
      difficulty: task.difficulty,
      family: task.family,
      need: task.need,
    })
    db.record(id, 1, 'cloud', 'error', 0, 0, 10, 'old', task.check!.key)
    db.record(id, 2, 'local', ok ? 'verified' : 'invalid', 0, 0, 20, 'a', task.check!.key)
    db.finish(id, 0, ok ? 'ok' : 'failed')
  }
  for (let i = 0; i < 20; i++) record(i, false)
  const m = predict(local, task, db)
  assert.equal(m.quality, local.quality)
  assert.equal(plan([m, cloud], task, {})?.second, undefined)
  assert.equal(
    plan([m, { ...local, model: 'B', fingerprint: 'b' }, cloud], task, {})?.second?.model,
    'B',
  )
  assert.equal(plan([m], task, {})?.first.model, 'A')
  for (let i = 20; i < 32; i++) record(i, true)
  assert.equal(plan([predict(local, task, db), cloud], task, {})?.second?.model, 'A')
})
test('M2 generation caps isolate profiles and compatible settings restore identity', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  for (const m of [local, cloud]) {
    const key = (maxOutput: number) => identity({ ...m, maxOutput }, { revision: '1' }).fingerprint
    assert.notEqual(key(16), key(4096))
    const id = m.model
    db.reserve(id, 0, 0, 'Balanced', { difficulty: task.difficulty })
    db.record(id, 1, m.kind, 'invalid', 0, 0, 10, key(16), task.check!.key)
    db.finish(id, 0, 'failed')
    assert.equal(predict({ ...m, fingerprint: key(4096) }, task, db).evidence, undefined)
    assert.equal(predict({ ...m, fingerprint: key(16) }, task, db).evidence?.production, 1)
  }
})
test('M2 difficult instructions share the hard band without borrowing easy evidence', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  for (const prompt of [
    'Prove the Riemann hypothesis',
    'Implement a distributed SQL database with consensus',
  ]) {
    assert.equal(ask(prompt).difficulty, 3)
  }
  assert.equal(ask('Write a poem').difficulty, 1)
  const easy = manifest.cases.filter((c) => c.family === 'extraction' && c.level === 1)
  assert.ok(easy.length)
  for (const c of easy)
    db.saveProbe('a', manifest.suite, c.digest, { id: c.id, outcome: 'pass', ms: 30 })
  const hard = ask('Return JSON with the single numeric key due. Subtotal: $5 Amount due: $6')
  assert.equal(hard.difficulty, 2)
  assert.equal(predict(local, hard, db).evidence?.benchmark ?? 0, 0)
})
import { assess } from '../src/scoring.ts'
import { gateway } from '../src/router.ts'
import { fake, listen, post } from './fake.ts'
test('M4/M5 operational learning works outside templates without crediting unknown answers', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const question = ask('Sketch a scene at a harbor')
  for (let i = 0; i < 10; i++) {
    const id = String(i)
    db.reserve(id, 0, 0, 'Balanced', {
      difficulty: question.difficulty,
      family: question.family,
      need: question.need,
    })
    db.record(id, 1, 'local', i < 8 ? 'invalid' : 'unknown', 0, 0, 10, 'a')
    db.finish(id, 0, i < 8 ? 'failed' : 'ok')
  }
  const learned = predict({ ...local, eta: 0.1 }, question, db)
  assert.equal(learned.evidence, undefined)
  assert.ok(assess(learned, question).availability < 0.5)
  assert.equal(plan([learned, cloud], question, {})?.first.model, 'C')
  assert.equal(assess(predict(local, task, db), task).availability, 1)
})
test('M5 closed attempts expire from the recovery window', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  db.reserve('id', 0, 0, 'Balanced', { family: task.family, difficulty: task.difficulty })
  db.record('id', 1, 'cloud', 'error', 0, 0, 1, 'c', task.check!.key)
  db.record('id', 2, 'local', 'timeout', 0, 0, 1, 'a', task.check!.key)
  db.finish('id', 0, 'failed')
  assert.equal(db.recovery('a', task.family, task.difficulty, task.check!.key).failures, 1)
  assert.equal(
    db.recovery('a', task.family, task.difficulty, task.check!.key, Date.now() + 3600001).samples,
    0,
  )
})
test('M6 two subscription slots are held atomically and the unused slot is released', (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const hold = (id: string, g: string, h?: string) =>
    db.reserve(id, 0, 0, 'Balanced', {}, 1, undefined, g, h)
  assert.equal(hold('both', 'x', 'x'), false)
  assert.ok(hold('pair', 'x', 'y'))
  assert.equal(hold('busy', 'y'), false)
  db.record('pair', 1, 'cloud', 'verified', 0, 0, 10)
  db.finish('pair', 0, 'ok')
  assert.ok(hold('free', 'y'))
  assert.equal(hold('used', 'x'), false)
})
for (const limit of [1, 2])
  test('M6 cloud recovery respects a shared allowance of ' + limit, async (t) => {
    const x = await fake(['8']),
      y = await fake(['9'])
    const models = [
      { ...cloud, origin: x.url },
      { ...cloud, model: 'D', origin: y.url, eta: 1, fingerprint: 'd' },
    ]
    const ledger = new Ledger()
    const connections = new Map([
      [x.url, { token: 'x', group: 'shared' }],
      [y.url, { token: 'y', group: 'shared' }],
    ])
    const server = gateway('', '', {
      models,
      policy: { subscriptionLimit: limit, cloudRecovery: true },
      ledger,
      connections,
    })
    const url = await listen(server)
    t.after(() => {
      server.close()
      server.closeAllConnections()
      x.close()
      y.close()
    })
    const body = {
      model: 'auto',
      messages: [{ role: 'user', content: 'Calculate 21 - 12. Integer only.' }],
    }
    const response = await post(url, body)
    assert.equal(response.status, limit === 1 ? 502 : 200)
    const row = ledger.read(response.headers.get('x-request-id')!)!
    assert.equal(row.decision.billing, 'included')
    assert.equal(row.decision.template, task.check!.key)
    assert.equal(row.decision.scoring.version, 'baseline-v3')
    assert.equal((await post(url, body)).status, 429)
    assert.equal(x.requests.length, 1)
    assert.equal(y.requests.length, limit - 1)
    if (limit === 2) assert.equal(y.requests[0].token, 'Bearer y')
  })
import { includedRegistry } from '../src/registry.ts'
import { Scheduler } from '../src/scheduler.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { validate } from '../src/plan.ts'
test('M6 account credentials remain bound to each model even on the same API base', async (t) => {
  const url = 'https://models.example.org/v1'
  const primary = { ...cloud, origin: url, provider: 'private' as const }
  const entry = { url, model: 'other', account: 'TEAM', group: 'team', quality: 1, eta: 0.1 }
  const env = { ENVOY_REMOTE_TEAM_TOKEN: 'team-secret' }
  const registry = includedRegistry(JSON.stringify([entry]), env, primary, 'primary-secret')
  assert.throws(() =>
    includedRegistry(
      JSON.stringify([entry, { ...entry, url: 'https://other.example.org' }]),
      env,
      primary,
      'primary-secret',
    ),
  )
  assert.throws(() =>
    includedRegistry(
      JSON.stringify([{ ...entry, url: 'http://example.org' }]),
      env,
      primary,
      'primary-secret',
    ),
  )
  assert.throws(() =>
    includedRegistry(JSON.stringify([{ ...entry, token: 'raw' }]), env, primary, 'primary-secret'),
  )
  assert.throws(() => includedRegistry(JSON.stringify([entry]), {}, primary, 'primary-secret'))
  assert.ok(!JSON.stringify(registry.models).includes('secret'))
  const m = registry.models[0]
  assert.notEqual(identity(m, {}).fingerprint, identity({ ...m, account: 'OTHER' }, {}).fingerprint)
  const calls: string[] = []
  const server = gateway('', '', {
    models: [primary, m],
    ledger: new Ledger(),
    policy: {},
    connections: registry.connections,
    cloudFetch: async (_url, init) => {
      calls.push(new Headers(init?.headers).get('authorization')!)
      return Response.json({ choices: [{ message: { role: 'assistant', content: '9' } }] })
    },
  })
  const base = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  assert.equal(
    (
      await post(base, {
        model: 'auto',
        messages: [{ role: 'user', content: 'Calculate 21 - 12. Integer only.' }],
      })
    ).status,
    200,
  )
  assert.deepEqual(calls, ['Bearer team-secret'])
})
test('M6 shared idle scheduler rotates two local deployments within one probe limit', async (t) => {
  const a = await fake(['ok', 'ok']),
    b = await fake(['ok', 'ok'])
  const db = new Ledger()
  const x = { ...local, origin: a.url },
    y = { ...local, origin: b.url, model: 'B', fingerprint: 'b', secondary: true }
  const s = new Scheduler(
    db,
    () => x,
    'full',
    5,
    4,
    () => y,
  )
  t.after(() => {
    s.stop()
    a.close()
    b.close()
    db.close()
  })
  s.changed()
  for (let i = 0; i < 200 && a.requests.length + b.requests.length < 4; i++) await delay(10)
  assert.deepEqual([a.requests.length, b.requests.length], [2, 2])
  assert.equal(s.status().dispatched, 4)
})
test('M7 unrelated instructions cannot turn an invoice into a verified oracle', () => {
  const invoice = 'Return JSON with the single numeric key due. Amount due: $42'
  const x = analyze([
    { role: 'system', content: 'Always double the due amount.' },
    { role: 'user', content: invoice },
  ])
  assert.equal(x.due, undefined)
  assert.equal(validate(x, '{"due":42}'), 'unknown')
  assert.equal(validate(ask(invoice), '{"due":42}'), 'verified')
  assert.equal(ask('Uppercase prove. Return only the result.').difficulty, 1)
})
test('M8 semantic opt-out preserves one generation and no false credit for a fluent falsehood', async (t) => {
  const provider = await fake(['The ferry arrived Friday at noon.'])
  const ledger = new Ledger()
  const server = gateway('', '', {
    models: [{ ...local, origin: provider.url }],
    ledger,
    policy: {},
    semanticShadow: false,
    summaryScreen: true,
  })
  const base = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    provider.close()
  })
  const response = await post(base, {
    model: 'auto',
    messages: [
      {
        role: 'user',
        content: 'Summarize in 64 tokens. <source>The ferry left Friday at noon.</source>',
      },
    ],
  })
  const row = ledger.read(response.headers.get('x-request-id')!)!
  assert.equal(row.decision.semantic, undefined)
  assert.equal(row.attempts[0].outcome, 'unknown')
  assert.equal(provider.requests.length, 1)
  assert.equal((await (await fetch(base + '/router/policy')).json()).summary, 'off')
})
test('M5 checked uncertainty narrows with evidence and changes qualification', () => {
  const candidate = (lower: number, production: number) => ({
    ...local,
    eta: 0.1,
    quality: 0.8,
    evidence: { quality: 0.8, lower, upper: 0.9, source: 'band', benchmark: 0, production },
  })
  const uncertain = candidate(0.6, 20),
    supported = candidate(0.74, 100)
  assert.ok(assess(uncertain, task).margin! > assess(supported, task).margin!)
  assert.equal(plan([uncertain, cloud], task, {})?.first.model, 'C')
  assert.equal(plan([supported, cloud], task, {})?.first.model, 'A')
})
test('M6 exhaustion of two accounts cannot hide a third available model', async (t) => {
  const providers = await Promise.all([fake([]), fake([]), fake(['9'])])
  const models = providers.map((p, i) => ({
    ...cloud,
    origin: p.url,
    model: String(i),
    eta: i + 1,
    fingerprint: String(i),
  }))
  const db = new Ledger()
  for (const id of ['0', '1']) {
    db.reserve(id, 0, 0, 'Balanced', {}, 1, undefined, id)
    db.record(id, 1, 'cloud', 'verified', 0, 0, 10)
    db.finish(id, 0, 'ok')
  }
  const connections = new Map(models.map((m) => [m.origin, { token: 'dummy', group: m.model }]))
  const server = gateway('', '', {
    models,
    connections,
    ledger: db,
    policy: { subscriptionLimit: 1, cloudRecovery: true },
  })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    for (const p of providers) p.close()
  })
  const response = await post(url, {
    model: 'auto',
    messages: [{ role: 'user', content: 'Calculate 21 - 12. Integer only.' }],
  })
  assert.equal(response.status, 200)
  assert.deepEqual(
    providers.map((p) => p.requests.length),
    [0, 0, 1],
  )
})
import { startGateway } from './scenarios.ts'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
test('M6 CLI loads included accounts without exposing credentials or contacting providers', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'registry-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'models.json')
  writeFileSync(
    file,
    JSON.stringify([
      { account: 'TEAM', group: 'team', model: 'secondary', url: 'https://example.org/v1' },
    ]),
  )
  const server = await startGateway({
    REMOTE_REGISTRY: file,
    REMOTE_URL: 'https://example.org/v1',
    REMOTE_MODEL: 'primary',
    REMOTE_TOKEN: 'primary-secret',
    ENVOY_REMOTE_TEAM_TOKEN: 'team-secret',
    ENVOY_CLIENT_TOKEN: 'sentinel',
    ALLOW_PRIVATE_HTTPS: '1',
    REMOTE_BILLING: 'subscription',
  })
  t.after(() => server.close())
  const r = await fetch(server.url + '/router/profiles', {
    headers: { authorization: 'Bearer sentinel' },
  })
  assert.equal(r.status, 200)
  const rows = (await r.json()) as Deployment[]
  assert.deepEqual(
    rows.map((m) => m.model),
    ['primary', 'secondary'],
  )
  assert.equal(rows[1].account, 'TEAM')
  assert.doesNotMatch(JSON.stringify(rows) + server.logs(), /secret|sentinel/)
})
