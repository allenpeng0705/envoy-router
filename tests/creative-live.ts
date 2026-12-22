import { generate, localEndpoint } from '../src/adapter.ts'
import { briefs, creativePrompt, constraints, creativeSuite } from '../src/semantic-tracks.ts'
import { smoke } from './baseline.ts'
async function run(origin: string, model: string) {
  const results = []
  for (const c of briefs) {
    const start = performance.now()
    const response = await generate(
      localEndpoint(origin),
      model,
      [{ role: 'user', content: creativePrompt(c) }],
      AbortSignal.timeout(30000),
      undefined,
      false,
      160,
      { temperature: 0 },
    )
    const choice = response.choices[0]
    const checks = constraints(c, choice.message.content)
    results.push({
      id: c.id,
      ms: Math.round(performance.now() - start),
      checks,
      compliant: choice.finish_reason !== 'length' && Object.values(checks).every(Boolean),
      quality: 'unknown',
    })
  }
  console.log(JSON.stringify({ model, suite: creativeSuite, results }, null, 2))
}
if (process.argv[2] === '--server') await run(process.argv[3], process.argv[4])
else await smoke(process.argv[2], () => run('http://127.0.0.1:8080', 'm1-pinned'), 160)
