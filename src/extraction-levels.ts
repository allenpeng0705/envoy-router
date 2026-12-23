import { createHash } from 'node:crypto'

const referenceSuite = 'reference-v1'
type Reference = {
  history?: { role: string; content: string }[]
  id: string
  track: 'extraction'
  level: number
  prompt: string
  expected: string
  digest: string
}

const fields = [
  'amber', 'birch', 'cedar', 'delta', 'ember', 'flint', 'grove', 'harbor', 'ivory', 'jasper',
  'kelp', 'lotus', 'maple', 'nickel', 'onyx', 'pebble', 'quartz', 'raven', 'sable', 'topaz',
  'umber', 'violet', 'willow', 'xenon', 'yarrow', 'zephyr', 'acorn', 'brook', 'cinder', 'drift',
  'elm', 'fjord', 'glade', 'heath', 'inlet', 'juniper', 'knoll', 'lagoon', 'meadow', 'needle',
  'orchard', 'pine', 'quarry', 'ridge', 'spruce', 'thicket', 'upland', 'valley', 'wharf', 'yield',
  'anchor', 'beacon', 'canvas', 'dynamo', 'engine', 'furnace', 'girder', 'hinge', 'island', 'jetty',
  'kernel', 'ladder', 'magnet', 'nozzle', 'orbit', 'piston', 'quill', 'rotor', 'socket', 'turbine',
  'cable', 'dial', 'fuse', 'gauge', 'hull', 'impeller', 'joint', 'keel', 'lever', 'mast',
]

function digest(row: Omit<Reference, 'digest'>): Reference {
  return {
    ...row,
    digest: createHash('sha256')
      .update(JSON.stringify([referenceSuite, row]))
      .digest('hex'),
  }
}

export const extractionLevels: Reference[] = fields.flatMap((field, i) => {
  const low = 120 + i
  const high = 340 + i
  const mid = 560 + i
  return [
    digest({
      id: 'extract-l50-' + field,
      track: 'extraction',
      level: 2,
      prompt:
        'Extract the ' +
        field +
        ' count. Return only the digits.\nRecord: ' +
        field +
        ' count ' +
        low +
        '. Spare reading ' +
        high +
        '.',
      expected: String(low),
    }),
    digest({
      id: 'extract-l75-' + field,
      track: 'extraction',
      level: 3,
      prompt:
        'Extract the confirmed ' +
        field +
        ' count. Return only the digits.\nRecord: Draft ' +
        field +
        ' count ' +
        low +
        '. Correction: confirmed ' +
        field +
        ' count ' +
        mid +
        '.',
      expected: String(mid),
    }),
  ]
})
