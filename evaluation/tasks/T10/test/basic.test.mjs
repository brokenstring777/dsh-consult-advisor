import test from 'node:test'
import assert from 'node:assert/strict'
import { shortestPath } from '../src/shortest-path.js'

test('basic negative edge without cycle', () => {
  const g = {
    nodes: ['A', 'B', 'C'],
    edges: [{ from: 'A', to: 'B', weight: 4 }, { from: 'B', to: 'C', weight: -2 }, { from: 'A', to: 'C', weight: 5 }],
  }
  const res = shortestPath(g, 'A', 'C')
  assert.equal(res.status, 'ok')
  assert.equal(res.distance, 2)
  assert.deepEqual(res.path, ['A', 'B', 'C'])
})
