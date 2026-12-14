/**
 * 按请求计算顾问上下文容量与证据预算（纯函数，无副作用）。
 *
 * 职责：
 * 1. 从可验证的路由/目录/显式配置中识别模型上下文窗口，不把历史校验项 `maxInputTokens`
 *    当作模型窗口声明；窗口未知时显式标记 `estimated: true` 并沿用保守估计。
 * 2. 扣除系统提示、协议槽位/焦点/尾注开销、图片估算、输出预留与安全余量，得出可用于
 *    对话证据的 Token 与 UTF-8 字节上限，并与用户配置的 `maxConversationBytes` 取交集。
 * 3. 提供单条正文与工具参数的软参考上限（超过参考值时可借用剩余总预算，不再先硬截）。
 */

/** 单条正文默认软预算参考（128 KB，十进制，与文档口径一致）。 */
export const SOFT_MESSAGE_BYTES = 128_000

/** 单条工具参数默认软预算参考（64 KB，十进制）。 */
export const SOFT_TOOL_ARGS_BYTES = 64_000

/** 保守估算换算比例：每 3 字节 UTF-8 约计 1 Token（与 `src/budget.js` 口径一致）。 */
export const BYTES_PER_TOKEN_CONSERVATIVE = 3

/** 单张图片的保守 Token 开销估算。 */
export const ESTIMATED_TOKENS_PER_IMAGE = 1000

/** 模型上下文窗口安全余量默认比例（10%）。 */
export const DEFAULT_SAFETY_MARGIN_RATIO = 0.1

/** 安全余量上下界（Token）。 */
export const MIN_SAFETY_MARGIN_TOKENS = 1024
export const MAX_SAFETY_MARGIN_TOKENS = 16384

/** 模型上下文窗口未知时采用的保守默认窗口（Token），用于预留输出与安全余量。 */
export const CONSERVATIVE_UNKNOWN_WINDOW_TOKENS = 128_000

/** 主动 tool 在可信窗口下的自适应对话字节上限。 */
export const ADAPTIVE_MAX_CONVERSATION_BYTES = 320_000

/** 支持的上下文策略（独立于协作模式与 compact/full）。 */
export const CONTEXT_STRATEGIES = Object.freeze(['economy', 'smart', 'complete'])

function positiveSafeInt(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
}

/**
 * 按保守口径将 UTF-8 字节数折算为 Token 数。
 * @param {number} bytes UTF-8 字节数。
 * @returns {number} 估算 Token 数（非负整数）。
 */
export function estimateTokensForBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return 0
  return Math.ceil(bytes / BYTES_PER_TOKEN_CONSERVATIVE)
}

/**
 * 从路由配置或模型目录条目中提取可验证的上下文窗口大小。
 * 只读取明确声明窗口容量的数值字段，不猜测、不硬编码模型名查表。
 * @param {unknown} source 路由准备结果或模型目录条目。
 * @returns {number} 窗口 Token 数；未知返回 0。
 */
export function extractVerifiedContextWindow(source) {
  if (source === null || typeof source !== 'object') return 0
  const nested = positiveSafeInt(source.context?.contextWindow)
  if (nested > 0) return nested
  for (const key of [
    'contextWindow',
    'maxContextTokens',
    'contextLength',
    'context_length',
    'max_context_tokens',
    'inputTokenLimit',
  ]) {
    const candidate = positiveSafeInt(source[key])
    if (candidate > 0) return candidate
  }
  return 0
}

/**
 * 从路由配置或模型目录条目中提取可验证的最大输出 Token 上限。
 * 兼容 DSH `LlmResolvedModelInfo.defaultMaxTokens` 与常见网关 `maxTokens`。
 * @param {unknown} source 路由准备结果或模型目录条目。
 * @returns {number} 输出上限 Token 数；未知返回 0。
 */
export function extractVerifiedMaxOutputTokens(source) {
  if (source === null || typeof source !== 'object') return 0
  for (const key of ['maxOutputTokens', 'max_output_tokens', 'outputTokenLimit', 'defaultMaxTokens', 'maxTokens']) {
    const candidate = positiveSafeInt(source[key])
    if (candidate > 0) return candidate
  }
  return 0
}

