import test from 'node:test'
import assert from 'node:assert/strict'
import { workload, judge, runWorkload, cloudConfig } from '../src/workloads.ts'
import { provider } from './fixtures.ts'
import { analyze } from '../src/plan.ts'
test('representative cases have stable labels and do not score commentary or duplicate keys', () => {
  assert.equal(workload.length, 24)
  assert.equal(new Set(workload.map((c) => c.id)).size, 24)
  for (const c of workload) {
    assert.equal(analyze(c.messages).family, c.family, c.id)
    assert.ok(judge(c, c.expected), c.id)
    assert.ok(!judge(c, c.expected + ' because ...'), c.id)
    assert.ok(!judge(c, 'wrong'), c.id)
  }
  const c = workload.find((c) => c.family === 'tool')!
  assert.ok(!judge(c, c.expected.replace('{', '{"name":"bad",')))
})
test('failed calls and truncated correct prefixes count against every submission', async (t) => {
  const cases = workload.slice(0, 3)
  const trace: string[] = []
  const p = await provider(
    'L',
    [
      { text: cases[0].expected },
      503,
      {
        raw: JSON.stringify({
          choices: [{ message: { content: cases[2].expected }, finish_reason: 'length' }],
        }),
      },
    ],
    trace,
  )
  t.after(p.close)
  const r = await runWorkload({ engine: 'strata', model: 'fixture', url: p.url }, cases)
  assert.equal(r.total.correct, 1)
  assert.equal(r.total.errors, 1)
  assert.equal(r.total.submitted, 3)
  assert.equal(trace.length, 3)
  assert.ok(!JSON.stringify(r).includes(cases[0].messages[0].content))
})
test('cloud runner requires a positive per-call ceiling, budget and explicit opt-in', async () => {
  const env = {
    OPENAI_API_KEY: 'secret-marker',
    OPENAI_BASE_URL: 'https://example.invalid/service/v1/',
    OPENAI_MODEL: 'm',
    VALIDATION_CALL_MAX: '500',
    VALIDATION_BUDGET: '1000',
  }
  assert.throws(() => cloudConfig(env))
  const allowed = { ...env, ALLOW_PAID_VALIDATION: '1' }
  for (const bad of [
    { VALIDATION_CALL_MAX: '0' },
    { VALIDATION_BUDGET: '499' },
    { OPENAI_BASE_URL: 'http://example.invalid/v1' },
    { OPENAI_BASE_URL: 'https://example.invalid/v1?key=x' },
  ])
    assert.throws(() => cloudConfig({ ...allowed, ...bad }))
  const config = cloudConfig(allowed)
  let calls = 0
  const report = await runWorkload(config, workload, async (url, init) => {
    assert.equal(url, 'https://example.invalid/service/v1/chat/completions')
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer secret-marker')
    assert.equal(init?.redirect, 'error')
    calls++
    return new Response(null, { status: 503 })
  })
  assert.equal(calls, 2)
  assert.equal(report.skipped, 22)
  assert.ok(!JSON.stringify(report).includes('secret-marker'))
})

test('included plan validation caps calls and stops at quota rejection', async () => {
  const v = cloudConfig({
    OPENAI_API_KEY: 'test-key',
    OPENAI_BASE_URL: 'https://example.invalid/v1',
    OPENAI_MODEL: 'MiniMax-M3',
    VALIDATION_BILLING: 'subscription',
    ALLOW_PAID_VALIDATION: '1',
  })
  let calls = 0
  const result = await runWorkload(v, workload, async (_, init) => {
    calls++
    const body = JSON.parse(String(init?.body))
    assert.equal(body.temperature, undefined)
    assert.deepEqual(body.thinking, { type: 'disabled' })
    return new Response(null, { status: 429 })
  })
  assert.equal(calls, 1)
  assert.equal(result.skipped, 23)
  assert.equal(result.reservedMicrodollars, 0)
})

