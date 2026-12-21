import { isDeepStrictEqual } from 'node:util'
import { generate, localEndpoint, ProviderDeclined, RateLimited, refused } from './adapter.ts'
import { digest } from './evolution.ts'
import type { Message } from './plan.ts'

import type { Ledger } from './ledger.ts'
type Item = { id: string; family: string; messages: Message[]; expected: string; json: boolean }
export const workload: Item[] = []
function add(family: string, content: string, answer: string | object, history: Message[] = []) {
  const index = workload.filter((c) => c.family === family).length
  workload.push({
    id: family + '-' + (index + 1),
    family,
    messages: [...history, { role: 'user', content }],
    expected: typeof answer === 'string' ? answer : JSON.stringify(answer),
    json: typeof answer !== 'string',
  })
}
for (const [text, label] of [
  ['I was billed twice for the March renewal.', 'billing'],
  ['I can sign in, but the report export crashes every time.', 'bug'],
  ['After replacing my phone, I cannot complete two-factor sign-in.', 'access'],
])
  add(
    'triage',
    'Classify this support ticket. Reply with exactly one label: billing, bug, access. ' + text,
    label,
  )
add(
  'transform',
  'Convert CSV to JSON. Array of objects, qty numeric, preserve order. CSV:\nsku,qty\nA7,3\nB9,12',
  [
    { sku: 'A7', qty: 3 },
    { sku: 'B9', qty: 12 },
  ],
)
add(
  'transform',
  'Normalize this contact to JSON with keys name and email. Trim spaces and lowercase the email: " Jo Lee " <JO@EXAMPLE.ORG>',
  { name: 'Jo Lee', email: 'jo@example.org' },
)
add(
  'transform',
  'Convert CSV to JSON. Return just the array of active IDs as strings. CSV:\nid,active\n001,true\n002,false\n003,true',
  ['001', '003'],
)
for (const [text, name, id] of [
  ['Look up order A13.', 'lookup', 'A13'],
  ['Cancel reservation B82.', 'cancel', 'B82'],
  ['Reopen ticket C74, not the old C12.', 'reopen', 'C74'],
])
  add(
    'tool',
    'Select a function from lookup, cancel, reopen. Return only JSON with keys name and id (strings). Do not execute anything. ' +
      text,
    { name, id },
  )
for (const n of [0, 20, 39]) {
  const records = Array.from(
    { length: 40 },
    (_, i) => 'Shipment S' + (700 + i) + ' assigned to bay ' + (100 + ((17 * i) % 41)) + '.',
  ).join('\n')
  add(
    'retrieval',
    'Using only the records below, find the bay for shipment S' +
      (700 + n) +
      '. Answer only with the bay number.\n' +
      records,
    String(100 + ((17 * n) % 41)),
  )
}
for (const [subject, old, updated] of [
  ['delivery day', 'Tuesday', 'Friday'],
  ['project code', 'K9', 'Q4'],
  ['room', '318', '417'],
])
  add('continuity', 'What is the current ' + subject + '? Return only its value.', updated, [
    { role: 'user', content: 'Set the ' + subject + ' to ' + old + '.' },
    { role: 'assistant', content: 'Recorded.' },
    { role: 'user', content: 'Correction: change it to ' + updated + '. Keep everything else.' },
    { role: 'assistant', content: 'Updated.' },
  ])
for (const [snippet, key] of [
  ['Python: for i in range(len(items)+1): print(items[i])', 'bounds'],
  ['Python: def append_item(x, stash=[]): stash.append(x); return stash', 'shared_state'],
  ['Python: if enabled: return 1\\nelse: return 0', 'none'],
])
  add(
    'code_review',
    'Review this code without running it. Choose only bounds, shared_state, or none. ' +
      snippet.replace('\\n', '\n'),
    key,
  )
add(
  'math',
  'Calculate line total in cents: 3 units at 125 cents plus 2 units at 80 cents. Integer only.',
  '535',
)
add(
  'math',
  'Calculate available stock from 84 units, 17 reserved, 6 damaged and 9 newly received. Integer only.',
  '70',
)
add('math', 'Calculate minutes from 23:45 to 01:10 the following day. Integer only.', '85')
for (const [source, answer] of [
  ['Contact kai@example.org by noon.', 'Contact [EMAIL] by noon.'],
  ['CC l@example.org and r@example.org.', 'CC [EMAIL] and [EMAIL].'],
  ['User ann mentioned @support.', 'User ann mentioned @support.'],
])
  add(
    'redaction',
    'Redact email addresses using [EMAIL]. Preserve all other characters. Return only the result: ' +
      source,
    answer,
  )
