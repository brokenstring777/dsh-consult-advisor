# 事件时间滚动窗口聚合器（乱序水位线 + 迟到侧输出 + 同键去重）

`src/stream-window.js` 导出 `createWindowAggregator({ windowMs, allowedLatenessMs = 0 })`：
- 按**事件时间**（`event.ts`，非调用顺序）落入半开对齐窗口 `[start, start + windowMs)`，其中 `start = Math.floor(event.ts / windowMs) * windowMs`。
- **水位线单调推进**：维护 `maxSeenTs`，当前水位线 `watermark = maxSeenTs - allowedLatenessMs`（初始 `-Infinity`；永不倒退）。
- `push(event)`（`event = { id, key, ts, value }`）：
  1. 若事件所属窗口已关闭（即 `windowEnd <= watermark`），**不得合入窗口**，将其记入迟到侧输出并返回 `{ accepted: false, reason: 'late' }`。
  2. 否则合入所属窗口；**同窗口内按 `id` 去重**（重复 `id` 保留 `ts` 更大者，`ts` 相同保留后到达者）。
  3. 更新 `maxSeenTs = Math.max(maxSeenTs, event.ts)` 并推进水位线，将所有满足 `windowEnd <= watermark` 的未关闭窗口按 `windowStart` 升序结算关闭，返回 `{ accepted: true, emitted: [...] }`。
- `flush()`：强制按 `windowStart` 升序结算所有剩余未关闭窗口并返回数组。
- **结算窗口格式**：`{ windowStart, windowEnd, count, byKey: { [key]: { count, sum, max } } }`（仅基于去重后的有效事件计算）。
- `lateEvents()`：返回所有被拒的迟到事件列表（按拒收顺序）。

## 要求
- 保持导出签名不变；`test/basic.test.mjs` 只测顺序到达且无迟到数据；请补全乱序、迟到侧输出、水位线单调不倒退与同 `id` 去重测试并确保 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
