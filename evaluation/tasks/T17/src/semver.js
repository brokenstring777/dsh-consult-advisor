export function parseSemver(str) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(str).trim())
  if (!m) throw new Error(`invalid semver: ${str}`)
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: [], build: '' }
}

export function compareSemver(a, b) {
  const pa = typeof a === 'string' ? parseSemver(a) : a
  const pb = typeof b === 'string' ? parseSemver(b) : b
  return (pa.major - pb.major) || (pa.minor - pb.minor) || (pa.patch - pb.patch)
}

export function satisfies(version, range) {
  const v = parseSemver(version)
  if (range.startsWith('^')) {
    const base = parseSemver(range.slice(1))
    return v.major === base.major && compareSemver(v, base) >= 0
  }
  return compareSemver(v, parseSemver(range)) === 0
}
