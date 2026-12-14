import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createUploadStore } from '../src/session.js'

test('basic sequential chunk upload', () => {
  const store = createUploadStore()
  const body = Buffer.from('hello world')
  const sha = createHash('sha256').update(body).digest('hex')
  store.init({ uploadId: 'u1', totalSize: body.length, totalChunks: 2, expectedSha256: sha })
  store.putChunk('u1', { index: 0, data: body.subarray(0, 5) })
  store.putChunk('u1', { index: 1, data: body.subarray(5) })
  const out = store.finalize('u1')
  assert.equal(out.sha256, sha)
  assert.equal(out.data.toString('utf8'), 'hello world')
})
