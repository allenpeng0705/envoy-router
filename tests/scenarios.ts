import { execFileSync } from 'node:child_process'
import { digest } from '../src/evolution.ts'
import { writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { gate, provider, required, verifyTrace, type Reply } from './fixtures.ts'

export function catalog(lines: string[]) {
  const entries = new Map<string, { stage: string; calls: string }>()
  for (const line of required(lines)) {
    const fields = line.split(',')
    const [id, stage, , , calls] = fields
    assert.ok(fields.length === 6 && fields.every(Boolean) && /^E\d{2}$/.test(id) && !entries.has(id))
    assert.match(stage, /^M[1-4]$/)
    assert.match(calls, /^(-|ANY1|MIX|B|[LCS](\*[1-9]\d?)?(>[LCS](\*[1-9]\d?)?)*)$/)
    entries.set(id, { stage, calls })
  }
  return entries
}
const index = catalog(readFileSync('tests/scenarios.csv', 'utf8').trim().split(/\r?\n/).slice(1))
type Fixture = {
  stage: string
  local?: Reply[]
  cloud?: Reply[]
  policy?: Record<string, string>
  strategy?: string
  outcomes?: string[]
  prompt: string
  status: number
  answer?: string
  units: number
  error?: string
}
const invoice = 'Return JSON with the single numeric key due. Subtotal: $42 Amount due: $45'
const good = { text: '{"due":45}', units: 3 }
const wrong = { text: '{"due":42}', units: 2 }
const bad = { text: 'invalid', units: 2 }
const remote = { stage: 'M1', cloud: [good], prompt: invoice, status: 200, answer: good.text, units: 3 }
const timing = {
  LOCAL_ETA: '43200',
  REMOTE_ETA: '180',
  LOCAL_QUALITY: '0.96',
  REMOTE_QUALITY: '0.96',
  LOCAL_SAMPLES: '30',
}
const retry = { ...remote, local: [bad], units: 5, outcomes: ['invalid', 'verified'] }
export const fixtures: Record<string, Fixture> = {
  E01: {
    stage: 'M1',
    prompt: 'Extract the amount due: 45',
    status: 503,
    error: 'Set LOCAL_URL',
    units: 0,
  },
  E02: {
    stage: 'M1',
    local: [{ text: '45', units: 7 }],
    prompt: 'Extract the amount due: 45',
    status: 200,
    answer: '45',
    units: 7,
  },
  E03: { ...remote, outcomes: ['verified'] },
  E04: { ...remote, local: [good] },
  E13: {
    ...remote,
    local: [good],
    policy: { DEADLINE: '100', LOCAL_ETA: '15', REMOTE_ETA: '80' },
    outcomes: ['timeout', 'verified'],
  },
  E14: { stage: 'M1', local: [good], cloud: [good], prompt: invoice, status: 0, units: 0 },
  E15: {
    stage: 'M1',
    local: [good],
    prompt: invoice,
    status: 504,
    units: 0,
    policy: { DEADLINE: '60' },
    outcomes: ['timeout'],
  },
  E17: { ...remote, policy: { BUDGET: '100000' } },
  E19: { ...remote, cloud: undefined, local: [good] },
  E20: { ...remote, local: [good], policy: { LOCAL_ONLY: '1' }, prompt: 'private-marker' },
  E40: {
    ...remote,
    local: [good],
    policy: { LOCAL_ETA: '30', REMOTE_ETA: '180', DEADLINE: '240' },
    outcomes: ['timeout', 'verified'],
  },
  E05: {
    ...remote,
    local: [good],
    policy: { LOCAL_QUALITY: '0.96', LOCAL_SAMPLES: '30' },
    strategy: 'Economy',
  },
  E06: {
    ...remote,
    local: [bad],
    prompt: 'Extract JSON. Amount due: 4 Amount due: 45',
    strategy: 'Quality',
  },
  E07: { ...remote, local: [good], strategy: 'Balanced' },
  E08: retry,
  E09: { ...retry, local: [wrong] },
  E10: {
    stage: 'M1',
    local: [wrong],
    prompt: 'Extract JSON',
    status: 200,
    answer: wrong.text,
    units: 2,
    outcomes: ['unknown'],
  },
  E11: {
    stage: 'M1',
    local: [bad],
    cloud: [good],
    policy: { LOCAL_ONLY: '1' },
    prompt: invoice,
    status: 502,
    units: 2,
  },
  E12: {
    stage: 'M1',
    local: [bad],
    cloud: [wrong],
    prompt: invoice,
    status: 502,
    units: 4,
    outcomes: ['invalid', 'invalid'],
  },
  E16: {
    stage: 'M1',
    cloud: [good],
    policy: { REMOTE_COST: '', BUDGET: '1000' },
    prompt: invoice,
    status: 503,
    units: 0,
  },
  E18: {
    ...remote,
    local: [bad],
    policy: { LOCAL_CONTEXT: '8192', REMOTE_CONTEXT: '128000' },
    prompt: 'a'.repeat(10000),
  },
  E23: {
    stage: 'M2',
    local: [...Array(18).fill(good), wrong, wrong],
    prompt: invoice,
    status: 200,
    units: 58,
    policy: { LOCAL_REVISION: 'fixture-1', LOCAL_QUALITY: '0.8' },
  },
  E21: { ...remote, local: [bad], policy: { BUDGET: '100000', LOCAL_COST: '20000' } },
  E36: { ...remote, local: [good], policy: timing },
  E37: { ...remote, local: [good], policy: { ...timing, BACKGROUND: '1', DEADLINE: '50400' } },
  E38: {
    stage: 'M1',
    local: [good],
    prompt: invoice,
    status: 504,
    units: 0,
    policy: { LOCAL_ETA: '43200', DEADLINE: '240' },
  },
  E39: { ...remote, local: [bad], policy: { LOCAL_ETA: '90', REMOTE_ETA: '180', DEADLINE: '240' } },
}
const m4Ids = ['E32', 'E33', 'E34', 'E35']
for (const id of m4Ids) fixtures[id] = { stage: 'M4', status: 200, prompt: 'synthetic', units: 0 }
const m3Ids = ['E28', 'E29', 'E30', 'E31']
for (const id of m3Ids) fixtures[id] = { stage: 'M3', status: 200, prompt: 'synthetic', units: 0 }
const m2Ids = ['E22', 'E24', 'E25', 'E26', 'E27', 'E41', 'E42', 'E43']
for (const id of m2Ids) fixtures[id] = { stage: 'M2', status: 200, prompt: 'synthetic', units: 0 }
export const active = [
  ...m4Ids,
  ...m3Ids,
  ...m2Ids,
  'E23',
  'E04',
  'E13',
  'E14',
  'E15',
  'E17',
  'E19',
  'E20',
  'E40',
  'E01',
  'E02',
  'E03',
  'E05',
  'E06',
  'E07',
  'E08',
  'E09',
  'E10',
  'E11',
  'E12',
  'E16',
  'E18',
  'E21',
  'E36',
  'E37',
  'E38',
  'E39',
]
export function checkIndex(
  entries: ReturnType<typeof catalog>,
  cases: Record<string, Fixture>,
  ids: string[],
) {
  assert.deepEqual(Object.keys(cases).sort(), [...required(ids)].sort())
  for (const id of ids) assert.equal(entries.get(id)?.stage, cases[id].stage)
}
checkIndex(index, fixtures, active)
for (const [id, item] of index)
  if (['M1', 'M2', 'M3', 'M4'].includes(item.stage))
    assert.ok(active.includes(id), 'Missing active case ' + id)

export async function startGateway(config: Record<string, string>, clock = false, existing?: string) {
  const dir = existing ?? mkdtempSync(join(tmpdir(), 'envoy-case-'))
  const child = spawn(
    process.execPath,
    [
      '--import',
      pathToFileURL(resolve('tests/offline.ts')).href,
      ...(clock ? ['--import', pathToFileURL(resolve('tests/clock.ts')).href] : []),
      resolve('src/server.ts'),
    ],
    {
      cwd: dir,
      env: {
        SystemRoot: process.env.SystemRoot,
        PORT: '0',
        AUTO_DISCOVER: '0',
        LOCAL_EVAL: 'off',
        LEDGER_PATH: 'fixture.db',
        ...config,
      },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    },
  )
  let logs = ''
  child.stderr!.on('data', (data) => {
    logs += data
  })
  const exit = once(child, 'exit')
  async function close(keep = false) {
    child.kill('SIGKILL')
    await exit
    if (!keep) rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
  try {
    const [line] = await once(child.stdout!, 'data', { signal: AbortSignal.timeout(5000) })
    const url = String(line).trim()
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/)
    child.stdout!.on('data', (data) => {
      logs += data
    })
    async function advance(ms: number) {
      const ack = once(child, 'message', { signal: AbortSignal.timeout(2000) })
      child.send(ms)
      await ack
    }
    return { url, dir, pid: child.pid!, close, advance, logs: () => logs }
  } catch (e) {
    await close()
    throw e
  }
}

export async function replay(id: string) {
  if (m4Ids.includes(id)) {
    const { runM4 } = await import('./m4.ts')
    const trace = await runM4(id)
    verifyTrace(index.get(id)!.calls, trace, 0, 0)
    return { id, trace, verdict: 'passed' }
  }
  if (m3Ids.includes(id)) {
    const { runM3 } = await import('./m3.ts')
    const trace = await runM3(id, startGateway)
    verifyTrace(index.get(id)!.calls, trace, 0, 0)
    return { id, trace, verdict: 'passed' }
  }
  if (m2Ids.includes(id)) {
    const { runM2 } = await import('./m2.ts')
    const trace = await runM2(id, startGateway)
    verifyTrace(index.get(id)!.calls, trace, 0, 0)
    return { id, trace, verdict: 'passed' }
  }
  const f = fixtures[id]
  assert.ok(f, 'missing fixture')
  const trace: string[] = []
  const wait = gate()
  const meta: { gate?: ReturnType<typeof gate>; bad?: boolean } = {
    gate: id === 'E04' ? wait : undefined,
  }
  const stall = ['E13', 'E14', 'E15', 'E40'].includes(id)
  const local = await provider('L', stall ? [{ ...good, gate: wait }] : (f.local ?? []), trace, meta)
  const cloud = await provider('C', id === 'E17' ? [{ ...good, gate: wait }] : (f.cloud ?? []), trace)
  try {
    const config = {
      LEDGER_PATH: 'test.db',
      REMOTE_COST: '100000',
      ...f.policy,
      ...(f.local ? { LOCAL_URL: local.url, LOCAL_MODEL: id === 'E19' ? '' : 'fixture' } : {}),
      ...(f.cloud ? { REMOTE_URL: cloud.url, REMOTE_MODEL: 'fixture', REMOTE_TOKEN: 'synthetic' } : {}),
    }
    const catalogDir = id === 'E19' ? mkdtempSync(join(tmpdir(), 'envoy-catalog-')) : undefined
    if (catalogDir) {
      writeFileSync(
        join(catalogDir, 'models.json'),
        JSON.stringify({
          version: 7,
          entries: [
            {
              origin: 'local',
              model: 'fixture',
              context: 4096,
              source: 'https://example.org/fixture',
              asOf: '2026-01-01',
            },
          ],
        }),
      )
      Object.assign(config, { CATALOG_FILE: 'models.json' })
    }
    let p = await startGateway(config, stall, catalogDir)
    try {
      if (id === 'E19') {
        assert.ok((await fetch(p.url + '/health').then((r) => r.json())).configured)
        assert.equal((await fetch(p.url + '/router/profiles').then((r) => r.json()))[0].context, 4096)
        writeFileSync(join(p.dir, 'models.json'), '{malformed')
        meta.bad = true
        await p.close(true)
        p = await startGateway(config, false, p.dir)
        const recovered = (await fetch(p.url + '/router/profiles').then((r) => r.json()))[0]
        assert.equal(recovered.catalog.version, 7)
        assert.equal(recovered.context, 4096)
        assert.equal(local.traffic.filter((x) => x === '/v1/models').length, 2)
      }
      const cancel = new AbortController()
      const bounded = (promise: Promise<void>) =>
        Promise.race([
          promise,
          new Promise<void>((_, reject) => {
            setTimeout(() => reject(Error('request barrier timed out')), 2500).unref()
          }),
        ])
      const send = () =>
        fetch(p.url + '/v1/chat/completions', {
          method: 'POST',
          signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(5000)]),
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: f.prompt }] }),
        })
      if (id === 'E23') {
        for (let i = 0; i < 20; i++) {
          const r = await send()
          assert.equal(r.status, i < 18 ? 200 : 502)
          await r.arrayBuffer()
        }
        await p.close(true)
        p = await startGateway(config, false, p.dir)
        const profile = await fetch(p.url + '/router/profiles').then((r) => r.json())
        assert.deepEqual(profile[0].due, { quality: 0.88, samples: 20 })
      } else {
        const request = send()
        if (stall || id === 'E17' || id === 'E04') await bounded(wait.entered)
        if (id === 'E17') {
          assert.equal((await send()).status, 429)
          wait.release()
        }
        if (id === 'E14') {
          cancel.abort()
          await assert.rejects(request)
          await bounded(wait.closed.promise)
        } else {
          if (stall) {
            const duration = id === 'E13' ? 20000 : 60000
            await p.advance(duration - 1)
            assert.deepEqual(trace, ['L'])
            await p.advance(1)
            await bounded(wait.closed.promise)
          }
          const res = await request
          const body = await res.json()
          assert.equal(res.status, f.status)
          if (f.answer !== undefined) assert.equal(body.choices[0].message.content, f.answer)
          if (f.error) assert.ok(body.error.message.includes(f.error))
          if (f.outcomes || f.strategy) {
            const log = await fetch(p.url + '/router/requests/' + res.headers.get('x-request-id')).then(
              (r) => r.json(),
            )
            if (log.attempts.length === 2) assert.equal(log.decision.fallback, 'Quality')
            if (id === 'E07') assert.equal(log.decision.expectedMicrodollars, 30000)
            if (f.outcomes)
              assert.deepEqual(
                log.attempts.map((a: { outcome: string }) => a.outcome),
                f.outcomes,
              )
            if (f.strategy) assert.equal(log.strategy, f.strategy)
            assert.equal(
              log.spent,
              trace.reduce((n, k) => n + (k === 'C' ? 100000 : Number(f.policy?.LOCAL_COST ?? 0)), 0),
            )
          }
        }
      }
      if (id === 'E20') {
        const db = Buffer.concat(
          ['test.db', 'test.db-wal']
            .map((name) => join(p.dir, name))
            .filter((path) => existsSync(path))
            .map((path) => readFileSync(path)),
        )
        for (const marker of ['private-marker', 'synthetic']) assert.ok(!db.includes(marker))
      }
      if (!f.cloud || f.policy?.LOCAL_ONLY) assert.equal(cloud.traffic.length, 0)
      const units = local.units() + cloud.units()
      verifyTrace(index.get(id)!.calls, trace, f.units, units, p.logs())
      return { id, trace, units, status: f.status, verdict: 'passed' }
    } finally {
      await p.close()
    }
  } finally {
    wait.release()
    local.close()
    cloud.close()
  }
}

if (import.meta.main) {
  let revision = process.env.GITHUB_SHA ?? 'working-tree'
  if (revision === 'working-tree')
    try {
      revision = execFileSync('git', ['rev-parse', 'HEAD'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
    } catch {}
  const harness = digest(
    ['scenarios', 'fixtures', 'm2', 'm3', 'm4', 'clock', 'policy-fixture'].map((name) =>
      readFileSync('tests/' + name + '.ts', 'utf8'),
    ),
  )
  for (const [id, { stage, calls }] of index) {
    const started = performance.now()
    const emit = (result: Record<string, unknown>) =>
      console.log(
        JSON.stringify({
          stage,
          id,
          revision,
          seed: 0,
          fixtureHash: digest([harness, id, calls, fixtures[id]]),
          expectedTrace: calls,
          elapsedMs: Math.round(performance.now() - started),
          reason: null,
          status: null,
          units: null,
          ...result,
        }),
      )
    if (!active.includes(id)) {
      emit({ verdict: 'pending' })
      continue
    }
    try {
      emit(await replay(id))
    } catch (error) {
      console.error(error)
      emit({ verdict: 'failed', reason: error instanceof Error ? error.name : 'failure' })
      process.exitCode = 1
    }
  }
}
