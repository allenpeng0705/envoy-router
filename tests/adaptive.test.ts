import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { analyze } from '../src/plan.ts'
import { requestShadow } from '../src/request-score.ts'
import { extraction, references } from '../src/reference-bank.ts'
import { extractionLevels } from '../src/extraction-levels.ts'
import { adaptiveHoldout, holdoutDigest, holdoutVersion } from '../src/adaptive-holdout.ts'
import { adaptiveHoldoutV2, holdoutV2Digest, holdoutV2Version } from '../src/adaptive-holdout-v2.ts'
import { adaptiveHoldoutV3, holdoutV3Digest, holdoutV3Version } from '../src/adaptive-holdout-v3.ts'
import { adaptiveGates, evaluateAdaptive } from '../src/adaptive-gates.ts'
import { holdout as inspected } from './request-holdout.ts'
import { readFileSync } from 'node:fs'
import { Ledger } from '../src/ledger.ts'
import { capabilityShadow } from '../src/capability.ts'
import { referenceSuite } from '../src/reference-bank.ts'
import { gateway } from '../src/router.ts'
import { fake, listen, post } from './fake.ts'

const user = (content: string) => ({ role: 'user', content })
function levelOf(prompt: string) {
  const messages = [user(prompt)]
  return requestShadow({ messages }, analyze(messages)).estimate.required[0]
}

test('adaptive evidence and holdout stay frozen, disjoint and correctly leveled', () => {
  assert.equal(extractionLevels.length, 160)
  assert.equal(extractionLevels.filter((row) => row.level === 2).length, 80)
  assert.equal(extractionLevels.filter((row) => row.level === 3).length, 80)
  assert.equal(adaptiveHoldout.length, adaptiveGates.holdout)
  assert.equal(adaptiveGates.minChanged, 200)
  assert.equal(adaptiveGates.version, 'adaptive-v1')
  assert.equal(
    holdoutDigest,
    createHash('sha256').update(JSON.stringify(adaptiveHoldout)).digest('hex'),
  )
  const prompts = new Set([
    ...references.map((row) => row.prompt),
    ...adaptiveHoldout.map((row) => row.prompt),
    ...inspected.map((row) => row.prompt),
  ])
  assert.equal(
    prompts.size,
    references.length + adaptiveHoldout.length + inspected.length,
  )
  for (const row of extractionLevels) {
    const scored = levelOf(row.prompt)
    assert.equal(scored?.track, 'extraction', row.id)
    assert.equal(scored?.level, row.level, row.id)
  }
  for (const row of adaptiveHoldout) {
    const scored = levelOf(row.prompt)
    assert.equal(scored?.track, 'extraction', row.id)
    assert.equal(scored?.level, row.level, row.id)
  }
  assert.equal(extraction.length, 80)
  assert.equal(references.length, 270)
  assert.equal(holdoutVersion, 'adaptive-holdout-v1')
})

test('adaptive holdout v2 stays frozen, disjoint and correctly leveled', () => {
  assert.equal(holdoutV2Version, 'adaptive-holdout-v2')
  assert.equal(adaptiveHoldoutV2.length, adaptiveGates.holdout)
  assert.equal(adaptiveHoldoutV2.filter((row) => row.level === 1).length, 200)
  assert.equal(adaptiveHoldoutV2.filter((row) => row.level === 2).length, 40)
  assert.equal(
    holdoutV2Digest,
    '01522ac1fb93a4a4784d42b4d5bc9f7e1cefe33c4caea14b6bd9dfc0a07cc851',
  )
  assert.equal(
    holdoutV2Digest,
    createHash('sha256').update(JSON.stringify(adaptiveHoldoutV2)).digest('hex'),
  )
  const prompts = new Set([
    ...references.map((row) => row.prompt),
    ...adaptiveHoldout.map((row) => row.prompt),
    ...adaptiveHoldoutV2.map((row) => row.prompt),
    ...inspected.map((row) => row.prompt),
  ])
  assert.equal(
    prompts.size,
    references.length + adaptiveHoldout.length + adaptiveHoldoutV2.length + inspected.length,
  )
  for (const row of adaptiveHoldoutV2) {
    const messages = [user(row.prompt)]
    const shadow = requestShadow({ messages }, analyze(messages))
    const scored = shadow.estimate.required[0]
    assert.equal(scored?.track, 'extraction', row.id)
    assert.equal(scored?.level, row.level, row.id)
    assert.equal(shadow.estimate.status, 'heuristic', row.id)
  }
})

