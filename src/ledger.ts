import { ScoreHistory, type ScoreCapture } from './score-history.ts'
import { Learning } from './learning.ts'
import { DatabaseSync } from 'node:sqlite'
import type { Strategy, Outcome } from './plan.ts'
import type { Release } from './summary-release.ts'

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
  readonly scores: ScoreHistory
  private db: DatabaseSync
  constructor(path = ':memory:', scoreHistoryDays = 0, fullReplay = false) {
    if (!Number.isInteger(scoreHistoryDays) || scoreHistoryDays < 0 || scoreHistoryDays > 365)
      throw Error('SCORE_HISTORY_DAYS must be 0 through 365')
    if (fullReplay && !scoreHistoryDays) throw Error('Full replay requires positive SCORE_HISTORY_DAYS')
    this.db = new DatabaseSync(path)
    try {
      this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000')
      // Keep durable commits while avoiding a create/flush/delete journal
      // cycle on the HTTP thread for every attempt and settlement.
      if (path !== ':memory:') this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL')
      Ledger.migrate(this.db)
      this.learning = new Learning(this.db)
      this.scores = new ScoreHistory(this.db, scoreHistoryDays, fullReplay)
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
        version !== 9 &&
        version !== 10 &&
        version !== 11 &&
        version !== 12 &&
        version !== 13 &&
        version !== 14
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
      if (Number(version) < 10)
        db.exec(`
        CREATE TABLE IF NOT EXISTS summary_releases(
          id TEXT PRIMARY KEY,local TEXT NOT NULL,remote TEXT NOT NULL,slice TEXT NOT NULL,
          issued INTEGER NOT NULL,expires INTEGER NOT NULL,window TEXT NOT NULL DEFAULT '',reason TEXT
        ) STRICT;
        CREATE UNIQUE INDEX IF NOT EXISTS active_summary ON summary_releases(local,slice) WHERE reason IS NULL;
        CREATE TRIGGER IF NOT EXISTS summary_observe AFTER INSERT ON attempts
        WHEN NEW.ordinal=1 AND NEW.kind='local' AND NEW.outcome NOT IN ('declined','cancelled')
        AND EXISTS(SELECT 1 FROM summary_releases WHERE reason IS NULL AND local=NEW.fingerprint)
        BEGIN
          UPDATE summary_releases SET
            window=substr(window || CASE WHEN NEW.outcome IN ('timeout','invalid','error') THEN '1' ELSE '0' END,-20),
            reason=CASE WHEN NEW.outcome IN ('timeout','invalid','error') AND instr(substr(window,-19),'1')>0 THEN 'operational_regression' END
          WHERE reason IS NULL AND local=NEW.fingerprint
          AND id=(SELECT json_extract(decision,'$.semantic.release') FROM requests WHERE id=NEW.id);
        END;
        PRAGMA user_version=10;`)
      if (Number(version) < 11)
        db.exec(`
        CREATE TABLE IF NOT EXISTS snapshots(origin TEXT PRIMARY KEY,model TEXT NOT NULL,context INTEGER,updated INTEGER NOT NULL) STRICT;
        CREATE TABLE snapshots_v11(origin TEXT NOT NULL,model TEXT NOT NULL,context INTEGER,updated INTEGER NOT NULL,PRIMARY KEY(origin,model)) STRICT;
        INSERT INTO snapshots_v11 SELECT origin,model,context,updated FROM snapshots;
        DROP TABLE snapshots;
        ALTER TABLE snapshots_v11 RENAME TO snapshots;
        DROP INDEX IF EXISTS active_summary;
        CREATE UNIQUE INDEX active_summary ON summary_releases(local,remote,slice) WHERE reason IS NULL;
        PRAGMA user_version=11;`)
      if (Number(version) < 12)
        db.exec(`
        CREATE TABLE IF NOT EXISTS grades(
          id TEXT PRIMARY KEY REFERENCES requests(id), correct INTEGER NOT NULL CHECK(correct IN (0,1))
        ) STRICT;
        PRAGMA user_version=12;`)
      if (Number(version) < 13)
        db.exec(`
        CREATE TABLE IF NOT EXISTS score_history(
          seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE REFERENCES requests(id),
          captured INTEGER NOT NULL,expires INTEGER NOT NULL,payload TEXT,bindings TEXT,
          CHECK((payload IS NULL)=(bindings IS NULL))
        ) STRICT;
        CREATE INDEX IF NOT EXISTS score_expiry ON score_history(expires) WHERE payload IS NOT NULL;
        PRAGMA user_version=13;`)
      if (Number(version) < 14)
        db.exec(`
        CREATE TABLE IF NOT EXISTS grade_events(
         seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL REFERENCES grades(id) ON DELETE CASCADE,
         correct INTEGER NOT NULL CHECK(correct IN (0,1)), available INTEGER
        ) STRICT;
        CREATE INDEX IF NOT EXISTS grade_events_latest ON grade_events(id,seq DESC);
        INSERT INTO grade_events(id,correct) SELECT id,correct FROM grades g
         WHERE NOT EXISTS(SELECT 1 FROM grade_events e WHERE e.id=g.id);
        CREATE TRIGGER IF NOT EXISTS grade_added AFTER INSERT ON grades BEGIN
         INSERT INTO grade_events(id,correct,available) VALUES(NEW.id,NEW.correct,CAST(unixepoch('subsec')*1000 AS INTEGER));
        END;
        CREATE TRIGGER IF NOT EXISTS grade_changed AFTER UPDATE OF correct ON grades WHEN NEW.correct<>OLD.correct BEGIN
         INSERT INTO grade_events(id,correct,available) VALUES(NEW.id,NEW.correct,CAST(unixepoch('subsec')*1000 AS INTEGER));
        END;
        PRAGMA user_version=14;`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  admitSummary(r: Release, now = Date.now()) {
    if (r.issued > now || r.expires <= now) return false
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const last = this.db
        .prepare(
          'SELECT id,reason,issued FROM summary_releases WHERE local=? AND remote=? AND slice=? ORDER BY issued DESC LIMIT 1',
        )
        .get(r.local, r.remote, r.slice)
      let allowed = last?.id === r.id && last.reason === null
      if (!last || Number(last.issued) < r.issued) {
        this.db
          .prepare(
            "UPDATE summary_releases SET reason='superseded' WHERE local=? AND remote=? AND slice=? AND reason IS NULL",
          )
          .run(r.local, r.remote, r.slice)
        this.db
          .prepare(
            'INSERT INTO summary_releases(id,local,remote,slice,issued,expires) VALUES(?,?,?,?,?,?)',
          )
          .run(r.id, r.local, r.remote, r.slice, r.issued, r.expires)
        allowed = true
      }
      this.db.exec('COMMIT')
      return allowed
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  suspendSummary(
    id: string,
    reason: 'privacy' | 'budget' | 'severe' | 'integrity' | 'identity' | 'operator',
  ) {
    this.db.prepare('UPDATE summary_releases SET reason=? WHERE id=? AND reason IS NULL').run(reason, id)
  }
  summaryStatus(id: string) {
    const row = this.db.prepare('SELECT reason,expires FROM summary_releases WHERE id=?').get(id)
    return !row
      ? 'screening'
      : (row.reason ?? (Number(row.expires) <= Date.now() ? 'expired' : 'active'))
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
  // Trusted downstream outcomes only. Never accept a grade over the gateway.
  grade(id: string, correct: boolean) {
    if (typeof correct !== 'boolean' || !id) throw Error('Expected a request ID and boolean grade')
    const added = this.db
      .prepare(
        `INSERT OR IGNORE INTO grades(id,correct)
     SELECT r.id,? FROM requests r JOIN attempts a ON a.id=r.id
     WHERE r.id=? AND r.state='ok' AND a.ordinal=1 AND a.outcome='unknown'
     AND a.bucket IS NULL AND a.fingerprint IS NOT NULL
     AND json_extract(r.decision,'$.reviewBand')='bounded-v1'
     AND NOT EXISTS(SELECT 1 FROM attempts b WHERE b.id=r.id AND b.ordinal=2)`,
      )
      .run(Number(correct), id)
    if (!added.changes) throw Error('Ineligible or already graded request')
  }
  gradeCutoff() {
    return Number(
      this.db.prepare("SELECT seq FROM sqlite_sequence WHERE name='grade_events'").get()?.seq ?? 0,
    )
  }
  gradeRevision(id: string) {
    return Number(
      this.db.prepare('SELECT max(seq) AS seq FROM grade_events WHERE id=?').get(id)?.seq ?? 0,
    )
  }
  // Compare and swap. A retry of the same update cannot reverse a newer grade.
  correctGrade(id: string, expected: number, correct: boolean) {
    if (!Number.isSafeInteger(expected) || expected < 1 || typeof correct !== 'boolean')
      throw Error('Invalid grade revision')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const [latest, previous] = this.db
        .prepare('SELECT seq,correct FROM grade_events WHERE id=? ORDER BY seq DESC LIMIT 2')
        .all(id)
      if (
        !latest ||
        (latest.seq !== expected && (previous?.seq !== expected || latest.correct !== Number(correct)))
      )
        throw Error('Unknown or stale grade revision')
      if (latest.correct !== Number(correct))
        this.db.prepare('UPDATE grades SET correct=? WHERE id=?').run(Number(correct), id)
      const seq = this.gradeRevision(id)
      this.db.exec('COMMIT')
      return seq
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  // Freeze all synchronous profile reads before any asynchronous queue polling.
  profileSnapshot<T>(read: () => T) {
    this.db.exec('BEGIN')
    try {
      const gradeCutoff = this.gradeCutoff()
      const value = read()
      this.db.exec('COMMIT')
      return { gradeCutoff, value }
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  reviewed(
    fp: string,
    band: string,
    family: string,
    level: number,
    need: string,
    since: number,
    cutoff?: number,
  ) {
    if (cutoff !== undefined && (!Number.isSafeInteger(cutoff) || cutoff < 0))
      throw Error('Invalid cutoff')
    const rows = this.db
      .prepare(
        `SELECT g.correct FROM attempts a JOIN ${cutoff === undefined ? 'grades g ON g.id=a.id' : 'grade_events g ON g.seq=(SELECT max(seq) FROM grade_events e WHERE e.id=a.id AND e.seq<=?)'}
     JOIN requests r ON r.id=a.id WHERE a.ordinal=1 AND a.fingerprint=? AND a.recorded>=?
     AND json_extract(r.decision,'$.reviewBand')=? AND json_extract(r.decision,'$.family')=?
     AND json_extract(r.decision,'$.difficulty')=? AND json_extract(r.decision,'$.need')=?
     ORDER BY a.recorded DESC,a.rowid DESC LIMIT 100`,
      )
      .all(...(cutoff === undefined ? [] : [cutoff]), fp, since, band, family, level, need)
    return { samples: rows.length, passes: rows.filter((r) => r.correct === 1).length }
  }
  billing() {
    return Ledger.billing(this.db)
  }
  static billing(db: DatabaseSync) {
    return db
      .prepare(
        `SELECT coalesce(json_extract(r.decision,'$.accounts['||(a.ordinal-1)||']'),'unattributed') AS account,
      count(*) AS calls,sum(a.charge) AS microdollars FROM attempts a JOIN requests r ON a.id=r.id
      WHERE a.kind='cloud' AND r.state!='running' GROUP BY account ORDER BY account`,
      )
      .all()
      .map((row) => ({
        account: String(row.account),
        calls: Number(row.calls),
        microdollars: Number(row.microdollars),
      }))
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
    summaryId?: string,
    subscriptionGroup = 'default',
    secondSubscriptionGroup?: string,
    capture?: ScoreCapture,
  ) {
    if (!Number.isSafeInteger(amount) || amount < 0) throw Error('Invalid reservation')
    const day = subscriptionLimit === undefined ? null : new Date().toISOString().slice(0, 10)
    const slots =
      secondSubscriptionGroup === undefined
        ? [{ g: subscriptionGroup, n: 0 }]
        : [
            { g: subscriptionGroup, n: 1 },
            { g: secondSubscriptionGroup, n: 2 },
          ]
    const active = this.scores.enabled && capture
    const book = () =>
      this.db
        .prepare(
          `INSERT INTO requests(id,strategy,reserved,decision)
      SELECT ?,?,?,? WHERE (?=0 OR ? IS NULL OR
      (SELECT coalesce(sum(coalesce(spent,reserved)),0) FROM requests)<=? - ?)
      AND (? IS NULL OR NOT EXISTS (
        SELECT 1 FROM (
          SELECT json_extract(value,'$.g') AS quota FROM json_each(?)
          UNION ALL
          SELECT json_extract(s.value,'$.g') FROM requests r,
            json_each(coalesce(json_extract(r.decision,'$.subscriptionSlots'),
              json_array(json_object('g',coalesce(json_extract(r.decision,'$.subscriptionGroup'),'default'),'n',0)))) s
          WHERE json_extract(r.decision,'$.subscriptionDay')=?
          AND (r.state='running' OR EXISTS(SELECT 1 FROM attempts a WHERE a.id=r.id AND a.kind='cloud'
            AND json_extract(s.value,'$.n') IN (0,a.ordinal)))
        ) GROUP BY quota HAVING count(*)>? AND quota IN (SELECT json_extract(value,'$.g') FROM json_each(?))
      ))
      AND (? IS NULL OR EXISTS(SELECT 1 FROM summary_releases WHERE id=? AND reason IS NULL AND expires>?))`,
        )
        .run(
          id,
          strategy,
          amount,
          JSON.stringify({
            ...decision,
            ...(active ? { scoreCapture: true } : {}),
            ...(day ? { subscriptionDay: day, subscriptionGroup, subscriptionSlots: slots } : {}),
          }),
          amount,
          limit ?? null,
          limit ?? null,
          amount,
          day,
          JSON.stringify(slots),
          day,
          subscriptionLimit ?? null,
          JSON.stringify(slots),
          summaryId ?? null,
          summaryId ?? null,
          Date.now(),
        ).changes === 1
    return active ? this.scores.reserve(id, book, active) : book()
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
      if (changed) {
        // A recovery settles the request, but the promoted policy chose the primary.
        const primary = this.db.prepare('SELECT outcome FROM attempts WHERE id=? AND ordinal=1').get(id)
        this.learning.observe(version, (primary?.outcome as Outcome | undefined) ?? outcome)
      }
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
        `SELECT measurement FROM attempts WHERE ordinal=1 AND fingerprint=? AND recorded>=? AND measurement IS NOT NULL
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
    const durations: number[] = []
    for (const r of rows) {
      if (r.outcome === 'error' || r.outcome === 'timeout') outages++
      if (['error', 'timeout', 'invalid'].includes(String(r.outcome))) retryable++
      const first = JSON.parse(String(r.first)) as Measurement | null
      if (
        first &&
        Number.isFinite(first.ms) &&
        first.ms > 0 &&
        ['verified', 'invalid', 'unknown'].includes(String(r.outcome))
      )
        durations.push(first.ms)
      if (r.state !== 'ok') continue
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
        .map(([key, ms]) => {
          // Input is newest first. A slowdown should not wait for the full
          // 100-sample window to turn over before affecting admission.
          const tail = (sample: number[]) =>
            sample.sort((a, b) => a - b)[Math.ceil(0.95 * sample.length) - 1]
          const recent = tail(ms.slice(0, 20))
          return [key, Math.max(recent, tail(ms)) / 1000]
        }),
    )
    // Learn completed service time even when providers omit token usage.
    // Never use the second attempt or a censored timeout as primary duration.
    durations.sort((a, b) => a - b)
    const mid = Math.floor(durations.length / 2)
    const medianSeconds =
      durations.length >= 5
        ? (durations[mid] + durations[Math.floor((durations.length - 1) / 2)]) / 2000
        : undefined
    return { samples: rows.length, outages, retryable, p95, medianSeconds }
  }
  checkedFailures(fp: string, bucket: string, since: number) {
    return Number(
      this.db
        .prepare(
          `SELECT count(*) n FROM attempts WHERE ordinal=1 AND fingerprint=? AND kind='local' AND bucket=? AND outcome='invalid' AND recorded>=?`,
        )
        .get(fp, bucket, since)!.n,
    )
  }
  failures(fp: string, since: number) {
    return Number(
      this.db
        .prepare(
          `SELECT count(*) n FROM attempts a JOIN requests r ON a.id=r.id
     WHERE a.ordinal=1 AND a.fingerprint=? AND a.kind='local' AND a.bucket='due-v1' AND a.outcome='invalid' AND a.recorded>=?
     AND json_extract(r.decision,'$.family')='invoice' AND json_extract(r.decision,'$.difficulty')=2`,
        )
        .get(fp, since)!.n,
    )
  }
  recovery(fp: string, family: string, level: number, bucket: string | null, now = Date.now()) {
    // Conditional outcomes inform recovery only. Unknown content is never a correctness label.
    const rows = this.db
      .prepare(
        `SELECT a.outcome FROM attempts a JOIN requests r ON r.id=a.id
      WHERE a.ordinal=2 AND a.fingerprint=? AND a.recorded>=? AND a.bucket IS ?
      AND json_extract(r.decision,'$.family')=? AND json_extract(r.decision,'$.difficulty')=?
      AND r.state IN ('ok','failed') AND a.outcome IN ('verified','invalid','error','timeout','unknown')
      ORDER BY a.recorded DESC,a.rowid DESC LIMIT 12`,
      )
      .all(fp, now - 3600000, bucket, family, level)
    return {
      samples: rows.length,
      failures: rows.filter((r) => ['invalid', 'error', 'timeout'].includes(String(r.outcome))).length,
    }
  }
  // Bound the scan before joining decisions and the latest trusted downstream grades.
  ladderHistory(fp: string, since: number, now: number, ordinal: 1 | 2 = 1) {
    return this.db
      .prepare(
        `
      WITH recent AS MATERIALIZED (
        SELECT id,ordinal,bucket,outcome FROM attempts
        WHERE fingerprint=? AND recorded BETWEEN ? AND ?
        ORDER BY recorded DESC,rowid DESC LIMIT 128
      )
      SELECT a.bucket,a.outcome,g.correct,
        json_extract(r.decision,'$.family') AS family,
        json_extract(r.decision,'$.difficulty') AS level,
        json_extract(r.decision,'$.reviewBand') AS band,
        json_extract(r.decision,'$.need') AS need
      FROM recent a JOIN requests r ON r.id=a.id LEFT JOIN grades g ON g.id=a.id
      WHERE a.ordinal=? AND r.state IN ('ok','failed') AND
        ((a.bucket IS NOT NULL AND a.outcome IN ('verified','invalid')) OR
        (a.bucket IS NULL AND a.outcome='unknown' AND g.correct IS NOT NULL))
      ORDER BY family,level,need,a.bucket
      `,
      )
      .all(fp, since, now, ordinal)
  }
  evidence(fp: string, bucket: string, since = 0, level?: number, ordinal: 1 | 2 = 1) {
    const row = this.db
      .prepare(
        `SELECT count(*) AS samples, coalesce(sum(outcome='verified'),0) AS passes
      FROM attempts a JOIN requests r ON r.id=a.id WHERE a.fingerprint=? AND a.bucket=? AND coalesce(a.recorded,0)>=? AND a.outcome IN ('verified','invalid')
      AND a.ordinal=? AND (? IS NULL OR json_extract(r.decision,'$.difficulty')=?)`,
      )
      .get(fp, bucket, since, ordinal, level ?? null, level ?? null)!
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
      this.scores.erase(fp)
      this.db.prepare('DELETE FROM deployment_keys WHERE fingerprint=?').run(fp)
      this.db
        .prepare(
          "UPDATE requests SET decision=json_remove(decision,'$.semantic.release') WHERE json_extract(decision,'$.semantic.release') IN (SELECT id FROM summary_releases WHERE local=? OR remote=?)",
        )
        .run(fp, fp)
      this.db.prepare('DELETE FROM summary_releases WHERE local=? OR remote=?').run(fp, fp)
      const a = this.db.prepare('DELETE FROM probes WHERE fingerprint=?').run(fp)
      this.db
        .prepare(
          "UPDATE attempts SET measurement=NULL WHERE json_extract(measurement,'$.plannedFallback')=?",
        )
        .run(fp)
      this.db
        .prepare('DELETE FROM grades WHERE id IN (SELECT id FROM attempts WHERE fingerprint=?)')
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
  invalidate(origin: string, model = '') {
    this.db
      .prepare("DELETE FROM snapshots WHERE origin=? AND (?='' OR model=?)")
      .run(origin, model, model)
  }
  cached(origin: string, model = '') {
    const rows = this.db
      .prepare("SELECT * FROM snapshots WHERE origin=? AND updated>? AND (?='' OR model=?) LIMIT 2")
      .all(origin, Date.now() - 86400000, model, model)
    const row = rows[0]
    if (rows.length === 1)
      return {
        model: String(row.model),
        context: row.context === null ? undefined : Number(row.context),
      }
  }
  close() {
    this.scores.close()
    this.db.close()
  }
}
