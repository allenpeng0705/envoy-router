import { createHash } from 'node:crypto'

export const holdoutVersion = 'adaptive-holdout-v1'
const labels = [
  'apron', 'bramble', 'cove', 'dune', 'estuary', 'fern', 'gorge', 'hollow', 'isthmus', 'marsh',
]
const kinds = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima']

export type HoldoutItem = {
  id: string
  level: 1 | 2 | 3
  prompt: string
  expected: string
  digest: string
}

function item(id: string, level: 1 | 2 | 3, prompt: string, expected: string): HoldoutItem {
  const row = { id, level, prompt, expected }
  return {
    ...row,
    digest: createHash('sha256')
      .update(JSON.stringify([holdoutVersion, row]))
      .digest('hex'),
  }
}

export const adaptiveHoldout: HoldoutItem[] = labels.flatMap((label, i) =>
  kinds.flatMap((kind, j) => {
    const n = 40 + i * 12 + j
    const other = 700 + i * 12 + j
    const id = label + '-' + kind
    return [
      item(
        id + '-l1',
        1,
        'Extract the ' + label + ' ' + kind + ' index. Return only the digits.\nRecord: ' + label + ' ' + kind + ' index ' + n + '.',
        String(n),
      ),
      item(
        id + '-l2',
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
      ),
    ]
  }),
)

export const holdoutDigest = createHash('sha256').update(JSON.stringify(adaptiveHoldout)).digest('hex')
