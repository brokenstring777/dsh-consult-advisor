/**
 * 用量归一化：把宿主 `TokenUsage` 折成统一口径。
 *
 * 宿主的桶是**互斥**的（`dsh-llm/src/types.ts`）：
 * `inputTokens` 只算未缓存输入，缓存命中单列在 `cacheReadTokens` /
 * `cacheWriteTokens`，`totalTokens` **可以缺**（适配器拿不到权威合计时就不给）。
 *
 * 因此：
 * - 四个桶照收，计费输入 = 未缓存输入 + 缓存读 + 缓存写；
 * - `totalTokens` 缺省时由四桶推导，**不再只加输入输出**（那会把缓存全丢）；
 * - 一个可用数字都没有时返回 `undefined`——**未知就是未知，不记成 0**，
 *   否则日志与面板会把「没报用量」读成「这次没花钱」。
 */

/**
 * 读一个非负桶值。
 * @param {object} usage 用量对象。
 * @param {string} key 字段名。
 * @returns {number} 桶值（非法值按 0）。
 */
function bucketOf(usage, key) {
  const value = usage[key]
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

/**
 * 归一化一次调用的用量。
 * @param {unknown} usage 宿主用量对象。
 * @returns {{inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number, billedInputTokens: number, totalTokens: number, totalFromProvider: boolean}|undefined} 归一化结果；完全未知时返回 undefined。
 */
export function normalizeUsage(usage) {
  if (usage === null || typeof usage !== 'object') return undefined
  const inputTokens = bucketOf(usage, 'inputTokens')
  const outputTokens = bucketOf(usage, 'outputTokens')
  const cacheReadTokens = bucketOf(usage, 'cacheReadTokens')
  const cacheWriteTokens = bucketOf(usage, 'cacheWriteTokens')
  const billedInputTokens = inputTokens + cacheReadTokens + cacheWriteTokens
  const derived = billedInputTokens + outputTokens
  const providerTotal = bucketOf(usage, 'totalTokens')
  const totalFromProvider = providerTotal > 0
  const totalTokens = totalFromProvider ? providerTotal : derived
  // 四桶与 total 全是 0：分不清「真的免费」和「宿主没报」，一律按未知单列。
  if (totalTokens === 0) return undefined
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    billedInputTokens,
    totalTokens,
    totalFromProvider,
  }
}

/**
 * 合并多次物理派发的用量统计（保留缺数语义：若所有派发都缺 usage 则返回 undefined）。
 * @param {Array<{usage?: object}>} dispatches 物理派发记录。
 * @returns {object|undefined} 汇总用量。
 */
export function sumDispatchUsage(dispatches) {
  const fields = ['inputTokens', 'outputTokens', 'totalTokens', 'reasoningTokens', 'cacheReadTokens', 'cacheWriteTokens']
  const totals = {}
  let sawAny = false
  for (const entry of dispatches) {
    const usage = entry?.usage
    const normalized = normalizeUsage(usage)
    if (!normalized) continue
    for (const field of fields) {
      const value = field === 'totalTokens' ? normalized.totalTokens : usage[field]
      if (typeof value === 'number' && Number.isFinite(value)) {
        totals[field] = (totals[field] ?? 0) + value
        sawAny = true
      }
    }
  }
  return sawAny ? totals : undefined
}
