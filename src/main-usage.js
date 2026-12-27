/**
 * 主模型侧 token 记账（零 LLM 调用）。
 *
 * 为什么需要它
 * ------------
 * 这个插件的立项主张是「flash 主模型 + 强模型顾问」比「全程强模型」省 token。
 * 但插件此前只统计顾问侧的用量（`runtime.recordAdvisorCall`），主模型这一侧
 * 完全空白 —— 于是这个主张既无法证实，也无法证伪。
 *
 * 数字从哪来
 * ----------
 * 宿主把主模型每轮的用量写进了会话事件：`assistant/message` 事件的
 * `data.usage`（dsh-session 的事件类型；`step/end` 不带 usage）。
 * 插件本来就监听 `session/event`（见 index.js），所以从事件流里累计即可。
 *
 *   inputTokens       未缓存输入
 *   outputTokens      输出（含 reasoningTokens，不重复计）
 *   cacheReadTokens   缓存读取
 *   cacheWriteTokens  缓存写入
 *
 * 四个计数互斥；计费输入 = input + cacheRead + cacheWrite。
 *
 * 为什么不用「咨询前后取差值」
 * ------------------------
 * 工具执行期间主模型是**暂停**的：它等工具结果，不会产生
 * `assistant/message` 事件。所以咨询前后读累计值，差值恒为 0 —— 那是
 * 采样窗口的错误，不是「没花 token」。按事件累计才对。
 *
 * 与顾问侧统计的组合
 * ------------------
 * 当前双账核算：主模型侧记录四个互斥 token 桶，顾问侧单独记录调用次数与 token，
 * 两者单位/计费方式不同，绝不混加。宿主暂未向插件暴露 profile 的 `creditMultiplier`，
 * 因此 `mainCredits` 尚未接线（面板不展示编造的 0 值，订阅配额百分比账本当前缺席）。
 * 底部保留的 `estimateCredits` 为纯辅助函数，仅在调用方显式传入倍率时做离线换算。
 */

/** 主模型 usage 的四个互斥桶。 */
const USAGE_BUCKETS = Object.freeze([
  'uncachedInputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
])

/**
 * 从事件的 stream 记录里取最后一个 usage chunk。
 *
 * 宿主自己的 token-meter 投影就是这么取的（dsh-token-meter/src/usage-projection.ts
 * 的 `usageOf`：`lastAssistantStreamChunk(event.data.stream, 'usage')?.usage`），
 * 因为 `assistant/attempt` 事件没有顶层 usage 字段，它只在 stream 里。
 *
 * @param {unknown} stream 事件的 `data.stream`。
 * @returns {object|undefined} usage 对象。
 */
function usageFromStream(stream) {
  if (!Array.isArray(stream)) return undefined
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const record = stream[index]
    if (record === null || typeof record !== 'object') continue
    if (record.type !== 'chunk') continue
    const chunk = record.chunk
    if (chunk === null || typeof chunk !== 'object') continue
    if (chunk.type !== 'usage') continue
    return chunk.usage
  }
  return undefined
}

/**
 * 判断 assistant/attempt 的 stream 中是否已经出现 finish chunk。
 *
 * 宿主 tokenUsage v3 起：attempt 的流一旦到达 finish，就关闭当前替换槽
 *（即使该 attempt 的 usage 没变），让同一 (turn, step) 的下一 attempt 累加。
 *
 * @param {unknown} stream 事件的 `data.stream`。
 * @returns {boolean} 是否含 finish chunk。
 */
function hasFinishChunk(stream) {
  if (!Array.isArray(stream)) return false
  for (const record of stream) {
    if (record === null || typeof record !== 'object') continue
    if (record.type !== 'chunk') continue
    const chunk = record.chunk
    if (chunk === null || typeof chunk !== 'object') continue
    if (chunk.type === 'finish') return true
  }
  return false
}

/**
 * 两个用量桶是否完全相同（与宿主的 bucketsEqual 一致）。
 *
 * @param {object} left 左桶。
 * @param {object} right 右桶。
 * @returns {boolean} 是否逐字段相同。
 */
