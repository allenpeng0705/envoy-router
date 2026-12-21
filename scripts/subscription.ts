import { randomBytes } from 'node:crypto'
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { parseEnv } from 'node:util'
import { apiBase } from '../src/adapter.ts'

// Opt-in only. Never print either credential or pass secrets as CLI arguments.
const dir = join(homedir(), '.envoy-router')
const config = parseEnv(readFileSync(join(dir, 'validation.env'), 'utf8'))
const { OPENAI_BASE_URL, OPENAI_MODEL, OPENAI_API_KEY } = config
if (!OPENAI_BASE_URL || !OPENAI_MODEL || !OPENAI_API_KEY) throw Error('Incomplete validation.env')
let base: string
try {
  base = apiBase(OPENAI_BASE_URL)
} catch {
  throw Error('Expected an HTTPS API base')
}
const path = join(dir, 'client-token')
if (!process.env.ENVOY_CLIENT_TOKEN && !existsSync(path))
  writeFileSync(path, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' })
Object.assign(process.env, {
  ENVOY_OPENAI: '0',
  ALLOW_PRIVATE_HTTPS: '1',
  REMOTE_BILLING: 'subscription',
  REMOTE_URL: base,
  REMOTE_MODEL: OPENAI_MODEL,
  REMOTE_TOKEN: OPENAI_API_KEY,
  ENVOY_CLIENT_TOKEN: process.env.ENVOY_CLIENT_TOKEN || readFileSync(path, 'utf8').trim(),
  LEDGER_PATH: process.env.LEDGER_PATH || join(dir, 'history.db'),
})
await import('../src/server.ts')
