function compileNaive(pattern) {
  const reStr = '^' + pattern
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .map(seg => {
      if (seg === '**') return '.*'
      if (seg.startsWith(':')) return '([^/]+)'
      return seg.replace(/[-/\\^$+?.()|[\]{}]/g, '\\$&').replace(/\*/g, '[^/]*')
    })
    .join('/') + '$'
  return new RegExp(reStr)
}

export function createRouter(routes) {
  const compiled = routes.map(r => ({ ...r, re: compileNaive(r.pattern) }))
  return {
    match(rawPath) {
      const clean = String(rawPath).replace(/^\/+|\/+$/g, '')
      for (const r of compiled) {
        if (r.re.test(clean)) return { handler: r.handler, params: {} }
      }
      return null
    },
  }
}
