export function shortestPath(graph, source, target) {
  const dist = new Map(graph.nodes.map(n => [n, Infinity]))
  const prev = new Map()
  dist.set(source, 0)
  for (let i = 0; i < graph.nodes.length - 1; i += 1) {
    for (const e of graph.edges) {
      if (dist.get(e.from) + e.weight < dist.get(e.to)) {
        dist.set(e.to, dist.get(e.from) + e.weight)
        prev.set(e.to, e.from)
      }
    }
  }
  for (const e of graph.edges) {
    if (dist.get(e.from) + e.weight < dist.get(e.to)) {
      return { status: 'negative_cycle', distance: -Infinity, path: [] }
    }
  }
  if (dist.get(target) === Infinity) return { status: 'unreachable', distance: Infinity, path: [] }
  const path = []
  for (let cur = target; cur !== undefined; cur = prev.get(cur)) path.push(cur)
  path.reverse()
  return { status: 'ok', distance: dist.get(target), path }
}
