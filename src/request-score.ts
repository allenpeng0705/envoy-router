import { difficulty, ladderVersion, type Track } from './ladder.ts'
import type { Task } from './plan.ts'
import type { Input } from './session.ts'
import { isDeepStrictEqual } from 'node:util'

export const featureVersion = 'request-features-v1'
export const ruleVersion = 'request-rules-v1'
export const scanLimit = 4096
const messagesLimit = 8
const band = (n: number, a: number, b: number, c: number) => (n <= a ? 0 : n <= b ? 1 : n <= c ? 2 : 3)
function count(s: string, re: RegExp) {
  let n = 0
  for (const _ of s.matchAll(re)) if (++n === 3) break
  return n
}

const intents: Record<Track, RegExp> = {
  extraction:
    /\b(?:extract|parse|read off|final amount due|read [a-z ]{1,32} from|give (?:the )?(?:arrival|departure|amount|date|weight)|return (?:the )?unique [a-z ]{1,20} or null|pick out)\b|\bamount due\s*:|\breturn (?:only )?(?:the )?(?:digits|number)\b[^.]{0,50}\brecord\b/i,
  triage:
    /\b(?:classify|categorize|triage|assign a label|route this ticket|label .{1,64} as|label only)\b/i,
  instruction:
    /\b(?:uppercase|lowercase|capitalize|reverse|copy exactly|copy .{1,40} exactly|repeat (?:exactly|the word)|alphabetize|sort|join with|filter out)\b/i,
  summary: /\b(?:summari[sz]e|summary|condense|recap|tl;dr)\b/i,
  translation: /\b(?:translate|translation|localize)\b/i,
  reasoning:
    /\b(?:deduce|infer|logic puzzle|is inside|must precede|which comes|who comes|who came|give the order|which is (?:first|second|last)|[a-z]{2,12}er than|exactly one|prove that|is before|is after|precedes|follows)\b/i,
  coding:
    /\b(?:implement|refactor|in (?:python|typescript|javascript|java|rust))\b|\bO\([^)]{1,30}\)|\b(?:write|build|create|generate|design)\b[^.\n]{0,80}\b(?:function|algorithm|program|script|class|python|typescript|javascript|sql|code|api)\b/i,
  code_review:
    /\b(?:debug|diagnose|troubleshoot|exception class|which .{1,32} breaks|why does .{1,48}[\[\](]|explain .{1,48} and fix|code review|traceback|indexerror|typeerror)\b|\b(?:review|fix|find|identify)\b[^.\n]{0,64}\b(?:code|bug|error|exception|race condition|function|snippet)\b/i,
  retrieval:
    /\b(?:retrieve|look up|using only the records|find [a-z]+ in [a-z]+=|find .{1,40} in the following|print only the .{1,24} of|return only the .{1,24} of)\b|\b(?:find|search|locate)\b[^.\n]{0,96}\b(?:records|document|table|file|dataset|shelf|book|entries)\b/i,
  continuity:
    /\b(?:what is the current|current [a-z ]{1,32}(?=\?)|latest value|previous answer|last correction|undo|as above|earlier message|previous turn)\b/i,
  tool: /\b(?:choose|select|pick|call|use|invoke)\b[^.\n]{0,42}\b(?:tool|function|api)\b/i,
  math: /\b(?:calculate|compute|evaluate|arithmetic|mean of|how many more|how many [a-z]{1,18} in \d|percent then|how many remain|sum of)\b|\b(?:add|subtract|divide|multiply|convert)\s+\d|\d\s*[-+*/]\s*\d/i,
  transform:
    /\b(?:convert|transform|normalize|reformat|sum by)\b[^.\n]{0,72}\b(?:csv|json|xml|table|spreadsheet|yaml|yyyy|key=value)\b/i,
  redaction:
    /\b(?:redact|mask|anonymize|pseudonymize|replace .{0,40}(?:names|digits|identifiers|emails))\b/i,
}
const cues = {
  exactKey: /\b(?:find|retrieve|look up)\s+(?:\w+\s+)?[a-z]+[0-9]+\s+in\b/i,
  algebra: /\b(?:solve for|mean of|unknown variable|find x|standard deviation|percentage change)\b/i,
  indirectLabel: /\b(?:choose|infer|decide|determine)\b/i,
  singleTest: /\b(?:yes or no|true or false)\b/i,
  multipleStates: /\b(?:branch|fork|clone|copy (?:to|from)|publish)\b/i,
  chain: /\b(?:logic puzzle|multi.step|must precede|concurrently|proof|prove that)\b/i,
  units: /\b(?:how many [a-z]{1,18} in \d|convert \d+[a-z ]{1,20} and \d+)\b/i,
  code: /\x60\x60\x60|\b(?:def |function |class |return |import )\w+[(:{]|\b(?:python|javascript|typescript|java|sql|rust)\b/i,
  ambiguity:
    /\b(?:conflicting|equally current|contradictory|unclear|ambiguous|missing|unknown|pending|neither|unconfirmed|unspecified|not provided)\b/i,
  revision:
    /\b(?:correction|corrected|supersedes|revoked|withdrawn|cancelled|renumbered|override|rejected|draft|proposed|instead|not recorded|no actual)\b/i,
  exception:
    /\b(?:except|unless|otherwise|but|only if|however|without|exclude|preserve|preserving|retaining|ignore|stays closed)\b/i,
  algorithm:
    /\b(?:shortest|longest|optimal|concurrent|concurrency|race condition|lost update|thread.safe|deadlock|dynamic programming|lock.free|distributed|invariant|complexity)\b|\bO\([^)]{1,30}\)/i,
  iteration: /\b(?:count|filter|iterate|each|list|array|loop|recursive|dictionary)\b/i,
  join: /\b(?:join|merge|across|cross.reference|reconcile|combine|aggregate|compare|first.seen|reuse labels|multi.step)\b/i,
  nuance:
    /\b(?:idiom|idiomatic|pun|irony|unchanged|metaphor|literary|uncertainty|conflicting|contradictory)\b/i,
  format:
    /\b(?:json|csv|xml|schema|formal|informal|register|tone|bullet|bullets|table|arguments|parameters)\b/i,
  historyEdit: /\b(?:swap|undo|rename|revert|cancel|replace|branch|fork|rollback)\b/i,
  decision:
    /\b(?:permission|consent|approval|abstain|authorized|precondition|prerequisite|exactly one|not first|not last|not at an end)\b/i,
  multilingual: /[^\u0000-\u024f\s\p{P}\p{S}]/u,
  indirect:
    /\b(?:why|explain|analyze|analyse|discuss|justify|interpret|recommend|evaluate tradeoffs)\b/i,
}
type Cue = keyof typeof cues
const keys = <T extends object>(o: T) => Object.keys(o) as (keyof T)[]
const trackKeys = keys(intents),
  cueKeys = keys(cues)
const scripts = ['none', 'latin', 'han', 'cyrillic', 'arabic', 'other', 'mixed'] as const
function scriptOf(text: string): (typeof scripts)[number] {
  const latin = /\p{Script=Latin}/u.test(text)
  const other = cues.multilingual.test(text)
  if (latin && other) return 'mixed'
  if (!other) return latin ? 'latin' : 'none'
  if (/\p{Script=Han}/u.test(text)) return 'han'
  if (/\p{Script=Cyrillic}/u.test(text)) return 'cyrillic'
  if (/\p{Script=Arabic}/u.test(text)) return 'arabic'
  return 'other'
}
const bins = [
  'input',
  'output',
  'turns',
  'tools',
  'sources',
  'files',
  'constraints',
  'operations',
  'numbers',
  'relations',
] as const
const flags = ['clipped', 'continued', 'hasTools', 'system', 'checked', 'nonUser'] as const
type Features = Record<(typeof bins)[number], number> &
  Record<(typeof flags)[number], boolean> & {
    schema: typeof featureVersion
    script: (typeof scripts)[number]
    intents: Track[]
    cues: Cue[]
  }

// Reuse admission's size and output estimates. Never serialize definitions, arguments or whole histories.
export function extractRequest(input: Input, task: Task, hasTools = false): Features {
  const messages = input.messages
  const last = messages.at(-1)!
  let remaining = scanLimit
  const parts: string[] = []
  const n = Math.min(messages.length, messagesLimit)
  let clipped = messages.length > n,
    system = false,
    continued = false
  for (let i = 0; i < n; i++) {
    const m = messages[messages.length - 1 - i]
    const content = m.content ?? ''
    if (content.length > remaining) clipped = true
    const text = content.slice(0, remaining)
    remaining -= text.length
    parts.push(text)
    if (m.role === 'system') system = true
    if (i > 0 && (m.role === 'user' || m.role === 'assistant')) continued = true
    if (m.role === 'tool' || m.tool_calls) hasTools = true
  }
  const current = last.role === 'user' ? parts[0] : ''
  const history = parts.slice(1).join('\n')
  // Separate instructions from explicitly delimited data, which can contain arbitrary verbs.
  const boundary = current.search(
    /\n(?:record|text|source|data|document|passage|input)\s*:|\x60\x60\x60/i,
  )
  const instruction = boundary < 0 ? current : current.slice(0, boundary)
  const data = boundary < 0 ? current : current.slice(boundary)
  const detected = new Set(trackKeys.filter((k) => intents[k].test(instruction)))
  if (
    boundary >= 0 &&
    /\b(?:digits|number|numeric value)\b/i.test(instruction) &&
    /\brecord\s*:/i.test(data)
  )
    detected.add('extraction')
  if (
    /\bconvert\b/i.test(instruction) &&
    detected.has('transform') &&
    !/\b(?:calculate|compute|sum of)\b/i.test(instruction)
  )
    detected.delete('math')
  if (task.check) detected.add(task.family as Track)
  if (task.due !== undefined) detected.add('extraction')
  if (continued) detected.add('continuity')
  // A conditional null policy does not establish that the data is missing.
  const evidence = data.replace(/\b(?:or )?null if missing(?: or ambiguous)?\b/gi, '')
  const names = cueKeys.filter((k) =>
    cues[k].test(k === 'ambiguity' || k === 'revision' ? evidence : current),
  )
  if (
    detected.size > 1 &&
    /\b(?:the|a) (?:lowercase|uppercase) (?:word|letter)\b/i.test(instruction) &&
    !/\b(?:reverse|sort|join|filter|copy)\b/i.test(instruction)
  )
    detected.delete('instruction')
  if (continued && cues.multipleStates.test(history) && !names.includes('multipleStates'))
    names.push('multipleStates')
  if (
    continued &&
    detected.size === 1 &&
    !intents.continuity.test(instruction) &&
    !/\b(?:current|latest|now|previous)\b/i.test(current)
  )
    detected.clear()
  if (continued && cues.historyEdit.test(history) && !names.includes('historyEdit'))
    names.push('historyEdit')
  if (cues.multilingual.test(history) && !names.includes('multilingual')) names.push('multilingual')
  return {
    schema: featureVersion,
    script: scriptOf(parts.join(' ')),
    input: band(task.tokens - 512, 256, 1024, 4096),
    output: band(task.output, 16, 128, 512),
    turns: band(messages.length, 1, 3, 8),
    tools: Math.min(input.tools?.length ?? 0, 3),
    sources: count(
      current,
      /\b(?:source|record|document|passage|article|report|dataset)\s*(?:\d+|[a-z]\b|:)/gi,
    ),
    files: count(current, /\b(?:file|attachment)\b|\.(?:csv|json|txt|pdf|py|ts|js|md)\b/gi),
    constraints: count(
      instruction,
      /\b(?:only|exactly|must|never|without|except|unless|preserve|at most|no more than|do not|required)\b/gi,
    ),
    operations: count(
      instruction,
      /\b(?:filter|remove|sort|reverse|uppercase|lowercase|hyphenate|convert|combine|initials|format|join|then|keep|replace)\b|\d\s{0,8}(?=[+*/-]\s{0,8}\d)/gi,
    ),
    numbers: count(data, /\d+(?:\.\d+)?/g),
    relations: count(
      instruction,
      /\b(?:before|after|precedes|follows|beat|inside|if|requires|depends on|greater than|less than)\b/gi,
    ),
    clipped,
    continued,
    system,
    checked: !!task.check || task.due !== undefined,
    nonUser: last.role !== 'user',
    hasTools: hasTools || !!input.tools?.length,
    intents: trackKeys.filter((k) => detected.has(k)),
    cues: cueKeys.filter((k) => names.includes(k)),
  }
}

function validList<T>(value: unknown, allowed: T[]) {
  return (
    Array.isArray(value) &&
    value.length <= allowed.length &&
    value.every(
      (x, i) => allowed.includes(x) && (!i || allowed.indexOf(value[i - 1]) < allowed.indexOf(x)),
    )
  )
}
function validate(f: Features) {
  if (
    !f ||
    f.schema !== featureVersion ||
    Object.keys(f).length !== bins.length + flags.length + 4 ||
    !scripts.includes(f.script) ||
    !bins.every((k) => Number.isInteger(f[k]) && f[k] >= 0 && f[k] <= 3) ||
    !flags.every((k) => typeof f[k] === 'boolean') ||
    !validList(f.intents, trackKeys) ||
    !validList(f.cues, cueKeys)
  )
    throw Error('Invalid request features')
}
function grade(track: Track, f: Features) {
  const has = (c: Cue) => f.cues.includes(c)
  const medium = f.constraints >= 2 || f.sources > 1 || f.files > 1
  const compound = f.operations >= 2
  switch (track) {
    case 'extraction':
      return has('revision') || has('ambiguity') ? 3 : f.numbers > 1 || medium ? 2 : 1
    case 'math':
      return has('algebra') || f.operations >= 3 || (f.numbers >= 3 && f.operations > 0) || has('join')
        ? 3
        : compound || has('units') || f.numbers >= 3
          ? 2
          : 1
    case 'reasoning':
      return has('chain') || has('decision') || f.relations >= 3 ? 3 : f.relations >= 2 || medium ? 2 : 1
    case 'instruction':
    case 'redaction':
    case 'transform':
      return f.operations >= 3 ||
        (has('join') && (has('iteration') || track === 'redaction')) ||
        (track === 'transform' && f.numbers >= 3)
        ? 3
        : compound ||
            f.constraints >= 3 ||
            f.sources > 1 ||
            f.files > 1 ||
            has('exception') ||
            (track === 'transform' && f.numbers > 1)
          ? 2
          : 1
    case 'coding':
    case 'code_review':
      return has('algorithm') || has('join')
        ? 3
        : (has('iteration') && !(track === 'code_review' && has('singleTest'))) ||
            medium ||
            (track === 'code_review' && has('indirect'))
          ? 2
          : 1
    case 'retrieval':
      return has('join') || has('revision')
        ? 3
        : medium ||
            has('exception') ||
            (!f.checked && !has('exactKey') && f.numbers >= 3) ||
            (has('format') && f.numbers > 1)
          ? 2
          : 1
    case 'translation':
    case 'summary':
      return has('nuance') || has('revision') || has('join')
        ? 3
        : medium || has('format') || has('exception') || f.input >= 1
          ? 2
          : 1
    case 'triage':
    case 'tool':
      return has('decision') || has('exception')
        ? 3
        : medium || has('format') || f.tools >= 3 || (track === 'triage' && has('indirectLabel'))
          ? 2
          : 1
    case 'continuity':
      return f.turns >= 3 || has('multipleStates') ? 3 : has('historyEdit') ? 2 : 1
  }
}
export function scoreRequest(f: Features) {
  validate(f)
  const reasons: string[] = []
  if (f.clipped) reasons.push('scan-limit')
  if (f.nonUser) reasons.push('non-user-turn')
  if (f.cues.includes('multilingual') || f.script !== 'latin') reasons.push('unsupported-script')
  if (!f.intents.length) reasons.push('unknown-intent')
  if (f.hasTools && !f.intents.includes('tool')) reasons.push('tool-intent-unknown')
  if (f.intents.includes('math') && f.numbers < 2 && !f.checked) reasons.push('unresolved-operands')
  if (f.cues.includes('ambiguity') && !f.intents.includes('extraction')) reasons.push('ambiguous-input')
  if (f.system) reasons.push('system-context')
  if (f.intents.includes('continuity') && !f.continued) reasons.push('missing-history')
  if (f.intents.includes('extraction') && !f.numbers && !f.checked) reasons.push('unverified-field')
  if (f.cues.includes('indirect')) reasons.push('open-ended')
  const required = f.intents.map((track) => difficulty(track, grade(track, f))!)
  if (required.length > 1) reasons.push('joint-evidence-required')
  const abstain = reasons.length > 0
  return {
    version: ruleVersion,
    ladder: ladderVersion,
    required,
    reasons,
    outOfDistribution: f.clipped || f.script !== 'latin' || !f.intents.length || f.nonUser,
    confidence: abstain ? 'unknown' : f.checked ? 'pattern' : 'low',
    status: abstain
      ? 'abstain'
      : f.checked && !f.system && !f.hasTools
        ? 'checked-pattern'
        : 'heuristic',
  }
}
// Only objects built here may cross the persistence boundary.
const issued = new WeakSet<object>()
export function requestShadow(input: Input, task: Task, tools = false) {
  const features = extractRequest(input, task, tools)
  const estimate = scoreRequest(features)
  Object.freeze(features.cues)
  Object.freeze(features.intents)
  Object.freeze(features)
  estimate.required.forEach((r) => Object.freeze(r))
  Object.freeze(estimate.required)
  Object.freeze(estimate.reasons)
  Object.freeze(estimate)
  const shadow = Object.freeze({ features, estimate })
  issued.add(shadow)
  return shadow
}
export type RequestShadow = ReturnType<typeof requestShadow>
export function issuedShadow(value?: RequestShadow) {
  return value && issued.has(value) ? value : undefined
}
export function verifyShadow(value: RequestShadow) {
  const features = value.features
  const clean = { features, estimate: scoreRequest(features) }
  if (!isDeepStrictEqual(clean, value)) throw Error('Invalid request shadow')
  return clean
}