test('adaptive holdout v3 stays frozen, disjoint and correctly leveled', () => {
  assert.equal(holdoutV3Version, 'adaptive-holdout-v3')
  assert.equal(adaptiveHoldoutV3.length, adaptiveGates.holdout)
  assert.equal(adaptiveHoldoutV3.filter((row) => row.level === 1).length, 200)
  assert.equal(adaptiveHoldoutV3.filter((row) => row.level === 2).length, 40)
  assert.equal(
    holdoutV3Digest,
    '7b29e7d69ab7ffa61f865c0e776ac451c82a4a81390f4647378f7f9fc675f427',
  )
  assert.equal(
    holdoutV3Digest,
    createHash('sha256').update(JSON.stringify(adaptiveHoldoutV3)).digest('hex'),
  )
  const prompts = new Set([
    ...references.map((row) => row.prompt),
    ...adaptiveHoldout.map((row) => row.prompt),
    ...adaptiveHoldoutV2.map((row) => row.prompt),
    ...adaptiveHoldoutV3.map((row) => row.prompt),
    ...inspected.map((row) => row.prompt),
  ])
  assert.equal(
    prompts.size,
    references.length +
      adaptiveHoldout.length +
      adaptiveHoldoutV2.length +
      adaptiveHoldoutV3.length +
      inspected.length,
  )
  for (const row of adaptiveHoldoutV3) {
    const messages = [user(row.prompt)]
    const shadow = requestShadow({ messages }, analyze(messages))
    const scored = shadow.estimate.required[0]
    assert.equal(scored?.track, 'extraction', row.id)
    assert.equal(scored?.level, row.level, row.id)
    assert.equal(shadow.estimate.status, 'heuristic', row.id)
  }
})

test('adaptive gates stay closed for short, incomplete, losing or slow samples', () => {
  const pass = (id: string, changed = true) => ({
    id,
    changed,
    baselineOk: true,
    proposedOk: true,
    baselineMs: 10,
    proposedMs: 10,
  })
  const short = evaluateAdaptive(Array.from({ length: 20 }, (_, i) => pass('s' + i)))
  assert.equal(short.eligible, false)
  assert.ok(short.reasons.includes('holdout-short'))
  const incomplete = evaluateAdaptive(
    Array.from({ length: 240 }, (_, i) =>
      i === 0 ? { id: 'x', changed: true } : pass('p' + i, i < 200),
    ),
  )
  assert.equal(incomplete.eligible, false)
  assert.ok(incomplete.reasons.includes('incomplete'))
  const losing = evaluateAdaptive(
    Array.from({ length: 240 }, (_, i) => ({
      ...pass('l' + i, i < 200),
      proposedOk: i >= 10,
    })),
  )
  assert.equal(losing.eligible, false)
  assert.ok(losing.reasons.includes('regression') || losing.reasons.includes('quality'))
  const slow = evaluateAdaptive(
    Array.from({ length: 240 }, (_, i) => ({
      ...pass('t' + i, i < 200),
      proposedMs: 20,
    })),
  )
  assert.equal(slow.eligible, false)
  assert.ok(slow.reasons.includes('latency'))
  const ok = evaluateAdaptive(Array.from({ length: 240 }, (_, i) => pass('ok' + i, i < 200)))
  assert.equal(ok.eligible, true)
  assert.equal(ok.shadowAgreementIsAccuracy, false)
})

test('level-50 reference evidence can hold a level-25 margin without changing dispatch by itself', () => {
  const db = new Ledger()
  for (const ref of [...extraction, ...extractionLevels.filter((row) => row.level === 2)])
    db.saveProbe('fp', referenceSuite, ref.digest, { id: ref.id, outcome: 'pass', ms: 1 })
  const prompt = 'Extract the order number. Record: 427'
  const messages = [user(prompt)]
  const compared = capabilityShadow(requestShadow({ messages }, analyze(messages)), [
    {
      kind: 'local',
      origin: 'http://127.0.0.1:9',
      model: 'local',
      fingerprint: 'fp',
      eta: 1,
      quality: 0.8,
    },
  ], db)
  const curve = compared.candidates[0].curves.find((c) => c.source === 'references' && c.track === 'extraction')
  assert.equal(curve?.lower, 50)
  assert.equal(compared.candidates[0].margin.status, 'holds')
  db.close()
})

