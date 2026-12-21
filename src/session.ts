import { createHash } from 'node:crypto'
import type { Message, ToolCall } from './plan.ts'
import type { Ledger } from './ledger.ts'
export type Input = {
  messages: Message[]
  stream?: boolean
  session?: string
  workspace?: string
  local_only?: boolean
  tools?: { type: 'function'; function: { name: string } }[]
}
function id(x: unknown) {
  return typeof x === 'string' && /^[\w.-]{1,128}$/.test(x)
}
function call(c: ToolCall) {
  if (
    !id(c?.id) ||
    Object.keys(c).length !== 3 ||
    Object.keys(c.function ?? {}).length !== 2 ||
    c.type !== 'function' ||
    !id(c.function?.name) ||
    typeof c.function.arguments !== 'string'
  )
    return false
  try {
    const args = JSON.parse(c.function.arguments)
    return args && typeof args === 'object' && !Array.isArray(args)
  } catch {
    return false
  }
}
function message(m: Message) {
  if (!m) return false
  if (m.role === 'assistant' && Array.isArray(m.tool_calls))
    return (
      Object.keys(m).length === 3 &&
      (m.content === null || typeof m.content === 'string') &&
      m.tool_calls.length === 1 &&
      call(m.tool_calls[0])
    )
  if (typeof m.content !== 'string') return false
  return m.role === 'tool'
    ? Object.keys(m).length === 3 && id(m.tool_call_id)
    : Object.keys(m).length === 2 && ['system', 'user', 'assistant'].includes(m.role)
}
export function valid(input: unknown): input is Input {
  if (!input || typeof input !== 'object') return false
  const x = input as Input & { model: string }
  return (
    Object.keys(x).every((k) =>
      ['messages', 'stream', 'model', 'workspace', 'session', 'local_only', 'tools'].includes(k),
    ) &&
    x.model === 'auto' &&
    (x.stream === undefined || typeof x.stream === 'boolean') &&
    (x.local_only === undefined || typeof x.local_only === 'boolean') &&
    ((x.session === undefined && x.workspace === undefined) || (id(x.session) && id(x.workspace))) &&
    (x.tools === undefined ||
      (!!x.session &&
        !x.stream &&
        Array.isArray(x.tools) &&
        x.tools.length > 0 &&
        x.tools.every((t) => t?.type === 'function' && id(t.function?.name)))) &&
    Array.isArray(x.messages) &&
    x.messages.length > 0 &&
    x.messages.every((m) => message(m) && (!!x.session || (!m.tool_calls && m.role !== 'tool')))
  )
}
function canonical(args: string) {
  const sort = (v: any): any =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, sort(v[k])]),
          )
        : v
  return JSON.stringify(sort(JSON.parse(args)))
}
function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}
function digest(messages: Message[]) {
  return hash(
    messages.map((m) => [
      m.role,
      m.content,
      m.tool_call_id,
      m.tool_calls?.map((c) => [c.id, c.function.name, c.function.arguments]),
    ]),
  )
}
export function turn(x: Input, db: Ledger) {
  const scope = x.session ? hash([x.workspace, x.session]) : undefined
  let row = scope ? db.session(scope) : undefined
  const n = Number(row?.n ?? 0)
  const history = x.messages.slice(0, n)
  const added = x.messages.slice(n)
  if (scope) {
    if (!added.length || (row && digest(history) !== row.digest)) return
    const pending = history.at(-1)?.tool_calls?.[0]
    if (pending) {
      const result = added.shift()
      if (result?.role !== 'tool' || result.tool_call_id !== pending.id || !result.content.trim()) return
    }
    if (added.some((m) => m.role !== 'user' && (n > 0 || m.role !== 'system'))) return
    if (!pending && added.at(-1)?.role !== 'user') return
  }
  const restricted = !!row?.restricted || !!x.local_only
  // Once access has been narrowed, a failed follow-up must not undo it.
  if (scope && x.local_only && !row) {
    db.commitSession(scope, digest([]), 0, '', true, null)
    row = db.session(scope)
  } else if (scope && row && x.local_only && !row.restricted) db.restrictSession(scope)
  return {
    scope,
    restricted,
    affinity: row ? String(row.affinity) : undefined,
    tools: !!x.tools || history.some((m) => m.tool_calls),
    accept(answer: Message) {
      const c = answer?.tool_calls?.[0]
      if (answer?.tool_calls !== undefined) {
        if (!c || !message(answer) || !x.tools?.some((t) => t.function.name === c.function.name))
          return false
        if (
          history.some((m) =>
            m.tool_calls?.some(
              (old) =>
                old.id === c.id ||
                (old.function.name === c.function.name &&
                  canonical(old.function.arguments) === canonical(c.function.arguments)),
            ),
          )
        )
          return false
      }
      return !!answer && !('function_call' in answer)
    },
    commit(answer: Message, affinity: string) {
      if (scope)
        db.commitSession(
          scope,
          digest([...x.messages, { ...answer, role: 'assistant' }]),
          x.messages.length + 1,
          affinity,
          restricted,
          row ? String(row.digest) : null,
        )
    },
  }
}
