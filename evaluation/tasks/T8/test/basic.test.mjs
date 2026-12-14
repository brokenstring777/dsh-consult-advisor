import test from 'node:test'
import assert from 'node:assert/strict'
import { createQuotaManager } from '../src/reservation.js'

test('basic single-scope reserve and commit', () => {
  let t = 0
  const qm = createQuotaManager({ limits: { org: { capacity: 100, refillPerSec: 10 } }, now: () => t })
  const r = qm.reserve('org', 40, { idempotencyKey: 'k1' })
  assert.equal(qm.available('org'), 60)
  qm.commit(r.reservationId, 40)
  assert.equal(qm.available('org'), 60)
})
