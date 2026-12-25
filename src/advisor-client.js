/**
 * 顾问路由调用（有界消费 + 结果校验）。
 *
 * 一次独立请求：不带工具、不带主会话上下文、不传 sessionId，
 * 只有一段固定 system 策略和一条无指令权的用户数据消息。
 */

import { sumDispatchUsage } from './usage.js'
import { resolveEffectiveReasoningEffort, resolveRouteCapacity } from './context-budget.js'
import { readModelMetadata } from './dsh-go/model-catalog.js'
import { IMAGE_REVIEW_RULE, NO_IMAGE_REVIEW_RULE, buildAdvisorPolicy } from './policy.js'
import { createRouteObserver, evaluateRouteObservation } from './route-observer.js'
import { classifyFailure, formatFailureText, httpStatusOf, parseHttpStatus, retryAfterSecondsOf, sanitizeFailureCode } from './failure.js'
import { isSameModel } from './config.js'
import { isPhaseTimeout } from './runtime.js'

/** 单次响应最多收集的字符数。 */
const MAX_COLLECTED_CHARS = 65536

/** 仅匹配正文开头的前导 `<think>` / `<thinking>` 开标签（大小写不敏感，允许空白）。 */
const LEADING_THINK_OPEN_RE = /^\s*<(think|thinking)\s*>/i

/**
 * 仅剥离正文开头的一个或多个 `<think>...</think>` / `<thinking>...</thinking>` 思考块，
 * 绝不误伤正文中间或 Markdown 代码块内举例出现的标签。
 * 未闭合开头块会清空可见正文并标记 `unclosedThinking: true`，防止半截思考链当正文交付。
 * @param {string} rawText 上游聚合的原始文本。
 * @returns {{
 *   text: string,
 *   inlineReasoningChars: number,
 *   inlineThinkingStripped: boolean,
 *   unclosedThinking: boolean,
 * }} 剥离结果（不含任何思考链原文）。
 */
export function stripLeadingInlineThinking(rawText) {
  const input = typeof rawText === 'string' ? rawText : ''
  let remaining = input
  let inlineReasoningChars = 0
  let inlineThinkingStripped = false

  while (true) {
    const openMatch = LEADING_THINK_OPEN_RE.exec(remaining)
    if (!openMatch) break
    inlineThinkingStripped = true
    const tagName = openMatch[1].toLowerCase()
    const afterOpen = remaining.slice(openMatch[0].length)
    const closeRe = tagName === 'thinking' ? /<\/thinking\s*>/i : /<\/think\s*>/i
    const closeMatch = closeRe.exec(afterOpen)
    if (!closeMatch) {
      inlineReasoningChars += afterOpen.length
      return {
        text: '',
        inlineReasoningChars,
        inlineThinkingStripped: true,
        unclosedThinking: true,
      }
    }
    inlineReasoningChars += closeMatch.index
    remaining = afterOpen.slice(closeMatch.index + closeMatch[0].length)
  }

  if (!inlineThinkingStripped) {
    return {
      text: input,
      inlineReasoningChars: 0,
      inlineThinkingStripped: false,
      unclosedThinking: false,
    }
  }

  return {
    text: remaining.replace(/^\s+/, ''),
    inlineReasoningChars,
    inlineThinkingStripped: true,
    unclosedThinking: false,
  }
}

// Adapters whose auxiliary path may re-dispatch below prepared.stream and whose
// native tool isolation is unattested. Config decides the contract explicitly,
// so adding a provider here does not silently reopen the boundary.
export const UNVERIFIED_ROUTE_CONTRACTS = Object.freeze(['allow-unverified'])

/**
 * 读取目标路由的模型元数据并解析有效容量；查询失败按未知模型回退。
 * 四个审阅通道共用这一个纯查询，避免各自复制后漂移。
 * @param {object} ctx 宿主上下文
 * @param {{provider: string, model: string}} targetRoute 目标路由
 * @param {object} config 已归一化的有效配置
 * @param {AbortSignal} [signal] 取消信号
 * @returns {Promise<object>} 路由容量
 */
export async function lookupRouteCapacity(ctx, targetRoute, config, signal) {
  let modelInfo
  try {
    modelInfo = await readModelMetadata(ctx, targetRoute.provider, targetRoute.model, signal)
  } catch (error) {
    modelInfo = undefined
    ctx?.logger?.warn?.('consult-advisor: route capacity lookup failed (%s/%s): %s', targetRoute?.provider, targetRoute?.model, error?.name ?? 'error')
  }
  return resolveRouteCapacity({ modelInfo, config })
}

