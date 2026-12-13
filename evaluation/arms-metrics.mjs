/**
 * 三臂/四臂对照实验的指标提取与汇总纯函数。
 *
 * 将顾问调用统一拆解为正交口径（跨 tool / proactive / finalReview / audit 四通道）：
 *   1. initiated（发起）
 *   2. contractDropped（契约丢弃：route_redispatched / route_unobserved / advisor_used_native_tool / ...）
 *   3. gateBlocked（闸门拦截：blocked_content / not_confirmed / turn_limit / busy / stale / not_applicable / budget / superseded）
 *   4. failed（其余技术失败：timeout / unavailable / invalid_output / ...）
 *   5. delivered（实际送达给主模型的建议次数，含 partial；失败提示 notice 绝不计入）
 *   6. noConcerns（顾问明确说没问题）
 *   7. gated（顾问给了 findings 但全被严重度门限静默丢弃）
 */

import { unwrapToolCall } from '../src/conversation.js'

export const ARM_ORDER = Object.freeze([
  'flash',
  'flash-plus',
  'flash-advisor',
  'flash-advisor-random',
  'flash-proactive',
  'strong',
])

const CONTRACT_DROP_REASONS = new Set([
  'route_redispatched',
  'route_unobserved',
  'advisor_used_native_tool',
  'advisor_emitted_tool_call',
  'antigravity_requires_cli_transport',
])

const GATE_BLOCK_STATUSES = new Set([
  'not_applicable',
  'blocked_content',
  'not_confirmed',
  'busy',
  'turn_limit',
  'stale',
  'cancelled',
  'declined',
  'confirmation_timeout',
  'superseded',
  'policy_off',
  'advisor_disabled',
  'family_unverified',
  'no_evidence',
  'budget_exhausted',
])

const GATE_BLOCK_REASONS = new Set([
  'invalid_phase',
  'focus_too_long',
  'no_agent_context',
  'nested_call',
  'aborted_before_start',
  'outside_pilot_scope',
  'advisor_off_for_session',
  'advisor_route_not_configured',
  'advisor_off',
  'same_model_as_main',
  'focus_contains_sensitive_content',
  'conversation_contains_sensitive_content',
  'no_session',
  'empty_conversation',
  'no_owner_user_message',
  'attempt_limit_reached',
  'already_prompted_this_turn',
  'turn_limit',
  'busy',
  'not_confirmed',
  'declined',
  'confirmation_timeout',
  'no_answer',
  'no_answerer',
  'superseded_while_streaming',
  'budget_exceeded',
  'daily_call_budget_exceeded',
  'session_call_budget_exceeded',
  'daily_token_budget_exceeded',
  'session_token_budget_exceeded',
])

function isBudgetReason(reason) {
  return typeof reason === 'string' && (reason === 'budget_exceeded' || reason.endsWith('_budget_exceeded'))
}

/**
 * 把一次非 ok 结果归类到「契约丢弃 / 闸门拦截 / 其他失败」。
 * @param {string|undefined} status 结果状态码。
 * @param {string|undefined} reason 结果原因码。
 * @param {string|undefined} [kind] 失败类别（来自 renderResult 尾注或 diag）。
 * @returns {'contractDropped'|'gateBlocked'|'failed'} 桶名。
 */
export function classifyFailure(status, reason, kind) {
  if (typeof reason === 'string' && CONTRACT_DROP_REASONS.has(reason)) return 'contractDropped'
  if (typeof status === 'string' && GATE_BLOCK_STATUSES.has(status)) return 'gateBlocked'
  if (typeof reason === 'string' && (GATE_BLOCK_REASONS.has(reason) || isBudgetReason(reason))) return 'gateBlocked'
  if (kind === 'cancelled' || kind === 'not_confirmed' || kind === 'blocked') return 'gateBlocked'
  return 'failed'
}

/**
 * 从 `renderResult` 渲染出的失败散文提取机器字段（兼容无尾注的旧文案）。
 * @param {string} text 工具结果文本。
 * @returns {{reason?: string, code?: string, kind?: string, status?: string}|undefined} 识别到的失败信息。
 */
function parseToolFailureProse(text) {
  if (typeof text !== 'string') return undefined
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  // 匹配尾注 `[reason=... code=... kind=... fallback=...]`
  const bracket = /\n\[([^\]]+)\]\s*$/.exec(trimmed)
  const fields = {}
  if (bracket !== null) {
    for (const token of bracket[1].split(/\s+/)) {
      const eq = token.indexOf('=')
      if (eq <= 0) continue
      const k = token.slice(0, eq)
      const v = token.slice(eq + 1)
      if (v !== '') fields[k] = v
    }
  }
  const looksLikeFailureProse = trimmed.startsWith('顾问调用未成功')
    || trimmed.startsWith('本轮没有')
    || trimmed.startsWith('phase 必须是')
    || trimmed.startsWith('focus 超过')
    || fields.reason !== undefined
    || fields.kind !== undefined
  if (!looksLikeFailureProse) return undefined
  let status
  if (fields.kind === 'timeout') status = 'timeout'
  else if (fields.kind === 'cancelled') status = 'cancelled'
  else if (fields.kind === 'not_confirmed') status = 'not_confirmed'
  else if (fields.kind === 'blocked') status = 'blocked_content'
  else if (fields.kind === 'unparsable_output') status = 'invalid_output'
  else if (fields.reason === 'invalid_phase' || fields.reason === 'focus_too_long') status = 'not_applicable'
  return { ...fields, ...(status !== undefined ? { status } : {}) }
}

/**
 * 识别 `plugin:consult-advisor` notice 消息的真实类别，防止把失败行计成送达。
 *
 * 判定顺序：优先读结构化 `source.channel` 与 `source.outcome`，其次兼容旧事件里固定的英文
 * `source.summary` 前缀与 `outcome=` 字段，绝不依赖脆弱的正文大小写启发式。
 * @param {object} event 会话事件。
 * @returns {{channel: 'finalReview'|'proactive'|'audit', kind: 'advice'|'partial'|'failure'|'incomplete'|'disposition', decisionId: string}|undefined}
 */
