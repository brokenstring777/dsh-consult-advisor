/**
 * 插件运行时状态：并发占用、每轮额度、取消广播。
 *
 * 这里只放"必须活过单次工具调用"的状态；会话内容一律从会话日志现取。
 */

import { createHash } from 'node:crypto'
import { MainUsageFolder } from './main-usage.js'
import { unwrapToolCall } from './conversation.js'
import { createSessionStuckTracker } from './stuck-detector.js'
import { classifyToolCall, classifyTurnDelivery, hasArtifactClaim, isExplicitArtifactMutation } from './delivery.js'
import { CHANNEL, RESPONSE, createAdoptionTracker } from './adoption.js'
import { createDecisionLog, dayKey, hashAdvice } from './decision-log.js'
import { writeDiag } from './diag.js'
import {
  extractAdvisorMetaDecisionId,
  extractReplacedSourceSeq,
  extractShadowedRange,
  extractToolResultText,
  isHostPrunedToolResultEvent,
  hasSubstantiveDelivery,
  isSeqInRanges,
} from './output-integrity.js'
import { normalizeUsage } from './usage.js'
import { estimateReservationTokens } from './budget.js'
import { setBounded } from './bounded-map.js'

function newTurnCounters() {
  return {
    calls: 0, dispatched: 0, delivered: 0, skipReason: 'none',
    injected: 0, followed: 0, succeeded: 0, totalSteps: 0, solveSteps: [],
  }
}

// stuck-nudge-v2：新观察断点。以下阈值均为试点初值（内部常量，不新增配置项）。
export const STUCK_NUDGE_MECHANISM_VERSION = 'stuck-nudge-v2'
export const ACTIVITY_STALE_PENDING_MS = 15 * 60_000
export const STUCK_NUDGE_L1_STEPS = 4
export const STUCK_NUDGE_L2_STEPS = 8
export const STUCK_NUDGE_MAX_PER_EVENT = 3
export const STUCK_NUDGE_MAX_PER_TURN = 3
const STUCK_NUDGE_L2_AFTER_L1_STEPS = STUCK_NUDGE_L2_STEPS - STUCK_NUDGE_L1_STEPS
// O8：纯文本长答回合进入收尾复核的最小码点数（内部常量，不进 DEFAULTS）。
const MIN_TEXT_ONLY_REVIEW_CHARS = 200
const freshStuckNudgeState = () => ({
  events: [],
  activeId: null,
  nextId: 1,
  injected: 0,
  firstEventId: null,
  suppressed: false,
})
const sha256Hex = value => createHash('sha256').update(String(value)).digest('hex')
const isHexHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value)

/**
 * 把检测器候选拆成首版只接线的 A/B 信号；tool_calls、stagnation 与读写混合 churn 一律不触发提醒。
 * @param {object|null|undefined} stuck 检测器候选。
 */
function analyzeStuckNudgeSignals(stuck) {
  const reasons = Array.isArray(stuck?.reasons) ? stuck.reasons : []
  let consecutiveErrors = 0
  let testFailures = 0
  const files = []
  const repeats = []
  for (const reason of reasons) {
    if (reason?.kind === 'consecutive_errors' && Number.isSafeInteger(reason.count) && reason.count >= 2) {
      consecutiveErrors = Math.max(consecutiveErrors, reason.count)
    } else if (reason?.kind === 'test_failures' && Number.isSafeInteger(reason.count) && reason.count >= 2) {
      testFailures = Math.max(testFailures, reason.count)
    } else if (reason?.kind === 'file_churn') {
      const writes = Number.isSafeInteger(reason.writes) ? reason.writes : 0
      const writeSteps = Number.isSafeInteger(reason.writeSteps) ? reason.writeSteps : 0
      if (writes >= 3 && writeSteps >= 3 && typeof reason.file === 'string' && reason.file.trim() !== '') {
        files.push(reason)
      }
    } else if (reason?.kind === 'repeat_call' || reason?.kind === 'repeated_call') {
      if (Number.isSafeInteger(reason.count) && reason.count >= 3) repeats.push(reason)
    }
  }
  const types = []
  if (consecutiveErrors > 0 || testFailures > 0) types.push('A')
  if (files.length > 0 || repeats.length > 0) types.push('B')
  const signalKinds = []
  if (consecutiveErrors > 0) signalKinds.push('consecutive_errors')
  if (testFailures > 0) signalKinds.push('test_failures')
  if (files.length > 0) signalKinds.push('file_write_churn')
  if (repeats.length > 0) signalKinds.push('repeat_call')
  const evidenceHashes = [
    ...files.map(reason => reason.hash),
    ...repeats.map(reason => reason.hash),
  ].filter(isHexHash)
  return { eligible: types.length > 0, types, signalKinds, evidenceHashes }
}

/**
 * 阶段超时的标记错误。用它把"超时"和"被取消"区分开。
 * @param {string} phase 阶段名。
 * @returns {Error} 带 phaseTimeout 标记的错误。
 */
export function phaseTimeout(phase) {
  const error = new Error(`consult_advisor: ${phase} phase timeout`)
  error.phaseTimeout = true
  error.phase = phase
  return error
}

/**
 * 判断一个取消原因是不是阶段超时。
 * @param {unknown} reason 取消原因。
 * @returns {boolean} 是否为阶段超时。
 */
export function isPhaseTimeout(reason) {
  return typeof reason === 'object' && reason !== null && reason.phaseTimeout === true
}

/**
 * 组合多个取消来源与一个超时，返回一个取消信号。
 * @param {readonly AbortSignal[]} sources 基础取消信号。
 * @param {number} ms 超时毫秒。
 * @param {string} phase 阶段名（用于超时原因）。
 * @returns {{signal: AbortSignal, dispose: () => void}} 组合结果。
 */
export function makePhaseSignal(sources, ms, phase = 'request') {
  const controller = new AbortController()
  const abort = reason => {
    if (!controller.signal.aborted) controller.abort(reason)
  }
  const listeners = []
  for (const source of sources) {
    if (source === undefined) continue
    if (source.aborted) {
      abort(source.reason)
      continue
    }
    const onAbort = () => abort(source.reason)
    source.addEventListener('abort', onAbort, { once: true })
    listeners.push([source, onAbort])
  }
  const timer = setTimeout(() => abort(phaseTimeout(phase)), ms)
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer)
      for (const [source, onAbort] of listeners) source.removeEventListener('abort', onAbort)
    },
  }
}

/**
 * 从内容块数组里取出纯文本（只看 text 块）。
 * @param {unknown} blocks 内容块。
 * @returns {string} 拼接后的文本。
 */
function textOf(blocks) {
  if (!Array.isArray(blocks)) return ''
  const parts = []
  for (const block of blocks) {
    if (block?.type === 'text' && typeof block.text === 'string' && block.text.length > 0) parts.push(block.text)
  }
  return parts.join('\n')
}

/**
 * 造一个会话级状态容器。
 * @param {() => number} now 运行时时钟。
 * @returns {object} 新状态。
 */
function newSessionState(now) {
  // 轻量纯元数据子对象：sessionById 只持有它，不持有完整 state。
  // state 上同名字段通过访问器桥接读写 meta，保证两边零分叉；
  // meta 不反向引用 state / session / events / stuck，宿主释放 session 后即可整体 GC。
  const meta = {
    turn: undefined,
    // 人工输入代次：每条**真人工**消息 +1。它是「任务版本」的一半——
    // 通道在读快照时记下它，之后任何一次复核都能发现「任务换了」。
    humanGeneration: 0,
    // 策略切换 epoch：切换 strategy 时重置触发窗口，保留成功覆盖水位与预算消耗。
    strategyEpoch: 0,
    // 用户明确「不发」：同一任务内自动通道（巡检 / 收尾审阅）不再追问。
    declined: { task: '', channel: '', reason: '' },
    // 按 (人工请求代次, 材料/工作版本, 候选答版本, 阶段/协议, 可见范围) 记录的完整覆盖快照。
    consultCoverage: null,
    // 本轮分母计数（含零调用回合），在 turn/end 落盘后清零。
    turnCounters: newTurnCounters(),
    lastOutputDispatch: undefined,
    // 本轮（按人工输入代次）是否曾咨询过顾问并收到返回：用于独立复核隔离口径（assisted_main）。
    lastConsultHumanGeneration: -1,
    // stuck-nudge-v2 事件状态机：事件只在提醒实际注入时创建；候选与重复求值不消耗预算。
    stuckNudge: freshStuckNudgeState(),
    // 宿主工具结果修剪可见性追踪（有界缓存，仅元数据/seq/字数，绝不存正文）。
    hostVisibilityByCall: new Map(),
  }
  const state = {
    events: [],
    overflow: false,
    stepsSinceProactive: 0,
    proactiveReviews: 0,
    // 自上次人工输入以来已经发生过的主动巡检次数（proactive 早停兜底用）。
    proactiveReviewsSinceUser: 0,
    // 定时巡检连续失败计数（首次失败仍发可见 notice，连续失败时退避步距并防刷屏）。
    proactiveConsecutiveFailures: 0,
    // 助手回复总数与上次巡检/人工输入时的活动水位（工具调用 + 助手回复），避免无增量空审。
    assistantMessageTotal: 0,
    lastProactiveActivity: 0,
    lastStrategy: '',
    stuck: createSessionStuckTracker({ now }),
    // 交付前审阅用的工作计数（见 reviewWorkState）。
    workTotal: 0,
    lastSubstantiveWork: 0,
    lastUserWork: 0,
    // 仅在顾问真正成功返回并解析后推进；失败/拒绝/超限绝不推进。
    lastConsultWork: 0,
    lastReviewWork: 0,
    // 显式产物变更计数（供收尾审阅二审重武装判定：纯只读查证不重触二审）。
    artifactMutationTotal: 0,
    lastReviewMutationTotal: 0,
    // 本轮工具调用的语义分布与清单（见 delivery.js）。
    turnKinds: { mutating: 0, readonly: 0, async: 0, unknown: 0 },
    turnTools: [],
    // 本轮最近一条助手正文（用于判断「这一轮是不是只播报了进度」）及其短哈希（候选答版本）。
    turnReply: '',
    replyHash: '',
    reviewCoverage: null,
    // 实注 nudge 观测（旧接口保留）：仅在系统上下文实际返回非空提醒文本时置 active，避免靠 stuck 信号反推。
    nudgeState: { active: false },
    // 旧 budget 字段保留为只读兼容形状；新上限由 stuckNudge 事件状态统一执行。
    nudgeBudget: { total: 0, bySignature: {} },
    // 失败提示去重：同一任务、同一原因只第一次算「首次可见」，其余合并成计数。
    // `task` 是人工输入代次——用户换了任务，冷却自然清零。
    failureNotice: { task: '', kind: '', count: 0 },
    advisorCallIds: new Set(),
    shadowedSeqs: new Set(),
    shadowedRanges: [],
    meta,
  }
  for (const key of Object.keys(meta)) {
    Object.defineProperty(state, key, {
      enumerable: true,
      configurable: true,
      get: () => meta[key],
      set: value => { meta[key] = value },
    })
  }
  return state
}

/**
 * 任务键：人工输入代次。用户发一条新消息就是新任务。
 * @param {object|undefined} current 会话状态。
 * @returns {string} 任务键。
 */
function taskKeyOf(current) {
  return String(current?.humanGeneration ?? 0)
}

/**
 * 判定一次顾问调用的「结局」口径。
 *
 * 三条通道的结局含义不同，不能一律按 status 推：
 * - 显式终审和自动审阅都可通过 finalOutcome 标记静默，不能把成功派发当成建议；
 * - 工具通道的 on_track 也可能带实质意见，不能只凭 verdict 判静默。
 *
 * @param {object} entry 调用摘要。
 * @returns {string} 结局口径（'advice' / 'no_concerns' / 'failed' 等）。
 */
function outcomeOfEntry(entry) {
  if (entry?.status !== 'ok') return 'failed'
  // 独立复核成功送达 ≠ 「顾问给了建议」：它是复核结论，不能被采纳推断当成待采纳建议。
  // 具体终态（已交付 / 证据不足 / 未结构化）由 `auditOutcome` 与 `entry.audit.terminal` 区分。
  if (typeof entry.auditOutcome === 'string' && entry.auditOutcome !== '') {
    // 交付/结案才是一次真正的复核；证据不足与未结构化是「没拿到可用复核」，单列不与交付混淆。
    return entry.auditOutcome === 'insufficient_evidence' || entry.auditOutcome === 'unstructured_output'
      ? 'audit_incomplete'
      : 'audit'
  }
  if (entry.partialReasons?.length) return 'partial'
  if (typeof entry.finalOutcome === 'string' && entry.finalOutcome !== '') return entry.finalOutcome
  // 只有审阅与巡检通道的 verdict 本身才是 outcome（advice / no_concerns）。
  if (entry.finalReview === true || entry.proactive === true) {
    if (typeof entry.verdict === 'string' && entry.verdict !== '') return entry.verdict
  }
  return 'advice'
}

