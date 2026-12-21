import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { startGateway } from './scenarios.ts'
import { localEndpoint } from '../src/adapter.ts'
import { supportedCount } from '../src/evaluation.ts'
import { workload, judge } from '../src/workloads.ts'

const [origin, model] = process.argv.slice(2)
assert.ok(origin && model, 'Provide a trusted loopback endpoint and model ID')
const config = {
  LOCAL_URL: localEndpoint(origin),
  LOCAL_MODEL: model,
  LOCAL_ONLY: '1',
  LOCAL_EVAL: 'full',
  EVAL_IDLE_MS: '150',
}
let p = await startGateway(config)
const read = async () => (await fetch(p.url + '/router/profiles').then((r) => r.json()))[0]
const started = performance.now()
try {
  let row = await read()
  assert.equal(row.scheduler.mode, 'full')
  while (row.counts.pending && performance.now() - started < 360000) {
    await delay(150)
    row = await read()
  }
  assert.equal(row.counts.pass + row.counts.fail, supportedCount)
  const screenMs = Math.round(performance.now() - started)
  await p.close(true)
  const restart = performance.now()
  p = await startGateway(config, false, p.dir)
  const cached = await read()
  const readyMs = Math.round(performance.now() - restart)
  assert.equal(cached.fingerprint, row.fingerprint)
  assert.equal(cached.cache.change, 'unchanged')
  assert.equal(cached.cache.restored, supportedCount)
  assert.deepEqual(cached.counts, row.counts)
  const item = workload.find((c) => c.family === 'triage')!
  const response = await fetch(p.url + '/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'auto', messages: item.messages }),
    signal: AbortSignal.timeout(30000),
  })
  assert.equal(response.status, 200)
  const passed = judge(item, (await response.json()).choices[0].message.content)
  const { decision } = await fetch(
    p.url + '/router/requests/' + response.headers.get('x-request-id'),
  ).then((r) => r.json())
  assert.equal(decision.evidence.source, 'band')
  assert.equal(decision.timingSource, 'probe')
  await delay(300)
  assert.equal((await read()).scheduler.dispatched, 0)
  console.log(
    JSON.stringify(
      {
        model,
        screenMs,
        counts: row.counts,
        readyMs,
        restored: cached.cache.restored,
        restartProbes: 0,
        firstRequest: {
          id: item.id,
          passed,
          samples: decision.samples,
          timingSource: decision.timingSource,
          etaSeconds: decision.etaSeconds,
        },
      },
      null,
      2,
    ),
  )
} finally {
  await p.close()
}
