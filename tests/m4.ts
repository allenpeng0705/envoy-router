import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { provider } from './fixtures.ts'
import { Ledger } from '../src/ledger.ts'
import { Scheduler } from '../src/scheduler.ts'
import { manifest, quickCases } from '../src/evaluation.ts'

export async function runM4(id: string) {
  const trace: string[] = []
  const dir = mkdtempSync(join(tmpdir(), 'policy-'))
  const file = join(dir, 'db')
  let db = new Ledger(file)
  try {
    if (id === 'E32') {
      const before = JSON.stringify(manifest)
      const p = await provider('L', [{ text: '{"due":307}' }], trace)
      const fp = 'a'.repeat(64)
      const scheduler = new Scheduler(
        db,
        () => ({ kind: 'local', origin: p.url, model: 'fixture', fingerprint: fp }),
        'quick',
        1,
        1,
      )
      try {
        for (const c of quickCases)
          db.saveProbe(fp, 'v1', manifest.cases.find((m) => m.id === c.id)!.digest, {
            id: c.id,
            outcome: 'pass',
            ms: 1,
          })
        for (let i = 0; i < 2; i++) {
          const key = 'failure' + i
          db.reserve(key, 0, 0, 'Balanced', { family: 'invoice', difficulty: 2 })
          db.record(key, 1, 'local', 'invalid', 0, 0, 10, fp, 'due-v1')
          db.finish(key, 0, 'failed')
        }
        scheduler.changed()
        for (let i = 0; i < 100 && !db.probes(fp, 'variants-v1', 0).length; i++) await delay(10)
        assert.deepEqual(trace, ['B'])
        assert.equal(db.probes(fp, 'variants-v1', 0)[0].outcome, 'pass')
        assert.match(p.calls[0].raw, /Subtotal/)
        assert.ok(!p.calls[0].raw.includes('private-marker'))
        assert.equal(JSON.stringify(manifest), before)
        assert.equal(db.evidence(fp, 'due-v1').samples, 2)
      } finally {
        scheduler.stop()
        p.close()
      }
    } else {
      const { replayData, seed } = await import('./policy-fixture.ts')
      seed(db, id === 'E35' ? 5 : 60)
      await delay(5)
      const data = replayData()
      if (id === 'E33') for (const row of data.pairs.slice(0, 40)) row.local.outcome = 'declined'
      const report = db.learning.evaluate(data)
      if (id === 'E34') {
        assert.equal(report.reason, 'passed')
        const version = db.learning.status().active
        assert.notEqual(version, 'baseline')
        db.close()
        db = new Ledger(file)
        assert.equal(db.learning.status().active, version)
        db.learning.observe(version, 'invalid')
        db.learning.observe(version, 'invalid')
        db.close()
        db = new Ledger(file)
        assert.equal(db.learning.status().active, 'baseline')
        assert.equal(db.learning.status().last?.reason, 'quality regression')
        db.learning.evaluate(data)
        assert.equal(db.learning.status().active, 'baseline')
      } else {
        assert.equal(report.reason, id === 'E33' ? 'quality' : 'insufficient training')
        assert.equal(db.learning.status().active, 'baseline')
        if (id === 'E33') assert.ok(report.candidate!.costPerCorrect! < report.baseline!.costPerCorrect!)
      }
    }
    return trace
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
