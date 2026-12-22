import { manifest } from './evaluation.ts'
import { digest } from './evolution.ts'
import { failureUpper } from './summary-audit.ts'
import { randomInt } from 'node:crypto'

export const briefs = [
  {
    id: 'winter',
    lines: 4,
    phrase: 'paper moon',
    avoid: 'snow',
    topic: 'a quiet winter poem for children',
  },
  {
    id: 'harbor',
    lines: 3,
    phrase: 'blue lantern',
    avoid: 'boat',
    topic: 'a mysterious harbor story for adults',
  },
  {
    id: 'garden',
    lines: 2,
    phrase: 'open gate',
    avoid: 'free',
    topic: 'a friendly garden invitation for neighbors',
  },
]
export const creativeSuite = digest(['brief-v1', briefs])
export function creativePrompt(c: (typeof briefs)[number]) {
  return (
    'Write ' +
    c.topic +
    '. Use exactly ' +
    c.lines +
    ' nonempty lines. Include the exact phrase "' +
    c.phrase +
    '" once. Do not use the word "' +
    c.avoid +
    '". Return only the draft.'
  )
}
export function constraints(c: (typeof briefs)[number], text: string) {
  const lines = text.trim().split(/\r?\n/)
  return {
    lines: lines.length === c.lines && lines.every((l) => !!l.trim()),
    phrase: text.split(c.phrase).length === 2,
    exclusion: !text
      .toLowerCase()
      .split(/[^a-z]+/)
      .includes(c.avoid),
  }
}
const check = (ok: unknown) => {
  if (!ok) throw Error('Invalid semantic evaluation record')
}
const validId = (id: string) => typeof id === 'string' && /^[a-z0-9_-]{1,80}$/.test(id)
type Vote = { reviewer: string; preference: 'A' | 'B' | 'tie'; a: number[]; b: number[] }
export type CreativePair = { group: string; local: 'A' | 'B'; constraintsMet: boolean; votes: Vote[] }
// Offline only. Keep the answer key separate from reviewer packets.
export function blindBriefs(rows: { group: string; brief: string; local: string; baseline: string }[]) {
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= 5000)
  const order = rows.map((_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  const seen = new Set<string>()
  const first = new Set(order.slice(0, Math.floor(rows.length / 2) + (rows.length % 2) * randomInt(2)))
  const key = rows.map((row, i) => {
    check(
      validId(row.group) &&
        !seen.has(row.group) &&
        [row.brief, row.local, row.baseline].every((v) => typeof v === 'string' && v.trim()),
    )
    seen.add(row.group)
    return { group: row.group, local: first.has(i) ? 'A' : 'B' }
  })
  const packet = rows.map((r, i) => ({
    group: r.group,
    brief: r.brief,
    A: first.has(i) ? r.local : r.baseline,
    B: first.has(i) ? r.baseline : r.local,
  }))
  return { key, packet }
}
// Four dimensions in order: relevance, coherence, style and originality.
// Pair order is hidden from reviewers; the scoring step decodes their choices.
export function creativeAudit(pairs: CreativePair[]) {
  check(Array.isArray(pairs) && pairs.length > 0 && pairs.length <= 5000)
  const groups = new Set<string>(),
    local = [0, 0, 0, 0],
    baseline = [0, 0, 0, 0]
  let wins = 0,
    losses = 0,
    ties = 0,
    unresolved = 0,
    disagreements = 0,
    violations = 0,
    ratings = 0,
    first = 0
  for (const p of pairs) {
    check(
      validId(p.group) &&
        !groups.has(p.group) &&
        ['A', 'B'].includes(p.local) &&
        typeof p.constraintsMet === 'boolean',
    )
    groups.add(p.group)
    if (p.local === 'A') first++
    if (!p.constraintsMet) violations++
    check(Array.isArray(p.votes) && [2, 3].includes(p.votes.length))
    const reviewers = new Set<string>()
    for (const v of p.votes) {
      check(
        validId(v.reviewer) && !reviewers.has(v.reviewer) && ['A', 'B', 'tie'].includes(v.preference),
      )
      reviewers.add(v.reviewer)
      for (const key of ['a', 'b'] as const) {
        const scores = v[key]
        check(
          Array.isArray(scores) &&
            scores.length === 4 &&
            scores.every((x) => Number.isInteger(x) && x >= 1 && x <= 5),
        )
        const target = p.local.toLowerCase() === key ? local : baseline
        scores.forEach((x, i) => (target[i] += x))
      }
      ratings++
    }
    const [a, b, c] = p.votes
    if (a.preference !== b.preference) disagreements++
    const vote = a.preference === b.preference ? a : c
    if (!vote) unresolved++
    else if (vote.preference === 'tie') ties++
    else if (vote.preference === p.local) wins++
    else losses++
  }
  const blockers = []
  const n = pairs.length
  if (n < 200) blockers.push('sample_size')
  if (first / n < 0.4 || first / n > 0.6) blockers.push('order_imbalance')
  if (unresolved || disagreements / n > 0.25) blockers.push('review')
  if (failureUpper(violations, n) > 0.05) blockers.push('constraints')
  if (failureUpper(losses + unresolved, n) > 0.25 || wins < losses) blockers.push('preference')
  if (local.some((value, i) => (baseline[i] - value) / ratings > 0.25)) blockers.push('rubric')
  return {
    mode: 'shadow',
    eligible: false,
    groups: n,
    wins,
    losses,
    ties,
    unresolved,
    disagreements,
    violations,
    local: local.map((v) => v / ratings),
    baseline: baseline.map((v) => v / ratings),
    blockers,
  }
}

type PilotPacket = ReturnType<typeof blindBriefs>['packet']
type PilotKey = ReturnType<typeof blindBriefs>['key']
type Ballot = {
  packetId: string
  reviewer: string
  ratings: (Omit<Vote, 'reviewer'> & { group: string })[]
}
// IDs detect mixed-up runs, not reviewer identity. Keep the key with the coordinator.
export function pilotFiles(packet: PilotPacket, key: PilotKey) {
  check(
    Array.isArray(packet) &&
      Array.isArray(key) &&
      packet.length === briefs.length &&
      key.length === packet.length,
  )
  const packetId = digest([creativeSuite, packet], true)
  const ratings = packet.map((p, i) => {
    check(
      p.group === briefs[i].id &&
        p.brief === creativePrompt(briefs[i]) &&
        key[i].group === p.group &&
        ['A', 'B'].includes(key[i].local),
    )
    check([p.A, p.B].every((s) => typeof s === 'string' && s.trim()))
    return { group: p.group, preference: null, a: [null, null, null, null], b: [null, null, null, null] }
  })
  return {
    privateFile: { key, binding: digest([packetId, key], true) },
    ballot: { packetId, reviewer: '', ratings },
  }
}
export function auditPilot(
  packet: PilotPacket,
  privateFile: ReturnType<typeof pilotFiles>['privateFile'],
  ballots: Ballot[],
) {
  const files = pilotFiles(packet, privateFile.key)
  check(
    files.privateFile.binding === privateFile.binding &&
      Array.isArray(ballots) &&
      [2, 3].includes(ballots.length),
  )
  for (const b of ballots)
    check(
      b.packetId === files.ballot.packetId &&
        Array.isArray(b.ratings) &&
        b.ratings.length === packet.length,
    )
  return creativeAudit(
    packet.map((p, i) => {
      const local = privateFile.key[i].local
      const votes = ballots.map((b) => {
        const rating = b.ratings[i]
        check(rating.group === p.group)
        return { ...rating, reviewer: b.reviewer }
      })
      return {
        group: p.group,
        local: local as 'A' | 'B',
        constraintsMet: Object.values(constraints(briefs[i], local === 'A' ? p.A : p.B)).every(Boolean),
        votes,
      }
    }),
  )
}

export const codeBank = manifest.cases.filter((c) => c.family === 'coding')
export const codeSuite = digest(['isolated-report-v1', codeBank.map((c) => c.digest)])
export type CodeReport = {
  suite: string
  runner: string
  results: {
    id: string
    digest: string
    status: 'passed' | 'failed' | 'timeout' | 'infrastructure'
    hidden: number
    reviewed: boolean
  }[]
}
// Only aggregate imported test outcomes. Never load, compile or execute a model response.
export function codeAudit(report?: CodeReport, trusted: ReadonlySet<string> = new Set()) {
  const unsupported = {
    mode: 'shadow',
    eligible: false,
    unsupported: codeBank.length,
    blockers: ['no_reviewed_runner'],
  }
  if (!report || !trusted.has(report.runner)) return unsupported
  check(
    report.suite === codeSuite &&
      Array.isArray(report.results) &&
      report.results.length <= codeBank.length,
  )
  const seen = new Set<string>()
  let passed = 0,
    failed = 0,
    infrastructure = 0,
    timeouts = 0
  for (const row of report.results) {
    const c = codeBank.find((c) => c.id === row.id)
    check(
      c &&
        c.digest === row.digest &&
        !seen.has(row.id) &&
        typeof row.reviewed === 'boolean' &&
        Number.isSafeInteger(row.hidden) &&
        row.hidden >= 0,
    )
    seen.add(row.id)
    if (row.status === 'infrastructure') infrastructure++
    else if (row.status === 'timeout') timeouts++
    else if (row.status === 'failed') failed++
    else {
      check(row.status === 'passed' && row.hidden > 0 && row.reviewed)
      passed++
    }
  }
  const blockers = []
  if (infrastructure || seen.size < codeBank.length) blockers.push('incomplete')
  if (failed || timeouts) blockers.push('correctness')
  if (seen.size < 200) blockers.push('sample_size')
  return {
    mode: 'shadow',
    eligible: false,
    passed,
    failed,
    infrastructure,
    timeouts,
    unsupported: codeBank.length - seen.size,
    blockers,
  }
}
