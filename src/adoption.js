/**
 * 采纳推断（纯逻辑，无外部依赖）。
 *
 * 问题
 * ----
 * 「顾问有没有用」不能只看它说了什么，得看主模型**后来做了什么**。
 * 顾问给了建议、主模型看完却照原样交付，等于这次介入白花了钱和时间；
 * 主模型按建议改了产物或重写了回复，这次介入才有价值。
 *
 * 怎么推断
 * --------
 * 不做语义理解，只用**结构事实**（复用 `delivery.js` 的工具语义分类）：
 *
 *   - 建议送达之后，主模型做了**写类**操作（写文件、跑命令、改配置）→ 记 `write`；
 *   - 交付前收尾审阅之后，主模型**又产出了一条回复**（这就是「按建议改写」）→ 记 `rewrite`；
 *   - 回合结束仍无上述事实 → 记 `none`。
 *
 * 为什么只对收尾审阅认「rewrite」
 * ------------------------------
 * 工具通道的建议是以**工具结果**的形式交回的，主模型随后那条回复是它本轮
 * 正常的下一步（不是「改写」）；把每条工具建议都算成 rewrite 会让这个指标
 * 永远接近 100%，失去区分力。收尾审阅的语义恰好相反：它的作用就是让主模型
 * **重写同一条回复**，所以「审阅之后又有一条回复」才是它的采纳信号。
 *
 * 保守取向
 * --------
 * 判定不出信号就记 `none`，绝不把「没证据」当成「采纳了」。
 */

import { TOOL_CLASS, classifyToolCall } from './delivery.js'

/** 采纳结论。 */
export const RESPONSE = Object.freeze({
  /** 送达后主模型做了写类操作。 */
  WRITE: 'write',
  /** 收尾审阅之后主模型又产出了一条回复（改写）。 */
  REWRITE: 'rewrite',
  /** 没有观察到采纳信号。 */
  NONE: 'none',
})

/** 顾问介入的通道。 */
export const CHANNEL = Object.freeze({
  /** 主模型主动调工具。 */
  TOOL: 'tool',
  /** 定时巡检。 */
  PROACTIVE: 'proactive',
  /** 交付前收尾审阅。 */
  FINAL_REVIEW: 'finalReview',
})

/**
 * 造一个待确认的采纳记录。
 * @param {{id: string, channel: string, adviceHash?: string, turn?: number}} input 记录字段。
 * @returns {object} 待确认记录。
 */
export function createPendingDecision(input) {
  return {
    id: input?.id ?? '',
    channel: input?.channel ?? CHANNEL.TOOL,
    adviceHash: input?.adviceHash ?? '',
    turn: input?.turn,
    responded: false,
    response: RESPONSE.NONE,
  }
}

/**
 * 创建采纳跟踪器。
 *
 * @param {{now?: () => number}} [options] 可选依赖（测试可注入假时钟）。
 * @returns {{
 *   note: (sessionId: string|undefined, decision: object) => void,
 *   observeToolCall: (sessionId: string|undefined, name: unknown, args: unknown) => object[],
 *   observeAssistantMessage: (sessionId: string|undefined) => object[],
 *   settle: (sessionId: string|undefined) => object[],
 *   pendingOf: (sessionId: string|undefined) => object[],
 * }}
 */
export function createAdoptionTracker(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  // sessionId → 待确认的采纳记录列表。
  const pending = new Map()

  /**
   * 取某会话的待确认列表。
   * @param {string|undefined} sessionId 会话 id。
   * @returns {object[]} 列表。
   */
  const listOf = sessionId => {
    if (typeof sessionId !== 'string' || sessionId === '') return []
    const list = pending.get(sessionId)
    return list ?? []
  }

  /**
   * 登记一条已送达的建议，等待后续采纳信号。
   * @param {string|undefined} sessionId 会话 id。
   * @param {object} decision 记录字段（见 `createPendingDecision`）。
   */
  const note = (sessionId, decision) => {
    if (typeof sessionId !== 'string' || sessionId === '') return
    const record = createPendingDecision(decision)
    if (record.id === '') return
    record.deliveredAt = now()
    const list = pending.get(sessionId) ?? []
    list.push(record)
    pending.set(sessionId, list)
  }

  /**
   * 观察到一次工具调用：写类操作即视为采纳。
   * @param {string|undefined} sessionId 会话 id。
   * @param {unknown} name 工具名。
   * @param {unknown} args 工具参数。
   * @returns {object[]} 本次被判定为采纳的记录。
   */
  const observeToolCall = (sessionId, name, args) => {
    const list = listOf(sessionId)
    if (list.length === 0) return []
    if (classifyToolCall(name, args) !== TOOL_CLASS.MUTATING) return []
    const hit = []
    for (const record of list) {
      if (record.responded) continue
      record.responded = true
      record.response = RESPONSE.WRITE
      record.respondedAt = now()
      hit.push(record)
    }
    return hit
  }

  /**
   * 观察到一条助手回复：只对收尾审阅通道判为「改写」。
   * 仅含工具调用而无正文回复的 assistant 消息不算改写。
   * @param {string|undefined} sessionId 会话 id。
   * @param {{hasText?: boolean}} [options] 助手消息特征。
   * @returns {object[]} 本次被判定为采纳的记录。
   */
  const observeAssistantMessage = (sessionId, options) => {
    if (options?.hasText === false) return []
    const list = listOf(sessionId)
    if (list.length === 0) return []
    const hit = []
    for (const record of list) {
      if (record.responded) continue
      if (record.channel !== CHANNEL.FINAL_REVIEW) continue
      record.responded = true
      record.response = RESPONSE.REWRITE
      record.respondedAt = now()
      hit.push(record)
    }
    return hit
  }

  /**
   * 回合结束：把仍未被确认的记录结为 `none`。
   * @param {string|undefined} sessionId 会话 id。
   * @returns {object[]} 本次结清的记录。
   */
  const settle = sessionId => {
    const list = listOf(sessionId)
    if (list.length === 0) return []
    pending.delete(sessionId)
    return list
  }

  /**
   * 读某会话尚未结清的记录。
   * @param {string|undefined} sessionId 会话 id。
   * @returns {object[]} 列表。
   */
  const pendingOf = sessionId => listOf(sessionId).slice()

  return { note, observeToolCall, observeAssistantMessage, settle, pendingOf }
}
