/**
 * 可判定错误的统一分类（纯函数，无外部依赖）。
 *
 * 为什么要有这一层
 * ----------------
 * 顾问调用失败的原因过去散落在各处：`advisor-client.js` 的各个出口各写各的理由
 * （`route_unavailable` / `dispatch_failed` / `stream_failed` / `provider_error` /
 * `no_terminal_state` / `advisor_emitted_tool_call`），调用方（`tool.js`、
 * `final-review.js`、`proactive.js`）各自决定要不要提示用户。于是同一种失败在不同
 * 通道里的说法不一样，而且**收尾审阅通道失败时是完全静默的**——用户只看到主模型的
 * 回复，看不到「顾问这一轮根本没给出意见」，于是误以为「顾问认为没问题」。
 *
 * 这一层把失败收敛成六个**可判定**的类别，并给每一类配一句用户能看懂的话：
 *
 *   - `rate_limited`      429 / 配额耗尽（上游明确限流）
 *   - `server_error`      5xx / 上游服务错误
 *   - `timeout`           阶段超时（预算耗尽）
 *   - `route_unavailable` 路由不可用（凭据、路由、派发前就失败）
 *   - `unparsable_output` 输出无法解析（空输出 / 非文本 / 工具调用混入）
 *   - `cancelled`         被取消（用户新输入、插件卸载）
 *
 * 外加 `unknown`：认不出来的失败**也要有可见提示**，绝不静默。
 *
 * 与 #9 的 `gates.fallback` 严格区分
 * ------------------------------
 * #9 的 `gates.fallback` 指的是「顾问没按严重度格式输出 → 保守整段打回主模型」，
 * 那是**成功**路径上的门限判定（见 `src/review.js` 的 `gateReviewFindings`）。
 * 本模块只描述**失败**路径，两者不共用字段、不共用判定路径。
 * （历史：本模块曾为 `fallbackRoute` 降级路由提供「换一条路由重试」的判定；
 * `fallbackRoute` 配置项与降级换路已于 0.15.0 移除；多批分段审阅及其重试
 * 也已移除。`isFallbackEligible` / `FALLBACK_ELIGIBLE_KINDS` 仅作最小兼容保留
 * （失败分类测试仍覆盖其语义），单包通道不再据此换路或重试，与 `gates.fallback` 无关。）
 */

/** 失败类别。 */
export const FAILURE_KIND = Object.freeze({
  /** 上游限流（429）或配额耗尽。 */
  RATE_LIMITED: 'rate_limited',
  /** 上游服务错误（5xx）。 */
  SERVER_ERROR: 'server_error',
  /** 阶段超时。 */
  TIMEOUT: 'timeout',
  /** 路由不可用：派发前就失败（凭据、路由、契约）。 */
  ROUTE_UNAVAILABLE: 'route_unavailable',
  /** 输出无法解析。 */
  UNPARSABLE_OUTPUT: 'unparsable_output',
  /**
   * 顾问输出被截断（模型输出上限 / 响应过长）。
   *
   * **它不是「没给出意见」**：顾问可能已经写了半条建议，只是没写完。
   * 所以这一类**不归入**「本轮没有给出意见」那一族文案——否则用户会把
   * 「顾问说了但被截断」误读成「顾问什么都没说」，而实际上被截断的建议
   * 往往比空回复更接近可用（前半段往往已经指出问题）。
   */
  TRUNCATED_OUTPUT: 'truncated_output',
  /** 被取消。 */
  CANCELLED: 'cancelled',
  /** 认不出来的失败（仍必须有可见提示）。 */
  UNKNOWN: 'unknown',
})

/** 全部失败类别（顺序即展示优先级）。 */
export const FAILURE_KINDS = Object.freeze([
  FAILURE_KIND.RATE_LIMITED,
  FAILURE_KIND.SERVER_ERROR,
  FAILURE_KIND.TIMEOUT,
  FAILURE_KIND.ROUTE_UNAVAILABLE,
  FAILURE_KIND.UNPARSABLE_OUTPUT,
  FAILURE_KIND.TRUNCATED_OUTPUT,
  FAILURE_KIND.CANCELLED,
  FAILURE_KIND.UNKNOWN,
])

/**
 * 失败类别 → 用户可见的一句话（中文）。
 *
 * 措辞的关键点：每句都明确说「**本轮没有给出意见**」，避免用户把
 * 「调用失败」误读成「顾问认为没问题」。
 */
