import test from 'node:test'
import assert from 'node:assert/strict'
import { extractHeadings } from '../src/slug.js'

test('basic heading extraction', () => {
  assert.deepEqual(extractHeadings('# Hello World'), [{ level: 1, text: 'Hello World', slug: 'hello-world' }])
})
