import test from 'node:test'
import assert from 'node:assert/strict'
import { createTransferService } from '../src/transfer.js'

test('basic transfer updates balances and reconciles', () => {
  const svc = createTransferService({ alice: 1000, bob: 500 })
  const res = svc.transfer({ idempotencyKey: 'k1', from: 'alice', to: 'bob', amount: 300 })
  assert.equal(res.replayed, false)
  assert.equal(svc.balanceOf('alice'), 700)
  assert.equal(svc.balanceOf('bob'), 800)
  assert.equal(svc.reconcile().ok, true)
})
