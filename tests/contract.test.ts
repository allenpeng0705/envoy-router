import test from 'node:test'
import assert from 'node:assert/strict'
import { fake, payload } from './fake.ts'
import { generate } from '../src/router.ts'

test('local adapter translates model and rejects upstream failures', async t => {
  const f = await fake(['hello',429,503])
  t.after(f.close)
  const call = () => generate(f.url,'fixture',payload.messages,AbortSignal.timeout(3000))
  assert.equal((await call()).choices[0].message.content,'hello')
  assert.deepEqual(f.requests[0],{path:'/v1/chat/completions',token:undefined,
    body:{...payload,model:'fixture',stream:false}})
  await assert.rejects(call)
  await assert.rejects(call)
  assert.equal(f.requests.length,3)
})
import { profiles, smoke } from './live.ts'

for (const engine of Object.keys(profiles)) {
  test(engine+' profile through gateway with simulated HTTP provider', async t => {
    const f = await fake(['OK','Other','  ',503])
    t.after(f.close)
    const run = () => smoke(engine,'fixture:latest',f.url)
    assert.equal((await run()).exactOK,true)
    assert.equal((await run()).exactOK,false)
    await assert.rejects(run,/Empty/)
    await assert.rejects(run,/502/)
    assert.equal(f.requests.length,4)
    for (const req of f.requests) {
      assert.equal(req.path,'/v1/chat/completions')
      assert.deepEqual(req.body,{model:'fixture:latest',stream:false,max_tokens:3932,
        messages:[{role:'user',content:'Reply with just the word OK.'}]})
      assert.equal(req.token,undefined)
    }
  })
}
test('live runner rejects invalid configuration before dispatch', async () => {
  await assert.rejects(smoke('invalid','fixture'),/Usage/)
  await assert.rejects(smoke('strata',''),/Usage/)
  await assert.rejects(smoke('ollama','fixture','https://example.com'),/127/)
})