test('frozen v3 live paired report stays ineligible with no changed decisions and does not change dispatch', async (t) => {
  const live = JSON.parse(readFileSync(new URL('../docs/results/m9-paired-v3.json', import.meta.url), 'utf8'))
  const report = evaluateAdaptive(live.rows)
  assert.equal(live.holdoutDigest, holdoutV3Digest)
  assert.equal(report.eligible, false)
  assert.equal(report.changed, 0)
  assert.equal(report.losses, 0)
  assert.deepEqual(report.reasons, ['changed-short', 'quality', 'regression', 'latency'])
  assert.equal(report.shadowAgreementIsAccuracy, false)

  const engine = await fake(['427'])
  const ledger = new Ledger()
  const models = [
    {
      kind: 'local' as const,
      origin: engine.url,
      model: 'live',
      fingerprint: 'fp0',
      cost: 0,
      quality: 0.8,
      eta: 0.2,
    },
    {
      kind: 'local' as const,
      origin: 'http://127.0.0.1:9',
      model: 'other',
      fingerprint: 'fp1',
      cost: 0,
      quality: 0.8,
      eta: 1,
    },
  ]
  const server = gateway('', '', { ledger, models, policy: {} })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    engine.close()
  })
  const response = await post(url, {
    model: 'auto',
    messages: [user('Extract the order number. Record: 427')],
  })
  assert.equal(response.status, 200)
  assert.equal(engine.requests.length, 1)
  assert.equal((engine.requests[0].body as { model: string }).model, 'live')
})

test('frozen v2 live paired report stays ineligible on latency and does not change dispatch', async (t) => {
  const live = JSON.parse(readFileSync(new URL('../docs/results/m9-paired-v2.json', import.meta.url), 'utf8'))
  const report = evaluateAdaptive(live.rows)
  assert.equal(live.holdoutDigest, holdoutV2Digest)
  assert.equal(report.eligible, false)
  assert.equal(report.changed, 200)
  assert.equal(report.losses, 0)
  assert.deepEqual(report.reasons, ['latency'])
  assert.equal(report.shadowAgreementIsAccuracy, false)

  const engine = await fake(['427'])
  const ledger = new Ledger()
  const models = [
    {
      kind: 'local' as const,
      origin: engine.url,
      model: 'live',
      fingerprint: 'fp0',
      cost: 0,
      quality: 0.8,
      eta: 0.2,
    },
    {
      kind: 'local' as const,
      origin: 'http://127.0.0.1:9',
      model: 'other',
      fingerprint: 'fp1',
      cost: 0,
      quality: 0.8,
      eta: 1,
    },
  ]
  const server = gateway('', '', { ledger, models, policy: {} })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    engine.close()
  })
  const response = await post(url, {
    model: 'auto',
    messages: [user('Extract the order number. Record: 427')],
  })
  assert.equal(response.status, 200)
  assert.equal(engine.requests.length, 1)
  assert.equal((engine.requests[0].body as { model: string }).model, 'live')
})

test('frozen live paired report stays ineligible and does not change dispatch', async (t) => {
  const live = JSON.parse(readFileSync(new URL('../docs/results/m9-paired-live.json', import.meta.url), 'utf8'))
  const report = evaluateAdaptive(live.rows)
  assert.equal(live.holdoutDigest, holdoutDigest)
  assert.equal(report.eligible, false)
  assert.equal(report.changed, 120)
  assert.equal(report.losses, 0)
  assert.ok(report.reasons.includes('changed-short'))
  assert.ok(report.reasons.includes('regression'))
  assert.equal(report.shadowAgreementIsAccuracy, false)

  const engine = await fake(['427'])
  const ledger = new Ledger()
  const models = [
    {
      kind: 'local' as const,
      origin: engine.url,
      model: 'live',
      fingerprint: 'fp0',
      cost: 0,
      quality: 0.8,
      eta: 0.2,
    },
    {
      kind: 'local' as const,
      origin: 'http://127.0.0.1:9',
      model: 'other',
      fingerprint: 'fp1',
      cost: 0,
      quality: 0.8,
      eta: 1,
    },
  ]
  const server = gateway('', '', { ledger, models, policy: {} })
  const url = await listen(server)
  t.after(() => {
    server.close()
    server.closeAllConnections()
    engine.close()
  })
  const response = await post(url, {
    model: 'auto',
    messages: [user('Extract the order number. Record: 427')],
  })
  assert.equal(response.status, 200)
  assert.equal(engine.requests.length, 1)
  assert.equal((engine.requests[0].body as { model: string }).model, 'live')
})
