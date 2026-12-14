import test from 'node:test'
import assert from 'node:assert/strict'
import { selectMaxSatisfying } from '../src/resolver.js'

test('basic caret range picks highest stable minor', () => {
  assert.equal(selectMaxSatisfying(['1.0.0', '1.4.2', '2.0.0'], '^1.2.0'), '1.4.2')
})