function classifyAdvisorNotice(event) {
  const source = event?.data?.source
  if (source?.kind !== 'plugin:consult-advisor') return undefined
  const sourceChannel = typeof source.channel === 'string' ? source.channel.trim() : ''
  const sourceOutcome = typeof source.outcome === 'string' ? source.outcome.trim() : ''
  const summary = typeof source.summary === 'string' ? source.summary : ''
  const decisionId = typeof source.decisionId === 'string' ? source.decisionId : ''
  const text = (event.data?.content ?? []).map(b => b.text ?? '').join('').trimStart()

  // 1) audit 通道消息：优先结构化 source.channel / source.outcome，兼容旧事件固定机器前缀。
  const isAuditChannel = sourceChannel === 'audit'
    || summary.startsWith('Advisor independent audit')
    || sourceOutcome === 'audit'
    || sourceOutcome === 'audit_incomplete'
    || sourceOutcome === 'disposition'
    || summary.includes('outcome=audit')
    || summary.includes('outcome=disposition')
  if (isAuditChannel) {
    if (sourceOutcome === 'disposition' || summary.includes('outcome=disposition')) {
      return { channel: 'audit', kind: 'disposition', decisionId }
    }
    if (sourceOutcome === 'audit_incomplete' || summary.includes('outcome=audit_incomplete')) {
      return { channel: 'audit', kind: 'incomplete', decisionId }
    }
    if (sourceOutcome === 'failed' || summary.includes('outcome=failed') || text.includes('<failure kind=')) {
      return { channel: 'audit', kind: 'failure', decisionId }
    }
    return { channel: 'audit', kind: 'advice', decisionId }
  }

  // 2) proactive 通道消息（优先结构化 channel/outcome，再兼容旧 summary/text 前缀）。
  const isProactiveChannel = sourceChannel === 'proactive'
    || summary.startsWith('Advisor patrol')
    || summary.startsWith('Advisor partial review')
    || summary.startsWith('Advisor reviewed')
    || text.startsWith('[Advisor patrol')
    || text.startsWith('[Advisor partial review · proactive check')
    || text.startsWith('[Advisor reviewed · proactive check')
  if (isProactiveChannel) {
    if (sourceOutcome === 'failed' || summary.startsWith('Advisor patrol failed') || text.startsWith('[Advisor patrol failed')) {
      return { channel: 'proactive', kind: 'failure', decisionId }
    }
    if (sourceOutcome === 'partial' || summary.startsWith('Advisor partial review') || text.startsWith('[Advisor partial review · proactive check')) {
      return { channel: 'proactive', kind: 'partial', decisionId }
    }
    return { channel: 'proactive', kind: 'advice', decisionId }
  }

  // 3) finalReview 通道消息：`<failure kind=` 或 `outcome=failed` 绝不能计成 delivered。
  if (sourceOutcome === 'failed' || summary.includes('outcome=failed') || text.includes('<failure kind=')) {
    return { channel: 'finalReview', kind: 'failure', decisionId }
  }
  if (sourceOutcome === 'partial' || summary.includes('outcome=partial') || text.includes('[Partial review:')) {
    return { channel: 'finalReview', kind: 'partial', decisionId }
  }
  if (sourceChannel === 'finalReview' || sourceOutcome === 'advice' || summary.startsWith('Advisor review (') || text.startsWith('<advisor-review>')) {
    return { channel: 'finalReview', kind: 'advice', decisionId }
  }
  return undefined
}

/**
 * 解析诊断日志文本。
 * @param {string} diagText 诊断日志内容。
 * @returns {{tag: string, data: object}[]} 解析出的条目。
 */
export function parseDiagLines(diagText) {
  if (typeof diagText !== 'string' || diagText.trim() === '') return []
  const entries = []
  for (const rawLine of diagText.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '') continue
    const match = /^\S+\s+(\S+)\s+(\{.*\})$/.exec(line)
    if (!match) continue
    try {
      const data = JSON.parse(match[2])
      if (data !== null && typeof data === 'object') {
        entries.push({ tag: match[1], data })
      }
    } catch { /* 忽略半行/坏行 */ }
  }
  return entries
}

function emptyChannel(kind = 'tool') {
  if (kind === 'audit') {
    return {
      initiated: 0,
      contractDropped: 0,
      gateBlocked: 0,
      failed: 0,
      delivered: 0,
      incomplete: 0,
      unresolved: 0,
      unmatchedOutcomes: 0,
      dispositions: 0,
      failureNotices: 0,
    }
  }
  if (kind === 'review') {
    return {
      initiated: 0,
      contractDropped: 0,
      gateBlocked: 0,
      failed: 0,
      delivered: 0,
      partial: 0,
      noConcerns: 0,
      gated: 0,
      unresolved: 0,
      unmatchedOutcomes: 0,
      failureNotices: 0,
      failureNoticesMerged: 0,
    }
  }
  return {
    initiated: 0,
    contractDropped: 0,
    gateBlocked: 0,
    failed: 0,
    delivered: 0,
    partial: 0,
    unresolved: 0,
    unmatchedOutcomes: 0,
  }
}

/**
 * 真守恒对账：不再用 `Math.max` 向上垫平 `initiated` 来伪造守恒。
 * - 发起多于结局 → 差额进 `unresolved`（已发起但未观测到终态）；
 * - 结局多于发起 → 差额进 `unmatchedOutcomes`（如缺 `*:start` 日志）；
 * 严格满足 `initiated + unmatchedOutcomes === outcomeSum + unresolved`。
 * @param {object} ch 单通道桶。
 * @param {number} outcomeSum 该通道互斥终态之和。
 */
function reconcileChannel(ch, outcomeSum) {
  if (ch.initiated >= outcomeSum) {
    ch.unresolved = ch.initiated - outcomeSum
    ch.unmatchedOutcomes = 0
  } else {
    ch.unresolved = 0
    ch.unmatchedOutcomes = outcomeSum - ch.initiated
  }
}

function mergeUsage(acc, usage) {
  if (usage === null || typeof usage !== 'object') return acc
  return {
    inputTokens: (acc?.inputTokens ?? 0) + (usage.inputTokens ?? 0),
    outputTokens: (acc?.outputTokens ?? 0) + (usage.outputTokens ?? 0),
    totalTokens: (acc?.totalTokens ?? 0) + (usage.totalTokens ?? 0),
    reasoningTokens: (acc?.reasoningTokens ?? 0) + (usage.reasoningTokens ?? 0),
    cacheReadTokens: (acc?.cacheReadTokens ?? 0) + (usage.cacheReadTokens ?? 0),
    cacheWriteTokens: (acc?.cacheWriteTokens ?? 0) + (usage.cacheWriteTokens ?? 0),
  }
}

/**
 * 从会话事件流与本次诊断日志提取正交顾问计数与用量。
 * @param {object[]} notifications 通知帧。
 * @param {string} sessionId 会话 id。
 * @param {string} [diagText] 本次运行的诊断日志文本。
 * @returns {object} 顾问统计。
 */
