import { checks, type Check } from './checks.ts'
import { createHash } from 'node:crypto'
import type { Case } from './evaluation.ts'
import type { Ledger } from './ledger.ts'

export const variantSuite = 'variants-v1'
export function digest(value: unknown, canonical = false) {
  const json = JSON.stringify(
    value,
    canonical
      ? (_, v) =>
          v && typeof v === 'object' && !Array.isArray(v)
            ? Object.fromEntries(
                Object.keys(v)
                  .sort()
                  .map((k) => [k, v[k]]),
              )
            : v
      : undefined,
  )
  return createHash('sha256').update(json).digest('hex')
}
// The generator has no access to messages or model answers.
export function variants(failures: number) {
  const accepted: (Case & { digest: string })[] = []
  const quarantine: string[] = []
  const seen = new Set<string>()
  if (failures >= 2) {
    for (const [i, values] of [[307], [412], [], [307], [11, 12]].entries()) {
      const source = values.length
        ? values.map((v) => 'Amount due: $' + v).join(' ')
        : 'Final amount pending.'
      const body = i === 1 ? source + ' Note: archived. Subtotal: $285' : 'Subtotal: $285 ' + source
      const prompt = 'Return only JSON with one numeric key due or null for missing values. ' + body
      if (values.length > 1 || seen.has(prompt)) {
        quarantine.push(values.length > 1 ? 'ambiguous' : 'duplicate')
        continue
      }
      seen.add(prompt)
      const c: Case = {
        id: 'subtotal-' + i,
        family: 'extraction',
        level: 2,
        prompt,
        expected: JSON.stringify({ due: values[0] ?? null }),
      }
      accepted.push({ ...c, digest: digest([variantSuite, c]) })
    }
  }
  return { accepted, quarantine }
}
export function checkedVariants(key: Check) {
  return [0, 1, 2].map((i) => {
    const [prompt, expected] = {
      'arrival-v1': [
        'The ferry departs at 23:48 and takes ' +
          (13 + i) +
          ' minutes. Return only with the arrival time in HH:MM.',
        '00:0' + (1 + i),
      ],
      'cycle-v1': [
        'A light emits red on every third tick and blue otherwise. Tick ' +
          (4 + i) +
          ' just ended. Return only the next color.',
        i === 1 ? 'red' : 'blue',
      ],
      'index-v1': [
        'For a 4-item list, is index ' + (3 + i) + ' valid in Python? Return only yes or no.',
        i === 0 ? 'yes' : 'no',
      ],
      'occurrence-v1': [
        'Find H in this table: H=02,C=9,H=' +
          (13 + i) +
          '. Return only the value from the last occurrence.',
        String(13 + i),
      ],
      'math-v1': ['Calculate ' + (89 + i) + ' * 7. Integer only.', String(623 + 7 * i)],
      'instruction-v1': [
        'Uppercase iris' + String.fromCharCode(97 + i) + '. Return only the result.',
        'IRIS' + String.fromCharCode(65 + i),
      ],
      'retrieval-v1': [
        'Find D in this table: X=7,D=' + (91 + i) + ',P=2. Return only the value.',
        String(91 + i),
      ],
      'redaction-v1': [
        'Mask emails with [MASK]. Return only the result: Send to u' + i + '@example.org.',
        'Send to [MASK].',
      ],
    }[key]
    const c: Case = {
      id: 'variant-' + key + '-' + i,
      family: checks[key].family,
      level: 1,
      prompt,
      expected,
    }
    return { ...c, digest: digest([variantSuite, c]) }
  })
}
export function nextVariant(db: Ledger, fp: string, since: number) {
  const seen = new Set(db.probes(fp, variantSuite, since).map((p) => p.digest))
  const invoice = variants(db.failures(fp, since)).accepted.find((c) => !seen.has(c.digest))
  if (invoice) return invoice
  for (const key of Object.keys(checks) as Check[]) {
    if (db.checkedFailures(fp, key, since) < 2) continue
    const pending = checkedVariants(key).find((c) => !seen.has(c.digest))
    if (pending) return pending
  }
}
