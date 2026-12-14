import test from 'node:test'
import assert from 'node:assert/strict'
import { auditShifts } from '../src/schedule.js'

test('basic daytime shift duration', () => {
  const res = auditShifts([{ id: 's1', startIso: '2026-06-01T08:00:00Z', endIso: '2026-06-01T16:00:00Z' }])
  assert.equal(res.ok, true)
  assert.equal(res.totalMinutes, 480)
})
