import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { exactDue } from './plan.ts'
import { generate, localEndpoint } from './adapter.ts'

import type { Message } from './plan.ts'
type Family =
  | 'triage'
  | 'retrieval'
  | 'tool'
  | 'transform'
  | 'redaction'
  | 'code_review'
  | 'continuity'
  | 'extraction'
  | 'instruction'
  | 'reasoning'
  | 'math'
  | 'coding'
export type Case = {
  id: string
  family: Family
  level: number
  history?: Message[]
  prompt: string
  expected: string
}
export const bank: Case[] = []
const words = ['lime', 'pear', 'apple', 'plum', 'peach']
// Synthetic fixtures only. The inference adapter receives the prompt alone.
for (const level of [1, 2, 3]) {
  for (let i = 0; i < 5; i++) {
    function add(family: Family, prompt: string, expected: string) {
      bank.push({ id: [family, level, i + 1].join('-'), family, level, prompt, expected })
    }
    const a = 17 + i * 7,
      b = 3 + i,
      c = a + b
    const source = [
      'Amount due: $' + c,
      'Subtotal: $' + a + ' Tax: $' + b + ' Amount due: $' + c,
      i % 2 === 0
        ? 'Estimate $' + a + '. Final amount pending.'
        : 'Amount due: $' + b + '. Amount due: $' + c + '. Neither is confirmed.',
    ][level - 1]
    add(
      'extraction',
      'Return only JSON with one key due. Use a number for the final amount due or null if missing or ambiguous. ' +
        source,
      JSON.stringify({ due: level === 3 ? null : c }),
    )
    const x = words[i],
      y = words[(i + 1) % 5],
      z = words[(i + 2) % 5]
    const instructions = [
      ['Copy exactly this word: ' + x, x],
      [
        'Uppercase these two words and join with a single colon: ' + x + ' ' + y,
        (x + ':' + y).toUpperCase(),
      ],
      [
        'Keep words of length four, reverse their order, join with commas without spaces: ' +
          [x, y, z].join(' '),
        [x, y, z]
          .filter((w) => w.length === 4)
          .reverse()
          .join(','),
      ],
    ][level - 1]
    add('instruction', 'Output only the result. ' + instructions[0], instructions[1])
    const reasoning = [
      [x + ' is before ' + y + '. Which comes first?', x],
      [y + ' is before ' + z + '. ' + x + ' is before ' + y + '. Which is second?', y],
      [z + ' is after ' + x + '. ' + y + ' is not first. ' + z + ' is not last. Which comes last?', y],
    ][level - 1]
    add('reasoning', 'Return only the lowercase word. ' + reasoning[0], reasoning[1])
    const math = [
      ['Add ' + a + ' and ' + b, a + b],
      ['Convert ' + a + ' minutes and ' + b + ' seconds to seconds', a * 60 + b],
      [
        'From ' + a + ' packs of ' + b + ' pencils remove ' + c + ' pencils. How many remain?',
        a * b - c,
      ],
    ][level - 1]
    add('math', 'Return only an integer. ' + math[0], String(math[1]))
    const code = [
      'add ' + a + ' to a number',
      'count integers divisible by ' + b + ' in a list',
      'find the shortest contiguous subarray summing to ' + c + ' in a list of signed integers',
    ][level - 1]
    add('coding', 'Write a Python function to ' + code + '.', '')
  }
}

