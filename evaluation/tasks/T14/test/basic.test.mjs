import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateCache } from '../src/cache-eval.js'

test('basic fresh cache hit and exact If-None-Match 304', () => {
  const cached = { etag: '"v1"', storedAtSec: 100, headers: { 'cache-control': 'max-age=60' }, status: 200 }
  assert.equal(evaluateCache({ requestHeaders: {}, cached, nowSec: 120 }).action, 'hit')
  assert.equal(evaluateCache({ requestHeaders: { 'if-none-match': '"v1"' }, cached, nowSec: 200 }).status, 304)
})
