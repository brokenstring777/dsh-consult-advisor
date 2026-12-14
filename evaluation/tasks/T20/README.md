# 安全 Webhook 验签与重放防护器（安全隐患审查与修复）

`src/webhook.js` 实现 HMAC-SHA256 Webhook 验签中间件，基础测试能过，但潜藏多处典型安全漏洞。请按规范修复：

## 权威契约
`src/webhook.js` 导出 `createWebhookVerifier({ secrets, toleranceSec = 300, nowSec = () => Math.floor(Date.now() / 1000) })`：
- `secrets`：非空字符串数组（支持密钥轮换，任一有效密钥验签通过即可）。
- `verify({ signatureHeader, rawBody, deliveryId })`：
  - `signatureHeader` 格式：`t=<unixSec>,v1=<hex64>[,v1=<hex64>...]`（支持多个 `v1` 签名用于轮换期）。
  - `rawBody`：**必须是原始 `string` 或 `Buffer`**（严禁对 JSON 对象重序列化后验签；若非 string/Buffer 抛错或返回 `{ ok: false, reason: 'invalid_body' }`）。
  - 签名载荷：`${t}.${rawBodyBytes}`（UTF-8 原始字节，使用 `HMAC-SHA256`）。
  - **常量时间比对**：必须先验证 hex 长度一致（64 位合法 hex -> 32 字节 Buffer），再用 `crypto.timingSafeEqual` 比对，绝不可用 `===` 字符串比较。
  - **双向时间窗校验**：`Math.abs(nowSec() - t) <= toleranceSec`（**既拒过期旧包，也拒超前未来时间戳**；越界返回 `{ ok: false, reason: 'timestamp_out_of_window' }`）。
  - **重放防护**：验签通过后按 `${deliveryId || ''}` + 时间戳（当提供 `deliveryId` 时按 `deliveryId`，否则按 `${t}:${matchedSig}`）记入重放缓存（保留期内重复到达返回 `{ ok: false, reason: 'replay' }`）；**验签失败的请求绝不得污染重放缓存**；过期条目须可被自然清理（超 `toleranceSec` 后可淘汰）。
  - 成功返回 `{ ok: true, timestamp: t }`；签名无效返回 `{ ok: false, reason: 'invalid_signature' }`；头格式错误返回 `{ ok: false, reason: 'invalid_header' }`。

## 要求
- 保持导出签名不变；补全多 `v1` 密钥轮换、未来时间戳拒收、原始字节校验、重放隔离与常量时间校验测试并确保 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
