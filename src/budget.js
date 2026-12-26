/**
 * 预算闸门：会话 / 日两个维度的次数与 token 上限。
 *
 * 口径
 * ----
 * - **只读已结算用量**（`sessionUsage` / `dayUsage`）来判断「还能不能发」是
 *   不够的：两个会话同时通过检查、各自发出去一次，上限 1 也会被发成 2。
 *   所以这里除了只读判定（`check`），还提供**同步预占**（`reserve`）：
 *   「检查 + 占用」必须在同一个同步调用里完成，中间不能有 await。
 * - 预占按**一次物理派发**计：主路由首发、换备用路由重试各占一条。
 *   预占的 token 是估算值（外发正文字节 + 输出上限），派发结束后由调用方
 *   记下实际用量，再调用 `settle` 释放预占——**释放必须晚于记账**，
 *   否则下一个预占会看不到刚才那次的用量。
 * - `settle` 幂等：同一条预占结算多少次都只释放一次。
 * - **已用达到限额即停**（`>=`）：次数与 token 同一条规则，没有例外。
 * - 面板（`snapshot`）与闸门共用同一个判定器（`judge`），所以「面板显示
 *   还能发」和「闸门放行」不会各说各话。
 */

const SESSION = 'session'
const DAY = 'day'

/** 预算维度（会话 / 日）。 */
export const BUDGET_SCOPE = Object.freeze({ SESSION, DAY })

/** 预占泄漏保护：超过这个时长的预占视为调用方忘了结算，自动作废。 */
const RESERVATION_TTL_MS = 15 * 60 * 1000

/**
 * 估算一次派发会花掉的 token（预占用）。
 *
 * 输入按「UTF-8 字节 / 3」估（中文最坏情况按 1 字 1 token 计，英文会高估），
 * 输出按上限计。真实用量在派发结束后由调用方记账，预占只负责「发之前先占住」。
 * @param {{bytes?: number, maxTokens?: number}} options 外发正文字节数与输出上限。
 * @returns {number} 估算的 token 数（非负整数）。
 */
export function estimateTokens(options = {}) {
  const bytes = Number.isFinite(options?.bytes) && options.bytes > 0 ? options.bytes : 0
  const maxTokens = Number.isFinite(options?.maxTokens) && options.maxTokens > 0 ? options.maxTokens : 0
  return Math.ceil(bytes / 3) + Math.floor(maxTokens)
}

/**
 * 插件不下发 maxTokens 时的预算预占估算：仍须为正的输出预留，不能按 0 计。
 * 该常量只用于发前预占，不是下发给模型的上限；结束后按真实 usage 结算。
 */
export const UNBOUNDED_OUTPUT_RESERVATION_TOKENS = 4096

/**
 * 估算一次物理派发的预算预占。
 * - 显式 maxTokens：按输入估算 + 显式上限；
 * - 未定义 maxTokens（由宿主/模型默认决定输出）：按输入估算 + 保守输出预留
 *   {@link UNBOUNDED_OUTPUT_RESERVATION_TOKENS}，绝不按 0 计算。
 * @param {{bytes?: number, maxTokens?: number}} [options]
 * @returns {number} 估算的 token 数（正整数）。
 */
export function estimateReservationTokens(options = {}) {
  const outputReserve = Number.isFinite(options?.maxTokens) && options.maxTokens > 0
    ? Math.floor(options.maxTokens)
    : UNBOUNDED_OUTPUT_RESERVATION_TOKENS
  return estimateTokens({ bytes: options?.bytes, maxTokens: outputReserve })
}

/**
 * 归一化上限：非有限值 / 负数一律当 0（0 = 不限）。
 * @param {unknown} value 配置值。
 * @returns {number} 上限。
 */
export function normalizeLimit(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0
  return Math.floor(value)
}

/**
 * 会话键：没有会话 id 的调用归到同一个匿名桶，不与任何真实会话混淆。
 * @param {unknown} sessionId 会话 id。
 * @returns {string} 归一化的键。
 */
function sessionKeyOf(sessionId) {
  return typeof sessionId === 'string' && sessionId !== '' ? sessionId : ''
}

/**
 * 创建预算闸门。
 *
 * @param {{
 *   readConfig: () => object,
 *   now?: () => number,
 *   dayKey?: (ts: number) => string,
 *   sessionUsage?: (sessionId: string) => {totalCalls: number, totalTokens: number},
 *   dayUsage?: (day: string) => {calls: number, tokens: number},
 * }} deps 依赖集合。
 * @returns {object} 闸门。
 */