/**
 * 创建运行时状态。
 *
 * @param {{now?: () => number, insights?: object}} [options] 可选运行时依赖（测试可注入假时钟与观测层）。
 * @returns {object} 运行时。
 */
export function createRuntime(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const insights = options.insights ?? null
  const watches = new Map()
  // 已提交、等待会话事件确认送达的决策 id → { sessionId, channel }。
  // 只记本进程自己提交过的 id：确认必须由真实送达的事件触发，不能由任意消息伪造。
  const pendingDeliveries = new Map()
  const MAX_PENDING_DELIVERIES = 500
  const activeRequests = new Set()
  const advisorActivities = new Map()
  const ACTIVITY_IDLE_MS = 30_000
  const ACTIVITY_RETENTION_MS = 5 * 60_000
  const MAX_ACTIVITY_RECORDS = 200
  let nextActivityId = 1
  const pruneAdvisorActivities = current => {
    for (const [id, state] of advisorActivities) {
      if (state.terminalAt === undefined && current - state.lastActivityAt >= ACTIVITY_STALE_PENDING_MS) {
        state.outcome = 'failed'
        state.phase = 'closing'
        state.terminalAt = current
      }
      if (state.terminalAt !== undefined && current - state.terminalAt >= ACTIVITY_RETENTION_MS) advisorActivities.delete(id)
    }
    while (advisorActivities.size > MAX_ACTIVITY_RECORDS) {
      const oldest = advisorActivities.keys().next().value
      if (oldest === undefined) break
      advisorActivities.delete(oldest)
    }
  }
  const snapshotActivity = state => {
    const current = now()
    const idleMs = Math.max(0, current - state.lastActivityAt)
    return {
      requestId: state.requestId, sessionId: state.sessionId, channel: state.channel, route: state.route,
      phase: state.phase,
      activity: state.terminalAt === undefined ? (idleMs >= ACTIVITY_IDLE_MS ? 'quiet' : 'active') : 'done',
      outcome: state.outcome, startedAt: state.startedAt, lastActivityAt: state.lastActivityAt,
      elapsedMs: Math.max(0, current - state.startedAt), idleMs,
      timedOutAt: state.timedOutAt, terminalAt: state.terminalAt, timeoutClass: state.timeoutClass,
      lastStreamEventAt: state.lastStreamEventAt,
      streamEventCount: state.streamEventCount,
      counts: { ...state.counts },
    }
  }
  const beginAdvisorActivity = (meta = {}) => {
    const startedAt = now()
    pruneAdvisorActivities(startedAt)
    const state = {
      requestId: `advisor-${startedAt}-${nextActivityId++}`,
      sessionId: typeof meta.sessionId === 'string' ? meta.sessionId : '',
      channel: typeof meta.channel === 'string' ? meta.channel : 'unknown',
      route: typeof meta.route === 'string' ? meta.route : '',
      phase: 'connecting', outcome: 'pending', startedAt, lastActivityAt: startedAt,
       lastStreamEventAt: undefined, streamEventCount: 0,
      counts: { routeStart: 0, blockStart: 0, reasoningDelta: 0, textDelta: 0, blockEnd: 0, usage: 0, finish: 0 },
    }
    advisorActivities.set(state.requestId, state)
    const onEvent = event => {
      if (state.terminalAt !== undefined) return
      state.lastActivityAt = now()
      const type = typeof event === 'string' ? event : event?.type
      if (type !== 'route-start') {
        state.lastStreamEventAt = state.lastActivityAt
        state.streamEventCount += 1
      }
      if (type === 'route-start') state.counts.routeStart += 1
      else if (type === 'block-start') {
        state.counts.blockStart += 1
        const blockType = event?.block?.type ?? event?.blockType
        state.phase = blockType === 'text' ? 'output' : 'thinking'
      }
      else if (type === 'reasoning-delta') { state.counts.reasoningDelta += 1; state.phase = 'thinking' }
      else if (type === 'text-delta') { state.counts.textDelta += 1; state.phase = 'output' }
      else if (type === 'block-end') {
        state.counts.blockEnd += 1
        const endedBlockType = event?.block?.type
        if (endedBlockType === 'text' || endedBlockType === undefined) state.phase = 'closing'
        else if (endedBlockType === 'reasoning' || endedBlockType === 'thinking') state.phase = 'thinking'
      }
      else if (type === 'usage') state.counts.usage += 1
      else if (type === 'finish') { state.counts.finish += 1; state.phase = 'closing' }
    }
    const finish = result => {
      if (state.terminalAt !== undefined) return
      const status = typeof result === 'string' ? result : result?.status
      state.outcome = status === 'ok' ? 'completed' : status === 'timeout' ? 'timed_out' : status === 'cancelled' ? 'cancelled' : 'failed'
      if (state.outcome === 'timed_out') {
        state.timedOutAt = now()
        state.timeoutClass = now() - state.lastActivityAt < ACTIVITY_IDLE_MS ? 'timed_out_active' : 'timed_out_unobserved'
      }
      state.terminalAt = now(); state.phase = 'closing'
    }
    return { requestId: state.requestId, onEvent, finish, snapshot: () => snapshotActivity(state) }
  }
  // 按会话累计跨轮事件（Fallback 路径，当 sessionQuery 不可用时保证完整对话不断档）。
  const sessionLogs = new WeakMap()
  // 轻量会话元数据索引（按 sessionId，上限 MAX_STATS_SESSIONS，最旧淘汰）：
  // 只存 state.meta，不含 events / turnTools / lastAssistantReply / stuck / session 引用。
  const sessionById = new Map()
  const rememberSession = (sessionId, state) => {
    if (typeof sessionId !== 'string' || sessionId === '') return
    const meta = state?.meta
    if (meta === undefined) return
    if (!sessionById.has(sessionId) && sessionById.size >= MAX_STATS_SESSIONS) {
      const oldest = sessionById.keys().next().value
      if (oldest !== undefined) sessionById.delete(oldest)
    }
    sessionById.set(sessionId, meta)
  }
  // 按 sessionId 累计轻量顾问调用统计（仅元数据，不含任何正文）。
  const sessionStats = new Map()
  const MAX_STATS_SESSIONS = 500
  const BUCKET_KEYS = Object.freeze([
    'delivered',
    'no_concerns',
    'gated',
    'not_confirmed',
    'blocked_content',
    'focus_too_long',
    'budget_or_limit',
    'truncated',
    'empty_or_unparsable',
    'auth_or_quota',
    'transient_or_failed',
    'blocked_other',
  ])
  const emptyBuckets = () => Object.fromEntries(BUCKET_KEYS.map(key => [key, { count: 0, lastAt: 0 }]))
  const cloneBuckets = buckets => Object.fromEntries(
    BUCKET_KEYS.map(key => {
      const item = buckets?.[key]
      return [key, { count: item?.count ?? 0, lastAt: item?.lastAt ?? 0 }]
    }),
  )
  const classifyStatBucket = (entry, outcome, dispatched) => {
    const status = typeof entry?.status === 'string' ? entry.status : ''
    const reason = typeof entry?.reason === 'string' ? entry.reason : ''
    const failureKind = typeof entry?.failureKind === 'string' ? entry.failureKind : ''
    if (!dispatched) {
      if (reason === 'focus_too_long') return 'focus_too_long'
      if (status === 'blocked_content') return 'blocked_content'
      if (status === 'not_confirmed') return 'not_confirmed'
      if (status === 'turn_limit' || status === 'busy' || /budget|limit|concurrent/i.test(reason)) return 'budget_or_limit'
      return 'blocked_other'
    }
    if (outcome === 'no_concerns' || entry?.finalOutcome === 'no_concerns') return 'no_concerns'
    if (outcome === 'gated' || entry?.finalOutcome === 'gated' || entry?.severity?.gated === true || reason === 'severity_gated') {
      return 'gated'
    }
    if (status === 'ok') {
      if (outcome === 'audit_incomplete') return 'empty_or_unparsable'
      const hasOutputTrunc = entry?.outputTruncation != null
        || entry?.outputDiagnostics?.truncated === true
        || (Array.isArray(entry?.partialReasons) && entry.partialReasons.some(r => r === 'output_truncated' || r === 'collection_limit'))
      return hasOutputTrunc ? 'truncated' : 'delivered'
    }
    if (status === 'blocked_content') return 'blocked_content'
    if (status === 'not_confirmed') return 'not_confirmed'
    if (status === 'empty' || status === 'unparsable' || status === 'invalid_output'
      || failureKind === 'empty_response' || failureKind === 'unparsable'
      || /empty|unparsable|parse|invalid_output/i.test(reason)) {
      return 'empty_or_unparsable'
    }
    if (failureKind === 'auth' || failureKind === 'rate_limit' || failureKind === 'quota'
      || /401|403|429|auth|quota|rate_limit|credit/i.test(reason)) {
      return 'auth_or_quota'
    }
    return 'transient_or_failed'
  }
  const recordBucket = (stat, bucketKey, at) => {
    if (!stat.buckets) stat.buckets = emptyBuckets()
    const slot = stat.buckets[bucketKey]
    if (slot) {
      slot.count += 1
      slot.lastAt = at
    }
    stat.lastActivityAt = at
  }
  const getOrCreateSessionStat = sessionId => {
    let stat = sessionStats.get(sessionId)
    if (!stat) {
      if (sessionStats.size >= MAX_STATS_SESSIONS) {
        const oldest = sessionStats.keys().next().value
        if (oldest !== undefined) sessionStats.delete(oldest)
      }
      stat = emptyStats()
      sessionStats.set(sessionId, stat)
    }
    return stat
  }
  const emptyStats = () => ({
    totalCalls: 0,
    okCalls: 0,
    failedCalls: 0,
    proactiveCalls: 0,
    // 交付前收尾审阅的三个口径：发起 / 有建议交回 / 顾问静默。
    finalReviewCalls: 0,
    finalReviewAdvices: 0,
    finalReviewNoConcerns: 0,
    totalDurationMs: 0,
    inputTokens: 0,
    outputTokens: 0,
    // 缓存两桶单列（B5）：宿主把缓存命中与未缓存输入分开报，
    // 只加输入输出会把缓存全丢，预算与面板就都低算了。
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    billedInputTokens: 0,
    totalTokens: 0,
    hasUsage: false,
    // 宿主没报用量的调用次数：未知必须单列，不能混进 0 里（B5）。
    usageUnknownCalls: 0,
    lastRoute: '',
    lastStatus: '',
    lastVerdict: undefined,
    lastDurationMs: undefined,
    lastActivityAt: 0,
    // O3 纯内存态丢弃/拦截/静默分桶（不扩大决策日志落盘）。
    buckets: emptyBuckets(),
    // 主模型侧（metered）用量：与顾问侧（订阅配额）分开记账，单位不同不能相加。
    mainCalls: 0,
    mainBilledInputTokens: 0,
    mainOutputTokens: 0,
    mainCacheReadTokens: 0,
    mainCacheWriteTokens: 0,
    mainTotalTokens: 0,
    mainCredits: 0,
    hasMainUsage: false,
  })
  const applyStatEntry = (stat, entry) => {
    stat.totalCalls += 1
    // 总数用于物理预算，成功/失败仅统计逻辑终态。
    if (!entry.physicalOnly) {
      if (entry.status === 'ok') stat.okCalls += 1
      else stat.failedCalls += 1
    }
    if (entry.proactive === true) stat.proactiveCalls += 1
    if (entry.finalReview === true) {
      stat.finalReviewCalls += 1
      if (hasSubstantiveDelivery(entry.finalOutcome, entry)) stat.finalReviewAdvices += 1
      else if (entry.finalOutcome === 'no_concerns') stat.finalReviewNoConcerns += 1
    }
    if (typeof entry.durationMs === 'number' && Number.isFinite(entry.durationMs) && entry.durationMs >= 0) {
      stat.totalDurationMs += entry.durationMs
      stat.lastDurationMs = entry.durationMs
    }
    const usage = normalizeUsage(entry.usage)
    if (usage !== undefined) {
      stat.hasUsage = true
      stat.inputTokens += usage.inputTokens
      stat.outputTokens += usage.outputTokens
      stat.cacheReadTokens += usage.cacheReadTokens
      stat.cacheWriteTokens += usage.cacheWriteTokens
      stat.billedInputTokens += usage.billedInputTokens
      stat.totalTokens += usage.totalTokens
    } else {
      // 未知单列：这次调用没拿到任何可用数字，既不记 0 也不假装有账。
      stat.usageUnknownCalls += 1
    }
    if (typeof entry.route === 'string' && entry.route.length > 0) stat.lastRoute = entry.route
    if (typeof entry.status === 'string') stat.lastStatus = entry.status
    stat.lastVerdict = entry.status === 'ok' ? entry.verdict : undefined
  }
  let globalStat = emptyStats()
  // 主模型用量按会话累计（从会话事件流里取，宿主把主模型 usage 挂在
  // assistant/message 与 assistant/attempt 事件上）。按 sessionId 索引，
  // 因为统计接口是按 id 查询的。
  const mainFolders = new Map()
  const MAX_MAIN_FOLDERS = 500
  const emptyArchivedMainTotals = () => ({
    mainCalls: 0,
    mainBilledInputTokens: 0,
    mainOutputTokens: 0,
    mainCacheReadTokens: 0,
    mainCacheWriteTokens: 0,
    mainTotalTokens: 0,
    hasMainUsage: false,
  })
  // 被淘汰会话的主模型用量归档：全局加总不丢本次运行累计，dispose 时清零。
  let archivedMainTotals = emptyArchivedMainTotals()
  // 没有 sessionId 的事件归到匿名桶：它不与任何真实会话共用替换槽。
  const ANONYMOUS_MAIN_KEY = '\u0000anonymous'
  const mainUsageOfSessionId = (sessionId) => {
    const folder = mainFolders.get(sessionId)
    return folder === undefined ? undefined : folder.snapshot()
  }
  /**
   * 全局主模型用量：**各会话先折叠，再加总**（B5）。
   *
   * 之前所有会话共用一个替换槽，于是 A 会话的 (turn 1, step 1) 会顶掉
   * B 会话同号的那条，全局合计就少算了。
   * @returns {object} 加总后的主模型用量快照。
   */
  const sumMainFolders = () => {
    const total = { ...archivedMainTotals }
    for (const folder of mainFolders.values()) {
      const part = folder.snapshot()
      for (const [key, value] of Object.entries(part)) {
        if (typeof value === 'number' && Number.isFinite(value)) total[key] = (total[key] ?? 0) + value
        else if (typeof value === 'boolean') total[key] = total[key] === true || value === true
      }
    }
    return total
  }

  /**
   * 供预算闸门使用的会话用量口径（次数与 token 合计）。
   *
   * 次数与 token 均按**已真实派发**计（`applyStatEntry` 仅在 `dispatched !== false` 时累加）：
   * 真实发往上游的失败/超时/取消调用同样消耗了上游额度，计入次数与已知 token；
   * 前置闸门拦截、未确认、内容阻断等未派发早退（`dispatched: false`）不计入。
   *
   * @param {string} sessionId 会话 id。
   * @returns {{totalCalls: number, totalTokens: number}} 用量。
   */
  const sessionUsageOf = sessionId => {
    const stat = sessionStats.get(sessionId)
    return {
      totalCalls: stat?.totalCalls ?? 0,
      totalTokens: stat?.totalTokens ?? 0,
    }
  }
  const activeStuckEvent = current => {
    const id = current?.stuckNudge?.activeId
    if (id === null || id === undefined) return null
    const event = current.stuckNudge.events.find(item => item.id === id)
    if (!event || event.ended) {
      current.stuckNudge.activeId = null
      return null
    }
    return event
  }
  const mergeStuckEventSignals = (event, info) => {
    if (!event || !info?.eligible) return
    event.legacySynthetic = false
    for (const type of info.types) {
      if (type !== event.firstType && !event.addedTypes.includes(type)) event.addedTypes.push(type)
    }
    event.type = event.addedTypes.length > 0 ? 'AB' : event.firstType
    for (const kind of info.signalKinds) {
      if (!event.signalKinds.includes(kind)) event.signalKinds.push(kind)
    }
    for (const hash of info.evidenceHashes) event.evidenceHashes.add(hash)
  }
  const closeStuckEvent = (current, event, reason) => {
    if (!event) return
    if (!event.ended) {
      event.ended = true
      event.endReason = reason
      event.censorReason = reason === 'consult_dispatched' ? 'none' : reason
      if (current.stuckNudge.activeId === event.id) current.stuckNudge.activeId = null
      current.nudgeState = { active: false }
    }
    if (reason === 'consult_dispatched' || reason === 'budget_exhausted') current.stuckNudge.suppressed = true
    if (reason === 'signal_disappeared' || reason === 'verification_recovered') current.stuckNudge.suppressed = false
  }
  const resetStuckNudgeState = current => {
    current.stuckNudge = freshStuckNudgeState()
    current.nudgeState = { active: false }
    current.nudgeBudget = { total: 0, bySignature: {} }
  }
  const resetStuckNudgeTaskState = current => {
    // 同一 turn 内换任务只结束当前事件/活跃引用；回合预算与独立样本标记保留到 turn/start。
    current.stuckNudge.events = []
    current.stuckNudge.activeId = null
    current.stuckNudge.suppressed = false
    current.nudgeState = { active: false }
    current.nudgeBudget = { total: current.stuckNudge.injected, bySignature: {} }
  }
  const markStuckEventDispatched = (current, event) => {
    if (!event || event.advisorDispatched) return
    const step = current.turnCounters?.totalSteps ?? 0
    const elapsed = Math.max(0, step - event.firstInjectedStep)
    event.advisorDispatched = true
    event.dispatchStep = step
    event.f3 = elapsed <= 3
    event.e8 = elapsed <= 8
    event.lateFollow = elapsed > 8
    closeStuckEvent(current, event, 'consult_dispatched')
  }
  const pendingStuckDispatchEvent = current => {
    const events = current?.stuckNudge?.events ?? []
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i].advisorDispatched && events[i].usableAdvice === null) return events[i]
    }
    return null
  }
  const markStuckDispatchForCall = current => {
    const pending = pendingStuckDispatchEvent(current)
    if (pending) return pending
    const active = activeStuckEvent(current)
    if (active && active.reminderCount > 0) {
      markStuckEventDispatched(current, active)
      return active
    }
    const events = current?.stuckNudge?.events ?? []
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const event = events[i]
      // 兜底只认与 consumeStuckNudgeFollow 同口径的「预算耗尽且未派发」事件；
      // 已因信号消失/验证恢复/换任务/回合结束/策略切换关闭的事件不得被事后认领成派发。
      if (event.endReason !== 'budget_exhausted') continue
      if (!event.advisorDispatched && event.turn === current.turn && event.humanGeneration === (current.humanGeneration ?? 0)) {
        markStuckEventDispatched(current, event)
        return event
      }
    }
    return null
  }
  const closeCurrentStuckEvent = (current, reason) => {
    const active = activeStuckEvent(current)
    if (!active) return
    let actual = reason
    if (reason === 'signal_disappeared') {
      const recovered = (current.stuck.recoveryCount?.() ?? 0) > active.recoveryEpoch
      actual = recovered ? 'verification_recovered' : 'signal_disappeared'
    }
    closeStuckEvent(current, active, actual)
  }
  const flushStuckEventLogs = (current, sessionId) => {
    const events = current?.stuckNudge?.events ?? []
    const sessionHash = typeof sessionId === 'string' && sessionId !== '' ? sha256Hex(sessionId) : undefined
    for (const event of events) {
      if (event.logged) continue
      const record = {
        mechanismVersion: STUCK_NUDGE_MECHANISM_VERSION,
        ...(sessionHash === undefined ? {} : { sessionHash }),
        eventId: event.id,
        ...(event.turn === undefined ? {} : { turn: event.turn }),
        humanGeneration: event.humanGeneration,
        strategyEpoch: event.strategyEpoch,
        type: event.type,
        firstType: event.firstType,
        addedTypes: [...event.addedTypes],
        signalKinds: [...event.signalKinds],
        firstInjectedStep: event.firstInjectedStep,
        reminderSteps: { ...event.reminderSteps },
        independentSample: event.independentSample === true,
        attempts: event.attempts,
        advisorDispatched: event.advisorDispatched === true,
        ...(event.dispatchStep === null ? {} : { dispatchStep: event.dispatchStep }),
        f3: event.f3 === true,
        e8: event.e8 === true,
        lateFollow: event.lateFollow === true,
        usableAdvice: event.usableAdvice === true,
        userPrompted: 'unknown',
        censorReason: event.censorReason ?? 'turn_ended',
        evidenceHashes: [...event.evidenceHashes],
      }
      insights?.recordStuckEvent?.(record)
      event.logged = true
    }
  }
  const refreshStuckSignals = current => {
    const active = activeStuckEvent(current)
    const signal = current.stuck.evaluate()
    const info = analyzeStuckNudgeSignals(signal)
    if (active) {
      if (info.eligible) mergeStuckEventSignals(active, info)
      else if (active.legacySynthetic !== true) {
        const recovered = (current.stuck.recoveryCount?.() ?? 0) > active.recoveryEpoch
        closeStuckEvent(current, active, recovered ? 'verification_recovered' : 'signal_disappeared')
      }
    }
    if (!info.eligible) current.stuckNudge.suppressed = false
  }
  const runtime = {
    recordSessionEvent(session, event, maxEvents) {
      if (session === null || session === undefined || typeof session !== 'object') return
      // 主模型侧用量：先于一切其它记账，事件流是唯一的真实来源。
      // 折叠语义与宿主的 token-meter 投影一致（同 turn/step 替换、
      // retry 时清空替换槽），否则两边对不上账。
      const sessionId = typeof session.id === 'string' ? session.id : undefined
      // 没有 sessionId 的事件进匿名桶：它有自己的替换槽，不会顶掉任何真实会话。
      const mainKey = sessionId ?? ANONYMOUS_MAIN_KEY
      let folder = mainFolders.get(mainKey)
      if (folder === undefined) {
        if (mainFolders.size >= MAX_MAIN_FOLDERS) {
          const oldestKey = mainFolders.keys().next().value
          if (oldestKey !== undefined) {
            const oldestFolder = mainFolders.get(oldestKey)
            mainFolders.delete(oldestKey)
            if (oldestFolder !== undefined) {
              const part = oldestFolder.snapshot()
              for (const key of Object.keys(archivedMainTotals)) {
                if (key === 'hasMainUsage') archivedMainTotals.hasMainUsage = archivedMainTotals.hasMainUsage || part.hasMainUsage === true
                else if (typeof part[key] === 'number' && Number.isFinite(part[key])) archivedMainTotals[key] += part[key]
              }
            }
          }
        }
        folder = new MainUsageFolder()
        mainFolders.set(mainKey, folder)
      }
      folder.apply(event)
      let current = sessionLogs.get(session)
      if (!current) {
        current = newSessionState(now)
        sessionLogs.set(session, current)
      }
      rememberSession(sessionId, current)
      if (event.type === 'turn/start') {
        closeCurrentStuckEvent(current, 'turn_ended')
        flushStuckEventLogs(current, sessionId)
        if (event.data?.turn !== undefined) current.turn = event.data.turn
        // 新一轮的调度窗口从零开始：上一轮累计的巡检步数与活动基线不带进本轮首步，
        // 否则新一轮第一步就可能拿旧任务的增量去巡检（B6）。
        // 注意这里**不**动连续失败退避：非人工唤醒（schedule/webhook）不该重置退避。
        current.stepsSinceProactive = 0
        current.lastProactiveActivity = (current.workTotal ?? 0) + (current.assistantMessageTotal ?? 0)
        current.turnCounters = newTurnCounters()
        resetStuckNudgeState(current)
      } else if (event.type === 'step/end') {
        current.stepsSinceProactive += 1
        current.turnCounters.totalSteps += 1
      } else if (event.type === 'tool/call') {
        const rawCallArgs = event.data?.arguments ?? event.data?.args ?? event.data?.input
        const effective = unwrapToolCall(event.data?.name, rawCallArgs)
        if (effective.name === 'consult_advisor') {
          const cid = event.data?.callId
          if (typeof cid === 'string' && cid !== '') {
            if (!current.advisorCallIds) current.advisorCallIds = new Set()
            if (current.advisorCallIds.size >= 256) {
              const oldest = current.advisorCallIds.values().next().value
              if (oldest !== undefined) current.advisorCallIds.delete(oldest)
            }
            current.advisorCallIds.add(cid)
          }
          // 咨询工具本身不计为主模型工作量；成功覆盖水位与巡检步数只在顾问真正成功返回后由 noteConsultCovered 推进，
          // 避免超时、路由不可用、拒绝确认或 focus 超限时把未看成的工作误判为「顾问已看过」。
        } else {
          // 待办也保留在历史和工具统计里，但只更新进度不改变终审材料版本。
          current.workTotal += 1
          if (effective.name !== 'todo_write') current.lastSubstantiveWork = current.workTotal
          if (isExplicitArtifactMutation(effective.name, effective.args)) {
            current.artifactMutationTotal += 1
          }
          // 语义分类：本轮这一批工具是「只读巡检」「写产物」还是「挂到稍后」。
          const kind = classifyToolCall(effective.name, effective.args)
          if (kind in current.turnKinds) current.turnKinds[kind] += 1
          else current.turnKinds.unknown += 1
          current.turnTools.push({ name: effective.name, args: effective.args })
          if (current.turnTools.length > 200) current.turnTools.shift()
        }
      } else if (event.type === 'user/message') {
        const kind = event.data?.source?.kind
        if (kind === 'user') {
          // 新的人工输入开启一段新工作：交付前审阅的「这一轮有没有干活」从这里算起。
          current.lastUserWork = current.workTotal
          // 人工代次 +1：所有在途通道（工具 / 巡检 / 收尾审阅）的版本守卫据此作废。
          current.humanGeneration = (current.humanGeneration ?? 0) + 1
          // 本轮的语义分类与收尾回复也归零：上一轮的「中途汇报」不该拖到这一轮。
          current.turnKinds = { mutating: 0, readonly: 0, async: 0, unknown: 0 }
          current.turnTools = []
          current.turnReply = ''
          current.replyHash = ''
          current.proactiveReviewsSinceUser = 0
          // 新回合重置巡检步数、连续失败退避与活动基线，避免上一轮累计步数溢出到新回合第一步。
          current.stepsSinceProactive = 0
          current.proactiveConsecutiveFailures = 0
          current.lastProactiveActivity = current.workTotal + current.assistantMessageTotal
          // 新任务：失败提示冷却、「用户不发」标记与实注 nudge 均归零。
          current.failureNotice = { task: '', kind: '', count: 0 }
          current.declined = { task: '', channel: '', reason: '' }
          closeCurrentStuckEvent(current, 'user_message')
          flushStuckEventLogs(current, sessionId)
          resetStuckNudgeTaskState(current)
        } else if (kind === 'plugin:consult-advisor') {
          // 插件注入的 notice 不是人工输入，不重置工作计数（否则防环会失效）。
          current.stepsSinceProactive = 0
          // 事件确认送达：只有本进程自己提交过的那条决策 id 才算数，
          // 免得任何带 decisionId 的外来消息都能在日志里伪造「已送达」。
          const decisionId = event.data?.source?.decisionId
          if (typeof decisionId === 'string' && decisionId !== '' && pendingDeliveries.has(decisionId)) {
            const pending = pendingDeliveries.get(decisionId)
            runtime.recordDelivery({
              id: decisionId,
              sessionId,
              channel: pending.channel,
              state: 'confirmed',
            })
          }
        }
      } else if (event.type === 'compaction/prune') {
        if (!current.shadowedSeqs) current.shadowedSeqs = new Set()
        if (!current.shadowedRanges) current.shadowedRanges = []
        if (Array.isArray(event.data?.shadowedSeqs)) {
          for (const seq of event.data.shadowedSeqs) {
            if (!Number.isSafeInteger(seq)) continue
            if (!current.shadowedSeqs.has(seq) && current.shadowedSeqs.size >= 512) {
              const oldest = current.shadowedSeqs.values().next().value
              if (oldest !== undefined) current.shadowedSeqs.delete(oldest)
            }
            current.shadowedSeqs.add(seq)
          }
        }
        const sr = extractShadowedRange(event.data)
        if (sr !== undefined) {
          current.shadowedRanges.push(sr)
          if (current.shadowedRanges.length > 128) current.shadowedRanges.shift()
        }
      } else if (event.type === 'tool/result') {
        const cid = event.data?.message?.source?.callId
        // 严格限定只追踪已登记的 consult_advisor 调用，防止无关工具输出伪造 [advisor-meta:] 污染观测与日志。
        const trackedAdvisorCall = typeof cid === 'string' && cid !== '' && current.advisorCallIds?.has(cid)
        if (trackedAdvisorCall) {
          if (!current.hostVisibilityByCall) current.hostVisibilityByCall = new Map()
          const resultText = extractToolResultText(event)
          const metaId = extractAdvisorMetaDecisionId(resultText)
          const existing = current.hostVisibilityByCall.get(cid)
          const chars = Array.from(resultText).length
          const origIsShadowed = Number.isSafeInteger(existing?.originalSeq)
            && (current.shadowedSeqs?.has(existing.originalSeq) || isSeqInRanges(existing.originalSeq, current.shadowedRanges))
          const pruned = isHostPrunedToolResultEvent(event, current.shadowedSeqs, {
            replacesShadowedSeq: origIsShadowed,
          })
          const setHostVis = record => {
            if (!current.hostVisibilityByCall.has(cid) && current.hostVisibilityByCall.size >= 256) {
              const oldest = current.hostVisibilityByCall.keys().next().value
              if (oldest !== undefined) current.hostVisibilityByCall.delete(oldest)
            }
            current.hostVisibilityByCall.set(cid, record)
          }
          if (!pruned) {
            if (!existing) {
              setHostVis({
                callId: cid,
                hostVisibility: 'full',
                ...(Number.isSafeInteger(event.seq) ? { originalSeq: event.seq } : {}),
                ...(metaId !== undefined ? { decisionId: metaId } : {}),
                fullChars: chars,
                visibleChars: chars,
              })
            }
          } else {
            const alreadyRecordedSameReplacement = existing?.hostVisibility === 'compacted'
              && Number.isSafeInteger(event.seq)
              && existing.replacementSeq === event.seq
            const sourceSeq = extractReplacedSourceSeq(event, existing?.originalSeq)
            const decisionId = existing?.decisionId ?? metaId
            const fullChars = existing?.fullChars ?? chars
            const updated = {
              callId: cid,
              hostVisibility: 'compacted',
              ...(sourceSeq !== undefined ? { originalSeq: sourceSeq } : {}),
              ...(Number.isSafeInteger(event.seq) ? { replacementSeq: event.seq } : {}),
              ...(decisionId !== undefined ? { decisionId } : {}),
              fullChars,
              visibleChars: chars,
            }
            setHostVis(updated)
            if (!alreadyRecordedSameReplacement) {
              insights?.recordHostVisibility?.({
                id: decisionId,
                sessionId,
                callId: cid,
                channel: 'tool',
                hostVisibility: 'compacted',
                originalSeq: sourceSeq,
                replacementSeq: event.seq,
                fullChars,
                visibleChars: chars,
              })
              void writeDiag('host_visibility:compacted', {
                sessionId,
                callId: cid,
                decisionId,
                originalSeq: sourceSeq,
                replacementSeq: event.seq,
                fullChars,
                visibleChars: chars,
              })
            }
          }
        }
      } else if (event.type === 'assistant/message') {
        current.assistantMessageTotal += 1
        const text = textOf(event.data?.message?.content)
        if (text !== '') {
          current.turnReply = text
          current.replyHash = hashAdvice(text)
        }
      }
      current.stuck.observeEvent(event)
      if (event.type === 'turn/end') {
        closeCurrentStuckEvent(current, 'turn_ended')
        flushStuckEventLogs(current, sessionId)
      } else if ((event.type === 'tool/result' || event.type === 'step/end') && (current.stuckNudge.activeId !== null || current.stuckNudge.suppressed)) {
        refreshStuckSignals(current)
      }
      current.events.push(event)
      if (Number.isSafeInteger(maxEvents) && maxEvents > 0 && current.events.length > maxEvents) {
        current.overflow = true
        // 保留第一条人工消息（原始任务），丢弃最早的中间历史，确保最新轮次完整。
        const firstUserIndex = current.events.findIndex(
          entry => entry.type === 'user/message' && entry.data?.source?.kind === 'user',
        )
        const dropCount = current.events.length - maxEvents
        current.droppedEvents = (current.droppedEvents ?? 0) + dropCount
        let droppedSlice
        if (firstUserIndex >= 0 && firstUserIndex < dropCount + 1) {
          const firstUser = current.events[firstUserIndex]
          droppedSlice = current.events.slice(0, current.events.length - (maxEvents - 1))
            .filter((_entry, idx) => idx !== firstUserIndex)
          current.events = [firstUser, ...current.events.slice(current.events.length - (maxEvents - 1))]
        } else {
          droppedSlice = current.events.slice(0, dropCount)
          current.events = current.events.slice(dropCount)
        }
        for (const dropped of droppedSlice) {
          if (dropped?.type === 'user/message' && dropped?.data?.source?.kind === 'user') {
            current.droppedHumanMessages = (current.droppedHumanMessages ?? 0) + 1
          }
        }
      }
    },
    observeTurn(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return {
        events: current?.events.slice() ?? [],
        overflow: current?.overflow === true,
        droppedEvents: current?.droppedEvents ?? 0,
        droppedHumanMessages: current?.droppedHumanMessages ?? 0,
        missingCallBackfills: 0,
        turn: current?.turn,
      }
    },

    /**
     * 读该会话当前的「任务版本」：轮号 + 人工输入代次 + 策略 epoch。
     *
     * 三条通道都在**读快照之前**记下这份版本，之后在派发前、写覆盖前、
     * 提交消息前各复核一次：任何一项变了，这次介入就不再属于当前任务，
     * 它的建议一律不得送达（见 `src/turn-guard.js`）。
     * @param {object} session 会话对象。
     * @returns {{turn: number|undefined, humanGeneration: number, strategyEpoch: number}} 版本快照。
     */
    versionOf(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return {
        turn: current?.turn,
        humanGeneration: current?.humanGeneration ?? 0,
        strategyEpoch: current?.strategyEpoch ?? 0,
      }
    },

    /**
     * 读取该会话当前连续工具失败次数（用于难题突破模式的动态提醒）。
     * @param {object} session 会话对象。
     * @returns {number} 连续失败次数。
     */
    consecutiveFailuresOf(session) {      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return current?.stuck.consecutiveFailures() ?? 0
    },

    /**
     * 评估该会话当前的多信号「卡住」状态（无信号命中时返回 null）。
     * @param {object} session 会话对象。
     * @param {object} [config] 归一化配置（阈值）。
     * @returns {object|null} 卡住状态快照。
     */
    stuckStateOf(session, config) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      const signal = current?.stuck.evaluate(config) ?? null
      if (!current) return signal
      const info = analyzeStuckNudgeSignals(signal)
      let active = activeStuckEvent(current)
      if (active && !info.eligible && active.legacySynthetic !== true) {
        closeCurrentStuckEvent(current, 'signal_disappeared')
        active = null
      }
      if (!info.eligible) {
        current.stuckNudge.suppressed = false
        return signal
      }
      if (active) {
        mergeStuckEventSignals(active, info)
      } else if (current.stuckNudge.suppressed) {
        return { ...signal, nudge: { eligible: false, level: null, reason: 'suppressed', stepsSinceFirst: 0, eventId: null } }
      }
      const totalSteps = current.turnCounters?.totalSteps ?? 0
      if (!active) {
        if (current.stuckNudge.injected >= STUCK_NUDGE_MAX_PER_TURN) {
          return { ...signal, nudge: { eligible: false, level: null, reason: 'turn_budget', stepsSinceFirst: 0, eventId: null } }
        }
        return { ...signal, nudge: { eligible: true, level: 'L0', stepsSinceFirst: 0, eventId: null } }
      }
      const elapsed = Math.max(0, totalSteps - active.firstInjectedStep)
      let level = null
      if (active.reminderCount === 1 && elapsed >= STUCK_NUDGE_L1_STEPS) {
        level = 'L1'
      } else if (active.reminderCount === 2
        && elapsed >= STUCK_NUDGE_L2_STEPS
        && totalSteps - (active.reminderSteps.L1 ?? active.firstInjectedStep) >= STUCK_NUDGE_L2_AFTER_L1_STEPS) {
        level = 'L2'
      }
      if (level !== null && current.stuckNudge.injected >= STUCK_NUDGE_MAX_PER_TURN) {
        closeStuckEvent(current, active, 'budget_exhausted')
        return { ...signal, nudge: { eligible: false, level: null, reason: 'budget_exhausted', stepsSinceFirst: elapsed, eventId: active.id } }
      }
      if (level === null || active.reminderCount >= STUCK_NUDGE_MAX_PER_EVENT) {
        const reason = active.reminderCount >= STUCK_NUDGE_MAX_PER_EVENT ? 'event_budget' : 'waiting'
        return { ...signal, nudge: { eligible: false, level: null, reason, stepsSinceFirst: elapsed, eventId: active.id } }
      }
      return { ...signal, nudge: { eligible: true, level, stepsSinceFirst: elapsed, eventId: active.id } }
    },

    /**
     * 读取该会话自上次主动巡检以来已完成的模型步数。
     * @param {object} session 会话对象。
     * @returns {number} 已完成步数。
     */
    stepsSinceProactiveOf(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return current?.stepsSinceProactive ?? 0
    },

    /**
     * 重置某会话的主动巡检步数计数（巡检发起或人工重置后调用）。
     * @param {object} session 会话对象。
     * @param {boolean} [countReview=false] 是否累加已巡检次数。
     */
    resetProactiveSteps(session, countReview = false) {
      if (session === null || session === undefined || typeof session !== 'object') return
      let current = sessionLogs.get(session)
      if (!current) {
        current = newSessionState(now)
        sessionLogs.set(session, current)
      }
      current.stepsSinceProactive = 0
      if (countReview) {
        current.proactiveReviews += 1
        current.proactiveReviewsSinceUser += 1
        current.proactiveConsecutiveFailures = 0
        current.lastProactiveActivity = current.workTotal + current.assistantMessageTotal
        // 巡检成功 = 恢复：失败提示冷却清零。
        current.failureNotice = { task: '', kind: '', count: 0 }
      }
    },

    /**
     * 记一次**失败提示**：同一任务、同一原因只第一次算「首次可见」，其余合并成计数。
     *
     * 自动通道（收尾审阅 / 定时巡检）每次失败都想让用户看见，但同一任务里同一个原因
     * 反复失败时再刷一条 notice 只会污染上下文：用户看到的应该是「第一次为什么没成」
     * 加上「又发生了 N 次」，而不是 N 条一模一样的提示。
     *
     * 复位有三条：新的人工输入（新任务）、任一通道成功返回（恢复后清冷却）、
     * 失败原因换了（另一类问题必须重新可见）。
     * @param {object} session 会话对象。
     * @param {{kind?: string, channel?: string}} [info] 失败类别与通道。
     * @returns {{first: boolean, count: number, kind: string}} 是否首次可见与合并后的计数。
     */
    noteFailureNotice(session, info = {}) {
      if (session === null || session === undefined || typeof session !== 'object') {
        return { first: true, count: 1, kind: 'unknown' }
      }
      let current = sessionLogs.get(session)
      if (!current) {
        current = newSessionState(now)
        sessionLogs.set(session, current)
      }
      const kind = typeof info?.kind === 'string' && info.kind !== '' ? info.kind : 'unknown'
      const task = taskKeyOf(current)
      const notice = current.failureNotice ?? { task: '', kind: '', count: 0 }
      if (notice.task !== task || notice.kind !== kind) {
        current.failureNotice = { task, kind, count: 1 }
        return { first: true, count: 1, kind }
      }
      notice.count += 1
      current.failureNotice = notice
      return { first: false, count: notice.count, kind }
    },

    /**
     * 清掉失败提示冷却：任一通道成功返回之后调用（恢复后不再合并旧失败）。
     * @param {object} session 会话对象。
     */
    clearFailureNotice(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      if (!current) return
      current.failureNotice = { task: '', kind: '', count: 0 }
    },

    /**
     * 记一次**用户明确不发**（确认卡上选了不发送 / 改用手输）。
     *
     * 标记按任务生效：同一任务里自动通道（巡检、收尾审阅）不再追问，
     * 不跨通道重弹同一请求；用户发新消息即新任务，标记自动失效。
     * @param {object} session 会话对象。
     * @param {{channel?: string, reason?: string}} [info] 通道与确认原因码。
     */
    noteUserDeclined(session, info = {}) {
      if (session === null || session === undefined || typeof session !== 'object') return
      let current = sessionLogs.get(session)
      if (!current) {
        current = newSessionState(now)
        sessionLogs.set(session, current)
      }
      current.declined = {
        task: taskKeyOf(current),
        channel: typeof info?.channel === 'string' ? info.channel : '',
        reason: typeof info?.reason === 'string' ? info.reason : '',
      }
    },

    /**
     * 该会话当前任务是否已被用户明确拒绝外发（自动通道据此不再追问）。
     * @param {object} session 会话对象。
     * @returns {boolean} 是否抑制自动通道。
     */
    autoChannelDeclined(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      if (!current || !current.declined || current.declined.task === '') return false
      return current.declined.task === taskKeyOf(current)
    },

    /**
     * 记一次主动巡检失败并递增连续失败计数（供步距退避与防刷屏）。
     * @param {object} session 会话对象。
     * @returns {number} 递增后的连续失败次数。
     */
    noteProactiveFailure(session) {
      if (session === null || session === undefined || typeof session !== 'object') return 0
      let current = sessionLogs.get(session)
      if (!current) {
        current = newSessionState(now)
        sessionLogs.set(session, current)
      }
      current.proactiveConsecutiveFailures += 1
      return current.proactiveConsecutiveFailures
    },

    /**
     * 读取该会话当前主动巡检连续失败次数。
     * @param {object} session 会话对象。
     * @returns {number} 连续失败次数。
     */
    proactiveFailureCountOf(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return current?.proactiveConsecutiveFailures ?? 0
    },

    /**
     * 读取自上次成功巡检或新人工输入以来的新活动量（工具调用 + 助手回复增量）。
     * @param {object} session 会话对象。
     * @returns {number} 活动增量。
     */
    proactiveActivityDeltaOf(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      if (!current) return 0
      const total = (current.workTotal ?? 0) + (current.assistantMessageTotal ?? 0)
      return Math.max(0, total - (current.lastProactiveActivity ?? 0))
    },

    /**
     * 同步会话当前策略：若策略在中途切换，则递增 epoch 并重置触发窗口
     * （巡检步数、连续失败、stuck 窗口与巡检活动基线），同时保留成功覆盖水位与预算计数。
     * @param {object} session 会话对象。
     * @param {string} strategy 当前策略名。
     * @returns {number} 当前 strategyEpoch。
     */
    syncStrategy(session, strategy) {
      if (session === null || session === undefined || typeof session !== 'object') return 0
      if (typeof strategy !== 'string' || strategy === '') return 0
      let current = sessionLogs.get(session)
      if (!current) {
        current = newSessionState(now)
        sessionLogs.set(session, current)
      }
      if (current.lastStrategy === '') {
        current.lastStrategy = strategy
        return current.strategyEpoch
      }
      if (current.lastStrategy !== strategy) {
        current.lastStrategy = strategy
        current.strategyEpoch += 1
        current.stepsSinceProactive = 0
        current.proactiveConsecutiveFailures = 0
        current.lastProactiveActivity = (current.workTotal ?? 0) + (current.assistantMessageTotal ?? 0)
        closeCurrentStuckEvent(current, 'strategy_changed')
        flushStuckEventLogs(current, session?.id)
        current.stuck.reset()
        current.nudgeState = { active: false }
      }
      return current.strategyEpoch
    },

    /**
     * 读取当前发包快照时的覆盖版本号（人工代次 / 工作与产物水位 / 候选答哈希）。
     * 覆盖去重必须以发包快照为准，绝不以返回时的工作总数倒推。
     * @param {object} session 会话对象。
     * @returns {{humanGeneration: number, workTotal: number, artifactMutationTotal: number, assistantMessageTotal: number, replyHash: string}} 覆盖快照。
     */
    coverageSnapshot(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return {
        humanGeneration: current?.humanGeneration ?? 0,
        workTotal: current?.workTotal ?? 0,
        artifactMutationTotal: current?.artifactMutationTotal ?? 0,
        assistantMessageTotal: current?.assistantMessageTotal ?? 0,
        replyHash: current?.replyHash ?? '',
      }
    },

    /**
     * 记一次工具通道咨询成功覆盖：推进覆盖水位、清巡检步数；纯状态通知不重置卡住窗口。
     * 仅在顾问真正返回并解析成功后调用；失败/拒绝/超限不调用；
     * 若 `meta.limited === true`（残缺/用户删减改稿），只记有限覆盖，不抑制后续完整终审。
     * @param {object} session 会话对象。
     * @param {{coverage?: object, phase?: string, protocol?: string, scope?: string, limited?: boolean, noticeOnly?: boolean}} [meta] 发包快照覆盖元数据。
     */
    noteConsultCovered(session, meta = {}) {
      if (session === null || session === undefined || typeof session !== 'object') return
      let current = sessionLogs.get(session)
      if (!current) {
        current = newSessionState(now)
        sessionLogs.set(session, current)
      }
      rememberSession(session.id, current)
      const snap = meta?.coverage ?? runtime.coverageSnapshot(session)
      current.lastConsultHumanGeneration = snap.humanGeneration ?? (current.humanGeneration ?? 0)
      if (meta?.limited !== true) {
        current.lastConsultWork = snap.workTotal
        current.consultCoverage = {
          humanGeneration: snap.humanGeneration,
          workTotal: snap.workTotal,
          artifactMutationTotal: snap.artifactMutationTotal,
          assistantMessageTotal: snap.assistantMessageTotal,
          replyHash: snap.replyHash,
          phase: typeof meta?.phase === 'string' && meta.phase !== '' ? meta.phase : 'final',
          protocol: typeof meta?.protocol === 'string' && meta.protocol !== '' ? meta.protocol : 'checkpoint',
          scope: typeof meta?.scope === 'string' && meta.scope !== '' ? meta.scope : 'full',
        }
      }
      current.stepsSinceProactive = 0
      current.lastProactiveActivity = (current.workTotal ?? 0) + (current.assistantMessageTotal ?? 0)
      if (!meta?.noticeOnly) {
        const acted = markStuckDispatchForCall(current)
        if (acted && acted.usableAdvice === null) acted.usableAdvice = true
        current.stuck.reset()
        current.nudgeState = { active: false }
        current.stuckNudge.suppressed = false
      }
      // 恢复后清冷却：顾问真的答上来了，之前的失败提示不再压着同一原因的后续失败。
      current.failureNotice = { task: '', kind: '', count: 0 }
    },

    /**
     * 记录一次系统上下文实际向主模型注入了卡住提醒（区别于仅命中检测器候选）。
     * @param {object} session 会话对象。
     */
    noteStuckNudgeInjected(session, stuck = undefined) {
      if (session === null || session === undefined || typeof session !== 'object') return false
      let current = sessionLogs.get(session)
      if (!current) {
        current = newSessionState(now)
        sessionLogs.set(session, current)
      }
      rememberSession(session.id, current)
      if (!current.turnCounters) current.turnCounters = newTurnCounters()
      if (!current.stuckNudge) current.stuckNudge = freshStuckNudgeState()
      const info = analyzeStuckNudgeSignals(stuck)
      const plan = stuck?.nudge && typeof stuck.nudge === 'object' ? stuck.nudge : null
      const legacySynthetic = plan === null && (
        stuck === undefined || stuck === null || !Array.isArray(stuck.reasons) || stuck.reasons.length === 0
      )
      if (plan?.eligible === false) return false
      const totalSteps = current.turnCounters.totalSteps ?? 0
      let active = activeStuckEvent(current)
      let level = typeof plan?.level === 'string' ? plan.level : ''
      if (active) {
        if (level === '') {
          const elapsed = Math.max(0, totalSteps - active.firstInjectedStep)
          if (active.reminderCount === 1 && elapsed >= STUCK_NUDGE_L1_STEPS) level = 'L1'
          else if (active.reminderCount === 2
            && elapsed >= STUCK_NUDGE_L2_STEPS
            && totalSteps - (active.reminderSteps.L1 ?? active.firstInjectedStep) >= STUCK_NUDGE_L2_AFTER_L1_STEPS) level = 'L2'
          else return false
        }
        if (level !== 'L1' && level !== 'L2') return false
        if (active.reminderSteps[level] !== undefined) return false
        const elapsed = Math.max(0, totalSteps - active.firstInjectedStep)
        if (level === 'L1' && (active.reminderCount !== 1 || elapsed < STUCK_NUDGE_L1_STEPS)) return false
        if (level === 'L2' && (active.reminderCount !== 2
          || elapsed < STUCK_NUDGE_L2_STEPS
          || totalSteps - (active.reminderSteps.L1 ?? active.firstInjectedStep) < STUCK_NUDGE_L2_AFTER_L1_STEPS)) return false
      } else {
        if (level === '') level = 'L0'
        if (level !== 'L0') return false
        if (current.stuckNudge.suppressed) return false
        if (!info.eligible && !legacySynthetic) return false
      }
      if (current.stuckNudge.injected >= STUCK_NUDGE_MAX_PER_TURN) return false
      if (!active) {
        const firstType = info.types[0] ?? 'A'
        const addedTypes = info.types.slice(1)
        active = {
          id: current.stuckNudge.nextId++,
          turn: current.turn,
          humanGeneration: current.humanGeneration ?? 0,
          strategyEpoch: current.strategyEpoch ?? 0,
          type: addedTypes.length > 0 ? 'AB' : firstType,
          firstType,
          addedTypes,
          signalKinds: [...info.signalKinds],
          evidenceHashes: new Set(info.evidenceHashes),
          firstInjectedStep: totalSteps,
          reminderSteps: {},
          reminderCount: 0,
          independentSample: current.stuckNudge.firstEventId === null,
          attempts: 0,
          advisorDispatched: false,
          dispatchStep: null,
          f3: false,
          e8: false,
          lateFollow: false,
          usableAdvice: null,
          recoveryEpoch: current.stuck.recoveryCount?.() ?? 0,
          legacySynthetic: legacySynthetic && !info.eligible,
          ended: false,
          endReason: null,
          censorReason: null,
          logged: false,
        }
        current.stuckNudge.events.push(active)
        current.stuckNudge.activeId = active.id
        if (current.stuckNudge.firstEventId === null) current.stuckNudge.firstEventId = active.id
      } else if (info.eligible) {
        mergeStuckEventSignals(active, info)
      }
      active.reminderSteps[level] = totalSteps
      active.reminderCount += 1
      current.stuckNudge.injected += 1
      current.nudgeBudget = { total: current.stuckNudge.injected, bySignature: {} }
      current.nudgeState = { active: true, signature: level, eventId: active.id, emittedAtStep: totalSteps }
      current.turnCounters.injected += 1
      if (level === 'L2'
        || active.reminderCount >= STUCK_NUDGE_MAX_PER_EVENT
        || current.stuckNudge.injected >= STUCK_NUDGE_MAX_PER_TURN) {
        closeStuckEvent(current, active, 'budget_exhausted')
      }
      return true
    },

    /**
     * 记录一次本地校验拒绝的咨询尝试：只增加 attempt，不算跟随、不推进阶梯。
     * @param {object} session 会话对象。
     * @param {{strategy?: string, reason?: string}} [info] 调用元数据。
     */
    noteStuckNudgeAttempt(session, info = {}) {
      if (session === null || session === undefined || typeof session !== 'object') return false
      if (typeof info?.strategy === 'string' && info.strategy !== 'breakthrough') return false
      const current = sessionLogs.get(session)
      if (!current?.stuckNudge) return false
      let target = activeStuckEvent(current)
      if (!target) {
        const events = current.stuckNudge.events ?? []
        for (let i = events.length - 1; i >= 0; i -= 1) {
          const event = events[i]
          if (event.turn === current.turn
            && event.humanGeneration === (current.humanGeneration ?? 0)
            && event.reminderCount > 0
            && !event.advisorDispatched
            && event.endReason === 'budget_exhausted') {
            target = event
            break
          }
        }
      }
      if (!target || target.reminderCount <= 0) return false
      target.attempts += 1
      return true
    },

    /**
     * 当前任务是否真的向主模型注入过待响应的卡住提醒。
     * @param {object} session 会话对象。
     * @returns {boolean} 是否实注。
     */
    wasStuckNudgeInjected(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      if (!current?.stuckNudge) return false
      if (activeStuckEvent(current)) return true
      const events = current.stuckNudge.events ?? []
      for (let i = events.length - 1; i >= 0; i -= 1) {
        const event = events[i]
        if (event.turn === current.turn
          && event.humanGeneration === (current.humanGeneration ?? 0)
          && event.reminderCount > 0
          && !event.advisorDispatched
          && event.endReason === 'budget_exhausted') return true
      }
      return false
    },

    /** 仅在逻辑 solve 首次实际派发时取样，流式返回期间步数可能继续前进。 */
    noteSolveDispatch(session) {
      const counters = sessionLogs.get(session)?.turnCounters
      if (counters && counters.solveSteps.length < 128) counters.solveSteps.push(counters.totalSteps)
    },

    /**
     * 消费一次「实注提醒 → 随后调工具」的跟进计数。
     * @param {object} session 会话对象。
     * @returns {boolean} 本次调用是否响应了一次实注提醒。
     */
    consumeStuckNudgeFollow(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      if (!current?.stuckNudge) return false
      let target = activeStuckEvent(current)
      if (!target) {
        const events = current.stuckNudge.events ?? []
        for (let i = events.length - 1; i >= 0; i -= 1) {
          const event = events[i]
          if (event.turn === current.turn
            && event.humanGeneration === (current.humanGeneration ?? 0)
            && event.reminderCount > 0
            && !event.advisorDispatched
            && event.endReason === 'budget_exhausted') {
            target = event
            break
          }
        }
      }
      if (!target) return false
      markStuckEventDispatched(current, target)
      current.turnCounters.followed += 1
      current.nudgeState = { active: false }
      return true
    },

    /**
     * 记录本轮未触发顾问的枚举原因（只在本轮尚无顾问调用时记首因）。
     * @param {object} session 会话对象。
     * @param {string} reason 固定枚举原因。
     */
    noteTurnSkipReason(session, reason) {
      if (session === null || session === undefined || typeof session !== 'object') return
      if (typeof reason !== 'string' || reason === '') return
      let current = sessionLogs.get(session)
      if (!current) {
        current = newSessionState(now)
        sessionLogs.set(session, current)
      }
      rememberSession(session.id, current)
      if (!current.turnCounters) current.turnCounters = newTurnCounters()
      if (current.turnCounters.calls === 0) current.turnCounters.skipReason = reason
    },

    /**
     * 回合结束时写入一条回合分母摘要（含零调用回合），只落枚举与数字。
     * @param {object} session 会话对象。
     * @param {{strategy?: string, skipReason?: string, sessionScope?: boolean}} [meta] 补充元数据。
     * @returns {boolean} 是否写盘。
     */
    flushTurnSummary(session, meta = {}) {
      if (session === null || session === undefined || typeof session !== 'object') return false
      const current = sessionLogs.get(session)
      if (!current) return false
      closeCurrentStuckEvent(current, 'turn_ended')
      flushStuckEventLogs(current, session.id)
      const counters = current.turnCounters ?? newTurnCounters()
      const strategy = meta.strategy || current.lastStrategy || undefined
      const shadow = strategy === 'breakthrough' ? current.stuck.shadowSnapshot() : undefined
      const tools = current.turnTools ?? []
      const reply = current.turnReply ?? ''
      const deliveryClass = tools.length === 0 && reply === '' ? 'none' : classifyTurnDelivery(tools, reply)
      const skipReason = counters.calls > 0
        ? 'none'
        : (typeof meta.skipReason === 'string' && meta.skipReason !== ''
          ? meta.skipReason
          : (counters.skipReason !== 'none'
            ? counters.skipReason
            : ((current.workTotal ?? 0) - (current.lastUserWork ?? 0) <= 0 ? 'no_work' : 'none')))

      const ok = insights?.recordTurnSummary?.({
        sessionId: typeof session.id === 'string' ? session.id : '',
        turn: current.turn,
        humanGeneration: current.humanGeneration ?? 0,
        strategy,
        ...(strategy === 'breakthrough' || counters.injected > 0
          ? { stuckNudgeVersion: STUCK_NUDGE_MECHANISM_VERSION }
          : {}),
        ...(meta.sessionScope === true ? { sessionScope: true } : {}),
        strategyEpoch: current.strategyEpoch ?? 0,
        calls: counters.calls,
        dispatched: counters.dispatched,
        delivered: counters.delivered,
        workTools: tools.length,
        mutatingTools: current.turnKinds?.mutating ?? 0,
        deliveryClass,
        nudgeInjected: counters.injected,
        nudgeFollowed: counters.followed,
        nudgeSucceeded: counters.succeeded,
        totalSteps: counters.totalSteps,
        firstSolveStep: counters.solveSteps[0],
        solveSteps: counters.solveSteps,
        ...(shadow && {
          shadowScore: shadow.score,
          shadowPeak: shadow.peak,
          shadowSteps: shadow.steps,
          shadowWeak: shadow.weak,
          shadowStrong: shadow.strong,
          shadowSignal: shadow.strong > 0 ? 'strong' : shadow.weak > 0 ? 'weak' : 'none',
        }),
        declined: runtime.autoChannelDeclined(session),
        skipReason,
      }) ?? false
      current.turnCounters = newTurnCounters()
      return ok
    },

    /**
     * 按 sessionId 读只读会话运行态摘要（供 `/advisor status` 展示有效状态与处置态）。
     * @param {string|undefined} sessionId 会话 id。
     * @returns {object|undefined} 摘要。
     */
    sessionStatusOf(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return undefined
      const current = sessionById.get(sessionId)
      if (!current) return undefined
      const task = taskKeyOf(current)
      const declined = Boolean(current.declined && current.declined.task === task && task !== '')
      return {
        humanGeneration: current.humanGeneration ?? 0,
        strategyEpoch: current.strategyEpoch ?? 0,
        declined,
        declinedChannel: declined ? current.declined.channel : '',
        hasCoverage: current.consultCoverage !== null && current.consultCoverage.humanGeneration === (current.humanGeneration ?? 0),
        nudgeInjected: current.turnCounters.injected,
        nudgeFollowed: current.turnCounters.followed,
        ...(current.lastOutputDispatch === undefined ? {} : { lastOutputDispatch: current.lastOutputDispatch }),
      }
    },

    /**
     * 诊断/自检用：返回 sessionById 中实际存储的轻量元数据对象（不含事件正文）。
     * @param {string|undefined} sessionId 会话 id。
     * @returns {object|undefined} 存储的轻量 meta。
     */
    sessionMetaEntryOf(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return undefined
      return sessionById.get(sessionId)
    },

    /**
     * 读取该会话已完成的主动巡检次数。
     * @param {object} session 会话对象。
     * @returns {number} 次数。
     */
    proactiveReviewCountOf(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return current?.proactiveReviews ?? 0
    },

    /**
     * 读取该会话**自上次人工输入以来**已发生的主动巡检次数。
     *
     * proactive 早停兜底用它判断「这一轮的工作是不是已经被巡检覆盖过」：
     * 覆盖过就不再补一次收尾审阅，避免同一批工作被审两遍。
     * @param {object} session 会话对象。
     * @returns {number} 次数。
     */
    proactiveReviewCountSinceUser(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      return current?.proactiveReviewsSinceUser ?? 0
    },

    /**
     * 读取该会话本轮的工具调用语义分布、工具清单与收尾回复。
     *
     * 交付前审阅用它区分「实质交付」与「只读巡检 / 异步等待」回合（见 delivery.js）。
     * @param {object} session 会话对象。
     * @returns {{mutating: number, readonly: number, async: number, unknown: number, tools: object[], reply: string}} 本轮摘要。
     */
    turnWorkSummary(session) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      if (!current) {
        return { mutating: 0, readonly: 0, async: 0, unknown: 0, tools: [], reply: '' }
      }
      const kinds = current.turnKinds ?? { mutating: 0, readonly: 0, async: 0, unknown: 0 }
      return {
        mutating: kinds.mutating ?? 0,
        readonly: kinds.readonly ?? 0,
        async: kinds.async ?? 0,
        unknown: kinds.unknown ?? 0,
        tools: (current.turnTools ?? []).slice(),
        reply: current.turnReply ?? '',
      }
    },

    /**
     * 读取该会话的「这一轮干了多少活」状态（供交付前审阅判断与防环）。
     *
     * 三个口径（对应上游 `stepsSinceReview` 的等价物）：
     * - `hasWork`：自上一次**人工输入**以来，主模型有没有干过活（工具调用）。
     * - `sinceReview`：自上一次审阅以来新干的活。没有新活 → 顾问刚看过，不该再审。
     * - `consultedSinceUser`：自人工输入以来模型是否自己问过顾问——问过就说明
     *   顾问已经看过这一批工作（上游的工具模式由模型自己决定何时问）。
     * @param {object} session 会话对象。
     * @returns {{hasWork: boolean, sinceReview: number, advisorSawAllWork: boolean}} 工作状态。
     */
    reviewWorkState(session, target = {}) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      if (!current) {
        return {
          hasWork: false,
          sinceReview: 0,
          mutationsSinceReview: 0,
          advisorSawAllWork: false,
          consultedThisTurn: false,
          humanGeneration: 0,
          strategyEpoch: 0,
          replyHash: '',
          hasTextOnlyReply: false,
          textOnlyReviewed: false,
        }
      }
      const work = current.workTotal ?? 0
      const lastUserWork = current.lastUserWork ?? 0
      const substantive = current.lastSubstantiveWork
      const hasWork = work > lastUserWork && (substantive > lastUserWork || hasArtifactClaim(current.turnReply))
      const consult = current.lastConsultWork ?? 0
      const mutations = current.artifactMutationTotal ?? 0
      const cov = current.consultCoverage
      const targetScope = typeof target?.scope === 'string' ? target.scope : ''
      let advisorSawAllWork = false
      if (cov !== null && cov !== undefined) {
        const sameTask = cov.humanGeneration === (current.humanGeneration ?? 0)
        const workCovered = cov.workTotal > lastUserWork
          && cov.workTotal >= substantive
          && cov.artifactMutationTotal >= mutations
        // 候选答版本匹配：若「先问后答」（顾问看过之后主模型写出或修改了候选结论），
        // 顾问从未见过最新答复，不得跳过普通终审。
        const replyCovered = (current.replyHash ?? '') === '' || cov.replyHash === current.replyHash
        // 可见范围匹配：summary 档未发工具结果，不能替代 full 档终审。
        const scopeCovered = targetScope === '' || cov.scope === 'full' || cov.scope === targetScope
        advisorSawAllWork = sameTask && workCovered && replyCovered && scopeCovered
      } else {
        advisorSawAllWork = consult > (current.lastUserWork ?? 0) && consult >= work
      }
      // O8：本轮没有实质工具调用（0 次工具调用，或只调过 todo_write 且未声称改动产物）、
      // 收尾回复足够长（>= 200 码点）的纯文本回合。
      // 只读派生字段，不改 workTotal / lastReviewWork / sinceReview 的工具计数语义。
      const trimmedReply = typeof current.turnReply === 'string' ? current.turnReply.trim() : ''
      const hasTextOnlyReply = !hasWork && substantive <= lastUserWork && Array.from(trimmedReply).length >= MIN_TEXT_ONLY_REVIEW_CHARS
      // 同版纯文本答复已被收尾审阅覆盖（humanGeneration / replyHash / 可见范围都匹配）时不再重审。
      const reviewCov = current.reviewCoverage
      const textOnlyReviewed = reviewCov !== null && reviewCov !== undefined
        && reviewCov.humanGeneration === (current.humanGeneration ?? 0)
        && (current.replyHash ?? '') !== ''
        && reviewCov.replyHash === current.replyHash
        && (targetScope === '' || reviewCov.scope === 'full' || reviewCov.scope === targetScope)
      return {
        hasWork,
        sinceReview: work - (current.lastReviewWork ?? 0),
        // 自上次审阅以来是否有显式产物变更（二审重武装闸门）。
        mutationsSinceReview: mutations - (current.lastReviewMutationTotal ?? 0),
        advisorSawAllWork,
        consultedThisTurn: current.lastConsultHumanGeneration === (current.humanGeneration ?? 0),
        humanGeneration: current.humanGeneration ?? 0,
        strategyEpoch: current.strategyEpoch ?? 0,
        replyHash: current.replyHash ?? '',
        hasTextOnlyReply,
        textOnlyReviewed,
      }
    },

    /**
     * 记一次审阅尝试：按发包快照（若未传则取当前位置）推进工作与产物变更基线。
     * @param {object} session 会话对象。
     * @param {{coverage?: object, scope?: string}} [meta] 发包快照覆盖元数据。
     */
    noteReviewAttempted(session, meta = {}) {
      const current = session !== undefined && session !== null ? sessionLogs.get(session) : undefined
      if (!current) return
      const snap = meta?.coverage ?? runtime.coverageSnapshot(session)
      current.lastReviewWork = snap.workTotal
      current.lastReviewMutationTotal = snap.artifactMutationTotal
      current.reviewCoverage = {
        ...snap,
        scope: typeof meta?.scope === 'string' && meta.scope !== '' ? meta.scope : 'full',
      }
      // 收尾审阅真的跑成了（哪怕结局是静默）：失败提示冷却清零。
      current.failureNotice = { task: '', kind: '', count: 0 }
    },

    /**
     * 记录一次顾问调用结果统计（仅元数据：次数、耗时、token 用量与最近状态）。
     *
     * 同时把这次介入写进决策日志（`insights`）：日志只落元数据与建议哈希，
     * 正文不落盘。三条通道（tool / proactive / finalReview）由调用方给的
     * `channel` 决定，缺省按 `finalReview` / `proactive` 标志推断。
     * @param {string|undefined} sessionId 会话 id。
     * @param {{
     *   status: string,
     *   id?: string,
     *   route?: string,
     *   durationMs?: number,
     *   verdict?: string,
     *   usage?: {inputTokens?: number, outputTokens?: number, totalTokens?: number},
     *   proactive?: boolean,
     *   finalReview?: boolean,
     *   finalOutcome?: string,
     *   channel?: string,
     *   advice?: string,
     *   severity?: object,
     *   failureKind?: string,
     *   failureCode?: string,
     *   turn?: number,
     * }} entry 本次调用摘要。
     */
    recordAdvisorCall(sessionId, entry) {
      if (!entry) return ''
      // 未真正发起 LLM 派发（如 audit 前置闸门拦截）：不污染调用次数、失败次数与用量未知计数，
      // 但仍将终态写入决策日志以保留完整分母。
      const dispatched = entry.dispatched !== false
      // 已进入 requestAdvisor 但抛错早退的兜底记账：entry.dispatched 按约定记 false，
      // 同时通过 countFailureStat 允许失败次数与耗时计入统计快照，避免异常分支漏账。
      const statsCounted = dispatched || entry.countFailureStat === true
      const physicalOnly = entry.physicalOnly === true
      const outcome = physicalOnly ? 'physical_attempt' : outcomeOfEntry(entry)
      if (typeof sessionId === 'string' && sessionId !== '') {
        const state = sessionById.get(sessionId)
        if (state) {
          if (!state.turnCounters) state.turnCounters = newTurnCounters()
          if (!physicalOnly) state.turnCounters.calls += 1
          if (dispatched) state.turnCounters.dispatched += 1
          if (hasSubstantiveDelivery(outcome, entry)) state.turnCounters.delivered += 1
          const effectiveChannel = entry.channel
            ?? (entry.finalReview === true ? 'finalReview' : entry.proactive === true ? 'proactive' : 'tool')
          // 多批各块只计费用，时机与提醒跟进按逻辑会诊计一次。跨轮迟到的结果不认领本轮提醒。
          const sameTurn = entry.turn === undefined || entry.turn === state.turn
          const sameTask = entry.humanGeneration === undefined || entry.humanGeneration === state.humanGeneration
          if (!physicalOnly && entry.skipStuckAttribution !== true && sameTurn && sameTask && dispatched && effectiveChannel === 'tool'
            && (entry.strategy === undefined || entry.strategy === 'breakthrough')) {
            const event = pendingStuckDispatchEvent(state) ?? markStuckDispatchForCall(state)
            if (event) event.usableAdvice = outcome === 'advice' || outcome === 'partial'
          }
          if (!physicalOnly && sameTurn && sameTask && effectiveChannel === 'tool' && dispatched) {
            const counters = state.turnCounters
            // 兼容直接记账的调用方；工具走首发回调，返回时不重复计步。
            if (!entry.dispatchTracked && entry.protocol === 'solve' && counters.solveSteps.length < 128) {
              counters.solveSteps.push(counters.totalSteps)
            }
            if (entry.nudgeFollowed === true && outcome === 'advice') counters.succeeded += 1
          }
          if (dispatched && entry.outputDiagnostics) {
            const diagnostics = entry.outputDiagnostics
            state.lastOutputDispatch = {
              ...(Number.isSafeInteger(diagnostics.maxOutputTokens) ? { maxOutputTokens: diagnostics.maxOutputTokens } : {}),
              maxOutputTokensSource: diagnostics.maxOutputTokensSource,
              ...(Number.isSafeInteger(diagnostics.hostMaxTokens) ? { hostMaxTokens: diagnostics.hostMaxTokens } : {}),
              ...(typeof diagnostics.hostMaxTokensSource === 'string' ? { hostMaxTokensSource: diagnostics.hostMaxTokensSource } : {}),
              channel: entry.channel ?? effectiveChannel,
            }
          }
          if (!physicalOnly && entry.skipStuckAttribution !== true && dispatched && entry.status === 'ok' && effectiveChannel === 'tool') {
            state.lastConsultHumanGeneration = state.humanGeneration ?? 0
          }
        }
      }
      if (statsCounted) applyStatEntry(globalStat, entry)
      // O3 纯内存分桶：无论是否实际派发，逻辑终态均记入内存分桶（physicalOnly 重试不重复计桶）。
      if (!physicalOnly) {
        const at = now()
        const bucketKey = classifyStatBucket(entry, outcome, statsCounted)
        recordBucket(globalStat, bucketKey, at)
        if (typeof sessionId === 'string' && sessionId.length > 0) {
          recordBucket(getOrCreateSessionStat(sessionId), bucketKey, at)
        }
      }
      // 用量走统一口径（四桶 + 可选 total）；宿主没报时按**未知**单列，不记 0。
      const usage = normalizeUsage(entry.usage)
      // 失败/截断终态也必须有可机读的覆盖与截断字段：覆盖未取到写显式 null + 原因，
      // 无截断写显式 null，不能靠“字段缺省”让报告误以为是旧日志。
      const coverageProvided = entry.coverage !== undefined && entry.coverage !== null
      const inputTruncation = entry.inputTruncation === undefined ? null : entry.inputTruncation
      const outputTruncation = entry.outputTruncation === undefined ? null : entry.outputTruncation
      const id = insights?.[physicalOnly ? 'recordPhysicalAttempt' : 'record']?.({
        sessionId,
        // 预留 id（`reserveDecisionId`）：注入消息里的令牌必须先于落盘存在，
        // 记录与令牌因此是同一条决策。
        ...typeof entry.id === 'string' && entry.id !== '' ? { id: entry.id } : {},
        channel: entry.channel
          ?? (entry.finalReview === true ? 'finalReview' : entry.proactive === true ? 'proactive' : 'tool'),
        status: entry.status,
        ...(entry.reason === undefined ? {} : { reason: entry.reason }),
        ...(entry.focusLimit === undefined ? {} : { focusLimit: entry.focusLimit }),
        route: entry.route,
        verdict: entry.verdict,
        outcome,
        partialReasons: entry.partialReasons,
        inputTruncation,
        outputTruncation,
        outputDiagnostics: entry.outputDiagnostics,
        coverage: coverageProvided ? entry.coverage : null,
        ...(coverageProvided ? {} : {
          coverageMissingReason: entry.coverageMissingReason
            ?? (dispatched ? 'not_captured' : 'pre_dispatch'),
        }),
        durationMs: entry.durationMs,
        tokens: usage?.totalTokens,
        usageUnknown: dispatched && usage === undefined,
        advice: entry.advice,
        // 严重度门限的元数据（只有计数与固定枚举，正文由 decision-log 侧白名单化后再落盘）。
        severity: entry.severity,
        // 失败类别（固定枚举，不含上游原文）。
        failureKind: entry.failureKind,
        // 失败短码（严格机器码；decision-log 写入边界再次白名单化）。
        failureCode: entry.failureCode,
        turn: entry.turn,
        // 策略、协议、兼容与触发元数据（均为固定枚举或非负整数，不含任何正文）。
        strategy: entry.strategy,
        protocol: entry.protocol,
        phase: entry.phase,
        trigger: entry.trigger,
        compat: entry.compat,
        nudgeExposure: entry.nudgeExposure,
        contextMode: entry.contextMode,
        workUnit: entry.workUnit,
        payloadBytes: entry.payloadBytes,
        workDelta: entry.workDelta,
        humanGeneration: entry.humanGeneration,
        strategyEpoch: entry.strategyEpoch,
        dispatched,
        edited: entry.edited,
        // 独立复核元数据（只有枚举、计数与短哈希；decision-log 侧再白名单化一次）。
        ...entry.audit === undefined ? {} : { audit: entry.audit },
      })
      if (!statsCounted) return id ?? ''
      if (typeof sessionId !== 'string' || sessionId.length === 0) return id ?? ''
      const stat = getOrCreateSessionStat(sessionId)
      applyStatEntry(stat, entry)
      return id ?? ''
    },

    /**
     * 预留一个决策 id（不落盘）。
     *
     * 注入消息里的 `source.decisionId` 必须在**提交之前**就存在，而决策记录要等
     * 真正提交成功才写——先拿号、后记账，记录与令牌因此是同一条决策。
     * @returns {string} 决策 id；没有观测层时返回空串。
     */
    reserveDecisionId() {
      return insights?.reserveId?.() ?? ''
    },

    /**
     * 记一次送达状态。
     *
     * 送达有三个可区分的状态，**绝不混为一谈**：
     * - `committed`：插件已把消息提交给宿主（`agent.inject` / `steer` 返回，或
     *   已把 notice 放进本步决策）。此时它还没进会话；
     * - `confirmed`：宿主的会话事件真的出现了这条消息（事件确认送达）；
     * - `failed`：提交这一步本身失败（没有注入 API / 注入抛错），建议零送达。
     *
     * 只写元数据：决策 id、会话 id、通道、状态与固定原因码，**正文不进盘**。
     * @param {{id: string, state: 'committed'|'confirmed'|'failed', sessionId?: string, channel?: string, reason?: string}} entry 送达信息。
     * @returns {boolean} 是否真的写了一条记录。
     */
    recordDelivery(entry) {
      if (!entry) return false
      const id = typeof entry.id === 'string' ? entry.id : ''
      if (id === '') return false
      if (entry.state === 'committed') {
        if (pendingDeliveries.size >= MAX_PENDING_DELIVERIES) {
          const oldest = pendingDeliveries.keys().next().value
          if (oldest !== undefined) pendingDeliveries.delete(oldest)
        }
        pendingDeliveries.set(id, { sessionId: entry.sessionId, channel: entry.channel })
      } else if (entry.state === 'confirmed') {
        // 只确认本进程提交过的那条；没登记过的 id 不写日志。
        if (!pendingDeliveries.has(id)) return false
        pendingDeliveries.delete(id)
      }
      return insights?.recordDelivery?.(entry) ?? false
    },

    /**
     * 记录一次降级路由切换（主路由失败 → 换用户配置的备用路由再试一次）。
     *
     * 只写元数据：原路由、目标路由、失败类别。**不含任何正文**。
     * @param {{sessionId?: string, channel?: string, from: string, to: string, reason: string, status?: string}} entry 切换信息。
     * @returns {string} 记录 id。
     */
    recordAdvisorFallback(entry) {
      if (!entry) return ''
      insights?.recordFallback?.(entry)
      return ''
    },

    /**
     * 记录一次**用户主动忽略**某条顾问建议。
     *
     * 语义与采纳推断对齐：用户点「忽略」= 这条建议**没有采纳**（`RESPONSE.NONE`），
     * 但来源不同——推断是「没观察到采纳信号」，用户明说是「我不采纳」。
     * 因此它单独记一条 `kind:'ignore'`，不改写推断写出的 `response` 记录
     * （决策日志只追加，两者互不覆盖）。
     *
     * 只写元数据：决策 id、会话 id、路由。**建议正文一个字节都不进盘**。
     * @param {{sessionId?: string, decisionId?: string, route?: string}} entry 忽略信息。
     * @returns {{id: string, recorded: boolean}} 记录 id 与是否真的落盘。
     */
    recordAdvisorIgnore(entry) {
      if (!entry) return { id: '', recorded: false }
      const result = insights?.recordIgnore?.(entry)
      return result && typeof result === 'object'
        ? {
          id: result.id ?? '',
          recorded: result.recorded === true,
          ...(typeof result.reason === 'string' && result.reason !== '' ? { reason: result.reason } : {}),
        }
        : { id: '', recorded: false }
    },

    /**
     * 读取某会话的轻量顾问统计快照。
     *
     * 主模型侧用量来自会话事件流（与顾问调用次数无关：主模型每一轮都在花
     * token，而顾问只是其中一个触发点），所以在这里挂上去，而不是挂在
     * 「一次顾问调用」的条目上。
     * @param {string|undefined} sessionId 会话 id。
     * @returns {object|undefined} 统计快照；未调用过时返回 undefined。
     */
    statsOf(sessionId) {
      if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
      const stat = sessionStats.get(sessionId)
      const main = mainUsageOfSessionId(sessionId)
      // 预算状态挂在会话统计上：状态面板与只读统计路由共用这一份快照。
      const budget = insights?.budget?.snapshot(sessionId)
      const activeRequests = runtime.activeRequestStats(sessionId).filter(item => item.outcome === 'pending')
      // 主模型用量与顾问调用次数互相独立：主模型每一轮都在花 token，哪怕
      // 这一轮没有问过顾问。所以任何一边有数据都要能读出来。
      if (stat === undefined && main === undefined && budget === undefined && activeRequests.length === 0) return undefined
      const base = stat ?? emptyStats()
      return {
        ...base,
        buckets: cloneBuckets(base.buckets),
        ...(main ?? {}),
        ...(budget === undefined ? {} : { budget }),
        activeRequests,
      }
    },

    /**
     * 供预算闸门使用的会话用量口径（顾问调用次数与 token 合计）。
     * @param {string|undefined} sessionId 会话 id。
     * @returns {{totalCalls: number, totalTokens: number}} 用量。
     */
    sessionUsageOf(sessionId) {
      return sessionUsageOf(sessionId)
    },

    /** 当前驻留的主模型用量分桶数（诊断用，上限 500）。 */
    mainFolderCount() {
      return mainFolders.size
    },

    /**
     * 读取本次进程运行以来的全局轻量顾问统计快照（仅元数据，不含正文）。
     * @returns {object} 全局统计快照。
     */
    globalStats() {
      const budget = insights?.budget?.snapshot?.()
      return {
        ...globalStat,
        buckets: cloneBuckets(globalStat.buckets),
        ...sumMainFolders(),
        sessionCount: sessionStats.size,
        activeRequests: runtime.activeRequestStats().filter(item => item.outcome === 'pending'),
        ...(typeof insights?.recentTurnStats === 'function' ? { recentTurns: insights.recentTurnStats() } : {}),
        ...budget === undefined ? {} : { budget },
      }
    },

    /**
     * 预算闸门检查：会话/日两个维度的次数与 token 上限。
     *
     * @param {string|undefined} sessionId 会话 id。
     * @param {{pendingTokens?: number}} [options] 本次预计消耗。
     * @returns {{allowed: boolean, reason?: string, scope?: string}} 检查结果。
     */
    budgetCheck(sessionId, options = {}) {
      if (!insights?.budget) return { allowed: true }
      return insights.budget.check(sessionId, options)
    },

    /**
     * 读取预算状态快照（供状态面板展示）。
     * @param {string|undefined} sessionId 会话 id。
     * @returns {object|undefined} 快照。
     */
    budgetSnapshot(sessionId) {
      return insights?.budget?.snapshot(sessionId)
    },
    /** 每轮已发起的真实咨询尝试次数（turnKey → 次数）。 */
    requestedTurns: new Map(),
    /** 每轮真正成功返回并解析的咨询次数（turnKey → 次数）。 */
    succeededTurns: new Map(),
    /** 每轮已弹过确认预览的次数（turnKey → 次数）。 */
    promptedTurns: new Map(),
    /** 每轮用户明确拒绝确认的次数（turnKey → 次数）。 */
    declinedTurns: new Map(),

    requestCountOf(turnKey) {
      return runtime.requestedTurns.get(turnKey) ?? 0
    },

    noteRequest(turnKey) {
      setBounded(runtime.requestedTurns, turnKey, runtime.requestCountOf(turnKey) + 1, 1000)
    },

    successCountOf(turnKey) {
      return runtime.succeededTurns.get(turnKey) ?? 0
    },

    noteSuccess(turnKey) {
      setBounded(runtime.succeededTurns, turnKey, runtime.successCountOf(turnKey) + 1, 1000)
    },

    promptCountOf(turnKey) {
      return runtime.promptedTurns.get(turnKey) ?? 0
    },

    notePrompt(turnKey) {
      setBounded(runtime.promptedTurns, turnKey, runtime.promptCountOf(turnKey) + 1, 1000)
    },

    declinedCountOf(turnKey) {
      return runtime.declinedTurns.get(turnKey) ?? 0
    },

    noteDeclined(turnKey) {
      setBounded(runtime.declinedTurns, turnKey, runtime.declinedCountOf(turnKey) + 1, 1000)
    },

    beginAdvisorActivity,

    activeRequestStats(sessionId) {
      pruneAdvisorActivities(now())
      const values = [...advisorActivities.values()].filter(state => !sessionId || state.sessionId === sessionId)
      return values.map(snapshotActivity)
    },

    /** 当前在途的真实请求数。用令牌集合计数，重复释放不会算成负数。 */
    get inFlight() {
      return activeRequests.size
    },

    /**
     * 登记一个在途请求。
     * @returns {symbol} 请求令牌，释放时传回。
     */
    beginRequest() {
      const token = Symbol('consult-advisor.request')
      activeRequests.add(token)
      return token
    },

    /**
     * 释放一个在途请求。
     * @param {symbol} token 请求令牌。
     */
    endRequest(token) {
      activeRequests.delete(token)
    },

    /**
     * 同步预占一次**物理派发**：并发名额 + 预算额度在同一次调用里检查并占用。
     *
     * 之前各通道是「先比较 `inFlight >= 上限`、隔几个 await 之后才登记」，
     * 两个会话可以同时通过比较、各自发出去一次——上限 1 也被发成 2。
     * 这里没有任何 await，所以「检查 + 占用」是原子的。
     *
     * 预占的是**估算**额度（外发正文 + 输出上限），实际用量由调用方在派发
     * 结束后记账，再调 `settleDispatch` 释放——结算必须晚于记账。
     * @param {{sessionId?: string, bytes?: number, maxTokens?: number, maxConcurrent?: number}} options 预占参数。
     * @returns {{ok: boolean, handle?: object, reason?: string, scope?: string}} 预占结果。
     */
    reserveDispatch(options = {}) {
      const maxConcurrent = Number.isFinite(options.maxConcurrent) && options.maxConcurrent > 0
        ? Math.floor(options.maxConcurrent)
        : 0
      // 先查并发（无副作用），再占预算：失败时不用回滚任何东西。
      if (maxConcurrent > 0 && activeRequests.size >= maxConcurrent) {
        return { ok: false, reason: 'concurrency_limit', scope: 'concurrency' }
      }
      const tokens = estimateReservationTokens({ bytes: options.bytes, maxTokens: options.maxTokens })
      const budget = insights?.budget?.reserve?.(options.sessionId, { tokens, ttlMs: options.ttlMs })
      if (budget !== undefined && budget.ok !== true) {
        return { ok: false, reason: budget.reason ?? 'budget_exceeded', scope: budget.scope }
      }
      const token = Symbol('consult-advisor.dispatch')
      activeRequests.add(token)
      // 重试前结束的物理尝试单独入账，最终尝试仍由通道记录并结算。
      const recordAttempt = entry => {
        if (!activeRequests.has(token)) return
        runtime.recordAdvisorCall(options.sessionId, { ...entry, physicalOnly: true })
      }
      return { ok: true, handle: { id: budget?.id ?? '', token, recordAttempt } }
    },

    /**
     * 在途续期：长请求收到流事件时刷新预算预占时间戳。
     * @param {{id?: string, token?: symbol}|undefined} handle 预占句柄。
     * @returns {boolean} 是否续期成功。
     */
    renewDispatch(handle) {
      if (handle === null || typeof handle !== 'object') return false
      if (!activeRequests.has(handle.token)) return false
      if (typeof handle.id === 'string' && handle.id !== '') {
        return insights?.budget?.renew?.(handle.id) === true
      }
      return false
    },

    /**
     * 幂等结算一次预占：归还并发名额与预占额度。
     *
     * 同一句柄结算多少次都只生效一次（第二次返回 false），所以各通道在
     * `finally` 里兜底结算不会把额度算两遍。
     * @param {{id?: string, token?: symbol}} handle 预占句柄。
     * @returns {boolean} 这次调用是否真的结算了一条。
     */
    settleDispatch(handle) {
      if (handle === null || typeof handle !== 'object') return false
      if (!activeRequests.delete(handle.token)) return false
      if (typeof handle.id === 'string' && handle.id !== '') insights?.budget?.settle?.(handle.id)
      return true
    },

    /**
     * 幂等结算一批预占（一次逻辑请求可能派发多次：首发 + 换路重试）。
     * @param {Iterable<object>} handles 预占句柄列表。
     * @returns {number} 真正结算掉的条数。
     */
    settleDispatches(handles) {
      if (handles === null || handles === undefined) return 0
      let settled = 0
      for (const handle of handles) {
        if (runtime.settleDispatch(handle)) settled += 1
      }
      return settled
    },
    /**
     * 监听某个 agent 的新入队人工输入；出现即取消该 agent 上正在进行的咨询。
     * @param {object} agent 宿主 agent。
     * @returns {{signal: AbortSignal, dispose: () => void}} 监听句柄。
     */
    beginInboxWatch(agent) {
      const controller = new AbortController()
      const set = watches.get(agent) ?? new Set()
      set.add(controller)
      watches.set(agent, set)
      return {
        signal: controller.signal,
        dispose: () => {
          set.delete(controller)
          if (set.size === 0) watches.delete(agent)
        },
      }
    },

    /**
     * 读取指定会话与工具调用的宿主可见性记录（区分插件完整返回与宿主修剪后可见状态）。
     * @param {string|undefined} sessionId 会话 id。
     * @param {string|undefined} callId 工具调用 id。
     * @returns {object|undefined} 可见性快照。
     */
    hostVisibilityOf(sessionId, callId) {
      if (typeof sessionId !== 'string' || sessionId === '') return undefined
      const current = sessionById.get(sessionId)
      if (!current?.hostVisibilityByCall) return undefined
      if (typeof callId === 'string' && callId !== '') {
        const entry = current.hostVisibilityByCall.get(callId)
        return entry ? { ...entry } : undefined
      }
      return undefined
    },

    /**
     * 取消某个 agent 上全部在途咨询。
     * @param {object} agent 宿主 agent。
     */
    cancelAgent(agent) {
      const set = watches.get(agent)
      if (set === undefined) return
      for (const controller of set) {
        if (!controller.signal.aborted) controller.abort(new Error('consult_advisor: new human input'))
      }
    },

    /**
     * 释放全部状态（插件卸载时调用）。
     */
    dispose() {
      for (const set of watches.values()) {
        for (const controller of set) {
          if (!controller.signal.aborted) controller.abort(new Error('consult_advisor: plugin unloaded'))
        }
      }
      watches.clear()
      activeRequests.clear()
      advisorActivities.clear()
      pendingDeliveries.clear()
      mainFolders.clear()
      archivedMainTotals = emptyArchivedMainTotals()
      runtime.requestedTurns.clear()
      runtime.succeededTurns.clear()
      runtime.promptedTurns.clear()
      runtime.declinedTurns.clear()
      sessionStats.clear()
      sessionById.clear()
      globalStat = emptyStats()
    },
  }
  return runtime
}
