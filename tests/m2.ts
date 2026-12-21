import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import type { startGateway as launch } from './scenarios.ts'
import { provider, gate, type Reply } from './fixtures.ts'
import { bank, quickCases, supportedCount } from '../src/evaluation.ts'

export async function runM2(id: string, startGateway: typeof launch) {
  const trace: string[] = []
  const wait = gate()
  const meta = { revision: 'one', queue: id === 'E41' ? 0 : undefined }
  const good = { text: '{"due":45}' }
  const quick = quickCases.map((c) => ({ text: c.expected }))
  const slow = {
    raw: JSON.stringify({
      choices: [{ message: { content: 'OK' } }],
      timings: { prompt_ms: 1, predicted_per_second: 1 },
      usage: { completion_tokens: 2 },
    }),
  }
  const scripts: Record<string, Reply[]> = {
    E22: [...quick, ...quick.map(() => ({ text: 'bad' }))],
    E24: [],
    E25: [{ ...good, gate: wait }, good, ...quick],
    E26: [503],
    E27: bank.map(() => good),
    E41: [],
    E42: [slow],
    E43: [slow],
  }
  const local = await provider('L', scripts[id], trace, meta)
  const cloud = await provider('C', [good], trace)
  const mode = id === 'E27' ? 'full' : ['E22', 'E25', 'E26'].includes(id) ? 'quick' : 'off'
  const config: Record<string, string> = {
    LOCAL_URL: local.url,
    LOCAL_EVAL: mode,
    EVAL_IDLE_MS: '10',
    LEDGER_PATH: 'cases.db',
    EVAL_LIMIT: id === 'E26' ? '1' : String(supportedCount),
    LOCAL_QUALITY: '0.8',
  }
  if (['E26', 'E41', 'E43'].includes(id))
    Object.assign(config, {
      REMOTE_URL: cloud.url,
      REMOTE_MODEL: 'fixture',
      REMOTE_TOKEN: 'synthetic',
      REMOTE_COST: '100',
      REMOTE_ETA: '3',
      LOCAL_QUALITY: '0.95',
    })
  if (id === 'E41') config.LOCAL_ETA = '1'
  let p = await startGateway(config)
  const row = async () => (await fetch(p.url + '/router/profiles').then((r) => r.json()))[0]
  const submit = async () => {
    const reply = await fetch(p.url + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'auto',
        messages: [{ role: 'user', content: 'Write a long explanation' }],
      }),
      signal: AbortSignal.timeout(2000),
    })
    assert.equal(reply.status, 200)
    return fetch(p.url + '/router/requests/' + reply.headers.get('x-request-id')).then((r) => r.json())
  }
  const restart = async () => {
    await p.close(true)
    p = await startGateway(config, false, p.dir)
  }
  async function complete(n: number) {
    const end = Date.now() + 9000
    while (Date.now() < end) {
      const r = await row()
      if (r.counts.pass + r.counts.fail + r.counts.error === n && !r.scheduler.running) return r
      await delay(30)
    }
    throw Error(id + ' did not checkpoint ' + n + ' probes')
  }
  try {
    if (id === 'E22') {
      const first = await complete(10)
      assert.equal(first.counts.pass, 10)
      meta.revision = 'two'
      await restart()
      const other = await complete(10)
      assert.notEqual(other.fingerprint, first.fingerprint)
      assert.equal(other.counts.fail, 10)
      assert.equal(other.counts.pass, 0)
      assert.ok(other.invoice.quality < first.invoice.quality)
      assert.equal(other.cache.change, 'model-or-settings')
      assert.equal(other.cache.restored, 0)
      meta.revision = 'one'
      await restart()
      const restored = await row()
      assert.equal(restored.fingerprint, first.fingerprint)
      assert.equal(restored.cache.restored, 10)
      assert.equal(restored.counts.pass, 10)
      await delay(120)
      assert.equal((await row()).scheduler.dispatched, 0)
      assert.equal(trace.length, 20)
    } else if (id === 'E24') {
      const fp = (await row()).fingerprint
      const path = join(p.dir, 'cases.db')
      await p.close(true)
      // Simulate a crash after durable insertion with no score read or finish.
      const crash = spawnSync(process.execPath, [
        '--input-type=module',
        '-e',
        `
       import {Ledger} from './src/ledger.ts'
       const db=new Ledger(process.argv[1])
       db.reserve('event',0,0,'Balanced')
       db.record('event',1,'local','verified',3,0,20,process.argv[2],'due-v1')
       process.exit(42)
     `,
        path,
        fp,
      ])
      assert.equal(crash.status, 42)
      p = await startGateway(config, false, p.dir)
      const db = new DatabaseSync(path)
      try {
        for (let i = 0; i < 2; i++) {
          db.exec("INSERT OR IGNORE INTO attempts SELECT * FROM attempts WHERE id='event'")
          assert.equal((await row()).invoice.production, 1)
          assert.equal((await row()).due.samples, 1)
        }
      } finally {
        db.close()
      }
    } else if (id === 'E25') {
      await wait.entered
      await submit()
      await wait.closed.promise
      wait.release()
      const r = await complete(10)
      assert.deepEqual(trace.slice(0, 3), ['B', 'L', 'B'])
      assert.equal(r.counts.pass, 10)
      assert.equal(trace.length, 12)
    } else if (id === 'E26') {
      const r = await complete(1)
      assert.equal(r.counts.error, 1)
      assert.equal(r.invoice.production, 0)
      assert.equal(cloud.traffic.length, 0)
      const db = new DatabaseSync(join(p.dir, 'cases.db'))
      try {
        assert.equal(db.prepare('SELECT count(*) AS n FROM requests').get()?.n, 0)
      } finally {
        db.close()
      }
    } else if (id === 'E27') {
      const first = await complete(supportedCount)
      assert.equal(first.counts.unsupported, 15)
      assert.equal(trace.length, supportedCount)
      trace.length = 0
      await restart()
      await delay(120)
      const cached = await complete(supportedCount)
      assert.equal(cached.scheduler.dispatched, 0)
      assert.equal(cached.fingerprint, first.fingerprint)
    } else if (id === 'E41') {
      const before = await row()
      meta.queue = 90000
      const log = await submit()
      assert.equal(log.attempts[0].kind, 'cloud')
      assert.equal(log.decision.localQueueSeconds, 90)
      assert.deepEqual((await row()).due, before.due)
    } else if (id === 'E42') {
      const log = await submit()
      assert.equal(log.decision.timingSource, 'provisional')
      assert.equal((await row()).timing.rate, 1)
      assert.equal((await row()).timing.live, 1)
    } else if (id === 'E43') {
      // A previous fast-starting completion measured one generated token/s.
      const db = new DatabaseSync(join(p.dir, 'cases.db'))
      const fp = (await row()).fingerprint
      try {
        db.prepare(
          "INSERT INTO requests(id,strategy,reserved,spent,state) VALUES('previous','Balanced',0,0,'ok')",
        ).run()
        db.prepare(
          "INSERT INTO attempts(id,ordinal,kind,outcome,charge,elapsed_ms,fingerprint,measurement,recorded) VALUES('previous',1,'local','unknown',0,2001,?,?,?)",
        ).run(fp, JSON.stringify({ rate: 1, ms: 2001, promptMs: 1, outputTokens: 2 }), Date.now())
      } finally {
        db.close()
      }
      assert.equal((await submit()).attempts[0].kind, 'cloud')
    }
    return trace
  } finally {
    wait.release()
    await p.close()
    local.close()
    cloud.close()
  }
}
