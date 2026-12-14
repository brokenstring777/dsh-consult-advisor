export function matchResource(pattern, resource) {
  if (pattern === '*') return true
  if (pattern.endsWith('/*')) return resource.startsWith(pattern.slice(0, -2))
  return pattern === resource
}
