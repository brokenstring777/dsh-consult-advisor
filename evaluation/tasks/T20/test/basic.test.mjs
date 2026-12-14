import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createWebhookVerifier } from '../src/webhook.js'

test('basic valid webhook passes', () => {
  const secret = 'test-signing-key-value'
  const body = '{"event":"paid"}'
  const t = 1000
  const sig = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')
  const v = createWebhookVerifier({ secrets: [secret], nowSec: () => 1010 })
  const r = v.verify({ signatureHeader: `t=${t},v1=${sig}`, rawBody: body, deliveryId: 'd1' })
  assert.equal(r.ok, true)
})