export function advisorOutcome(notifications, sessionId, diagText = '') {
  const callIds = new Set()
  const seenToolResults = new Set()
  const seenNoticeIds = new Set()
  const tool = emptyChannel('tool')
  const proactive = emptyChannel('review')
  const finalReview = emptyChannel('review')
  const audit = emptyChannel('audit')

  let toolResults = 0
  let status
  let verdict
  let usage
  let proactiveNoticeCount = 0
  let proactiveNoticePartial = 0
  let proactiveFailureNoticeCount = 0
  let finalReviewNoticeCount = 0
  let finalReviewNoticePartial = 0
  let finalReviewFailureNoticeCount = 0
  let auditNoticeDelivered = 0
  let auditNoticeIncomplete = 0
  let auditNoticeFailure = 0
  let auditNoticeDisposition = 0

  for (const frame of notifications ?? []) {
    if (frame.method !== 'session.event' || frame.params?.sessionId !== sessionId) continue
    const event = frame.params.event
    if (event.type === 'tool/call') {
      const unwrapped = unwrapToolCall(event.data?.name, event.data?.arguments)
      if (unwrapped.name === 'consult_advisor' && typeof event.data?.callId === 'string' && !callIds.has(event.data.callId)) {
        callIds.add(event.data.callId)
        tool.initiated += 1
      }
      continue
    }
    if (event.type === 'tool/result') {
      const callId = event.data?.message?.source?.callId
      if (typeof callId !== 'string' || !callIds.has(callId) || seenToolResults.has(callId)) continue
      seenToolResults.add(callId)
      toolResults += 1
      const text = (event.data?.message?.content ?? []).map(b => b.text ?? '').join('')
      if (text.startsWith('[advisor')) {
        tool.delivered += 1
        if (text.includes('[Partial review:')) tool.partial += 1
        status ??= 'ok'
        continue
      }
      let parsedJson = false
      try {
        const parsed = JSON.parse(text)
        if (typeof parsed?.status === 'string') {
          parsedJson = true
          status ??= parsed.status
          if (parsed.status === 'ok') {
            tool.delivered += 1
            if (parsed.partial === true) tool.partial += 1
            verdict ??= parsed.verdict
            usage = mergeUsage(usage, parsed.usage)
          } else {
            tool[classifyFailure(parsed.status, parsed.reason, parsed.failureKind)] += 1
          }
        }
      } catch { /* 下面按 renderResult 失败散文再解析 */ }
      if (!parsedJson) {
        const prose = parseToolFailureProse(text)
        if (prose !== undefined) {
          status ??= prose.status ?? 'failed'
          tool[classifyFailure(prose.status, prose.reason, prose.kind)] += 1
        } else {
          tool.failed += 1
        }
      }
      continue
    }
    if (event.type === 'user/message' && event.data?.source?.kind === 'plugin:consult-advisor') {
      const classified = classifyAdvisorNotice(event)
      if (classified === undefined) continue
      if (classified.decisionId !== '' && classified.kind !== 'disposition') {
        const key = `${classified.channel}:${classified.kind}:${classified.decisionId}`
        if (seenNoticeIds.has(key)) continue
        seenNoticeIds.add(key)
      }
      if (classified.channel === 'finalReview') {
        if (classified.kind === 'failure') finalReviewFailureNoticeCount += 1
        else {
          finalReviewNoticeCount += 1
          if (classified.kind === 'partial') finalReviewNoticePartial += 1
        }
      } else if (classified.channel === 'proactive') {
        if (classified.kind === 'failure') proactiveFailureNoticeCount += 1
        else {
          proactiveNoticeCount += 1
          if (classified.kind === 'partial') proactiveNoticePartial += 1
        }
      } else if (classified.channel === 'audit') {
        if (classified.kind === 'advice') auditNoticeDelivered += 1
        else if (classified.kind === 'incomplete') auditNoticeIncomplete += 1
        else if (classified.kind === 'failure') auditNoticeFailure += 1
        else if (classified.kind === 'disposition') auditNoticeDisposition += 1
      }
    }
  }

  let proactiveDiagDelivered = 0
  let finalReviewDiagDelivered = 0
  let auditDiagDelivered = 0
  let auditDiagDispositions = 0
  const blockedProactiveSteps = new Set()
  const blockedFinalTurns = new Set()
  const toolRouteFailures = []
  let diagBudgetBlocked = 0

  for (const { tag, data } of parseDiagLines(diagText)) {
    if (typeof data.sessionId === 'string' && data.sessionId !== '' && data.sessionId !== sessionId) continue
    if (tag === 'usage' && data.usage !== undefined) {
      usage = mergeUsage(usage, data.usage)
      verdict ??= data.verdict
    } else if (tag === 'route_failure') {
      toolRouteFailures.push(data)
    } else if (tag === 'proactive:start') {
      proactive.initiated += 1
    } else if (tag === 'proactive:blocked') {
      if (data.step !== undefined) blockedProactiveSteps.add(data.step)
      proactive[classifyFailure(data.status, data.reason, data.failureKind)] += 1
    } else if (tag === 'proactive:failed' || tag === 'proactive:superseded') {
      proactive[classifyFailure(data.status, data.reason, data.failureKind)] += 1
    } else if (tag === 'proactive:invalid') {
      proactive.failed += 1
    } else if (tag === 'proactive:failure-notice-merged') {
      proactive.failureNoticesMerged += 1
    } else if (tag === 'proactive:outcome') {
      if (data.outcome === 'advice') proactiveDiagDelivered += 1
      else if (data.outcome === 'partial') {
        proactiveDiagDelivered += 1
        proactive.partial += 1
      } else if (data.outcome === 'no_concerns') proactive.noConcerns += 1
      else if (data.outcome === 'gated') proactive.gated += 1
      usage = mergeUsage(usage, data.usage)
    } else if (tag === 'final-review:start') {
      finalReview.initiated += 1
    } else if (tag === 'final-review:blocked') {
      if (data.turn !== undefined) blockedFinalTurns.add(data.turn)
      finalReview[classifyFailure(data.status, data.reason, data.failureKind)] += 1
    } else if (tag === 'final-review:failed' || tag === 'final-review:superseded') {
      finalReview[classifyFailure(data.status, data.reason, data.failureKind)] += 1
    } else if (tag === 'final-review:invalid') {
      finalReview.failed += 1
    } else if (tag === 'final-review:failure-notice-merged') {
      finalReview.failureNoticesMerged += 1
    } else if (tag === 'final-review:outcome') {
      if (data.outcome === 'advice') finalReviewDiagDelivered += 1
      else if (data.outcome === 'partial') {
        finalReviewDiagDelivered += 1
        finalReview.partial += 1
      } else if (data.outcome === 'no_concerns') finalReview.noConcerns += 1
      else if (data.outcome === 'gated') finalReview.gated += 1
      usage = mergeUsage(usage, data.usage)
    } else if (tag === 'audit:start') {
      audit.initiated += 1
    } else if (tag === 'audit:delivered') {
      auditDiagDelivered += 1
    } else if (tag === 'audit:disposition') {
      auditDiagDispositions += 1
    } else if (tag === 'audit:finished') {
      const terminal = data.terminal
      if (terminal === 'insufficient_evidence' || terminal === 'unstructured_output') audit.incomplete += 1
      else if (terminal !== 'delivered' && terminal !== 'resolved' && terminal !== 'unresolved') {
        audit[classifyFailure(terminal, data.reason)] += 1
      }
    } else if (tag === 'budget:blocked') {
      if (data.step !== undefined && !blockedProactiveSteps.has(data.step)) {
        blockedProactiveSteps.add(data.step)
        proactive.gateBlocked += 1
      } else if (data.turn !== undefined && !blockedFinalTurns.has(data.turn)) {
        blockedFinalTurns.add(data.turn)
        finalReview.gateBlocked += 1
      } else {
        diagBudgetBlocked += 1
      }
    }
  }

  // 若工具在流中断前只有 route_failure 诊断而未落出 tool/result，则用诊断补齐失败分类（有 result 时绝不重复计）。
  if (toolResults === 0 && toolRouteFailures.length > 0) {
    for (const f of toolRouteFailures) {
      tool[classifyFailure(f.status, f.reason, f.failureKind)] += 1
    }
  }
  if (toolResults === 0 && diagBudgetBlocked > 0 && tool.gateBlocked === 0) {
    tool.gateBlocked += diagBudgetBlocked
  }
  reconcileChannel(tool, tool.delivered + tool.contractDropped + tool.gateBlocked + tool.failed)

  proactive.delivered = Math.max(proactiveNoticeCount, proactiveDiagDelivered)
  proactive.partial = Math.max(proactive.partial, proactiveNoticePartial)
  proactive.failureNotices = proactiveFailureNoticeCount
  reconcileChannel(
    proactive,
    proactive.delivered + proactive.noConcerns + proactive.gated + proactive.contractDropped + proactive.gateBlocked + proactive.failed,
  )

  finalReview.delivered = Math.max(finalReviewNoticeCount, finalReviewDiagDelivered)
  finalReview.partial = Math.max(finalReview.partial, finalReviewNoticePartial)
  finalReview.failureNotices = finalReviewFailureNoticeCount
  reconcileChannel(
    finalReview,
    finalReview.delivered + finalReview.noConcerns + finalReview.gated + finalReview.contractDropped + finalReview.gateBlocked + finalReview.failed,
  )

  audit.delivered = Math.max(auditNoticeDelivered, auditDiagDelivered)
  audit.incomplete = Math.max(audit.incomplete, auditNoticeIncomplete)
  audit.dispositions = Math.max(auditNoticeDisposition, auditDiagDispositions)
  audit.failureNotices = auditNoticeFailure
  reconcileChannel(
    audit,
    audit.delivered + audit.incomplete + audit.contractDropped + audit.gateBlocked + audit.failed,
  )

  const initiated = tool.initiated + proactive.initiated + finalReview.initiated + audit.initiated
  const contractDropped = tool.contractDropped + proactive.contractDropped + finalReview.contractDropped + audit.contractDropped
  const gateBlocked = tool.gateBlocked + proactive.gateBlocked + finalReview.gateBlocked + audit.gateBlocked
  const failed = tool.failed + proactive.failed + finalReview.failed + audit.failed
  const delivered = tool.delivered + proactive.delivered + finalReview.delivered + audit.delivered
  const partial = tool.partial + proactive.partial + finalReview.partial
  const noConcerns = proactive.noConcerns + finalReview.noConcerns
  const gated = proactive.gated + finalReview.gated
  const unresolved = tool.unresolved + proactive.unresolved + finalReview.unresolved + audit.unresolved
  const unmatchedOutcomes = tool.unmatchedOutcomes + proactive.unmatchedOutcomes + finalReview.unmatchedOutcomes + audit.unmatchedOutcomes
  const conservationOk = unresolved === 0 && unmatchedOutcomes === 0
  const failureNotices = proactive.failureNotices + finalReview.failureNotices + audit.failureNotices
  const failureNoticesMerged = proactive.failureNoticesMerged + finalReview.failureNoticesMerged

  if (status === undefined) {
    if (delivered > 0 || noConcerns > 0) status = 'ok'
    else if (gated > 0) status = 'gated'
    else if (initiated > 0 && contractDropped > 0) status = 'unavailable'
    else if (initiated > 0 && gateBlocked > 0) status = 'blocked'
    else if (initiated > 0 && failed > 0) status = 'failed'
  }

  return {
    calls: initiated,
    results: toolResults,
    initiated,
    contractDropped,
    gateBlocked,
    failed,
    delivered,
    partial,
    noConcerns,
    gated,
    unresolved,
    unmatchedOutcomes,
    conservationOk,
    failureNotices,
    failureNoticesMerged,
    byChannel: { tool, proactive, finalReview, audit },
    status,
    verdict,
    durationMs: undefined,
    usage,
    usageKnown: usage !== undefined,
  }
}