/**
 * 该路由是否由"可观测但可能重派发"的第三方适配器提供。
 *
 * 目前只有 dsh-agy-link 的 `antigravity`：它在 `prepared.stream` 之下仍可能
 * ACP→CLI 换路、effort 拒答重放、以及配额/鉴权失败时换账号重派发，并且自带
 * 原生工具（辅助调用强制 `--mode plan`，但只读工具未必被拒）。因此对它的
 * 单次派发与零工具只能"结构性收窄 + 事后观测强制"，不能靠信任。
 * @param {string} provider 顾问路由的 provider。
 * @returns {boolean} 是否需要按调用注入观测。
 */
export function isObservableRoute(provider) {
  return typeof provider === 'string' && provider.toLowerCase() === 'antigravity'
}

/**
 * 判断固定顾问路由在当前契约下是否必须拦下（零确认、零派发）。
 * @param {string} provider 顾问路由的 provider。
 * @param {string} routeContract 路由契约：`single-dispatch` 或 `allow-unverified`。
 * @param {string} [routeTransport] 顾问调用要用的传输（`cli` 表示按调用强制一次性 CLI）。
 * @returns {string|undefined} 拦截原因；undefined 表示放行。
 */
export function advisorRouteBlockReason(provider, routeContract, routeTransport = '') {
  if (routeContract === 'allow-unverified') return undefined
  if (!isObservableRoute(provider)) return undefined
  // 单次派发契约下必须按调用把传输钉成 cli：默认 acp 失败会自动换 cli，
  // 那就是同一次工具调用里的第二次派发。
  return routeTransport === 'cli' ? undefined : 'antigravity_requires_cli_transport'
}

/**
 * 把一个取消归类成状态码：阶段超时是 timeout，其余是 cancelled。
 * @param {AbortSignal} signal 取消信号。
 * @returns {string} 状态码。
 */
function abortStatus(signal) {
  return isPhaseTimeout(signal.reason) ? 'timeout' : 'cancelled'
}

/**
 * 读一个错误的稳定机器码（不含可能含上游原文的消息）。
 * @param {unknown} error 错误。
 * @returns {string|undefined} 错误码。
 */
/** 读取上游失败对象的 HTTP 状态码（兼容数字与数字字符串）。 */
function failureHttpStatus(failure) {
  return httpStatusOf(failure)
}

const EXPLICIT_IMAGE_UNSUPPORTED_CODES =
  /^(?:UNSUPPORTED_IMAGE|IMAGE_NOT_SUPPORTED|VISION_NOT_SUPPORTED|MULTIMODAL_NOT_SUPPORTED|UNSUPPORTED_MEDIA_TYPE|UNSUPPORTED_CONTENT|INVALID_IMAGE|INVALID_MODALITY|BAD_REQUEST|INVALID_REQUEST_ERROR|INVALID_ARGUMENT)$/i

function readStableCode(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : undefined
}

function errorCode(error) {
  if (error !== null && typeof error === 'object') {
    return readStableCode(error.code)
      ?? readStableCode(error.error?.code)
      ?? readStableCode(error.cause?.code)
  }
  return undefined
}

/**
 * 从抛错对象提取用于失败分类的内部线索（不含向工具结果回显原文）。
 * 保证 prepareCall / prepared.stream / for-await 三条抛错出口均保留
 * 小写 code（如 `forbidden` / `invalid_api_key`）与 `message`（如 `unauthorized`），
 * 防止无状态码 4xx 穿透触发备用路由整包重发。
 */
function buildThrownFailure(error) {
  const code = errorCode(error)
  const httpStatus = failureHttpStatus(error)
    ?? (error !== null && typeof error === 'object'
      ? failureHttpStatus(error.error) ?? failureHttpStatus(error.cause)
      : undefined)
  const retryAfterSeconds = retryAfterSecondsOf(error)
  const rawMessage = error !== null && typeof error === 'object'
    ? (typeof error.message === 'string' && error.message.trim() !== ''
      ? error.message
      : (typeof error.error?.message === 'string' && error.error.message.trim() !== ''
        ? error.error.message
        : (typeof error.cause?.message === 'string' ? error.cause.message : '')))
    : (typeof error === 'string' ? error : '')
  const message = rawMessage.trim().slice(0, 512)
  const failure = (code !== undefined || message !== '' || httpStatus !== undefined)
    ? {
      ...(code === undefined ? {} : { code }),
      ...(message === '' ? {} : { message }),
      ...(httpStatus === undefined ? {} : { status: httpStatus }),
    }
    : undefined
  return { code, httpStatus, failure, retryAfterSeconds }
}

/**
 * 判断一次带图请求的失败是否像“顾问模型不支持图像输入”。
 * 必须具备明确 400 状态码或明确机器错误码，防止无状态码 401/403/普通错误误触发去图重发。
 * @param {object} result 首次调用结果。
 * @returns {boolean} 是否应降级纯文本重试一次。
 */
