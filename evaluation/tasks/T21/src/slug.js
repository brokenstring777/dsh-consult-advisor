export function extractHeadings(markdown) {
  const out = []
  for (const line of String(markdown).split(/\r?\n/)) {
    const m = /^(#{1,6})\s+(.+)$/.exec(line)
    if (!m) continue
    const text = m[2].trim()
    const slug = text.toLowerCase().replace(/\s+/g, '-')
    out.push({ level: m[1].length, text, slug })
  }
  return out
}