import { Ledger } from '../src/ledger.ts'
import { profile, predict } from '../src/profile.ts'
import { plan, type Deployment } from '../src/plan.ts'
import { gateway } from '../src/router.ts'
import { listen, post } from './fake.ts'
import { recordWorkload } from '../src/workloads.ts'
const local: Deployment = {
  kind: 'local',
  model: 'fixture',
  origin: '',
  fingerprint: 'local',
  cost: 0,
  quality: 0.7,
}
const sub: Deployment = {
  kind: 'cloud',
  model: 'fixture',
  origin: '',
  cost: 0,
  quality: 0.95,
  subscription: true,
}
test('subscriptions conserve quota on simple tasks and prefer capability for complex work', () => {
  const simple = analyze([{ role: 'user', content: 'hello' }])
  const hard = analyze([{ role: 'user', content: 'Refactor and implement a distributed scheduler' }])
  assert.equal(plan([local, sub], simple, {})?.first.kind, 'local')
  assert.equal(plan([local, sub], hard, {})?.first.kind, 'cloud')
  assert.equal(plan([local, sub], hard, { localOnly: true })?.first.kind, 'local')
  assert.equal(
    plan(
      [
        { ...local, eta: 40000 },
        { ...sub, eta: 3 },
      ],
      simple,
      {},
    )?.first.kind,
    'cloud',
  )
})
test('workload evidence stays bound to the deployment and family', async (t) => {
  const db = new Ledger()
  t.after(() => db.close())
  const cases = workload.filter((c) => c.family === 'tool')
  const p = await provider(
    'L',
    cases.map((c) => ({ text: c.expected })),
    [],
  )
  t.after(p.close)
  const result = await runWorkload({ engine: 'strata', url: p.url, model: 'fixture' }, cases)
  recordWorkload(db, 'local', result)
  const item = predict(local, analyze(cases[0].messages), db)
  assert.equal(item.samples, 3)
  assert.equal(item.quality, 0.8)
  assert.equal(
    predict({ ...local, fingerprint: 'other' }, analyze(cases[0].messages), db).samples,
    undefined,
  )
  assert.equal(predict(local, analyze(workload[0].messages), db).samples, undefined)
  assert.equal(profile(local, db).counts.pass, 0)
})
test('subscription allowance cannot be overspent concurrently or bypassed by retry', async (t) => {
  const p = await provider('C', [{ text: 'ok' }], [])
  t.after(p.close)
  const db = new Ledger()
  const server = gateway('', '', {
    ledger: db,
    models: [{ ...sub, origin: p.url }],
    policy: { subscriptionLimit: 1 },
    token: 'synthetic',
  })
  const base = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const results = await Promise.all([post(base), post(base)])
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 429])
  assert.equal(p.calls.length, 1)
  assert.equal(db.remaining(30), 30)
})
test('simple work should use cloud when local evidence is weak or slow', () => {
  const task = analyze([{ role: 'user', content: 'hello' }])
  for (const m of [
    { ...local, quality: 0.35 },
    { ...local, eta: 9 },
  ])
    assert.equal(plan([m, { ...sub, eta: 3 }], task, {})?.first.kind, 'cloud')
})
test('included plan has no implicit daily cap', async (t) => {
  const p = await provider(
    'C',
    Array.from({ length: 25 }, () => ({ text: 'ok' })),
    [],
  )
  t.after(p.close)
  const server = gateway('', '', {
    ledger: new Ledger(),
    models: [{ ...sub, origin: p.url }],
    policy: {},
    token: 'synthetic',
  })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  for (let i = 0; i < 25; i++) assert.equal((await post(url)).status, 200)
})
test('one measured cloud time should not suppress local cold starts for simple work', () => {
  const simple = analyze([{ role: 'user', content: 'hello' }])
  assert.equal(plan([local, { ...sub, eta: 4 }], simple, {})?.first.kind, 'local')
})
test('failed subscription dispatch pauses cloud and keeps local work available', async (t) => {
  const trace: string[] = []
  const cloud = await provider('C', [429], trace)
  const l = await provider('L', [{ text: 'done' }], trace)
  t.after(cloud.close)
  t.after(l.close)
  const server = gateway('', '', {
    models: [
      { ...local, origin: l.url },
      { ...sub, origin: cloud.url },
    ],
    policy: {},
    token: 'synthetic',
    ledger: new Ledger(),
  })
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const url = await listen(server)
  const input = {
    model: 'auto',
    messages: [{ role: 'user', content: 'Implement and refactor a scheduler' }],
  }
  assert.equal((await post(url, input)).status, 429)
  assert.equal((await post(url, input)).status, 200)
  assert.deepEqual(trace, ['C', 'L'])
})

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
test('subscription entry point loads one selected model without exposing credentials or requiring a budget', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'subscription-'))
  const dir = join(home, '.envoy-router')
  mkdirSync(dir)
  writeFileSync(
    join(dir, 'validation.env'),
    'OPENAI_BASE_URL=https://fixture.invalid/v1\nOPENAI_MODEL=selected\nOPENAI_API_KEY=private-test-marker\n',
  )
  const child = spawn(process.execPath, ['--import', './tests/offline.ts', 'scripts/subscription.ts'], {
    env: {
      HOME: home,
      USERPROFILE: home,
      SystemRoot: process.env.SystemRoot,
      AUTO_DISCOVER: '0',
      PORT: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const done = once(child, 'exit')
  t.after(async () => {
    child.kill()
    await done
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  })
  const [line] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(3000) })
  const url = String(line).trim()
  const token = readFileSync(join(dir, 'client-token'), 'utf8').trim()
  assert.notEqual(token, 'private-test-marker')
  assert.equal((await fetch(url + '/health')).status, 401)
  const response = await fetch(url + '/router/profiles', {
    headers: { authorization: 'Bearer ' + token },
  })
  const text = await response.text()
  assert.equal(response.status, 200)
  assert.ok(!text.includes('private-test-marker') && !text.includes(token))
  assert.deepEqual(
    JSON.parse(text).map((m: Deployment) => m.model),
    ['selected'],
  )
})
test('family detection also covers wording outside benchmark prompts', () => {
  for (const [family, content] of [
    ['triage', 'Route this customer ticket to a team'],
    ['transform', 'Transform the spreadsheet rows into JSON'],
    ['tool', 'Choose the appropriate tool for this request'],
    ['retrieval', 'Find the invoice number in the records below'],
    ['code_review', 'Check this function for bugs'],
    ['redaction', 'Mask the email before sharing'],
  ])
    assert.equal(analyze([{ role: 'user', content }]).family, family)
})