function isUnsupportedImageError(result) {
  if (!result || result.status !== 'unavailable') return false
  const status = parseHttpStatus(result.httpStatus) ?? failureHttpStatus(result.failure)
  if (status !== undefined && status !== 400) return false
  const codeCandidates = [result.code, result.failure?.code].filter(v => typeof v === 'string')
  const hasExplicitCode = codeCandidates.some(c => EXPLICIT_IMAGE_UNSUPPORTED_CODES.test(c.trim()))
  if (status !== 400 && !hasExplicitCode) return false
  const haystack = [
    result.reason,
    result.code,
    result.failure?.code,
    result.failure?.message,
  ].filter(v => typeof v === 'string').join(' ').toLowerCase()
  if (/(?:image|vision|multimodal|modality|input_image|image_url)/i.test(haystack)
    && /(?:unsupported|not support|invalid|cannot|does not accept|disallowed|400|bad_request)/i.test(haystack)) {
    return true
  }
  return false
}

/**
 * 调用顾问路由并读完整个流。
 *
 * 失败时结果带 `failureKind`（可判定类别）与 `failureText`（用户能看懂的一句话），
 * 见 `src/failure.js`。
 *
 * @param {object} ctx 宿主上下文（用到 ctx.llm）。
 * @param {{provider: string, model: string, reasoningEffort?: string, maxTokens: number, payloadText: string, images?: object[], signal: AbortSignal, routeContract?: string, routeTransport?: string, routeSandbox?: boolean, reviewProfile?: string, advisorMode?: string}} request 请求参数。
 * @returns {Promise<{status: string, reason?: string, text?: string, usage?: object, observation?: object, imagesOmitted?: boolean, failureKind?: string, failureText?: string}>} 调用结果。
 */
export async function requestAdvisor(ctx, request) {
  const activity = request.activity
  activity?.onEvent('route-start')
  let payloadBytes = 0
  let dispatched = false
  // dispatched / usage 仅标记留给调用方记账的末次请求。汇总只看真正进入 stream 的尝试。
  const physicalAttempts = []
  const recordAttempt = ({ status, usage }) => {
    const attempt = { status, usage, payloadBytes, dispatched: true }
    physicalAttempts.push(attempt)
    return attempt
  }
  const reservations = []
  try {
    const result = await requestWithRetry(ctx, {
      ...request,
      onDispatch(text) {
        dispatched = true
        payloadBytes = Buffer.byteLength(text, 'utf8')
        request.onPhysicalDispatch?.()
      },
      settleBeforeRetry(raw) {
        if (dispatched) {
          const attempt = recordAttempt(raw)
          raw.reservation?.recordAttempt?.({
            ...attempt, route: `${request.provider}/${request.model}`, channel: activity?.snapshot?.()?.channel,
          })
          dispatched = false
          payloadBytes = 0
        }
        request.settleReservation?.(raw.reservation)
      },
      collectReservation(handle) { if (handle !== undefined) reservations.push(handle) },
    })
    activity?.finish(result)
    if (dispatched) recordAttempt(result)
    return {
      ...result, payloadBytes, reservations, dispatched, physicalAttempts,
      totalDispatches: physicalAttempts.length, totalUsage: sumDispatchUsage(physicalAttempts),
    }
  } catch (error) {
    activity?.finish({ status: request.signal?.aborted ? (isPhaseTimeout(request.signal.reason) ? 'timeout' : 'cancelled') : 'failed' })
    // 重试前确认或第二次派发抛错时，必须立刻释放已收集的预占，避免永久泄漏并发槽。
    for (const handle of reservations) request.settleReservation?.(handle)
    throw error
  }
}

async function requestWithRetry(ctx, request) {
  const raw = await dispatchOnce(ctx, request)
  request.collectReservation?.(raw.reservation)
  const imageCount = Array.isArray(request.images)
    ? request.images.filter(img => img !== null && typeof img === 'object' && img.type === 'image').length
    : 0
  // 跨厂商兜底：若选中的顾问模型不支持图像输入（且未处于单次派发强约束的 antigravity 路由），
  // 自动剥离图片降级纯文本重试一次，避免顾问直接报错不可用。
  const observed = isObservableRoute(request.provider)
  const enforce = observed && request.routeContract !== 'allow-unverified'
  if (imageCount > 0 && !enforce && !request.signal?.aborted && isUnsupportedImageError(raw)) {
    request.settleBeforeRetry(raw)
    const fallbackNote = `\n\n[Note: ${imageCount} image(s) from the conversation were omitted because this advisor model does not accept image inputs.]\n\n${NO_IMAGE_REVIEW_RULE}`
    // 去图后原先的看图规则不再成立：先摘掉它，再追加无图规则。
    const basePayload = typeof request.payloadText === 'string'
      ? request.payloadText.replace(`\n\n${IMAGE_REVIEW_RULE}`, '')
      : request.payloadText
    const target = Object.freeze({
      ...request,
      images: Object.freeze([]),
      payloadText: `${basePayload}${fallbackNote}`,
    })
    const blocked = await request.confirmRetry?.(target, `去图重发：本次不附图片（移除 ${imageCount} 张）。`)
    if (blocked) return blocked
    const retry = await dispatchOnce(ctx, target)
    request.collectReservation?.(retry.reservation)
    if (retry.status === 'ok') return { ...retry, imagesOmitted: true }
    return decorateFailure(retry)
  }

  return decorateFailure(raw)
}