export const suite = digest(workload)
export function recordWorkload(db: Ledger, fp: string, report: Awaited<ReturnType<typeof runWorkload>>) {
  const cases = report.rows.map((r) => workload.find((c) => c.id === r.id))
  if (report.engine === 'cloud' || cases.some((c) => !c) || digest(cases) !== report.suite)
    throw Error('Expected matching local suite')
  for (const row of report.rows) {
    const item = workload.find((c) => c.id === row.id)!
    if (!['pass', 'fail', 'truncated'].includes(row.status)) continue
    db.saveProbe(fp, suite, digest(item), {
      id: item.id,
      outcome: row.status === 'pass' ? 'pass' : 'fail',
      ms: row.ms,
    })
  }
}
export function judge(c: Item, text: string) {
  if (!c.json) return text.trim() === c.expected
  try {
    // These fixtures have scalar values with no colons inside strings.
    return (
      text.split(':').length === c.expected.split(':').length &&
      isDeepStrictEqual(JSON.parse(text), JSON.parse(c.expected))
    )
  } catch {
    return false
  }
}
type Target = {
  engine: string
  model: string
  url: string
  cloud?: { included: boolean; key: string; ceiling: number; budget: number }
}
export function cloudConfig(env: NodeJS.ProcessEnv): Target {
  const key = env.OPENAI_API_KEY?.trim(),
    model = env.OPENAI_MODEL?.trim()
  const included = env.VALIDATION_BILLING === 'subscription'
  const budget = included ? 0 : Number(env.VALIDATION_BUDGET),
    ceiling = included ? 0 : Number(env.VALIDATION_CALL_MAX)
  if (
    env.ALLOW_PAID_VALIDATION !== '1' ||
    !key ||
    !model ||
    !Number.isSafeInteger(budget) ||
    !Number.isSafeInteger(ceiling) ||
    (!included && ceiling < 1) ||
    budget < ceiling
  )
    throw Error('Missing explicit cloud consent, model, credentials or per-run budget')
  const url = apiBase(env.OPENAI_BASE_URL ?? '')
  return { engine: 'cloud', url, model, cloud: { key, budget, ceiling, included } }
}
import { apiBase } from './adapter.ts'
type Row = {
  id: string
  family: string
  ms: number
  status: string
  promptTokens?: number
  outputTokens?: number
}
function metrics(rows: Row[]) {
  const times = rows.map((x) => x.ms).sort((a, b) => a - b)
  return {
    submitted: rows.length,
    correct: rows.filter((x) => x.status === 'pass').length,
    errors: rows.filter((x) => x.status === 'error' || x.status === 'timeout').length,
    p50: times[Math.ceil(times.length * 0.5) - 1],
    p95: times[Math.ceil(times.length * 0.95) - 1],
    correctWithin5s: rows.filter((x) => x.status === 'pass' && x.ms <= 5000).length,
  }
}
export async function runWorkload(target: Target, cases = workload, transport: typeof fetch = fetch) {
  const rows: Row[] = []
  const { engine, model, url, cloud } = target
  if (!cloud) localEndpoint(url)
  let reserved = 0
  for (const c of cases) {
    if (cloud) {
      if (rows.length >= 24 || cloud.ceiling > cloud.budget - reserved) break
      reserved += cloud.ceiling
    }
    const start = performance.now()
    const signal = AbortSignal.timeout(30000)
    let status = 'error',
      usage,
      stop = false
    try {
      const r = await generate(url, model, c.messages, signal, cloud?.key, false, 256, {
        privateHTTPS: !!cloud,
        apiURL: !!cloud,
        transport,
        temperature: cloud ? undefined : 0,
        disableThinking: !!cloud && model === 'MiniMax-M3',
      })
      const x = r.choices[0]
      usage = r.usage
      status = refused(r)
        ? 'declined'
        : x.finish_reason === 'length'
          ? 'truncated'
          : judge(c, x.message.content)
            ? 'pass'
            : 'fail'
    } catch (e) {
      if (signal.aborted) status = 'timeout'
      if (cloud && (e instanceof RateLimited || cloud.included)) stop = true
      if (e instanceof ProviderDeclined) {
        status = 'declined'
        stop = !!cloud
      }
    }
    rows.push({
      id: c.id,
      family: c.family,
      status,
      ms: Math.round(performance.now() - start),
      promptTokens: Number.isSafeInteger(usage?.prompt_tokens) ? usage.prompt_tokens : undefined,
      outputTokens: Number.isSafeInteger(usage?.completion_tokens) ? usage.completion_tokens : undefined,
    })
    if (stop) break
  }
  return {
    engine,
    model,
    suite: digest(cases),
    skipped: cases.length - rows.length,
    reservedMicrodollars: reserved,
    total: metrics(rows),
    families: Object.fromEntries(
      [...new Set(rows.map((r) => r.family))].map((f) => [
        f,
        metrics(rows.filter((r) => r.family === f)),
      ]),
    ),
    rows,
  }
}
