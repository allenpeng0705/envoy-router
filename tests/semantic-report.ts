import { readFileSync, statSync, writeFileSync } from 'node:fs'
import {
  creativeAudit,
  auditPilot,
  codeAudit,
  codeSuite,
  creativeSuite,
  blindBriefs,
} from '../src/semantic-tracks.ts'
import { calibrate, approvedRelease } from '../src/summary-release.ts'
import { fixture } from './summary-fixture.ts'
const [track, path] = process.argv.slice(2)
function input(path = process.argv[3]) {
  if (!path || statSync(path).size > 8388608) throw Error('Expected local JSON file under 8 MiB')
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    throw Error('Malformed JSON')
  }
}
function report() {
  if (track === 'demo') {
    const now = 1800000000000
    const scenarios = ['favorable', 'weak', 'slow', 'shifted', 'expired'] as const
    return {
      synthetic: true,
      results: scenarios.map((scenario) => {
        const data = fixture(now)
        if (scenario === 'weak')
          for (const c of data.calibration.slice(0, 40)) for (const r of c.reviews) r.faithful = false
        if (scenario === 'slow') for (const c of data.calibration) c.ms = 3000
        if (scenario === 'shifted')
          for (const p of data.audit.pairs.slice(0, 40)) p.local.grade = 'wrong'
        if (scenario === 'expired') data.expires = now - 1
        const { blockers, calibration } = calibrate(data, now)
        return { scenario, approved: !!approvedRelease(data, undefined, now), blockers, calibration }
      }),
    }
  }
  if (track === 'blind') {
    const { key, packet } = blindBriefs(input())
    const out = process.argv[4]
    if (!out) throw Error('Specify a new private key file')
    writeFileSync(out, JSON.stringify(key), { flag: 'wx', mode: 0o600 })
    return packet
  }
  if (track === 'summary') {
    const data = input()
    const result = calibrate(data)
    return { ...result, approved: !!approvedRelease(data) }
  }
  if (track === 'pilot') {
    const [key, ...votes] = process.argv.slice(4)
    if (!key || ![2, 3].includes(votes.length))
      throw Error('Supply packet, private key and two or three ballots')
    return auditPilot(
      input(),
      input(key),
      votes.map((v) => input(v)),
    )
  }
  if (track === 'creative') return creativeAudit(input())
  if (track === 'code') return codeAudit(path ? input() : undefined)
  if (track) throw Error('Use demo, summary, blind, pilot, creative or code')
  return {
    creative: { suite: creativeSuite, eligible: false },
    code: { suite: codeSuite, ...codeAudit() },
  }
}
console.log(JSON.stringify(report(), null, 2))
