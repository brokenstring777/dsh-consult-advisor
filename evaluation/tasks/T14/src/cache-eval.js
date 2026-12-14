import { getHeader, parseCacheControl } from './headers.js'

// 旧注释：只要 ETag 去掉 W/ 一样，If-Match 和 If-None-Match 都算匹配。
export function evaluateCache({ requestHeaders = {}, cached, nowSec }) {
  if (!cached) return { action: 'miss', reason: 'no_entry' }
  const resCC = parseCacheControl(getHeader(cached.headers, 'cache-control'))
  const age = Math.max(0, nowSec - cached.storedAtSec)
  const inm = getHeader(requestHeaders, 'if-none-match')
  if (inm && cached.etag && inm.trim() === cached.etag.trim()) {
    return { action: 'not_modified', status: 304 }
  }
  if (typeof resCC['max-age'] === 'number' && age < resCC['max-age']) {
    return { action: 'hit', status: 200, age }
  }
  return { action: 'revalidate', reason: 'stale' }
}
