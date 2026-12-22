import { analyze, type Message } from '../src/plan.ts'
import { requestShadow } from '../src/request-score.ts'
import { anchors } from '../src/ladder-anchors.ts'
import { workload } from '../src/workloads.ts'
import { references } from '../src/reference-bank.ts'
import { bank, probeMessages } from '../src/evaluation.ts'
import { holdout, holdoutDigest } from './request-holdout.ts'
const user = (content: string) => [{ role: 'user', content }]
const inputs = anchors.map((r) => user(r.example))
const score = (messages: Message[]) => requestShadow({ messages }, analyze(messages))
function measure(values: Message[][], rounds: number) {
  const prepared = values.map((messages) => ({ messages, task: analyze(messages) }))
  const stats = (run: () => unknown) => {
    const ms = []
    for (let i = 0; i < rounds; i++) {
      const start = performance.now()
      run()
      ms.push(performance.now() - start)
    }
    ms.sort((a, b) => a - b)
    return { median: ms[Math.floor(rounds * 0.5)], p95: ms[Math.floor(rounds * 0.95)] }
  }
  let i = 0
  const assessment = stats(() => {
    const { messages, task } = prepared[i++ % values.length]
    return requestShadow({ messages }, task)
  })
  const includingAnalysis = stats(() => score(values[i++ % values.length]))
  return { rounds, assessment, includingAnalysis }
}
const start = performance.now()
score(inputs[0])
const firstMs = performance.now() - start
for (let i = 0; i < 400; i++) score(inputs[i % inputs.length])
function evaluate(rows: { track: string; level: number; messages: Message[] }[]) {
  const stats = { total: rows.length, abstained: 0, exact: 0, under: 0, over: 0, wrongTrack: 0 }
  for (const r of rows) {
    const e = score(r.messages).estimate
    const d = e.required[0]
    if (e.status === 'abstain') stats.abstained++
    else if (d.track !== r.track) stats.wrongTrack++
    else if (d.level === r.level) stats.exact++
    else if (d.level < r.level) stats.under++
    else stats.over++
  }
  return stats
}
const development = evaluate(anchors.map((a) => ({ ...a, messages: user(a.example) })))
const probes = evaluate(
  bank.map((c) => ({ track: c.family, level: c.level, messages: probeMessages(c) })),
)
const referenceBank = evaluate(
  references.map((r) => ({
    track: r.track,
    level: r.level,
    messages: [...(r.history ?? []), ...user(r.prompt)],
  })),
)
// Pre-existing comparison workload has family labels only. Never invent difficulty labels.
const independent = { total: workload.length, matched: 0, wrongTrack: 0, abstained: 0 }
for (const item of workload) {
  const e = score(item.messages).estimate
  if (e.status === 'abstain') independent.abstained++
  else if (e.required[0].track === item.family) independent.matched++
  else independent.wrongTrack++
}
const extraction = evaluate(
  holdout.map((c) => ({ track: 'extraction', level: c.level, messages: user(c.prompt) })),
)
console.log(
  JSON.stringify(
    {
      node: process.version,
      firstMs,
      ordinary: measure(inputs, 5000),
      longInput: measure([user('Summarize this document. ' + 'x'.repeat(500000))], 100),
      longHistory: measure(
        [
          Array.from({ length: 4096 }, (_, i) => ({
            role: i % 2 ? 'user' : 'assistant',
            content: 'Continue the analysis.',
          })),
        ],
        100,
      ),
      development,
      probes,
      referenceBank,
      independent,
      holdoutDigest,
      extraction,
    },
    null,
    2,
  ),
)
