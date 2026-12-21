import assert from 'node:assert/strict'
import { smoke } from './baseline.ts'
import { startGateway } from './scenarios.ts'
import { post } from './fake.ts'
await smoke(process.argv[2], async () => {
  const p = await startGateway({ LOCAL_URL: 'http://127.0.0.1:8080', LOCAL_ONLY: '1' })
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
    console.log('Live llama.cpp stream and session follow-up verified')
  } finally {
    await p.close()
  }
})