const FAILURE_TEXT = Object.freeze({
  [FAILURE_KIND.RATE_LIMITED]: '顾问服务限流或配额用尽（429），本轮没有给出意见。',
  [FAILURE_KIND.SERVER_ERROR]: '顾问服务返回错误（5xx），本轮没有给出意见。',
  [FAILURE_KIND.TIMEOUT]: '顾问调用超时，本轮没有给出意见。',
  [FAILURE_KIND.ROUTE_UNAVAILABLE]: '顾问模型不可用（路由未就绪或调用失败），本轮没有给出意见。',
  [FAILURE_KIND.UNPARSABLE_OUTPUT]: '顾问输出无法解析，本轮没有给出意见。',
  // 截断不是「调用失败」：撞的是长度上限，文案不说「调用失败」，
  // 但顾问一个字都没产出，所以仍要说清「本轮没有给出意见」。
  [FAILURE_KIND.TRUNCATED_OUTPUT]: '顾问输出在长度上限处被截断，本轮没有给出意见。',
  [FAILURE_KIND.CANCELLED]: '顾问调用已取消，本轮没有给出意见。',
  [FAILURE_KIND.UNKNOWN]: '顾问调用失败，本轮没有给出意见。',
})

/** 英文文案（客户端 i18n 另有一份，这里给宿主侧兜底）。 */
const FAILURE_TEXT_EN = Object.freeze({
  [FAILURE_KIND.RATE_LIMITED]: 'The advisor route was rate-limited (429); no advice was given this turn.',
  [FAILURE_KIND.SERVER_ERROR]: 'The advisor route returned a server error (5xx); no advice was given this turn.',
  [FAILURE_KIND.TIMEOUT]: 'The advisor call timed out; no advice was given this turn.',
  [FAILURE_KIND.ROUTE_UNAVAILABLE]: 'The advisor model was unavailable; no advice was given this turn.',
  [FAILURE_KIND.UNPARSABLE_OUTPUT]: 'The advisor output could not be parsed; no advice was given this turn.',
  // 截断不是「调用失败」：撞的是长度上限，文案不说「调用失败」，
  // 但顾问一个字都没产出，所以仍要说清「no advice was given」。
  [FAILURE_KIND.TRUNCATED_OUTPUT]: 'The advisor output was cut off at the length limit; no advice was given this turn.',
  [FAILURE_KIND.CANCELLED]: 'The advisor call was cancelled; no advice was given this turn.',
  [FAILURE_KIND.UNKNOWN]: 'The advisor call failed; no advice was given this turn.',
})

/**
 * 判定为「可重试的瞬态失败」的类别（历史名称保留）。
 *
 * 原用于 `fallbackRoute` 降级换路；该配置项已于 0.15.0 移除，单包通道不再换路重试。
 * 多批分段审阅移除后，这里仅作最小兼容保留（失败分类测试仍依赖），不再驱动任何重试。
 *
 * 只包含**换个时机/上游可能恢复**的情况：
 * - 限流（429）：配额或限流可能恢复；
 * - 5xx：上游服务暂时错误；
 * - 路由不可用：原路由这次没起来。
 *
 * 明确排除：
 * - 超时：同一个上游再试一次大概率还是超时，而且会把用户的等待时间翻倍；
 * - 输出无法解析：重试也解决不了「模型没按格式输出」；
 * - 输出被截断：同一份请求重试，还是会撞同一个长度上限——白等一倍时间；
 * - 被取消：那是用户的意思，绝不重试。
 */
export const FALLBACK_ELIGIBLE_KINDS = Object.freeze([
  FAILURE_KIND.RATE_LIMITED,
  FAILURE_KIND.SERVER_ERROR,
  FAILURE_KIND.ROUTE_UNAVAILABLE,
])

/**
 * 失败原因（`reason`）里带 429/限流线索的标记。
 *
 * 适配器给的稳定错误码是首选依据；文本兜底只在**稳定标记**上匹配
 * （`429` / `rate limit` / `too many requests`），不匹配上游原文里可能出现的
 * 任意数字，避免把「用户消息里恰好有 429」误判成限流。
 */
const RATE_LIMIT_MARKERS = /(?:^|[^0-9])429(?:[^0-9]|$)|rate[ _-]?limit|too many requests|quota (?:exceeded|exhausted)|RESOURCE_EXHAUSTED/i

/** 错误消息（`failure.message`）中不含裸数字 `429` 的明确限流协议短语，避免普通正文数字误判。 */
const RATE_LIMIT_MESSAGE_MARKERS = /rate[ _-]?limit|too many requests|quota (?:exceeded|exhausted)|RESOURCE_EXHAUSTED/i

