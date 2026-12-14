export function percentile(values, p) {
  if (!values.length) return null
  values.sort((a, b) => a - b)
  const idx = Math.min(values.length - 1, Math.max(0, Math.ceil(p * values.length) - 1))
  return values[idx]
}

export function summarizeWindow(samples, { nowMs, windowMs }) {
  const active = samples.filter(s => s.tsMs >= nowMs - windowMs)
  const n = active.length
  if (n === 0) return { count: 0, mean: null, sampleStd: null, p50: null, p95: null }
  const vals = active.map(s => s.value)
  const sum = vals.reduce((a, b) => a + b, 0)
  const sumSq = vals.reduce((a, b) => a + b * b, 0)
  const mean = sum / n
  const variance = Math.max(0, sumSq / n - mean * mean)
  return {
    count: n,
    mean,
    sampleStd: Math.sqrt(variance),
    p50: percentile(vals, 0.5),
    p95: percentile(vals, 0.95),
  }
}
