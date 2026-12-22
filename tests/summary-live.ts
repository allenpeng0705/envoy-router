import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { smoke } from './baseline.ts'
import { Ledger } from '../src/ledger.ts'
import { Scheduler } from '../src/scheduler.ts'
import { summaryProfile, summaryBank } from '../src/summary-screen.ts'
import { fresh } from '../src/profile.ts'
import { localEndpoint } from '../src/adapter.ts'

async function run(origin: string, model: string) {
  const local = {
    kind: 'local' as const,
    origin: localEndpoint(origin),
    model,
    fingerprint: 'temporary-summary-test',
  }
  const ledger = new Ledger()
  const scheduler = new Scheduler(ledger, () => local, 'full', 50, 0, undefined, summaryBank.length)
  try {
    scheduler.changed()
    scheduler.requestSummary()
    const start = performance.now()
    while (summaryProfile(local, ledger).completed < summaryBank.length) {
      assert.ok(performance.now() - start < 90000, 'summary screen timed out')
      await delay(25)
    }
    const report = summaryProfile(local, ledger)
    assert.equal(report.eligible, false)
    assert.equal(fresh(local, ledger).length, 0)
    assert.equal(scheduler.status().dispatched, summaryBank.length)
    console.log(
      JSON.stringify({ model, elapsedMs: Math.round(performance.now() - start), ...report }, null, 2),
    )
    assert.ok(!report.cases.some((c) => c.outcome === 'error'))
  } finally {
    scheduler.stop()
    ledger.close()
  }
}
if (process.argv[2] === '--server') await run(process.argv[3], process.argv[4])
else await smoke(process.argv[2], () => run('http://127.0.0.1:8080', 'm1-pinned'), 128)
