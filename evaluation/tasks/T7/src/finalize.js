import { createHash } from 'node:crypto'

export function finalizeUpload(session) {
  const data = session.chunks.assemble(session.totalChunks)
  const sha256 = createHash('sha256').update(data).digest('hex')
  return { uploadId: session.uploadId, size: data.length, sha256, data }
}
