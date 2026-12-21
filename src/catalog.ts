import { readFile, rename, writeFile, mkdir, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { catalog as openai } from './cloud.ts'
import type { Deployment } from './plan.ts'

type Entry = {
  origin: string
  model: string
  revision?: string
  context: number
  source: string
  asOf: string
}
type Snapshot = { version: number; entries: Entry[] }
const asOf = '2026-12-21'
const bundled: Entry[] = [
  { origin: openai.origin, model: openai.model, context: openai.context, source: openai.source, asOf },
  {
    origin: 'https://api.deepseek.com/v1',
    model: 'deepseek-v4-pro',
    context: 1000000,
    source: 'https://api-docs.deepseek.com/quick_start/pricing/',
    asOf,
  },
  ...['Qwen3.5-0.8B', 'Qwen3.5-9B'].flatMap((id) =>
    [id, 'Qwen/' + id, id + '-Q4_K_M.gguf'].map((model) => ({
      origin: 'local',
      model,
      context: 262144,
      source: 'https://huggingface.co/Qwen/' + id,
      asOf,
    })),
  ),
]
function validate(raw: string): Snapshot {
  if (raw.length > 1048576) throw Error('Oversized catalog')
  const data = JSON.parse(raw)
  if (
    !Number.isSafeInteger(data?.version) ||
    data.version < 1 ||
    !Array.isArray(data.entries) ||
    !data.entries.length ||
    data.entries.length > 2048
  )
    throw Error('Invalid snapshot')
  const keys = new Set<string>()
  for (const e of data.entries) {
    if (
      !e ||
      typeof e.model !== 'string' ||
      !e.model.trim() ||
      typeof e.origin !== 'string' ||
      typeof e.source !== 'string' ||
      (e.revision !== undefined && (typeof e.revision !== 'string' || !e.revision.trim())) ||
      !Number.isSafeInteger(e.context) ||
      e.context <= 0 ||
      typeof e.asOf !== 'string' ||
      !/^\d{4}-\d\d-\d\d$/.test(e.asOf) ||
      new Date(e.asOf).toISOString().slice(0, 10) !== e.asOf ||
      Object.keys(e).some(
        (k) => !['origin', 'model', 'context', 'source', 'asOf', 'revision'].includes(k),
      )
    )
      throw Error('Invalid catalog entry')
    for (const url of e.origin === 'local' ? [e.source] : [e.origin, e.source]) {
      const u = new URL(url)
      if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash)
        throw Error('Expected public HTTPS metadata')
    }
    const key = JSON.stringify([e.origin, e.model, e.revision])
    if (keys.has(key)) throw Error('Duplicate model')
    keys.add(key)
  }
  return { version: data.version, entries: data.entries }
}
// Only accept limits from the catalog. It cannot change a destination, credential,
// price, billing mode, feature permission or quality score.
export class ModelCatalog {
  private data: Snapshot = { version: 0, entries: [] }
  private cache: string
  private source?: string
  constructor(cache: string, source?: string) {
    this.cache = cache
    this.source = source
  }
  async refresh() {
    if (!this.data.version) {
      try {
        this.data = validate(await readFile(this.cache, 'utf8'))
      } catch {
        /* Bundled fallback. */
      }
    }
    if (!this.source) return false
    const tmp = this.cache + '.' + randomUUID()
    try {
      const snapshot = validate(await readFile(this.source, 'utf8'))
      if (snapshot.version <= this.data.version) return false
      await mkdir(dirname(this.cache), { recursive: true })
      await writeFile(tmp, JSON.stringify(snapshot), { flag: 'wx', mode: 0o600 })
      await rename(tmp, this.cache)
      this.data = snapshot
      return true
    } catch {
      await unlink(tmp).catch(() => {})
      return false
    }
  }
  apply(m: Deployment): Deployment {
    const origin = m.kind === 'local' ? 'local' : m.origin
    const matches = (e: Entry) =>
      e.origin === origin && e.model === m.model && (!e.revision || e.revision === m.revision)
    const rows = this.data.entries.filter(matches)
    const entry = rows.find((e) => e.revision) ?? rows[0]
    const base = bundled.find(matches)
    const info = entry ?? base
    if (!info) return m
    return {
      ...m,
      context: Math.min(m.context ?? Infinity, info.context, base?.context ?? Infinity),
      catalog: {
        version: entry ? this.data.version : 0,
        source: info.source,
        asOf: info.asOf,
        context: info.context,
      },
    }
  }
}