/** `Retry-After` 合法退避区间（整数秒）。 */
const MIN_RETRY_AFTER_SECONDS = 1
const MAX_RETRY_AFTER_SECONDS = 3600
const RETRY_AFTER_MAX_DEPTH = 4
const RETRY_AFTER_MAX_NODES = 16
const RETRY_AFTER_POSITIVE_NUM_RE = /^\s*(\d+(?:\.\d+)?)\s*$/
const RETRY_AFTER_DURATION_RE = /^\s*(\d+(?:\.\d+)?)\s*(ms|s)?\s*$/i
const HTTP_DATE_IMF_RE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s+\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4}\s+\d{2}:\d{2}:\d{2}\s+(?:GMT|UTC)$/i
const HTTP_DATE_RFC850_RE = /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s+\d{1,2}-(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-\d{2,4}\s+\d{2}:\d{2}:\d{2}\s+(?:GMT|UTC)$/i
const HTTP_DATE_ASCTIME_RE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4}$/i

/** 失败原因里带 5xx/服务错误线索的标记。 */
const SERVER_ERROR_MARKERS = /(?:^|[^0-9])5(?:[0-9]{2})?(?:[^0-9]|$)|internal server error|bad gateway|service unavailable|gateway timeout/i

/** 失败原因里带超时线索的标记。 */
const TIMEOUT_MARKERS = /timed?[ _-]?out|timeout|deadline exceeded/i

/** 失败原因/错误码/消息里带客户端 4xx 鉴权或请求错误线索的标记（绝不触发备用路由整包重发）。 */
const CLIENT_ERROR_MARKERS =
  /(?:^|[^0-9])4(?:0[0-8]|1\d|2[1-8])(?:[^0-9]|$)|\b(?:unauthorized|unauthenticated|not[-_ ]authorized|forbidden|authentication(?:[-_ ]error|[-_ ]failed)?|auth[-_ ]failed|invalid[-_ ]api[-_ ]key|invalid[-_ ]request(?:[-_ ]error)?|bad[-_ ]request|permission[-_ ]denied|access[-_ ]denied|payment[-_ ]required|unprocessable(?:[-_ ]entity)?|account[-_ ]suspended|invalid[-_ ]auth)\b/i

/** 稳定失败原因码 → 失败类别（**显式映射**，不靠文本猜测；`provider_error` 无可判定状态码时不盲目判 5xx 换路）。 */
const REASON_KIND = Object.freeze({
  dispatch_failed: FAILURE_KIND.ROUTE_UNAVAILABLE,
  stream_failed: FAILURE_KIND.SERVER_ERROR,
  no_terminal_state: FAILURE_KIND.SERVER_ERROR,
  route_unavailable: FAILURE_KIND.ROUTE_UNAVAILABLE,
  advisor_emitted_tool_call: FAILURE_KIND.UNPARSABLE_OUTPUT,
  advisor_used_native_tool: FAILURE_KIND.ROUTE_UNAVAILABLE,
  route_redispatched: FAILURE_KIND.ROUTE_UNAVAILABLE,
  route_unobserved: FAILURE_KIND.ROUTE_UNAVAILABLE,
})

/**
 * dsh-llm/src/error.ts 的 `LLM_FAILURE_CODES` 稳定机器码 → 失败类别。
 * 严格全串相等、大小写敏感匹配（同时检查 `code` 与 `failure.code`），不靠宽泛正则猜测。
 * 鉴权/请求类错误映射为 UNKNOWN（客户端错误），`isClientErrorFailure` 明确返回 true，
 * 由 `failureCode` 保留短码尾注。
 */
