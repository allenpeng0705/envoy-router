import type { ModelCatalog } from './catalog.ts'
import { anthropic } from './providers.ts'
import { sendOpenAI, quote, charge as usageCharge } from './cloud.ts'
import { createServer } from 'node:http'

import { localEndpoint, generate, refused, ProviderDeclined, RateLimited } from './adapter.ts'
export { localEndpoint, generate }
import { randomUUID } from 'node:crypto'
import type { Scheduler } from './scheduler.ts'
import { slots } from './discovery.ts'
import { profile, predict, measure } from './profile.ts'
import { Ledger } from './ledger.ts'
import {
  analyze,
  plan,
  validate,
  type Route,
  type Policy,
  type Deployment,
  type Message,
  type Outcome,
} from './plan.ts'

import { valid, turn } from './session.ts'
import { relay, interrupt } from './stream.ts'
export { valid }

type Options = {
  catalog?: ModelCatalog
  scheduler?: Scheduler
  localGeneration?: { maxTokens: number; temperature: number }
  cloudFetch?: typeof fetch
  openAIKey?: string
  clientToken?: string
  models: Deployment[]
  policy: Policy
  token?: string
  ledger: Ledger
}
export function gateway(origin: string, model: string, options?: Options) {
  const ledger = options?.ledger ?? new Ledger()
  const models: Deployment[] =
    options?.models ?? (origin && model ? [{ kind: 'local', origin, model, cost: 0 }] : [])
  let quotaPauseUntil = 0
  const busy = new Set<string>()
  if (origin) localEndpoint(origin)
  const server = createServer(async (req, res) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    const fail = (status: number, message: string) => reply(status, { error: { message } })
    let locked: string | undefined
    try {
      if (options?.clientToken && req.headers.authorization !== 'Bearer ' + options.clientToken)
        return fail(401, 'Client token required')
      if (req.method === 'GET' && req.url === '/router/policy')
        return reply(200, ledger.learning.status())
      if (req.method === 'GET' && req.url === '/health')
        return reply(200, { configured: models.length > 0 })
      if (req.method === 'GET' && req.url === '/router/profiles')
        return reply(
          200,
          models
            .map((m) => options?.catalog?.apply(m) ?? m)
            .map((m) => ({
              protocol: m.protocol,
              catalog: m.catalog,
              context: m.context,
              kind: m.kind,
              model: m.model,
              variants: m.fingerprint
                ? ledger.probes(
                    m.fingerprint,
                    'variants-v1',
                    Date.now() - (m.provisional ? 3600000 : 604800000),
                  )
                : [],
              ...(m.fingerprint ? profile(m, ledger) : {}),
              scheduler: m.kind === 'local' && !m.secondary ? options?.scheduler?.status() : undefined,
              due: m.fingerprint
                ? ledger.score(
                    m.fingerprint,
                    'due-v1',
                    m.quality ?? 0.5,
                    m.provisional ? Date.now() - 3600000 : 0,
                  )
                : null,
            })),
        )
      if (req.method === 'GET' && req.url === '/v1/models')
        return reply(200, {
          object: 'list',
          data: models.length ? [{ id: 'auto', object: 'model' }] : [],
        })
      if (req.method === 'GET' && req.url?.startsWith('/router/requests/')) {
        const record = ledger.read(req.url.slice('/router/requests/'.length))
        return record ? reply(200, record) : fail(404, 'Unknown request')
      }
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return fail(404, 'Unknown route')
      if (req.headers.origin || req.headers['content-type']?.split(';')[0] !== 'application/json')
        return fail(400, 'Use a local JSON client')
      options?.scheduler?.begin()
      res.once('close', () => options?.scheduler?.end())
      let input: unknown
      try {
        const chunks: Buffer[] = []
        let bytes = 0
        for await (const chunk of req) {
          bytes += chunk.length
          if (bytes > 1048576) return fail(413, 'Request too large')
          chunks.push(chunk)
        }
        input = JSON.parse(Buffer.concat(chunks).toString())
      } catch {
        return fail(400, 'Invalid JSON')
      }
      if (!valid(input)) return fail(400, 'Invalid auto chat request')
      const session = turn(
        { ...input, local_only: options?.policy.localOnly || input.local_only },
        ledger,
      )
      if (!session || (session.scope && busy.has(session.scope)))
        return fail(409, 'Stale, busy or incomplete session')
      if (session.scope) {
        locked = session.scope
        busy.add(locked)
      }
      const policy: Policy = {
        ...options?.policy,
        localOnly: options?.policy.localOnly || session.restricted,
        affinity: session.affinity,
        noRetry: !!input.tools,
        disableColdTrial:
          options?.policy.disableColdTrial ||
          !!input.stream ||
          !!session.scope ||
          input.messages.length !== 1,
      }
      if (!models.length) return fail(503, 'Set LOCAL_URL and LOCAL_MODEL')
      const id = randomUUID()
      res.setHeader('x-request-id', id)
      const task = analyze(input.messages)
      if (input.stream) task.labels = undefined
      if (input.tools) {
        task.shortAnswer = false
        task.tokens += Buffer.byteLength(JSON.stringify(input.tools))
        task.due = undefined
        task.check = undefined
        task.labels = undefined
      }
      const bucket = task.check?.key ?? (task.due === undefined ? null : 'due-v1')
      if (policy.requireVerified && (!bucket || input.stream || input.messages.length !== 1))
        return fail(422, 'Verification requires a supported single-turn non-streaming task')
      const start = performance.now()
      const candidates = models
        .filter((m) => !m.subscription || Date.now() >= quotaPauseUntil)
        .filter((m) => !session.tools || m.tools)
        .filter(
          (m) =>
            m.protocol !== 'anthropic' ||
            (!input.stream &&
              !session.tools &&
              input.messages.every((v, i) => v.role !== 'system' || i === 0)),
        )
        .map((m) => options?.catalog?.apply(m) ?? m)
        .map((model) => predict(quote(model, task), task, ledger))
      const locals = candidates.filter((c) => c.kind === 'local' && c.structured)
      await Promise.all(
        locals.map(async (local) => {
          const load = await slots(local.origin, local.observedRate ?? local.timing?.rate)
          if (res.destroyed) return
          if (load?.busy) {
            policy.disableColdTrial = true
            const queued = load.queue ?? local.eta
            if (queued !== undefined) {
              local.queue = queued
              local.eta = queued + (local.eta ?? 0)
            }
          }
        }),
      )
      if (res.destroyed) return
      const local = locals.find((m) => !m.secondary) ?? locals[0]
      let route = plan(candidates, task, policy)
      if (!route) {
        if (Date.now() < quotaPauseUntil && !policy.localOnly && models.some((m) => m.subscription))
          return fail(429, 'Subscription temporarily rate limited')
        if (policy.deadline !== undefined && plan(candidates, task, { ...policy, deadline: undefined }))
          return fail(504, 'No route fits the deadline')
        return fail(503, 'No eligible route')
      }
      if (route.first.subscription && task.shortAnswer && !input.tools)
        options?.scheduler?.prioritize(
          task.due === undefined ? task.family : 'extraction',
          task.difficulty,
        )
      const learnable =
        !candidates.some((m) => m.subscription) &&
        (task.check !== undefined || (task.due !== undefined && task.difficulty === 2)) &&
        input.messages.length === 1 &&
        !input.stream &&
        !session.scope
      const choice = learnable ? ledger.learning.choose(candidates, task, policy, route) : undefined
      if (choice) route = choice.route
      let version = choice?.version ?? 'baseline'
      const cancel = new AbortController()
      res.once('close', () => cancel.abort())
      let spent = 0
      let last: Outcome = 'error'
      let empty = false
      const reserve = (route: Route) =>
        ledger.reserve(
          id,
          route.reserve,
          policy.budget,
          route.strategy,
          {
            family: task.family,
            need: task.need,
            template: learnable ? (task.check?.key ?? 'invoice-v1') : undefined,
            version,
            shadow: choice?.shadow,
            difficulty: task.difficulty,
            coverage: bucket ? 'value' : task.labels ? 'label' : task.json ? 'syntax' : 'none',
            expectedMicrodollars: route.expected,
            etaSeconds: route.eta,
            p95Seconds: route.p95,
            expectedDelay:
              policy.softTarget !== undefined &&
              (route.p95 ?? route.eta ?? Infinity) > policy.softTarget,
            operationalSamples: route.first.operations?.samples,
            outages: route.first.operations?.outages,
            cutoffSeconds: route.cutoff,
            modelKind: route.first.kind,
            quality: route.first.quality,
            samples: route.first.samples ?? 0,
            evidence: route.first.evidence,
            timingSource: route.first.timingSource ?? 'provisional',
            localQueueSeconds: local?.queue,
            fallback: route.second ? 'Quality' : undefined,
            reason: route.coldTrial
              ? 'checked_cold_trial'
              : version !== 'baseline'
                ? 'paired_replay'
                : route.strategy === 'Quality'
                  ? 'complex_task'
                  : route.strategy === 'Economy'
                    ? 'verified_history'
                    : candidates.some((m) => m.subscription) && !policy.localOnly
                      ? 'subscription_score'
                      : 'expected_cost_within_time',
          },
          route.first.subscription || route.second?.subscription ? policy.subscriptionLimit : undefined,
        )
      if (!reserve(route)) {
        // A concurrent request can hold the paid fallback budget. Replan once
        // and still enforce the full cap atomically at reservation time.
        version = 'baseline'
        route = plan(
          candidates.filter((m) => !m.subscription),
          task,
          {
            ...policy,
            budget: policy.budget === undefined ? undefined : ledger.remaining(policy.budget),
          },
        )
        if (!route || !reserve(route)) return fail(429, 'Budget exhausted')
      }
      for (const [index, target] of [route.first, route.second].entries()) {
        if (index && (input.tools || res.headersSent)) break
        if (!target || cancel.signal.aborted || res.destroyed) break
        if (
          target.kind === 'cloud' &&
          (policy.localOnly || (session.scope && ledger.session(session.scope)?.restricted))
        ) {
          ledger.learning.observe(version, 'privacy')
          break
        }
        // Discovery can replace or withdraw a deployment while an earlier call runs.
        const available = () =>
          models.some(
            (m) =>
              m.origin === target.origin &&
              m.model === target.model &&
              m.fingerprint === target.fingerprint,
          )
        if (!available()) break
        if (spent + (target.ceiling ?? target.cost ?? 0) > route.reserve) {
          ledger.learning.observe(version, 'budget')
          break
        }
        let retryEta = target.eta
        if (index > 0 && target.kind === 'local' && target.structured) {
          const load = await slots(target.origin, target.observedRate ?? target.timing?.rate)
          if (cancel.signal.aborted || res.destroyed || !available()) break
          if (policy.deadline !== undefined && load?.busy && load.queue === undefined) {
            last = 'timeout'
            break
          }
          if (load) {
            const base = Math.max(0, (target.eta ?? 0) - (target.queue ?? 0))
            retryEta = base + (load.busy ? (load.queue ?? base) : 0)
          }
        }
        const elapsed = performance.now() - start
        const seconds =
          (index === 0 ? route.cutoff : policy.deadline) ??
          elapsed / 1000 + Math.max(180, (target.eta ?? 0) * 1.5)
        const remaining = Math.min(2147483647, Math.floor(seconds * 1000 - elapsed))
        if (remaining <= 0 || (index > 0 && retryEta !== undefined && remaining < retryEta * 1000)) {
          last = 'timeout'
          break
        }
        const timeout = AbortSignal.timeout(remaining)
        const signal = AbortSignal.any([cancel.signal, timeout])
        const sent = performance.now()
        let result
        let units: number | null = null
        let charge = target.ceiling ?? target.cost ?? 0
        try {
          const stream = input.stream ? (r: Response) => relay(r, res, signal) : undefined
          result =
            target.protocol === 'anthropic'
              ? await anthropic(
                  target.origin,
                  target.model,
                  input.messages,
                  options!.token!,
                  signal,
                  options?.cloudFetch,
                )
              : target.provider === 'openai'
                ? await sendOpenAI(
                    options!.openAIKey!,
                    input.messages,
                    signal,
                    options?.cloudFetch,
                    stream,
                  )
                : await generate(
                    target.origin,
                    target.model,
                    input.messages,
                    signal,
                    target.kind === 'cloud' ? options?.token : undefined,
                    target.structured && task.due !== undefined,
                    target.kind === 'local' ? options?.localGeneration?.maxTokens : undefined,
                    {
                      temperature:
                        target.kind === 'local' ? options?.localGeneration?.temperature : undefined,
                      stream,
                      tools: input.tools,
                      apiURL: target.provider === 'private',
                      privateHTTPS: target.provider === 'private',
                      transport: target.provider === 'private' ? options?.cloudFetch : undefined,
                    },
                  )
          if (target.provider === 'openai') {
            const actual = usageCharge(result.usage)
            if (actual !== undefined && actual <= charge) charge = actual
          }
          signal.throwIfAborted()
          if (performance.now() - start >= seconds * 1000) throw Error('deadline elapsed')
          if (result.choices.length !== 1) throw new ProviderDeclined()
          if (!session.accept(result.choices[0].message)) throw new ProviderDeclined()
          empty = !result.choices[0].message?.content?.trim()
          const total = result.usage?.total_tokens
          if (Number.isSafeInteger(total) && total >= 0) units = total
          last = refused(result)
            ? 'declined'
            : result.choices[0].finish_reason === 'length'
              ? 'invalid'
              : result.choices[0].message.tool_calls
                ? 'unknown'
                : validate(task, result.choices[0].message.content)
        } catch (error) {
          if (target.subscription && error instanceof RateLimited) {
            quotaPauseUntil = Date.now() + 60000
          }
          empty = false
          last = cancel.signal.aborted
            ? 'cancelled'
            : timeout.aborted || performance.now() - start >= seconds * 1000
              ? 'timeout'
              : error instanceof ProviderDeclined
                ? 'declined'
                : 'error'
        }
        spent += charge
        ledger.record(
          id,
          index + 1,
          target.kind,
          last,
          units,
          charge,
          Math.round(performance.now() - sent),
          target.fingerprint,
          bucket,
          {
            plannedFallback: index === 0 ? route.second?.fingerprint : undefined,
            routeMs: Math.round(performance.now() - start),
            ...measure(result, Math.round(performance.now() - sent)),
            shortFamily:
              task.shortAnswer && !input.tools
                ? task.due !== undefined
                  ? 'extraction'
                  : task.family
                : undefined,
          },
        )
        if (target.kind === 'local' && last === 'invalid' && bucket)
          options?.scheduler?.prioritize(task.check ? task.family : 'extraction', task.difficulty)
        if (res.headersSent && last !== 'verified' && last !== 'unknown') {
          ledger.finish(id, spent, cancel.signal.aborted ? 'cancelled' : 'failed')
          return interrupt(res)
        }
        if (last === 'declined') {
          ledger.settle(id, spent, 'failed', version, last)
          return fail(422, 'Provider declined request')
        }
        if (last === 'verified' || (last === 'unknown' && !policy.requireVerified)) {
          session.commit(result.choices[0].message, target.fingerprint ?? '')
          ledger.settle(id, spent, 'ok', version, last)
          if (input.stream) return res.end('data: [DONE]\n\n')
          return reply(200, result)
        }
      }
      ledger.settle(id, spent, cancel.signal.aborted ? 'cancelled' : 'failed', version, last)
      if (!res.destroyed)
        return fail(
          last === 'timeout'
            ? 504
            : Date.now() < quotaPauseUntil && (route.second ?? route.first).subscription
              ? 429
              : 502,
          empty ? 'Empty model response' : 'Generation or validation failed',
        )
    } catch {
      if (res.headersSent) return interrupt(res)
      if (!res.destroyed) return fail(500, 'Request accounting failed')
    } finally {
      if (locked) busy.delete(locked)
    }
  })
  server.once('close', () => {
    options?.scheduler?.stop()
    ledger.close()
  })
  return server
}
