export function createChunkMap() {
  const map = new Map()
  return {
    put(index, buf) {
      map.set(index, Buffer.from(buf))
      return { index, duplicate: false, receivedChunks: map.size }
    },
    size: () => map.size,
    assemble(totalChunks) {
      const parts = []
      for (let i = 0; i < totalChunks; i += 1) parts.push(map.get(i))
      return Buffer.concat(parts)
    },
  }
}