const LLM_FAILURE_CODE_KINDS = Object.freeze({
  RATE_LIMIT: FAILURE_KIND.RATE_LIMITED,
  QUOTA: FAILURE_KIND.RATE_LIMITED,
  ACCOUNT_QUOTA: FAILURE_KIND.RATE_LIMITED,
  SERVER: FAILURE_KIND.SERVER_ERROR,
  FILES_API: FAILURE_KIND.SERVER_ERROR,
  PI_AI_ERROR: FAILURE_KIND.SERVER_ERROR,
  STREAM_CLOSED: FAILURE_KIND.SERVER_ERROR,
  TRANSPORT: FAILURE_KIND.SERVER_ERROR,
  TIMEOUT: FAILURE_KIND.TIMEOUT,
  ABORTED: FAILURE_KIND.CANCELLED,
  NO_ADAPTER: FAILURE_KIND.ROUTE_UNAVAILABLE,
  UNKNOWN_MODEL: FAILURE_KIND.ROUTE_UNAVAILABLE,
  MODEL_UNSUPPORTED: FAILURE_KIND.ROUTE_UNAVAILABLE,
  MISSING_CREDENTIAL: FAILURE_KIND.ROUTE_UNAVAILABLE,
  INVALID_CONFIG: FAILURE_KIND.ROUTE_UNAVAILABLE,
  INVALID_ADAPTER: FAILURE_KIND.ROUTE_UNAVAILABLE,
  REGISTRATION_DISPOSED: FAILURE_KIND.ROUTE_UNAVAILABLE,
  NO_CREDENTIAL_STORE: FAILURE_KIND.ROUTE_UNAVAILABLE,
  INVALID_MODEL_CONTEXT: FAILURE_KIND.ROUTE_UNAVAILABLE,
  INVALID_MODEL_INFO: FAILURE_KIND.ROUTE_UNAVAILABLE,
  INVALID_MODEL_MAX_TOKENS: FAILURE_KIND.ROUTE_UNAVAILABLE,
  INVALID_MODEL_REASONING: FAILURE_KIND.ROUTE_UNAVAILABLE,
  INVALID_PREPARED_CALL: FAILURE_KIND.ROUTE_UNAVAILABLE,
  EMPTY_RESPONSE: FAILURE_KIND.UNPARSABLE_OUTPUT,
  INVALID_RESPONSE: FAILURE_KIND.UNPARSABLE_OUTPUT,
  MALFORMED_RESPONSE: FAILURE_KIND.UNPARSABLE_OUTPUT,
  INVALID_TOOL_ARGUMENTS: FAILURE_KIND.UNPARSABLE_OUTPUT,
  AUTH: FAILURE_KIND.UNKNOWN,
  ACCOUNT_SIGN_IN_REQUIRED: FAILURE_KIND.UNKNOWN,
  ACCOUNT_TOKEN_INVALID: FAILURE_KIND.UNKNOWN,
  INVALID_CREDENTIAL: FAILURE_KIND.UNKNOWN,
  CONTENT_REFUSED: FAILURE_KIND.UNKNOWN,
  CONTEXT_WINDOW_EXCEEDED: FAILURE_KIND.UNKNOWN,
  INVALID_REQUEST: FAILURE_KIND.UNKNOWN,
  UNSUPPORTED_CONTENT: FAILURE_KIND.UNKNOWN,
  UNSUPPORTED_OPTION: FAILURE_KIND.UNKNOWN,
  UNSUPPORTED_REASONING_EFFORT: FAILURE_KIND.UNKNOWN,
  CLIENT_UPGRADE_REQUIRED: FAILURE_KIND.UNKNOWN,
  INVALID_REPLAY_STATE: FAILURE_KIND.UNKNOWN,
  REQUEST_EXTENSION: FAILURE_KIND.UNKNOWN,
  REQUEST_HEADERS: FAILURE_KIND.UNKNOWN,
  MODEL_SWITCH_COMPACTION_FAILED: FAILURE_KIND.UNKNOWN,
})


/** 归入客户端/请求错误的稳定机器码集合。 */
const LLM_CLIENT_ERROR_CODES = Object.freeze(new Set(
  Object.keys(LLM_FAILURE_CODE_KINDS).filter(code => LLM_FAILURE_CODE_KINDS[code] === FAILURE_KIND.UNKNOWN),
))

/** 从候选错误码里取第一个在 LLM_FAILURE_CODES 码表内的精确大写码。 */
function exactLlmFailureCode(candidates) {
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue
    if (Object.prototype.hasOwnProperty.call(LLM_FAILURE_CODE_KINDS, candidate)) return candidate
  }
  return undefined
}

/**
 * 解析 HTTP 状态码（同时接受合法整数与 3 位数字字符串，如 `401` / `'401'`）。
 * @param {unknown} value 原始状态值。
 * @returns {number|undefined} 100–599 范围内的整数状态码；否则 undefined。
 */
export function parseHttpStatus(value) {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599) return value
  if (typeof value === 'string') {
    const match = /^\s*(\d{3})\s*$/.exec(value)
    if (match) {
      const parsed = Number(match[1])
      if (parsed >= 100 && parsed <= 599) return parsed
    }
  }
  return undefined
}

/** 仅从错误消息行首或显式 HTTP/status 协议前缀提取 4xx/5xx 状态码（绝不匹配正文任意数字）。 */
const LEADING_HTTP_STATUS_RE = /^\s*(?:HTTP(?:\/\d(?:\.\d)?)?\s+|status(?:\s+code)?\s*[:=]\s*|error\s+)?([45]\d{2})(?=[\s:,\-]|$)/i

/**
 * 读一个错误的 HTTP 状态码（支持 `status` / `statusCode` / `response.status` / `error.status` / `cause.status`，
 * 以及形如 `"401 token is required"` / `"HTTP 429 ..."` 的协议前缀消息）。
 * @param {unknown} failure 失败对象。
 * @returns {number|undefined} HTTP 状态码。
 */
