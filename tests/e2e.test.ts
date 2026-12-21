import test from 'node:test'
import { active, replay } from './scenarios.ts'
for (const id of active)
  test(id, { timeout: 15000 }, async () => {
    await replay(id)
  })
