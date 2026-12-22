import { analyze, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { requestShadow } from '../src/request-score.ts'
import { capabilityShadow } from '../src/capability.ts'
import { exhaustive, shortlist, compareSelection } from '../src/shortlist.ts'
import { extraction, referenceSuite } from '../src/reference-bank.ts'

const prompt = 'Extract the order number. Record: 427'
const messages = [{ role: 'user', content: prompt }]
const task = analyze(messages)
const shadow = requestShadow({ messages }, task)
const local = (id: number): Deployment => ({
  kind: 'local',
  origin: 'http://127.0.0.1:' + (8000 + id),
  model: 'm' + id,
  deploymentId: 'd' + id,
  fingerprint: 'fp' + id,
  cost: 0,
  quality: id === 0 ? 0.7 : 0.7 + (id % 5) / 20,
  eta: 0.4 + id / 100,
  failureDomain: 'gpu-' + (id % 3),
})
function pool(n: number) {
  return Array.from({ length: n }, (_, i) => local(i))
}
function stats(run: () => unknown, rounds: number) {
  const ms = []
  for (let i = 0; i < rounds; i++) {
    const start = performance.now()
    run()
    ms.push(performance.now() - start)
  }
  ms.sort((a, b) => a - b)
  return {
    median: ms[Math.floor(rounds * 0.5)],
    p95: ms[Math.floor(rounds * 0.95)],
  }
}

const db = new Ledger()
for (const ref of extraction)
  db.saveProbe('fp0', referenceSuite, ref.digest, { id: ref.id, outcome: 'pass', ms: 1 })

const rows = [1, 2, 4, 16, 64].map((n) => {
  const models = pool(n)
  const full = exhaustive(models, task, {})
  const kept = shortlist(models)
  const compared = compareSelection(full, exhaustive(kept, task, {}))
  return {
    n,
    shortlist: kept.length,
    matched: compared.matched,
    lost: compared.lost,
    plan: stats(() => exhaustive(models, task, {}), 200),
    shadow: stats(() => capabilityShadow(shadow, models, db), 50),
    shortlistPlan: stats(() => exhaustive(shortlist(models), task, {}), 200),
  }
})
db.close()
console.log(JSON.stringify({ node: process.version, rounds: { plan: 200, shadow: 50 }, rows }, null, 2))