export function httpStatusOf(failure) {
  if (failure !== null && typeof failure === 'object') {
    const candidates = [
      failure.status,
      failure.statusCode,
      failure.response?.status,
      failure.response?.statusCode,
      failure.error?.status,
      failure.error?.statusCode,
      failure.cause?.status,
      failure.cause?.statusCode,
    ]
    for (const candidate of candidates) {
      const parsed = parseHttpStatus(candidate)
      if (parsed !== undefined) return parsed
    }
    for (const msg of [failure.message, failure.error?.message, failure.cause?.message]) {
      if (typeof msg !== 'string' || msg === '') continue
      const match = LEADING_HTTP_STATUS_RE.exec(msg)
      if (match) {
        const parsed = parseHttpStatus(match[1])
        if (parsed !== undefined) return parsed
      }
    }
  }
  return undefined
}

function clampRetryAfterSeconds(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return undefined
  const rounded = Math.ceil(seconds)
  if (!Number.isFinite(rounded) || rounded < MIN_RETRY_AFTER_SECONDS) return undefined
  return Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(MIN_RETRY_AFTER_SECONDS, rounded))
}

function parsePositiveFiniteNumber(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : undefined
  }
  if (typeof value === 'string') {
    const match = RETRY_AFTER_POSITIVE_NUM_RE.exec(value)
    if (!match) return undefined
    const parsed = Number(match[1])
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
  }
  return undefined
}

function parseRetryAfterValue(value, baseNowMs) {
  if (typeof value === 'number') {
    return clampRetryAfterSeconds(value)
  }
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed === '') return undefined

  const durationMatch = RETRY_AFTER_DURATION_RE.exec(trimmed)
  if (durationMatch) {
    const amount = Number(durationMatch[1])
    if (!Number.isFinite(amount) || amount <= 0) return undefined
    const unit = (durationMatch[2] ?? 's').toLowerCase()
    return clampRetryAfterSeconds(unit === 'ms' ? amount / 1000 : amount)
  }

  if (HTTP_DATE_IMF_RE.test(trimmed) || HTTP_DATE_RFC850_RE.test(trimmed) || HTTP_DATE_ASCTIME_RE.test(trimmed)) {
    const targetMs = Date.parse(trimmed)
    if (!Number.isFinite(targetMs)) return undefined
    const diffMs = targetMs - baseNowMs
    if (diffMs <= 0) return undefined
    return clampRetryAfterSeconds(diffMs / 1000)
  }

  return undefined
}

function readRetryAfterHeader(headers, baseNowMs) {
  if (headers === null || headers === undefined || typeof headers !== 'object') return undefined
  try {
    if (typeof headers.get === 'function') {
      const value = headers.get('retry-after') ?? headers.get('Retry-After')
      return parseRetryAfterValue(value, baseNowMs)
    }
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() !== 'retry-after') continue
      const raw = headers[key]
      const value = Array.isArray(raw) ? raw.find(item => item !== undefined && item !== null && String(item).trim() !== '') : raw
      const parsed = parseRetryAfterValue(value, baseNowMs)
      if (parsed !== undefined) return parsed
    }
  } catch {
    return undefined
  }
  return undefined
}

function collectFailureNodes(root) {
  if (root === null || root === undefined || typeof root !== 'object') return []
  const nodes = []
  const seen = new Set([root])
  const queue = [{ node: root, depth: 0 }]
  while (queue.length > 0 && nodes.length < RETRY_AFTER_MAX_NODES) {
    const { node, depth } = queue.shift()
    nodes.push(node)
    if (depth >= RETRY_AFTER_MAX_DEPTH) continue
    for (const key of ['response', 'error', 'cause']) {
      let child
      try {
        child = node[key]
      } catch {
        continue
      }
      if (child !== null && child !== undefined && typeof child === 'object' && !seen.has(child)) {
        seen.add(child)
        queue.push({ node: child, depth: depth + 1 })
      }
    }
  }
  return nodes
}

/**
 * 从上游错误对象或响应头提取 `Retry-After` 退避时长（整数秒，夹紧在 `[1, 3600]`）。
 * 0、负数、已过期 HTTP-date、NaN 或非支持格式一律返回 `undefined`，绝不透传原始字符串。
 * @param {unknown} failure 失败对象或错误实例。
 * @param {number} [nowMs=Date.now()] 当前毫秒时间戳（用于解析 HTTP-date）。
 * @returns {number|undefined} 夹紧后的整数退避秒数。
 */
