import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { cloudConfig, runWorkload, recordWorkload } from '../src/workloads.ts'
import { identity } from '../src/profile.ts'
import { Ledger } from '../src/ledger.ts'
import { discoverLocal } from '../src/discovery.ts'
import { smoke } from '../tests/baseline.ts'
async function main() {
  const args = process.argv.slice(2)
  const record = args.includes('--record')
  const [engine, url, model] = args.filter((a) => a !== '--record')
  const report = async (target: Parameters<typeof runWorkload>[0], fp?: string) => {
    const r = await runWorkload(target)
    if (record) {
      if (!fp || !process.env.LEDGER_PATH)
        throw Error('Recording requires a discovered local server and explicit LEDGER_PATH')
      const db = new Ledger(process.env.LEDGER_PATH)
      try {
        recordWorkload(db, fp, r)
      } finally {
        db.close()
      }
    }
    console.log(JSON.stringify(r, null, 2))
    if (r.total.errors || r.skipped || r.rows.some((x) => x.status === 'declined')) process.exitCode = 1
  }
  if (
    record &&
    (engine === 'pinned' ||
      engine === 'cloud' ||
      !process.env.LEDGER_PATH ||
      process.env.LEDGER_PATH === ':memory:')
  )
    throw Error('Use --record with a running local engine and a persistent LEDGER_PATH')
  if (engine === 'cloud') {
    const env = parseEnv(readFileSync(join(homedir(), '.envoy-router', 'validation.env'), 'utf8'))
    return report(
      cloudConfig({
        ...env,
        VALIDATION_BILLING: process.env.VALIDATION_BILLING,
        ALLOW_PAID_VALIDATION: process.env.ALLOW_PAID_VALIDATION,
        VALIDATION_BUDGET: process.env.VALIDATION_BUDGET,
        VALIDATION_CALL_MAX: process.env.VALIDATION_CALL_MAX,
      }),
    )
  }
  if (engine === 'pinned' && url)
    return smoke(url, async () =>
      report({ engine: 'llama.cpp', url: 'http://127.0.0.1:8080', model: 'm1-pinned' }),
    )
  if (!['llama.cpp', 'ollama', 'strata'].includes(engine))
    throw Error('Expected llama.cpp, ollama, strata, pinned or cloud')
  const ledger = new Ledger()
  try {
    const match = await discoverLocal(
      [url ?? 'http://127.0.0.1:' + (engine === 'ollama' ? 11434 : 8080)],
      ledger,
      model,
    )
    if (!match) throw Error('No unambiguous local model found. Check server URL and model ID.')
    const max = Number(process.env.LOCAL_CONTEXT ?? Infinity)
    const context = match.context ? Math.min(match.context, max) : Number.isFinite(max) ? max : undefined
    const { fingerprint } = identity(
      { kind: 'local', model: match.model, origin: match.origin, context },
      { ...match.metadata, override: process.env.LOCAL_REVISION },
    )
    await report({ engine, url: match.origin, model: match.model }, fingerprint)
  } finally {
    ledger.close()
  }
}
main().catch((e) => {
  console.error(
    process.argv[2] === 'cloud'
      ? 'Cloud validation blocked. Check validation.env, HTTPS base URL, authorization and budget settings.'
      : e.message,
  )
  process.exitCode = 1
})
