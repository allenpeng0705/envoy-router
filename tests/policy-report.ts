// Fixed dates and synthetic deployments. No production data or provider traffic.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { Ledger } from '../src/ledger.ts'
import { Learning } from '../src/learning.ts'
import { manifest } from '../src/evaluation.ts'
import { digest, variants } from '../src/evolution.ts'
import { replayData, fp } from './policy-fixture.ts'
const db = new DatabaseSync(':memory:')
Ledger.migrate(db)
const policy = new Learning(db)
try {
  for (let i = 0; i < 60; i++) {
    db.prepare("INSERT INTO requests VALUES(?,'Balanced',0,0,'ok',?)").run(
      String(i),
      JSON.stringify({ difficulty: 2, template: 'invoice-v1' }),
    )
    db.prepare("INSERT INTO attempts VALUES(?,1,'local','verified',0,0,1,?,'due-v1',NULL,?)").run(
      String(i),
      fp,
      1000 + i,
    )
  }
  function run(misses: number) {
    const data = replayData()
    for (const row of data.pairs) {
      row.at = 2000 + row.id
      if (row.id < misses) row.local.outcome = 'declined'
    }
    return policy.evaluate(data)
  }
  const rejection = run(40)
  assert.equal(rejection.reason, 'quality')
  const promotion = run(0)
  assert.equal(promotion.reason, 'passed')
  const active = policy.status().active
  policy.observe(active, 'invalid')
  policy.observe(active, 'invalid')
  const rollback = policy.status()
  assert.equal(rollback.active, 'baseline')
  console.log(
    JSON.stringify(
      {
        synthetic: true,
        reference: digest(manifest),
        generated: digest(variants(2)),
        gates: rollback.gates,
        rejection,
        promotion,
        rollback: { active: rollback.active, reason: rollback.last?.reason },
      },
      null,
      2,
    ),
  )
} finally {
  db.close()
}
