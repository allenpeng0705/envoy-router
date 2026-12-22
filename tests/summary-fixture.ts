import { synthetic } from './summary-audit.ts'
import type { Evidence } from '../src/summary-release.ts'
export const review = (reviewer: string, ok = true) => ({
  reviewer,
  facts: ok,
  faithful: true,
  concise: true,
  critical: false,
})
export function fixture(now = Date.now()): Evidence {
  const audit = synthetic()
  audit.calibration = Array.from({ length: 200 }, (_, i) => 'cal-' + i)
  return {
    audit,
    calibration: audit.calibration.map((group) => ({
      group,
      ms: 700,
      reviews: [review('first'), review('second')],
    })),
    remote: 'b'.repeat(64),
    remoteCost: 0,
    incidents: 0,
    issued: now - 1000,
    expires: now + 86400000,
    rubric: 'summary-blind-v1',
  }
}
