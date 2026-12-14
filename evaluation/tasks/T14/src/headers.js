export function getHeader(headers, name) {
  if (!headers) return undefined
  return headers[name] ?? headers[name.toLowerCase()]
}

export function parseCacheControl(val) {
  const out = {}
  if (!val) return out
  for (const part of String(val).split(',')) {
    const [k, v] = part.trim().toLowerCase().split('=')
    if (k) out[k] = v === undefined ? true : Number(v)
  }
  return out
}
