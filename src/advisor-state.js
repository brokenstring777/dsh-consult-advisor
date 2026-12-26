import { normalizeAuditTemplate } from './audit-protocol.js'
import { setBounded } from './bounded-map.js'

/**
 * 会话级顾问覆盖（`/advisor session ...` 与旧 `/advisor <provider>/<model>` 写入）。
 *
 * 覆盖字段只有 enabled / strategy / provider / model / reasoningEffort / finalReview；缺省字段继承全局。
 * Map 是本次运行的即时视图，持久化由会话命令事件 + 只读投影负责；
 * 投影可用时启动/恢复会调用 replace() 回灌，纯内存宿主则退化为本次运行有效。
 */

/**
 * 创建会话级覆盖表。
 * @returns {object} 覆盖表。
 */
export function createAdvisorState() {
  /** @type {Map<string, {enabled?: boolean, strategy?: string, provider?: string, model?: string, reasoningEffort?: string}>} */
  const perSession = new Map()
  /** @type {Map<string, number>} 单调版本：每次覆盖或清空 +1，供确认/派发指纹作废旧卡。 */
  const revisions = new Map()

  return {
    /**
     * 读某会话的覆盖。
     * @param {string|undefined} sessionId 会话 id。
     * @returns {{enabled?: boolean, strategy?: string, provider?: string, model?: string, reasoningEffort?: string}} 覆盖（可能为空对象）。
     */
    get(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return {}
      return perSession.get(sessionId) ?? {}
    },

    /**
     * 覆盖某会话的顾问模型。
     * @param {string|undefined} sessionId 会话 id。
     * 显式传入 `undefined` 表示清除该覆盖字段、回到继承全局。
     * @param {{enabled?: boolean|undefined, strategy?: string|undefined, provider?: string|undefined, model?: string|undefined, reasoningEffort?: string|undefined}} patch 要改的字段。
     * @returns {{enabled?: boolean, strategy?: string, provider?: string, model?: string, reasoningEffort?: string}} 新覆盖。
     */
    set(sessionId, patch) {
      const current = this.get(sessionId)
      const next = { ...current }
      for (const [key, value] of Object.entries(patch ?? {})) {
        if (value === undefined) delete next[key]
        else next[key] = value
      }
      if (typeof sessionId === 'string' && sessionId !== '') {
        setBounded(perSession, sessionId, next, 500)
        setBounded(revisions, sessionId, (revisions.get(sessionId) ?? 0) + 1, 500)
      }
      return next
    },

    /**
     * 用投影回灌的完整覆盖替换内存值（启动/恢复/事件同步用）。
     * 与旧值完全相同则不改版本，避免宿主重复同步把确认卡误作废。
     * @param {string|undefined} sessionId 会话 id。
     * @param {{enabled?: boolean, strategy?: string, provider?: string, model?: string, reasoningEffort?: string}} next 完整覆盖。
     */
    replace(sessionId, next) {
      if (typeof sessionId !== 'string' || sessionId === '') return {}
      const normalized = {}
      for (const key of ['enabled', 'strategy', 'provider', 'model', 'reasoningEffort', 'finalReview']) {
        if (next?.[key] !== undefined) normalized[key] = next[key]
      }
      const current = this.get(sessionId)
      const same = Object.keys(normalized).length === Object.keys(current).length
        && Object.entries(normalized).every(([key, value]) => current[key] === value)
      if (same) return current
      if (Object.keys(normalized).length === 0) perSession.delete(sessionId)
      else setBounded(perSession, sessionId, normalized, 500)
      setBounded(revisions, sessionId, (revisions.get(sessionId) ?? 0) + 1, 500)
      return normalized
    },

    /** 该会话覆盖的单调版本；无覆盖为 0。 */
    revisionOf(sessionId) {
      return typeof sessionId === 'string' ? (revisions.get(sessionId) ?? 0) : 0
    },

    /**
     * 清掉某会话的覆盖，回到全局配置。
     * @param {string|undefined} sessionId 会话 id。
     * @returns {{}} 空覆盖。
     */
    reset(sessionId) {
      if (typeof sessionId === 'string') {
        perSession.delete(sessionId)
        setBounded(revisions, sessionId, (revisions.get(sessionId) ?? 0) + 1, 500)
      }
      return {}
    },

    /** 已覆盖的会话数（诊断用）。 */
    get size() {
      return perSession.size
    },

    dispose() {
      perSession.clear()
      revisions.clear()
    },
  }
}