function bucketsEqual(left, right) {
  return left.uncachedInputTokens === right.uncachedInputTokens
    && left.outputTokens === right.outputTokens
    && left.cacheReadTokens === right.cacheReadTokens
    && left.cacheWriteTokens === right.cacheWriteTokens
}

/**
 * 主模型侧的用量折叠器。
 *
 * 语义与宿主自己的 token-meter 投影**完全一致**（dsh-token-meter/src/
 * usage-projection.ts 的 `addReplacing`）：
 *
 *   - 同一 (turn, step) 再次出现 usage 时，**替换**上一次的值，而不是叠加；
 *   - `llm/retry-started` 结束替换槽，使重试后的那次 attempt 重新计入；
 *   - `assistant/attempt` 的 stream 已到 finish chunk 时同样关闭替换槽
 *     （与宿主 tokenUsage stateVersion 3 对齐），下一 attempt 改为累加。
 *
 * 为什么不能简单累加：一次被重试覆盖的尝试，它的用量已经被下一次尝试替换
 * 了；再累加就会把同一段对话计两次。宿主用替换语义，插件必须一样，否则两边
 * 的数对不上。
 */
export class MainUsageFolder {
  constructor() {
    /** 累计四桶。 */
    this.totals = {
      uncachedInputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      billedInputTokens: 0,
      totalTokens: 0,
    }
    /** 已计入的调用次数（每次「结算」算一次，替换不计新的次数）。 */
    this.calls = 0
    /** 上一次计入的 (turn, step) 及其四桶，供替换用。 */
    this.last = null
  }

  /**
   * 折入一个会话事件。
   *
   * @param {object|undefined} event 会话事件。
   * @returns {boolean} 本次事件是否计入了用量。
   */
  apply(event) {
    if (event === null || event === undefined || typeof event !== 'object') return false
    const type = event.type
    // 重试开始：结束替换槽，让随后的 attempt 重新计入（与宿主一致）。
    if (type === 'llm/retry-started') {
      const retryTurn = event.data?.turn
      const retryStep = event.data?.step
      if (this.last !== null && retryTurn !== undefined && retryStep !== undefined
        && this.last.turn === retryTurn
        && this.last.step === retryStep) {
        this.last = null
      }
      return false
    }
    if (type !== 'assistant/message' && type !== 'assistant/attempt') return false
    const usage = mainUsageOfEvent(event)
    if (usage === undefined) return false
    const closesSlot = type === 'assistant/attempt' && hasFinishChunk(event.data?.stream)
    const turn = event.data?.turn
    const step = event.data?.step
    // 替换只适用于「同一个 (turn, step) 的二次结算」。缺少 turn/step 时
    // 无法判定是不是同一次，只能各自计入，不能替换（否则两段互不相干的
    // 用量会互相顶掉）。
    const sameSlot = turn !== undefined && step !== undefined
      && this.last !== null && this.last.turn === turn && this.last.step === step
    const previous = sameSlot ? this.last.buckets : undefined
    // 同一 (turn, step) 的第二次结算若四桶完全相同，说明是同一份用量的
    // 重复投递，跳过（与宿主一致）。
    if (previous !== undefined && bucketsEqual(previous, usage)) {
      // 即使重复投递不计新用量，已到 finish 的 attempt 仍必须关闭替换槽。
      if (closesSlot) this.last = null
      return false
    }
    // 同一 (turn, step) 的第二次结算替换上一次；否则叠加。
    this.totals.uncachedInputTokens += usage.uncachedInputTokens - (previous?.uncachedInputTokens ?? 0)
    this.totals.outputTokens += usage.outputTokens - (previous?.outputTokens ?? 0)
    this.totals.cacheReadTokens += usage.cacheReadTokens - (previous?.cacheReadTokens ?? 0)
    this.totals.cacheWriteTokens += usage.cacheWriteTokens - (previous?.cacheWriteTokens ?? 0)
    this.totals.billedInputTokens = this.totals.uncachedInputTokens
      + this.totals.cacheReadTokens
      + this.totals.cacheWriteTokens
    this.totals.totalTokens = this.totals.billedInputTokens + this.totals.outputTokens
    if (previous === undefined) this.calls += 1
    this.last = closesSlot ? null : {
      turn,
      step,
      buckets: {
        uncachedInputTokens: usage.uncachedInputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        billedInputTokens: usage.billedInputTokens,
        totalTokens: usage.totalTokens,
      },
    }
    return true
  }

