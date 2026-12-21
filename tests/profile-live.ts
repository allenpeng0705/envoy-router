import { supportedCount } from '../src/evaluation.ts'
import { smoke } from './baseline.ts'
import { startGateway } from './scenarios.ts'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

async function sample(url: string) {
  const times = []
  for (let i = 0; i < 6; i++) {
    if (i > 0) await delay(215)
    const started = performance.now()
    const r = await fetch(url + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'auto',
        messages: [
          { role: 'user', content: 'Return JSON with the single numeric key due. Amount due: $45' },
        ],
      }),
      signal: AbortSignal.timeout(30000),
    })
    assert.equal(r.status, 200)
    const data = await r.json()
    assert.equal(JSON.parse(data.choices[0].message.content).due, 45)
    const ms = Math.round(performance.now() - started)
    const log = await fetch(url + '/router/requests/' + r.headers.get('x-request-id')).then((r) =>
      r.json(),
    )
    times.push({
      ms,
      etaMs: Math.round(log.decision.etaSeconds * 1000),
      outcome: log.attempts[0].outcome,
    })
  }
  return times
}
assert.ok(process.argv[2], 'Provide the installed CPU cache directory')
await smoke(process.argv[2], async (startupMs) => {
  const base = {
    EVAL_LIMIT: String(supportedCount + 10),
    AUTO_DISCOVER: '1',
    LOCAL_ONLY: '1',
    EVAL_IDLE_MS: '150',
    LEDGER_PATH: 'evidence.db',
  }
  const p = await startGateway({ ...base, LOCAL_EVAL: 'auto' })
  let cleanup = true
  const get = async (url: string) => (await fetch(url + '/router/profiles').then((r) => r.json()))[0]
  try {
    let row = await get(p.url)
    assert.equal(row.model, 'm1-pinned')
    const cutoff = Date.now() + 360000
    while (row.counts.pass + row.counts.fail < 2 && Date.now() < cutoff) {
      await delay(25)
      row = await get(p.url)
    }
    assert.ok(row.counts.pending > 0)
    const enabled = await sample(p.url)
    while (row.counts.pending > 0 && Date.now() < cutoff) {
      await delay(400)
      row = await get(p.url)
    }
    assert.equal(row.counts.pending, 0)
    assert.equal(row.counts.unsupported, 15)
    assert.equal(row.counts.error, 0)
    assert.equal(row.counts.pass + row.counts.fail, supportedCount)

    await p.close(true)
    cleanup = false
    const restart = await startGateway({ ...base, LOCAL_EVAL: 'auto' }, false, p.dir)
    try {
      await delay(600)
      const cached = await get(restart.url)
      assert.equal(cached.fingerprint, row.fingerprint)
      assert.equal(cached.scheduler.dispatched, 0)
      assert.deepEqual(cached.counts, row.counts)
    } finally {
      await restart.close(true)
    }
    const off = await startGateway({ ...base, LOCAL_EVAL: 'off' }, false, p.dir)
    let disabled
    try {
      disabled = await sample(off.url)
    } finally {
      await off.close()
    }
    console.log(
      JSON.stringify(
        {
          engine: 'llama.cpp b10331 CPU Qwen3.5 0.8B Q4_K_M',
          startupMs,
          profile: row,
          restartProbes: 0,
          enabled,
          disabled,
        },
        null,
        2,
      ),
    )
  } finally {
    if (cleanup) await p.close()
  }
})
