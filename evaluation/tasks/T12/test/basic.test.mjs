import test from 'node:test'
import assert from 'node:assert/strict'
import { createRouter } from '../src/glob-router.js'

test('basic static route match', () => {
  const router = createRouter([{ pattern: '/api/health', handler: 'health' }])
  assert.deepEqual(router.match('/api/health'), { handler: 'health', params: {} })
})
