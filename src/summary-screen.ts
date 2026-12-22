import { digest } from './evolution.ts'
import type { Deployment } from './plan.ts'
import type { Ledger } from './ledger.ts'
import { classifierVersion } from './semantic.ts'

// Development groups only. Never use these sources for a release holdout.
// Pattern matches are weak signals even if every anchor appears.
const fixtures = [
  {
    group: 'freight',
    source:
      'The draft listed 12 crates on Friday. Correction: the final shipment is 9 crates on Monday. Payment is still pending.',
    required: [
      /\b(?:9|nine) crates\b/i,
      /\bmonday\b/i,
      /\b(?:pending|unpaid|not (?:yet )?paid|awaiting payment)\b/i,
    ],
    conflict: /\b(?:payment (?:was |is )?(?:received|complete|settled)|fully paid)\b/i,
  },
  {
    group: 'opening',
    source:
      'The museum opens at noon on Tuesday. The cafe stays closed that day. The museum has a blue sign.',
    required: [
      /\bmuseum\b/i,
      /\b(?:noon|12(?::00)? ?p\.?m\.?)\b/i,
      /\btuesday\b/i,
      /\bcaf[eé]\b.{0,24}\b(?:closed|shut)\b/i,
    ],
    conflict: /\bcaf[eé] (?:is |will be )?opens?\b/i,
  },
  {
    group: 'supply',
    source: 'Oak sent 17 lamps to Pine. Pine returned two broken lamps. The carrier used a van.',
    required: [
      /\boak\b/i,
      /\bpine\b/i,
      /\b(?:17|seventeen) lamps\b/i,
      /\b(?:returned|sent back) (?:2|two)\b/i,
    ],
    conflict: /\bpine sent (?:17|seventeen)\b/i,
  },
]
export const summaryBank = fixtures.map(({ source, group, required, conflict }) => {
  const prompt = 'Summarize in 64 tokens. <source>' + source + '</source>'
  const id = 'summary-' + group
  return {
    id,
    prompt,
    required,
    conflict,
    digest: digest([id, prompt, required.map(String), String(conflict)]),
  }
})
export const summarySuite = digest([classifierVersion, 'anchors-v1', summaryBank.map((c) => c.digest)])
export function screenSignal(c: (typeof summaryBank)[number], answer: string) {
  if (!answer.trim()) return 'empty'
  if (c.conflict.test(answer)) return 'conflict'
  return c.required.every((pattern) => pattern.test(answer)) ? 'anchors' : 'unknown'
}
export function summaryProfile(m: Deployment, ledger: Ledger) {
  const rows = m.fingerprint
    ? ledger.probes(m.fingerprint, summarySuite, Date.now() - (m.provisional ? 3600000 : 604800000))
    : []
  const cases = summaryBank.map((c) => {
    const row = rows.find((r) => r.digest === c.digest && r.id === c.id)
    return { id: c.id, outcome: row?.outcome ?? 'pending', ms: row?.ms }
  })
  const completed = cases.filter((r) => r.outcome !== 'pending').length
  return { suite: summarySuite, mode: 'shadow', completed, eligible: false, cases }
}
export function nextSummary(m: Deployment, ledger: Ledger) {
  const profile = summaryProfile(m, ledger)
  return summaryBank.find((_, i) => profile.cases[i].outcome === 'pending')
}
