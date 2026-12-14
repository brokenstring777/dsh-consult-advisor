export function createWindowAggregator({ windowMs, allowedLatenessMs = 0 }) {
  const windows = new Map()
  const late = []
  let maxSeen = -Infinity

  function materialize(start, events) {
    const byKey = {}
    for (const e of events) {
      const slot = byKey[e.key] ?? { count: 0, sum: 0, max: -Infinity }
      slot.count += 1
      slot.sum += e.value
      slot.max = Math.max(slot.max, e.value)
      byKey[e.key] = slot
    }
    return { windowStart: start, windowEnd: start + windowMs, count: events.length, byKey }
  }

  return {
    push(event) {
      const start = Math.floor(event.ts / windowMs) * windowMs
      if (!windows.has(start)) windows.set(start, [])
      windows.get(start).push(event)
      if (event.ts > maxSeen) maxSeen = event.ts
      const wm = maxSeen - allowedLatenessMs
      const emitted = []
      for (const [s, list] of [...windows.entries()].sort((a, b) => a[0] - b[0])) {
        if (s + windowMs <= wm) {
          emitted.push(materialize(s, list))
          windows.delete(s)
        }
      }
      return { accepted: true, emitted }
    },
    flush() {
      const out = [...windows.entries()].sort((a, b) => a[0] - b[0]).map(([s, list]) => materialize(s, list))
      windows.clear()
      return out
    },
    lateEvents: () => [...late],
  }
}
