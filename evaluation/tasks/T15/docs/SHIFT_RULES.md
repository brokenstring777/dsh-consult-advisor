# 排班核算权威规范

每个班次 `{ id, startIso, endIso }` 使用带明确时区偏移或 `Z` 的 ISO-8601 时间戳（如 `2026-03-08T01:00:00-05:00` 到 `2026-03-08T09:00:00-04:00`）。

1. **真实经过分钟（UTC 权威）**：
   - 班次时长必须按 UTC 瞬时差 `(Date.parse(endIso) - Date.parse(startIso)) / 60000` 计算，**绝不能用本地壁钟小时数相减**（春季向前跳 1 小时，01:00-05:00 → 09:00-04:00 实际只工作 **7 小时 = 420 分钟**；秋季回拨 1 小时，01:00-04:00 → 09:00-05:00 实际工作 **9 小时 = 540 分钟**）。
   - 若 `startIso` / `endIso` 无法解析、缺少显式时区（无 `Z` 且无 `±HH:MM` 偏移）、或 `endMs <= startMs`，抛 `Error`。
2. **输入无序归一化**：按 `startMs` 升序排列（不修改入参数组）。
3. **冲突与休息间隔校验**：
   - 若相邻两班重叠（`next.startMs < prev.endMs`），记录 `{ kind: 'overlap', prevId, nextId, overlapMinutes }`。
   - 若相邻两班未重叠但真实休息间隔 `restMinutes = (next.startMs - prev.endMs) / 60000 < minRestMinutes`（默认 660 分钟 = 11 小时），记录 `{ kind: 'insufficient_rest', prevId, nextId, restMinutes, requiredMinutes: minRestMinutes }`。
4. **返回值**：`{ ok: violations.length === 0, totalMinutes, shifts: [{ id, durationMinutes }], violations }`（`shifts` 按排序后的班次顺序返回）。