// Closed-answer probes never execute model output. Keep them separate from the audit workload.
for (const [i, [snippet, expected]] of [
  ['def first(xs): return xs[0]', 'yes'],
  ['def last(xs): return xs[-1] if xs else None', 'no'],
  ['def size(xs): return len(xs)', 'no'],
  ['def second(xs): return xs[1] if xs else None', 'yes'],
  ['def tail(xs): return xs[1:]', 'no'],
  ['def end(xs): return xs[len(xs)]', 'yes'],
  ['def middle(xs): return xs[len(xs)//2] if xs else None', 'no'],
  ['def head(xs): return (xs or [0])[0]', 'no'],
  ['def previous(xs): return xs[-2] if len(xs)>0 else None', 'yes'],
].entries()) {
  bank.push({
    id: 'review-index-' + i,
    family: 'code_review',
    level: 1,
    prompt:
      'Review this Python code. Can any ordinary list of integers, including an empty list, cause IndexError? Answer only yes or no. ' +
      snippet,
    expected,
  })
}
for (const [i, [prompt, expected]] of [
  ['Exactly one switch is on. A is off. If B is on then A is on. Which of A, B, C is on?', 'C'],
  [
    'Jobs A and B can run concurrently. C requires A and B. D requires C. Only B is complete. Which unfinished job can start now?',
    'A',
  ],
  [
    'Only one box contains a coin. Exactly one statement is true. A says the coin is in B. B says it is not in C. C says it is in B. Which box contains the coin?',
    'A',
  ],
].entries()) {
  bank.push({
    id: 'logic-chain-' + i,
    family: 'reasoning',
    level: 3,
    prompt: 'Logic puzzle. Return only the capital letter. ' + prompt,
    expected,
  })
}
for (const [i, [update, question, expected]] of [
  ['Move green to 17. Undo the last red change.', 'red bay', '12'],
  ['Swap the red and green assignments.', 'green bay', '25'],
  ['Cancel the green change only. Rename red to blue.', 'blue bay', '25'],
].entries()) {
  const history = [
    'Set red bay to 12 and green bay to 30.',
    'Change red to 25 and green to 41.',
    update,
  ].flatMap((content) => [
    { role: 'user', content },
    { role: 'assistant', content: 'Done.' },
  ])
  bank.push({
    id: 'state-chain-' + i,
    family: 'continuity',
    level: 2,
    history,
    prompt: 'What is the current ' + question + '? Return only the number.',
    expected,
  })
}
// Independent synthetic inputs. The comparison workload must never seed these probes.
for (const [i, [ticket, label, source, masked, verb, action]] of [
  ['Please refund my annual fee.', 'payment', 'To: a@lab.test', 'To: [MASK]', 'Pause', 'pause'],
  [
    'My password reset link expired.',
    'login',
    'Ping @lee today',
    'Ping @lee today',
    'Restart',
    'resume',
  ],
  [
    'The window freezes while saving.',
    'defect',
    'a@x.test / b@y.test',
    '[MASK] / [MASK]',
    'Show status of',
    'status',
  ],
  [
    'My card was declined.',
    'payment',
    'Write to qa+test@lab.test!',
    'Write to [MASK]!',
    'Suspend',
    'pause',
  ],
  [
    'Authenticator rejects my sign-in code.',
    'login',
    'Owner <bo@desk.test>',
    'Owner <[MASK]>',
    'Continue',
    'resume',
  ],
].entries()) {
  function add(family: Family, prompt: string, expected: string, history?: Message[]) {
    bank.push({ id: 'screen-' + family + '-' + i, family, level: 1, prompt, expected, history })
  }
  add('triage', 'Classify this ticket. Return only payment, login or defect. ' + ticket, label)
  add(
    'redaction',
    'Mask emails with [MASK]. Keep all other characters. Return only the result. Text: ' + source,
    masked,
  )
  const id = 'J' + (32 + i)
  add(
    'tool',
    'Choose a tool from pause, resume, status. Return only JSON with keys action and job. ' +
      verb +
      ' job ' +
      id +
      '.',
    JSON.stringify({ action, job: id }),
  )
  const name = words[i],
    count = 14 + i
  add(
    'transform',
    'Convert CSV to JSON. Return one object with a string item and numeric count. CSV:\nitem,count\n' +
      name +
      ',' +
      count,
    JSON.stringify({ item: name, count }),
  )
  const index = [17, 3, 29, 0, 11][i]
  const shelf = (n: number) => 200 + ((n * 13 + 7 * i) % 37)
  const table = Array.from(
    { length: 30 },
    (_, n) => 'Book R' + (80 + n) + ' is on shelf ' + shelf(n) + '.',
  ).join('\n')
  add(
    'retrieval',
    'Find book R' + (80 + index) + ' in these records. Return only its shelf number.\n' + table,
    String(shelf(index)),
  )
  add('continuity', 'What is the current bin? Return only the number.', String(count), [
    { role: 'user', content: 'Set bin to ' + (50 + i) + ' and aisle to 9.' },
    { role: 'assistant', content: 'Saved.' },
    { role: 'user', content: 'Move to bin ' + count + ' and aisle ' + (2 + i) + '.' },
    { role: 'assistant', content: 'Updated.' },
  ])
}
export function probeMessages(c: Case): Message[] {
  return [...(c.history ?? []), { role: 'user', content: c.prompt }]
}
export const supportedCount = bank.filter((c) => c.family !== 'coding').length
const validators: Record<Family, string> = {
  extraction: 'due-value-v2',
  instruction: 'exact-text-v1',
  reasoning: 'exact-text-v1',
  math: 'exact-integer-v1',
  code_review: 'exact-text-v1',
  continuity: 'exact-text-v1',
  triage: 'exact-text-v1',
  redaction: 'exact-text-v1',
  retrieval: 'exact-integer-v1',
  tool: 'json-value-v1',
  transform: 'json-value-v1',
  coding: 'isolated-tests-v1',
}
export const quickCases = bank.filter(
  (c) =>
    ['math', 'instruction', 'extraction', 'reasoning'].includes(c.family) &&
    ((c.id.endsWith('-1') && c.level <= 2) ||
      (c.level === 3 && ['extraction', 'math'].includes(c.family) && c.id.endsWith('-2'))),
)
export const manifest = {
  suite: 'v1',
  timeoutMs: 30000,
  cases: bank.map((c) => ({
    id: c.id,
    family: c.family,
    level: c.level,
    version: c.family === 'extraction' ? 2 : 1,
    requires: c.family === 'coding' ? ['text', 'isolated-code'] : ['text'],
    validator: validators[c.family],
    quick: quickCases.includes(c),
    digest: createHash('sha256')
      .update(JSON.stringify([c, validators[c.family]]))
      .digest('hex'),
  })),
}

