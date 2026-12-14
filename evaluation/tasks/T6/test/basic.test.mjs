import test from 'node:test'
import assert from 'node:assert/strict'
import { loadConfig } from '../src/loader.js'

test('basic flat override works', () => {
  const cfg = loadConfig([{ host: 'localhost', port: 80 }, { port: 8080 }])
  assert.deepEqual(cfg, { host: 'localhost', port: 8080 })
})
