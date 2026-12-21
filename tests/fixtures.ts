import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { listen } from './fake.ts'

export function required<T>(items: T[]) {
  assert.ok(items.length, 'empty suite')
  return items
}

export function gate() {
  const entered = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  return {
    closed: Promise.withResolvers<void>(),
    entered: entered.promise,
    enter: entered.resolve,
    wait: released.promise,
    release: released.resolve,
  }
}
export class Clock {
  now: number
  constructor(seed = 0) {
    this.now = seed
  }
  advance(ms: number) {
    assert.ok(ms >= 0)
    this.now += ms
  }
}

export type Reply =
  | number
  | 'disconnect'
  | { raw: string }
  | { text: string; units?: number; gate?: ReturnType<typeof gate> }
export async function provider(
  id: 'L' | 'C' | 'S',
  script: Reply[],
  trace: string[],
  metadata?: { gate?: ReturnType<typeof gate>; bad?: boolean; revision?: string; queue?: number },
) {
  const calls: { method?: string; path?: string; raw: string }[] = []
  const traffic: string[] = []
  let charged = 0
  const queue = [...script]
  const server = createServer(async (req, res) => {
    traffic.push(req.url ?? '')
    if (req.headers.authorization !== (id === 'C' ? 'Bearer synthetic' : undefined)) {
      res.writeHead(403).end()
      return
    }
    res.setHeader('content-type', 'application/json')
    if (req.url === '/health') {
      res.end('{"status":"ok"}')
      return
    }
    if (req.url === '/v1/models') {
      if (metadata?.gate) {
        metadata.gate.enter()
        await metadata.gate.wait
      }
      if (metadata?.bad) {
        res.end('{"data":[]}')
        return
      }
      res.end(
        JSON.stringify({
          data: [{ id: 'fixture', context_length: 8192, revision: metadata?.revision }],
        }),
      )
      return
    }
    if (req.url === '/props' && metadata?.queue !== undefined) {
      res.end(JSON.stringify({ build_info: 'fixture', default_generation_settings: { n_ctx: 8192 } }))
      return
    }
    if (req.url === '/slots' && metadata?.queue !== undefined) {
      res.end(JSON.stringify([{ is_processing: metadata.queue > 0, estimated_wait_ms: metadata.queue }]))
      return
    }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') {
      res.writeHead(404).end()
      return
    }
    let raw = ''
    for await (const part of req) raw += part
    calls.push({ method: req.method, path: req.url, raw })
    trace.push(id === 'L' && JSON.parse(raw).max_tokens === 128 ? 'B' : id)
    const reply = queue.shift() ?? 409
    if (reply === 'disconnect') {
      res.destroy()
      return
    }
    if (typeof reply === 'number') {
      res.writeHead(reply).end()
      return
    }
    if ('raw' in reply) {
      res.end(reply.raw)
      return
    }
    if (reply.gate) {
      const g = reply.gate
      res.once('close', () => g.closed.resolve())
      g.enter()
      await g.wait
    }
    if (res.destroyed) return
    charged += reply.units ?? 0
    res.end(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: reply.text } }],
        usage: { total_tokens: reply.units ?? 0 },
      }),
    )
  })
  const url = await listen(server)
  return {
    url,
    calls,
    traffic,
    units: () => charged,
    close: () => {
      server.close()
      server.closeAllConnections()
    },
  }
}

export function verifyTrace(
  expr: string,
  actual: string[],
  expectedUnits: number,
  units: number,
  diagnostics = '',
) {
  assert.equal(units, expectedUnits)
  assert.ok(!diagnostics.includes('private-marker'))
  if (expr === 'ANY1') return assert.ok(actual.length === 1 && ['L', 'C'].includes(actual[0]))
  if (expr === 'B') return assert.ok(actual.length > 0 && actual.every((x) => x === 'B'))
  if (expr === 'MIX')
    return assert.ok(
      actual.includes('L') && actual.includes('B') && actual.every((x) => ['L', 'B'].includes(x)),
    )
  const expected =
    expr === '-'
      ? []
      : expr.split('>').flatMap((x) => {
          const [name, n] = x.split('*')
          return Array(Number(n ?? 1)).fill(name)
        })
  assert.deepEqual(actual, expected)
}
