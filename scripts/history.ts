import { readFileSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { replayScores } from '../src/score-snapshot.ts'
import { ScoreHistory } from '../src/score-history.ts'
import { Ledger } from '../src/ledger.ts'

type Total = { account: string; calls: number; microdollars: number }
export function reconcile(actual: Total[], invoice: Total[]) {
  if (!Array.isArray(invoice) || invoice.length > 10000)
    throw Error('Expected an array of account totals')
  const expected = new Map<string, Total>()
  for (const row of invoice) {
    if (
      !row ||
      typeof row.account !== 'string' ||
      !/^(?:primary|[A-Z][A-Z0-9_]{0,47})$/.test(row.account) ||
      expected.has(row.account) ||
      ![row.calls, row.microdollars].every((n) => Number.isSafeInteger(n) && n >= 0)
    )
      throw Error('Invalid or duplicate invoice account')
    expected.set(row.account, row)
  }
  const observed = new Map(actual.map((row) => [row.account, row]))
  const differences = []
  for (const account of new Set([...expected.keys(), ...observed.keys()])) {
    const a = observed.get(account),
      b = expected.get(account)
    if (!a || !b || a.calls !== b.calls || a.microdollars !== b.microdollars)
      differences.push({
        account,
        calls: (a?.calls ?? 0) - (b?.calls ?? 0),
        microdollars: (a?.microdollars ?? 0) - (b?.microdollars ?? 0),
      })
  }
  return differences
}
if (import.meta.main) {
  const [action, file, arg, grade, ...extra] = process.argv.slice(2)
  if (
    extra.length !== (action === 'correct' ? 1 : 0) ||
    !file ||
    !statSync(file).isFile() ||
    !(
      (action === 'billing' && grade === undefined) ||
      (['score', 'replay', 'revision'].includes(action) && arg && grade === undefined) ||
      (action === 'correct' &&
        arg &&
        /^[1-9][0-9]*$/.test(grade) &&
        ['pass', 'fail'].includes(extra[0])) ||
      (action === 'purge-scores' && arg === undefined) ||
      (action === 'grade' && arg && ['pass', 'fail'].includes(grade))
    )
  )
    throw Error(
      'Supply billing DATABASE [INVOICE.json] or grade DATABASE REQUEST_ID pass|fail, score|replay|revision DATABASE REQUEST_ID, correct DATABASE REQUEST_ID REVISION pass|fail, purge-scores DATABASE',
    )
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    if (
      db.prepare('PRAGMA user_version').get()?.user_version !== 14 ||
      !db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='grades'").get()
    )
      throw Error('Expected an upgraded Envoy Router ledger')
    if (action === 'replay') {
      const result = ScoreHistory.replay(db, arg)
      if (!result) throw Error('Unknown request')
      console.log(JSON.stringify(result, null, 2))
    }
    if (action === 'revision') {
      const row = db
        .prepare('SELECT seq AS revision,correct FROM grade_events WHERE id=? ORDER BY seq DESC LIMIT 1')
        .get(arg)
      if (!row) throw Error('Unknown grade')
      console.log(JSON.stringify(row))
    }
    if (action === 'score') {
      const row = ScoreHistory.read(db, arg)
      if (!row) throw Error('Unknown request')
      if (row.coverage === 'compact') {
        console.log(
          JSON.stringify(
            {
              coverage: row.coverage,
              sequence: row.sequence,
              captured: row.captured,
              requestShadow: row.requestShadow,
              capabilityShadow: row.capabilityShadow,
              choice: row.snapshot.choice,
              excluded: row.snapshot.excluded,
              ...replayScores(row.snapshot.input),
            },
            null,
            2,
          ),
        )
      } else console.log(JSON.stringify(row))
    }
    if (action === 'billing') {
      db.exec('BEGIN')
      const actual = Ledger.billing(db)
      const pending = Number(
        db.prepare("SELECT count(*) AS pending FROM requests WHERE state='running'").get()?.pending,
      )
      db.exec('COMMIT')
      if (!arg) console.log(JSON.stringify({ actual, pending }, null, 2))
      else {
        if (statSync(arg).size > 1048576) throw Error('Invoice exceeds 1 MiB')
        const differences = reconcile(actual, JSON.parse(readFileSync(arg, 'utf8')))
        console.log(JSON.stringify({ differences, pending }, null, 2))
        if (differences.length || pending) process.exitCode = 1
      }
    }
  } finally {
    db.close()
  }
  if (action === 'purge-scores') {
    const ledger = new Ledger(file)
    try {
      console.log(JSON.stringify({ erased: ledger.scores.erase() }))
    } finally {
      ledger.close()
    }
  }
  if (action === 'correct') {
    const ledger = new Ledger(file)
    try {
      console.log(
        JSON.stringify({ revision: ledger.correctGrade(arg, Number(grade), extra[0] === 'pass') }),
      )
    } finally {
      ledger.close()
    }
  }
  if (action === 'grade') {
    const ledger = new Ledger(file)
    try {
      ledger.grade(arg, grade === 'pass')
      console.log('Recorded one independent grade')
    } finally {
      ledger.close()
    }
  }
}
