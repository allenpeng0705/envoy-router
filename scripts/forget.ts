import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Ledger } from '../src/ledger.ts'

const fingerprint = process.argv[2]
if (!/^[0-9a-f]{64}$/.test(fingerprint ?? '')) throw Error('Provide one complete deployment fingerprint')
const path = process.env.LEDGER_PATH || join(homedir(), '.envoy-router', 'history.db')
if (!existsSync(path)) throw Error('Ledger does not exist')
const ledger = new Ledger(path)
try {
  console.log('Cleared evidence rows:', ledger.forget(fingerprint))
} finally {
  ledger.close()
}
