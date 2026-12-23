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
 * 本模块只描述**失败**路径，两者不共用字段、不共用判定路径：本模块的降级路由
 * （`fallbackRoute` 配置项）是「换一条路由重试」，与 `gates.fallback` 无关。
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
 * 判定为「可以换一条路由重试」的类别。
 *
 * 只包含**这次失败换个上游可能就好了**的情况：
 * - 限流（429）：换账号/换厂商即可；
 * - 5xx：换厂商即可；
 * - 路由不可用：原路由这次没起来，换一条可能能起来。
 *
 * 明确排除：
 * - 超时：同一个上游再试一次大概率还是超时，而且会把用户的等待时间翻倍；
 * - 输出无法解析：换路由也解决不了「模型没按格式输出」；
 * - 输出被截断：同一份请求换个上游重试，还是会撞同一个长度上限——白等一倍时间；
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

  // ④' 无数字状态码时先拦住明确客户端/鉴权错误（如 `{message:'unauthorized'}`、`{code:'FORBIDDEN'}`），绝不误判为可换路。
  if (CLIENT_ERROR_MARKERS.test(fullHint)) return FAILURE_KIND.UNKNOWN

  // ⑤ 稳定错误码/原因里的明确线索（此时状态码没说清楚，才看稳定标记）。
  if (RATE_LIMIT_MARKERS.test(haystack)) return FAILURE_KIND.RATE_LIMITED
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
 * 判断某类失败是否值得换一条路由重试。
 * @param {string} kind 失败类别。
 * @returns {boolean} 是否可降级重试。
 */
export function isFallbackEligible(kind) {
  return FALLBACK_ELIGIBLE_KINDS.includes(kind)
}

/**
 * 归一化一条降级路由配置（`provider/model`）。
 * @param {unknown} value 原始值。
 * @returns {{provider: string, model: string}|undefined} 路由；未配置时 undefined。
 */
export function normalizeFallbackRoute(value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (raw === '') return undefined
  const slash = raw.indexOf('/')
  if (slash <= 0 || slash >= raw.length - 1) return undefined
  const provider = raw.slice(0, slash).trim()
  const model = raw.slice(slash + 1).trim()
  if (provider === '' || model === '') return undefined
  return { provider, model }
}
