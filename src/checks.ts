// Each grammar has a separate evidence key. Expected values stay in memory.
export const checks = {
  'arrival-v1': {
    family: 'math',
    sample: 'The bus leaves at 08:55 and takes 35 minutes. Reply only with the arrival time in HH:MM.',
  },
  'cycle-v1': {
    family: 'reasoning',
    sample:
      'A beacon emits blue on every third tick and white otherwise. Tick 8 just ended. Return only the next color.',
  },
  'index-v1': {
    family: 'code_review',
    sample: 'For a five-item array, is index 2 valid in Python? Return only yes or no.',
  },
  'occurrence-v1': {
    family: 'retrieval',
    sample: 'Find K in this table: K=7,K=4. Return only the value from the last occurrence.',
  },
  'math-v1': { family: 'math', sample: 'Calculate 23 + 17. Integer only.' },
  'instruction-v1': { family: 'instruction', sample: 'Uppercase apple. Return only the result.' },
  'retrieval-v1': {
    family: 'retrieval',
    sample: 'Find B in this table: A=12,B=57. Return only the value.',
  },
  'redaction-v1': {
    family: 'redaction',
    sample: 'Mask emails with [MASK]. Return only the result: Write to ellie@example.org.',
  },
} as const
export type Check = keyof typeof checks

// A choice set checks syntax only. It says nothing about which label is right.
export function labelOptions(text: string, family: string) {
  if (text.length > 384) return
  const match =
    family === 'triage'
      ? /^(?:Route|Assign|Send) this ticket to ([a-z][\w-]{0,30}) or ([a-z][\w-]{0,30})\. (?:Return|Reply with) only the (?:department|team|label)\. [^\n]+$/i.exec(
          text,
        )
      : family === 'tool'
        ? /^(?:Select|Choose|Pick) a (?:function|tool) for [^.?!\n]+\. (?:Reply|Respond|Return) only (?:with )?([a-z][\w-]{0,30}) or ([a-z][\w-]{0,30})\.$/i.exec(
            text,
          )
        : null
  if (match && match[1].toLowerCase() !== match[2].toLowerCase()) return [match[1], match[2]]
}
export function independentCheck(text: string): { key: Check; expected: string } | undefined {
  if (text.length > 512) return
  const arrival =
    /^(?:The |A )?(?:(?:last|first|next) )?(?:train|bus|flight|ferry) (?:leaves|departs) at ([01]\d|2[0-3]):([0-5]\d) and takes (\d{1,4}) minutes?\. (?:Reply|Return|Respond) only with the arrival time in HH:MM\.$/i.exec(
      text,
    )
  if (arrival) {
    const minutes = (Number(arrival[1]) * 60 + Number(arrival[2]) + Number(arrival[3])) % 1440
    const two = (n: number) => String(n).padStart(2, '0')
    return { key: 'arrival-v1', expected: two(Math.floor(minutes / 60)) + ':' + two(minutes % 60) }
  }
  const cycle =
    /^(?:A|The) (?:sensor|beacon|light|signal) emits ([a-z]{2,16}) on every (second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) tick and ([a-z]{2,16}) otherwise\. Tick (\d{1,8}) just ended\. (?:Return|Reply with) only the next color\.$/.exec(
      text,
    )
  if (cycle) {
    const period =
      2 + 'second third fourth fifth sixth seventh eighth ninth tenth'.split(' ').indexOf(cycle[2])
    return { key: 'cycle-v1', expected: (Number(cycle[4]) + 1) % period === 0 ? cycle[1] : cycle[3] }
  }
  const index =
    /^(?:Review this code for a boundary error\. )?For (?:a|an) ([a-z]+|\d{1,7})-item (?:array|list), is index (-?\d{1,7}) valid in Python\? Return only yes or no\.$/i.exec(
      text,
    )
  if (index) {
    const size = /^\d+$/.test(index[1])
      ? Number(index[1])
      : 'zero one two three four five six seven eight nine ten'
          .split(' ')
          .indexOf(index[1].toLowerCase())
    const position = Number(index[2])
    if (size >= 0)
      return { key: 'index-v1', expected: position >= -size && position < size ? 'yes' : 'no' }
  }
  const occurrence =
    /^Find ([A-Z]) in this table: ([A-Z]=\d{1,8}(?:,[A-Z]=\d{1,8}){1,15})\. Return only the value from the (first|last) occurrence\.$/.exec(
      text,
    )
  if (occurrence) {
    const matches = occurrence[2].split(',').filter((pair) => pair.startsWith(occurrence[1] + '='))
    const entry = matches.at(occurrence[3] === 'first' ? 0 : -1)
    if (entry) return { key: 'occurrence-v1', expected: entry.slice(2) }
  }
  const math = /^Calculate (\d{1,6}) ([+*-]) (\d{1,6})\. Integer only\.$/i.exec(text)
  if (math) {
    const a = Number(math[1]),
      b = Number(math[3])
    return {
      key: 'math-v1',
      expected: String(math[2] === '+' ? a + b : math[2] === '-' ? a - b : a * b),
    }
  }
  const upper = /^Uppercase ([a-zA-Z]{1,64})\. Return only the result\.$/i.exec(text)
  if (upper) return { key: 'instruction-v1', expected: upper[1].toUpperCase() }
  const table =
    /^Find ([A-Z]) in this table: ([A-Z]=\d{1,8}(?:,[A-Z]=\d{1,8}){1,15})\. Return only the value\.$/.exec(
      text,
    )
  if (table) {
    const entries = table[2].split(',').map((pair) => pair.split('='))
    const values = Object.fromEntries(entries)
    if (entries.length === Object.keys(values).length && Object.hasOwn(values, table[1]))
      return { key: 'retrieval-v1', expected: values[table[1]] }
  }
  const mask =
    /^Mask emails with \[MASK\]\. Return only the result: ([a-zA-Z ]+ )([a-zA-Z0-9]+@[a-zA-Z0-9]+\.[a-zA-Z]{2,12})([.!?]?)$/.exec(
      text,
    )
  if (mask && mask[1].endsWith(' '))
    return { key: 'redaction-v1', expected: mask[1] + '[MASK]' + mask[3] }
}
