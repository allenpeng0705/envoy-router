import { existsSync, statSync, mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import { exercise } from '../tests/m3-live.ts'
import { acquire } from './setup-local.ts'
import releases from './releases.json' with { type: 'json' }
import { runWorkload } from '../src/workloads.ts'

const archive = {
  name: 'ollama-0.40.25.zip',
  size: 1808745969,
  sha256: '200af8fb0c11526e1f35fff6302edd18908e571da77d30a228eeed49a73b0ec1',
  url: 'https://github.com/ollama/ollama/releases/download/v0.40.25/ollama-windows-amd64.zip',
}
const model = releases.find((r) => r.name === 'Qwen3.5-0.8B-Q4_K_M.gguf')!
async function main() {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw Error('Use validate -- ollama with a running server on this platform')
  const cache = join(process.env.LOCALAPPDATA!, 'envoy-router-dev')
  mkdirSync(cache, { recursive: true })
  const zip = join(cache, archive.name)
  if (process.argv.includes('--wait')) {
    const deadline = Date.now() + 24 * 3600000
    while (!existsSync(zip) || statSync(zip).size < archive.size) {
      if (Date.now() > deadline) throw Error('Download did not complete in 24 hours')
      await delay(30000)
    }
  }
  const checked = await acquire(cache, archive)
  const gguf = await acquire(cache, model)
  const dir = mkdtempSync(join(cache, 'ollama-test-'))
  execFileSync('tar', ['-xf', checked, '-C', dir], { windowsHide: true })
  const binary = join(dir, 'ollama.exe')
  const host = '127.0.0.1:18941'
  const url = 'http://' + host
  const env = {
    ...process.env,
    OLLAMA_HOST: host,
    OLLAMA_MODELS: join(cache, 'validation-models'),
    OLLAMA_NO_CLOUD: '1',
    OLLAMA_CONTEXT_LENGTH: '4096',
    CUDA_VISIBLE_DEVICES: '-1',
  }
  const server = spawn(binary, ['serve'], { env, windowsHide: true, stdio: 'ignore' })
  const exit = once(server, 'exit')
  try {
    let ready = false
    for (let i = 0; i < 60; i++) {
      await delay(500)
      if (server.exitCode !== null) throw Error('Ollama failed to start on the dedicated loopback port')
      ready = await fetch(url + '/api/version', { signal: AbortSignal.timeout(1000), redirect: 'error' })
        .then((r) => r.ok)
        .catch(() => false)
      if (ready) break
    }
    if (!ready) throw Error('Ollama startup timeout')
    const file = join(dir, 'Modelfile')
    writeFileSync(
      file,
      'FROM "' + gguf.split(String.fromCharCode(92)).join('/') + '"\nPARAMETER num_ctx 4096\n',
    )
    execFileSync(binary, ['create', 'envoy-qwen-test', '-f', file], {
      env,
      windowsHide: true,
      timeout: 180000,
      stdio: 'ignore',
    })
    const report = await runWorkload({ engine: 'ollama', url, model: 'envoy-qwen-test' })
    mkdirSync('dist', { recursive: true })
    writeFileSync('dist/workload-ollama.json', JSON.stringify(report, null, 2))
    console.log(report.total)
    if (report.total.errors) process.exitCode = 1
    if (process.argv.includes('--compatibility')) {
      await exercise(url, 'envoy-qwen-test', true)
    }
  } finally {
    if (server.exitCode === null) server.kill()
    await exit
  }
}
if (import.meta.main) await main()
