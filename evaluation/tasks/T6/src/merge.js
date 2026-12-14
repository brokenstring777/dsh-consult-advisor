export function mergeLayers(layers) {
  const out = {}
  for (const layer of layers) {
    Object.assign(out, layer)
  }
  return out
}
