export function initNodeStates(nodes) {
  const map = new Map()
  for (const n of nodes) map.set(n.id, { status: 'pending', attempts: 0 })
  return map
}
