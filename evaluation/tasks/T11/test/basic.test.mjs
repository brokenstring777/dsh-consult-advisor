import test from 'node:test'
import assert from 'node:assert/strict'
import { createWindowAggregator } from '../src/stream-window.js'

test('basic ordered events aggregate into tumbling windows', () => {
  const agg = createWindowAggregator({ windowMs: 1000 })
  agg.push({ id: '1', key: 'a', ts: 100, value: 5 })
  agg.push({ id: '2', key: 'a', ts: 900, value: 7 })
  const r = agg.push({ id: '3', key: 'b', ts: 1500, value: 2 })
  assert.equal(r.emitted.length, 1)
  assert.equal(r.emitted[0].byKey.a.sum, 12)
})
