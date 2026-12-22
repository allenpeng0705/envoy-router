import { issuedShadow, verifyShadow, type RequestShadow } from './request-score.ts'
import {
  issuedCapability,
  verifyCapability,
  type CapabilityShadow,
} from './capability.ts'
import { createHash } from 'node:crypto'
import { freezeDecision, rebuildDecision, type DecisionContext } from './decision-replay.ts'
import type { Scorer } from './score-snapshot.ts'
import type { DatabaseSync } from 'node:sqlite'
import { ScoreBuffer, replayScores, type Snapshot } from './score-snapshot.ts'

export type ScoreCapture = () => [
  ...Parameters<ScoreBuffer['capture']>,
  DecisionContext?,
  RequestShadow?,
  CapabilityShadow?,
]
const binding = (fp: string) =>
  createHash('sha256')
    .update('score-binding-v1:' + fp)
    .digest('hex')
type Coverage =
  | { coverage: 'legacy' | 'dropped' | 'erased' }
  | {
      coverage: 'compact'
      sequence: number
      captured: number
      snapshot: Snapshot
      requestShadow?: RequestShadow | null
      capabilityShadow?: CapabilityShadow | null
    }
export class ScoreHistory {
  private db: DatabaseSync
  private ttl: number
  private timer?: NodeJS.Timeout
  readonly full: boolean
  constructor(db: DatabaseSync, days: number, full = false) {
    this.full = full
    this.db = db
    this.ttl = days * 86400000
    // Disabled ledgers with no retained vectors need no background handle.
    if (
      !this.enabled &&
      !db.prepare('SELECT 1 FROM score_history WHERE payload IS NOT NULL LIMIT 1').get()
    )
      return
    const sweep = () => {
      try {
        this.expire()
      } catch {
        /* Busy ledgers retry next sweep. Reads still enforce expiry. */
      }
    }
    sweep()
    this.timer = setInterval(sweep, 60000)
    this.timer.unref()
  }
  close() {
    clearInterval(this.timer)
  }
  private expire() {
    const now = Date.now()
    if (
      this.db
        .prepare('SELECT 1 FROM score_history WHERE payload IS NOT NULL AND expires<=? LIMIT 1')
        .get(now)
    )
      this.db
        .prepare(
          'UPDATE score_history SET payload=NULL,bindings=NULL WHERE payload IS NOT NULL AND expires<=?',
        )
        .run(now)
  }
  erase(fp?: string) {
    if (fp === undefined)
      return this.db
        .prepare('UPDATE score_history SET payload=NULL,bindings=NULL WHERE payload IS NOT NULL')
        .run().changes
    return this.db
      .prepare(
        `UPDATE score_history SET payload=NULL,bindings=NULL WHERE payload IS NOT NULL
    AND CASE WHEN json_valid(bindings) THEN EXISTS(SELECT 1 FROM json_each(bindings) WHERE value=?) ELSE 1 END`,
      )
      .run(binding(fp)).changes
  }
  read(id: string) {
    return ScoreHistory.read(this.db, id)
  }
  replay(id: string, scorer?: Scorer) {
    return ScoreHistory.replay(this.db, id, scorer)
  }
  static replay(db: DatabaseSync, id: string, scorer?: Scorer) {
    const row = ScoreHistory.load(db, id)
    if (!row || row.coverage !== 'compact') return row
    if (!row.detail) return { coverage: 'compact' as const }
    try {
      return rebuildDecision(row.snapshot, row.detail, scorer)
    } catch {
      return { coverage: 'dropped' as const }
    }
  }
  static read(db: DatabaseSync, id: string): Coverage | undefined {
    const row = ScoreHistory.load(db, id)
    if (row?.coverage !== 'compact') return row
    const { detail, ...result } = row
    return result
  }
  private static load(
    db: DatabaseSync,
    id: string,
  ): (Coverage & { detail?: ReturnType<typeof freezeDecision> }) | undefined {
    const row = db
      .prepare(
        `SELECT json_extract(r.decision,'$.scoreCapture') AS enabled,s.seq,s.captured,s.expires,s.payload
     FROM requests r LEFT JOIN score_history s ON s.id=r.id WHERE r.id=?`,
      )
      .get(id)
    if (!row) return
    if (row.seq === null) return { coverage: row.enabled ? 'dropped' : 'legacy' }
    if (row.payload === null || Number(row.expires) <= Date.now()) return { coverage: 'erased' }
    try {
      const snapshot: Snapshot & {
        requestShadow?: RequestShadow
        capabilityShadow?: CapabilityShadow
        detail?: ReturnType<typeof freezeDecision>
      } = JSON.parse(String(row.payload))
      replayScores(snapshot.input)
      const { primary, recovery } = snapshot.choice
      const valid = (n: number) => Number.isInteger(n) && n >= 0 && n < snapshot.input.candidates.length
      if (
        !valid(primary) ||
        (recovery !== undefined && (!valid(recovery) || primary === recovery)) ||
        !Number.isSafeInteger(snapshot.excluded) ||
        snapshot.excluded < 0
      )
        throw Error()
      let requestShadow: RequestShadow | null | undefined
      if (snapshot.requestShadow !== undefined) {
        try {
          requestShadow = verifyShadow(snapshot.requestShadow)
        } catch {
          requestShadow = null
        }
      }
      let capabilityShadow: CapabilityShadow | null | undefined
      if (snapshot.capabilityShadow !== undefined) {
        try {
          if (!requestShadow) throw Error()
          capabilityShadow = verifyCapability(snapshot.capabilityShadow, requestShadow)
        } catch {
          capabilityShadow = null
        }
      }
      return {
        ...(requestShadow === undefined ? {} : { requestShadow }),
        ...(capabilityShadow === undefined ? {} : { capabilityShadow }),
        coverage: 'compact',
        detail: snapshot.detail,
        sequence: Number(row.seq),
        captured: Number(row.captured),
        snapshot: {
          input: snapshot.input,
          excluded: snapshot.excluded,
          choice: { primary, ...(recovery === undefined ? {} : { recovery }) },
        },
      }
    } catch {
      return { coverage: 'dropped' }
    }
  }
  get enabled() {
    return this.ttl > 0
  }
  reserve(id: string, book: () => boolean, capture: ScoreCapture) {
    if (!this.enabled) return book()
    // Construct the bounded vector before acquiring the writer lock.
    let payload: string, bindings: string
    try {
      const args = capture()
      const buffer = new ScoreBuffer(1)
      const [task, turns, tools, models, total, first, second, context] = args
      buffer.capture(task, turns, tools, models, total, first, second)
      const [snapshot] = buffer.drain()
      if (!snapshot || args[3].some((m) => !m.fingerprint)) throw Error('Incomplete candidate identity')
      const detail =
        this.full && context?.baseline ? freezeDecision(snapshot, task, models, context) : undefined
      payload = JSON.stringify({
        ...snapshot,
        detail,
        requestShadow: issuedShadow(args[8]),
        capabilityShadow: issuedCapability(args[9]),
      })
      bindings = JSON.stringify(args[3].map((m) => binding(m.fingerprint!)))
    } catch {
      return book()
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const accepted = book()
      if (accepted) {
        const now = Date.now()
        try {
          this.db
            .prepare('INSERT INTO score_history(id,captured,expires,payload,bindings) VALUES(?,?,?,?,?)')
            .run(id, now, now + this.ttl, payload, bindings)
        } catch {
          // SQLite may roll back the whole transaction on a failed write.
          // Only retry admission after the original reservation is gone.
          if (this.db.isTransaction) this.db.exec('ROLLBACK')
          return book()
        }
      }
      this.db.exec('COMMIT')
      return accepted
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }
}
