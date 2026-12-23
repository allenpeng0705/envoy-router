import { createHash } from 'node:crypto'
import type { HoldoutItem } from './adaptive-holdout.ts'

export const holdoutV2Version = 'adaptive-holdout-v2'
const labels = [
  'quay', 'ridge', 'sable', 'tor', 'umbra', 'vale', 'wick', 'yarrow', 'zeal', 'barrow',
  'cairn', 'dell', 'eddy', 'fjord', 'glen', 'heath', 'inlet', 'knoll', 'loch', 'mesa',
]
const kinds = ['able', 'baker', 'cast', 'easy', 'fox', 'george', 'how', 'item', 'jig', 'king']
const hardLabels = labels.slice(0, 8)
const hardKinds = kinds.slice(0, 5)

function item(id: string, level: 1 | 2, prompt: string, expected: string): HoldoutItem {
  const row = { id, level, prompt, expected }
  return {
    ...row,
    digest: createHash('sha256')
      .update(JSON.stringify([holdoutV2Version, row]))
      .digest('hex'),
  }
}

const easy = labels.flatMap((label, i) =>
  kinds.map((kind, j) => {
    const n = 1000 + i * 10 + j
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
    const n = 1200 + i * 5 + j
    const other = 1600 + i * 5 + j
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

export const adaptiveHoldoutV2: HoldoutItem[] = [...easy, ...hard]

export const holdoutV2Digest = createHash('sha256').update(JSON.stringify(adaptiveHoldoutV2)).digest('hex')