export function retryAfterSecondsOf(failure, nowMs = Date.now()) {
  const nodes = collectFailureNodes(failure)
  if (nodes.length === 0) return undefined
  const baseNowMs = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now()

  // ① 显式秒字段优先。
  for (const node of nodes) {
    for (const key of ['retryAfterSeconds', 'retry_after_seconds']) {
      const sec = parsePositiveFiniteNumber(node[key])
      if (sec !== undefined) return clampRetryAfterSeconds(sec)
    }
  }

  // ② 显式毫秒字段。
  for (const node of nodes) {
    for (const key of ['providerRetryAfterMs', 'retryAfterMs', 'retry_after_ms']) {
      const ms = parsePositiveFiniteNumber(node[key])
      if (ms !== undefined) return clampRetryAfterSeconds(ms / 1000)
    }
  }

  // ③ 通用字段（支持数字秒、'15s'、'1500ms'、标准 HTTP-date）。
  for (const node of nodes) {
    for (const key of ['retryAfter', 'retry_after', 'retryDelay']) {
      const parsed = parseRetryAfterValue(node[key], baseNowMs)
      if (parsed !== undefined) return parsed
    }
  }

  // ④ HTTP 响应头中的 retry-after（兼容 Headers.get 与普通对象大小写键）。
  for (const node of nodes) {
    const fromHeader = readRetryAfterHeader(node.headers, baseNowMs)
    if (fromHeader !== undefined) return fromHeader
  }

  return undefined
}

/**
 * 判断一次失败是否属于客户端/鉴权 4xx 错误（含无数字状态码但 `failure.message` 含 unauthorized/forbidden 等生产形状）。
 * 429 限流不在此列（允许重试与换路）。
 * @param {object} [input] 失败信息。
 * @returns {boolean} 是否为不可重试的 4xx 客户端/凭据错误。
 */
export function isClientErrorFailure(input = {}) {
  const httpStatus = parseHttpStatus(input?.httpStatus) ?? httpStatusOf(input?.failure)
  if (httpStatus === 429) return false
  if (typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus <= 499) return true
  const exactCode = exactLlmFailureCode([input?.code, input?.failure?.code])
  if (exactCode !== undefined && LLM_CLIENT_ERROR_CODES.has(exactCode)) return true
  const reason = typeof input?.reason === 'string' ? input.reason : ''
  const code = typeof input?.code === 'string' ? input.code : ''
  const failureCodeStr = typeof input?.failure?.code === 'string' ? input.failure.code : ''
  const failureMsg = typeof input?.failure?.message === 'string' ? input.failure.message : ''
  const fullHint = `${reason} ${code} ${failureCodeStr} ${failureMsg}`.trim()
  return fullHint !== '' && CLIENT_ERROR_MARKERS.test(fullHint)
}

/**
 * 判断一次失败属于哪个类别。
 *
 * 判定顺序（先判超时，再判取消，再判 HTTP，最后才看文本）：
 * `runtime.js` 的阶段超时是**带标记的错误**（`phaseTimeout()`），不先判它，
 * 超时会被误标成「被取消」——这两者对用户意义完全不同（一个是等太久，一个是
 * 用户自己打断了）。
 *
 * @param {object} input 失败信息。
 * @param {string} [input.status] 工具结果状态（`unavailable` / `timeout` / `cancelled` / `invalid_output` / `truncated`）。
 * @param {string} [input.reason] 稳定失败原因码。
 * @param {string} [input.code] 上游稳定错误码。
 * @param {number} [input.httpStatus] HTTP 状态码。
 * @param {object} [input.failure] 上游失败对象（可能带 `status`）。
 * @param {boolean} [input.phaseTimeout] 是否是阶段超时（带标记的错误）。
 * @param {boolean} [input.cancelled] 是否被显式取消。
 * @returns {string} FAILURE_KIND 之一。
 */
