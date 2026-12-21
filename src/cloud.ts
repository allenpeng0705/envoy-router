import { ProviderDeclined } from './adapter.ts'
import type { Deployment, Message, Task } from './plan.ts'

// Standard uncached text rates in hundredths of a microdollar per token.
// https://developers.openai.com/api/docs/models/gpt-4o-mini
export const catalog = {
  model: 'gpt-4o-mini-2024-07-18',
  origin: 'https://api.openai.com',
  context: 128000,
  maxOutput: 512,
  input: 15,
  output: 60,
  source: 'https://developers.openai.com/api/docs/models/gpt-4o-mini',
} as const

export function openAI(env: NodeJS.ProcessEnv): Deployment | undefined {
  if (env.ENVOY_OPENAI !== '1' || env.LOCAL_ONLY === '1') return
  if (
    !env.OPENAI_API_KEY?.trim() ||
    !env.ENVOY_CLIENT_TOKEN?.trim() ||
    env.ENVOY_CLIENT_TOKEN === env.OPENAI_API_KEY ||
    !Number.isSafeInteger(Number(env.BUDGET)) ||
    Number(env.BUDGET) <= 0 ||
    env.REMOTE_URL
  )
    throw Error(
      'Direct OpenAI requires OPENAI_API_KEY, separate ENVOY_CLIENT_TOKEN, positive BUDGET and no REMOTE_URL',
    )
  return {
    kind: 'cloud',
    provider: 'openai',
    origin: catalog.origin,
    model: catalog.model,
    context: catalog.context,
    quality: 0.95,
  }
}

export function charge(usage?: { prompt_tokens: number; completion_tokens: number }) {
  if (!usage) return
  const { prompt_tokens: i, completion_tokens: o } = usage
  if (![i, o].every((x) => Number.isSafeInteger(x) && x >= 0 && x <= catalog.context)) return
  return Math.ceil((i * catalog.input + o * catalog.output) / 100)
}

export function quote(m: Deployment, t: Task): Deployment {
  if (m.provider !== 'openai') return m
  // A byte estimate is useful for ranking, but not a contractual upper bound.
  // Reserve the full context plus capped output, then reconcile from usage.
  return {
    ...m,
    cost: charge({ prompt_tokens: t.tokens - 512, completion_tokens: t.output }),
    ceiling: charge({ prompt_tokens: catalog.context, completion_tokens: catalog.maxOutput }),
  }
}
export async function sendOpenAI(
  key: string,
  messages: Message[],
  signal: AbortSignal,
  transport: typeof fetch = fetch,
  stream?: (response: Response) => Promise<any>,
) {
  const r = await transport(catalog.origin + '/v1/chat/completions', {
    method: 'POST',
    signal,
    redirect: 'error',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: catalog.model,
      max_completion_tokens: catalog.maxOutput,
      messages,
      stream: !!stream,
      ...(stream ? { stream_options: { include_usage: true } } : {}),
    }),
  })
  if (!r.ok) {
    await r.body?.cancel()
    if ([400, 401, 403, 422].includes(r.status)) throw new ProviderDeclined()
    throw Error('OpenAI request failed')
  }
  if (stream) return stream(r)
  const data = await r.json()
  if (
    !data?.choices?.[0]?.message?.refusal &&
    data?.choices?.[0]?.finish_reason !== 'content_filter' &&
    typeof data?.choices?.[0]?.message?.content !== 'string'
  )
    throw Error('Invalid OpenAI response')
  return data
}
