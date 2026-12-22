import { detectHardware } from './hardware.ts'
import { localEndpoint } from './adapter.ts'
import type { Ledger } from './ledger.ts'

export async function discoverLocal(
  origins: string[],
  ledger: Ledger,
  requested = '',
  allowCache = false,
  onRejected?: () => void,
  batch?: Map<string, Promise<any>>,
) {
  const candidates = await Promise.all(
    origins.map(async (origin) => {
      const url = localEndpoint(origin)
      const reject = () => {
        onRejected?.()
        ledger.invalidate(url, requested)
        return undefined
      }
      const remoteName = (name: string) => /[-:]cloud$/i.test(name.trim())
      if (requested && remoteName(requested)) return reject()
      const signal = AbortSignal.timeout(1500)
      const fetchPath = async (path: string) => {
        const res = await fetch(url + path, { signal, redirect: 'error' })
        if (!res.ok) {
          await res.body?.cancel()
          return
        }
        return res.json()
      }
      const read = (path: string) => {
        const cached = batch?.get(url + path)
        if (cached) return cached
        const pending = fetchPath(path)
        batch?.set(url + path, pending)
        return pending
      }
      try {
        const data = (await read('/v1/models'))?.data
        if (Array.isArray(data)) {
          if (!requested && data.length > 1) return reject()
          const row = requested ? data.find((m) => m?.id === requested) : data[0]
          if (requested && data.length && !row) return reject()
          if (typeof row?.id === 'string' && row.id.trim()) {
            if (remoteName(row.id) || row.remote_host || row.remote_model) return reject()
            // Endpoint-wide settings cannot identify an individual model in a shared catalog.
            const props = data.length === 1 ? await read('/props').catch(() => undefined) : undefined
            const limits = [row.context_length, props?.default_generation_settings?.n_ctx].filter(
              (x) => Number.isSafeInteger(x) && x > 0,
            )
            const context = limits.length ? Math.min(...limits) : undefined
            const settings = props?.default_generation_settings
            const tags = url.endsWith(':11434')
              ? await read('/api/tags').catch(() => undefined)
              : undefined
            const tag = Array.isArray(tags?.models)
              ? tags.models.find((t: { name: string }) => t.name === row.id)
              : undefined
            if (tag?.remote_host || tag?.remote_model) return reject()
            const localTag = typeof tag?.digest === 'string' && tag.digest.length > 0 && tag?.size > 0
            // Device objects can contain changing queue and memory statistics.
            const stable = (value: unknown) =>
              typeof value === 'string' || typeof value === 'number' ? value : undefined
            const metadata = {
              hardware: await detectHardware(),
              engine: row.owned_by,
              backend: [
                row.backend,
                props?.backend,
                props?.n_gpu_layers,
                settings?.n_gpu_layers,
                row.device,
              ].map(stable),
              architecture: row.meta?.architecture ?? row.architecture?.name,
              adapter: row.adapter_digest ?? props?.adapter_digest,

              revision: [tag?.digest, row.digest, row.sha256, props?.model_digest, row.revision].find(
                (v) => typeof v === 'string' && v.trim(),
              ),
              modelRevision: row.revision,
              quantization:
                tag?.details?.quantization_level ??
                row.quantization ??
                row.details?.quantization_level ??
                row.meta?.ftype,
              runtime: props?.build_info ?? row.runtime_version,
              template: props?.chat_template,
              weights: [props?.model_path, row.meta?.size, row.meta?.n_params, row.meta?.vocab_type],
              sampling: {
                temperature: settings?.params?.temperature,
                top_p: settings?.params?.top_p,
                top_k: settings?.params?.top_k,
              },
            }
            ledger.remember(url, row.id, context)
            return {
              origin: url,
              model: String(row.id),
              metadata,
              localTag,
              context,
              structured: typeof props?.build_info === 'string' && !!props?.default_generation_settings,
            }
          }
        }
      } catch {
        /* Only explicitly configured endpoints may reuse a cached identity. */
      }
      const cached = allowCache ? ledger.cached(url, requested) : undefined
      if (cached && !remoteName(cached.model) && (!requested || cached.model === requested))
        return { origin: url, ...cached, structured: false, metadata: undefined, localTag: false }
    }),
  )
  const matches = candidates.filter((m) => !!m)
  if (matches.length === 1) return matches[0]
}

// Fall back to the most recent measured throughput when a busy llama.cpp
// slot exposes remaining tokens rather than a wait estimate.
export async function slots(origin: string, rate?: number) {
  try {
    const res = await fetch(localEndpoint(origin) + '/slots', {
      redirect: 'error',
      signal: AbortSignal.timeout(100),
    })
    if (!res.ok) {
      await res.body?.cancel()
      return
    }
    const list = await res.json()
    if (!Array.isArray(list) || !list.length || list.some((s) => typeof s?.is_processing !== 'boolean'))
      return
    if (list.some((s) => !s.is_processing)) return { busy: false, queue: 0 }
    const waits = list.map((s) => {
      if (Number.isFinite(s.estimated_wait_ms) && s.estimated_wait_ms >= 0)
        return s.estimated_wait_ms / 1000
      const left = s.next_token?.n_remain ?? s.n_remaining
      return rate && Number.isFinite(left) && left > 0 ? left / rate : undefined
    })
    return { busy: true, queue: waits.every((n) => n !== undefined) ? Math.min(...waits) : undefined }
  } catch {
    return
  }
}