export function createBudgetGuard(deps) {
  const {
    readConfig,
    now = () => Date.now(),
    dayKey = ts => new Date(ts).toISOString().slice(0, 10),
    sessionUsage = () => ({ totalCalls: 0, totalTokens: 0 }),
    dayUsage = () => ({ calls: 0, tokens: 0 }),
  } = deps

  /** 手工熔断标志（`trip` / `reset`）：按日键失效，避免昨天熔断今天还生效。 */
  let trippedSession = false
  let trippedDayKey = ''
  /** 在途预占：id → {sessionKey, day, tokens, at}。 */
  const reservations = new Map()
  let sequence = 0

  const limits = () => {
    const config = readConfig() ?? {}
    return {
      sessionCalls: normalizeLimit(config.budgetMaxCallsPerSession),
      sessionTokens: normalizeLimit(config.budgetMaxTokensPerSession),
      dayCalls: normalizeLimit(config.budgetMaxCallsPerDay),
      dayTokens: normalizeLimit(config.budgetMaxTokensPerDay),
    }
  }

  const isTripped = (scope, ts) => (scope === DAY ? trippedDayKey !== '' && trippedDayKey === dayKey(ts) : trippedSession)

  /**
   * 清掉超时未结算的预占（只防调用方漏结算导致的永久卡死，不是正常路径）。
   * 单条预占可声明与请求超时对齐的 ttlMs，并在途续期（renew），避免长请求期间额度被提前释放。
   * @param {number} ts 当前时间戳。
   */
  const purgeExpired = ts => {
    for (const [id, entry] of reservations) {
      const ttl = Number.isFinite(entry.ttlMs) && entry.ttlMs > 0 ? entry.ttlMs : RESERVATION_TTL_MS
      if (ts - entry.at >= ttl) reservations.delete(id)
    }
  }

  /**
   * 统计在途预占。
   * @param {number} ts 当前时间戳。
   * @returns {{sessionKey: string, day: string, calls: number, tokens: number}} 按会话与按日的在途量。
   */
  const pendingOf = (sessionId, ts) => {
    const today = dayKey(ts)
    const key = sessionKeyOf(sessionId)
    const session = { calls: 0, tokens: 0 }
    const day = { calls: 0, tokens: 0 }
    for (const entry of reservations.values()) {
      if (entry.day !== today) continue
      day.calls += 1
      day.tokens += entry.tokens
      if (entry.sessionKey !== key) continue
      session.calls += 1
      session.tokens += entry.tokens
    }
    return { session, day }
  }

  /**
   * 唯一判定器：`check` / `reserve` / `snapshot` 都走这里，口径不会分叉。
   * @param {string|undefined} sessionId 会话 id。
   * @param {number} pendingTokens 本次预计消耗（未预占时用来试算）。
   * @param {number} ts 当前时间戳。
   * @param {{includeDay?: boolean}} [options] 日额度读取选项：未开启日限额且未显式要求时零读盘。
   * @returns {{allowed: boolean, reason?: string, scope?: string, limit: object, used: object, day: string}} 判定结果。
   */
  const judge = (sessionId, pendingTokens, ts, options = {}) => {
    const limit = limits()
    const today = dayKey(ts)
    const session = sessionUsage(sessionId)
    const needDay = limit.dayCalls > 0 || limit.dayTokens > 0 || options.includeDay === true
    const day = needDay ? dayUsage(today) : { calls: 0, tokens: 0 }
    const pending = pendingOf(sessionId, ts)
    const extra = Number.isFinite(pendingTokens) && pendingTokens > 0 ? Math.floor(pendingTokens) : 0
    const used = {
      sessionCalls: session.totalCalls + pending.session.calls,
      sessionTokens: session.totalTokens + pending.session.tokens,
      dayCalls: day.calls + pending.day.calls,
      dayTokens: day.tokens + pending.day.tokens,
    }
    const blocked = (reason, scope) => ({ allowed: false, reason, scope, limit, used, day: today })
    // 达到限额即停（`>=`）：次数与 token 同一条规则。
    if (limit.sessionCalls > 0 && used.sessionCalls >= limit.sessionCalls) {
      return blocked('session_call_budget_exceeded', SESSION)
    }
    if (limit.sessionTokens > 0 && used.sessionTokens + extra >= limit.sessionTokens) {
      return blocked('session_token_budget_exceeded', SESSION)
    }
    if (limit.dayCalls > 0 && used.dayCalls >= limit.dayCalls) {
      return blocked('daily_call_budget_exceeded', DAY)
    }
    if (limit.dayTokens > 0 && used.dayTokens + extra >= limit.dayTokens) {
      return blocked('daily_token_budget_exceeded', DAY)
    }
    return { allowed: true, limit, used, day: today }
  }

  /**
   * 只读检查（不占用额度）：确认前预检用。
   * @param {string|undefined} sessionId 会话 id。
   * @param {{pendingTokens?: number}} [options] 本次预计消耗。
   * @returns {{allowed: boolean, reason?: string, scope?: string}} 检查结果。
   */
  const check = (sessionId, options = {}) => {
    const ts = now()
    purgeExpired(ts)
    if (isTripped(DAY, ts)) return { allowed: false, reason: 'daily_budget_exceeded', scope: DAY }
    if (isTripped(SESSION, ts)) return { allowed: false, reason: 'session_budget_exceeded', scope: SESSION }
    const verdict = judge(sessionId, options?.pendingTokens, ts, { includeDay: false })
    return verdict.allowed
      ? { allowed: true }
      : { allowed: false, reason: verdict.reason, scope: verdict.scope }
  }

  /**
   * 同步预占：检查与占用在同一次调用里完成，中间没有 await，
   * 所以两个通道同时走到这里也只有一个能占到最后一席。
   * @param {string|undefined} sessionId 会话 id。
   * @param {{tokens?: number}} [options] 本次预计消耗。
   * @returns {{ok: boolean, id?: string, tokens?: number, reason?: string, scope?: string}} 预占结果。
   */
  const reserve = (sessionId, options = {}) => {
    const ts = now()
    purgeExpired(ts)
    if (isTripped(DAY, ts)) return { ok: false, reason: 'daily_budget_exceeded', scope: DAY }
    if (isTripped(SESSION, ts)) return { ok: false, reason: 'session_budget_exceeded', scope: SESSION }
    const tokens = Number.isFinite(options?.tokens) && options.tokens > 0 ? Math.floor(options.tokens) : 0
    const ttlMs = Number.isFinite(options?.ttlMs) && options.ttlMs > 0
      ? Math.max(RESERVATION_TTL_MS, Math.floor(options.ttlMs))
      : RESERVATION_TTL_MS
    const verdict = judge(sessionId, tokens, ts, { includeDay: false })
    if (!verdict.allowed) return { ok: false, reason: verdict.reason, scope: verdict.scope }
    sequence += 1
    const id = `r-${sequence}`
    reservations.set(id, { sessionKey: sessionKeyOf(sessionId), day: verdict.day, tokens, at: ts, ttlMs })
    return { ok: true, id, tokens }
  }

  /**
   * 在途续期：长请求收到流事件时刷新预占时间戳，避免请求尚未结束时预占被 TTL 清理。
   * @param {string} id 预占 id。
   * @returns {boolean} 是否续期成功。
   */
  const renew = id => {
    if (typeof id !== 'string' || id === '') return false
    const entry = reservations.get(id)
    if (entry === undefined) return false
    entry.at = now()
    return true
  }

  /**
   * 幂等结算：释放一条预占。同一条预占重复结算只生效一次。
   *
   * 实际用量由调用方在结算**之前**记进统计（`recordAdvisorCall`），
   * 所以这里只负责把估算额度还回去。
   * @param {string} id 预占 id。
   * @returns {boolean} 这次调用是否真的释放了一条。
   */
  const settle = id => {
    if (typeof id !== 'string' || id === '') return false
    return reservations.delete(id)
  }

  /**
   * 读取预算快照（供状态面板展示）。
   *
   * 面板与闸门共用 `judge`，所以「面板说超限」与「闸门拦下」是同一个判定。
   * @param {string|undefined} sessionId 会话 id。
   * @returns {object} 快照。
   */
  const snapshot = sessionId => {
    const ts = now()
    purgeExpired(ts)
    const limit = limits()
    const today = dayKey(ts)
    const session = sessionUsage(sessionId)
    const day = dayUsage(today)
    const pending = pendingOf(sessionId, ts)
    const verdict = judge(sessionId, 0, ts, { includeDay: true })
    return {
      sessionCalls: session.totalCalls,
      sessionTokens: session.totalTokens,
      dayCalls: day.calls,
      dayTokens: day.tokens,
      // 在途预占：面板要能看出「还有一次在发」，否则会以为额度已经用完。
      pendingSessionCalls: pending.session.calls,
      pendingSessionTokens: pending.session.tokens,
      pendingDayCalls: pending.day.calls,
      pendingDayTokens: pending.day.tokens,
      limitSessionCalls: limit.sessionCalls,
      limitSessionTokens: limit.sessionTokens,
      limitDayCalls: limit.dayCalls,
      limitDayTokens: limit.dayTokens,
      // 熔断标志 = 手工 trip 或**实际已超限**（两者都算，面板不能只看前者）。
      sessionTripped: isTripped(SESSION, ts) || verdict.scope === SESSION,
      dayTripped: isTripped(DAY, ts) || verdict.scope === DAY,
      exceeded: verdict.allowed !== true,
      reason: verdict.reason,
      scope: verdict.scope,
    }
  }

  return {
    check,
    reserve,
    renew,
    settle,
    snapshot,
    trip(scope) {
      if (scope === DAY) trippedDayKey = dayKey(now())
      else if (scope === SESSION) trippedSession = true
    },
    reset(scope) {
      if (scope === DAY) trippedDayKey = ''
      else if (scope === SESSION) trippedSession = false
    },
    /** 当前在途预占条数（诊断与测试用）。 */
    pendingCount: () => reservations.size,
  }
}
