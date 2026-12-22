import test from 'node:test'
import assert from 'node:assert/strict'
import {
  briefs,
  blindBriefs,
  creativePrompt,
  pilotFiles,
  auditPilot,
  creativeAudit,
  codeBank,
  codeSuite,
  codeAudit,
  constraints,
  type CreativePair,
  type CodeReport,
} from '../src/semantic-tracks.ts'
test('M8.5 reviewer packets omit the key and balance presentation order', () => {
  const { packet, key } = blindBriefs(
    Array.from({ length: 10 }, (_, i) => ({
      group: 'g' + i,
      brief: 'A short draft',
      local: 'red',
      baseline: 'blue',
    })),
  )
  assert.equal(key.filter((k) => k.local === 'A').length, 5)
  for (const [i, r] of packet.entries()) {
    assert.deepEqual(Object.keys(r), ['group', 'brief', 'A', 'B'])
    assert.equal(key[i].local === 'A' ? r.A : r.B, 'red')
  }
})
const vote = (reviewer: string, preference: 'A' | 'B' | 'tie') => ({
  reviewer,
  preference,
  a: [4, 4, 4, 4],
  b: [4, 4, 4, 4],
})
test('M8 pilot binds votes to drafts and computes compliance from the private mapping', () => {
  const { packet, key } = blindBriefs(
    briefs.map((c) => ({
      group: c.id,
      brief: creativePrompt(c),
      local: 'invalid',
      baseline: 'another draft',
    })),
  )
  const { privateFile, ballot } = pilotFiles(packet, key)
  const fill = (reviewer: string) => ({
    ...ballot,
    reviewer,
    ratings: packet.map((p) => ({
      group: p.group,
      preference: 'tie' as const,
      a: [3, 3, 3, 3],
      b: [3, 3, 3, 3],
    })),
  })
  const a = fill('alice'),
    b = fill('bob')
  const result = auditPilot(packet, privateFile, [a, b])
  assert.equal(result.violations, 3)
  assert.ok(result.blockers.includes('sample_size'))
  for (const ballots of [
    [a],
    [a, a],
    [a, { ...b, ratings: b.ratings.slice(1) }],
    [a, { ...b, packetId: 'other' }],
  ])
    assert.throws(() => auditPilot(packet, privateFile, ballots))
  assert.throws(() => auditPilot(packet, { ...privateFile, key: key.slice(1) }, [a, b]))
  packet[0].A += ' changed'
  assert.throws(() => auditPilot(packet, privateFile, [a, b]))
})
test('M8.5 line, required phrase and forbidden word checks do not certify quality', () => {
  assert.deepEqual(constraints(briefs[0], 'a\nb\nc\npaper moon'), {
    lines: true,
    phrase: true,
    exclusion: true,
  })
  assert.deepEqual(constraints(briefs[0], 'paper moon\nSNOW!\npaper moon'), {
    lines: false,
    phrase: false,
    exclusion: false,
  })
})
test('M8.5 blind scoring accounts for swaps, disagreements, ties and duplicate reviewers', () => {
  const p: CreativePair[] = [
    { group: 'a', local: 'B', constraintsMet: true, votes: [vote('x', 'B'), vote('y', 'B')] },
    { group: 'b', local: 'A', constraintsMet: true, votes: [vote('x', 'A'), vote('y', 'B')] },
    {
      group: 'c',
      local: 'B',
      constraintsMet: false,
      votes: [vote('x', 'A'), vote('y', 'B'), vote('z', 'tie')],
    },
  ]
  const result = creativeAudit(p)
  assert.deepEqual(
    [result.wins, result.unresolved, result.ties, result.disagreements, result.violations],
    [1, 1, 1, 2, 1],
  )
  assert.equal(result.eligible, false)
  assert.ok(result.blockers.includes('review'))
  assert.throws(() => creativeAudit([...p, p[0]]))
  p[0].votes[1].reviewer = 'x'
  assert.throws(() => creativeAudit(p))
})
test('M8.5 no implicit code execution or credit without isolation, hidden tests and review', () => {
  const trusted = new Set(['runner'])
  const report: CodeReport = {
    suite: codeSuite,
    runner: 'runner',
    results: codeBank.map((c) => ({
      id: c.id,
      digest: c.digest,
      status: 'passed',
      hidden: 3,
      reviewed: true,
    })),
  }
  assert.equal(codeAudit(report).unsupported, 15)
  assert.equal(codeAudit(report, trusted).unsupported, 0)
  assert.equal(codeAudit(report, trusted).eligible, false)
  assert.throws(() => codeAudit({ ...report, suite: 'stale' }, trusted))
  report.results[0].hidden = 0
  assert.throws(() => codeAudit(report, trusted))
  report.results[0].status = 'infrastructure'
  report.results[1].status = 'timeout'
  report.results[2].status = 'failed'
  const result = codeAudit(report, trusted)
  assert.ok('failed' in result)
  assert.deepEqual([result.failed, result.infrastructure, result.timeouts, result.passed], [1, 1, 1, 12])
  report.results[3] = report.results[1]
  assert.throws(() => codeAudit(report, trusted))
})
