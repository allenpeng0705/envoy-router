import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { generate, localEndpoint, refused } from '../src/adapter.ts'
import { discoverLocal } from '../src/discovery.ts'
import { Ledger } from '../src/ledger.ts'
import { identity } from '../src/profile.ts'

// Evaluation only. Never schedule these as probes or use their outcomes for routing.
const records: [string, number, string, string, string][] = [
  ['kiln', 1, 'firing temperature', 'Fire the clay at 986 degrees.', '986'],
  ['dive', 1, 'depth', 'Depth sounding ... 37 meters.', '37'],
  ['pump', 1, 'flow rate', 'Flow rate (L/min) = 153', '153'],
  ['chorus', 1, 'singer count', 'Singers on stage: 44', '44'],
  ['relay', 1, 'lap count', 'Laps completed → 18', '18'],
  ['chess', 1, 'move number', 'Black resigned on move 51.', '51'],
  ['archive', 1, 'collection number', 'Collection no. 208 [Restricted]', '208'],
  ['orchard', 1, 'harvest weight', 'Harvest weight: 264 kg', '264'],
  ['diesel', 2, 'fuel quantity in liters', 'Truck 87 refueled with 33 liters for 61 credits.', '33'],
  ['floorplan', 2, 'window count', 'Room 702: 3 doors, 6 windows, 12 vents.', '6'],
  ['poll', 2, 'abstentions', 'Approved 61 / rejected 12 / abstained 4.', '4'],
  [
    'flight',
    2,
    'descent speed',
    'At altitude 9000 ft speed was 180 knots during descent and 210 during climb.',
    '180',
  ],
  ['mint', 2, 'year minted', 'Denomination: 50. Minted in 1997. Sold in 2014.', '1997'],
  ['auction', 2, 'winning bid', 'Lot 39 listed at 780. Winning bid: 912. Commission: 87.', '912'],
  ['rail', 2, 'outbound track', 'Inbound uses track 19. Outbound uses track 2. Terminal 6.', '2'],
  ['theft', 2, 'number recovered', 'Of 124 stolen goods, police recovered 49 on April 7.', '49'],
  [
    'cargo',
    3,
    'final sealed mass',
    'Initial mass 98 kg. Correction to 91 kg accepted. Final sealed mass pending.',
    'null',
  ],
  [
    'rental',
    3,
    'confirmed deposit',
    'Two conflicting receipts show deposits of 310 and 380. Neither is authoritative.',
    'null',
  ],
  [
    'postal',
    3,
    'current mailbox',
    'Old box 17. Moved to 42. The notice changing it to 91 was withdrawn.',
    '42',
  ],
  [
    'concert',
    3,
    'actual attendance',
    'Estimated attendance 820. Capacity 900. No actual count was recorded.',
    'null',
  ],
  [
    'permit',
    3,
    'valid permit number',
    'Permit 811 was revoked. A replacement, 618, is proposed but not issued.',
    'null',
  ],
  [
    'delivery',
    3,
    'confirmed batch',
    'Correction: batch 452 supersedes batch 424. A later suggestion of 455 was rejected.',
    '452',
  ],
  [
    'house',
    3,
    'current house number',
    'House 59 was renumbered to 73. The proposed renumbering from 73 to 94 was cancelled.',
    '73',
  ],
  [
    'audit',
    3,
    'final approved allocation',
    'A draft listed 320, then 280. Neither has approval.',
    'null',
  ],
]
export const holdout = records.map(([id, level, field, record, expected]) => ({
  id,
  level,
  expected,
  prompt:
    'Extract the ' +
    field +
    '. Return only its digits, or null if missing or ambiguous.\nRecord: ' +
    record,
}))
export const holdoutDigest = createHash('sha256').update(JSON.stringify(holdout)).digest('hex')

export async function sweep(origin: string, model: string) {
  const url = localEndpoint(origin)
  const ledger = new Ledger()
  async function deployment() {
    const match = await discoverLocal([url], ledger, model)
    assert(match?.metadata && match.model === model)
    return identity({ kind: 'local', origin: url, model, context: match.context }, match.metadata)
  }
  try {
    const start = await deployment()
    const grades = []
    for (const row of holdout) {
      const response = await generate(
        url,
        model,
        [{ role: 'user', content: row.prompt }],
        AbortSignal.timeout(30000),
        undefined,
        false,
        128,
      )
      const choice = response.choices[0]
      grades.push({
        id: row.id,
        pass:
          !refused(response) &&
          choice.finish_reason !== 'length' &&
          choice.message.content.trim() === row.expected,
      })
    }
    assert.deepEqual(await deployment(), start)
    console.log(JSON.stringify({ ...start, holdoutDigest, grades }, null, 2))
  } finally {
    ledger.close()
  }
}
if (import.meta.main) {
  const [origin, model] = process.argv.slice(2)
  assert(origin && model)
  if (origin === '--pinned') {
    const { smoke } = await import('./baseline.ts')
    await smoke(model, () => sweep('http://127.0.0.1:8080', 'm1-pinned'), 128)
  } else await sweep(origin, model)
}
