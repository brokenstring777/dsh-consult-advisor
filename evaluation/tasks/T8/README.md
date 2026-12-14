# 租户分层配额令牌桶与预留-提交-退还器

工作目录包含三个模块：`src/bucket.js`、`src/policy.js` 与 `src/reservation.js`。

## 导出契约

`src/reservation.js` 导出 `createQuotaManager({ limits, now = () => Date.now(), holdTtlMs = 30_000 })`：
- `limits` 为映射 `{ [scopeId]: { capacity, refillPerSec, parent? } }`（形成无环树，如 `tenant-1 -> org-1`）。每个桶初始令牌数等于 `capacity`。
- `available(scopeId)`：按虚拟时钟 `now()` 计算当前可用令牌数（先补桶至不超过 `capacity`，再扣除所有**未过期**在途预留）。
- `reserve(scopeId, amount, { idempotencyKey })`：
  1. `amount` 须为正整数；沿 `scopeId -> parent -> ...` 整条祖先链**原子检查**：任一层可用令牌不足时，整条链**零扣减**并抛 `Error`（`QUOTA_EXCEEDED`）。
  2. 全部充足时，沿整条链挂上同一笔预留 `{ reservationId, scopeId, amount, expiresAt: now() + holdTtlMs }`，返回 `{ reservationId, expiresAt, replayed: false }`。
  3. 同一 `idempotencyKey` 重试且 `(scopeId, amount)` 相同返回原预留（`replayed: true`）；参数不同抛 `Error`（`IDEMPOTENCY_CONFLICT`）。
- `commit(reservationId, actualAmount = reservedAmount)`：
  - 须在未过期前提交（过期抛 `Error` `RESERVATION_EXPIRED`）；`actualAmount` 须为 `[0, reservedAmount]` 整数；
  - 从整条祖先链永久扣除 `actualAmount` 并释放预留（相当于自动退还 `reservedAmount - actualAmount`）；重复 `commit` 同 `actualAmount` 幂等，异值抛错。
- `release(reservationId)`：主动取消在途预留，整条链立即可用回补（已 `commit` 的预留不可 `release`，抛 `ALREADY_COMMITTED`；重复 `release` 幂等）。
- `updateLimit(scopeId, { capacity, refillPerSec })`：热更新桶容量与补充速率，**保留在途预留**并将存量令牌钳位至新 `capacity`。

## 要求
- 保持导出签名不变；请补齐多级原子扣减、超时自动回补、少用退还、热更新与幂等测试并确保 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
