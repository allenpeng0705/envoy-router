import type { Message } from './plan.ts'
export function localEndpoint(raw: string) {
  const url = new URL(raw)
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    url.pathname !== '/' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error('LOCAL_URL must be an HTTP origin on 127.0.0.1')
  return url.origin
}

export function privateEndpoint(raw: string) {
  const url = new URL(raw)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    throw Error('Expected an HTTPS origin')
  return url.origin
}
export function apiBase(raw: string) {
  const u = new URL(raw)
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    /\/chat\/completions\/?$/i.test(u.pathname)
  )
    throw Error('Expected HTTPS API base without credentials, query or completion path')
  return u.origin + (u.pathname.replace(/\/+$/, '') || '/v1')
}
export type Extras = {
  apiURL?: boolean
  temperature?: number
  disableThinking?: boolean
  stream?: (response: Response) => Promise<any>
  tools?: unknown[]
  privateHTTPS?: boolean
  transport?: typeof fetch
}
export class RateLimited extends Error {}
export class ProviderDeclined extends Error {}
export function refused(
  result: { choices?: { message?: { refusal?: string }; finish_reason?: string }[] } | undefined,
) {
  const first = result?.choices?.[0]
  return Boolean(first?.message?.refusal || first?.finish_reason === 'content_filter')
}
export async function generate(
  origin: string,
  model: string,
  messages: Message[],
  signal: AbortSignal,
  token?: string,
  structured = false,
  maxTokens?: number,
  extras: Extras = {},
) {
  if (extras.privateHTTPS && !token) throw Error('Missing endpoint token')
  const endpoint = extras.privateHTTPS
    ? extras.apiURL
      ? apiBase(origin) === 'https://api.deepseek.com/v1'
        ? 'https://api.deepseek.com'
        : apiBase(origin)
      : privateEndpoint(origin) + '/v1'
    : localEndpoint(origin) + '/v1'
  const res = await (extras.transport ?? fetch)(endpoint + '/chat/completions', {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: extras.temperature,
      thinking: extras.disableThinking ? { type: 'disabled' } : undefined,
      stream: !!extras.stream,
      tools: extras.tools,
      ...(maxTokens ? { max_tokens: maxTokens } : {}),
      ...(structured
        ? {
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: 'invoice',
                strict: true,
                schema: {
                  type: 'object',
                  properties: { due: { type: 'number' } },
                  required: ['due'],
                  additionalProperties: false,
                },
              },
            },
          }
        : {}),
    }),
  })
  if (!res.ok) {
    await res.body?.cancel()
    if (res.status === 429) throw new RateLimited()
    if ([400, 401, 403, 422].includes(res.status)) throw new ProviderDeclined()
    throw Error('provider error')
  }
  if (extras.stream) return extras.stream(res)
  const result = await res.json()
  const answer = result?.choices?.[0]?.message
  if (answer?.function_call || (answer?.tool_calls && !extras.tools)) throw new ProviderDeclined()
  // Strata may include provider-only reasoning beside an ordinary tool call.
  // Remove only that metadata before validating and committing the turn.
  if (extras.tools && answer?.tool_calls) delete answer.reasoning_content
  if (
    !refused(result) &&
    !(extras.tools && result?.choices?.[0]?.message?.tool_calls) &&
    typeof result?.choices?.[0]?.message?.content !== 'string'
  )
    throw Error('missing text')
  return result
}