export function classifyFailure(input = {}) {
  const status = typeof input.status === 'string' ? input.status : ''
  const reason = typeof input.reason === 'string' ? input.reason : ''
  const code = typeof input.code === 'string' ? input.code : ''
  const failureCodeStr = typeof input.failure?.code === 'string' ? input.failure.code : ''
  const failureMsg = typeof input.failure?.message === 'string' ? input.failure.message : ''
  const httpStatus = parseHttpStatus(input.httpStatus) ?? httpStatusOf(input.failure)
  const haystack = `${reason} ${code} ${failureCodeStr}`.trim()
  const fullHint = `${haystack} ${failureMsg}`.trim()

  // ① 超时优先于取消：两者对用户的意义完全不同。
  if (input.phaseTimeout === true) return FAILURE_KIND.TIMEOUT
  if (status === 'timeout') return FAILURE_KIND.TIMEOUT

  // ② 取消：用户新输入、插件卸载。
  if (status === 'cancelled' || input.cancelled === true) return FAILURE_KIND.CANCELLED

  // ③ 输出无法解析。
  if (status === 'invalid_output' || reason === 'advisor_emitted_tool_call') {
    return FAILURE_KIND.UNPARSABLE_OUTPUT
  }

  // ③' 输出撞了长度上限。
  if (status === 'truncated') return FAILURE_KIND.TRUNCATED_OUTPUT

  // ④ HTTP 状态码最可靠：429 → 限流；其它 4xx → 不可换路的客户端/鉴权错误；5xx → 服务错误。
  if (httpStatus === 429) return FAILURE_KIND.RATE_LIMITED
  if (typeof httpStatus === 'number' && httpStatus >= 400 && httpStatus <= 499) {
    return FAILURE_KIND.UNKNOWN
  }
  if (typeof httpStatus === 'number' && httpStatus >= 500 && httpStatus <= 599) {
    return FAILURE_KIND.SERVER_ERROR
  }

  // ④0 dsh-llm LLM_FAILURE_CODES 稳定机器码精确映射（严格全串相等，先于宽松文本线索）。
  const exactCode = exactLlmFailureCode([code, failureCodeStr])
  if (exactCode !== undefined) return LLM_FAILURE_CODE_KINDS[exactCode]

  // ④' 无数字状态码时先拦住明确客户端/鉴权错误（如 `{message:'unauthorized'}`、`{code:'FORBIDDEN'}`），绝不误判为可换路。
  if (CLIENT_ERROR_MARKERS.test(fullHint)) return FAILURE_KIND.UNKNOWN

  // ⑤ 稳定错误码/原因里的明确线索（此时状态码没说清楚，才看稳定标记）；
  //    消息文本只匹配不含裸数字 429 的明确限流协议短语，守住防误判边界。
  if (RATE_LIMIT_MARKERS.test(haystack) || RATE_LIMIT_MESSAGE_MARKERS.test(failureMsg)) {
    return FAILURE_KIND.RATE_LIMITED
  }
  if (SERVER_ERROR_MARKERS.test(haystack)) return FAILURE_KIND.SERVER_ERROR
  if (TIMEOUT_MARKERS.test(haystack)) return FAILURE_KIND.TIMEOUT

  // ⑥ 稳定原因码的显式映射（不猜文本；`provider_error` 无可判定状态码/标记时不盲目换路）。
  if (reason === 'provider_error') return FAILURE_KIND.UNKNOWN
  const mapped = REASON_KIND[reason]
  if (mapped !== undefined) return mapped

  // ⑦ 路由不可用：派发前就失败（凭据缺失、路由被拦、契约不满足）。
  if (status === 'unavailable') return FAILURE_KIND.ROUTE_UNAVAILABLE

  return FAILURE_KIND.UNKNOWN
}

/**
 * 读一次失败的用户可见文案。
 * @param {string} kind 失败类别。
 * @param {string} [lang='zh'] 语言。
 * @returns {string} 文案。
 */
export function failureText(kind, lang = 'zh') {
  const table = lang === 'en' ? FAILURE_TEXT_EN : FAILURE_TEXT
  const text = table[kind]
  if (typeof text === 'string') return text
  return table[FAILURE_KIND.UNKNOWN]
}

/**
 * 结合退避秒数与未闭合思考链等纯元数据，生成带可操作提示的失败文案（绝不含思考链原文）。
 * @param {string} kind 失败类别。
 * @param {object} [details={}] 纯结构化元数据（retryAfterSeconds / unclosedThinking 等）。
 * @param {string} [lang='zh'] 语言。
 * @returns {string} 用户可见文案。
 */
export function formatFailureText(kind, details = {}, lang = 'zh') {
  const info = details !== null && typeof details === 'object' ? details : {}
  if (kind === FAILURE_KIND.TRUNCATED_OUTPUT && info.unclosedThinking === true) {
    return lang === 'en'
      ? 'The advisor reached the output limit before closing its thinking block and produced no visible text; no advice was given this turn (consider lowering reasoningEffort or checking maxOutputTokens).'
      : '顾问在思考链未闭合前达到输出上限，未产出可见正文，本轮没有给出意见（建议适当降低 reasoningEffort 或检查 maxOutputTokens）。'
  }
  const base = failureText(kind, lang)
  if (kind === FAILURE_KIND.RATE_LIMITED
    && Number.isInteger(info.retryAfterSeconds)
    && info.retryAfterSeconds > 0) {
    const s = info.retryAfterSeconds
    return lang === 'en'
      ? `${base} (retry in ~${s}s or switch advisor route)`
      : `${base}（建议约 ${s} 秒后重试或切换顾问路由）`
  }
  if (kind === FAILURE_KIND.UNKNOWN) {
    const code = sanitizeFailureCode(info.failureCode)
    if (code !== undefined) {
      return lang === 'en' ? `${base} (code=${code})` : `${base}（code=${code}）`
    }
  }
  return base
}

/**
 * 白名单化失败短码：只接受 1–64 位机器码（字母/数字/下划线/连字符），其余一律丢弃。
 * 严禁把 `failure.message` 等自由正文当作短码透传（防回显密钥、本机路径或请求片段）。
 * @param {unknown} value 原始短码。
 * @returns {string|undefined} 合法机器码或 undefined。
 */
