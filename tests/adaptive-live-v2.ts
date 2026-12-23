import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { generate, localEndpoint, refused } from '../src/adapter.ts'
import { discoverLocal } from '../src/discovery.ts'
import { identity } from '../src/profile.ts'
import { Ledger } from '../src/ledger.ts'
import { extraction as level25, gradeReference, referenceSuite } from '../src/reference-bank.ts'
import { extractionLevels } from '../src/extraction-levels.ts'
import { adaptiveHoldoutV2, holdoutV2Digest } from '../src/adaptive-holdout-v2.ts'
import { analyze, plan, type Deployment } from '../src/plan.ts'
import { requestShadow } from '../src/request-score.ts'
import { capabilityShadow } from '../src/capability.ts'
import { propose } from '../src/paired.ts'
import { evaluateAdaptive } from '../src/adaptive-gates.ts'
import { listen } from './fake.ts'

const llamaOrigin = process.argv[2] ?? 'http://127.0.0.1:8080'
const llamaModel = process.argv[3] ?? 'router-test'
const strataOrigin = process.argv[4] ?? 'http://127.0.0.1:18794'
const strataModel = process.argv[5] ?? 'inkling-2-mini-sq-20'
const out = process.argv[6] ?? 'docs/results/m9-paired-v2.json'
const priorPath = 'docs/results/m9-paired-live.json'
const key =
  process.env.STRATA_API_KEY ??
  JSON.parse(
    readFileSync(
      process.env.STRATA_LAUNCH ??
        `${process.env.HOME}/.envoyhome/local-engine/strata-xdg/state/strata/launch/sq-20-128k.json`,
      'utf8',
    ),
  ).api_key
assert.equal(typeof key, 'string')

async function proxy(target: string, token?: string) {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk as Buffer)
    const raw = Buffer.concat(chunks)
    const upstream = await fetch(target + req.url, {
      method: req.method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: req.method === 'POST' ? raw : undefined,
    })
    const text = await upstream.text()
    res.writeHead(upstream.status, { 'content-type': 'application/json' })
    res.end(text)
  })
  return { url: await listen(server), close: () => server.close() }
}

async function ask(origin: string, model: string, prompt: string) {
  const start = performance.now()
  const response = await generate(
    origin,
    model,
    [{ role: 'user', content: prompt }],
    AbortSignal.timeout(30000),
    undefined,
    false,
    128,
  )
  const choice = response.choices[0]
  const answer =
    refused(response) || choice.finish_reason === 'length' ? '' : String(choice.message.content ?? '').trim()
  return { answer, ms: performance.now() - start }
}

async function bind(origin: string, model: string) {
  const db = new Ledger()
  try {
    const match = await discoverLocal([localEndpoint(origin)], db, model)
    assert(match?.metadata && match.model === model)
    return identity({ kind: 'local', model, origin, context: match.context }, match.metadata)
  } finally {
    db.close()
  }
}

const evidence = [...level25, ...extractionLevels]
const saved = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { holdoutDigest: holdoutV2Digest, engines: {} }
assert.equal(saved.holdoutDigest, holdoutV2Digest)

const strata = await proxy(strataOrigin, key)
const engines = [
  { id: 'llama', origin: llamaOrigin, model: llamaModel },
  { id: 'strata', origin: strata.url, model: strataModel },
]

try {
  const prior = existsSync(priorPath) ? JSON.parse(readFileSync(priorPath, 'utf8')) : undefined
  for (const engine of engines) {
    const ident = await bind(engine.origin, engine.model)
    const state = (saved.engines[engine.id] ??= {
      fingerprint: ident.fingerprint,
      provisional: ident.provisional,
      evidence: {},
      holdout: {},
    })
    assert.equal(state.fingerprint, ident.fingerprint)
    if (
      engine.id === 'strata' &&
      prior?.engines?.strata?.fingerprint === ident.fingerprint &&
      !Object.keys(state.evidence).length
    ) {
      for (const ref of evidence) {
        const row = prior.engines.strata.evidence[ref.id]
        if (row?.digest === ref.digest) state.evidence[ref.id] = row
      }
    }
    for (const ref of evidence) {
      if (state.evidence[ref.id]) continue
      const result = await ask(engine.origin, engine.model, ref.prompt)
      state.evidence[ref.id] = {
        digest: ref.digest,
        outcome: gradeReference(ref, result.answer),
        ms: result.ms,
      }
      writeFileSync(out, JSON.stringify(saved, null, 2))
    }
    for (const row of adaptiveHoldoutV2) {
      if (state.holdout[row.id]) continue
      const result = await ask(engine.origin, engine.model, row.prompt)
      state.holdout[row.id] = {
        digest: row.digest,
        answer: result.answer,
        ok: result.answer === row.expected,
        ms: result.ms,
      }
      writeFileSync(out, JSON.stringify(saved, null, 2))
    }
    assert.deepEqual(await bind(engine.origin, engine.model), ident)
  }

  const db = new Ledger()
  const models: Deployment[] = engines.map((engine) => {
    const state = saved.engines[engine.id]
    const times = Object.values(state.evidence)
      .map((row: any) => row.ms as number)
      .sort((a, b) => a - b)
    const eta = times[Math.floor(times.length / 2)] / 1000
    for (const ref of evidence) {
      const row = state.evidence[ref.id]
      db.saveProbe(state.fingerprint, referenceSuite, ref.digest, {
        id: ref.id,
        outcome: row.outcome,
        ms: row.ms,
      })
    }
    return {
      kind: 'local' as const,
      origin: engine.origin,
      model: engine.model,
      fingerprint: state.fingerprint,
      provisional: state.provisional,
      deploymentId: engine.id,
      cost: 0,
      quality: 0.8,
      eta,
    }
  })

  const rows = adaptiveHoldoutV2.map((item) => {
    const messages = [{ role: 'user', content: item.prompt }]
    const task = analyze(messages)
    const baseline = plan(models, task, {})!
    const shadow = requestShadow({ messages }, task)
    const compared = capabilityShadow(shadow, models, db)
    const proposed = propose(baseline, models, compared)
    const baselineId = baseline.first.deploymentId!
    const proposedId =
      models.find((m) => m.fingerprint === proposed.fingerprint)?.deploymentId ?? proposed.fingerprint
    const base = saved.engines[baselineId].holdout[item.id]
    const next = saved.engines[proposedId].holdout[item.id]
    return {
      id: item.id,
      level: item.level,
      changed: proposed.changed,
      baseline: baselineId,
      proposed: proposedId,
      baselineOk: base?.ok,
      proposedOk: next?.ok,
      baselineMs: base?.ms,
      proposedMs: next?.ms,
      marginHolds: proposed.marginHolds,
    }
  })
  const report = evaluateAdaptive(rows)
  saved.models = models.map((m) => ({
    id: m.deploymentId,
    fingerprint: m.fingerprint,
    provisional: m.provisional,
    eta: m.eta,
  }))
  saved.curves = models.map((m) => ({
    id: m.deploymentId,
    evidencePasses: Object.values(saved.engines[m.deploymentId!].evidence).filter((r: any) => r.outcome === 'pass')
      .length,
    holdoutPasses: Object.values(saved.engines[m.deploymentId!].holdout).filter((r: any) => r.ok).length,
  }))
  saved.rows = rows
  saved.report = report
  writeFileSync(out, JSON.stringify(saved, null, 2))
  console.log(JSON.stringify({ holdoutDigest: holdoutV2Digest, report, curves: saved.curves, models: saved.models }, null, 2))
  db.close()
} finally {
  strata.close()
}