import { Scheduler } from '../src/scheduler.ts'
import { bank, manifest, quickCases } from '../src/evaluation.ts'
import { setTimeout as pause } from 'node:timers/promises'
test('cold subscription traffic directs idle probes and moves the next qualified request local', async (t) => {
  const db = new Ledger()
  const trace: string[] = []
  const probes = bank.filter((c) => c.family === 'triage')
  for (const c of quickCases) {
    db.saveProbe('local', manifest.suite, manifest.cases.find((m) => m.id === c.id)!.digest, {
      id: c.id,
      outcome: 'pass',
      ms: 10,
    })
  }
  const l = await provider('L', [...probes.map((c) => ({ text: c.expected })), { text: 'login' }], trace)
  const cloud = await provider('C', [{ text: 'login' }], trace)
  t.after(l.close)
  t.after(cloud.close)
  const model = { ...local, origin: l.url, eta: 1 }
  const scheduler = new Scheduler(db, () => model, 'full', 10, probes.length)
  const server = gateway('', '', {
    ledger: db,
    scheduler,
    models: [model, { ...sub, origin: cloud.url }],
    policy: {},
    token: 'synthetic',
  })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const request = {
    model: 'auto',
    messages: [
      {
        role: 'user',
        content:
          'Classify this ticket. Return only login, payment or defect. My private-marker account is locked.',
      },
    ],
  }
  assert.equal((await post(url, request)).status, 200)
  const end = Date.now() + 4000
  while (
    (scheduler.status().dispatched < probes.length || scheduler.status().running) &&
    Date.now() < end
  )
    await pause(20)
  assert.equal((await post(url, request)).status, 200)
  assert.deepEqual(trace, ['C', 'B', 'B', 'B', 'B', 'B', 'L'])
  assert.ok(l.calls.slice(0, 5).every((c) => !c.raw.includes('private-marker')))
})

import { gate } from './fixtures.ts'
test(
  'foreground interrupts full startup without scoring cancellation or replaying the user prompt',
  { timeout: 5000 },
  async (t) => {
    const db = new Ledger()
    const block = gate()
    const trace: string[] = []
    const p = await provider('L', [{ text: 'payment', gate: block }, { text: 'To: [MASK]' }], trace)
    const model = { ...local, origin: p.url }
    const scheduler = new Scheduler(db, () => model, 'full', 5, 2)
    t.after(() => {
      scheduler.stop()
      block.release()
      p.close()
      db.close()
    })
    scheduler.changed()
    await block.entered
    scheduler.begin()
    await block.closed.promise
    block.release()
    assert.equal(scheduler.status().startupRemaining, 3)
    assert.equal(db.probes('local', manifest.suite, 0).length, 0)
    scheduler.prioritize('redaction')
    scheduler.end()
    while (scheduler.status().dispatched < 2 || scheduler.status().running) await pause(10)
    const rows = db.probes('local', manifest.suite, 0)
    assert.deepEqual(
      rows.map((r) => r.id),
      ['screen-redaction-0'],
    )
    assert.equal(scheduler.status().startupRemaining, 2)
    assert.equal(scheduler.status().dispatched, 2)
  },
)