/**
 * 从模型元数据中提取思考/推理能力声明。
 * @param {unknown} source 路由准备结果或模型目录条目。
 * @returns {{supportsReasoning: boolean, defaultReasoningEffort: string}}
 */
export function extractReasoningMetadata(source) {
  if (source === null || typeof source !== 'object') {
    return { supportsReasoning: false, defaultReasoningEffort: '' }
  }
  const defaultEffort = typeof source.reasoning?.defaultEffort === 'string'
    ? source.reasoning.defaultEffort.trim().toLowerCase()
    : ''
  const efforts = Array.isArray(source.reasoning?.efforts)
    ? source.reasoning.efforts
      .map(entry => (typeof entry === 'string' ? entry.trim().toLowerCase() : (typeof entry?.id === 'string' ? entry.id.trim().toLowerCase() : '')))
      .filter(Boolean)
    : []
  const hasActiveEffort = efforts.some(id => id !== 'off' && id !== 'none')
  const supportsReasoning = source.supportsThinking === true
    || hasActiveEffort
    || (defaultEffort !== '' && defaultEffort !== 'off' && defaultEffort !== 'none')
  return {
    supportsReasoning,
    defaultReasoningEffort: defaultEffort,
  }
}

/**
 * 解析当前目标路由的容量信息。
 * 优先级：路由准备态 (`preparedConfig`) > 宿主模型目录 (`modelInfo`) > 显式配置 (`config.modelContextWindow`) > 未知。
 * 明确忽略历史校验项 `config.maxInputTokens`。
 * @param {{preparedConfig?: object, modelInfo?: object, config?: object}} [input] 容量来源。
 * @returns {{contextWindow: number, maxOutputTokens: number, windowSource: 'route'|'catalog'|'config'|'unknown', estimated: boolean, supportsReasoning: boolean, defaultReasoningEffort: string}}
 */
export function resolveRouteCapacity(input = {}) {
  const fromRoute = extractVerifiedContextWindow(input?.preparedConfig)
  const fromCatalog = extractVerifiedContextWindow(input?.modelInfo)
  const fromConfig = positiveSafeInt(input?.config?.modelContextWindow)
  let contextWindow = 0
  let windowSource = 'unknown'
  if (fromRoute > 0) {
    contextWindow = fromRoute
    windowSource = 'route'
  } else if (fromCatalog > 0) {
    contextWindow = fromCatalog
    windowSource = 'catalog'
  } else if (fromConfig > 0) {
    contextWindow = fromConfig
    windowSource = 'config'
  }
  const maxOutputTokens = extractVerifiedMaxOutputTokens(input?.preparedConfig)
    || extractVerifiedMaxOutputTokens(input?.modelInfo)
    || 0
  const routeReasoning = extractReasoningMetadata(input?.preparedConfig)
  const catalogReasoning = extractReasoningMetadata(input?.modelInfo)
  const supportsReasoning = routeReasoning.supportsReasoning || catalogReasoning.supportsReasoning
  const defaultReasoningEffort = routeReasoning.defaultReasoningEffort || catalogReasoning.defaultReasoningEffort
  return Object.freeze({
    contextWindow,
    maxOutputTokens,
    windowSource,
    estimated: windowSource === 'unknown',
    supportsReasoning,
    defaultReasoningEffort,
  })
}

/**
 * 计算本次顾问请求的实际 `maxTokens` 上限（将 API 硬顶与正文简洁建议解耦）。
 *
 * 思考/推理模型（Claude Extended Thinking、Gemini Thinking、OpenAI Reasoning 等）的
 * 思考链消耗计入 `max_tokens` 总额。若未显式锁死 `maxOutputTokens`，为思考模型自动预留
 * 推理空间，避免思考耗尽 2048/4096 硬顶导致空正文失败（`truncated_output`）或半句腰斩；
 * 若用户显式配置了 `maxOutputTokens`，则严格尊重用户值（仅受已知模型上限约束）。
 * @param {{
 *   config?: {maxOutputTokens?: number, maxOutputTokensExplicit?: boolean, reasoningEffort?: string},
 *   routeCapacity?: {contextWindow?: number, maxOutputTokens?: number, supportsReasoning?: boolean, defaultReasoningEffort?: string},
 *   reasoningEffort?: string,
 *   channel?: string,
 * }} [options]
 * @returns {number} 实际下发给路由的 `maxTokens`。
 */
