/**
 * `/advisor ask <provider>/<model> [--effort <level>] <focus>` 单次临时强顾问路由执行模块。
 *
 * 契约不变量：
 *   - 状态零污染：绝不写 `advisorState`、会话投影或全局设置；
 *   - 显式一次性调用：允许当前对话顾问关闭或未配默认模型时点名调用；
 *   - 严守安全与零工具边界：同主模型拒绝、非顶层拒绝、路由契约检查、`focus` 码点上限、
 *     凭据拦截/脱敏、隐私档位、图片闸门、确认预览/改稿、版本守卫、并发与预算预占/结算、
 *     零工具 `tools: []` 单次派发；
 *   - 只读回显：直接返回 `{ kind: 'success'|'error', text }`，绝不调用 `agent.inject()`。
 */

import { advisorRouteBlockReason, lookupRouteCapacity, requestAdvisor } from './advisor-client.js'
import {
  EVIDENCE_REQUEST_HINT,
  buildOutputTruncation,
  parseAdvisorOutput,
  parseEvidenceRequests,
  partialReasonsOf,
} from './advisor-protocol.js'
import { estimateReservationTokens } from './budget.js'
import { REASONING_EFFORT_LEVELS, isNativeTopLevel, isSameModel } from './config.js'
import { resolveEffectiveMaxOutputTokensWithMeta } from './context-budget.js'
import { buildConversation } from './conversation.js'
import { writeDiag } from './diag.js'
import { prepareDispatch } from './dispatch.js'
import { failureText, formatEmptyOutputFailureText, httpStatusOf } from './failure.js'
import { prepareAdvisorOutbound, readSessionSnapshot } from './outbound.js'
import { buildOutputDiagnostics } from './output-integrity.js'
import { scanHighConfidenceSecrets } from './redaction.js'
import { isNoConcerns } from './review.js'
import { isPhaseTimeout, makePhaseSignal } from './runtime.js'
import { parseRouteText } from './session-scope.js'
import { readAgentModelSelection } from './tool-visibility.js'
import { beginTurnGuard } from './turn-guard.js'

const MAX_FOCUS_CODE_POINTS = 2048
const MIN_CONFIGURABLE_FOCUS_CODE_POINTS = 256
const MAX_CONFIGURABLE_FOCUS_CODE_POINTS = 8192
const FOCUS_TOO_LONG_LOG_CAP_PER_TURN = 3
const MAX_FOCUS_LOG_KEYS = 256

const USAGE_FIELDS = Object.freeze([
  'inputTokens',
  'outputTokens',
  'totalTokens',
  'reasoningTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
])

const STATUS_FALLBACK_TEXT = Object.freeze({
  not_applicable: '本轮没有匹配的顾问请求，未发送任何内容。',
  blocked_content: '内容策略拦截，未发送任何内容。',
  not_confirmed: '未获确认，未发送任何内容。',
  busy: '并发已满，未发送任何内容。',
  stale: '确认或等待期间会话/安全设置已变化，本次请求已作废，未采用结果。',
  cancelled: '请求已取消，本轮没有给出意见。',
  timeout: '顾问调用超时，本轮没有给出意见。',
  unavailable: '顾问路由不可用，本轮没有给出意见。',
  truncated: '顾问输出在长度上限处被截断，本轮没有给出意见。',
  invalid_output: '顾问输出为空或无法解析，本轮没有给出意见。',
})

function resolveMaxFocusCodePoints(config) {
  const configured = config?.maxFocusCodePoints
  return Number.isInteger(configured) && configured > 0
    ? Math.min(MAX_CONFIGURABLE_FOCUS_CODE_POINTS, Math.max(MIN_CONFIGURABLE_FOCUS_CODE_POINTS, configured))
    : MAX_FOCUS_CODE_POINTS
}

function countCodePoints(text) {
  let count = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) i += 1
    }
    count += 1
  }
  return count
}

function normalizeEffortOverride(value) {
  if (value === undefined) return { ok: true, value: undefined }
  if (typeof value !== 'string') return { ok: false, error: 'effort must be a string' }
  const lower = value.trim().toLowerCase()
  const normalized = lower === 'none' ? 'off' : lower
  if (!REASONING_EFFORT_LEVELS.includes(normalized)) {
    return {
      ok: false,
      error: `invalid effort "${value}" (expected one of ${REASONING_EFFORT_LEVELS.join(', ')})`,
    }
  }
  return { ok: true, value: normalized }
}

