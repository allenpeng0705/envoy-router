import type { Ledger } from '../src/ledger.ts'
export const fp = 'a'.repeat(64)
export function seed(db: Ledger, n = 60) {
  for (let i = 0; i < 80; i++) {
    const id = 'train' + i
    db.reserve(id, 0, 0, 'Balanced', { family: 'invoice', difficulty: 2, template: 'invoice-v1' })
    db.record(id, 1, 'local', i < n ? 'verified' : 'unknown', null, 0, 10, fp, 'due-v1')
    db.finish(id, 0, 'ok')
  }
}
export function replayData() {
  const at = Date.now()
  return {
    template: 'audit-subtotal-v1',
    local: fp,
    remote: 'b'.repeat(64),
    localCost: 60,
    remoteCost: 100,
    quality: 0.5,
    pairs: Array.from({ length: 300 }, (_, id) => ({
      id,
      at,
      local: { outcome: 'verified', ms: 50 },
      remote: { outcome: 'verified', ms: 120 },
    })),
  }
}
