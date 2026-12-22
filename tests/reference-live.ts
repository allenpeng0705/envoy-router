import assert from 'node:assert/strict'
import { generate, localEndpoint, refused } from '../src/adapter.ts'
import { discoverLocal } from '../src/discovery.ts'
import { identity } from '../src/profile.ts'
import { Ledger } from '../src/ledger.ts'
import { extraction, gradeReference, referenceSuite } from '../src/reference-bank.ts'

const [origin, model] = process.argv.slice(2)
assert(origin && model)
const url = localEndpoint(origin)
const db = new Ledger()
async function deployment() {
  const match = await discoverLocal([url], db, model)
  assert(match?.metadata && match.model === model)
  return identity({ kind: 'local', model, origin: url, context: match.context }, match.metadata)
}
try {
  const initial = await deployment()
  const rows = []
  for (const ref of extraction) {
    const response = await generate(
      url,
      model,
      [{ role: 'user', content: ref.prompt }],
      AbortSignal.timeout(30000),
      undefined,
      false,
      128,
    )
    const choice = response.choices[0]
    rows.push({
      id: ref.id,
      digest: ref.digest,
      outcome:
        choice.finish_reason === 'length' || refused(response)
          ? 'fail'
          : gradeReference(ref, choice.message.content),
    })
  }
  assert.deepEqual(await deployment(), initial)
  console.log(JSON.stringify({ suite: referenceSuite, ...initial, rows }, null, 2))
} finally {
  db.close()
}