export function resolveEffectiveMaxOutputTokens(options = {}) {
  const config = options?.config ?? {}
  const capacity = options?.routeCapacity ?? {}
  const base = positiveSafeInt(config.maxOutputTokens) || 4096
  const modelCap = positiveSafeInt(capacity.maxOutputTokens)
  const windowTokens = positiveSafeInt(capacity.contextWindow)

  if (config.maxOutputTokensExplicit === true) {
    return modelCap > 0 ? Math.min(base, modelCap) : base
  }

  const rawExplicitEffort = options?.reasoningEffort !== undefined
    ? options.reasoningEffort
    : config.reasoningEffort
  const explicitEffort = typeof rawExplicitEffort === 'string' ? rawExplicitEffort.trim().toLowerCase() : ''
  const defaultEffort = typeof capacity.defaultReasoningEffort === 'string'
    ? capacity.defaultReasoningEffort.trim().toLowerCase()
    : ''
  const effectiveEffort = explicitEffort !== '' ? explicitEffort : defaultEffort
  const explicitlyDisabled = explicitEffort === 'off' || explicitEffort === 'none'
  const reasoningActive = !explicitlyDisabled && (
    (effectiveEffort !== '' && effectiveEffort !== 'off' && effectiveEffort !== 'none')
    || capacity.supportsReasoning === true
  )

  let target = base
  if (reasoningActive) {
    if (effectiveEffort === 'minimal' || effectiveEffort === 'low') {
      target = Math.max(base, 8192)
    } else if (effectiveEffort === 'medium') {
      target = Math.max(base, 12288)
    } else {
      target = Math.max(base, 16384)
    }
  } else if (options?.channel === 'audit') {
    target = Math.max(base, 8192)
  }

  if (modelCap > 0) target = Math.min(target, modelCap)
  if (windowTokens > 0) {
    const floor = Math.min(base, modelCap > 0 ? modelCap : base)
    const windowQuarter = Math.floor(windowTokens * 0.25)
    target = Math.min(target, Math.max(floor, windowQuarter))
  }
  return Math.max(256, target)
}

/**
 * 解析当前通道生效的上下文策略。
 * 用户显式设置时尊重用户选择；否则按通道给出建议默认：
 * - `proactive` → `economy`
 * - `audit` → `complete`
 * - `tool` / `finalReview` → `smart`
 * @param {'tool'|'finalReview'|'proactive'|'audit'|string} channel 通道。
 * @param {{contextStrategy?: string, contextStrategyExplicit?: boolean}} [config] 配置。
 * @returns {'economy'|'smart'|'complete'} 生效策略。
 */
export function resolveEffectiveContextStrategy(channel, config = {}) {
  if (config?.contextStrategyExplicit === true && CONTEXT_STRATEGIES.includes(config.contextStrategy)) {
    return config.contextStrategy
  }
  if (channel === 'proactive') return 'economy'
  if (channel === 'audit') return 'complete'
  if (CONTEXT_STRATEGIES.includes(config?.contextStrategy)) return config.contextStrategy
  return 'smart'
}

/**
 * 计算单次请求可用于对话证据的预算。
 *
 * 公式：
 *   可用证据 Token = 模型上下文窗口 − 系统提示与协议开销 − 图片开销 − 输出预留 − 安全余量
 *   同时满足：对话内容 UTF-8 字节数 ≤ maxConversationBytes
 *
 * 若固定协议开销已占满已知模型窗口，返回 `insufficientCapacity: true`。
 * @param {{
 *   capacity?: {contextWindow?: number, windowSource?: string, estimated?: boolean},
 *   systemText?: string,
 *   protocolOverheadBytes?: number,
 *   imageCount?: number,
 *   maxOutputTokens?: number,
 *   maxConversationBytes?: number,
 *   maxConversationBytesExplicit?: boolean,
 *   channel?: string,
 *   safetyMarginRatio?: number,
 * }} [options] 计算参数。
 * @returns {{
 *   insufficientCapacity: boolean,
 *   availableEvidenceTokens: number,
 *   effectiveConversationBytes: number,
 *   maxConversationBytes: number,
 *   tokenDerivedBytes: number,
 *   windowTokens: number,
 *   fixedTokens: number,
 *   safetyMargin: number,
 *   windowSource: string,
 *   estimated: boolean,
 *   bottleneck: 'none'|'fixed_overhead'|'model_window'|'conversation_bytes',
 * }}
 */
