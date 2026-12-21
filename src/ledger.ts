import { Learning } from './learning.ts'
import { DatabaseSync } from 'node:sqlite'
import type { Strategy, Outcome } from './plan.ts'

// Monetary values are integer microdollars. Running requests retain their
// maximum liability, even if the process exits before returning a response.
export type Measurement = {
  plannedFallback?: string
  routeMs?: number
  shortFamily?: string
  ms: number
  rate?: number
  promptMs?: number
  loadMs?: number
  outputTokens?: number
  queueMs?: number
}
export type Probe = Measurement & {
  id: string
  outcome: string
  phase?: string
  freeRamMiB?: number
  updated?: number
}
export class Ledger {
  readonly learning: Learning
  private db: DatabaseSync
  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path)
    try {
      this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000')
      // Keep durable commits while avoiding a create/flush/delete journal
      // cycle on the HTTP thread for every attempt and settlement.
      if (path !== ':memory:') this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL')
      Ledger.migrate(this.db)
      this.learning = new Learning(this.db)
    } catch (e) {
      this.db.close()
      throw e
    }
  }
  static migrate(db: DatabaseSync) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const version = db.prepare('PRAGMA user_version').get()!.user_version
      if (version === 0)
        db.exec(`
        CREATE TABLE requests(
          id TEXT PRIMARY KEY, strategy TEXT NOT NULL,
          reserved INTEGER NOT NULL CHECK(reserved>=0),
          spent INTEGER CHECK(spent>=0 AND spent<=reserved),
          state TEXT NOT NULL DEFAULT 'running'
        ) STRICT;
        CREATE TABLE attempts(
          id TEXT REFERENCES requests(id), ordinal INTEGER CHECK(ordinal IN (1,2)),
          kind TEXT NOT NULL, outcome TEXT NOT NULL, units INTEGER CHECK(units>=0),
          charge INTEGER CHECK(charge>=0), elapsed_ms INTEGER CHECK(elapsed_ms>=0),
          PRIMARY KEY(id,ordinal), UNIQUE(id,kind)
        ) STRICT;
        `)
      else if (
        version !== 1 &&
        version !== 2 &&
        version !== 3 &&
        version !== 4 &&
        version !== 5 &&
        version !== 6 &&
        version !== 7 &&
        version !== 8 &&
        version !== 9
      )
        throw Error('Unsupported ledger version')
      if (version === 0 || version === 1)
        db.exec(`
        CREATE TABLE snapshots(origin TEXT PRIMARY KEY,model TEXT NOT NULL,context INTEGER,updated INTEGER NOT NULL) STRICT;
        PRAGMA user_version=2;`)
      if (Number(version) < 3)
        db.exec(`
        ALTER TABLE attempts ADD COLUMN fingerprint TEXT;
        ALTER TABLE attempts ADD COLUMN bucket TEXT;
        CREATE INDEX attempts_score ON attempts(fingerprint,bucket,outcome);
        PRAGMA user_version=3;`)
      if (Number(version) < 4)
        db.exec('ALTER TABLE requests ADD COLUMN decision TEXT; PRAGMA user_version=4;')
      if (Number(version) < 5)
        db.exec(`
        CREATE TABLE probes(
          fingerprint TEXT NOT NULL,suite TEXT NOT NULL,digest TEXT NOT NULL,
          result TEXT NOT NULL,updated INTEGER NOT NULL,
          PRIMARY KEY(fingerprint,suite,digest)
        ) STRICT;
        ALTER TABLE attempts ADD COLUMN measurement TEXT;
        ALTER TABLE attempts ADD COLUMN recorded INTEGER;
        PRAGMA user_version=5;`)
      if (Number(version) < 6)
        db.exec(`
        CREATE TABLE attempts_new(
          id TEXT REFERENCES requests(id), ordinal INTEGER CHECK(ordinal IN (1,2)),
          kind TEXT NOT NULL, outcome TEXT NOT NULL, units INTEGER CHECK(units>=0),
          charge INTEGER CHECK(charge>=0), elapsed_ms INTEGER CHECK(elapsed_ms>=0),
          fingerprint TEXT,bucket TEXT,measurement TEXT,recorded INTEGER,
          PRIMARY KEY(id,ordinal)
        ) STRICT;
        INSERT INTO attempts_new SELECT * FROM attempts;
        DROP TABLE attempts;
        ALTER TABLE attempts_new RENAME TO attempts;
        CREATE INDEX attempts_score ON attempts(fingerprint,bucket,outcome);
        CREATE INDEX attempts_recent ON attempts(fingerprint,recorded DESC);
        CREATE TABLE sessions(scope TEXT PRIMARY KEY, digest TEXT NOT NULL, n INTEGER NOT NULL,
          affinity TEXT NOT NULL, restricted INTEGER NOT NULL) STRICT;
        PRAGMA user_version=6;`)
      if (Number(version) < 7)
        db.exec(`
      CREATE TABLE policies(version TEXT PRIMARY KEY, parameters TEXT NOT NULL,report TEXT NOT NULL,
        active INTEGER NOT NULL CHECK(active IN (0,1)),recent TEXT NOT NULL DEFAULT '',
        previous TEXT NOT NULL DEFAULT 'baseline') STRICT;
      CREATE UNIQUE INDEX active_policy ON policies(active) WHERE active=1;
      PRAGMA user_version=7;`)
      if (Number(version) < 8)
        db.exec(`
      CREATE TABLE IF NOT EXISTS deployment_keys(
        endpoint TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, hardware TEXT NOT NULL, model_key TEXT NOT NULL
      ) STRICT;
      PRAGMA user_version=8;`)
      if (Number(version) < 9)
        db.exec(`
        DROP INDEX IF EXISTS active_policy;
        CREATE UNIQUE INDEX active_policy ON policies(coalesce(json_extract(parameters,'$.template'),'invoice-v1')) WHERE active=1;
        PRAGMA user_version=9;`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  restrictSession(scope: string) {
    this.db.prepare('UPDATE sessions SET restricted=1 WHERE scope=?').run(scope)
  }
  session(scope: string) {
    return this.db.prepare('SELECT digest,n,affinity,restricted FROM sessions WHERE scope=?').get(scope)
  }
  commitSession(
    scope: string,
    digest: string,
    n: number,
    affinity: string,
    restricted: boolean,
    previous: string | null,
  ) {
    const row = this.db
      .prepare(
        `INSERT INTO sessions VALUES(?,?,?,?,?)
      ON CONFLICT(scope) DO UPDATE SET digest=excluded.digest,n=excluded.n,affinity=excluded.affinity,
        restricted=max(sessions.restricted,excluded.restricted) WHERE sessions.digest=?`,
      )
      .run(scope, digest, n, affinity, Number(restricted), previous)
    if (!row.changes) throw Error('Stale session')
  }
  remaining(limit: number) {
    const row = this.db
      .prepare('SELECT coalesce(sum(coalesce(spent,reserved)),0) AS used FROM requests')
      .get()
    return Math.max(0, limit - Number(row!.used))
  }
  reserve(
    id: string,
    amount: number,
    limit: number | undefined,
    strategy: Strategy,
    decision?: Record<string, unknown>,
    subscriptionLimit?: number,
  ) {
    if (!Number.isSafeInteger(amount) || amount < 0) throw Error('Invalid reservation')
    const day = subscriptionLimit === undefined ? null : new Date().toISOString().slice(0, 10)
    const result = this.db
      .prepare(
        `INSERT INTO requests(id,strategy,reserved,decision)
      SELECT ?,?,?,? WHERE (?=0 OR ? IS NULL OR
      (SELECT coalesce(sum(coalesce(spent,reserved)),0) FROM requests)<=? - ?)
      AND (? IS NULL OR (SELECT count(*) FROM requests r WHERE json_extract(r.decision,'$.subscriptionDay')=?
        AND (r.state='running' OR EXISTS(SELECT 1 FROM attempts a WHERE a.id=r.id AND a.kind='cloud')))< ?)`,
      )
      .run(
        id,
        strategy,
        amount,
        JSON.stringify({ ...decision, ...(day ? { subscriptionDay: day } : {}) }),
        amount,
        limit ?? null,
        limit ?? null,
        amount,
        day,
        day,
        subscriptionLimit ?? null,
      )
    return result.changes === 1
  }
  record(
    id: string,
    ordinal: number,
    kind: 'local' | 'cloud',
    outcome: Outcome,
    units: number | null,
    charge: number,
    elapsed = 0,
    fingerprint: string | null = null,
    bucket: string | null = null,
    measurement?: Measurement,
  ) {
    this.db
      .prepare('INSERT INTO attempts VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(
        id,
        ordinal,
        kind,
        outcome,
        units,
        charge,
        elapsed,
        fingerprint,
        bucket,
        measurement ? JSON.stringify(measurement) : null,
        Date.now(),
      )
  }
  settle(
    id: string,
    spent: number,
    state: 'ok' | 'failed' | 'cancelled',
    version: string,
    outcome: Outcome,
  ) {
    if (version === 'baseline' || state === 'cancelled') return this.finish(id, spent, state)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const changed = this.finish(id, spent, state)
      if (changed) this.learning.observe(version, outcome)
      this.db.exec('COMMIT')
      return changed
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  finish(id: string, spent: number, state: 'ok' | 'failed' | 'cancelled') {
    return (
      this.db
        .prepare("UPDATE requests SET spent=?,state=? WHERE id=? AND state='running'")
        .run(spent, state, id).changes === 1
    )
  }
  read(id: string) {
    const row = this.db.prepare('SELECT * FROM requests WHERE id=?').get(id)
    if (!row) return undefined
    const attempts = this.db.prepare('SELECT * FROM attempts WHERE id=? ORDER BY ordinal').all(id)
    return {
      id,
      strategy: row.strategy,
      decision: JSON.parse(String(row.decision ?? '{}')),
      state: row.state,
      spent: row.spent,
      reserved: row.reserved,
      attempts,
    }
  }
  // Derive scores from immutable unique attempts. There is no separately
  // updated counter to lose or double-apply on restart.
  score(fingerprint: string, bucket: string, prior: number, since = 0) {
    const { samples, passes } = this.evidence(fingerprint, bucket, since)
    return { quality: (5 * prior + passes) / (5 + samples), samples }
  }
  bindDeployment(endpoint: string, fingerprint: string, hardware: string, modelKey: string) {
    const last = this.db
      .prepare('SELECT fingerprint,hardware,model_key FROM deployment_keys WHERE endpoint=?')
      .get(endpoint)
    if (last?.fingerprint === fingerprint) return 'unchanged'
    this.db
      .prepare('INSERT OR REPLACE INTO deployment_keys VALUES(?,?,?,?)')
      .run(endpoint, fingerprint, hardware, modelKey)
    if (!last) return 'first-seen'
    if (last.hardware === hardware) return 'model-or-settings'
    return last.model_key === modelKey ? 'hardware' : 'model-and-hardware'
  }
  saveProbe(fp: string, suite: string, digest: string, result: Probe, now = Date.now()) {
    this.db
      .prepare('INSERT OR REPLACE INTO probes VALUES(?,?,?,?,?)')
      .run(fp, suite, digest, JSON.stringify(result), now)
  }
  probes(fp: string, suite: string, since: number) {
    return this.db
      .prepare(
        'SELECT digest,result,updated FROM probes WHERE fingerprint=? AND suite=? AND updated>=? ORDER BY updated,rowid',
      )
      .all(fp, suite, since)
      .map((row) => ({
        ...(JSON.parse(String(row.result)) as Probe),
        updated: Number(row.updated),
        digest: String(row.digest),
      }))
  }
  recent(fp: string, since: number) {
    return this.db
      .prepare(
        `SELECT measurement FROM attempts WHERE fingerprint=? AND recorded>=? AND measurement IS NOT NULL
      AND outcome IN ('unknown','verified','invalid') ORDER BY recorded DESC,rowid DESC LIMIT 32`,
      )
      .all(fp, since)
      .map((row) => JSON.parse(String(row.measurement)) as Measurement)
  }
  operations(fp: string, family: string, level: number, need: string) {
    // Include outages in reliability, never in semantic accuracy or completed timings.
    const rows = this.db
      .prepare(
        `SELECT a.outcome,a.measurement AS first,CASE WHEN b.id IS NULL THEN a.measurement ELSE b.measurement END AS last,r.state
      FROM attempts a JOIN requests r ON a.id=r.id LEFT JOIN attempts b ON b.id=a.id AND b.ordinal=2
      WHERE a.fingerprint=? AND a.ordinal=1 AND a.recorded>=? AND r.state IN ('ok','failed')
      AND a.outcome NOT IN ('cancelled','declined')
      AND json_extract(r.decision,'$.family')=? AND json_extract(r.decision,'$.difficulty')=?
      AND json_extract(r.decision,'$.need')=?
      ORDER BY a.recorded DESC,a.rowid DESC LIMIT 100`,
      )
      .all(fp, Date.now() - 3600000, family, level, need)
    let outages = 0,
      retryable = 0
    const times = new Map<string, number[]>()
    for (const r of rows) {
      if (r.outcome === 'error' || r.outcome === 'timeout') outages++
      if (['error', 'timeout', 'invalid'].includes(String(r.outcome))) retryable++
      if (r.state !== 'ok') continue
      const first = JSON.parse(String(r.first)) as Measurement | null
      const last = JSON.parse(String(r.last)) as Measurement | null
      if (!first || !last?.routeMs) continue
      const key = first.plannedFallback ?? 'direct'
      const group = times.get(key) ?? []
      group.push(last.routeMs)
      times.set(key, group)
    }
    const p95 = Object.fromEntries(
      [...times]
        .filter(([, ms]) => ms.length >= 20)
        .map(([key, ms]) => [key, ms.sort((a, b) => a - b)[Math.ceil(0.95 * ms.length) - 1] / 1000]),
    )
    return { samples: rows.length, outages, retryable, p95 }
  }
  checkedFailures(fp: string, bucket: string, since: number) {
    return Number(
      this.db
        .prepare(
          `SELECT count(*) n FROM attempts WHERE fingerprint=? AND kind='local' AND bucket=? AND outcome='invalid' AND recorded>=?`,
        )
        .get(fp, bucket, since)!.n,
    )
  }
  failures(fp: string, since: number) {
    return Number(
      this.db
        .prepare(
          `SELECT count(*) n FROM attempts a JOIN requests r ON a.id=r.id
     WHERE a.fingerprint=? AND a.kind='local' AND a.bucket='due-v1' AND a.outcome='invalid' AND a.recorded>=?
     AND json_extract(r.decision,'$.family')='invoice' AND json_extract(r.decision,'$.difficulty')=2`,
        )
        .get(fp, since)!.n,
    )
  }
  evidence(fp: string, bucket: string, since = 0, level?: number) {
    const row = this.db
      .prepare(
        `SELECT count(*) AS samples, coalesce(sum(outcome='verified'),0) AS passes
      FROM attempts a JOIN requests r ON r.id=a.id WHERE a.fingerprint=? AND a.bucket=? AND coalesce(a.recorded,0)>=? AND a.outcome IN ('verified','invalid')
      AND (? IS NULL OR json_extract(r.decision,'$.difficulty')=?)`,
      )
      .get(fp, bucket, since, level ?? null, level ?? null)!
    return { samples: Number(row.samples), passes: Number(row.passes) }
  }
  forget(fp: string) {
    // Preserve billing rows and attempt IDs. Erase their learning keys and timings.
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare(
          "DELETE FROM policies WHERE json_extract(parameters,'$.local')=? OR json_extract(parameters,'$.remote')=?",
        )
        .run(fp, fp)
      this.db.prepare('DELETE FROM deployment_keys WHERE fingerprint=?').run(fp)
      const a = this.db.prepare('DELETE FROM probes WHERE fingerprint=?').run(fp)
      this.db
        .prepare("UPDATE attempts SET measurement=NULL WHERE json_extract(measurement,'$.plannedFallback')=?")
        .run(fp)
      const b = this.db
        .prepare('UPDATE attempts SET fingerprint=NULL,bucket=NULL,measurement=NULL WHERE fingerprint=?')
        .run(fp)
      this.db.exec('COMMIT')
      return Number(a.changes) + Number(b.changes)
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  remember(origin: string, model: string, context?: number) {
    this.db
      .prepare('INSERT OR REPLACE INTO snapshots VALUES(?,?,?,?)')
      .run(origin, model, context ?? null, Date.now())
  }
  invalidate(origin: string) {
    this.db.prepare('DELETE FROM snapshots WHERE origin=?').run(origin)
  }
  cached(origin: string) {
    const row = this.db
      .prepare('SELECT * FROM snapshots WHERE origin=? AND updated>?')
      .get(origin, Date.now() - 86400000)
    if (row)
      return {
        model: String(row.model),
        context: row.context === null ? undefined : Number(row.context),
      }
  }
  close() {
    this.db.close()
  }
}
