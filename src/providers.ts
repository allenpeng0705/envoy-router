import { ProviderDeclined, RateLimited, apiBase } from './adapter.ts'
import type { Message } from './plan.ts'

export function protocol(base: string) {
  const u = new URL(apiBase(base))
  if (u.origin === 'https://api.anthropic.com') {
    if (u.pathname !== '/v1') throw Error('Use the Anthropic /v1 base')
    return 'anthropic'
  }
  if (u.origin === 'https://api.deepseek.com' && u.pathname === '/v1') return 'deepseek'
  if (
    (u.hostname.endsWith('.maas.aliyuncs.com') ||
      u.hostname === 'dashscope.aliyuncs.com' ||
      u.hostname === 'dashscope-intl.aliyuncs.com') &&
    u.pathname === '/compatible-mode/v1'
  )
    return 'qwen'
  return 'openai-compatible'
}
export async function anthropic(
  base: string,
  model: string,
  messages: Message[],
  key: string,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
) {
  if (protocol(base) !== 'anthropic' || !key) throw new ProviderDeclined()
  const system = messages[0]?.role === 'system' ? messages[0].content : undefined
  const turns = system === undefined ? messages : messages.slice(1)
  if (
    !turns.length ||
    turns.some((m) => !['user', 'assistant'].includes(m.role) || m.tool_calls || m.tool_call_id)
  )
    throw new ProviderDeclined()
  const res = await transport(apiBase(base) + '/messages', {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model, system, messages: turns, max_tokens: 512 }),
  })
  if (!res.ok) {
    await res.body?.cancel()
    if (res.status === 429) throw new RateLimited()
    if (res.status < 500) throw new ProviderDeclined()
    throw Error('Messages request failed')
  }
  const data = await res.json()
  if (
    !['end_turn', 'stop_sequence', 'max_tokens'].includes(data?.stop_reason) ||
    !Array.isArray(data.content) ||
    !data.content.length ||
    data.content.some((b: any) => b?.type !== 'text' || typeof b.text !== 'string')
  )
    throw new ProviderDeclined()
  const input = data.usage?.input_tokens,
    output = data.usage?.output_tokens
  return {
    id: data.id,
    model,
    object: 'chat.completion',
    choices: [
      {
        index: 0,
        finish_reason: data.stop_reason === 'max_tokens' ? 'length' : 'stop',
        message: {
          role: 'assistant',
          content: data.content.map((b: { text: string }) => b.text).join(''),
        },
      },
    ],
    usage:
      Number.isSafeInteger(input) && Number.isSafeInteger(output)
        ? { prompt_tokens: input, completion_tokens: output, total_tokens: input + output }
        : undefined,
  }
}
