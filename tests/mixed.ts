import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { listen, post } from './fake.ts'
import { event } from './m3.ts'
import { startGateway } from './scenarios.ts'
import { readFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const run = promisify(execFile)
const n = Number(process.argv[2] ?? 1000)
assert.ok(Number.isInteger(n) && n >= 100 && n % 10 === 0)
const seed = Number(process.argv[3] ?? 1)
let state = seed >>> 0
function random() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0
  return state / 4294967296
}
let active = 0,
  peak = 0,
  retries = 0
async function engine(second: boolean) {
  const server = createServer(async (req, res) => {
    if (req.url === '/v1/models') return void res.end('{"data":[{"id":"fixture","revision":"v1"}]}')
    if (req.method !== 'POST') return void res.writeHead(404).end()
    active++
    peak = Math.max(peak, active)
    res.once('close', () => active--)
    let raw = ''
    for await (const chunk of req) raw += chunk
    const input = JSON.parse(raw)
    await new Promise((resolve) => setTimeout(resolve, 1 + Math.floor(random() * 9)))
    if (!second && input.messages[0].content === 'retry') {
      retries++
      return void res.writeHead(503).end()
    }
    if (input.stream)
      return void res.end(
        event('ok') + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      )
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }))
  })
  return {
    url: await listen(server),
    close: () => {
      server.close()
      server.closeAllConnections()
    },
  }
}
const a = await engine(false),
  b = await engine(true)
const p = await startGateway({
  LOCAL_URL: a.url,
  SECONDARY_URL: b.url,
  LOCAL_ONLY: '1',
  LOCAL_COST: '1',
  SECONDARY_COST: '3',
  BUDGET: String(n * 5),
})
const ledger = new DatabaseSync(join(p.dir, 'fixture.db'), { readOnly: true })
async function rss() {
  if (process.platform === 'win32')
    return Number(
      (
        await run(
          'powershell.exe',
          ['-NoProfile', '-Command', '(Get-Process -Id ' + p.pid + ').WorkingSet64'],
          { windowsHide: true },
        )
      ).stdout.trim(),
    )
  if (process.platform === 'linux')
    return Number(/VmRSS:\s+(\d+)/.exec(readFileSync('/proc/' + p.pid + '/status', 'utf8'))?.[1]) * 1024
  return Number((await run('ps', ['-o', 'rss=', '-p', String(p.pid)])).stdout.trim()) * 1024
}
try {
  const latencies: number[] = [],
    memory: number[] = []
  for (let i = 0; i < n; i += 10) {
    const position = Math.floor(random() * 10)
    await Promise.all(
      Array.from({ length: 10 }, async (_, j) => {
        const start = performance.now()
        const r = await post(p.url, {
          model: 'auto',
          stream: j % 2 === 0,
          ...(j === 9 ? { session: 's' + i, workspace: 'load' } : {}),
          messages: [{ role: 'user', content: (j + position) % 10 < 2 ? 'retry' : 'plain' }],
        })
        if (!r.ok)
          console.error(
            i,
            j,
            r.status,
            await r.text(),
            await fetch(p.url + '/router/requests/' + r.headers.get('x-request-id')).then((x) =>
              x.json(),
            ),
            p.logs(),
          )
        assert.equal(r.status, 200)
        if (j % 2 === 0) assert.match(await r.text(), /\[DONE\]/)
        else assert.equal((await r.json()).choices[0].message.content, 'ok')
        latencies.push(performance.now() - start)
      }),
    )
    assert.equal(
      ledger.prepare("SELECT count(*) n FROM requests WHERE state!='ok' OR spent IS NULL").get()?.n,
      0,
    )
    assert.equal(
      (await fetch(p.url + '/router/profiles').then((r) => r.json()))[0].scheduler.foreground,
      0,
    )
    if ((i + 10) % (n / 5) === 0) memory.push(await rss())
  }
  assert.equal(retries, n / 5)
  assert.equal(ledger.prepare('SELECT sum(spent) n FROM requests').get()?.n, n + 3 * retries)
  assert.equal(active, 0)
  latencies.sort((a, b) => a - b)
  console.log(
    JSON.stringify({
      seed,
      requests: n,
      concurrency: 10,
      peak,
      retries,
      p50Ms: latencies[n / 2],
      p95Ms: latencies[Math.ceil(n * 0.95) - 1],
      rssMiB: memory.map((x) => Math.round(x / 1048576)),
      outstanding: 0,
    }),
  )
} finally {
  ledger.close()
  await p.close()
  a.close()
  b.close()
}