function sumBreakdown(list) {
  const out = {
    initiated: 0,
    contractDropped: 0,
    gateBlocked: 0,
    failed: 0,
    delivered: 0,
    partial: 0,
    noConcerns: 0,
    gated: 0,
    failureNotices: 0,
    failureNoticesMerged: 0,
  }
  for (const r of list) {
    const a = r.advisor ?? {}
    out.initiated += a.initiated ?? a.calls ?? 0
    out.contractDropped += a.contractDropped ?? 0
    out.gateBlocked += a.gateBlocked ?? 0
    out.failed += a.failed ?? 0
    out.delivered += a.delivered ?? 0
    out.partial += a.partial ?? 0
    out.noConcerns += a.noConcerns ?? 0
    out.gated += a.gated ?? 0
    out.failureNotices += a.failureNotices ?? 0
    out.failureNoticesMerged += a.failureNoticesMerged ?? 0
  }
  return out
}

function hasPricedCost(record) {
  return typeof record?.costCny === 'number' && Number.isFinite(record.costCny)
}

/**
 * 计算单次运行的**含顾问总成本（CNY）**。
 * 只要该次运行发起过顾问调用，就必须具备已知的 `advisorCostCny`，绝不把订阅配额/无价顾问当成 0 元。
 * @param {object} record 单条运行记录。
 * @returns {number|undefined} 含顾问总成本；缺主模型价或顾问价时返回 undefined。
 */