export function computeEvidenceBudget(options = {}) {
  const maxOutputTokens = positiveSafeInt(options?.maxOutputTokens) || 2048
  const systemBytes = typeof options?.systemText === 'string'
    ? Buffer.byteLength(options.systemText, 'utf8')
    : 0
  const protocolOverheadBytes = typeof options?.protocolOverheadBytes === 'number' && Number.isFinite(options.protocolOverheadBytes) && options.protocolOverheadBytes > 0
    ? Math.ceil(options.protocolOverheadBytes)
    : 0
  const imageCount = typeof options?.imageCount === 'number' && Number.isSafeInteger(options.imageCount) && options.imageCount > 0
    ? options.imageCount
    : 0
  const capacity = options?.capacity ?? {}
  const declaredWindowTokens = positiveSafeInt(capacity.contextWindow)
  const estimated = declaredWindowTokens <= 0
  const windowTokens = estimated ? CONSERVATIVE_UNKNOWN_WINDOW_TOKENS : declaredWindowTokens
  const windowSource = typeof capacity.windowSource === 'string' && capacity.windowSource !== ''
    ? capacity.windowSource
    : (declaredWindowTokens > 0 ? 'config' : 'unknown')

  const systemAndProtocolTokens = estimateTokensForBytes(systemBytes + protocolOverheadBytes)
  const imageTokens = imageCount * ESTIMATED_TOKENS_PER_IMAGE
  const outputReserve = maxOutputTokens

  const ratio = typeof options?.safetyMarginRatio === 'number' && Number.isFinite(options.safetyMarginRatio)
    && options.safetyMarginRatio >= 0 && options.safetyMarginRatio < 0.5
    ? options.safetyMarginRatio
    : DEFAULT_SAFETY_MARGIN_RATIO
  const rawMargin = Math.round(windowTokens * ratio)
  const safetyMargin = windowTokens >= MIN_SAFETY_MARGIN_TOKENS * 4
    ? Math.max(MIN_SAFETY_MARGIN_TOKENS, Math.min(MAX_SAFETY_MARGIN_TOKENS, rawMargin))
    : Math.min(Math.floor(windowTokens * 0.2), rawMargin)

  const fixedTokens = systemAndProtocolTokens + imageTokens + outputReserve + safetyMargin
  const availableEvidenceTokens = windowTokens - fixedTokens
  const tokenDerivedBytes = Math.max(0, availableEvidenceTokens) * BYTES_PER_TOKEN_CONSERVATIVE
  const adaptive = (options?.channel === 'tool' || options?.channel === 'audit')
    && (options.maxConversationBytes === undefined
      || (options.maxConversationBytesExplicit === false && options.maxConversationBytes === 120_000))
    && !estimated && capacity.estimated !== true
    && ['route', 'catalog', 'config'].includes(windowSource)
  const maxConversationBytes = adaptive
    ? ADAPTIVE_MAX_CONVERSATION_BYTES
    : positiveSafeInt(options?.maxConversationBytes) || 120_000
  if (availableEvidenceTokens <= 0) {
    return Object.freeze({
      insufficientCapacity: true,
      availableEvidenceTokens: 0,
      effectiveConversationBytes: 0,
      maxConversationBytes,
      tokenDerivedBytes: 0,
      windowTokens,
      fixedTokens,
      safetyMargin,
      windowSource,
      estimated,
      bottleneck: 'fixed_overhead',
    })
  }

  const effectiveConversationBytes = Math.min(maxConversationBytes, tokenDerivedBytes)
  return Object.freeze({
    insufficientCapacity: false,
    availableEvidenceTokens,
    effectiveConversationBytes,
    maxConversationBytes,
    tokenDerivedBytes,
    windowTokens,
    fixedTokens,
    safetyMargin,
    windowSource,
    estimated,
    bottleneck: tokenDerivedBytes < maxConversationBytes ? 'model_window' : 'conversation_bytes',
  })
}
