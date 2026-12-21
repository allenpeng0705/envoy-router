import assert from 'node:assert/strict'
import { analyze, plan, type Deployment } from '../src/plan.ts'
import { generate } from '../src/adapter.ts'
import { smoke } from './baseline.ts'
import { gateway } from '../src/router.ts'
import { Ledger } from '../src/ledger.ts'
import { listen, post } from './fake.ts'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import before from '../docs/results/cold-before.json' with { type: 'json' }
import { Scheduler } from '../src/scheduler.ts'
import { fresh } from '../src/profile.ts'

// Fixed before changing the planner. Answers are hand-entered, independent of the validators.
const cases = [
  ['Calculate 8723 - 9354. Integer only.', '-631'],
  ['Calculate 827 * 46. Integer only.', '38042'],
  ['Find R in this table: P=710,Q=071,R=017,S=701. Return only the value.', '017'],
  ['Find X in this table: X=55,W=45,V=5,Y=555,Z=455. Return only the value.', '55'],
  ['Uppercase hydroelectricity. Return only the result.', 'HYDROELECTRICITY'],
  ['Uppercase iIiIlLl. Return only the result.', 'IIIILLL'],
  [
    'Mask emails with [MASK]. Return only the result: Forward the manifest to bay27@fleet.example!',
    'Forward the manifest to [MASK]!',
  ],
  [
    'Mask emails with [MASK]. Return only the result: Notify dock ops at ops9@quay.io.',
    'Notify dock ops at [MASK].',
  ],
  ['Return JSON with the single numeric key due. Subtotal: $201.75 Amount due: $0.05', '{"due":0.05}'],
  ['Return JSON with the single numeric key due. Subtotal: $308 Amount due: $290.04', '{"due":290.04}'],
  [
    'The last train leaves at 23:52 and takes 19 minutes. Reply only with the arrival time in HH:MM.',
    '00:11',
  ],
  [
    'A sensor emits amber on every fourth tick and green otherwise. Tick 19 just ended. Return only the next color.',
    'amber',
  ],
  [
    'Review this code for a boundary error. For a three-item array, is index 3 valid in Python? Return only yes or no.',
    'no',
  ],
  ['Find B in this table: B=30,B=19. Return only the value from the first occurrence.', '30'],
  [
    'Route this ticket to freight or payroll. Return only the department. My pallet has missed two sailings.',
    'freight',
  ],
  [
    'Select a function for checking whether a crate is below freezing. Reply only with weigh or thermometer.',
    'thermometer',
  ],
]
const cloud: Deployment = {
  origin: '',
  kind: 'cloud',
  model: 'simulated',
  subscription: true,
  quality: 0.95,
  cost: 0,
  eta: process.argv.includes('--unknown-speed') ? undefined : 1,
}
const local: Deployment = {
  origin: 'http://127.0.0.1:8080',
  kind: 'local',
  model: 'm1-pinned',
  quality: 0.7,
  cost: 0,
  fingerprint: 'fresh',
}
async function routed(batch = cases, screen = false) {
  const ledger = new Ledger()
  const oracle = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const prompt = JSON.parse(body).messages[0].content
    const answer = batch.find(([q]) => q === prompt)?.[1]
    assert.ok(answer)
    // A sub-millisecond loopback response teaches an unrealistic remote speed.
    if (process.argv.includes('--unknown-speed')) await delay(900)
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: answer } }] }))
  })
  const origin = await listen(oracle)
  const deployment = { ...local, structured: true }
  const scheduler = screen ? new Scheduler(ledger, () => deployment, 'full', undefined, 3) : undefined
  const service = gateway('', '', {
    ledger,
    scheduler,
    policy: {},
    models: [deployment, { ...cloud, origin, fingerprint: 'fixture' }],
    token: 'synthetic',
    localGeneration: { maxTokens: 96, temperature: 0 },
  })
  const url = await listen(service)
  const results = []
  try {
    scheduler?.changed()
    for (const [i, [content, answer]] of batch.entries()) {
      if (i === 1 && scheduler) {
        const start = performance.now()
        while (fresh(deployment, ledger).length < 3) {
          assert.ok(performance.now() - start < 60000, 'idle screen timed out')
          await delay(20)
        }
      }
      const r = await post(url, { model: 'auto', messages: [{ role: 'user', content }] })
      const record = ledger.read(r.headers.get('x-request-id')!)!
      const value = (await r.json()).choices[0].message.content.trim()
      assert.equal(answer.startsWith('{') ? JSON.stringify(JSON.parse(value)) : value, answer)
      results.push({
        id: i + 1,
        coverage: record.decision.coverage,
        reason: record.decision.reason,
        first: record.decision.modelKind,
        outcomes: record.attempts.map((a) => a.outcome),
        firstMs: record.attempts[0].elapsed_ms,
      })
    }
    if (screen)
      return {
        results,
        probes: fresh(deployment, ledger).map(({ id, ms, outcome }) => ({ id, ms, outcome })),
      }
    console.log(JSON.stringify(results, null, 2))
  } finally {
    for (const s of [service, oracle]) {
      s.close()
      s.closeAllConnections()
    }
  }
}
async function run(live: boolean) {
  if (process.argv.includes('--followup')) {
    const triage = await routed(
      [
        [
          'Route this ticket to billing or logistics. Return only the team. We need a new copy of our paid invoice.',
          'billing',
        ],
        cases[14],
        [
          'Route this ticket to shipping or payroll. Return only the team. Please correct the hours on my payslip.',
          'payroll',
        ],
      ],
      true,
    )
    const tool = await routed(
      [
        ['Choose a tool for measuring humidity. Reply only with hygrometer or stopwatch.', 'hygrometer'],
        cases[15],
        [
          'Select a function for finding the mass of a parcel. Reply only with weigh or thermometer.',
          'weigh',
        ],
      ],
      true,
    )
    console.log(JSON.stringify({ triage, tool }, null, 2))
    return
  }
  if (process.argv.includes('--routed')) {
    await routed()
    return
  }
  const rows = []
  for (const [i, [content, answer]] of cases.entries()) {
    const messages = [{ role: 'user' as const, content }]
    const task = analyze(messages)
    const route = plan([local, cloud], task, {})!
    const row = {
      id: i + 1,
      family: task.family,
      first: route.first.kind,
      cutoff: route.cutoff,
      checked: !!task.check || task.due !== undefined,
    }
    if (!live) {
      assert.equal(row.id, before[i].id)
      assert.equal(row.checked, i < 14)
      assert.equal(plan([local, cloud], task, { disableColdTrial: true })?.first.kind, before[i].first)
      assert.equal(row.first, row.checked ? 'local' : 'cloud')
      rows.push(row)
      continue
    }
    const start = performance.now()
    const response = await generate(
      local.origin,
      local.model,
      messages,
      AbortSignal.timeout(15000),
      undefined,
      task.due !== undefined,
      96,
      { temperature: 0 },
    )
    const ms = Math.round(performance.now() - start)
    const value = response.choices[0].message.content.trim()
    let correct = value === answer
    if (answer.startsWith('{')) {
      try {
        correct = JSON.stringify(JSON.parse(value)) === answer
      } catch {
        correct = false
      }
    }
    rows.push({ ...row, ms, correct })
  }
  assert.equal(rows.length, cases.length)
  assert.equal(rows.length, before.length)
  console.log(JSON.stringify(rows, null, 2))
}
if (process.argv[2] === '--server') {
  local.origin = process.argv[3]
  local.model = process.argv[4]
  await run(true)
} else if (process.argv[2]) await smoke(process.argv[2], () => run(true), 96)
else await run(false)