function totalCostOfRecord(record) {
  if (!hasPricedCost(record)) return undefined
  const calls = record?.advisor?.initiated ?? record?.advisor?.calls ?? 0
  if (calls <= 0) return record.costCny
  if (typeof record?.advisorCostCny === 'number' && Number.isFinite(record.advisorCostCny) && record.advisorCostCny >= 0) {
    return record.costCny + record.advisorCostCny
  }
  return undefined
}

/**
 * 从会话事件流判定真实结束原因：错误、中止或超限结束绝不能算正常 `turn_end`。
 * @param {object[]} notifications 通知帧。
 * @param {string} sessionId 会话 id。
 * @param {string|null} [initError=null] 启动/请求期异常。
 * @returns {{turnEnded: boolean, endedReason: string, endedNormally: boolean}} 结束状态与原因。
 */
export function classifyTurnEnd(notifications, sessionId, initError = null) {
  let turnEndEvent
  let sawErrorEvent = false
  let sawAbortEvent = false
  for (const frame of notifications ?? []) {
    if (frame.method !== 'session.event' || frame.params?.sessionId !== sessionId) continue
    const event = frame.params?.event
    if (event?.type === 'turn/end') turnEndEvent = event
    else if (event?.type === 'turn/error' || event?.type === 'error') sawErrorEvent = true
    else if (event?.type === 'turn/aborted' || event?.type === 'turn/cancelled') sawAbortEvent = true
  }
  if (turnEndEvent === undefined) {
    if (initError) return { turnEnded: false, endedReason: 'init_error', endedNormally: false }
    if (sawAbortEvent) return { turnEnded: false, endedReason: 'turn_aborted', endedNormally: false }
    if (sawErrorEvent) return { turnEnded: false, endedReason: 'turn_error', endedNormally: false }
    return { turnEnded: false, endedReason: 'budget_timeout', endedNormally: false }
  }
  const data = turnEndEvent.data ?? {}
  const rawReason = String(data.reason ?? data.stopReason ?? data.finishReason ?? data.status ?? '').toLowerCase()
  if (data.aborted === true || data.cancelled === true || rawReason === 'aborted' || rawReason === 'cancelled' || rawReason === 'canceled' || sawAbortEvent) {
    return { turnEnded: true, endedReason: 'turn_aborted', endedNormally: false }
  }
  if (data.error !== undefined && data.error !== null && data.error !== false) {
    return { turnEnded: true, endedReason: 'turn_error', endedNormally: false }
  }
  if (rawReason === 'error' || rawReason === 'failed' || sawErrorEvent) {
    return { turnEnded: true, endedReason: 'turn_error', endedNormally: false }
  }
  if (rawReason === 'max_steps' || rawReason === 'step_limit' || rawReason === 'budget_timeout' || rawReason === 'timeout' || data.truncated === true) {
    return { turnEnded: true, endedReason: rawReason || 'truncated', endedNormally: false }
  }
  if (initError) return { turnEnded: true, endedReason: 'init_error', endedNormally: false }
  return { turnEnded: true, endedReason: 'turn_end', endedNormally: true }
}

/**
 * 解析运行结束原因：旧记录缺少 `endedReason` 且无明确证据时标 `unknown`，绝不臆断为 `budget_timeout`。
 * @param {object} record 单条运行记录。
 * @returns {string} 结束原因。
 */
function resolveEndedReason(record) {
  if (typeof record?.endedReason === 'string' && record.endedReason !== '') return record.endedReason
  if (record?.turnEnded === true) return 'turn_end'
  if (record?.initError) return 'init_error'
  return 'unknown'
}

/**
 * 含缓存写入（cacheWrite）的四桶计价纯函数。
 * 当 `cacheWriteTokens > 0` 但价目表缺少 `cacheWrite` 单价时返回 `undefined`（失败关闭，绝不静默低估成本）。
 * @param {object|null|undefined} usage 四桶用量。
 * @param {object|null|undefined} band 单价档（CNY / 百万 token）。
 * @returns {number|undefined} 估算成本（CNY）。
 */
export function priceCostWithCacheWrite(usage, band) {
  if (usage === null || usage === undefined || band === null || band === undefined) return undefined
  const miss = usage.uncachedInputTokens ?? 0
  const hit = usage.cacheReadTokens ?? 0
  const write = usage.cacheWriteTokens ?? 0
  const out = usage.outputTokens ?? 0
  if (![miss, hit, write, out].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)) return undefined
  if (![band.input, band.cacheHit, band.output].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)) return undefined
  if (write > 0) {
    if (typeof band.cacheWrite !== 'number' || !Number.isFinite(band.cacheWrite) || band.cacheWrite < 0) return undefined
  }
  const writeRate = write > 0 ? band.cacheWrite : 0
  return (miss * band.input + hit * band.cacheHit + write * writeRate + out * band.output) / 1e6
}

/**
 * 精确双侧 McNemar 二项检验 p 值（用于独立题级配对检验，避免将同题重复运行误作独立样本）。
 * @param {number} b 基线错→目标对（W→R）的独立题数。
 * @param {number} c 基线对→目标错（R→W）的独立题数。
 * @returns {number} 双侧精确 p 值（[0, 1]）。
 */
export function exactMcNemarTwoSidedP(b, c) {
  if (!Number.isInteger(b) || !Number.isInteger(c) || b < 0 || c < 0) return NaN
  const n = b + c
  if (n === 0) return 1
  const k = Math.min(b, c)
  // 用递推系数 C(n, i) * 0.5^n 避免阶乘溢出，先取 log 空间防止 n 较大时下溢。
  let logFactN = 0
  const logFact = new Float64Array(n + 1)
  for (let i = 1; i <= n; i += 1) {
    logFactN += Math.log(i)
    logFact[i] = logFactN
  }
  const logHalfN = n * Math.log(0.5)
  let tail = 0
  for (let i = 0; i <= k; i += 1) {
    tail += Math.exp(logFact[n] - logFact[i] - logFact[n - i] + logHalfN)
  }
  return Math.min(1, Math.max(0, 2 * tail))
}

