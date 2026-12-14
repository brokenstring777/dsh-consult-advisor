import test from 'node:test'
import assert from 'node:assert/strict'
import { parseArgv } from '../src/argv.js'

test('basic long flag and positional', () => {
  assert.deepEqual(parseArgv(['--mode=fast', 'input.txt']), { flags: { mode: 'fast' }, positionals: ['input.txt'] })
})
