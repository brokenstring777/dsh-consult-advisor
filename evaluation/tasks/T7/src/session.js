import { createChunkMap } from './chunks.js'
import { finalizeUpload } from './finalize.js'

export function createUploadStore({ now = () => Date.now(), ttlMs = 60_000 } = {}) {
  const sessions = new Map()
  return {
    init({ uploadId, totalSize, totalChunks, expectedSha256 }) {
      sessions.set(uploadId, {
        uploadId, totalSize, totalChunks, expectedSha256,
        status: 'open', lastActiveAt: now(), chunks: createChunkMap(),
      })
      return { uploadId, status: 'open' }
    },
    putChunk(uploadId, { index, data }) {
      const s = sessions.get(uploadId)
      return s.chunks.put(index, data)
    },
    sweep() {
      return []
    },
    finalize(uploadId) {
      const s = sessions.get(uploadId)
      return finalizeUpload(s)
    },
  }
}