/**
 * 计算两臂之间的方向性翻转拆解、净纠错率（NER）与独立题级首轮精确 McNemar 检验。
 * - 运行级配对按 `(task, rep)` 对齐，统计 `W→R`（fixed）与 `R→W`（regressed，过纠致害）；
 * - 题级检验仅取每题首次运行（`rep === 1`），绝不把同题多次重复混作独立样本。
 * @param {object[]} records 全量记录。
 * @param {string} targetArm 实验臂（如 `flash-advisor`）。
 * @param {string} baseArm 对照臂（如 `flash` / `flash-plus` / `flash-advisor-random`）。
 * @returns {object|undefined} 方向性对比结果；无对齐样本时返回 undefined。
 */
export function computeDirectionalComparison(records, targetArm, baseArm) {
  const byKey = (arm) => {
    const map = new Map()
    for (const row of records) {
      if (row.arm !== arm) continue
      const key = `${row.task}::${row.rep ?? 1}`
      if (!map.has(key)) map.set(key, row)
    }
    return map
  }
  const targetMap = byKey(targetArm)
  const baseMap = byKey(baseArm)

  let bothPass = 0
  let bothFail = 0
  let fixed = 0
  let regressed = 0
  for (const [key, tRow] of targetMap.entries()) {
    const bRow = baseMap.get(key)
    if (bRow === undefined) continue
    const tPass = tRow.grade?.passed === true
    const bPass = bRow.grade?.passed === true
    if (bPass && tPass) bothPass += 1
    else if (!bPass && !tPass) bothFail += 1
    else if (!bPass && tPass) fixed += 1
    else regressed += 1
  }
  const nPaired = bothPass + bothFail + fixed + regressed
  if (nPaired === 0) return undefined

  // 独立题级首轮配对（rep === 1）做精确双侧 McNemar 检验。
  const firstByTask = (arm) => {
    const map = new Map()
    for (const row of records) {
      if (row.arm !== arm || (row.rep ?? 1) !== 1) continue
      if (!map.has(row.task)) map.set(row.task, row)
    }
    return map
  }
  const tFirst = firstByTask(targetArm)
  const bFirst = firstByTask(baseArm)
  let taskFixed = 0
  let taskRegressed = 0
  let nTasks = 0
  for (const [task, tRow] of tFirst.entries()) {
    const bRow = bFirst.get(task)
    if (bRow === undefined) continue
    nTasks += 1
    const tPass = tRow.grade?.passed === true
    const bPass = bRow.grade?.passed === true
    if (!bPass && tPass) taskFixed += 1
    else if (bPass && !tPass) taskRegressed += 1
  }

  return {
    nPaired,
    bothPass,
    bothFail,
    fixed,
    regressed,
    netErrorReduction: (fixed - regressed) / nPaired,
    overcorrectionRate: (bothPass + regressed) > 0 ? regressed / (bothPass + regressed) : undefined,
    overcorrectionOverall: regressed / nPaired,
    recoveryRate: (bothFail + fixed) > 0 ? fixed / (bothFail + fixed) : undefined,
    taskFirstRunMcNemar: nTasks > 0 ? {
      nTasks,
      fixed: taskFixed,
      regressed: taskRegressed,
      pValue: exactMcNemarTwoSidedP(taskFixed, taskRegressed),
    } : undefined,
  }
}

/**
 * 计算单臂的「每成功题含顾问总成本」：失败与返工成本全部计入分子，缺价时失败关闭返回 undefined。
 * @param {object[]} records 全量记录。
 * @param {string} arm 臂 id。
 * @returns {object|undefined} 每成功题成本统计。
 */
export function computeCostPerSuccess(records, arm) {
  const list = records.filter(r => r.arm === arm)
  if (list.length === 0) return undefined
  const passedRuns = list.filter(r => r.grade?.passed === true).length
  const costs = list.map(totalCostOfRecord)
  const missingCostRuns = costs.filter(c => c === undefined).length
  const totalCostCny = missingCostRuns === 0 ? costs.reduce((s, c) => s + c, 0) : undefined
  const costPerSuccessCny = missingCostRuns > 0
    ? undefined
    : (passedRuns === 0 ? null : totalCostCny / passedRuns)
  return {
    totalRuns: list.length,
    passedRuns,
    missingCostRuns,
    totalCostCny,
    costPerSuccessCny,
  }
}

/**
 * 计算单臂时延分位数（p50 / p95 / mean）与超时率。
 * @param {object[]} records 全量记录。
 * @param {string} arm 臂 id。
 * @returns {object|undefined} 时延统计。
 */
export function computeLatencyQuantiles(records, arm) {
  const list = records.filter(r => r.arm === arm)
  if (list.length === 0) return undefined
  const durations = list
    .map(r => r.durationMs)
    .filter(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b)
  const quantile = (q) => {
    if (durations.length === 0) return undefined
    const idx = Math.min(durations.length - 1, Math.max(0, Math.ceil(q * durations.length) - 1))
    return durations[idx]
  }
  const timeouts = list.filter(r => {
    const reason = resolveEndedReason(r)
    return reason === 'budget_timeout' || reason === 'timeout'
  }).length
  return {
    n: list.length,
    meanMs: durations.length > 0 ? Math.round(durations.reduce((s, d) => s + d, 0) / durations.length) : undefined,
    p50Ms: quantile(0.5),
    p95Ms: quantile(0.95),
    timeoutRate: timeouts / list.length,
  }
}

/**
 * 按同任务分布对齐比较两臂的**单次运行含顾问总成本均值**。
 * 校验：两臂非空、样本量 n 相等、各任务运行数对齐、且全部运行的主模型与顾问成本均已知。
 * 任一条件不满足时返回 `undefined` 并给出原因，杜绝误导性节省率。
 * @param {object[]} records 全量记录。
 * @param {string} targetArm 实验臂。
 * @param {string} baseArm 基线臂（strong）。
 * @returns {{savingRate: number|undefined, costRatio: number|undefined, meanTarget?: number, meanBase?: number, n?: number, reason?: string}}
 */
