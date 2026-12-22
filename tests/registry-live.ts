import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { smoke } from './baseline.ts'
import { startGateway } from './scenarios.ts'
import { post } from './fake.ts'
import { localEndpoint } from '../src/adapter.ts'
import { Ledger } from '../src/ledger.ts'
const [cache, origin, model] = process.argv.slice(2)
assert.ok(cache && origin && model)
const connections = [
  { id: 'cpu', kind: 'local', url: 'http://127.0.0.1:8080' },
  { id: 'gpu', kind: 'local', url: localEndpoint(origin) },
]
const deployments = [
  { id: 'small', connection: 'cpu', model: 'm1-pinned', quality: 0.7, eta: 1, maxOutput: 128 },
  { id: 'large', connection: 'gpu', model, quality: 0.95, eta: 1, maxOutput: 128 },
]
await smoke(
  cache,
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'registry-live-'))
    const file = join(dir, 'models.json')
    const runs = []
    try {
      for (const list of [[deployments[0]], [deployments[1]], deployments, [...deployments].reverse()]) {
        writeFileSync(
          file,
          JSON.stringify({
            version: 1,
            connections: connections.filter((c) => list.some((m) => m.connection === c.id)),
            deployments: list,
          }),
        )
        const app = await startGateway({
          DEPLOYMENT_REGISTRY: file,
          LOCAL_ONLY: '1',
          REQUIRE_VERIFIED: '1',
          SCORE_HISTORY_DAYS: '1',
          SCORE_HISTORY_MODE: 'full',
        })
        try {
          const profiles = await (await fetch(app.url + '/router/profiles')).json()
          assert.equal(profiles.length, list.length)
          const db = new Ledger(join(app.dir, 'fixture.db'))
          try {
            const start = performance.now()
            const res = await post(app.url, {
              model: 'auto',
              messages: [
                {
                  role: 'user',
                  content: 'Return JSON with the single numeric key due. Amount due: $91',
                },
              ],
            })
            const answer = await res.json()
            const ms = Math.round(performance.now() - start)
            assert.equal(res.status, 200)
            assert.deepEqual(JSON.parse(answer.choices[0].message.content), { due: 91 })
            const id = res.headers.get('x-request-id')!
            const r = db.scores.replay(id)
            assert.ok(r?.coverage === 'full' && r.matched)
            const row = db.read(id)!
            assert.equal(row.spent, 0)
            assert.ok(row.attempts.every((a) => a.kind === 'local'))
            runs.push({
              input: list.map((m) => m.id),
              primary: profiles[r.replayed.primary].deploymentId,
              ms,
              outcomes: row.attempts.map((a) => a.outcome),
              matched: r.matched,
            })
          } finally {
            db.close()
          }
        } finally {
          await app.close()
        }
      }
      assert.equal(runs[2].primary, runs[3].primary)
      console.log(JSON.stringify({ model, runs }, null, 2))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  128,
)
