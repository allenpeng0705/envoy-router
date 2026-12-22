import { gate, provider } from './fixtures.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Ledger } from '../src/ledger.ts'
import { gateway } from '../src/router.ts'
import { parseRegistry } from '../src/registry.ts'
import { analyze, plan } from '../src/plan.ts'
import { listen, post } from './fake.ts'
import { startGateway } from './scenarios.ts'
const local = { id: 'engine', kind: 'local', url: 'http://127.0.0.1:8000', resourceGroup: 'gpu' }
const cloud = {
  id: 'remote',
  kind: 'cloud',
  url: 'https://example.org',
  account: 'TEAM',
  quotaGroup: 'included',
}
const a = { id: 'a', connection: 'engine', model: 'small' }
const b = { id: 'b', connection: 'remote', model: 'large' }
const env = {
  ENVOY_REMOTE_TEAM_TOKEN: 'secret-token',
  ENVOY_CLIENT_TOKEN: 'sentinel',
  ALLOW_PRIVATE_HTTPS: '1',
  REMOTE_BILLING: 'subscription',
  LEDGER_PATH: 'fixture.db',
}
const config = (connections: unknown[], deployments: unknown[]) =>
  JSON.stringify({ version: 1, connections, deployments })
test('M9.1 a registry separates engine, account, failure and quota identity', () => {
  const c = { ...cloud, id: 'second', account: 'OTHER', quotaGroup: 'other' }
  const raw = config([local, cloud, c], [a, b, { ...b, id: 'third', connection: 'second' }])
  const r = parseRegistry(raw, { ...env, ENVOY_REMOTE_OTHER_TOKEN: 'other-secret' })
  assert.deepEqual(
    r.models.map((m) => m.deploymentId),
    ['a', 'b', 'third'],
  )
  assert.equal(r.models[0].resourceGroup, 'gpu')
  assert.equal(r.models[1].failureDomain, r.models[2].failureDomain)
  assert.notEqual(r.models[1].connectionId, r.models[2].connectionId)
  assert.deepEqual([...r.connections.values()].map((v) => v.group).sort(), ['included', 'other'])
  assert.doesNotMatch(JSON.stringify(r.models), /secret|sentinel/)
  assert.deepEqual(
    parseRegistry(raw, { LOCAL_ONLY: '1' }).models.map((m) => m.deploymentId),
    ['a'],
  )
  assert.throws(() => parseRegistry(raw, { ...env, ENVOY_REMOTE_OTHER_TOKEN: 'secret-token' }))
  for (const field of Object.keys(env))
    assert.throws(() => parseRegistry(config([cloud], [b]), { ...env, [field]: '' }))
})
test('M9.1 registry rejects duplicate IDs, aliases, invalid bindings and unapproved targets', () => {
  for (const raw of [
    config([local, local], [a]),
    config([local], [a, a]),
    config([local], [a, { ...a, id: 'alias' }]),
    config(
      [local, { ...local, id: 'same', url: local.url + '/' }],
      [a, { ...a, id: 'other', connection: 'same' }],
    ),
    config([local], [b]),
    config([local], [{ ...a, context: -1 }]),
    config([local], [{ ...a, model: 'abc:cloud' }]),
    config([{ ...local, url: 'http://example.org' }], [a]),
    config([{ ...cloud, token: 'raw-secret' }], [b]),
    config([cloud], [{ ...b, cost: 7 }]),
    config([cloud], [{ ...b, model: ' large ' }]),
    config([local], []),
    config([local], [{ ...a, quality: 2 }]),
    config([local], [{ ...a, id: 'bad id' }]),
    config(
      [local],
      Array.from({ length: 65 }, (_, i) => ({ ...a, id: 'm' + i, model: String(i) })),
    ),
  ])
    assert.throws(() => parseRegistry(raw, env), /registry/i)
})
test('M9.1 stable selection under registry reordering with 1 through 64 targets', () => {
  const q = analyze([{ role: 'user', content: 'Hello' }])
  for (const n of [1, 2, 4, 16, 64]) {
    const deployments = Array.from({ length: n }, (_, i) => ({
      ...a,
      id: 'd' + i,
      model: 'm' + i,
      eta: 1,
    }))
    const pick = () =>
      plan(parseRegistry(config([local], deployments), {}).models, q, {})!.first.deploymentId
    const expected = pick()
    deployments.reverse()
    assert.equal(pick(), expected)
  }
})
test('M9.1 CLI discovers three explicit models once, excludes unlisted models and rotates local probes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'registry-test-'))
  let catalogs = 0
  const traces: string[] = []
  const engine = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, undefined)
    if (req.url === '/v1/models') {
      catalogs++
      res.end(
        JSON.stringify({
          data: ['a', 'b', 'c', 'unlisted'].map((id) => ({ id, context_length: 8192, revision: 'r1' })),
        }),
      )
      return
    }
    if (req.url !== '/v1/chat/completions') {
      res.writeHead(404).end()
      return
    }
    let body = ''
    for await (const part of req) body += part
    traces.push(JSON.parse(body).model)
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }))
  })
  const url = await listen(engine),
    file = join(dir, 'registry.json')
  const items = ['c', 'a', 'b'].map((id) => ({
    id,
    connection: 'engine',
    model: id,
    context: 4096,
    eta: id === 'b' ? 0.1 : 3,
  }))
  writeFileSync(file, config([{ ...local, url }, cloud], [...items, { ...b, id: 'remote-model' }]))
  try {
    const app = await startGateway({
      DEPLOYMENT_REGISTRY: file,
      LOCAL_ONLY: '1',
      LOCAL_EVAL: 'full',
      EVAL_IDLE_MS: '25',
      EVAL_LIMIT: '3',
    })
    try {
      const profiles = await (await fetch(app.url + '/router/profiles')).json()
      assert.deepEqual(
        profiles.map((m: any) => m.deploymentId),
        ['a', 'b', 'c'],
      )
      assert.ok(profiles.every((m: any) => m.context === 4096 && m.connectionId === 'engine'))
      assert.equal(new Set(profiles.map((m: any) => m.fingerprint)).size, 3)
      assert.equal(catalogs, 1)
      for (let i = 0; i < 100 && traces.length < 3; i++) await delay(20)
      assert.deepEqual(traces, ['a', 'b', 'c'])
      assert.equal((await post(app.url)).status, 200)
      assert.deepEqual(traces, ['a', 'b', 'c', 'b'])
    } finally {
      await app.close()
    }
  } finally {
    engine.close()
    engine.closeAllConnections()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('M9.1 included-only CLI authenticates without a primary account and separates revisions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'included-'))
  try {
    const file = join(dir, 'registry.json')
    const run = async (revision: string) => {
      writeFileSync(
        file,
        config(
          [cloud],
          [
            { ...b, revision },
            { ...b, id: 'alt', model: 'other' },
          ],
        ),
      )
      const app = await startGateway({ ...env, DEPLOYMENT_REGISTRY: file })
      try {
        assert.equal((await fetch(app.url + '/router/profiles')).status, 401)
        const r = await fetch(app.url + '/router/profiles', {
          headers: { authorization: 'Bearer sentinel' },
        })
        assert.equal(r.status, 200)
        const rows = await r.json()
        assert.doesNotMatch(JSON.stringify(rows) + app.logs(), /secret-token|sentinel|example[.]org/)
        assert.deepEqual(
          rows.map((m: any) => m.deploymentId),
          ['alt', 'b'],
        )
        return rows.map((m: any) => m.fingerprint)
      } finally {
        await app.close()
      }
    }
    const first = await run('revision1'),
      second = await run('revision2')
    assert.equal(first[0], second[0])
    assert.notEqual(first[1], second[1])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('M9.1 multiple models draw from the same included allowance and do not cross credentials', async () => {
  const cfg = config(
    [cloud, { ...cloud, id: 'other', account: 'OTHER', quotaGroup: 'other' }],
    [
      { ...b, eta: 0.1 },
      { ...b, id: 'alt', model: 'small', eta: 0.2 },
      { ...b, id: 'third', connection: 'other', eta: 0.4 },
    ],
  )
  const { models, connections } = parseRegistry(cfg, { ...env, ENVOY_REMOTE_OTHER_TOKEN: 'other-token' })
  const calls: string[] = []
  const server = gateway('', '', {
    ledger: new Ledger(),
    models,
    connections,
    policy: { subscriptionLimit: 1 },
    cloudFetch: async (url, init) => {
      assert.equal(String(url), 'https://example.org/v1/chat/completions')
      calls.push(new Headers(init?.headers).get('authorization')!)
      return Response.json({ choices: [{ message: { role: 'assistant', content: 'ok' } }] })
    },
  })
  const url = await listen(server)
  try {
    for (const status of [200, 200, 429]) assert.equal((await post(url)).status, status)
    assert.deepEqual(calls, ['Bearer secret-token', 'Bearer other-token'])
  } finally {
    server.close()
    server.closeAllConnections()
  }
})

test('M9.1 retry checks the current deployment identity before dispatch', async () => {
  for (const replace of [false, true]) {
    const g = gate(),
      engine = await provider('L', [{ text: '{"due":1}', gate: g }], [])
    const { models, connections } = parseRegistry(
      config(
        [{ ...local, url: engine.url }, cloud],
        [
          { ...a, eta: 0.1 },
          { ...b, eta: 2 },
        ],
      ),
      env,
    )
    let calls = 0
    const server = gateway('', '', {
      ledger: new Ledger(),
      models,
      connections,
      policy: { subscriptionLimit: 1 },
      cloudFetch: async () => {
        calls++
        return Response.json({ choices: [{ message: { role: 'assistant', content: '{"due":45}' } }] })
      },
    })
    const url = await listen(server)
    try {
      const request = post(url, {
        model: 'auto',
        messages: [
          { role: 'user', content: 'Return JSON with the single numeric key due. Amount due: 45' },
        ],
      })
      await Promise.race([g.entered, request.then(() => assert.fail('local should run first'))])
      if (replace) models[1] = { ...models[1], deploymentId: 'replacement' }
      g.release()
      assert.equal((await request).status, replace ? 502 : 200)
      assert.equal(calls, replace ? 0 : 1)
    } finally {
      g.release()
      server.close()
      server.closeAllConnections()
      engine.close()
    }
  }
})
