import { once } from 'node:events'
import type { ServerResponse } from 'node:http'
import { ProviderDeclined } from './adapter.ts'

export async function relay(response: Response, res: ServerResponse, signal: AbortSignal) {
  const reader = response.body?.getReader()
  if (!reader) throw Error('missing body')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffer = '',
    text = '',
    usage,
    finish: string | undefined
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) throw Error('stream ended early')
      buffer += decoder.decode(chunk.value, { stream: true })
      if (buffer.length > 1048576) throw Error('event too large')
      let boundary
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, boundary.index)
        buffer = buffer.slice(boundary.index + boundary[0].length)
        const data = frame
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n')
          .trim()
        if (!data) continue
        signal.throwIfAborted()
        if (data === '[DONE]') {
          if (!text.trim() || finish !== 'stop') throw Error('incomplete stream')
          return {
            choices: [{ message: { role: 'assistant', content: text }, finish_reason: finish }],
            usage,
          }
        }
        const value = JSON.parse(data)
        if (value.error || !Array.isArray(value.choices) || value.choices.length > 1)
          throw Error('invalid stream')
        if (value.usage) usage = value.usage
        const c = value.choices[0]
        if (!c && value.usage) continue
        if (c?.delta?.refusal || c?.finish_reason === 'content_filter') throw new ProviderDeclined()
        if (
          c?.delta?.tool_calls ||
          c?.delta?.function_call ||
          ['tool_calls', 'function_call'].includes(c?.finish_reason)
        )
          throw new ProviderDeclined()
        if (!c?.delta || finish) throw Error('unsupported stream')
        finish = c.finish_reason ?? undefined
        const part = c.delta.content ?? ''
        if (typeof part !== 'string' || text.length + part.length > 1048576) throw Error('bad delta')
        if (!part && !finish) continue
        if (!part && !text) throw Error('no content')
        text += part
        if (!res.headersSent)
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
        if (!res.write('data: ' + JSON.stringify(value) + '\n\n')) await once(res, 'drain', { signal })
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
export function interrupt(res: ServerResponse) {
  if (!res.destroyed && !res.writableEnded)
    res.end('data: {"error":{"code":"stream_interrupted","message":"Generation interrupted"}}\n\n')
}
