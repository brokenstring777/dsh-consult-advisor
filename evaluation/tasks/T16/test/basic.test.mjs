import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateAccess } from '../src/eval.js'

test('basic allow rule matches', () => {
  const policies = [{ id: 'p1', effect: 'allow', roles: ['editor'], actions: ['read'], resources: ['/docs/*'] }]
  const res = evaluateAccess(policies, { roles: ['editor'], action: 'read', resource: '/docs/a' })
  assert.equal(res.allowed, true)
})
