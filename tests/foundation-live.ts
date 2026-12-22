import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { smoke } from './baseline.ts'
import { gateway, localEndpoint } from '../src/router.ts'
import { Ledger } from '../src/ledger.ts'
import { listen, post } from './fake.ts'
import type { Deployment } from '../src/plan.ts'
import { pilotFiles, blindBriefs, briefs, creativePrompt } from '../src/semantic-tracks.ts'
import { generate } from '../src/adapter.ts'
import { writeFileSync, mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'

const [cache, origin, model] = process.argv.slice(2)
assert.ok(cache && origin && model)
const cpu: Deployment = {
  origin: 'http://127.0.0.1:8080',
  model: 'm1-pinned',
  kind: 'local',
  quality: 0.7,
  cost: 0,
  structured: true,
  fingerprint: 'cpu',
}
const gpu: Deployment = {
  ...cpu,
  origin: localEndpoint(origin),
  model,
  fingerprint: 'gpu',
  quality: 0.95,
}
const ask = (n: number) => ({
  model: 'auto',
  messages: [
    { role: 'user', content: 'Return JSON with the single numeric key due. Amount due: $' + n },
  ],
})
async function trial(models: Deployment[], count: number) {
  const ledger = new Ledger()
  const server = gateway('', '', {
    models,
    ledger,
    policy: { localOnly: true, requireVerified: true },
    localGeneration: { temperature: 0, maxTokens: 128 },
  })
  const base = await listen(server)
  const rows = []
  try {
    for (let i = 0; i < count; i++) {
      const amount = 1000 + ((i * 317 + 47) % 9000)
      const response = await post(base, ask(amount))
      const row = ledger.read(response.headers.get('x-request-id')!)!
      const answer = await response.json()
      const good =
        response.status === 200 && JSON.parse(answer.choices[0].message.content).due === amount
      assert.equal(row.state === 'ok', good)
      assert.equal(row.spent, 0)
      assert.ok(row.attempts.length <= 2 && row.attempts.every((a) => a.kind === 'local'))
      const ms = JSON.parse(String(row.attempts.at(-1)!.measurement)).routeMs
      rows.push({
        good,
        status: response.status,
        outcomes: row.attempts.map((a) => a.outcome),
        ms,
        p95: row.decision.p95Seconds,
      })
    }
    return rows
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
async function faults() {
  const results = []
  for (const fault of ['wrong', 'disconnect', 'refusal', 'unavailable']) {
    let calls = 0
    const proxy = createServer(async (req, res) => {
      if (req.url !== '/v1/chat/completions') {
        res.writeHead(404).end()
        return
      }
      assert.equal(req.headers.authorization, undefined)
      calls++
      let body = ''
      for await (const c of req) body += c
      const r = await fetch(cpu.origin + req.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(12000),
      })
      assert.ok(r.ok)
      const value = await r.json()
      if (fault === 'disconnect') return res.destroy()
      if (fault === 'refusal') return void res.writeHead(403).end()
      if (fault === 'unavailable') return void res.writeHead(503).end()
      value.choices[0].message.content = '{"due":-1}'
      res.end(JSON.stringify(value))
    })
    try {
      const row = (
        await trial(
          [
            { ...cpu, origin: await listen(proxy) },
            { ...gpu, secondary: true },
          ],
          1,
        )
      )[0]
      assert.equal(calls, 1)
      assert.deepEqual(
        row.outcomes,
        fault === 'refusal' ? ['declined'] : [fault === 'wrong' ? 'invalid' : 'error', 'verified'],
      )
      assert.equal(row.status, fault === 'refusal' ? 422 : 200)
      results.push({ fault, ...row })
    } finally {
      proxy.close()
      proxy.closeAllConnections()
    }
  }
  return results
}
async function timing(m: Deployment) {
  const rows = await trial([m], 60)
  const held = rows.slice(20)
  const scored = held.filter((x) => x.p95 !== undefined)
  const times = held.map((x) => x.ms).sort((a, b) => a - b)
  return {
    model: m.model,
    count: rows.length,
    correct: rows.filter((x) => x.good).length,
    warmup: 20,
    held: held.length,
    observedP95: times[Math.ceil(0.95 * times.length) - 1],
    predicted: scored.length,
    within: scored.filter((x) => x.ms <= 1000 * x.p95).length,
    rows,
  }
}
async function creative() {
  const rows = []
  for (const c of briefs) {
    const brief = creativePrompt(c)
    const draft = async (m: Deployment) =>
      (
        await generate(
          m.origin,
          m.model,
          [{ role: 'user', content: brief }],
          AbortSignal.timeout(30000),
          undefined,
          false,
          160,
          { temperature: 0 },
        )
      ).choices[0].message.content
    rows.push({ group: c.id, brief, local: await draft(gpu), baseline: await draft(cpu) })
  }
  const { packet, key } = blindBriefs(rows)
  mkdirSync('dist', { recursive: true })
  const dir = mkdtempSync(join('dist', 'blind-'))
  writeFileSync(join(dir, 'review.json'), JSON.stringify(packet, null, 2))
  const { privateFile, ballot } = pilotFiles(packet, key)
  writeFileSync(join(dir, 'ballot.json'), JSON.stringify(ballot, null, 2))
  writeFileSync(join(dir, 'private-key.json'), JSON.stringify(privateFile, null, 2), { mode: 0o600 })
  return dir
}
await smoke(
  cache,
  async () => {
    const result = { faults: await faults(), timing: [await timing(cpu), await timing(gpu)] }
    console.log(JSON.stringify(result, null, 2))
    console.error('Review directory', await creative())
  },
  160,
)
