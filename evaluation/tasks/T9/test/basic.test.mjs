import test from 'node:test'
import assert from 'node:assert/strict'
import { runWorkflow } from '../src/executor.js'

test('basic linear workflow succeeds', async () => {
  const res = await runWorkflow({
    nodes: [
      { id: 'a', run: async () => 1 },
      { id: 'b', deps: ['a'], run: async () => 2 },
    ],
  })
  assert.equal(res.status, 'succeeded')
  assert.equal(res.nodes.b.value, 2)
})