export function sanitizeFailureCode(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : undefined
}

/**
 * 统一生成「上游返回空正文（`empty_output`）」的排查文案（仅暴露计数与布尔线索，绝不含原文）。
 * 无任何思考链或输出 token 线索时返回 `undefined`，交由调用方按常规 `unparsable_output` 兜底。
 * @param {object|undefined} response 上游调用响应对象。
 * @param {object|undefined} usage 用量对象。
 * @param {string} [lang='zh'] 语言。
 * @returns {string|undefined} 可执行排查提示或 undefined。
 */
export function formatEmptyOutputFailureText(response, usage, lang = 'zh') {
  const res = response !== null && typeof response === 'object' ? response : {}
  const effectiveUsage = (usage !== null && typeof usage === 'object')
    ? usage
    : (res.usage !== null && typeof res.usage === 'object' ? res.usage : undefined)
  const reasoningChars = Number.isInteger(res.reasoningChars) && res.reasoningChars > 0
    ? res.reasoningChars : 0
  const reasoningTokens = Number.isInteger(effectiveUsage?.reasoningTokens) && effectiveUsage.reasoningTokens > 0
    ? effectiveUsage.reasoningTokens : 0
  const outputTokens = Number.isInteger(effectiveUsage?.outputTokens) && effectiveUsage.outputTokens > 0
    ? effectiveUsage.outputTokens : 0
  const unclosedThinking = res.unclosedThinking === true
  const reasoningObserved = res.reasoningObserved === true

  if (!unclosedThinking && !reasoningObserved && reasoningTokens === 0 && outputTokens === 0) {
    return undefined
  }

  if (lang === 'en') {
    const clues = []
    if (outputTokens > 0) clues.push(`consumed ${outputTokens} output tokens`)
    if (reasoningTokens > 0) clues.push(`${reasoningTokens} reasoning tokens`)
    if (reasoningChars > 0) clues.push(`observed ${reasoningChars} thinking chars`)
    if (unclosedThinking) clues.push('thinking block was unclosed')
    const lead = clues.length > 0 ? `upstream ${clues.join(', ')} ` : 'upstream emitted only reasoning output '
    return `${failureText(FAILURE_KIND.UNPARSABLE_OUTPUT, 'en')} (${lead}without visible text; output may have been spent on thinking — retry or lower reasoningEffort)`
  }

  const clues = []
  if (outputTokens > 0) clues.push(`上游消耗了 ${outputTokens} 个输出 token`)
  if (reasoningTokens > 0) clues.push(`含 ${reasoningTokens} 个思考 token`)
  if (reasoningChars > 0) clues.push(`观测到 ${reasoningChars} 字符思考输出`)
  if (unclosedThinking) clues.push('思考链未闭合')
  const lead = clues.length > 0 ? `${clues.join('，')}，但` : '上游仅产出思考内容，'
  return `${failureText(FAILURE_KIND.UNPARSABLE_OUTPUT, 'zh')}（${lead}未返回可见正文，可能全耗在思考链中；可重试或适当降低 reasoningEffort）`
}

/**
 * 读一次失败的用户可见文案，并带上稳定机器码（给 UI 与日志同时用）。
 * @param {string} kind 失败类别。
 * @param {string} [lang='zh'] 语言。
 * @returns {string} 文案。
 */
export function describeFailure(kind, lang = 'zh') {
  const code = failureCode(kind)
  const text = failureText(kind, lang)
  return `${text}（${code}）`
}

/**
 * 读一次失败类别对应的稳定机器码（给日志与统计用，不含上游原文）。
 * @param {string} kind 失败类别。
 * @returns {string} 机器码。
 */
export function failureCode(kind) {
  switch (kind) {
    case FAILURE_KIND.RATE_LIMITED: return 'RATE_LIMITED'
    case FAILURE_KIND.SERVER_ERROR: return 'SERVER_ERROR'
    case FAILURE_KIND.TIMEOUT: return 'TIMEOUT'
    case FAILURE_KIND.ROUTE_UNAVAILABLE: return 'ROUTE_UNAVAILABLE'
    case FAILURE_KIND.UNPARSABLE_OUTPUT: return 'UNPARSABLE_OUTPUT'
    case FAILURE_KIND.TRUNCATED_OUTPUT: return 'TRUNCATED_OUTPUT'
    case FAILURE_KIND.CANCELLED: return 'CANCELLED'
    default: return 'UNKNOWN_FAILURE'
  }
}

/**
 * 判断某类失败是否属于可重试的瞬态类别。
 * @param {string} kind 失败类别。
 * @returns {boolean} 是否可重试（多批审阅的批次补发使用）。
 */
export function isFallbackEligible(kind) {
  return FALLBACK_ELIGIBLE_KINDS.includes(kind)
}
