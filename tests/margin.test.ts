import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze, type Deployment } from '../src/plan.ts'
import { Ledger } from '../src/ledger.ts'
import { requestShadow } from '../src/request-score.ts'
import { extraction, referenceSuite } from '../src/reference-bank.ts'
import { capabilityShadow, curves } from '../src/capability.ts'
import { applyMargin, marginVersion } from '../src/margin.ts'

const user = (content: string) => ({ role: 'user', content })
const local = (fingerprint: string, extra: Partial<Deployment> = {}): Deployment => ({
  kind: 'local',
  origin: 'http://127.0.0.1:9',
  model: 'local',
  fingerprint,
  eta: 1,
  quality: 0.8,
  ...extra,
})
function assess(prompt: string) {
  const messages = [user(prompt)]
  return requestShadow({ messages }, analyze(messages))
}
function passReferences(db: Ledger, fingerprint: string) {
  for (const ref of extraction)
    db.saveProbe(fingerprint, referenceSuite, ref.digest, { id: ref.id, outcome: 'pass', ms: 1 })
}

test('M9.5 charges buffer, request uncertainty and drift once on a comparable curve', () => {
  const comparable = {
    track: 'extraction' as const,
    point: 25,
    source: 'references' as const,
    validator: 'explicit-number-v1',
    capability: 75 as const,
    lower: 50 as const,
    gap: 50,
    uncertainty: 25,
    conservativeGap: 25,
    status: 'comparable' as const,
  }
  const held = applyMargin(comparable, { request: 'checked-pattern', provisional: false })
  assert.equal(held.version, marginVersion)
  assert.equal(held.modelUncertainty, 25)
  assert.equal(held.buffer, 10)
  assert.equal(held.requestUncertainty, 0)
  assert.equal(held.driftPenalty, 0)
  assert.equal(held.margin, 35)
  assert.equal(held.headroom, 15)
  assert.equal(held.status, 'holds')
  const cold = applyMargin(comparable, { request: 'heuristic', provisional: true })
  assert.equal(cold.requestUncertainty, 10)
  assert.equal(cold.driftPenalty, 10)
  assert.equal(cold.margin, 55)
  assert.equal(cold.headroom, -5)
  assert.equal(cold.status, 'short')
})

test('M9.5 missing bounds and unmeasured rows stay insufficient and never invent headroom', () => {
  for (const status of ['insufficient-bound', 'unmeasured', 'missing-curve', 'exceeds', 'below-bound'] as const) {
    const row = applyMargin(
      {
        track: 'extraction',
        point: 25,
        source: 'probes',
        validator: 'exact-v1',
        capability: status === 'unmeasured' || status === 'missing-curve' ? null : 25,
        lower: null,
        gap: null,
        uncertainty: null,
        conservativeGap: null,
        status,
      },
      { request: 'heuristic', provisional: false },
    )
    assert.equal(row.status, 'insufficient')
    assert.equal(row.headroom, null)
    assert.equal(row.margin, null)
  }
})

test('M9.5 current reference evidence cannot hold a request after the cold margin', () => {
  const db = new Ledger()
  passReferences(db, 'fp')
  const shadow = assess('Extract the order number. Record: 427')
  const compared = capabilityShadow(shadow, [local('fp')], db)
  const candidate = compared.candidates[0]
  assert.equal(candidate.status, 'clears')
  assert.equal(candidate.margin.status, 'short')
  const reference = candidate.margin.rows.find((r) => r.source === 'references')
  assert.equal(reference?.status, 'short')
  assert.ok((reference?.headroom ?? 0) < 0)
  const empty = capabilityShadow(shadow, [local('other', { provisional: true })], db)
  assert.equal(empty.candidates[0].margin.status, 'insufficient')
  assert.equal(curves(local('fp'), db).some((c) => c.lower === 25), true)
})
