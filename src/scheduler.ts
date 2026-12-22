import { nextReference } from './intelligence.ts'
import { referenceSuite, gradeReference } from './reference-bank.ts'
import { nextVariant, variantSuite } from './evolution.ts'
import { nextSummary, summarySuite, screenSignal } from './summary-screen.ts'
import { slots } from './discovery.ts'
import { freemem } from 'node:os'
import { generate, refused } from './adapter.ts'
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
  private rotation = new Map<string, number>()
  private summarySent = 0
  private summaryLimit: number
  private failures = 0
  private lastInteractive = 0
  private target?: string
  private targetLevel = 1
  private screenSummary = false
  private lastFingerprint?: string
  private windowStart = Date.now()
  private ledger: Ledger
  private get: () => Deployment | undefined
  private secondary: () => Deployment | undefined
  private cursor = 0
  private extra: (() => Deployment | undefined)[]
  private extraRevisions?: string
  private secondaryFingerprint?: string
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
    secondary: () => Deployment | undefined = () => undefined,
    summaryLimit = 3,
    extra: (() => Deployment | undefined)[] = [],
  ) {
    this.ledger = ledger
    this.get = get
    this.secondary = secondary
    this.extra = extra
    this.mode = mode
    this.idleMs = idleMs
    this.limit = limit
    this.summaryLimit = summaryLimit
  }
  status() {
    return {
      mode: this.get() || this.secondary() || this.extra.some((get) => get()) ? this.mode : 'off',
      startupRemaining: this.startupLeft,
      dispatched: this.sent + this.summarySent,
      capabilityDispatched: this.sent,
      summaryDispatched: this.summarySent,
      summaryLimit: this.summaryLimit,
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
  requestSummary() {
    if (this.mode === 'full' && this.get()?.fingerprint && this.summarySent < this.summaryLimit) {
      this.screenSummary = true
      if (!this.timer) this.schedule()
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
      this.rotation.clear()
      this.summarySent = 0
      this.windowStart = Date.now()
    }
    const revisions = JSON.stringify(this.extra.map((get) => get()?.fingerprint))
    if (this.extraRevisions !== revisions) {
      this.extraRevisions = revisions
      this.running?.abort()
    }
    if (this.secondaryFingerprint !== this.secondary()?.fingerprint) {
      this.secondaryFingerprint = this.secondary()?.fingerprint
      this.running?.abort()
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
      this.screenSummary = false
      this.lastFingerprint = this.get()?.fingerprint
    }
    if (!this.timer) this.schedule()
  }
  private get delayMs() {
    return this.idleMs ?? (this.startupLeft > 0 ? 150 : 3000)
  }
  schedule() {
    if (!this.canDispatch()) return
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
  private canDispatch() {
    return (
      !this.stopped &&
      !this.foreground &&
      !this.running &&
      (this.sent < this.limit || (this.screenSummary && this.summarySent < this.summaryLimit))
    )
  }
  private async step() {
    if (!this.canDispatch()) return
    const sources = [this.get, this.secondary, ...this.extra]
    for (let offset = 0; offset < sources.length; offset++) {
      const index = (this.cursor + offset) % sources.length
      const source = sources[index]
      const m = source()
      if (!m?.fingerprint || m.kind !== 'local') continue
      const rows = fresh(m, this.ledger)
      const primary = source === this.get
      const summary =
        primary && this.screenSummary && this.summarySent < this.summaryLimit
          ? nextSummary(m, this.ledger)
          : undefined
      if (primary && !summary) this.screenSummary = false
      if (!summary && this.sent >= this.limit) continue
      const baseline = summary ? undefined : selectNext(rows, this.mode, this.target, this.targetLevel)
      // Reserve startup and the requested baseline band. Interleave at most one
      // new reference per four dispatches on this model while baseline work remains.
      const position = this.rotation.get(m.fingerprint) ?? 0
      const opportunity =
        !summary &&
        this.mode === 'full' &&
        (!baseline || (rows.length >= 4 && baseline.family !== this.target && position % 4 === 0))
      const variant =
        baseline || summary
          ? undefined
          : nextVariant(this.ledger, m.fingerprint, Date.now() - (m.provisional ? 3600000 : 604800000))
      const extra =
        opportunity && !variant
          ? nextReference(m, this.ledger, this.target, this.targetLevel)
          : undefined
      const c = extra ?? baseline ?? variant
      if (!c && !summary) continue
      this.cursor = (index + 1) % sources.length
      // Keep the requested family through quick screening and interruptions.
      // selectNext falls back to the general bank once this family is complete.
      if (m.structured) {
        const state = await slots(m.origin)
        if (!this.canDispatch() || source()?.fingerprint !== m.fingerprint) return
        if (state?.busy || this.lastInteractive + this.delayMs > performance.now()) {
          this.lastInteractive = performance.now()
          this.schedule()
          return
        }
      }
      const fingerprint = m.fingerprint
      const meta = summary ?? extra ?? variant ?? manifest.cases.find((v) => v.id === c!.id)!
      const controller = new AbortController()
      this.running = controller
      if (summary) this.summarySent++
      else {
        this.sent++
        this.rotation.set(fingerprint, (position + 1) % 4)
      }
      const start = performance.now()
      let outcome = 'error'
      let response
      try {
        response = await generate(
          m.origin,
          m.model,
          summary
            ? [{ role: 'user', content: summary.prompt }]
            : extra
              ? [...(extra.history ?? []), { role: 'user', content: extra.prompt }]
              : probeMessages((variant ?? baseline)!),
          AbortSignal.any([controller.signal, AbortSignal.timeout(manifest.timeoutMs)]),
          undefined,
          false,
          128,
        )
        const choice = response.choices[0]
        outcome = summary
          ? choice.finish_reason === 'length'
            ? 'truncated'
            : screenSignal(summary, choice.message.content)
          : choice.finish_reason === 'length' || (extra && refused(response))
            ? 'fail'
            : extra
              ? gradeReference(extra, choice.message.content)
              : check((variant ?? baseline)!, choice.message.content)
      } catch {
        /* Transport failure is not evidence of correctness. */
      }
      this.running = undefined
      if (!controller.signal.aborted && !this.stopped && source()?.fingerprint === fingerprint) {
        if (primary && !summary && !extra) this.startupLeft = Math.max(0, this.startupLeft - 1)
        if (!summary) this.failures = outcome === 'error' ? this.failures + 1 : 0
        this.ledger.saveProbe(
          fingerprint,
          summary ? summarySuite : extra ? referenceSuite : variant ? variantSuite : manifest.suite,
          meta.digest,
          {
            id: meta.id,
            outcome,
            ...measure(response, Math.round(performance.now() - start)),
            phase: rows.length ? 'warm' : 'first',
            freeRamMiB: Math.round(freemem() / 1048576),
          },
        )
      }
      this.schedule()
      return
    }
  }
}