function decorateFailure(result) {
  if (result.status === 'ok') return result
  const kind = classifyFailure({
    status: result.status,
    reason: result.reason,
    code: result.code,
    httpStatus: failureHttpStatus(result.failure) ?? parseHttpStatus(result.httpStatus),
    failure: result.failure,
  })
  // 失败短码只透传严格机器码（#61）：优先显式 code，其次失败对象上的 code；自由正文一律丢弃。
  const failureCode = sanitizeFailureCode(result.code) ?? sanitizeFailureCode(result.failure?.code)
  const retryAfterSeconds = (Number.isInteger(result.retryAfterSeconds)
    && result.retryAfterSeconds > 0
    && result.retryAfterSeconds <= 3600)
    ? result.retryAfterSeconds
    : retryAfterSecondsOf(result.failure)
  return {
    ...result,
    ...(failureCode === undefined ? {} : { failureCode }),
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
    failureKind: kind,
    failureText: formatFailureText(kind, {
      retryAfterSeconds,
      unclosedThinking: result.unclosedThinking,
      reasoningObserved: result.reasoningObserved,
      reasoningChars: result.reasoningChars,
      usage: result.usage,
      failureCode,
    }),
  }
}

async function dispatchOnce(ctx, request) {
  const {
    provider, model, maxTokens, payloadText, signal,
    routeContract, routeTransport,
  } = request
  // 不发请求的路径先走完：这些情况不该占任何额度。
  const routeBlock = advisorRouteBlockReason(provider, routeContract, routeTransport)
  if (routeBlock) return { status: 'unavailable', reason: routeBlock }
  if (signal.aborted) return { status: abortStatus(signal) }
  if (isSameModel(request.mainModel, request)) return { status: 'not_applicable', reason: 'same_model_as_main' }
  const blocked = request.guard?.(request)
  if (blocked) return blocked
  // 发送前**同步**检查并占用（B4）：并发名额与预算额度在这一次调用里一起占住，
  // 中间没有 await，所以两个通道同时走到这里也只有一个能占到最后一席。
  const reservation = request.reserve?.({
    bytes: Buffer.byteLength(typeof payloadText === 'string' ? payloadText : '', 'utf8'),
    maxTokens,
  })
  if (reservation !== undefined && reservation.ok !== true) {
    return { status: 'unavailable', reason: reservation.reason ?? 'budget_exceeded', scope: reservation.scope }
  }
  const handle = reservation?.handle
  try {
    // 流中断、契约校验失败等早退同样保留最后上报的用量。
    let usage
    let preparedMeta
    const response = await dispatchBody(ctx, request, handle, value => { usage = value }, meta => { preparedMeta = meta })
    let result = usage === undefined ? response : { ...response, usage }
    if (preparedMeta !== undefined) {
      const requestedExplicitly = Number.isSafeInteger(maxTokens) && maxTokens > 0
      const hostMaxTokensSource = preparedMeta.maxTokens === undefined
        ? 'unset'
        : (requestedExplicitly
          ? 'request_explicit'
          : (preparedMeta.adapterDefaulted === true ? 'host_default' : 'host_config'))
      result = {
        ...result,
        ...(preparedMeta.maxTokens === undefined ? {} : { hostMaxTokens: preparedMeta.maxTokens }),
        hostMaxTokensSource,
      }
    }
    // 句柄随结果交回调用方：结算要等实际用量记完，不能在这里释放。
    return handle === undefined ? result : { ...result, reservation: handle }
  } catch (error) {
    // 异常路径：调用方拿不到句柄，这里立刻结算，免得预占永久卡住额度。
    request.settleReservation?.(handle)
    throw error
  }
}

