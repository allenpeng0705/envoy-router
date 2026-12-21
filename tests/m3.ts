import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { provider } from './fixtures.ts'
import { listen, post, payload } from './fake.ts'
import type { startGateway } from './scenarios.ts'

export const event = (content: string) =>
  'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content } }] }) + '\n\n'
export async function runM3(id: string, start: typeof startGateway) {
  const trace: string[] = []
  const action = {
    role: 'assistant',
    content: '',
    tool_calls: [{ id: 'a1', type: 'function', function: { name: 'save', arguments: '{}' } }],
  }
  const local = await provider(
    'L',
    id === 'E28'
      ? [503]
      : id === 'E29'
        ? [{ raw: JSON.stringify({ choices: [{ message: action, finish_reason: 'tool_calls' }] }) }]
        : [{ text: 'ok' }],
    trace,
  )
  const cloud = await provider('C', [{ text: 'done' }], trace)
  const strong = await provider('S', [{ text: 'recovered' }], trace)
  const stream = createServer(async (req, res) => {
    if (req.method !== 'POST') return void res.writeHead(404).end()
    trace.push('L')
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(event('first'))
    await delay(100)
    res.destroy()
  })
  const url = await listen(stream)
  try {
    const p = await start({
      LOCAL_URL: id === 'E30' ? url : local.url,
      LOCAL_MODEL: 'fixture',
      LOCAL_TOOLS: '1',
      REMOTE_TOOLS: '1',
      REMOTE_URL: cloud.url,
      REMOTE_MODEL: 'fixture',
      REMOTE_TOKEN: 'synthetic',
      REMOTE_COST: '100',
      ...(id === 'E28' ? { SECONDARY_URL: strong.url, LOCAL_ONLY: '1' } : {}),
      ...(['E29', 'E31'].includes(id) ? { LOCAL_CONTEXT: '800' } : {}),
    })
    try {
      if (id === 'E28') {
        const r = await post(p.url)
        assert.equal(r.status, 200)
        assert.equal((await r.json()).choices[0].message.content, 'recovered')
        assert.equal(cloud.traffic.length, 0)
        const log = await fetch(p.url + '/router/requests/' + r.headers.get('x-request-id')).then((r) =>
          r.json(),
        )
        assert.deepEqual(
          log.attempts.map((a: any) => a.kind),
          ['local', 'local'],
        )
      } else if (id === 'E30') {
        const r = await post(p.url, { ...payload, stream: true })
        assert.equal(r.status, 200)
        const text = await r.text()
        assert.match(text, /first/)
        assert.match(text, /stream_interrupted/)
        assert.ok(!text.includes('[DONE]'))
      } else {
        const base = { model: 'auto', session: 'case', workspace: 'one' }
        const first = { role: 'user', content: id === 'E29' ? 'Save' : 'private-marker' }
        const r = await post(p.url, {
          ...base,
          messages: [first],
          ...(id === 'E29'
            ? { tools: [{ type: 'function', function: { name: 'save' } }] }
            : { local_only: true }),
        })
        assert.equal(r.status, 200)
        const answer = (await r.json()).choices[0].message
        const follow = { role: 'user', content: 'continue '.repeat(40) }
        if (id === 'E29') {
          assert.deepEqual(answer, action)
          let executed = 0
          const execute = () => {
            executed++
            return { role: 'tool', tool_call_id: 'a1', content: 'saved' }
          }
          assert.equal((await post(p.url, { ...base, messages: [first, answer, follow] })).status, 409)
          const messages = [first, answer, execute(), follow]
          assert.equal((await post(p.url, { ...base, workspace: 'other', messages })).status, 409)
          const next = await post(p.url, { ...base, messages })
          assert.equal(next.status, 200)
          assert.equal((await next.json()).choices[0].message.content, 'done')
          assert.deepEqual(JSON.parse(cloud.calls[0].raw).messages, messages)
          assert.equal((await post(p.url, { ...base, messages })).status, 409)
          assert.equal(executed, 1)
        } else {
          const messages = [first, answer, follow]
          assert.equal((await post(p.url, { ...base, messages })).status, 503)
          assert.equal(cloud.traffic.length, 0)
        }
      }
      return trace
    } finally {
      await p.close()
    }
  } finally {
    local.close()
    cloud.close()
    strong.close()
    stream.close()
    stream.closeAllConnections()
  }
}
