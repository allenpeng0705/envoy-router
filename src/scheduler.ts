import { nextVariant, variantSuite } from './evolution.ts'
import { slots } from './discovery.ts'
import { freemem } from 'node:os'
import { generate } from './adapter.ts'
import { supportedCount, manifest, check, probeMessages } from './evaluation.ts'
import type { Ledger } from './ledger.ts'
import type { Deployment } from './plan.ts'
import { fresh, measure, selectNext } from './profile.ts'

export class Scheduler {
  private timer?: NodeJS.Timeout
  private running?: AbortController
  private foreground = 0
  private stopped = false
  private sent = 0
  private failures = 0
  private lastInteractive = 0
  private target?: string
  private targetLevel = 1
  private lastFingerprint?: string
  private windowStart = Date.now()
  private ledger: Ledger
  private get: () => Deployment | undefined
  private mode: 'quick' | 'full'
  private idleMs?: number
  private startupLeft = 0
  private limit: number
  constructor(
    ledger: Ledger,
    get: () => Deployment | undefined,
    mode: 'quick' | 'full',
    idleMs?: number,
    limit = supportedCount,
  ) {
    this.ledger = ledger
    this.get = get
    this.mode = mode
    this.idleMs = idleMs
    this.limit = limit
  }
  status() {
    return {
      mode: this.get() ? this.mode : 'off',
      startupRemaining: this.startupLeft,
      dispatched: this.sent,
      limit: this.limit,
      running: !!this.running,
      foreground: this.foreground,
    }
  }
  begin() {
    this.foreground++
    clearTimeout(this.timer)
    this.running?.abort()
  }
  end() {
    this.foreground--
    this.lastInteractive = performance.now()
    this.schedule()
  }
  prioritize(family: string, level = 1) {
    this.target = family
    this.targetLevel = level
    const model = this.get()
    if (this.mode === 'full' && model?.fingerprint) {
      const completed = new Set(fresh(model, this.ledger).map((c) => c.id))
      const band = manifest.cases.filter(
        (c) => c.family === family && c.level === level && c.family !== 'coding',
      )
      this.startupLeft =
        Math.min(3, band.length) - Math.min(3, band.filter((c) => completed.has(c.id)).length)
    }
  }
  stop() {
    this.stopped = true
    clearTimeout(this.timer)
    this.running?.abort()
  }
  changed() {
    if (Date.now() - this.windowStart >= 3600000) {
      this.sent = 0
      this.windowStart = Date.now()
    }
    if (this.get()?.fingerprint !== this.lastFingerprint) {
      clearTimeout(this.timer)
      this.timer = undefined
      const model = this.get()
      this.startupLeft =
        model?.fingerprint && this.mode === 'full'
          ? Math.max(0, 3 - fresh(model, this.ledger).length)
          : 0
      this.running?.abort()
      this.failures = 0
      this.target = undefined
      this.targetLevel = 1
      this.lastFingerprint = this.get()?.fingerprint
    }
    if (!this.timer) this.schedule()
  }
  private get delayMs() {
    return this.idleMs ?? (this.startupLeft > 0 ? 150 : 3000)
  }
  schedule() {
    if (this.stopped || this.foreground || this.running || this.sent >= this.limit) return
    clearTimeout(this.timer)
    const idle = Math.max(0, this.lastInteractive + this.delayMs - performance.now())
    const delay = Math.max(
      this.sent === 0 ? this.delayMs : 30,
      idle,
      this.failures ? Math.min(60000, 1000 * 2 ** this.failures) : 0,
    )
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.step().catch(() => {
        this.stop()
        console.error('Local evaluation paused after storage error')
      })
    }, delay)
    this.timer.unref()
  }
  private async step() {
    const m = this.get()
    if (
      this.stopped ||
      this.foreground ||
      this.running ||
      !m?.fingerprint ||
      m.kind !== 'local' ||
      this.sent >= this.limit
    )
      return
    const rows = fresh(m, this.ledger)
    const reference = selectNext(rows, this.mode, this.target, this.targetLevel)
    const variant = reference
      ? undefined
      : nextVariant(this.ledger, m.fingerprint, Date.now() - (m.provisional ? 3600000 : 604800000))
    const c = reference ?? variant
    if (!c) return
    // Keep the requested family through quick screening and interruptions.
    // selectNext falls back to the general bank once this family is complete.
    if (m.structured) {
      const state = await slots(m.origin)
      if (this.foreground || this.running || this.stopped || this.get()?.fingerprint !== m.fingerprint)
        return
      if (state?.busy || this.lastInteractive + this.delayMs > performance.now()) {
        this.lastInteractive = performance.now()
        this.schedule()
        return
      }
    }
    const fingerprint = m.fingerprint
    const meta = variant ?? manifest.cases.find((v) => v.id === c.id)!
    const controller = new AbortController()
    this.running = controller
    this.sent++
    const start = performance.now()
    let outcome = 'error'
    let response
    try {
      response = await generate(
        m.origin,
        m.model,
        probeMessages(c),
        AbortSignal.any([controller.signal, AbortSignal.timeout(manifest.timeoutMs)]),
        undefined,
        false,
        128,
      )
      const choice = response.choices[0]
      outcome = choice.finish_reason === 'length' ? 'fail' : check(c, choice.message.content)
    } catch {
      /* Transport failure is not evidence of correctness. */
    }
    this.running = undefined
    if (!controller.signal.aborted && !this.stopped && this.get()?.fingerprint === fingerprint) {
      this.startupLeft = Math.max(0, this.startupLeft - 1)
      this.failures = outcome === 'error' ? this.failures + 1 : 0
      this.ledger.saveProbe(fingerprint, variant ? variantSuite : manifest.suite, meta.digest, {
        id: c.id,
        outcome,
        ...measure(response, Math.round(performance.now() - start)),
        phase: rows.length ? 'warm' : 'first',
        freeRamMiB: Math.round(freemem() / 1048576),
      })
    }
    this.schedule()
  }
}
