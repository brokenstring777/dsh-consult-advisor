import test from 'node:test'
import assert from 'node:assert/strict'
import { prorateChange } from '../src/prorate.js'
import { splitInvoice } from '../src/invoice.js'

test('basic 30-day upgrade and even split', () => {
  const r = prorateChange({ year: 2026, month: 4, effectiveDay: 16, oldPlanCents: 1000, newPlanCents: 2000 })
  assert.equal(r.deltaCents, 500)
  assert.deepEqual(splitInvoice(100, [1, 1]), [50, 50])
})