/**
 * 独立复核（audit）的一次性标记与记录。
 *
 * 生命周期（单会话同一时间只有一条记录）
 * --------------------------------------
 * `pending`（用户标记，待用）→ 被下一条**人工请求**认领 → `armed`（已登记，等本轮收尾）
 * → 收尾钩子接管 → `in_flight` → `delivered`（意见已交付，等主模型逐项对照）
 * → `closed`（终态：resolved / unresolved / 以及所有「未执行」的原因码）。
 *
 * 三条硬口径
 * ----------
 * 1. **标记不派发**：`mark` 只登记，不发请求，也不碰全局开关。
 * 2. **按消息 id 去重**：同一条人工消息重复到达（pre-step 认领 + session/event 落盘）
 *    只认领一次；新的人工消息会让尚未完成的记录作废（用户改题）。
 * 3. **一定有终态**：没等到停止钩子就回合结束 → `interrupted`，且绝不在结束后补发。
 *
 * @param {{now?: () => number}} [options] 依赖集合（时钟可注入，测试用）。
 * @returns {object} 标记与记录表。
 */
export function createAuditState(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now()

  /** @type {Map<string, object>} 会话 id → 记录。 */
  const records = new Map()
  /** @type {Map<string, string>} 会话 id → 被 audit 接管的轮次。 */
  const ownedTurns = new Map()
  /** @type {WeakSet<object>} 同一次 agent/turn-stopping 分发中被 audit 认领或认领结果未知的 payload。 */
  let claimedPayloads = new WeakSet()
  let sequence = 0

  const keyOf = sessionId => (typeof sessionId === 'string' && sessionId !== '' ? sessionId : '')
  const turnKeyOf = turn => (turn === undefined || turn === null ? '' : String(turn))

  const nextId = () => {
    sequence += 1
    return `a-${now().toString(36)}-${sequence.toString(36)}`
  }

  const fresh = (sessionId, ttlMs, template = 'general') => {
    const at = now()
    const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? Math.floor(ttlMs) : 0
    return {
      id: nextId(),
      sessionId,
      state: 'pending',
      template: normalizeAuditTemplate(template) ?? 'general',
      terminal: undefined,
      terminalReason: '',
      messageId: undefined,
      markedAt: at,
      expiresAt: ttl > 0 ? at + ttl : 0,
      armedAt: 0,
      turn: undefined,
      claimedMessageIds: [],
      lastConsumedMessageId: undefined,
      packVersion: '',
      evidenceCount: 0,
      evidenceIds: [],
      droppedEvidence: [],
      isolation: 'unknown',
      family: 'unknown',
      route: '',
      decisionId: '',
      opinion: undefined,
      riskIds: [],
      receipts: [],
      invalidReceipts: [],
      deliveredAt: 0,
      turnEnded: false,
      finishedAt: 0,
    }
  }

  const expired = record => record.state === 'pending' && record.expiresAt > 0 && now() > record.expiresAt

  return {
    /**
     * 登记一次性标记：作用于**下一条人工请求**。
     * @param {string} sessionId 会话 id。
     * @param {number} ttlMs 标记有效期（毫秒，0 表示不过期）。
     * @param {{template?: string}} [markOptions] 可选领域检查模板配置。
     * @returns {{ok: boolean, status: string, record?: object}} 结果。
     */
    mark(sessionId, ttlMs, markOptions = {}) {
      const key = keyOf(sessionId)
      if (key === '') return { ok: false, status: 'no_session' }
      const nextTemplate = normalizeAuditTemplate(markOptions?.template) ?? 'general'
      const current = records.get(key)
      if (current !== undefined) {
        if (current.state === 'pending' && !expired(current)) {
          const currentTemplate = normalizeAuditTemplate(current.template) ?? 'general'
          if (currentTemplate === nextTemplate) {
            return { ok: true, status: 'already_pending', record: current }
          }
          const at = now()
          const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? Math.floor(ttlMs) : 0
          current.template = nextTemplate
          current.markedAt = at
          current.expiresAt = ttl > 0 ? at + ttl : 0
          return { ok: true, status: 'updated_pending', record: current }
        }
        if (current.state === 'armed' || current.state === 'in_flight' || current.state === 'delivered') {
          return { ok: false, status: 'busy', record: current }
        }
      }
      const record = fresh(key, ttlMs, nextTemplate)
      records.set(key, record)
      return { ok: true, status: 'marked', record }
    },

    /**
     * 撤销标记（只撤还没发出去的）。
     * @param {string} sessionId 会话 id。
     * @returns {{ok: boolean, status: string}} 结果。
     */
    revoke(sessionId) {
      const key = keyOf(sessionId)
      const current = records.get(key)
      if (current === undefined) return { ok: false, status: 'none' }
      if (current.state === 'in_flight' || current.state === 'delivered') {
        return { ok: false, status: 'busy' }
      }
      current.state = 'closed'
      current.terminal = 'revoked'
      current.finishedAt = now()
      return { ok: true, status: 'revoked' }
    },

    /**
     * 读状态快照（命令展示用）。
     * @param {string} sessionId 会话 id。
     * @returns {{state: string, terminal?: string, reason: string, expiresAt: number, messageId?: string,
     *   packVersion: string, evidenceCount: number, riskCount: number, unresolved: number}} 快照。
     */
    statusOf(sessionId) {
      const current = records.get(keyOf(sessionId))
      if (current === undefined) {
        return {
          state: 'none',
          template: 'general',
          reason: '',
          expiresAt: 0,
          packVersion: '',
          evidenceCount: 0,
          riskCount: 0,
          unresolved: 0,
        }
      }
      const state = expired(current) ? 'expired' : current.state
      const riskIds = Array.isArray(current.riskIds) ? current.riskIds : []
      const receipts = Array.isArray(current.receipts) ? current.receipts : []
      const addressed = new Set(receipts.map(receipt => receipt?.id))
      return {
        state,
        template: normalizeAuditTemplate(current.template) ?? 'general',
        ...(current.terminal === undefined ? {} : { terminal: current.terminal }),
        reason: current.terminalReason ?? '',
        expiresAt: current.expiresAt,
        ...(current.messageId === undefined ? {} : { messageId: current.messageId }),
        packVersion: current.packVersion,
        evidenceCount: current.evidenceCount,
        riskCount: riskIds.length,
        unresolved: riskIds.filter(id => !addressed.has(id)).length,
        openDisagreements: receipts.filter(r => r?.action === 'maintain' || r?.action === 'defer').length,
      }
    },

    /**
     * 记下 pre-step 认领到的人工消息 id（只用于展示与去重，**不消费标记**）。
     *
     * 认领不等于落盘：回合被拒时消息不会进会话，此时标记必须继续等。
     * @param {string} sessionId 会话 id。
     * @param {readonly (string|undefined)[]} messageIds 认领到的消息 id。
     */
    noteClaimed(sessionId, messageIds) {
      const current = records.get(keyOf(sessionId))
      if (current === undefined || current.state !== 'pending') return
      for (const id of Array.isArray(messageIds) ? messageIds : []) {
        if (typeof id !== 'string' || id === '') continue
        if (!current.claimedMessageIds.includes(id)) current.claimedMessageIds.push(id)
      }
    },

    /**
     * 一条人工请求落盘：消费标记，或让未完成的记录作废。
     * @param {string} sessionId 会话 id。
     * @param {string|undefined} messageId 人工消息 id。
     * @returns {{armed: boolean, superseded: boolean}} 结果。
     */
    onHumanMessage(sessionId, messageId) {
      const key = keyOf(sessionId)
      const current = records.get(key)
      if (current === undefined) return { armed: false, superseded: false }
      const id = typeof messageId === 'string' && messageId !== '' ? messageId : undefined
      // 同一条消息重复到达（事件重放、同一 id 二次投递）只认领一次：
      // 它不是「用户改题」，不得把已登记或已交付的记录作废。
      if (id !== undefined && current.lastConsumedMessageId === id) {
        return { armed: false, superseded: false }
      }
      if (current.state === 'pending') {
        if (expired(current)) {
          current.state = 'closed'
          current.terminal = 'expired'
          current.finishedAt = now()
          return { armed: false, superseded: false }
        }
        current.state = 'armed'
        current.messageId = id
        current.lastConsumedMessageId = id
        current.armedAt = now()
        return { armed: true, superseded: false }
      }
      if (current.state === 'armed' || current.state === 'in_flight' || current.state === 'delivered') {
        // 用户改题：待发的立即作废，已发晚回的由守卫判旧；两种情况都不再交付。
        current.state = 'closed'
        current.terminal = 'superseded'
        current.terminalReason = 'a new human message arrived before the audit finished'
        current.finishedAt = now()
        return { armed: false, superseded: true }
      }
      return { armed: false, superseded: false }
    },

    /**
     * 收尾钩子接管：只有 `armed` 的记录会被接管，接管后本轮归 audit。
     * @param {string} sessionId 会话 id。
     * @param {unknown} turn 轮次。
     * @param {object} [payload] 当前 `agent/turn-stopping` 事件载荷（用于同次分发内无 turn 编号时精确互斥）。
     * @returns {object|undefined} 记录（未登记时返回 undefined）。
     */
    claim(sessionId, turn, payload) {
      const key = keyOf(sessionId)
      const current = records.get(key)
      if (current === undefined || current.state !== 'armed') return undefined
      current.state = 'in_flight'
      current.turn = turn
      const turnKey = turnKeyOf(turn)
      if (turnKey !== '') setBounded(ownedTurns, key, turnKey, 500)
      if (payload !== null && typeof payload === 'object') claimedPayloads.add(payload)
      return current
    },

    /**
     * 显式将本轮与本次分发载荷标记为由 audit 占用（用于认领异常/结果未知时的 fail-closed 互斥）。
     * @param {string} sessionId 会话 id。
     * @param {unknown} turn 轮次。
     * @param {object} [payload] 当前 `agent/turn-stopping` 事件载荷。
     */
    blockTurn(sessionId, turn, payload) {
      const key = keyOf(sessionId)
      const turnKey = turnKeyOf(turn)
      if (key !== '' && turnKey !== '') setBounded(ownedTurns, key, turnKey, 500)
      if (payload !== null && typeof payload === 'object') claimedPayloads.add(payload)
    },

    /**
     * 本轮是否已由 audit 接管（普通终审据此让位）。
     * @param {string} sessionId 会话 id。
     * @param {unknown} turn 轮次。
     * @param {object} [payload] 当前 `agent/turn-stopping` 事件载荷。
     * @returns {boolean} 是否让位。
     */
    blocksOrdinaryReview(sessionId, turn, payload) {
      if (payload !== null && typeof payload === 'object' && claimedPayloads.has(payload)) {
        return true
      }
      const key = keyOf(sessionId)
      const current = records.get(key)
      if (current !== undefined
        && (current.state === 'armed' || current.state === 'in_flight' || current.state === 'delivered')) {
        return true
      }
      const turnKey = turnKeyOf(turn)
      if (turnKey === '') return false
      const owned = ownedTurns.get(key)
      return owned !== undefined && owned === turnKey
    },

    /**
     * 记下证据包与隔离口径（发送前落内存，审阅行随后才展示）。
     * @param {string} sessionId 会话 id。
     * @param {{packVersion?: string, evidenceCount?: number, droppedEvidence?: string[], isolation?: string, family?: string}} info 元数据。
     */
    notePack(sessionId, info) {
      const current = records.get(keyOf(sessionId))
      if (current === undefined) return
      if (typeof info?.packVersion === 'string') current.packVersion = info.packVersion
      if (Number.isFinite(info?.evidenceCount)) current.evidenceCount = Math.floor(info.evidenceCount)
      if (Array.isArray(info?.evidenceIds)) current.evidenceIds = [...info.evidenceIds]
      if (Array.isArray(info?.droppedEvidence)) current.droppedEvidence = [...info.droppedEvidence]
      if (typeof info?.isolation === 'string') current.isolation = info.isolation
      if (typeof info?.family === 'string') current.family = info.family
    },

    /**
     * 意见已交付：把 A 存进本轮内存，并开始等主模型的逐项回执。
     * @param {string} sessionId 会话 id。
     * @param {{opinion?: object, riskIds?: readonly string[], evidenceIds?: readonly string[], route?: string, decisionId?: string}} info 意见、风险 id、证据号、路由与决策 id。
     */
    deliver(sessionId, info) {
      const current = records.get(keyOf(sessionId))
      if (current === undefined) return
      current.state = 'delivered'
      current.opinion = info?.opinion
      current.riskIds = Array.isArray(info?.riskIds) ? [...info.riskIds] : []
      if (Array.isArray(info?.evidenceIds)) current.evidenceIds = [...info.evidenceIds]
      current.route = typeof info?.route === 'string' ? info.route : ''
      current.decisionId = typeof info?.decisionId === 'string' ? info.decisionId : ''
      current.deliveredAt = now()
    },

    /**
     * 累积主模型的处置回执（先到先得，同一 id 不被后来的回复覆盖）。
     * @param {string} sessionId 会话 id。
     * @param {readonly object[]} receipts 有效回执。
     * @param {readonly object[]} [invalid] 无效回执（理由空或引用不在证据包内，供未决说明用）。
     * @returns {{complete: boolean}} 是否每条风险都已有有效回执。
     */
    noteReceipts(sessionId, receipts, invalid = []) {
      const current = records.get(keyOf(sessionId))
      if (current === undefined || current.state !== 'delivered') return { complete: false }
      const known = new Set(current.receipts.map(receipt => receipt.id))
      for (const receipt of Array.isArray(receipts) ? receipts : []) {
        if (receipt === null || typeof receipt !== 'object') continue
        if (typeof receipt.id !== 'string' || known.has(receipt.id)) continue
        known.add(receipt.id)
        current.receipts.push(receipt)
      }
      if (Array.isArray(invalid) && invalid.length > 0) {
        const existingInvalid = new Map((current.invalidReceipts ?? []).map(item => [item.id, item]))
        for (const item of invalid) {
          if (item === null || typeof item !== 'object' || typeof item.id !== 'string') continue
          if (known.has(item.id)) continue
          if (!existingInvalid.has(item.id)) existingInvalid.set(item.id, item)
        }
        current.invalidReceipts = [...existingInvalid.values()].filter(item => !known.has(item.id))
      }
      return { complete: current.riskIds.every(id => known.has(id)) }
    },

    /**
     * 读出仍在等回执的记录。
     * @param {string} sessionId 会话 id。
     * @returns {object|undefined} 记录。
     */
    awaitingDisposition(sessionId) {
      const current = records.get(keyOf(sessionId))
      return current !== undefined && current.state === 'delivered' ? current : undefined
    },

    /**
     * 回合结束：没等到停止钩子的登记结为 interrupted；已交付的交给调用方出回执行。
     * @param {string} sessionId 会话 id。
     * @returns {{interrupted?: object, delivered?: object}} 需要收尾的记录。
     */
    onTurnEnd(sessionId) {
      const key = keyOf(sessionId)
      const current = records.get(key)
      if (current === undefined) return {}
      current.turnEnded = true
      if (current.state === 'pending') return {}
      if (current.state === 'armed') {
        current.state = 'closed'
        current.terminal = 'interrupted'
        current.terminalReason = 'the turn ended before the audit was dispatched'
        current.finishedAt = now()
        return { interrupted: current }
      }
      if (current.state === 'delivered') return { delivered: current }
      return {}
    },

    /**
     * 回合是否已经结束（在途的 audit 不得在结束后补发）。
     * @param {string} sessionId 会话 id。
     * @returns {boolean} 是否已结束。
     */
    isTurnEnded(sessionId) {
      const current = records.get(keyOf(sessionId))
      return current === undefined ? true : current.turnEnded === true
    },

    /**
     * 结案：写入终态原因码（绝不写「通过」——通过不是一种未执行的理由）。
     * @param {string} sessionId 会话 id。
     * @param {string} terminal 终态原因码。
     * @param {string} [reason] 面向用户的说明。
     */
    finish(sessionId, terminal, reason = '') {
      const current = records.get(keyOf(sessionId))
      if (current === undefined) return
      // 用户改题造成的作废不被后续记账覆盖：通道稍后回来时只能说明「被取消」，
      // 但真正的原因是「用户换了问题」。
      if (current.state === 'closed' && current.terminal === 'superseded') return
      current.state = 'closed'
      current.terminal = terminal
      current.terminalReason = reason
      current.finishedAt = now()
    },

    /** 读原始记录（测试与诊断用）。 */
    recordOf(sessionId) {
      return records.get(keyOf(sessionId))
    },

    /**
     * 只读登记状态汇总（供设置页 `/stats` 展示，不改变任何登记/认领逻辑）。
     *
     * `pending` 为已标记、等待下一条人工消息；已过期的 pending 按 terminal 归入
     * `closed` 且不计入 `active`。`active` 是仍需用户关注的登记数。
     * @returns {{active: number, pending: number, armed: number, inFlight: number, delivered: number, closed: number, sessions: number}}
     */
    registrationSummary() {
      const counts = { pending: 0, armed: 0, inFlight: 0, delivered: 0, closed: 0 }
      for (const current of records.values()) {
        if (current.state === 'pending') {
          if (expired(current)) counts.closed += 1
          else counts.pending += 1
        } else if (current.state === 'armed') counts.armed += 1
        else if (current.state === 'in_flight') counts.inFlight += 1
        else if (current.state === 'delivered') counts.delivered += 1
        else counts.closed += 1
      }
      const active = counts.pending + counts.armed + counts.inFlight + counts.delivered
      return { active, ...counts, sessions: records.size }
    },

    dispose() {
      records.clear()
      ownedTurns.clear()
      claimedPayloads = new WeakSet()
    },
  }
}
