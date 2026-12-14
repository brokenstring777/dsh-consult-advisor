import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeWindow } from '../src/metrics-window.js'

test('basic window count and mean', () => {
  const res = summarizeWindow([
    { tsMs: 90, value: 10 },
    { tsMs: 95, value: 20 },
  ], { nowMs: 100, windowMs: 20 })
  assert.equal(res.count, 2)
  assert.equal(res.mean, 15)
})
