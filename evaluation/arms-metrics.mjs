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

export const ARM_ORDER = Object.freeze(['flash', 'flash-advisor', 'flash-proactive', 'strong'])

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
 * @param {object} event 会话事件。
 * @returns {{channel: 'finalReview'|'proactive'|'audit', kind: 'advice'|'partial'|'failure'|'incomplete'|'disposition', decisionId: string}|undefined}
 */
function classifyAdvisorNotice(event) {
  const source = event?.data?.source
  if (source?.kind !== 'plugin:consult-advisor') return undefined
  const summary = typeof source.summary === 'string' ? source.summary : ''
  const decisionId = typeof source.decisionId === 'string' ? source.decisionId : ''
  const text = (event.data?.content ?? []).map(b => b.text ?? '').join('').trimStart()

  // 1) audit 通道消息（优先看 summary 机器标记，再看正文）。
  if (summary.includes('outcome=disposition')) {
    return { channel: 'audit', kind: 'disposition', decisionId }
  }
  if (summary.includes('outcome=audit_incomplete')) {
    return { channel: 'audit', kind: 'incomplete', decisionId }
  }
  if (summary.includes('outcome=audit')) {
    return { channel: 'audit', kind: 'advice', decisionId }
  }
  if (summary.includes('outcome=failed') && (text.includes('Independent audit') || text.includes('[audit'))) {
    return { channel: 'audit', kind: 'failure', decisionId }
  }

  // 2) proactive 通道消息（先判失败，再判建议/局部建议）。
  if (summary.startsWith('Advisor patrol failed') || text.startsWith('[Advisor patrol failed')) {
    return { channel: 'proactive', kind: 'failure', decisionId }
  }
  if (summary.startsWith('Advisor partial review') || text.startsWith('[Advisor partial review · proactive check')) {
    return { channel: 'proactive', kind: 'partial', decisionId }
  }
  if (summary.startsWith('Advisor reviewed') || text.startsWith('[Advisor reviewed · proactive check')) {
    return { channel: 'proactive', kind: 'advice', decisionId }
  }

  // 3) finalReview 通道消息：`<failure kind=` 或 `outcome=failed` 绝不能计成 delivered。
  if (summary.includes('outcome=failed') || text.includes('<failure kind=')) {
    return { channel: 'finalReview', kind: 'failure', decisionId }
  }
  if (summary.includes('outcome=partial') || text.includes('[Partial review:')) {
    return { channel: 'finalReview', kind: 'partial', decisionId }
  }
  if (summary.startsWith('Advisor review (') || text.startsWith('<advisor-review>')) {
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
  tool.initiated = Math.max(
    tool.initiated,
    tool.delivered + tool.contractDropped + tool.gateBlocked + tool.failed,
  )

  proactive.delivered = Math.max(proactiveNoticeCount, proactiveDiagDelivered)
  proactive.partial = Math.max(proactive.partial, proactiveNoticePartial)
  proactive.failureNotices = proactiveFailureNoticeCount
  proactive.initiated = Math.max(
    proactive.initiated,
    proactive.delivered + proactive.noConcerns + proactive.gated + proactive.contractDropped + proactive.gateBlocked + proactive.failed,
  )

  finalReview.delivered = Math.max(finalReviewNoticeCount, finalReviewDiagDelivered)
  finalReview.partial = Math.max(finalReview.partial, finalReviewNoticePartial)
  finalReview.failureNotices = finalReviewFailureNoticeCount
  finalReview.initiated = Math.max(
    finalReview.initiated,
    finalReview.delivered + finalReview.noConcerns + finalReview.gated + finalReview.contractDropped + finalReview.gateBlocked + finalReview.failed,
  )

  audit.delivered = Math.max(auditNoticeDelivered, auditDiagDelivered)
  audit.incomplete = Math.max(audit.incomplete, auditNoticeIncomplete)
  audit.dispositions = Math.max(auditNoticeDisposition, auditDiagDispositions)
  audit.failureNotices = auditNoticeFailure
  audit.initiated = Math.max(
    audit.initiated,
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
 * 汇总四臂成本、缺价覆盖率、结束原因与四分类顾问口径。
 * @param {object[]} records 记录列表。
 * @returns {object} 汇总结果。
 */
export function summarize(records) {
  const rows = []
  for (const record of records) {
    const adv = record.advisor ?? {}
    const endedReason = record.endedReason
      ?? (record.turnEnded === true ? 'turn_end' : (record.initError ? 'init_error' : 'budget_timeout'))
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
      const reason = r.endedReason
        ?? (r.turnEnded === true ? 'turn_end' : (r.initError ? 'init_error' : 'budget_timeout'))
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
  const advisorCost = costOf('flash-advisor')
  const proactiveCost = costOf('flash-proactive')
  const strongCost = costOf('strong')
  const flashTokens = tokensOf('flash')
  const advisorTokens = tokensOf('flash-advisor')
  const proactiveTokens = tokensOf('flash-proactive')
  const strongTokens = tokensOf('strong')

  const flashCov = priceCoverageOf('flash')
  const advisorCov = priceCoverageOf('flash-advisor')
  const proactiveCov = priceCoverageOf('flash-proactive')
  const strongCov = priceCoverageOf('strong')

  return {
    rows,
    byTask,
    verdict: {
      passRate: {
        flash: passRate('flash'),
        flashAdvisor: passRate('flash-advisor'),
        flashProactive: passRate('flash-proactive'),
        strong: passRate('strong'),
      },
      costCny: {
        flash: flashCost,
        flashAdvisor: advisorCost,
        flashProactive: proactiveCost,
        strong: strongCost,
      },
      priceCoverage: {
        flash: flashCov,
        flashAdvisor: advisorCov,
        flashProactive: proactiveCov,
        strong: strongCov,
      },
      tokens: {
        flash: flashTokens,
        flashAdvisor: advisorTokens,
        flashProactive: proactiveTokens,
        strong: strongTokens,
      },
      mainTokens: {
        flash: flashTokens,
        flashAdvisor: advisorTokens,
        flashProactive: proactiveTokens,
        strong: strongTokens,
      },
      advisorTokens: {
        flash: advisorTokensOf('flash'),
        flashAdvisor: advisorTokensOf('flash-advisor'),
        flashProactive: advisorTokensOf('flash-proactive'),
        strong: advisorTokensOf('strong'),
      },
      savingRateVsStrong: strongCost !== undefined && advisorCost !== undefined && strongCost > 0
        && strongCov?.missing === 0 && advisorCov?.missing === 0
        ? 1 - advisorCost / strongCost : undefined,
      savingRateProactiveVsStrong: strongCost !== undefined && proactiveCost !== undefined && strongCost > 0
        && strongCov?.missing === 0 && proactiveCov?.missing === 0
        ? 1 - proactiveCost / strongCost : undefined,
      costRatioAdvisorVsStrong: strongCost !== undefined && advisorCost !== undefined && strongCost > 0
        && strongCov?.missing === 0 && advisorCov?.missing === 0
        ? advisorCost / strongCost : undefined,
      advisorCalls: {
        flash: advisorCallsOf('flash'),
        flashAdvisor: advisorCallsOf('flash-advisor'),
        flashProactive: advisorCallsOf('flash-proactive'),
        strong: advisorCallsOf('strong'),
      },
      advisorBreakdown: {
        flash: sumBreakdown(records.filter(r => r.arm === 'flash')),
        flashAdvisor: sumBreakdown(records.filter(r => r.arm === 'flash-advisor')),
        flashProactive: sumBreakdown(records.filter(r => r.arm === 'flash-proactive')),
        strong: sumBreakdown(records.filter(r => r.arm === 'strong')),
      },
      truncatedRuns: {
        flash: truncatedOf('flash'),
        flashAdvisor: truncatedOf('flash-advisor'),
        flashProactive: truncatedOf('flash-proactive'),
        strong: truncatedOf('strong'),
      },
      endedReasons: {
        flash: endedReasonsOf('flash'),
        flashAdvisor: endedReasonsOf('flash-advisor'),
        flashProactive: endedReasonsOf('flash-proactive'),
        strong: endedReasonsOf('strong'),
      },
      notes: [
        '主模型与顾问双账本分开核算：顾问走订阅配额或独立路由时，若无公开单价则费用记为 null/NA 并单列缺价覆盖率，绝不用跨模型 token 比代替盈亏线。',
        '同币种盈亏线须满足：(顾问成本 + 额外主模型整合与验证成本) / 同难度主模型单次新增试错边际成本，并与等预算替代臂对比。',
        '成本仅在 priceCoverage.missing === 0 时汇总同币种对比率；缺失价目表时保留 token 账本并标记价格未知。',
      ],
    },
  }
}
