import assert from 'node:assert/strict'
import { smoke } from './baseline.ts'
import { startGateway } from './scenarios.ts'
import { post } from './fake.ts'
import { localEndpoint } from '../src/adapter.ts'
export async function exercise(url: string, model: string, tools = process.argv.includes('--tools')) {
  const p = await startGateway({
    LOCAL_URL: localEndpoint(url),
    LOCAL_MODEL: model,
    LOCAL_ONLY: '1',
    LOCAL_TOOLS: '1',
    LOCAL_MAX_OUTPUT: '512',
    LOCAL_CONTEXT: '4096',
  })
  try {
    const messages = [
      { role: 'user', content: 'Return JSON with the single numeric key due. Amount due: $45' },
    ]
    const input = { model: 'auto', workspace: 'live', session: 'stream' }
    const r = await post(p.url, { ...input, messages, stream: true })
    assert.equal(r.status, 200)
    const data = await r.text()
    assert.match(data, /\[DONE\]/)
    const content = data
      .split('\n')
      .filter((s) => s.startsWith('data: {'))
      .map((s) => JSON.parse(s.slice(6)).choices[0].delta.content ?? '')
      .join('')
    assert.deepEqual(JSON.parse(content), { due: 45 })
    const follow = await post(p.url, {
      ...input,
      messages: [
        ...messages,
        { role: 'assistant', content },
        { role: 'user', content: 'Return JSON with the single numeric key due. Amount due: $67' },
      ],
    })
    assert.equal(follow.status, 200)
    assert.deepEqual(JSON.parse((await follow.json()).choices[0].message.content), { due: 67 })
    console.log(model, 'stream and session follow-up verified')
    if (tools) {
      const messages = [
        { role: 'user', content: 'Use the lookup_bin tool now to find the bin number. Do not guess.' },
      ]
      const input = {
        model: 'auto',
        workspace: 'live',
        session: 'tools',
        messages,
        tools: [
          {
            type: 'function',
            function: {
              name: 'lookup_bin',
              description: 'Return the bin number.',
              parameters: { type: 'object', properties: {}, required: [] },
            },
          },
        ],
      }
      const response = await post(p.url, input)
      assert.equal(response.status, 200, 'tool request failed')
      const answer = (await response.json()).choices[0].message
      const call = answer.tool_calls?.[0]
      assert.equal(call?.function.name, 'lookup_bin', 'missing tool call')
      assert.deepEqual(JSON.parse(call.function.arguments), {})
      // No model-generated action is executed. Supply a fixed client-side result.
      const follow = await post(p.url, {
        ...input,
        tools: undefined,
        messages: [
          ...messages,
          { role: 'assistant', content: answer.content ?? null, tool_calls: [call] },
          { role: 'tool', tool_call_id: call.id, content: 'Bin 347' },
        ],
      })
      assert.equal(follow.status, 200, 'tool continuation failed')
      assert.match((await follow.json()).choices[0].message.content, /\b347\b/)
      console.log(model, 'synthetic client tool round trip verified')
    }
  } finally {
    await p.close()
  }
}
if (import.meta.main) {
  if (process.argv[2] === '--server') await exercise(process.argv[3], process.argv[4])
  else await smoke(process.argv[2], () => exercise('http://127.0.0.1:8080', 'm1-pinned'))
}
