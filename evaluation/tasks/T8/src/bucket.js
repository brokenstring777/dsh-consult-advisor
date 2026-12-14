export function createBucket({ capacity, refillPerSec }, now) {
  let tokens = capacity
  let updatedAt = now()
  return {
    available() {
      const elapsedSec = Math.max(0, (now() - updatedAt) / 1000)
      tokens = Math.min(capacity, tokens + elapsedSec * refillPerSec)
      updatedAt = now()
      return Math.floor(tokens)
    },
    consume(amount) {
      tokens -= amount
    },
  }
}