function sanitizeUsage(usage) {
  if (usage === null || typeof usage !== 'object') return undefined
  const out = {}
  for (const field of USAGE_FIELDS) {
    const value = usage[field]
    if (typeof value === 'number' && Number.isFinite(value)) out[field] = value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return ''
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`
}

function formatCoverageLine(coverage) {
  if (coverage === null || coverage === undefined || typeof coverage !== 'object') return ''
  if (coverage.emptyInventory === true) return 'Coverage: no reviewable evidence'
  if (coverage.unknownDenominator === true) {
    return 'Coverage: unknown (earlier session events overflowed the local window)'
  }
  const req = `${coverage.requiredCovered ?? 0}/${coverage.requiredTotal ?? 0} required`
  if (coverage.status === 'complete') return `Coverage: complete (${req})`
  if (coverage.status === 'compacted') {
    const opt = coverage.compactedOptional > 0 ? `, ${coverage.compactedOptional} optional compacted` : ''
    return `Coverage: compacted (${req}${opt})`
  }
  const missing = Array.isArray(coverage.missingRefs) && coverage.missingRefs.length > 0
    ? ` · missing: ${coverage.missingRefs.join(', ')}`
    : ''
  const gaps = Array.isArray(coverage.gaps) && coverage.gaps.length > 0
    ? ` (${coverage.gaps.join(', ')})`
    : ''
  return `Coverage: partial (${req}${missing}${gaps})`
}

function formatInputTruncationLine(inputTruncation) {
  if (inputTruncation === null || inputTruncation === undefined || typeof inputTruncation !== 'object') {
    return 'Input trimmed: request package was cut off at the conversation size limit.'
  }
  const causes = Array.isArray(inputTruncation.causes) ? inputTruncation.causes : []
  const parts = []
  if (causes.includes('edited_clip')) {
    parts.push(`edited payload clipped ${inputTruncation.transcriptBytesBefore ?? 0}B -> ${inputTruncation.transcriptBytesAfter ?? 0}B / budget ${inputTruncation.maxConversationBytes ?? 0}B`)
  } else {
    if (inputTruncation.omittedMessages > 0) parts.push(`${inputTruncation.omittedMessages} earlier message(s) omitted`)
    if (inputTruncation.contentClippedMessages > 0) parts.push(`${inputTruncation.contentClippedMessages} message(s) clipped`)
    if (inputTruncation.argsClippedMessages > 0) parts.push(`${inputTruncation.argsClippedMessages} tool arg(s) clipped`)
    if (inputTruncation.tierDroppedMessages > 0) parts.push(`${inputTruncation.tierDroppedMessages} non-text item(s) omitted by summary tier`)
    if (inputTruncation.imagesDropped > 0) parts.push(`${inputTruncation.imagesDropped} image(s) omitted by image gate`)
    if (inputTruncation.transcriptBytesBefore > 0) {
      const budgetPart = inputTruncation.maxConversationBytes > 0 ? ` / budget ${inputTruncation.maxConversationBytes}B` : ''
      parts.push(`transcript ${inputTruncation.transcriptBytesBefore}B -> ${inputTruncation.transcriptBytesAfter ?? 0}B${budgetPart}`)
    }
  }
  return parts.length > 0
    ? `Input trimmed: ${parts.join('; ')}.`
    : 'Input trimmed: request package was cut off at the conversation size limit.'
}

function formatOutputTruncationLine(outputTruncation) {
  if (outputTruncation === null || outputTruncation === undefined || typeof outputTruncation !== 'object') {
    return 'Output truncated: advisor response was cut off at an output limit.'
  }
  const causes = Array.isArray(outputTruncation.causes) ? outputTruncation.causes : []
  const parts = []
  if (causes.includes('max_tokens')) {
    parts.push(Number.isInteger(outputTruncation.maxOutputTokens) && outputTruncation.maxOutputTokens > 0
      ? `model hit maxOutputTokens (${outputTruncation.maxOutputTokens})`
      : 'model hit max_tokens limit')
  }
  if (causes.includes('collection_limit')) {
    parts.push(Number.isInteger(outputTruncation.maxCollectedChars) && outputTruncation.maxCollectedChars > 0
      ? `stream reached collection cap (${outputTruncation.collectedChars ?? outputTruncation.maxCollectedChars}/${outputTruncation.maxCollectedChars} chars)`
      : 'stream reached collection limit')
  }
  if (causes.includes('local_clip')) {
    if (Number.isInteger(outputTruncation.outputBytesBefore)
      && Number.isInteger(outputTruncation.outputBytesAfter)
      && Number.isInteger(outputTruncation.maxResponseBytes)
      && outputTruncation.maxResponseBytes > 0) {
      parts.push(`response clipped locally ${outputTruncation.outputBytesBefore}B -> ${outputTruncation.outputBytesAfter}B / limit ${outputTruncation.maxResponseBytes}B`)
    } else {
      parts.push('response clipped at local byte limit')
    }
  }
  return parts.length > 0
    ? `Output truncated: ${parts.join('; ')}.`
    : 'Output truncated: advisor response was cut off at an output limit.'
}

function formatAskError({
  status,
  reason,
  code,
  failureKind,
  failureText: explicitText,
  route,
  durationMs,
  focusLimit,
  outputTruncation,
}) {
  const headParts = ['Advisor ask failed']
  if (typeof route === 'string' && route !== '') headParts.push(route)
  const dur = formatDuration(durationMs)
  if (dur !== '') headParts.push(dur)
  const lines = [headParts.join(' · ')]

  const bodyText = typeof explicitText === 'string' && explicitText !== ''
    ? explicitText
    : (typeof failureKind === 'string' && failureKind !== '' ? failureText(failureKind) : STATUS_FALLBACK_TEXT[status] ?? '顾问调用未成功，本轮没有给出意见。')
  lines.push(bodyText)

  if (outputTruncation !== undefined) {
    lines.push(formatOutputTruncationLine(outputTruncation))
  }

  const detail = []
  if (typeof status === 'string' && status !== '') detail.push(`status=${status}`)
  if (typeof reason === 'string' && reason !== '') detail.push(`reason=${reason}`)
  if (typeof code === 'string' && code !== '') detail.push(`code=${code}`)
  if (typeof failureKind === 'string' && failureKind !== '') detail.push(`kind=${failureKind}`)
  if (focusLimit && typeof focusLimit === 'object') {
    detail.push(`actual=${focusLimit.actualCodePoints}`, `limit=${focusLimit.maxCodePoints}`, `excess=${focusLimit.excessCodePoints}`)
  }
  if (detail.length > 0) lines.push(`[${detail.join(' ')}]`)
  return lines.join('\n')
}

function formatEvidenceRequestLine(item, index) {
  const parts = [item.target]
  if (typeof item.why === 'string' && item.why !== '') parts.push(`why: ${item.why}`)
  if (typeof item.check === 'string' && item.check !== '') parts.push(`check: ${item.check}`)
  return `${index + 1}. ${parts.join(' — ')}`
}

function formatAskSuccess({
  route,
  durationMs,
  requestedEffort,
  effortResolution,
  coverage,
  partialReasons,
  payloadTruncated,
  inputTruncation,
  outputTruncation,
  truncated,
  noConcerns,
  advice,
  evidenceRequests,
  usage,
}) {
  const headParts = ['Advisor ask (one-shot; conversation default advisor unchanged)', route]
  if (typeof requestedEffort === 'string' && requestedEffort !== '') {
    const fallbackNote = effortResolution?.source === 'fallback_undeclared'
      || effortResolution?.source === 'fallback_unsupported'
      ? ' (fallback: adapter default)'
      : ''
    headParts.push(`effort=${requestedEffort}${fallbackNote}`)
  }
  const dur = formatDuration(durationMs)
  if (dur !== '') headParts.push(dur)

  const lines = [headParts.join(' · ')]
  if (Array.isArray(partialReasons) && partialReasons.length > 0) {
    lines.push(`Partial review: ${partialReasons.join(', ')} (not a full clearance).`)
  }
  const coverageLine = formatCoverageLine(coverage)
  if (coverageLine !== '') lines.push(coverageLine)
  if (payloadTruncated === true || (Array.isArray(partialReasons) && partialReasons.includes('input_truncated'))) {
    lines.push(formatInputTruncationLine(inputTruncation))
  }
  if (outputTruncation !== undefined || truncated === true) {
    lines.push(formatOutputTruncationLine(outputTruncation))
  }
  if (usage && (typeof usage.inputTokens === 'number' || typeof usage.outputTokens === 'number')) {
    const inTok = typeof usage.inputTokens === 'number' ? usage.inputTokens : 0
    const outTok = typeof usage.outputTokens === 'number' ? usage.outputTokens : 0
    lines.push(`Tokens: ${inTok} in / ${outTok} out`)
  }

  lines.push('')
  const hasEvidenceRequests = Array.isArray(evidenceRequests) && evidenceRequests.length > 0
  if (noConcerns && !hasEvidenceRequests) {
    lines.push(Array.isArray(partialReasons) && partialReasons.length > 0
      ? 'NO_CONCERNS (within partial scope; not a full clearance).'
      : 'NO_CONCERNS (advisor reported no substantive concerns).')
  } else {
    if (typeof advice === 'string' && advice.trim() !== '') {
      lines.push(advice)
    }
    if (hasEvidenceRequests) {
      if (typeof advice === 'string' && advice.trim() !== '') lines.push('')
      lines.push('Requested read-only evidence (optional):')
      evidenceRequests.forEach((item, idx) => {
        lines.push(formatEvidenceRequestLine(item, idx))
      })
    }
  }
  return lines.join('\n')
}

/**
 * 构造单次临时强顾问路由执行器（供 `createAdvisorCommand` 的 `askOnce` 注入）。
 *
 * @param {object} deps 运行依赖。
 * @param {object} deps.ctx 宿主上下文。
 * @param {(sessionId: string|undefined) => object} deps.readConfig 读取当前会话有效配置（只读）。
 * @param {object} deps.runtime 插件运行时状态。
 * @param {(session: object) => object} [deps.observeTurn] 测试注入的会话快照读取器。
 * @param {() => string[]} [deps.readConfigProblems] 可选配置校验问题读取器。
 * @returns {(input: object) => Promise<{kind: 'success'|'error', text: string}>} 执行回调。
 */
export function createAdvisorAsk({
  ctx,
  readConfig,
  runtime,
  observeTurn,
  readConfigProblems,
}) {
  const read = typeof readConfig === 'function' ? readConfig : () => readConfig
  const loadSnapshot = (session, signal, maxEvents) => readSessionSnapshot(ctx, runtime, session, signal, observeTurn, maxEvents)
  const focusTooLongLogCounts = new Map()
  const canLogFocusTooLong = (sid, versionNow) => {
    if (typeof sid !== 'string' || sid === '') return false
    const key = `${sid}#${versionNow?.turn ?? 'live'}#${versionNow?.humanGeneration ?? 0}`
    const prev = focusTooLongLogCounts.get(key) ?? 0
    if (prev >= FOCUS_TOO_LONG_LOG_CAP_PER_TURN) return false
    if (!focusTooLongLogCounts.has(key) && focusTooLongLogCounts.size >= MAX_FOCUS_LOG_KEYS) {
      const oldest = focusTooLongLogCounts.keys().next().value
      if (oldest !== undefined) focusTooLongLogCounts.delete(oldest)
    }
    focusTooLongLogCounts.set(key, prev + 1)
    return true
  }

  return async function askOnce(input = {}) {
    const { agent, signal, modelSelection, provider, model, reasoningEffort, focus } = input
    const sessionId = agent?.session?.id
    if (agent === undefined || agent === null || typeof sessionId !== 'string' || sessionId === '') {
      return { kind: 'error', text: 'Advisor ask: no active conversation session available.' }
    }
    if (signal?.aborted) {
      return {
        kind: 'error',
        text: formatAskError({ status: 'cancelled', reason: 'aborted_before_start' }),
      }
    }
    if (!isNativeTopLevel(agent)) {
      return {
        kind: 'error',
        text: 'Advisor ask: only available in a native top-level conversation (subagents and seeded sessions are excluded).',
      }
    }
    const parsedRoute = parseRouteText(`${typeof provider === 'string' ? provider : ''}/${typeof model === 'string' ? model : ''}`)
    if (parsedRoute === undefined) {
      return {
        kind: 'error',
        text: 'Advisor ask: invalid route (must be provider/model without angle brackets or spaces).',
      }
    }
    const effortCheck = normalizeEffortOverride(reasoningEffort)
    if (!effortCheck.ok) {
      return { kind: 'error', text: `Advisor ask: ${effortCheck.error}.` }
    }
    const effortOverride = effortCheck.value
    const focusText = typeof focus === 'string' ? focus.trim() : ''
    if (focusText === '') {
      return {
        kind: 'error',
        text: 'Advisor ask: missing <focus> text. Usage: /advisor ask <provider>/<model> [--effort <level>] <focus>',
      }
    }
    if (typeof readConfigProblems === 'function') {
      const problems = readConfigProblems()
      if (Array.isArray(problems) && problems.length > 0) {
        return {
          kind: 'error',
          text: `Advisor ask: configuration is invalid (${problems.join('; ')}). Nothing was sent.`,
        }
      }
    }

    const targetRoute = Object.freeze({
      enabled: true,
      provider: parsedRoute.provider,
      model: parsedRoute.model,
    })
    const route = `${targetRoute.provider}/${targetRoute.model}`

    // 每次实时读取最新全局与会话安全配置，仅在局部副本中固定 enabled: true，
    // 并在显式传入 --effort 时覆写局部 reasoningEffort；绝不回写任何会话/全局状态。
    const readAskConfig = () => {
      const base = read(sessionId) ?? {}
      return {
        ...base,
        enabled: true,
        provider: targetRoute.provider,
        model: targetRoute.model,
        route,
        ...(effortOverride !== undefined ? { reasoningEffort: effortOverride } : {}),
      }
    }
    const readAskRoute = () => targetRoute
    const askConfig = readAskConfig()

    const mainModel = modelSelection ?? readAgentModelSelection(agent)
    if (isSameModel(mainModel, targetRoute)) {
      return {
        kind: 'error',
        text: formatAskError({
          status: 'not_applicable',
          reason: 'same_model_as_main',
          route,
          failureText: `临时顾问 ${route} 与当前主模型相同，禁止自问自答，未发送任何内容。`,
        }),
      }
    }

    const routeBlock = advisorRouteBlockReason(targetRoute.provider, askConfig.routeContract, askConfig.routeTransport)
    if (routeBlock) {
      return {
        kind: 'error',
        text: formatAskError({
          status: 'unavailable',
          reason: routeBlock,
          route,
          failureText: `顾问模型不可用（${routeBlock}），未发送任何内容。`,
        }),
      }
    }

    const contextMode = askConfig.contextModeExplicit
      ? askConfig.contextMode
      : (askConfig.strategy === 'breakthrough' ? 'compact' : askConfig.contextMode)

    const maxFocusCodePoints = resolveMaxFocusCodePoints(askConfig)
    if (focusText.length > maxFocusCodePoints) {
      const actualCodePoints = countCodePoints(focusText)
      if (actualCodePoints > maxFocusCodePoints) {
        const excessCodePoints = actualCodePoints - maxFocusCodePoints
        const focusLimit = {
          actualCodePoints,
          maxCodePoints: maxFocusCodePoints,
          excessCodePoints,
        }
        const versionNow = agent?.session ? runtime.versionOf?.(agent.session) : undefined
        if (canLogFocusTooLong(sessionId, versionNow)) {
          runtime.recordAdvisorCall?.(sessionId, {
            status: 'not_applicable',
            reason: 'focus_too_long',
            focusLimit,
            route,
            proactive: false,
            channel: 'tool',
            dispatched: false,
            skipStuckAttribution: true,
            dispatchTracked: true,
            strategy: askConfig.strategy,
            protocol: 'solve',
            phase: 'solve',
            trigger: 'manual',
            nudgeExposure: 'none',
            contextMode,
            ...(versionNow === undefined ? {} : {
              humanGeneration: versionNow.humanGeneration,
              strategyEpoch: versionNow.strategyEpoch,
              ...(versionNow.turn === undefined ? {} : { turn: versionNow.turn }),
            }),
          })
        }
        return {
          kind: 'error',
          text: formatAskError({
            status: 'not_applicable',
            reason: 'focus_too_long',
            focusLimit,
            route,
            failureText: `focus 共 ${actualCodePoints} 个 Unicode 码点，超过上限 ${maxFocusCodePoints}（超出 ${excessCodePoints} 个），未发送给顾问。请压缩至 ${maxFocusCodePoints} 码点以内后重试。`,
          }),
        }
      }
    }

    if (askConfig.secretPolicy === 'block' && scanHighConfidenceSecrets(focusText).length > 0) {
      const versionNow = agent?.session ? runtime.versionOf?.(agent.session) : undefined
      runtime.recordAdvisorCall?.(sessionId, {
        status: 'blocked_content',
        reason: 'focus_contains_sensitive_content',
        route,
        proactive: false,
        channel: 'tool',
        dispatched: false,
        skipStuckAttribution: true,
        dispatchTracked: true,
        strategy: askConfig.strategy,
        protocol: 'solve',
        phase: 'solve',
        trigger: 'manual',
        nudgeExposure: 'none',
        contextMode,
        ...(versionNow === undefined ? {} : {
          humanGeneration: versionNow.humanGeneration,
          strategyEpoch: versionNow.strategyEpoch,
          ...(versionNow.turn === undefined ? {} : { turn: versionNow.turn }),
        }),
      })
      return {
        kind: 'error',
        text: formatAskError({
          status: 'blocked_content',
          reason: 'focus_contains_sensitive_content',
          route,
          failureText: '内容策略拦截（focus 含高置信敏感凭据，secretPolicy=block），未发送任何内容。',
        }),
      }
    }

    if (runtime.inFlight >= askConfig.maxConcurrentPerProfile) {
      return {
        kind: 'error',
        text: formatAskError({ status: 'busy', reason: 'concurrency_limit', route }),
      }
    }

    const guard = beginTurnGuard({
      runtime,
      agent,
      session: agent.session,
      readConfig: readAskConfig,
      readRoute: readAskRoute,
      signals: signal ? [signal] : [],
    })

    let reservations = []
    try {
      let snapshot
      let conversation
      try {
        snapshot = await loadSnapshot(agent.session, guard.signal, askConfig.maxEvents)
        conversation = buildConversation(snapshot.events)
      } catch {
        if (guard.signal.aborted) {
          const status = isPhaseTimeout(guard.signal.reason) ? 'timeout' : 'cancelled'
          return { kind: 'error', text: formatAskError({ status, reason: 'aborted_while_reading_session', route }) }
        }
        return { kind: 'error', text: formatAskError({ status: 'unavailable', reason: 'session_observation_failed', route }) }
      }

      if (conversation.messages.length === 0) {
        return {
          kind: 'error',
          text: formatAskError({
            status: 'not_applicable',
            reason: 'empty_conversation',
            route,
            failureText: '当前对话为空，无法发起临时顾问会诊，未发送任何内容。',
          }),
        }
      }
      if (askConfig.requireOwnerSource && conversation.userMessages.length === 0) {
        return {
          kind: 'error',
          text: formatAskError({
            status: 'not_applicable',
            reason: 'no_owner_user_message',
            route,
            failureText: '当前对话尚无人工消息（requireOwnerSource=true），未发送任何内容。',
          }),
        }
      }

      const workDelta = Math.max(0, runtime.reviewWorkState?.(agent.session)?.sinceReview ?? 0)
      const versionNow = runtime.versionOf?.(agent.session)
      const baseMeta = {
        strategy: askConfig.strategy,
        protocol: 'solve',
        phase: 'solve',
        trigger: 'manual',
        nudgeExposure: 'none',
        nudgeFollowed: false,
        dispatchTracked: true,
        skipStuckAttribution: true,
        contextMode,
        workUnit: 'tools',
        workDelta,
        ...(versionNow === undefined ? {} : {
          humanGeneration: versionNow.humanGeneration,
          strategyEpoch: versionNow.strategyEpoch,
        }),
        ...(snapshot.turn === undefined ? {} : { turn: snapshot.turn }),
      }

      const primaryCapacity = await lookupRouteCapacity(ctx, targetRoute, askConfig, guard.signal)
      const maxTokensMetaForCapacity = routeCapacity => resolveEffectiveMaxOutputTokensWithMeta({
        config: askConfig,
        routeCapacity,
        reasoningEffort: askConfig.reasoningEffort,
        channel: 'tool',
      })
      const primaryOutputBudget = maxTokensMetaForCapacity(primaryCapacity)
      const effectiveMaxOutputTokens = primaryOutputBudget.maxTokens
      const effectiveMaxOutputTokensSource = primaryOutputBudget.source
      const sourceMetaOf = snap => ({
        overflow: snap?.overflow === true,
        droppedEvents: snap?.droppedEvents ?? 0,
        droppedHumanMessages: snap?.droppedHumanMessages ?? 0,
        missingCallBackfills: snap?.missingCallBackfills ?? 0,
      })
      const prepareOutbound = (messages, snap = snapshot, routeCapacity = primaryCapacity) => prepareAdvisorOutbound(messages, {
        channel: 'tool',
        contextMode,
        contextStrategy: askConfig.contextStrategy,
        contextStrategyExplicit: askConfig.contextStrategyExplicit,
        modelContextWindow: askConfig.modelContextWindow,
        routeCapacity,
        modelAcceptsImages: routeCapacity?.supportsImages,
        reviewProfile: askConfig.reviewProfile,
        secretPolicy: askConfig.secretPolicy,
        redactBeforeSend: askConfig.redactBeforeSend,
        maxConversationBytes: askConfig.maxConversationBytes,
        maxConversationBytesExplicit: askConfig.maxConversationBytesExplicit,
        maxOutputTokens: maxTokensMetaForCapacity(routeCapacity).maxTokens,
        phase: 'solve',
        advisorMode: 'breakthrough',
        focusText,
        ...(askConfig.privacyTier !== 'summary'
          ? { slots: [{ name: 'evidence-request', text: EVIDENCE_REQUEST_HINT }] }
          : {}),
        sourceMeta: sourceMetaOf(snap),
        privacyTier: askConfig.privacyTier,
        outboundImagesEnabled: askConfig.outboundImagesEnabled,
        maxOutboundImages: askConfig.maxOutboundImages,
        maxOutboundImageBytes: askConfig.maxOutboundImageBytes,
      })

      const outbound = prepareOutbound(conversation.messages, snapshot, primaryCapacity)
      if (outbound.blocked) {
        runtime.recordAdvisorCall?.(sessionId, {
          status: 'blocked_content',
          route,
          proactive: false,
          channel: 'tool',
          dispatched: false,
          coverage: outbound.coverage,
          ...(outbound.inputTruncation === undefined ? {} : { inputTruncation: outbound.inputTruncation }),
          ...baseMeta,
        })
        return {
          kind: 'error',
          text: formatAskError({
            status: 'blocked_content',
            reason: 'conversation_contains_sensitive_content',
            route,
            failureText: '内容策略拦截（对话含高置信敏感凭据，secretPolicy=block），未发送任何内容。',
          }),
        }
      }
      if (outbound.insufficientCapacity === true) {
        runtime.recordAdvisorCall?.(sessionId, {
          status: 'unavailable',
          route,
          proactive: false,
          channel: 'tool',
          dispatched: false,
          coverage: outbound.coverage,
          ...baseMeta,
        })
        return {
          kind: 'error',
          text: formatAskError({
            status: 'unavailable',
            reason: 'insufficient_model_capacity',
            route,
            failureText: '固定系统提示与协议开销已超出目标模型上下文窗口，无法装入对话证据，未发送给顾问。请换用更大窗口的模型或调低 maxOutputTokens。',
          }),
        }
      }

      const { trim, images, payloadText } = outbound
      const budget = runtime.budgetCheck?.(sessionId, {
        pendingTokens: estimateReservationTokens({
          bytes: Buffer.byteLength(payloadText, 'utf8'),
          maxTokens: effectiveMaxOutputTokens,
        }),
      }) ?? { allowed: true }
      if (budget.allowed !== true) {
        const blockedReason = budget.reason ?? 'budget_exceeded'
        runtime.recordAdvisorCall?.(sessionId, {
          status: 'unavailable',
          reason: blockedReason,
          route,
          proactive: false,
          channel: 'tool',
          dispatched: false,
          coverage: outbound.coverage,
          ...(outbound.inputTruncation === undefined ? {} : { inputTruncation: outbound.inputTruncation }),
          ...baseMeta,
        })
        void writeDiag('budget:blocked', { sessionId, route, reason: blockedReason, scope: budget.scope, command: 'ask' })
        return {
          kind: 'error',
          text: formatAskError({
            status: 'unavailable',
            reason: blockedReason,
            route,
            failureText: `顾问调用被预算阻止（${blockedReason}），未发送任何内容。请调整会话或每日调用/Token 预算上限后重试。`,
          }),
        }
      }

      void writeDiag('payload', {
        command: 'ask',
        phase: 'solve',
        profile: askConfig.reviewProfile,
        contextMode,
        messages: trim.messages.length,
        omitted: trim.omitted,
        images: images.length,
        bytes: Buffer.byteLength(payloadText, 'utf8'),
        toolResults: conversation.toolResultCount,
        privacyTier: outbound.tier ?? 'full',
        imagesDropped: outbound.imagesDropped ?? 0,
        clippedMessages: outbound.clippedMessages ?? 0,
        compactedMessages: outbound.compactedMessages ?? 0,
        omittedMessages: outbound.omittedMessages ?? 0,
        coverageStatus: outbound.coverage?.status,
      })

      const activity = runtime.beginAdvisorActivity?.({ sessionId, channel: 'tool', route })
      const prepared = await prepareDispatch(ctx, {
        agent,
        config: askConfig,
        readConfig: readAskConfig,
        route: targetRoute,
        mainModel,
        reviewProfile: askConfig.reviewProfile,
        advisorMode: 'breakthrough',
        outbound,
        maxOutputTokens: effectiveMaxOutputTokens,
        routeCapacity: primaryCapacity,
        signal: guard.signal,
        versionCheck: guard.check,
        readRoute: readAskRoute,
        activity,
        reserve: payload => (typeof runtime.reserveDispatch === 'function'
          ? runtime.reserveDispatch({
            sessionId,
            bytes: payload?.bytes,
            maxTokens: payload?.maxTokens,
            maxConcurrent: readAskConfig().maxConcurrentPerProfile,
            ttlMs: (readAskConfig().requestTimeoutMs ?? 600000) + 60_000,
          })
          : { ok: true }),
        renewReservation: handle => { runtime.renewDispatch?.(handle) },
        settleReservation: handle => { runtime.settleDispatch?.(handle) },
        rebuild: async activeSignal => {
          const fresh = await loadSnapshot(agent.session, activeSignal, askConfig.maxEvents)
          return prepareOutbound(buildConversation(fresh.events).messages, fresh, primaryCapacity)
        },
      })
      if (!prepared.request) {
        activity?.finish(prepared)
        if (prepared.status === 'not_confirmed' || prepared.status === 'blocked_content') {
          runtime.recordAdvisorCall?.(sessionId, {
            status: prepared.status,
            route,
            proactive: false,
            channel: 'tool',
            dispatched: false,
            ...baseMeta,
          })
        }
        return {
          kind: 'error',
          text: formatAskError({ status: prepared.status, reason: prepared.reason, route }),
        }
      }

      const beforeRequest = guard.check()
      if (beforeRequest) {
        activity?.finish(beforeRequest)
        return {
          kind: 'error',
          text: formatAskError({ status: beforeRequest.status, reason: beforeRequest.reason, route }),
        }
      }
      if (runtime.inFlight >= readAskConfig().maxConcurrentPerProfile) {
        activity?.finish({ status: 'busy' })
        return {
          kind: 'error',
          text: formatAskError({ status: 'busy', reason: 'concurrency_limit', route }),
        }
      }

      const startedAt = Date.now()
      const requestWindow = makePhaseSignal([guard.signal], askConfig.requestTimeoutMs, 'request')
      let response
      let superseded = false
      try {
        response = await requestAdvisor(ctx, { ...prepared.request, signal: requestWindow.signal })
        reservations = response.reservations ?? []
        superseded = guard.signal.aborted
        if (!superseded && requestWindow.signal.aborted) {
          response = {
            ...response,
            status: 'timeout',
            reason: 'request_timeout',
            failureKind: 'timeout',
            failureText: failureText('timeout'),
          }
        }
      } catch {
        const durationMs = Date.now() - startedAt
        const status = guard.signal.aborted
          ? (isPhaseTimeout(guard.signal.reason) ? 'timeout' : 'cancelled')
          : (requestWindow.signal.aborted ? 'timeout' : 'unavailable')
        return {
          kind: 'error',
          text: formatAskError({
            status,
            reason: status === 'unavailable' ? 'dispatch_failed' : (status === 'timeout' ? 'request_timeout' : 'cancelled'),
            failureKind: status === 'timeout' ? 'timeout' : (status === 'cancelled' ? 'cancelled' : 'route_unavailable'),
            route,
            durationMs,
          }),
        }
      } finally {
        requestWindow.dispose()
      }

      const durationMs = Date.now() - startedAt
      const effectiveReq = response.effectiveRequest
        ? { ...prepared.request, ...response.effectiveRequest }
        : prepared.request
      const effectiveProvider = targetRoute.provider
      const resolvedMaxOutputTokens = effectiveReq.maxTokens ?? effectiveMaxOutputTokens
      const resolvedMaxOutputTokensSource = effectiveReq.maxOutputTokensSource ?? effectiveMaxOutputTokensSource
      const recordDispatched = response.dispatched === true
      const recordPayloadBytes = response.payloadBytes
      const sanitizedRecordUsage = sanitizeUsage(response.usage)
      const callMeta = {
        ...baseMeta,
        dispatched: recordDispatched,
        ...(recordPayloadBytes === undefined ? {} : { payloadBytes: recordPayloadBytes }),
        edited: prepared.request.edited === true,
      }

      const afterResponse = superseded ? undefined : guard.check()
      if (superseded || afterResponse !== undefined) {
        const blocked = superseded
          ? (isPhaseTimeout(guard.signal.reason)
            ? { status: 'timeout', reason: 'request_timeout' }
            : { status: 'cancelled', reason: 'superseded_while_streaming' })
          : afterResponse
        const blockedDiagnostics = buildOutputDiagnostics({
          provider: effectiveProvider,
          response: { ...response, status: blocked.status, reason: blocked.reason },
          maxOutputTokens: resolvedMaxOutputTokens,
          maxOutputTokensSource: resolvedMaxOutputTokensSource,
          maxResponseBytes: askConfig.maxResponseBytes,
          hostVisibility: 'not_delivered',
        })
        runtime.recordAdvisorCall?.(sessionId, {
          status: blocked.status,
          route,
          durationMs,
          proactive: false,
          failureKind: blocked.status === 'timeout' ? 'timeout' : 'cancelled',
          outputDiagnostics: blockedDiagnostics,
          ...(sanitizedRecordUsage === undefined ? {} : { usage: sanitizedRecordUsage }),
          ...callMeta,
        })
        return {
          kind: 'error',
          text: formatAskError({
            status: blocked.status,
            reason: blocked.reason,
            route,
            durationMs,
          }),
        }
      }

      if (response.status !== 'ok') {
        const rawCode = response.code ?? response.failure?.code
        const code = typeof rawCode === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(rawCode) ? rawCode : undefined
        const failedOutputTruncation = (response.status === 'truncated' || response.truncated === true || response.outputTruncation !== undefined)
          ? buildOutputTruncation(response, undefined, {
            maxOutputTokens: resolvedMaxOutputTokens,
            maxOutputTokensSource: resolvedMaxOutputTokensSource,
            maxResponseBytes: askConfig.maxResponseBytes,
          })
          : undefined
        const failedDiagnostics = buildOutputDiagnostics({
          provider: effectiveProvider,
          response,
          partialReasons: failedOutputTruncation?.causes ?? [],
          maxOutputTokens: resolvedMaxOutputTokens,
          maxOutputTokensSource: resolvedMaxOutputTokensSource,
          maxResponseBytes: askConfig.maxResponseBytes,
          hostVisibility: 'not_delivered',
        })
        runtime.recordAdvisorCall?.(sessionId, {
          status: response.status,
          route,
          durationMs,
          proactive: false,
          failureKind: response.failureKind,
          failureCode: response.failureCode ?? code,
          coverage: effectiveReq.coverage ?? outbound.coverage,
          ...(effectiveReq.payloadTruncated === true && effectiveReq.inputTruncation !== undefined
            ? { inputTruncation: effectiveReq.inputTruncation }
            : {}),
          ...(failedOutputTruncation === undefined ? {} : { outputTruncation: failedOutputTruncation }),
          outputDiagnostics: failedDiagnostics,
          ...(sanitizedRecordUsage === undefined ? {} : { usage: sanitizedRecordUsage }),
          ...callMeta,
        })
        void writeDiag('route_failure', {
          command: 'ask',
          sessionId,
          route,
          status: response.status,
          reason: response.reason,
          code,
          failureKind: response.failureKind,
          ...(response.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: response.retryAfterSeconds }),
          ...(response.reasoningObserved === true ? {
            reasoningObserved: true,
            ...(Number.isInteger(response.reasoningChars) && response.reasoningChars > 0 ? { reasoningChars: response.reasoningChars } : {}),
            ...(response.unclosedThinking === true ? { unclosedThinking: true } : {}),
          } : {}),
          ...(failedOutputTruncation === undefined ? {} : { outputTruncation: failedOutputTruncation }),
          outputDiagnostics: failedDiagnostics,
          httpStatus: response.httpStatus ?? httpStatusOf(response.failure),
          ...(response.observation === undefined ? {} : { observation: response.observation }),
        })
        return {
          kind: 'error',
          text: formatAskError({
            status: response.status,
            reason: response.reason,
            code,
            failureKind: response.failureKind,
            failureText: response.failureText,
            outputTruncation: failedOutputTruncation,
            route,
            durationMs,
          }),
        }
      }

      if (response.observation !== undefined) {
        void writeDiag('route_observation', { command: 'ask', route, observation: response.observation })
      }

      const parsed = parseAdvisorOutput(response.text, { maxBodyBytes: askConfig.maxResponseBytes })
      if (!parsed.ok) {
        const invalidDiagnostics = buildOutputDiagnostics({
          provider: effectiveProvider,
          response,
          parsed,
          partialReasons: [],
          maxOutputTokens: resolvedMaxOutputTokens,
          maxOutputTokensSource: resolvedMaxOutputTokensSource,
          maxResponseBytes: askConfig.maxResponseBytes,
          hostVisibility: 'not_delivered',
        })
        runtime.recordAdvisorCall?.(sessionId, {
          status: 'invalid_output',
          route,
          durationMs,
          proactive: false,
          failureKind: 'unparsable_output',
          coverage: effectiveReq.coverage ?? outbound.coverage,
          ...(effectiveReq.payloadTruncated === true && effectiveReq.inputTruncation !== undefined
            ? { inputTruncation: effectiveReq.inputTruncation }
            : {}),
          outputDiagnostics: invalidDiagnostics,
          ...(sanitizedRecordUsage === undefined ? {} : { usage: sanitizedRecordUsage }),
          ...callMeta,
        })
        // C3：统一由 failure.js 生成空正文排查文案（思考链字符数 / reasoningTokens / 未闭合思考链 / 输出 token 全口径，零思考原文）。
        const invalidFailureText = parsed.reason === 'empty_output'
          ? formatEmptyOutputFailureText(response, sanitizedRecordUsage)
          : undefined
        void writeDiag('route_invalid', {
          command: 'ask',
          sessionId,
          route,
          reason: parsed.reason,
          failureKind: 'unparsable_output',
          ...(response.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: response.retryAfterSeconds }),
          ...(response.reasoningObserved === true ? {
            reasoningObserved: true,
            ...(Number.isInteger(response.reasoningChars) && response.reasoningChars > 0 ? { reasoningChars: response.reasoningChars } : {}),
            ...(response.unclosedThinking === true ? { unclosedThinking: true } : {}),
          } : {}),
        })
        return {
          kind: 'error',
          text: formatAskError({
            status: 'invalid_output',
            reason: parsed.reason,
            failureKind: 'unparsable_output',
            failureText: invalidFailureText,
            route,
            durationMs,
          }),
        }
      }

      const finalCoverage = Object.freeze({ ...effectiveReq.coverage, totalDispatches: response.totalDispatches ?? 1 })
      const effectivePayloadTruncated = effectiveReq.payloadTruncated === true
      const requestForPartial = {
        ...effectiveReq,
        coverage: finalCoverage,
        payloadTruncated: effectivePayloadTruncated,
      }
      const partialReasons = partialReasonsOf(requestForPartial, response, parsed)
      const outputTruncation = buildOutputTruncation(response, parsed, {
        maxOutputTokens: resolvedMaxOutputTokens,
        maxOutputTokensSource: resolvedMaxOutputTokensSource,
        maxResponseBytes: askConfig.maxResponseBytes,
      })
      const { requests: evidenceRequests, bodyWithoutRequests } = parseEvidenceRequests(parsed.text)
      const hasEvidenceRequests = evidenceRequests.length > 0
      const partial = partialReasons.length > 0
      const noConcerns = !hasEvidenceRequests && isNoConcerns(parsed.text)
      const deliveredAdvice = hasEvidenceRequests
        ? (isNoConcerns(bodyWithoutRequests) ? '' : bodyWithoutRequests)
        : parsed.text
      const verdict = partial
        ? 'insufficient_evidence'
        : noConcerns
          ? 'on_track'
          : (hasEvidenceRequests && deliveredAdvice.trim() === '' ? 'insufficient_evidence' : parsed.verdict)
      const outputDiagnostics = buildOutputDiagnostics({
        provider: effectiveProvider,
        response,
        parsed,
        partialReasons,
        maxOutputTokens: resolvedMaxOutputTokens,
        maxOutputTokensSource: resolvedMaxOutputTokensSource,
        maxResponseBytes: askConfig.maxResponseBytes,
        hostVisibility: noConcerns ? 'not_delivered' : 'unknown',
      })
      const totalUsage = sanitizeUsage(response.totalUsage ?? response.usage)

      runtime.recordAdvisorCall?.(sessionId, {
        status: 'ok',
        verdict,
        partialReasons,
        inputTruncation: effectivePayloadTruncated ? effectiveReq.inputTruncation : undefined,
        outputTruncation,
        outputDiagnostics,
        coverage: finalCoverage,
        route,
        durationMs,
        ...(sanitizedRecordUsage === undefined ? {} : { usage: sanitizedRecordUsage }),
        proactive: false,
        channel: 'tool',
        ...(noConcerns && !partial ? { finalOutcome: 'no_concerns' } : {}),
        advice: noConcerns ? undefined : deliveredAdvice,
        ...callMeta,
      })
      void writeDiag('usage', {
        command: 'ask',
        route,
        phase: 'solve',
        profile: askConfig.reviewProfile,
        contextMode,
        verdict,
        partialReasons,
        outputDiagnostics,
        coverageStatus: finalCoverage?.status,
        durationMs,
        ...(hasEvidenceRequests ? { evidenceRequestCount: evidenceRequests.length } : {}),
        ...(totalUsage === undefined ? {} : { usage: totalUsage }),
      })

      return {
        kind: 'success',
        text: formatAskSuccess({
          route,
          durationMs,
          requestedEffort: effortOverride,
          effortResolution: response.effortResolution,
          coverage: finalCoverage,
          partialReasons,
          payloadTruncated: effectivePayloadTruncated,
          inputTruncation: effectivePayloadTruncated ? effectiveReq.inputTruncation : undefined,
          outputTruncation,
          truncated: parsed.truncated === true || response.truncated === true,
          noConcerns,
          advice: deliveredAdvice,
          ...(hasEvidenceRequests ? { evidenceRequests } : {}),
          usage: totalUsage,
        }),
      }
    } finally {
      runtime.settleDispatches?.(reservations)
      guard.dispose()
    }
  }
}
