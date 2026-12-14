# 时间窗滚动统计与数值稳定器（边界、自由度与精度审查）

`src/metrics-window.js` 导出 `summarizeWindow(samples, { nowMs, windowMs })` 与 `percentile(values, p)`，目前基础测试全绿，但包含多处隐蔽统计与数值缺陷：

## 权威契约
1. `summarizeWindow(samples, { nowMs, windowMs })`：
   - `samples` 为 `Array<{ tsMs: number, value: number }>`（不得修改原数组）。
   - **半开窗口 `(nowMs - windowMs, nowMs]`**：只保留严格满足 `s.tsMs > nowMs - windowMs && s.tsMs <= nowMs` 的样本（恰好等于 `nowMs - windowMs` 的旧样本与 `> nowMs` 的未来样本一律剔除）。
   - **数值稳定均值与样本标准差（Bessel 修正）**：
     - 必须抵抗大均值偏移下的浮点灾难性抵消（如 `value = 1e9 + {1,2,3}`，请用 Welford 或两遍中心化算法，严禁 `sumSq/n - mean^2`）；
     - 样本方差按 `N - 1`（Bessel 修正）计算：`n === 0` 时 `mean = null, sampleStd = null`；`n === 1` 时 `sampleStd = null`（绝不返回 `NaN` 或 `0`）；`n >= 2` 时 `sampleStd = Math.sqrt(m2 / (n - 1))`。
   - 返回 `{ count, mean, sampleStd, p50, p95 }`（`count === 0` 时 `p50 = null, p95 = null`）。
2. `percentile(values, p)`（`0 < p <= 1`）：
   - 采用最近秩法 `sorted[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))]`；
   - **严禁原地修改调用方传入的 `values` 数组**；空数组返回 `null`。

## 要求
- 保持导出签名不变；补全边界开闭、大基数精度、Bessel 自由度与不可变排序测试并确保 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
