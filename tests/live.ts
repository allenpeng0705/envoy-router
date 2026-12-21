import { gateway, localEndpoint } from '../src/router.ts'
import { once } from 'node:events'

export const profiles = {
  'llama.cpp': 8080,
  strata: 8080,
  ollama: 11434,
}

export async function smoke(engine: string, model: string, override?: string) {
  if (!Object.hasOwn(profiles, engine) || !model?.trim())
    throw Error(
      'Usage: npm run test:live -- <llama.cpp|strata|ollama> <model-id> [http://127.0.0.1:port]',
    )
  const port = profiles[engine as keyof typeof profiles]
  const origin = localEndpoint(override ?? 'http://127.0.0.1:' + port)
  const server = gateway(origin, model)
  server.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('No test gateway address')
    const start = performance.now()
    const res = await fetch('http://127.0.0.1:' + address.port + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'auto',
        stream: false,
        messages: [{ role: 'user', content: 'Reply with just the word OK.' }],
      }),
      signal: AbortSignal.timeout(185000),
    })
    if (!res.ok) {
      const failure = await res.json()
      if (failure.error?.message === 'Empty model response') throw Error('Empty model response')
      throw Error(
        engine +
          ' at ' +
          origin +
          ' returned gateway HTTP ' +
          res.status +
          '. Check the server, model ID and non-streaming chat support.',
      )
    }
    const text = (await res.json()).choices[0].message.content.trim()
    if (!text) throw Error('Empty model response')
    return {
      engine,
      origin,
      model,
      elapsedMs: Math.round(performance.now() - start),
      chat: 'pass',
      exactOK: text === 'OK',
    }
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

if (import.meta.main) {
  const [engine, model, url] = process.argv.slice(2)
  try {
    console.log(JSON.stringify(await smoke(engine, model, url)))
  } catch (err) {
    console.error(err instanceof Error ? err.message : 'Live test failed')
    process.exitCode = 1
  }
}