  /**
   * 当前的累计用量快照。
   *
   * @returns {{mainCalls: number, mainBilledInputTokens: number, mainOutputTokens: number, mainCacheReadTokens: number, mainCacheWriteTokens: number, mainTotalTokens: number, hasMainUsage: boolean}}
   */
  snapshot() {
    return {
      mainCalls: this.calls,
      mainBilledInputTokens: this.totals.billedInputTokens,
      mainOutputTokens: this.totals.outputTokens,
      mainCacheReadTokens: this.totals.cacheReadTokens,
      mainCacheWriteTokens: this.totals.cacheWriteTokens,
      mainTotalTokens: this.totals.totalTokens,
      hasMainUsage: this.calls > 0,
    }
  }
}

/**
 * 把一条会话事件里的主模型 usage 归一成记账结构。
 *
 * 认两个事件：`assistant/message`（主模型正常结算）与 `assistant/attempt`
 * （没有可见消息的一次尝试，例如重试）。
 *
 * usage 的取法与宿主一致：`assistant/message` 顶层带 `usage` 时用它，否则
 * 回退到 `data.stream` 里最后一个 usage chunk（`assistant/attempt` 只有
 * stream 里那一份）。取法与宿主不同会导致同一份用量被重复计或漏计。
 *
 * @param {object|undefined} event 会话事件。
 * @returns {{uncachedInputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number, billedInputTokens: number, totalTokens: number}|undefined}
 */
export function mainUsageOfEvent(event) {
  if (event === null || event === undefined || typeof event !== 'object') return undefined
  const type = event.type
  if (type !== 'assistant/message' && type !== 'assistant/attempt') return undefined
  const usage = event.data?.usage ?? usageFromStream(event.data?.stream)
  if (usage === null || usage === undefined || typeof usage !== 'object') return undefined
  const read = (key) => {
    const value = usage[key]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
  }
  const uncachedInputTokens = read('inputTokens')
  const outputTokens = read('outputTokens')
  const cacheReadTokens = read('cacheReadTokens')
  const cacheWriteTokens = read('cacheWriteTokens')
  const billedInputTokens = uncachedInputTokens + cacheReadTokens + cacheWriteTokens
  const totalTokens = billedInputTokens + outputTokens
  if (totalTokens === 0) return undefined
  return {
    uncachedInputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    billedInputTokens,
    totalTokens,
  }
}

/**
 * 把宿主投影的 TokenUsageProjection 归一成插件内部的记账结构。
 *
 * @param {unknown} projection `sessionProjections` 的 tokenUsage 投影。
 * @returns {{uncachedInputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number, billedInputTokens: number, totalTokens: number}|undefined}
 */
export function normalizeMainUsage(projection) {
  if (projection === null || projection === undefined || typeof projection !== 'object') return undefined
  const read = (key) => {
    const value = projection[key]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
  }
  const uncachedInputTokens = read('uncachedInputTokens')
  const outputTokens = read('outputTokens')
  const cacheReadTokens = read('cacheReadTokens')
  const cacheWriteTokens = read('cacheWriteTokens')
  // 计费输入：未缓存输入 + 缓存读取 + 缓存写入（宿主把 inputTokens 定义为
  // 仅未缓存输入，见 dsh-llm/src/types.ts 的 TokenUsage 注释）。
  const billedInputTokens = uncachedInputTokens + cacheReadTokens + cacheWriteTokens
  const totalTokens = billedInputTokens + outputTokens
  if (totalTokens === 0) return undefined
  return {
    uncachedInputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    billedInputTokens,
    totalTokens,
  }
}