function compareArmTotalCostMean(records, targetArm, baseArm) {
  const target = records.filter(r => r.arm === targetArm)
  const base = records.filter(r => r.arm === baseArm)
  if (target.length === 0 || base.length === 0) {
    return { savingRate: undefined, costRatio: undefined, reason: 'missing_arm' }
  }
  if (target.length !== base.length) {
    return { savingRate: undefined, costRatio: undefined, reason: 'unequal_sample_size' }
  }
  const taskCounts = list => {
    const map = new Map()
    for (const row of list) map.set(row.task, (map.get(row.task) ?? 0) + 1)
    return map
  }
  const tMap = taskCounts(target)
  const bMap = taskCounts(base)
  if (tMap.size !== bMap.size || [...tMap.entries()].some(([task, count]) => bMap.get(task) !== count)) {
    return { savingRate: undefined, costRatio: undefined, reason: 'task_set_mismatch' }
  }
  const tCosts = target.map(totalCostOfRecord)
  const bCosts = base.map(totalCostOfRecord)
  if (tCosts.some(c => c === undefined) || bCosts.some(c => c === undefined)) {
    return { savingRate: undefined, costRatio: undefined, reason: 'missing_main_or_advisor_cost' }
  }
  const meanTarget = tCosts.reduce((sum, c) => sum + c, 0) / target.length
  const meanBase = bCosts.reduce((sum, c) => sum + c, 0) / base.length
  if (!(meanBase > 0)) {
    return { savingRate: undefined, costRatio: undefined, reason: 'zero_base_cost' }
  }
  return {
    savingRate: 1 - meanTarget / meanBase,
    costRatio: meanTarget / meanBase,
    meanTarget,
    meanBase,
    n: target.length,
  }
}

/**
 * 汇总四臂成本、缺价覆盖率、结束原因与四分类顾问口径。
 * @param {object[]} records 记录列表。
 * @returns {object} 汇总结果。
 */