async function dispatchBody(ctx, request, reservationHandle, onUsage, onPrepared) {
  const activity = request.activity
  const {
    provider, model, reasoningEffort, maxTokens, payloadText, images, signal,
    routeContract, routeTransport, routeSandbox, reviewProfile, advisorMode,
  } = request
  const observed = isObservableRoute(provider)
  const enforce = observed && routeContract !== 'allow-unverified'
  const observer = observed ? createRouteObserver() : undefined
  /** 契约越界时返回的结果（整份顾问输出作废）。 */
  const contractViolation = streamCompleted => {
    if (!enforce || signal.aborted) return undefined
    const snapshot = observer.snapshot()
    const verdict = evaluateRouteObservation(snapshot, { streamCompleted })
    return verdict.ok ? undefined : { status: verdict.status, reason: verdict.reason, observation: snapshot }
  }
  // O4 发包前能力门禁：默认留空走适配器默认；显式档位若超出目录声明或模型明确不支持思考则安全回退。
  let effortCapacity = request.routeCapacity
  if (effortCapacity === undefined && typeof reasoningEffort === 'string' && reasoningEffort.trim() !== '') {
    try {
      // 宿主 listModels() 往往只有展示字段（不含 reasoning）；统一走 readModelMetadata
      // 合并 resolveModelInfo + listModels，避免门禁读不到真实思考档位声明。
      effortCapacity = await lookupRouteCapacity(ctx, { provider, model }, undefined, signal)
    } catch (error) {
      ctx?.logger?.warn?.('consult-advisor: effort capacity lookup failed (%s/%s): %s', provider, model, error?.name ?? 'error')
    }
  }
  const effortResolution = resolveEffectiveReasoningEffort({
    configuredEffort: reasoningEffort,
    routeCapacity: effortCapacity,
  })
  const effectiveEffort = effortResolution.effectiveEffort
  let prepared
  try {
    prepared = await ctx.llm.prepareCall({
      provider,
      model,
      ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxTokens } : {}),
      ...(effectiveEffort === '' ? {} : { reasoningEffort: effectiveEffort }),
    }, signal)
  } catch (error) {
    if (signal.aborted) return { status: abortStatus(signal) }
    // 只向外部带出稳定错误码；failure.message 仅留给内部 classifyFailure/isUnsupportedImageError 判定，
    // tool.js 不会把 failure 原文透出到工具结果。
    const thrown = buildThrownFailure(error)
    return {
      status: 'unavailable',
      reason: thrown.code === undefined ? 'route_unavailable' : `route_unavailable:${thrown.code}`,
      ...thrown.code === undefined ? {} : { code: thrown.code },
      ...thrown.httpStatus === undefined ? {} : { httpStatus: thrown.httpStatus },
      ...thrown.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: thrown.retryAfterSeconds },
      ...thrown.failure === undefined ? {} : { failure: thrown.failure },
    }
  }

  const preparedMaxTokens = Number.isSafeInteger(prepared.config?.maxTokens) && prepared.config.maxTokens > 0
    ? prepared.config.maxTokens
    : undefined
  onPrepared?.({
    maxTokens: preparedMaxTokens,
    adapterDefaulted: prepared.adapterDefaults?.maxTokens === true,
  })

  if (signal.aborted) return { status: abortStatus(signal) }
  const stale = request.guard?.(request)
  if (stale) return stale
  if ((prepared.config?.provider !== undefined && prepared.config.provider !== provider)
    || (prepared.config?.model !== undefined && prepared.config.model !== model)) {
    return { status: 'stale', reason: 'prepared_route_changed' }
  }
  const userContent = [{ type: 'text', text: payloadText }]
  if (Array.isArray(images)) {
    for (const image of images) {
      if (image !== null && typeof image === 'object' && image.type === 'image') {
        userContent.push(image)
      }
    }
  }
  const streamAbort = new AbortController()
  const onCallerAbort = () => {
    streamAbort.abort(signal.reason)
  }
  if (signal?.aborted) {
    streamAbort.abort(signal.reason)
  } else if (typeof signal?.addEventListener === 'function') {
    signal.addEventListener('abort', onCallerAbort, { once: true })
  }
  const detachCallerAbort = () => {
    if (typeof signal?.removeEventListener === 'function') {
      signal.removeEventListener('abort', onCallerAbort)
    }
  }

  let stream
  try {
    request.onDispatch(payloadText)
    stream = prepared.stream({
      ...prepared.config,
      system: request.system ?? buildAdvisorPolicy(reviewProfile, advisorMode),
      messages: [{ role: 'user', content: userContent }],
      tools: [],
      purpose: 'advisor',
      signal: streamAbort.signal,
      // 以下三项只对 antigravity 适配器有意义；其它适配器不传未知字段。
      ...observed ? { agyOnEvent: event => { observer.onEvent(event); activity?.onEvent('agy'); request.renewReservation?.(reservationHandle) } } : {},
      ...observed && routeTransport === 'cli' ? { agyTransport: 'cli' } : {},
      ...observed && routeSandbox === true ? { agySandbox: true } : {},
    })
  } catch (error) {
    detachCallerAbort()
    if (signal.aborted) return { status: abortStatus(signal) }
    const thrown = buildThrownFailure(error)
    return {
      status: 'unavailable',
      reason: 'dispatch_failed',
      ...thrown.code === undefined ? {} : { code: thrown.code },
      ...thrown.httpStatus === undefined ? {} : { httpStatus: thrown.httpStatus },
      ...thrown.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: thrown.retryAfterSeconds },
      ...thrown.failure === undefined ? {} : { failure: thrown.failure },
    }
  }

  const maxCollectedChars = Number.isSafeInteger(request.maxCollectedChars) && request.maxCollectedChars >= MAX_COLLECTED_CHARS
    ? request.maxCollectedChars
    : MAX_COLLECTED_CHARS
  const byIndex = new Map()
  const reasoningDeltaIndices = new Set()
  let sawReasoning = false
  let streamReasoningChars = 0
  let usage
  let finish
  let sawToolCall = false
  let overflow = false
  let collected = 0
  let streamError

  try {
    for await (const chunk of stream) {
      activity?.onEvent(chunk)
      request.renewReservation?.(reservationHandle)
      // 结构化思考流只记计数与布尔标记，绝不拼入正文，也不挤占正文 collected 收集上限。
      if (chunk.type === 'reasoning-delta' || chunk.type === 'thinking-delta') {
        sawReasoning = true
        const delta = typeof chunk.text === 'string'
          ? chunk.text
          : (typeof chunk.delta === 'string' ? chunk.delta : '')
        if (delta.length > 0) {
          streamReasoningChars += delta.length
          reasoningDeltaIndices.add(chunk.index)
        }
        continue
      }
      if (chunk.type === 'block-start' && (chunk.block?.type === 'reasoning' || chunk.block?.type === 'thinking')) {
        sawReasoning = true
        continue
      }
      // 所有文本块共享上限；已有增量的块不再重复收录整块终值。
      if (chunk.type === 'text-delta' || (chunk.type === 'block-end'
        && chunk.block?.type === 'text' && !byIndex.has(chunk.index))) {
        const delta = chunk.type === 'text-delta' ? chunk.text : chunk.block.text
        if (!delta) continue
        const room = maxCollectedChars - collected
        if (room > 0) byIndex.set(chunk.index, (byIndex.get(chunk.index) ?? '') + delta.slice(0, room))
        if (delta.length > room) {
          overflow = true
          collected = maxCollectedChars
          // 主动中止上游流，避免适配器未在 iterator.return() 时停流导致后台持续计费。
          streamAbort.abort('collection_limit')
          break
        }
        collected += delta.length
        continue
      }
      if (chunk.type === 'tool-call' || chunk.type === 'tool-call-start' || chunk.type === 'tool-call-delta'
        || (chunk.type === 'block-start' && chunk.block?.type === 'tool-call')) {
        sawToolCall = true
        streamAbort.abort('advisor_emitted_tool_call')
        break
      }
      if (chunk.type === 'block-end') {
        const block = chunk.block
        if (block?.type === 'tool-call') {
          sawToolCall = true
          streamAbort.abort('advisor_emitted_tool_call')
          break
        }
        if (block?.type === 'reasoning' || block?.type === 'thinking') {
          sawReasoning = true
          if (!reasoningDeltaIndices.has(chunk.index)) {
            const reasoningText = typeof block.text === 'string'
              ? block.text
              : (typeof block.thinking === 'string' ? block.thinking : '')
            if (reasoningText.length > 0) streamReasoningChars += reasoningText.length
          }
        }
        continue
      }
      if (chunk.type === 'usage') {
        usage = chunk.usage
        onUsage(usage)
        continue
      }
      if (chunk.type === 'finish') {
        finish = chunk.reason ?? undefined
        break
      }
    }
  } catch (error) {
    // 已派发的调用被取消时，用量照记：请求确实发出去了，token 确实花了。
    if (signal.aborted) {
      const rawAborted = [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(entry => entry[1]).join('')
      const abortedStrip = stripLeadingInlineThinking(rawAborted)
      const abortedReasoningChars = streamReasoningChars + abortedStrip.inlineReasoningChars
      const abortedReasoningObserved = sawReasoning
        || abortedStrip.inlineThinkingStripped
        || (Number.isInteger(usage?.reasoningTokens) && usage.reasoningTokens > 0)
      return {
        status: abortStatus(signal),
        generationIntegrity: 'aborted',
        collectionIntegrity: collected > 0 ? 'partial' : 'empty',
        ...(abortedReasoningObserved ? {
          reasoningObserved: true,
          ...(abortedReasoningChars > 0 ? { reasoningChars: abortedReasoningChars } : {}),
          ...(abortedStrip.inlineThinkingStripped ? { inlineThinkingStripped: true } : {}),
          ...(abortedStrip.unclosedThinking ? { unclosedThinking: true } : {}),
        } : {}),
        ...usage === undefined ? {} : { usage },
      }
    }
    // 内部主动 abort（collection_limit / sawToolCall）触发的流中断不按上游失败处理，交由下方终态分支结算。
    if (!overflow && !sawToolCall) {
      streamError = error
    }
  } finally {
    detachCallerAbort()
  }

  const rawText = [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(entry => entry[1]).join('')
  const stripped = stripLeadingInlineThinking(rawText)
  const text = stripped.text
  const hasText = text.trim().length > 0
  const reasoningChars = streamReasoningChars + stripped.inlineReasoningChars
  const reasoningObserved = sawReasoning
    || stripped.inlineThinkingStripped
    || (Number.isInteger(usage?.reasoningTokens) && usage.reasoningTokens > 0)
  const reasoningMeta = reasoningObserved
    ? {
      reasoningObserved: true,
      ...(reasoningChars > 0 ? { reasoningChars } : {}),
      ...(stripped.inlineThinkingStripped ? { inlineThinkingStripped: true } : {}),
      ...(stripped.unclosedThinking ? { unclosedThinking: true } : {}),
    }
    : {}

  if (signal.aborted) {
    return {
      status: abortStatus(signal),
      generationIntegrity: 'aborted',
      collectionIntegrity: collected > 0 ? 'partial' : 'empty',
      ...reasoningMeta,
      ...usage === undefined ? {} : { usage },
    }
  }
  const observation = observer?.snapshot()

  if (streamError !== undefined) {
    // 只要将保留已收正文以 status='ok' 交付，单次派发观测契约必须按完成态校验（要求 attempts >= 1），
    // 防止零观测非正常终态绕过 antigravity 契约；空正文错误仍走 contractViolation(false) 保留原错误码。
    const violation = contractViolation(hasText)
    if (violation !== undefined) {
      return {
        ...violation,
        generationIntegrity: 'invalid',
        collectionIntegrity: hasText ? 'partial' : 'empty',
        ...reasoningMeta,
      }
    }
    const thrown = buildThrownFailure(streamError)
    if (hasText) {
      return {
        status: 'ok',
        text,
        incompleteOutput: true,
        outputIncompleteReason: 'stream_failed',
        generationIntegrity: 'error',
        collectionIntegrity: 'partial',
        collectedChars: collected,
        maxCollectedChars,
        ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxOutputTokens: maxTokens } : {}),
        ...thrown.code === undefined ? {} : { code: thrown.code },
        ...thrown.httpStatus === undefined ? {} : { httpStatus: thrown.httpStatus },
        ...thrown.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: thrown.retryAfterSeconds },
        ...thrown.failure === undefined ? {} : { failure: thrown.failure },
        ...reasoningMeta,
        ...usage === undefined ? {} : { usage },
        ...observation === undefined ? {} : { observation },
      }
    }
    return {
      status: 'unavailable',
      reason: 'stream_failed',
      generationIntegrity: 'error',
      collectionIntegrity: 'empty',
      ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxOutputTokens: maxTokens } : {}),
      ...thrown.code === undefined ? {} : { code: thrown.code },
      ...thrown.httpStatus === undefined ? {} : { httpStatus: thrown.httpStatus },
      ...thrown.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: thrown.retryAfterSeconds },
      ...thrown.failure === undefined ? {} : { failure: thrown.failure },
      ...reasoningMeta,
    }
  }

  const isMaxTokensFinish = finish?.kind === 'max-tokens'
    || finish?.kind === 'max_tokens'
    || finish?.kind === 'length'
    || finish?.kind === 'incomplete'
  const limit = overflow ? 'response_too_large' : isMaxTokensFinish ? 'max_tokens' : undefined
  const usable = limit !== undefined && hasText
  const willDeliverText = !sawToolCall
    && finish?.kind !== 'tool-calls'
    && finish?.kind !== 'aborted'
    && (finish?.kind === 'stop' || hasText)
  const violation = contractViolation(willDeliverText)
  if (violation !== undefined) {
    return {
      ...violation,
      generationIntegrity: 'invalid',
      collectionIntegrity: overflow ? 'truncated' : (hasText ? 'partial' : 'empty'),
      ...reasoningMeta,
    }
  }

  if (sawToolCall || finish?.kind === 'tool-calls') {
    return {
      status: 'invalid_output',
      reason: 'advisor_emitted_tool_call',
      generationIntegrity: 'invalid',
      collectionIntegrity: hasText ? 'partial' : 'empty',
      ...reasoningMeta,
    }
  }
  if (limit && !usable) {
    return {
      status: 'truncated',
      reason: limit,
      truncationReason: overflow ? 'collection_limit' : 'max_tokens',
      generationIntegrity: overflow ? 'unknown' : 'truncated',
      collectionIntegrity: overflow ? 'truncated' : 'empty',
      collectedChars: collected,
      maxCollectedChars,
      ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxOutputTokens: maxTokens } : {}),
      ...reasoningMeta,
      ...usage === undefined ? {} : { usage },
    }
  }
  if (!overflow && finish === undefined) {
    if (hasText) {
      return {
        status: 'ok',
        text,
        incompleteOutput: true,
        outputIncompleteReason: 'no_terminal_state',
        generationIntegrity: 'unknown',
        collectionIntegrity: 'partial',
        collectedChars: collected,
        maxCollectedChars,
        ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxOutputTokens: maxTokens } : {}),
        ...reasoningMeta,
        ...usage === undefined ? {} : { usage },
        ...observation === undefined ? {} : { observation },
      }
    }
    return {
      status: 'unavailable',
      reason: 'no_terminal_state',
      generationIntegrity: 'unknown',
      collectionIntegrity: 'empty',
      ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxOutputTokens: maxTokens } : {}),
      ...reasoningMeta,
      ...usage === undefined ? {} : { usage },
    }
  }
  if (finish?.kind === 'aborted') {
    const status = abortStatus(signal)
    return {
      status,
      generationIntegrity: 'aborted',
      collectionIntegrity: hasText ? 'partial' : 'empty',
      ...reasoningMeta,
      ...usage === undefined ? {} : { usage },
    }
  }
  if (finish?.kind === 'error') {
    const finishRetryAfterSeconds = retryAfterSecondsOf(finish.failure) ?? retryAfterSecondsOf(finish)
    if (hasText) {
      return {
        status: 'ok',
        text,
        incompleteOutput: true,
        outputIncompleteReason: 'provider_error',
        generationIntegrity: 'error',
        collectionIntegrity: 'partial',
        collectedChars: collected,
        maxCollectedChars,
        ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxOutputTokens: maxTokens } : {}),
        ...reasoningMeta,
        ...usage === undefined ? {} : { usage },
        ...finish.failure === undefined ? {} : { failure: finish.failure },
        ...failureHttpStatus(finish.failure) === undefined ? {} : { httpStatus: failureHttpStatus(finish.failure) },
        ...finishRetryAfterSeconds === undefined ? {} : { retryAfterSeconds: finishRetryAfterSeconds },
        ...observation === undefined ? {} : { observation },
      }
    }
    return {
      status: 'unavailable',
      reason: 'provider_error',
      generationIntegrity: 'error',
      collectionIntegrity: 'empty',
      ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxOutputTokens: maxTokens } : {}),
      ...reasoningMeta,
      ...usage === undefined ? {} : { usage },
      ...finish.failure === undefined ? {} : { failure: finish.failure },
      ...failureHttpStatus(finish.failure) === undefined ? {} : { httpStatus: failureHttpStatus(finish.failure) },
      ...finishRetryAfterSeconds === undefined ? {} : { retryAfterSeconds: finishRetryAfterSeconds },
      ...observation === undefined ? {} : { observation },
    }
  }
  if (!limit && finish?.kind !== 'stop') {
    if (hasText) {
      return {
        status: 'ok',
        text,
        incompleteOutput: true,
        outputIncompleteReason: 'unexpected_finish',
        generationIntegrity: 'unknown',
        collectionIntegrity: 'partial',
        collectedChars: collected,
        maxCollectedChars,
        ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxOutputTokens: maxTokens } : {}),
        ...reasoningMeta,
        ...usage === undefined ? {} : { usage },
        ...observation === undefined ? {} : { observation },
      }
    }
    return {
      status: 'unavailable',
      reason: 'unexpected_finish',
      generationIntegrity: 'unknown',
      collectionIntegrity: 'empty',
      ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxOutputTokens: maxTokens } : {}),
      ...reasoningMeta,
      ...usage === undefined ? {} : { usage },
    }
  }

  return {
    status: 'ok',
    text,
    effortResolution,
    generationIntegrity: overflow ? 'unknown' : (limit ? 'truncated' : 'complete'),
    collectionIntegrity: overflow ? 'truncated' : 'complete',
    ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxOutputTokens: maxTokens } : {}),
    ...(limit ? {
      truncated: true,
      truncationReason: overflow ? 'collection_limit' : 'max_tokens',
      collectedChars: collected,
      maxCollectedChars,
    } : {}),
    ...reasoningMeta,
    ...usage === undefined ? {} : { usage },
    ...observation === undefined ? {} : { observation },
  }
}
