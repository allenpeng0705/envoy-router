import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { startGateway } from './scenarios.ts'
import { listen } from './fake.ts'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { join } from 'node:path'

import { recommend, detect } from '../scripts/hardware.ts'

const workload = [
  [42, 45],
  [7, 7],
  [87, 102],
  [35, 39],
  [999, 1042],
  [141, 152],
].map(([subtotal, due]) => ({
  prompt: 'Return JSON with the single numeric key due. Subtotal: $' + subtotal + ' Amount due: $' + due,
  due,
}))

async function simulated(cloud: boolean) {
  const server = createServer(async (req, res) => {
    if (req.url === '/v1/models') return void res.end('{"data":[{"id":"invoice"}]}')
    if (
      req.url !== '/v1/chat/completions' ||
      req.headers.authorization !== (cloud ? 'Bearer synthetic' : undefined)
    ) {
      res.writeHead(403).end()
      return
    }
    let raw = ''
    for await (const chunk of req) raw += chunk
    const i = workload.findIndex((item) => item.prompt === JSON.parse(raw).messages[0].content)
    const due = workload[i].due
    const value = !cloud && [2, 4].includes(i) ? due - 1 : due
    res.end(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: JSON.stringify({ due: value }) } }],
      }),
    )
  })
  return {
    url: await listen(server),
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}

async function compare(live: boolean) {
  const local = await simulated(false),
    cloud = await simulated(true)
  const results = []
  try {
    for (const mode of ['local', 'cloud', 'routed']) {
      const config: Record<string, string> = {
        LOCAL_COST: '20000',
        REMOTE_COST: '100000',
        LOCAL_ONLY: mode === 'local' ? '1' : '0',
      }
      if (mode !== 'local')
        Object.assign(config, {
          REMOTE_URL: cloud.url,
          REMOTE_MODEL: 'invoice',
          REMOTE_TOKEN: 'synthetic',
        })
      if (mode !== 'cloud') {
        if (live) config.AUTO_DISCOVER = '1'
        else config.LOCAL_URL = local.url
      }
      const p = await startGateway(config)
      try {
        const profiles = await fetch(p.url + '/router/profiles').then((r) => r.json())
        if (live && mode !== 'cloud')
          assert.ok(profiles.some((m: { model: string }) => m.model === 'm1-pinned'))
        const rows = []
        for (const { prompt, due } of workload) {
          const start = performance.now()
          const r = await fetch(p.url + '/v1/chat/completions', {
            method: 'POST',
            signal: AbortSignal.timeout(45000),
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: prompt }] }),
          })
          const data = await r.json()
          const ms = Math.round(performance.now() - start)
          const log = await fetch(p.url + '/router/requests/' + r.headers.get('x-request-id')).then(
            (r) => r.json(),
          )
          const correct = r.ok && JSON.parse(data.choices[0].message.content).due === due
          const calls = log.attempts.map((a: { kind: string }) => a.kind)
          if (mode === 'local') assert.deepEqual(calls, ['local'])
          if (mode === 'cloud') assert.deepEqual(calls, ['cloud'])
          if (mode === 'routed') assert.equal(calls[0], 'local')
          rows.push({ due, correct, ms, calls, spent: log.spent })
        }
        const correct = rows.filter((r) => r.correct).length
        const total = rows.reduce((n, r) => n + r.spent, 0)
        const times = rows.map((r) => r.ms).sort((a, b) => a - b)
        if (!live || mode !== 'local') assert.equal(correct, mode === 'local' ? 4 : 6)
        if (live && mode === 'local') assert.ok(correct > 0, 'No correct llama.cpp responses')
        results.push({
          mode,
          correct,
          total,
          costPerCorrect: correct ? total / correct : null,
          p50: times[2],
          p95: times[5],
          retries: rows.filter((r) => r.calls.length > 1).length,
          rows,
        })
      } finally {
        await p.close()
      }
    }
  } finally {
    local.close()
    cloud.close()
  }
  console.log(
    JSON.stringify(
      {
        workload: 'invoice-v1',
        local: live ? 'llama.cpp b10331 CPU Qwen3.5-0.8B Q4_K_M' : 'scripted',
        cloud: 'scripted',
        money: 'simulated microdollars',
        results,
      },
      null,
      2,
    ),
  )
}

export async function smoke(
  cache: string,
  run: (startupMs: number) => Promise<void> = () => compare(true),
  maxTokens?: number,
) {
  const p = recommend(detect(), { cpu: true, small: true })
  const model = join(cache, p.model)
  for (const item of p.files) {
    const hash = createHash('sha256')
    for await (const part of createReadStream(join(cache, item.name))) hash.update(part)
    assert.equal(hash.digest('hex'), item.sha256)
  }
  const root = join(cache, p.files[0].name.replace(/\.(zip|tar.gz)$/, ''))
  const { readdirSync } = await import('node:fs')
  const binary = readdirSync(root, { recursive: true, encoding: 'utf8' }).find((x) =>
    /(^|[\\/])llama-server(\.exe)?$/.test(x),
  )
  assert.ok(binary, 'Install with npm run setup:local -- --action install --cpu --small')
  const coldStart = performance.now()
  const engine = spawn(
    join(root, binary),
    [
      '-m',
      model,
      '--host',
      '127.0.0.1',
      '--port',
      '8080',
      ...(maxTokens?['--n-predict',String(maxTokens)]:[]),
      '--alias',
      'm1-pinned',
      '-ngl',
      '0',
      '-c',
      '4096',
      '--reasoning',
      'off',
      '--temp',
      '0',
    ],
    { stdio: 'ignore' },
  )
  const done = once(engine, 'exit')
  try {
    for (let i = 0; i < 120; i++) {
      assert.equal(engine.exitCode, null, 'llama.cpp stopped, check port 8080 and runtime dependencies')
      const ok = await fetch('http://127.0.0.1:8080/health', { signal: AbortSignal.timeout(1000) })
        .then((r) => r.ok)
        .catch(() => false)
      if (ok) {
        await run(Math.round(performance.now() - coldStart))
        return
      }
      await delay(500)
    }
    throw Error('llama.cpp readiness timed out')
  } finally {
    engine.kill()
    await done
  }
}

if (import.meta.main)
  if (process.argv[2] === '--live') {
    assert.ok(process.argv[3], 'Supply the setup cache directory')
    await smoke(process.argv[3])
  } else await compare(false)