export function summarize(records) {
  const rows = []
  for (const record of records) {
    const adv = record.advisor ?? {}
    const endedReason = resolveEndedReason(record)
    rows.push({
      task: record.task,
      arm: record.arm,
      rep: record.rep ?? 1,
      model: record.model,
      pass: record.grade.passed,
      endedReason,
      advisorCalls: adv.initiated ?? adv.calls ?? 0,
      advisorDelivered: adv.delivered ?? 0,
      advisorGated: adv.gated ?? 0,
      contractDropped: adv.contractDropped ?? 0,
      gateBlocked: adv.gateBlocked ?? 0,
      advisorFailed: adv.failed ?? 0,
      noConcerns: adv.noConcerns ?? 0,
      calls: record.usage?.calls ?? 0,
      uncachedIn: record.usage?.uncachedInputTokens ?? 0,
      cacheRead: record.usage?.cacheReadTokens ?? 0,
      output: record.usage?.outputTokens ?? 0,
      total: record.usage?.totalTokens ?? 0,
      costCny: hasPricedCost(record) ? record.costCny : null,
      advisorTokens: adv.usage?.totalTokens ?? null,
      seconds: Math.round((record.durationMs ?? 0) / 1000),
    })
  }
  const costOf = (arm) => {
    const list = records.filter(r => r.arm === arm)
    if (list.length === 0) return undefined
    const priced = list.filter(hasPricedCost)
    if (priced.length === 0) return undefined
    return priced.reduce((s, r) => s + r.costCny, 0)
  }
  const priceCoverageOf = (arm) => {
    const list = records.filter(r => r.arm === arm)
    if (list.length === 0) return undefined
    const priced = list.filter(hasPricedCost).length
    return { priced, missing: list.length - priced, total: list.length }
  }
  const tokensOf = (arm) => {
    const list = records.filter(r => r.arm === arm)
    if (list.length === 0) return undefined
    return list.reduce((s, r) => s + (r.usage?.totalTokens ?? 0), 0)
  }
  const advisorTokensOf = (arm) => {
    const list = records.filter(r => r.arm === arm)
    if (list.length === 0) return undefined
    const known = list.filter(r => typeof r.advisor?.usage?.totalTokens === 'number')
    return known.length === 0 ? undefined : known.reduce((s, r) => s + r.advisor.usage.totalTokens, 0)
  }
  const passRate = (arm) => {
    const list = records.filter(r => r.arm === arm)
    return list.length === 0 ? undefined : list.filter(r => r.grade.passed).length / list.length
  }
  const advisorCallsOf = (arm) => records.filter(r => r.arm === arm)
    .reduce((s, r) => s + (r.advisor?.initiated ?? r.advisor?.calls ?? 0), 0)
  const truncatedOf = (arm) => records.filter(r => r.arm === arm && r.grade?.truncated === true).length
  const endedReasonsOf = (arm) => {
    const counts = {}
    for (const r of records.filter(row => row.arm === arm)) {
      const reason = resolveEndedReason(r)
      counts[reason] = (counts[reason] ?? 0) + 1
    }
    return counts
  }

  const byTask = {}
  for (const task of [...new Set(records.map(r => r.task))]) {
    const entry = {}
    for (const arm of ARM_ORDER) {
      const list = records.filter(r => r.task === task && r.arm === arm)
      if (list.length === 0) continue
      const breakdown = sumBreakdown(list)
      const priced = list.filter(hasPricedCost)
      entry[arm] = {
        n: list.length,
        passRate: list.filter(r => r.grade.passed).length / list.length,
        costCny: priced.length === 0 ? null : priced.reduce((s, r) => s + r.costCny, 0),
        missingPriceRuns: list.length - priced.length,
        tokens: list.reduce((s, r) => s + (r.usage?.totalTokens ?? 0), 0),
        advisorTokens: list.reduce((s, r) => s + (r.advisor?.usage?.totalTokens ?? 0), 0),
        advisorCalls: breakdown.initiated,
        advisor: breakdown,
        meanSeconds: Math.round(list.reduce((s, r) => s + (r.durationMs ?? 0), 0) / list.length / 1000),
      }
    }
    byTask[task] = entry
  }

  const flashCost = costOf('flash')
  const flashPlusCost = costOf('flash-plus')
  const advisorCost = costOf('flash-advisor')
  const advisorRandomCost = costOf('flash-advisor-random')
  const proactiveCost = costOf('flash-proactive')
  const strongCost = costOf('strong')
  const flashTokens = tokensOf('flash')
  const flashPlusTokens = tokensOf('flash-plus')
  const advisorTokens = tokensOf('flash-advisor')
  const advisorRandomTokens = tokensOf('flash-advisor-random')
  const proactiveTokens = tokensOf('flash-proactive')
  const strongTokens = tokensOf('strong')

  const flashCov = priceCoverageOf('flash')
  const flashPlusCov = priceCoverageOf('flash-plus')
  const advisorCov = priceCoverageOf('flash-advisor')
  const advisorRandomCov = priceCoverageOf('flash-advisor-random')
  const proactiveCov = priceCoverageOf('flash-proactive')
  const strongCov = priceCoverageOf('strong')

  const advisorVsStrong = compareArmTotalCostMean(records, 'flash-advisor', 'strong')
  const advisorVsFlashPlus = compareArmTotalCostMean(records, 'flash-advisor', 'flash-plus')
  const proactiveVsStrong = compareArmTotalCostMean(records, 'flash-proactive', 'strong')

  return {
    rows,
    byTask,
    verdict: {
      ledgers: {
        mainCost: 'priced_cny_and_tokens',
        advisorPhysical: 'calls_and_tokens',
        advisorQuota: 'absent',
      },
      passRate: {
        flash: passRate('flash'),
        flashPlus: passRate('flash-plus'),
        flashAdvisor: passRate('flash-advisor'),
        flashAdvisorRandom: passRate('flash-advisor-random'),
        flashProactive: passRate('flash-proactive'),
        strong: passRate('strong'),
      },
      costCny: {
        flash: flashCost,
        flashPlus: flashPlusCost,
        flashAdvisor: advisorCost,
        flashAdvisorRandom: advisorRandomCost,
        flashProactive: proactiveCost,
        strong: strongCost,
      },
      priceCoverage: {
        flash: flashCov,
        flashPlus: flashPlusCov,
        flashAdvisor: advisorCov,
        flashAdvisorRandom: advisorRandomCov,
        flashProactive: proactiveCov,
        strong: strongCov,
      },
      tokens: {
        flash: flashTokens,
        flashPlus: flashPlusTokens,
        flashAdvisor: advisorTokens,
        flashAdvisorRandom: advisorRandomTokens,
        flashProactive: proactiveTokens,
        strong: strongTokens,
      },
      mainTokens: {
        flash: flashTokens,
        flashPlus: flashPlusTokens,
        flashAdvisor: advisorTokens,
        flashAdvisorRandom: advisorRandomTokens,
        flashProactive: proactiveTokens,
        strong: strongTokens,
      },
      advisorTokens: {
        flash: advisorTokensOf('flash'),
        flashPlus: advisorTokensOf('flash-plus'),
        flashAdvisor: advisorTokensOf('flash-advisor'),
        flashAdvisorRandom: advisorTokensOf('flash-advisor-random'),
        flashProactive: advisorTokensOf('flash-proactive'),
        strong: advisorTokensOf('strong'),
      },
      savingRateVsStrong: advisorVsStrong.savingRate,
      savingRateVsFlashPlus: advisorVsFlashPlus.savingRate,
      savingRateProactiveVsStrong: proactiveVsStrong.savingRate,
      costRatioAdvisorVsStrong: advisorVsStrong.costRatio,
      costRatioAdvisorVsFlashPlus: advisorVsFlashPlus.costRatio,
      costComparisonStatus: {
        advisorVsStrong: advisorVsStrong.reason ?? 'ok',
        advisorVsFlashPlus: advisorVsFlashPlus.reason ?? 'ok',
        proactiveVsStrong: proactiveVsStrong.reason ?? 'ok',
      },
      directional: {
        advisorVsFlash: computeDirectionalComparison(records, 'flash-advisor', 'flash'),
        advisorVsFlashPlus: computeDirectionalComparison(records, 'flash-advisor', 'flash-plus'),
        advisorVsRandom: computeDirectionalComparison(records, 'flash-advisor', 'flash-advisor-random'),
      },
      costPerSuccess: {
        flash: computeCostPerSuccess(records, 'flash'),
        flashPlus: computeCostPerSuccess(records, 'flash-plus'),
        flashAdvisor: computeCostPerSuccess(records, 'flash-advisor'),
        flashAdvisorRandom: computeCostPerSuccess(records, 'flash-advisor-random'),
        flashProactive: computeCostPerSuccess(records, 'flash-proactive'),
        strong: computeCostPerSuccess(records, 'strong'),
      },
      latency: {
        flash: computeLatencyQuantiles(records, 'flash'),
        flashPlus: computeLatencyQuantiles(records, 'flash-plus'),
        flashAdvisor: computeLatencyQuantiles(records, 'flash-advisor'),
        flashAdvisorRandom: computeLatencyQuantiles(records, 'flash-advisor-random'),
        flashProactive: computeLatencyQuantiles(records, 'flash-proactive'),
        strong: computeLatencyQuantiles(records, 'strong'),
      },
      advisorCalls: {
        flash: advisorCallsOf('flash'),
        flashPlus: advisorCallsOf('flash-plus'),
        flashAdvisor: advisorCallsOf('flash-advisor'),
        flashAdvisorRandom: advisorCallsOf('flash-advisor-random'),
        flashProactive: advisorCallsOf('flash-proactive'),
        strong: advisorCallsOf('strong'),
      },
      advisorBreakdown: {
        flash: sumBreakdown(records.filter(r => r.arm === 'flash')),
        flashPlus: sumBreakdown(records.filter(r => r.arm === 'flash-plus')),
        flashAdvisor: sumBreakdown(records.filter(r => r.arm === 'flash-advisor')),
        flashAdvisorRandom: sumBreakdown(records.filter(r => r.arm === 'flash-advisor-random')),
        flashProactive: sumBreakdown(records.filter(r => r.arm === 'flash-proactive')),
        strong: sumBreakdown(records.filter(r => r.arm === 'strong')),
      },
      truncatedRuns: {
        flash: truncatedOf('flash'),
        flashPlus: truncatedOf('flash-plus'),
        flashAdvisor: truncatedOf('flash-advisor'),
        flashAdvisorRandom: truncatedOf('flash-advisor-random'),
        flashProactive: truncatedOf('flash-proactive'),
        strong: truncatedOf('strong'),
      },
      endedReasons: {
        flash: endedReasonsOf('flash'),
        flashPlus: endedReasonsOf('flash-plus'),
        flashAdvisor: endedReasonsOf('flash-advisor'),
        flashAdvisorRandom: endedReasonsOf('flash-advisor-random'),
        flashProactive: endedReasonsOf('flash-proactive'),
        strong: endedReasonsOf('strong'),
      },
      notes: [
        '双账核算（配额账缺席）：账本 1 为主模型四桶 token 与公开单价 CNY 估算；账本 2 为顾问物理调用次数与 token；顾问走订阅配额时配额消耗百分比账本缺席，绝不把顾问成本当 0 元或用跨模型 token 比代替盈亏线。',
        'savingRateVsStrong 仅在两臂样本量 n 相等、任务分布对齐且主模型与顾问成本均已知时按单次运行总成本均值计算；任一条件缺失即返回 undefined。',
        '同币种盈亏线须满足：(顾问成本 + 额外主模型整合与验证成本) / 同难度主模型单次新增试错边际成本，并与等预算替代臂对比。',
      ],
    },
  }
}
