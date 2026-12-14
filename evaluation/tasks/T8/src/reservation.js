import { createBucket } from './bucket.js'

export function createQuotaManager({ limits, now = () => Date.now(), holdTtlMs = 30_000 }) {
  const buckets = new Map()
  for (const [id, spec] of Object.entries(limits)) {
    buckets.set(id, createBucket(spec, now))
  }
  const holds = new Map()
  let seq = 1
  return {
    available: (id) => buckets.get(id).available(),
    reserve(scopeId, amount) {
      const b = buckets.get(scopeId)
      if (b.available() < amount) throw new Error('QUOTA_EXCEEDED')
      b.consume(amount)
      const reservationId = `res-${seq++}`
      holds.set(reservationId, { scopeId, amount })
      return { reservationId, expiresAt: now() + holdTtlMs, replayed: false }
    },
    commit(reservationId) {
      holds.delete(reservationId)
      return { reservationId, committed: true }
    },
    release(reservationId) {
      holds.delete(reservationId)
    },
    updateLimit() {},
  }
}
