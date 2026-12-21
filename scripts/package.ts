import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Build a standalone source distribution with its lockfile and offline fixtures.
// Avoid Node's restriction on running uncompiled TS from inside node_modules.
const milestone = process.argv[2]
if (!/^m[1-7]$/.test(milestone)) throw Error('Supply m1 through m7')
const files = [
  'README.md',
  'QuickStart.md',
  'LICENSE',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
]
for (const dir of ['src', 'scripts', 'examples', 'tests', 'docs']) {
  for (const item of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    if (/\.(ts|py|ps1|md|csv|json|jsonl)$/.test(item)) files.push(join(dir, item))
  }
}
mkdirSync('dist', { recursive: true })
execFileSync('tar', ['-czf', 'dist/envoy-router-' + milestone + '.tar.gz', ...files.sort()])
console.log('dist/envoy-router-' + milestone + '.tar.gz')
