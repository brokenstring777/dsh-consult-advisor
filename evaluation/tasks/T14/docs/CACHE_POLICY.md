# HTTP 缓存裁决规范（权威口径）

`evaluateCache({ requestHeaders, cached, nowSec })`：
- `requestHeaders`：大小写不敏感请求头对象（如 `If-None-Match`、`If-Match`、`If-Modified-Since`、`Cache-Control`）。
- `cached`：`{ etag?, lastModifiedSec?, storedAtSec, headers: { 'cache-control'?, vary? }, status: 200 }`（可能为 `null`）。
- `nowSec`：当前 Unix 秒。

裁决规则（按优先级从高到低）：
1. **不可复用性检查**：
   - 若 `cached` 为空 → `{ action: 'miss', reason: 'no_entry' }`。
   - 若响应 `Cache-Control` 含 `no-store` 或响应 `Vary` 含 `*` → 绝不可复用，返回 `{ action: 'miss', reason: 'uncacheable' }`。
   - 若请求 `Cache-Control` 含 `no-store` 或 `no-cache` → 不可直接命中（须重验证或回源，进入条件校验/回源，不得返回 `hit`）。
2. **条件请求判定（仅当有 `cached` 且可参与验证）**：
   - **`If-Match`（强比较，RFC 9110 §8.8.3.2）**：若存在 `If-Match`：
     - `*` 匹配任意已存在条目；
     - 否则仅当目标 `etag` 存在、且目标与候选**都不是弱 ETag（不以 `W/` 开头）**且字面相等时才匹配；
     - 若不匹配 → 返回 `{ action: 'precondition_failed', status: 412 }`。
   - **`If-None-Match`（弱比较）**：若存在 `If-None-Match`：
     - 忽略 `If-Modified-Since`（RFC 9110 §13.1.3：**有 `If-None-Match` 时绝不回退看 `If-Modified-Since`**）；
     - 弱比较：剥离两侧可选 `W/` 前缀后比较引号内不透明标签；若匹配（或为 `*`）→ 返回 `{ action: 'not_modified', status: 304 }`。
   - **`If-Modified-Since`**：仅当**不存在** `If-None-Match` 时生效；若 `cached.lastModifiedSec <= imsSec` → 返回 `{ action: 'not_modified', status: 304 }`。
3. **新鲜度判定**：
   - 请求不含 `no-cache`/`no-store` 且响应不含 `no-cache` 且 `max-age` 有效（`age = Math.max(0, nowSec - cached.storedAtSec) < maxAge`，且若请求带 `max-age=R` 须同时满足 `age < R`）→ 返回 `{ action: 'hit', status: 200, age }`。
   - 否则 → 返回 `{ action: 'revalidate', reason: 'stale' }`。
