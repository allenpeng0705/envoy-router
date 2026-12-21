import { supportedCount } from '../src/evaluation.ts'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { smoke } from './baseline.ts'
import { gateway } from '../src/router.ts'
import { Ledger } from '../src/ledger.ts'
import { Scheduler } from '../src/scheduler.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { identity, profile, fresh } from '../src/profile.ts'
import { discoverLocal } from '../src/discovery.ts'
import { workload, judge, suite } from '../src/workloads.ts'
import { apiBase, localEndpoint } from '../src/adapter.ts'
import type { Deployment } from '../src/plan.ts'
import { listen } from './fake.ts'

const modes = ['local', 'cloud', 'auto'] as const
type Mode = (typeof modes)[number]
export type Measurement = {
  id: string
  family: string
  mode: Mode
  ms: number
  status: number
  correct: boolean
  trace: string[]
  outcomes: string[]
  need: string
  reason: string
  eta?: number
}
export function schedule(n: number) {
  assert.equal(n % 3, 0)
  return Array.from({ length: n }, (_, i) =>
    modes.map((_, j) => {
      const k = (i + j) % 3
      return { mode: modes[k], index: (i + (k * n) / 3) % n }
    }),
  ).flat()
}
export function comparisonTarget(arg: string, model?: string) {
  if (!/^https?:/i.test(arg))
    return {
      origin: 'http://127.0.0.1:8080',
      model: 'm1-pinned',
      prefix: 'dist/routing',
      external: false,
    }
  const origin = localEndpoint(arg)
  if (!model || model.startsWith('--') || !/^[a-zA-Z0-9._:-]+$/.test(model) || /[-:]cloud$/i.test(model))
    throw Error('Provide an explicit local model ID')
  return { origin, model, prefix: 'dist/routing-' + model.replaceAll(':', '-'), external: true }
}
async function main() {
  if (process.env.ALLOW_SUBSCRIPTION_COMPARE !== '1' || !process.argv[2])
    throw Error('Expected subscription opt-in and path to pinned cache')
  const target = comparisonTarget(process.argv[2], process.argv[3])
  const env = parseEnv(readFileSync(join(homedir(), '.envoy-router', 'validation.env'), 'utf8'))
  const key = env.OPENAI_API_KEY
  assert.ok(key && env.OPENAI_MODEL === 'MiniMax-M3')
  const origin = apiBase(env.OPENAI_BASE_URL ?? '')
  assert.equal(origin, 'https://api.minimaxi.com/v1')
  const token = randomUUID()
  const rows: Measurement[] = []
  const warm = process.argv.includes('--profiled')
  const previous = warm ? JSON.parse(readFileSync(target.prefix + '-live.json', 'utf8')) : undefined
  if (warm)
    assert.ok(
      previous.suite === suite &&
        previous.localModel === target.model &&
        previous.origin === target.origin &&
        previous.rows.length === 72 &&
        Number.isSafeInteger(previous.calls) &&
        previous.calls >= 24,
    )
  const limit = 48 - (previous?.calls ?? 0)
  let calls = 0
  const transport: typeof fetch = async (url, init) => {
    if (url !== origin + '/chat/completions' || init?.redirect !== 'error' || calls >= limit)
      throw Error('Cloud guard')
    const body = JSON.parse(String(init.body))
    calls++
    return fetch(url, {
      ...init,
      body: JSON.stringify({ ...body, max_tokens: 256, thinking: { type: 'disabled' } }),
    })
  }
  const run = async (startupMs: number | null) => {
    const registry = new Ledger()
    const match = await discoverLocal([target.origin], registry, target.model)
    registry.close()
    assert.ok(match?.model === target.model, 'Selected local deployment not found')
    const local: Deployment = {
      kind: 'local',
      origin: match.origin,
      model: match.model,
      context: match.context,
      structured: match.structured,
      cost: 0,
      quality: 0.7,
    }
    const cloud: Deployment = {
      kind: 'cloud',
      origin,
      model: 'MiniMax-M3',
      provider: 'private',
      cost: 0,
      subscription: true,
      quality: 0.95,
    }
    Object.assign(local, identity(local, match.metadata ?? {}))
    Object.assign(cloud, identity(cloud, {}))
    const history = new Ledger()
    let probes
    if (warm) {
      const scheduler = new Scheduler(history, () => local, 'full', 10, supportedCount)
      const started = performance.now()
      try {
        scheduler.changed()
        while (fresh(local, history).length < supportedCount) {
          assert.ok(performance.now() - started < 180000)
          await delay(100)
        }
        probes = {
          counts: profile(local, history).counts,
          scores: profile(local, history).scores.filter((s) => s.source === 'band'),
          ms: Math.round(performance.now() - started),
        }
        assert.equal(probes.counts.error, 0)
        console.log(probes)
      } finally {
        scheduler.stop()
      }
    }
    const servers = modes.map((mode) =>
      gateway('', '', {
        models: mode === 'auto' ? [local, cloud] : [mode === 'local' ? local : cloud],
        ledger: mode === 'auto' ? history : new Ledger(),
        clientToken: token,
        token: key,
        cloudFetch: transport,
        localGeneration: { maxTokens: 256, temperature: 0 },
        policy: { localOnly: mode === 'local' },
      }),
    )
    try {
      const urls = await Promise.all(servers.map((s) => listen(s)))
      const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + token }
      for (const { mode, index } of schedule(workload.length)) {
        if (warm && mode !== 'auto') continue
        const c = workload[index],
          url = urls[modes.indexOf(mode)]
        const start = performance.now()
        const response = await fetch(url + '/v1/chat/completions', {
          method: 'POST',
          headers,
          body: JSON.stringify({ model: 'auto', messages: c.messages }),
          signal: AbortSignal.timeout(65000),
        })
        const answer = await response.json()
        const ms = Math.round(performance.now() - start)
        const requestId = response.headers.get('x-request-id')
        const log = await fetch(url + '/router/requests/' + requestId, { headers }).then((r) => r.json())
        const trace = log.attempts.map((a: any) => a.kind)
        if (mode !== 'auto') assert.deepEqual(trace, [mode])
        assert.ok(trace.length > 0 && trace.length <= 2)
        const row = {
          id: c.id,
          family: c.family,
          mode,
          ms,
          status: response.status,
          correct: response.ok && judge(c, answer.choices[0].message.content),
          trace,
          outcomes: log.attempts.map((a: any) => a.outcome),
          need: log.decision.need,
          reason: log.decision.reason,
          eta: log.decision.etaSeconds,
        }
        rows.push(row)
        console.log(rows.length, mode, c.id, trace.join('>'), row.correct, ms)
        mkdirSync('dist', { recursive: true })
        writeFileSync(
          target.prefix + (warm ? '-profiled.json' : '-live.json'),
          JSON.stringify(
            { suite, localModel: target.model, origin: target.origin, startupMs, probes, calls, rows },
            null,
            2,
          ),
        )
        if (!response.ok && trace.includes('cloud')) throw Error('Upstream error, stopping cloud run')
      }
      assert.equal(calls, rows.filter((r) => r.trace.includes('cloud')).length)
    } finally {
      for (const server of servers) {
        server.close()
        server.closeAllConnections()
      }
    }
  }
  if (target.external) await run(null)
  else await smoke(process.argv[2], run, 256)
}
if (import.meta.main) await main()
