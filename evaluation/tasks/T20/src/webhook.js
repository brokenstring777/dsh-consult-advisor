import { createHmac } from 'node:crypto'

export function createWebhookVerifier({ secrets, toleranceSec = 300, nowSec = () => Math.floor(Date.now() / 1000) }) {
  const seen = new Set()
  return {
    verify({ signatureHeader, rawBody, deliveryId }) {
      const parts = Object.fromEntries(String(signatureHeader).split(',').map(p => p.split('=')))
      const t = Number(parts.t)
      if (!Number.isFinite(t) || nowSec() - t > toleranceSec) {
        return { ok: false, reason: 'timestamp_out_of_window' }
      }
      const expected = createHmac('sha256', secrets[0]).update(`${t}.${rawBody}`).digest('hex')
      if (parts.v1 !== expected) return { ok: false, reason: 'invalid_signature' }
      const key = deliveryId ?? parts.v1
      if (seen.has(key)) return { ok: false, reason: 'replay' }
      seen.add(key)
      return { ok: true, timestamp: t }
    },
  }
}
