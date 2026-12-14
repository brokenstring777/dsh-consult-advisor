import { mergeLayers } from './merge.js'
import { resolveRefs } from './resolve.js'

export function loadConfig(layers, env = {}) {
  const merged = mergeLayers(layers)
  return resolveRefs(merged, env)
}
