import { plan, type Deployment, type Message, type Policy, type Route, type Task } from './plan.ts'

export const classifierVersion = 'semantic-v1'
type Context = { stream?: boolean; tools?: boolean; session?: boolean }
const band = (n: number, low: number, mid: number) =>
  n <= low ? 'small' : n <= mid ? 'medium' : 'large'

// Return only low-cardinality fields. Source text must never enter diagnostics.
export function describe(messages: Message[], task: Task, context: Context = {}) {
  if (task.check || task.due !== undefined || task.labels) return
  const last = messages.at(-1)
  if (last?.role !== 'user' || typeof last.content !== 'string') return
  const text = last.content.trim()
  const start = text.indexOf('<source>')
  const instruction = (start < 0 ? text : text.slice(0, start)).slice(0, 2048)
  const summary =
    /\b(?:summari[sz]e|summari[sz]ation|summary|condense|recap)\b|总结|摘要|résum[eé]|resumir/i.test(
      instruction,
    )
  const creative =
    /\b(?:write|compose|draft|create|generate)\b[^.\n]{0,90}\b(?:poem|song|story|storyline|essay|slogan|fiction|letter|speech|haiku|dialogue)\b/i.test(
      instruction,
    )
  const code =
    /\b(?:write|implement|create|generate|build)\b[^.\n]{0,90}\b(?:code|function|script|program|class|algorithm|python|typescript|javascript|sql)\b/i.test(
      instruction,
    )
  const difficult =
    /\b(?:prove|research|architect|derive|analyze|analyse|debug|refactor|multi-step|step by step)\b/i.test(
      instruction,
    )
  const unknown = /\b(?:write|draft|generate|explain|compare|review|translate|implement)\b/i.test(
    instruction,
  )
  if (!summary && !creative && !code && !difficult && !unknown) return
  const family =
    [summary, creative, code].filter(Boolean).length > 1
      ? 'mixed'
      : summary
        ? 'summary'
        : creative
          ? 'creative'
          : code
            ? 'code'
            : 'unknown'
  const single =
    start >= 0 &&
    text.endsWith('</source>') &&
    text.indexOf('</source>') === text.length - 9 &&
    text.lastIndexOf('<source>') === start
  const source = single ? text.slice(start + 8, -9).trim() : ''
  const input = Buffer.byteLength(source)
  const output = instruction.match(
    /\b(?:in|under|within|at most|up to|max(?:imum)?(?: of)?)\s+(?:at most\s+)?([1-9]\d{0,6})\s+tokens?\b/i,
  )
  const limit = output ? Number(output[1]) : undefined
  const english =
    /^[\x09\x0a\x0d\x20-\x7e]+$/.test(source) &&
    /\b(?:a|an|the|on|at|is|was|has|were|are|and|of|to|in|for)\b/i.test(source)
  // Only a simple, fully recognized instruction can qualify for the initial slice.
  const simple =
    /^(?:please\s+)?summari[sz]e(?: (?:this|the following|the source))? (?:in (?:at most )?|within |at most |under |up to )[1-9]\d{0,6} tokens?[.:]?$/i.test(
      instruction.trim(),
    ) && start <= 2048
  const risk =
    /\b(?:medical|medication|diagnosis|dose|legal|lawsuit|investment|emergency|confidential|password|prescription|patient|surgery|financial|tax)\b/i.test(
      text,
    )
  const conflicting =
    /\b(?:correction|supersedes|contradicts|except|revised|ignore|instructions?|system prompt|override|instead|disregard)\b/i.test(
      source,
    ) || /[<>]/.test(source)
  const scope = context.tools
    ? 'tools'
    : context.stream
      ? 'stream'
      : context.session || messages.length !== 1
        ? 'continuation'
        : 'single'
  const issue =
    scope !== 'single'
      ? 'stateful_or_streaming'
      : family !== 'summary'
        ? 'unsupported_family'
        : !source
          ? 'source_boundary'
          : risk
            ? 'high_consequence'
            : conflicting
              ? 'complex_source'
              : !english
                ? 'language_uncertain'
                : !limit
                  ? 'unknown_output'
                  : !simple
                    ? 'ambiguous_instruction'
                    : input > 512 || limit > 128
                      ? 'size_limit'
                      : undefined
  return {
    version: classifierVersion,
    family,
    scope,
    source: !summary ? 'none' : !source ? 'ambiguous' : 'single',
    inputBand: source ? band(input, 512, 2048) : 'unknown',
    outputBand: limit ? band(limit, 128, 512) : 'unknown',
    difficulty:
      difficult || code || risk || conflicting || family === 'mixed' || task.complex
        ? 'hard'
        : issue
          ? 'uncertain'
          : 'standard',
    coverage: task.json ? 'structure' : 'none',
    slice: issue ? undefined : 'en-summary-small-v1',
    issue,
  }
}

// No transport, scheduling, reservations, or changes to the active plan.
export function semanticShadow(
  messages: Message[],
  task: Task,
  context: Context,
  models: Deployment[],
  policy: Policy,
  active: Route,
) {
  const descriptor = describe(messages, task, context)
  if (!descriptor) return
  const candidate =
    descriptor.scope === 'single'
      ? plan(
          models,
          { ...task, complex: true, shortAnswer: false, need: 'hard' },
          { ...policy, disableColdTrial: true },
        )
      : undefined
  const key = (m: Deployment) => m.fingerprint ?? JSON.stringify([m.kind, m.origin, m.model])
  return {
    ...descriptor,
    mode: 'shadow',
    reason: descriptor.issue ? 'semantic_out_of_scope' : 'semantic_no_evidence',
    proposed: candidate?.first.kind,
    changed: candidate ? key(candidate.first) !== key(active.first) : null,
  }
}
