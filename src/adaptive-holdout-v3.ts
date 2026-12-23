import { createHash } from 'node:crypto'
import type { HoldoutItem } from './adaptive-holdout.ts'

export const holdoutV3Version = 'adaptive-holdout-v3'
const labels = [
  'nook', 'orbit', 'pier', 'reef', 'shoal', 'tide', 'upland', 'vista', 'wharf', 'yard',
  'atlas', 'bluff', 'crest', 'dunelet', 'ember', 'frost', 'grove', 'haven', 'isle', 'jetty',
]
const kinds = ['love', 'mike', 'nan', 'oboe', 'peter', 'queen', 'roger', 'sugar', 'tare', 'uncle']
const hardLabels = labels.slice(0, 8)
const hardKinds = kinds.slice(0, 5)

function item(id: string, level: 1 | 2, prompt: string, expected: string): HoldoutItem {
  const row = { id, level, prompt, expected }
  return {
    ...row,
    digest: createHash('sha256')
      .update(JSON.stringify([holdoutV3Version, row]))
      .digest('hex'),
  }
}

const easy = labels.flatMap((label, i) =>
  kinds.map((kind, j) => {
    const n = 2000 + i * 10 + j
    return item(
      label + '-' + kind + '-l1',
      1,
      'Extract the ' +
        label +
        ' ' +
        kind +
        ' index. Return only the digits.\nRecord: ' +
        label +
        ' ' +
        kind +
        ' index ' +
        n +
        '.',
      String(n),
    )
  }),
)

const hard = hardLabels.flatMap((label, i) =>
  hardKinds.map((kind, j) => {
    const n = 2200 + i * 5 + j
    const other = 2600 + i * 5 + j
    return item(
      label + '-' + kind + '-l2',
      2,
      'Extract the ' +
        label +
        ' ' +
        kind +
        ' index. Return only the digits.\nRecord: ' +
        label +
        ' ' +
        kind +
        ' index ' +
        n +
        '. Alternate mark ' +
        other +
        '.',
      String(n),
    )
  }),
)

export const adaptiveHoldoutV3: HoldoutItem[] = [...easy, ...hard]

export const holdoutV3Digest = createHash('sha256').update(JSON.stringify(adaptiveHoldoutV3)).digest('hex')