/**
 * 读取一个会话当前的主模型累计用量。
 *
 * 走宿主的 sessionProjections 投影：这是宿主已经算好的累计值，读取不触发
 * 任何模型调用。投影不可用时返回 undefined（调用方应据此跳过记账，而不是
 * 记 0 —— 0 与"没数据"是两回事）。
 *
 * @param {object} ctx 宿主上下文。
 * @param {object|undefined} session 会话对象。
 * @returns {ReturnType<typeof normalizeMainUsage>|undefined}
 */
export function readMainUsage(ctx, session) {
  if (session === null || session === undefined) return undefined
  let projections
  try {
    projections = typeof ctx?.get === 'function' ? ctx.get('sessionProjections') : undefined
  } catch {
    return undefined
  }
  if (projections === undefined || projections === null) return undefined
  // DSH 0.3.0-rc.1 起正式 API 为 getProjections(session, keys)，
  // snapshot(session, keys) 为 @deprecated 等价别名；优先走新接口，旧宿主回退 snapshot。
  const read = typeof projections.getProjections === 'function'
    ? projections.getProjections
    : projections.snapshot
  if (typeof read !== 'function') return undefined
  try {
    const snapshot = read.call(projections, session, ['tokenUsage'])
    const values = snapshot?.values
    return normalizeMainUsage(values?.tokenUsage)
  } catch {
    return undefined
  }
}

/**
 * 两次读取之间的差值：一次咨询期间主模型额外花掉的 token。
 *
 * 负数（理论上不该出现：宿主累加值只增不减）按 0 处理，并标记为不可信。
 *
 * @param {ReturnType<typeof normalizeMainUsage>|undefined} before 咨询前的累计值。
 * @param {ReturnType<typeof normalizeMainUsage>|undefined} after 咨询后的累计值。
 * @returns {{delta: ReturnType<typeof normalizeMainUsage>, reliable: boolean}|undefined}
 */
export function diffMainUsage(before, after) {
  if (after === undefined) return undefined
  if (before === undefined) return { delta: after, reliable: false }
  const pick = (key) => after[key] - before[key]
  const uncachedInputTokens = pick('uncachedInputTokens')
  const outputTokens = pick('outputTokens')
  const cacheReadTokens = pick('cacheReadTokens')
  const cacheWriteTokens = pick('cacheWriteTokens')
  const billedInputTokens = pick('billedInputTokens')
  const totalTokens = pick('totalTokens')
  const reliable = uncachedInputTokens >= 0 && outputTokens >= 0 && cacheReadTokens >= 0 && cacheWriteTokens >= 0
  return {
    delta: {
      uncachedInputTokens: Math.max(0, uncachedInputTokens),
      outputTokens: Math.max(0, outputTokens),
      cacheReadTokens: Math.max(0, cacheReadTokens),
      cacheWriteTokens: Math.max(0, cacheWriteTokens),
      billedInputTokens: Math.max(0, billedInputTokens),
      totalTokens: Math.max(0, totalTokens),
    },
    reliable,
  }
}

/**
 * 用 profile 的 creditMultiplier 把主模型 token 折算成 credits 估算。
 *
 * creditMultiplier 是该模型相对基准价的倍率（profile 的 cordis.patch.yml 里
 * 每个模型都有一项，例如 deepseek-v4.1-flash x0.11 / deepseek-v4-pro x0.51）。
 * 拿不到倍率时返回 undefined —— 不猜价。
 *
 * @param {object|undefined} usage 主模型 usage。
 * @param {number|undefined} multiplier 该模型的 creditMultiplier。
 * @returns {number|undefined} credits 估算。
 */
export function estimateCredits(usage, multiplier) {
  if (usage === undefined) return undefined
  if (typeof multiplier !== 'number' || !Number.isFinite(multiplier) || multiplier < 0) return undefined
  // 计费口径：输入按 billedInputTokens，输出按 outputTokens。
  return (usage.billedInputTokens + usage.outputTokens) * multiplier
}

export { USAGE_BUCKETS }
