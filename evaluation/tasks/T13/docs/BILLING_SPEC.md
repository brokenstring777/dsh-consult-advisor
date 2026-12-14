# 财务折算与分摊规范（v2.4 · 权威口径）

1. **自然月实际天数**：按 `(year, month)`（`month` 为 `1..12`）的自然月实际天数 `D` 计算（含闰年 2 月 29 天、平年 28 天、小月 30 天、大月 31 天），**禁止写死 30 天**。
2. **变更生效日与升级/降级分流**：
   - `effectiveDay` 为 `1..D` 整数（越界抛 `Error`），变更自 `effectiveDay` 当天 00:00 起生效，因此剩余天数为 `remainingDays = D - effectiveDay + 1`。
   - **升级（`newPlanCents > oldPlanCents`）**：当月立即生效，应收补差 = `Math.round((newPlanCents - oldPlanCents) * remainingDays / D)`（整数分），返回 `{ mode: 'upgrade_immediate', daysInMonth: D, remainingDays, deltaCents }`。
   - **降级（`newPlanCents < oldPlanCents`）**：**次周期生效**，当月不退差（`deltaCents: 0`），返回 `{ mode: 'downgrade_next_cycle', daysInMonth: D, remainingDays, deltaCents: 0, nextCycleCents: newPlanCents }`。
   - **平级（`newPlanCents === oldPlanCents`）**：返回 `{ mode: 'noop', daysInMonth: D, remainingDays, deltaCents: 0 }`。
3. **分项分摊（最大余额法 / Hamilton Allocation）**：
   - `splitInvoice(totalCents, weights)`：`totalCents` 为非负整数分，`weights` 为非空非负数组且总和 > 0（非法输入抛 `Error`）。
   - 每项先取 `floor(totalCents * w_i / sumW)`，余数 `rem = totalCents - sum(floors)` 按**小数余部（`(totalCents * w_i) % sumW`）从大到小**依次各加 1 分；小数余部并列时按**索引较小者优先**。
   - 必须严格保证 `sum(result) === totalCents`（零 1 分误差）且每项均为非负整数。
