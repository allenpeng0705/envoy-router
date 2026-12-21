import assert from 'node:assert/strict'
import { gateway } from '../src/router.ts'
import { Ledger } from '../src/ledger.ts'
import { listen, post } from './fake.ts'
import { discoverLocal } from '../src/discovery.ts'
import { identity } from '../src/profile.ts'
import { checks, type Check } from '../src/checks.ts'
import type { Deployment } from '../src/plan.ts'
import { checkedVariants } from '../src/evolution.ts'

const [origin, model] = process.argv.slice(2)
assert.ok(origin && model, 'Provide a trusted local origin and model ID')
const ledger = new Ledger()
const m = await discoverLocal([origin], ledger, model)
assert.equal(m?.model, model)
const local: Deployment = {
  origin: m!.origin,
  model,
  kind: 'local',
  context: m!.context,
  cost: 0,
  quality: 0.7,
}
Object.assign(local, identity(local, m!.metadata ?? {}))
const service = gateway('', '', {
  models: [local],
  ledger,
  policy: { localOnly: true },
  localGeneration: { maxTokens: 256, temperature: 0 },
})
const url = await listen(service)
const results = []
try {
  for (const key of Object.keys(checks) as Check[]) {
    for (const c of checkedVariants(key)) {
      const response = await post(url, {
        model: 'auto',
        messages: [{ role: 'user', content: c.prompt }],
      })
      const row = ledger.read(response.headers.get('x-request-id')!)!
      const body = await response.json()
      const passed = response.ok && body.choices[0].message.content.trim() === c.expected
      assert.equal(row.attempts.length, 1)
      assert.equal(row.attempts[0].outcome === 'verified', passed)
      assert.ok(!JSON.stringify(row).includes(c.prompt))
      results.push({
        id: c.id,
        status: response.status,
        passed,
        outcome: row.attempts[0].outcome,
        ms: row.attempts[0].elapsed_ms,
      })
    }
  }
  console.log(JSON.stringify({ model, results }, null, 2))
} finally {
  service.close()
  service.closeAllConnections()
}
