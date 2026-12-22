import { readFileSync, statSync } from 'node:fs'
import { auditSummary, type SummaryAudit } from '../src/summary-audit.ts'
import { classifierVersion } from '../src/semantic.ts'
import { summarySuite } from '../src/summary-screen.ts'
export function synthetic(): SummaryAudit {
  const local = { first: 'local', grade: 'acceptable', ms: 800, calls: 0, cost: 0 } as const
  const cloud = { first: 'cloud', grade: 'acceptable', ms: 1000, calls: 1, cost: 0 } as const
  return {
    version: 1,
    classifier: classifierVersion,
    suite: summarySuite,
    slice: 'en-summary-small-v1',
    deployment: 'a'.repeat(64),
    billing: 'subscription',
    targetMs: 1500,
    development: ['dev'],
    calibration: ['cal'],
    pairs: Array.from({ length: 250 }, (_, i) => ({
      group: 'source-' + i,
      baseline: { ...cloud },
      candidate: i < 200 ? { ...local } : { ...cloud },
      local: { ...local },
      cloud: { ...cloud },
    })),
  }
}
if (import.meta.main) {
  const path = process.argv[2]
  if (path && statSync(path).size > 8388608) throw Error('Audit input exceeds 8 MiB')
  let input: SummaryAudit
  try {
    input = path ? JSON.parse(readFileSync(path, 'utf8')) : synthetic()
  } catch {
    throw Error('Unreadable audit input')
  }
  console.log(JSON.stringify({ synthetic: !path, ...auditSummary(input) }, null, 2))
}
