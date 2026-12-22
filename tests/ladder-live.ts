import assert from 'node:assert/strict'
import { discoverLocal } from '../src/discovery.ts'
import { identity } from '../src/profile.ts'
import { Ledger } from '../src/ledger.ts'
import { bank, manifest, runSuite } from '../src/evaluation.ts'
import { probeReport } from '../src/ladder-bank.ts'
import { localEndpoint } from '../src/adapter.ts'

async function evaluate(origin: string, model: string) {
  assert(origin && model, 'Expected local URL and model ID')
  const url = localEndpoint(origin)
  const ledger = new Ledger()
  try {
    async function fingerprint() {
      const match = await discoverLocal([url], ledger, model)
      assert(match?.metadata && match.model === model, 'Expected exact local model')
      return identity({ kind: 'local', model, origin: url, context: match.context }, match.metadata)
        .fingerprint
    }
    const before = await fingerprint()
    const results = await runSuite(url, model, bank)
    assert.equal(await fingerprint(), before, 'Local deployment changed')
    const report = probeReport(
      before,
      results.map((r) => ({ ...r, digest: manifest.cases.find((c) => c.id === r.id)!.digest })),
    )
    const counts = Object.fromEntries(
      ['pass', 'fail', 'error', 'unsupported'].map((k) => [
        k,
        results.filter((r) => r.outcome === k).length,
      ]),
    )
    assert(report.curves.every((c) => c.lower === null))
    const outcomes = Object.fromEntries(results.map((r) => [r.id, r.outcome]))
    console.log(JSON.stringify({ counts, outcomes, report }, null, 2))
    if (counts.error) process.exitCode = 1
  } finally {
    ledger.close()
  }
}
const [engine, model] = process.argv.slice(2)
if (engine === '--pinned') {
  assert(model, 'Expected cache directory')
  const { smoke } = await import('./baseline.ts')
  await smoke(model, () => evaluate('http://127.0.0.1:8080', 'm1-pinned'), 128)
} else await evaluate(engine, model)
