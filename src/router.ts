import { requestShadow, type RequestShadow } from './request-score.ts'
import { capabilityShadow, curves, type CapabilityShadow } from './capability.ts'
import { productionEvidence } from './evidence.ts'
import { registryIdentity } from './registry.ts'
import type { ScoreBuffer } from './score-snapshot.ts'
import { assess, scoringVersion, requirements, recoveryScore } from './scoring.ts'
import type { ModelCatalog } from './catalog.ts'
import { semanticShadow } from './semantic.ts'
import { chooseSummary, type Release } from './summary-release.ts'
import { summaryProfile } from './summary-screen.ts'
import { anthropic } from './providers.ts'
import { sendOpenAI, quote, charge as usageCharge } from './cloud.ts'
import { createServer } from 'node:http'

import { localEndpoint, generate, refused, ProviderDeclined, RateLimited } from './adapter.ts'
export { localEndpoint, generate }
import { randomUUID } from 'node:crypto'
import type { Scheduler } from './scheduler.ts'
import { slots } from './discovery.ts'
import { fresh, profile, predict, measure } from './profile.ts'
import { Ledger } from './ledger.ts'
import {
  analyze,
  capabilityFamily,
  reviewBand,
  eligibleModels,
  fitsContext,
  outputBudget,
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
  scoreBuffer?: ScoreBuffer
  summaryRelease?: Release
  semanticShadow?: boolean
  summaryScreen?: boolean
  catalog?: ModelCatalog
  scheduler?: Scheduler
  localGeneration?: { maxTokens: number; temperature: number }
  cloudFetch?: typeof fetch
  openAIKey?: string
  clientToken?: string
  models: Deployment[]
  policy: Policy
  token?: string
  connections?: ReadonlyMap<string, { token: string; group: string }>
  ledger: Ledger
}
export function gateway(origin: string, model: string, options?: Options) {
  const ledger = options?.ledger ?? new Ledger()
  const models: Deployment[] =
    options?.models ?? (origin && model ? [{ kind: 'local', origin, model, cost: 0 }] : [])
  const connections = new Map(options?.connections)
  const key = (m: Deployment) => (m.account ? JSON.stringify([m.origin, m.account]) : m.origin)
  const keys = new Set(models.filter((m) => m.kind === 'cloud' && m.provider !== 'openai').map(key))
  if (options?.token && !connections.size && keys.size === 1)
    connections.set([...keys][0], { token: options.token, group: 'default' })
  if (
    (options?.connections || options?.token) &&
    [...keys].some((k) => !connections.get(k)?.token || !connections.get(k)?.group)
  )
    throw Error('Configure credentials and a quota group for each remote origin')
  const group = (m: Deployment) => connections.get(key(m))?.group ?? 'default'
  const pauses = new Map<string, number>()
  const paused = (m: Deployment) => !!m.subscription && Date.now() < (pauses.get(group(m)) ?? 0)
  const busy = new Set<string>()
  // Coalesce simultaneous polls only. Retries always get a fresh queue reading.
  const polling = new Map<string, ReturnType<typeof slots>>()
  function currentLoad(m: Deployment) {
    const rate = m.observedRate ?? m.timing?.rate
    const k = JSON.stringify([m.origin, rate])
    let pending = polling.get(k)
    if (!pending) {
      pending = slots(m.origin, rate).finally(() => polling.delete(k))
      polling.set(k, pending)
    }
    return pending
  }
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
        return reply(200, {
          ...ledger.learning.status(),
          summary:
            options?.semanticShadow === false
              ? 'off'
              : options?.summaryRelease
                ? ledger.summaryStatus(options.summaryRelease.id)
                : 'shadow',
        })
      if (req.method === 'GET' && req.url === '/health')
        return reply(200, { configured: models.length > 0 })
      if (req.method === 'GET' && req.url === '/router/ladders') {
        // Load the audit dictionary only on demand. Never schedule new probes here.
        const { probeReport } = await import('./ladder-bank.ts')
        const { intelligence } = await import('./intelligence.ts')
        const now = Date.now()
        return reply(
          200,
          models.map((m) => ({
            deploymentId: registryIdentity(m).deploymentId,
            provisional: m.provisional,
            screening: intelligence(m, ledger, now),
            capability: { version: 'capability-compare-v1', curves: curves(m, ledger, now) },
            production: productionEvidence(m, ledger, now),
            report: m.fingerprint
              ? probeReport(
                  m.fingerprint,
                  fresh(m, ledger).filter((p) => p.updated <= Date.now()),
                )
              : null,
          })),
        )
      }
      if (req.method === 'GET' && req.url === '/router/profiles')
        return reply(
          200,
          models
            .map((m) => options?.catalog?.apply(m) ?? m)
            .map((m) => ({
              ...registryIdentity(m),
              protocol: m.protocol,
              account: m.account,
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
              summaryScreen:
                options?.semanticShadow !== false && m.kind === 'local' && m.fingerprint
                  ? summaryProfile(m, ledger)
                  : undefined,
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
        noRetry: options?.policy.noRetry || session.tools,
        disableColdTrial:
          options?.policy.disableColdTrial ||
          !!input.stream ||
          !!session.scope ||
          input.messages.length !== 1,
      }
      const roster = models.slice()
      if (!roster.length) return fail(503, 'Set LOCAL_URL and LOCAL_MODEL')
      const id = randomUUID()
      res.setHeader('x-request-id', id)
      const task = analyze(input.messages)
      if (input.stream) task.labels = undefined
      if (session.tools) {
        task.shortAnswer = false
        if (input.tools) task.tokens += Buffer.byteLength(JSON.stringify(input.tools))
        task.due = undefined
        task.check = undefined
        task.labels = undefined
      }
      const band =
        !input.stream &&
        !session.scope &&
        !session.tools &&
        input.messages.length === 1 &&
        input.messages[0].role === 'user'
          ? reviewBand(task)
          : undefined
      const bucket = task.check?.key ?? (task.due === undefined ? null : 'due-v1')
      if (policy.requireVerified && (!bucket || input.stream || input.messages.length !== 1))
        return fail(422, 'Verification requires a supported single-turn non-streaming task')
      const start = performance.now()
      const loadCandidates = () =>
        roster
          .filter((m) => !paused(m) && (!policy.localOnly || m.kind === 'local'))
          .filter((m) => !session.tools || m.tools)
          .filter(
            (m) =>
              m.protocol !== 'anthropic' ||
              (!input.stream &&
                !session.tools &&
                input.messages.every((v, i) => v.role !== 'system' || i === 0)),
          )
          .map((m) => options?.catalog?.apply(m) ?? m)
          .map((m) => ({
            ...m,
            maxOutput: outputBudget(
              m.kind === 'local' && options?.localGeneration
                ? { ...m, maxOutput: options.localGeneration.maxTokens }
                : m,
              task,
            ),
          }))
          .filter((m) => fitsContext(m, task))
          .map((m) => quote(m, task))
          .filter(
            (m) =>
              policy.budget === undefined ||
              (m.cost !== undefined && (m.ceiling ?? m.cost) <= policy.budget),
          )
          .map((model) => predict(model, task, ledger, !!band))
      const { value: candidates, gradeCutoff } = ledger.scores.full
        ? ledger.profileSnapshot(loadCandidates)
        : { value: loadCandidates(), gradeCutoff: 0 }
      const locals = candidates.filter((c) => c.kind === 'local' && c.structured)
      await Promise.all(
        locals.map(async (local) => {
          const load = await currentLoad(local)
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
        if (!policy.localOnly && roster.some(paused))
          return fail(429, 'Subscription temporarily rate limited')
        if (policy.deadline !== undefined && plan(candidates, task, { ...policy, deadline: undefined }))
          return fail(504, 'No route fits the deadline')
        return fail(503, 'No eligible route')
      }
      if (route.first.subscription && task.shortAnswer && !input.tools)
        options?.scheduler?.prioritize(capabilityFamily(task), task.difficulty)
      const learnable =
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
      const shadow = (active: Route, available: Deployment[], constraints: Policy) =>
        options?.semanticShadow === false
          ? undefined
          : semanticShadow(
              input.messages,
              task,
              { stream: input.stream, tools: session.tools, session: !!session.scope },
              available,
              constraints,
              active,
            )
      let semantic = shadow(route, candidates, policy)
      const release = options?.semanticShadow === false ? undefined : options?.summaryRelease
      let activated = false
      if (
        release &&
        (['local', 'cloud'] as const).some(
          (kind) =>
            roster.some((m) => m.kind === kind && !m.secondary && m.fingerprint) &&
            !roster.some(
              (m) =>
                m.kind === kind && m.fingerprint === (kind === 'local' ? release.local : release.remote),
            ),
        )
      ) {
        ledger.suspendSummary(release.id, 'identity')
      }
      if (release && semantic?.slice === release.slice && !policy.disableColdTrial) {
        const candidate = chooseSummary(release, ledger, candidates, task, policy, route)
        if (candidate) {
          route = candidate
          activated = true
        }
      }
      // One candidate-independent assessment, reused by every reservation attempt.
      let shadowTask: RequestShadow | undefined
      if (ledger.scores.enabled) {
        try {
          shadowTask = requestShadow(input, task, !!session.tools)
        } catch {
          /* Optional diagnostics never block the baseline. */
        }
      }
      const reserve = (route: Route) =>
        ledger.reserve(
          id,
          route.reserve,
          policy.budget,
          route.strategy,
          {
            family: task.family,
            capabilityFamily: capabilityFamily(task),
            reviewBand: band,
            accounts: [route.first, route.second].map((m) =>
              m?.kind === 'cloud' ? (m.account ?? 'primary') : null,
            ),
            need: task.need,
            billing: candidates.some((m) => m.subscription) ? 'included' : 'standard',
            template: learnable ? (task.check?.key ?? 'invoice-v1') : undefined,
            version,
            shadow: choice?.shadow,
            semantic: activated
              ? {
                  ...semantic,
                  mode: 'active',
                  release: release!.id,
                  reason: 'semantic_local_qualified',
                  proposed: 'local',
                  changed: true,
                }
              : semantic,
            difficulty: task.difficulty,
            coverage: bucket ? 'value' : task.labels ? 'label' : task.json ? 'syntax' : 'none',
            expectedMicrodollars: route.expected,
            etaSeconds: route.eta,
            p95Seconds: route.p95,
            expectedDelay:
              policy.softTarget !== undefined &&
              (route.p95 === undefined ? (route.eta ?? Infinity) : Math.max(route.p95, route.eta ?? 0)) >
                policy.softTarget,
            easierFailure: route.first.easierFailure,
            operationalSamples: route.first.operations?.samples,
            outages: route.first.operations?.outages,
            cutoffSeconds: route.cutoff,
            modelKind: route.first.kind,
            generationLimits: [route.first.maxOutput, ...(route.second ? [route.second.maxOutput] : [])],
            scoring: {
              version: scoringVersion,
              ...requirements(task),
              ...assess(route.first, task),
              recovery: route.second?.recovery,
              recoveryValue: route.second ? recoveryScore(route.second, task).value : undefined,
              unknownRecoveryTime: !!route.second && route.second.eta === undefined,
            },
            quality: route.first.quality,
            samples: route.first.samples ?? 0,
            evidence: route.first.evidence,
            timingSource: route.first.timingSource ?? 'provisional',
            localQueueSeconds: local?.queue,
            fallback: route.second ? 'Quality' : undefined,
            reason: activated
              ? 'semantic_local_qualified'
              : route.coldTrial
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
          activated ? release!.id : undefined,
          group(route.first.subscription ? route.first : (route.second ?? route.first)),
          route.first.subscription && route.second?.subscription ? group(route.second) : undefined,
          ledger.scores.enabled
            ? () => {
                const admitted = eligibleModels(snapshotModels, task, snapshotPolicy)
                let shadowCapability: CapabilityShadow | undefined
                if (shadowTask) {
                  try {
                    shadowCapability = capabilityShadow(shadowTask, admitted, ledger)
                  } catch {
                    /* Optional diagnostics never block the baseline. */
                  }
                }
                return [
                  task,
                  input.messages.length,
                  !!session.tools,
                  admitted,
                  roster.length,
                  route.first,
                  route.second,
                  {
                    gradeCutoff,
                    policy: snapshotPolicy,
                    route,
                    baseline: version === 'baseline' && !activated,
                  },
                  shadowTask,
                  shadowCapability,
                ]
              }
            : undefined,
        )
      let snapshotModels = candidates
      let snapshotPolicy = policy
      let reserved = reserve(route)
      // A two-cloud reservation may exceed a shared allowance even when the primary fits.
      if (!reserved && route.first.subscription && route.second?.subscription) {
        snapshotPolicy = { ...policy, cloudRecovery: false }
        route = plan(candidates, task, snapshotPolicy)!
        reserved = reserve(route)
      }
      if (!reserved) {
        const withdrawn = activated && ledger.summaryStatus(release!.id) !== 'active'
        activated = false
        // Replan under the remaining budget, dropping each exhausted group once.
        version = 'baseline'
        const denied = group(route.first.subscription ? route.first : (route.second ?? route.first))
        let remainingModels = withdrawn
          ? candidates
          : candidates.filter((m) => !m.subscription || group(m) !== denied)
        const remainingPolicy = {
          ...policy,
          cloudRecovery: false,
          budget: policy.budget === undefined ? undefined : ledger.remaining(policy.budget),
        }
        for (;;) {
          route = plan(remainingModels, task, remainingPolicy)
          if (!route) return fail(429, 'Budget exhausted')
          semantic = shadow(route, remainingModels, remainingPolicy)
          snapshotModels = remainingModels
          snapshotPolicy = remainingPolicy
          if (reserve(route)) break
          const deniedModel = route.first.subscription ? route.first : route.second
          if (!deniedModel?.subscription) return fail(429, 'Budget exhausted')
          remainingModels = remainingModels.filter(
            (m) => !m.subscription || group(m) !== group(deniedModel),
          )
        }
      }
      if (options?.scoreBuffer) {
        try {
          options.scoreBuffer.capture(
            task,
            input.messages.length,
            !!session.tools,
            eligibleModels(snapshotModels, task, snapshotPolicy),
            roster.length,
            route.first,
            route.second,
          )
        } catch {
          // The reservation is already committed. Shadow capture is best effort.
          options.scoreBuffer.dropped++
        }
      }
      if (options?.summaryScreen && semantic?.slice) options.scheduler?.requestSummary()
      for (const [index, target] of [route.first, route.second].entries()) {
        if (index && (session.tools || res.headersSent)) break
        if (!target || cancel.signal.aborted || res.destroyed) break
        if (
          target.kind === 'cloud' &&
          (policy.localOnly || (session.scope && ledger.session(session.scope)?.restricted))
        ) {
          ledger.learning.observe(version, 'privacy')
          if (activated) ledger.suspendSummary(release!.id, 'privacy')
          break
        }
        // Discovery can replace or withdraw a deployment while an earlier call runs.
        const available = () =>
          models.some(
            (m) =>
              m.deploymentId === target.deploymentId &&
              m.connectionId === target.connectionId &&
              m.origin === target.origin &&
              m.model === target.model &&
              m.account === target.account &&
              m.kind === target.kind &&
              m.fingerprint === target.fingerprint &&
              fitsContext({ ...(options?.catalog?.apply(m) ?? m), maxOutput: target.maxOutput }, task),
          )
        if (paused(target) || !available()) {
          if (activated) ledger.suspendSummary(release!.id, 'identity')
          break
        }
        if (spent + (target.ceiling ?? target.cost ?? 0) > route.reserve) {
          ledger.learning.observe(version, 'budget')
          if (activated) ledger.suspendSummary(release!.id, 'budget')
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
                  connections.get(key(target))!.token,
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
                    target.kind === 'cloud' ? connections.get(key(target))?.token : undefined,
                    target.structured && task.due !== undefined,
                    target.maxOutput,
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
            pauses.set(group(target), Date.now() + 60000)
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
            shortFamily: task.shortAnswer && !session.tools ? capabilityFamily(task) : undefined,
          },
        )
        if (target.kind === 'local' && last === 'invalid' && bucket)
          options?.scheduler?.prioritize(capabilityFamily(task), task.difficulty)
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
          last === 'timeout' ? 504 : paused(route.second ?? route.first) ? 429 : 502,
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