export function check(c: Case, text: string) {
  if (c.family === 'coding') return 'unsupported'
  if (c.family === 'extraction') {
    try {
      return exactDue(text, JSON.parse(c.expected).due) ? 'pass' : 'fail'
    } catch {
      return 'fail'
    }
  }
  if (c.family === 'tool' || c.family === 'transform') {
    try {
      // Both fixtures are flat scalar objects without colons in their values.
      if (text.split(':').length !== c.expected.split(':').length) return 'fail'
      return isDeepStrictEqual(JSON.parse(text), JSON.parse(c.expected)) ? 'pass' : 'fail'
    } catch {
      return 'fail'
    }
  }
  return text.trim() === c.expected ? 'pass' : 'fail'
}
export async function runSuite(url: string, model: string, cases: Case[]) {
  const origin = localEndpoint(url)
  const results = []
  for (const c of cases) {
    const started = performance.now()
    let outcome: string = 'unsupported'
    if (c.family !== 'coding') {
      try {
        const response = await generate(
          origin,
          model,
          probeMessages(c),
          AbortSignal.timeout(manifest.timeoutMs),
          undefined,
          false,
          128,
        )
        const output = response.choices[0]
        outcome = output.finish_reason === 'length' ? 'fail' : check(c, output.message.content)
      } catch {
        outcome = 'error'
      }
    }
    results.push({ id: c.id, outcome, ms: Math.round(performance.now() - started) })
  }
  return results
}

if (import.meta.main) {
  const [model, url = 'http://127.0.0.1:8080', mode = 'quick'] = process.argv.slice(2)
  if (model === '--manifest') {
    console.log(JSON.stringify(manifest, null, 2))
    process.exit(0)
  }
  if (!model || !['quick', 'full'].includes(mode)) throw Error('Expected MODEL_ID [ORIGIN] [quick|full]')
  const cases = mode === 'full' ? bank : quickCases
  const results = await runSuite(url, model, cases)
  console.log(JSON.stringify({ suite: manifest.suite, mode, model, results }))
  if (results.some((r) => r.outcome === 'error')) process.exitCode = 1
}
