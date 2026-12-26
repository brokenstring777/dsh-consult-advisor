/**
 * 顾问路由连通性测活（供设置页「测试应答」按钮与 `/advisor test` 共用）。
 *
 * 复用真实 `requestAdvisor` 路由（标准无工具 LLM 请求），
 * 发一条极短探活提示词，返回通/不通、耗时、简短回显或稳定错误码。
 */

import { requestAdvisor } from './advisor-client.js'
import { normalizeAuditTemplate } from './audit-protocol.js'
import { REASONING_EFFORT_LEVELS, normalizeModelKey } from './config.js'
import { sanitizeFailureCode } from './failure.js'
import { dayKey } from './decision-log.js'
import { MAX_BODY_BYTES, READ_RATE_MAX_REQUESTS, READ_RATE_WINDOW_MS, createRateLimiter, rejectIfUntrusted, sendJson, sendRateLimited } from './http-route.js'
import { makePhaseSignal } from './runtime.js'

/** 测活 HTTP 路由路径。 */
export const PROBE_ROUTE_PATH = '/plugins/consult-advisor/test'

/** 轻量统计 HTTP 路由路径（只读元数据，绝不返回正文）。 */
export const STATS_ROUTE_PATH = '/plugins/consult-advisor/stats'

/** 测活默认超时（毫秒）。 */
export const DEFAULT_PROBE_TIMEOUT_MS = 45_000

/** 测活 HTTP 端点的默认限流窗口（毫秒）、窗口内最大次数与独立每日上限。 */
export const PROBE_RATE_WINDOW_MS = 60_000
export const PROBE_RATE_MAX_REQUESTS = 5
export const PROBE_DAILY_MAX_REQUESTS = 30

/** 允许的推理强度标准枚举（客户端/目录常见取值）与长度上限。 */
export const ALLOWED_PROBE_EFFORTS = Object.freeze(['', 'none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
const ALLOWED_PROBE_EFFORT_SET = new Set(ALLOWED_PROBE_EFFORTS)
const MAX_PROBE_EFFORT_LEN = 32
const SAFE_EFFORT_TOKEN_RE = /^[A-Za-z0-9._-]{0,32}$/

/**
 * 校验测活请求的 `reasoningEffort`：只接受空串、目录枚举或当前已配置值，并限制长度。
 * @param {unknown} value 请求值。
 * @param {string} [configured=''] 当前配置中的 reasoningEffort。
 * @returns {{ok: boolean, value: string}} 校验结果。
 */
export function validateProbeReasoningEffort(value, configured = '') {
  if (value === undefined || value === null) return { ok: true, value: '' }
  if (typeof value !== 'string') return { ok: false, value: '' }
  const trimmed = value.trim()
  if (trimmed.length > MAX_PROBE_EFFORT_LEN || !SAFE_EFFORT_TOKEN_RE.test(trimmed)) {
    return { ok: false, value: '' }
  }
  const normalizedConfigured = typeof configured === 'string' ? configured.trim() : ''
  if (ALLOWED_PROBE_EFFORT_SET.has(trimmed.toLowerCase())) {
    return { ok: true, value: trimmed.toLowerCase() }
  }
  if (normalizedConfigured !== '' && trimmed === normalizedConfigured) {
    return { ok: true, value: trimmed }
  }
  return { ok: false, value: '' }
}

/**
 * 发一次真实极短探活请求，验证顾问模型能否正常应答。
 * @param {object} ctx 宿主上下文（需要 ctx.llm）。
 * @param {{
 *   provider: string,
 *   model: string,
 *   reasoningEffort?: string,
 *   timeoutMs?: number,
 *   maxTokens?: number,
 *   signal?: AbortSignal,
 * }} options 测活参数。
 * @returns {Promise<{
 *   ok: boolean,
 *   status: string,
 *   route: string,
 *   durationMs: number,
 *   replyPreview?: string,
 *   reason?: string,
 *   code?: string,
 *   httpStatus?: number,
 * }>} 测活结果。
 */
export async function probeAdvisorRoute(ctx, options = {}) {
  const provider = typeof options.provider === 'string' ? options.provider.trim() : ''
  const model = typeof options.model === 'string' ? options.model.trim() : ''
  const effortCheck = validateProbeReasoningEffort(options.reasoningEffort, options.configuredReasoningEffort)
  if (!effortCheck.ok) {
    return {
      ok: false,
      status: 'bad_request',
      route: provider !== '' && model !== '' ? `${provider}/${model}` : '',
      durationMs: 0,
      reason: 'invalid_reasoning_effort',
    }
  }
  const reasoningEffort = effortCheck.value
  const route = provider !== '' && model !== '' ? `${provider}/${model}` : ''

  if (provider === '' || model === '') {
    return {
      ok: false,
      status: 'not_configured',
      route,
      durationMs: 0,
      reason: 'advisor_route_not_configured',
    }
  }
  if (typeof ctx?.llm?.prepareCall !== 'function') {
    return {
      ok: false,
      status: 'unavailable',
      route,
      durationMs: 0,
      reason: 'llm_service_unavailable',
    }
  }

  const timeoutMs = Number.isSafeInteger(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : DEFAULT_PROBE_TIMEOUT_MS
  const window = makePhaseSignal(options.signal ? [options.signal] : [], timeoutMs, 'probe')
  const startedAt = Date.now()
  try {
    const response = await requestAdvisor(ctx, {
      provider,
      model,
      reasoningEffort,
      ...(Number.isSafeInteger(options.maxTokens) && options.maxTokens > 0 ? { maxTokens: options.maxTokens } : {}),
      payloadText: 'Connectivity check from DSH advisor settings. Reply with: OK',
      images: [],
      reviewProfile: 'probe',
      advisorMode: 'probe',
      signal: window.signal,
    })
    const durationMs = Date.now() - startedAt
    const rawCode = response.code ?? response.failure?.code
    const code = sanitizeFailureCode(rawCode)
    const httpStatus = Number.isInteger(response.httpStatus)
      ? response.httpStatus
      : (Number.isInteger(response.failure?.status) ? response.failure.status : undefined)
    const retryAfterSeconds = Number.isInteger(response.retryAfterSeconds) && response.retryAfterSeconds > 0
      ? response.retryAfterSeconds
      : undefined
    const reasoningMeta = {
      ...(response.reasoningObserved ? { reasoningObserved: true } : {}),
      ...(response.reasoningChars > 0 ? { reasoningChars: response.reasoningChars } : {}),
      ...(response.unclosedThinking ? { unclosedThinking: true } : {}),
    }
    if (response.status === 'ok' && response.incompleteOutput !== true) {
      const replyPreview = String(response.text ?? '').trim().replace(/\s+/g, ' ').slice(0, 80)
      if (replyPreview === '') {
        return {
          ok: false,
          status: 'invalid_output',
          route,
          durationMs,
          reason: response.reasoningObserved ? 'empty_output_after_reasoning' : 'empty_probe_output',
          ...reasoningMeta,
        }
      }
      return {
        ok: true,
        status: 'ok',
        route,
        durationMs,
        replyPreview,
      }
    }
    if (response.status === 'ok' && response.incompleteOutput === true) {
      return {
        ok: false,
        status: 'incomplete',
        route,
        durationMs,
        reason: response.outputIncompleteReason ?? 'incomplete_probe_output',
        ...(code === undefined ? {} : { code }),
        ...(httpStatus === undefined ? {} : { httpStatus }),
        ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
        ...reasoningMeta,
      }
    }
    return {
      ok: false,
      status: response.status,
      route,
      durationMs,
      reason: response.reason ?? 'probe_failed',
      ...(code === undefined ? {} : { code }),
      ...(httpStatus === undefined ? {} : { httpStatus }),
      ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
      ...reasoningMeta,
    }
  } catch {
    return {
      ok: false,
      status: window.signal.aborted ? 'timeout' : 'unavailable',
      route,
      durationMs: Date.now() - startedAt,
      reason: window.signal.aborted ? 'probe_timeout' : 'probe_error',
    }
  } finally {
    window.dispose()
  }
}


/**
 * 测活端点的严格 JSON 对象读取：空体、坏 JSON、非对象（null/数组/标量）都显式拒绝；
 * 与通用 readJsonBody（空体视为 {}）不同，避免 probe 把缺失 body 误当成无 sessionId 的请求。
 */
function readProbeJsonObject(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let settled = false
    const fail = error => {
      if (settled) return
      settled = true
      reject(error)
    }
    const bad = (status, reason) => {
      const error = new Error(reason)
      error.status = status
      return error
    }
    req.on('data', chunk => {
      if (settled) return
      total += chunk.length
      if (total > MAX_BODY_BYTES) {
        fail(bad(413, 'body_too_large'))
        req.pause?.()
        req.destroy?.()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (raw === '') {
        fail(bad(400, 'empty_body'))
        return
      }
      let parsed
      try {
        parsed = JSON.parse(raw)
      } catch {
        fail(bad(400, 'invalid_json'))
        return
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        fail(bad(400, 'invalid_body'))
        return
      }
      settled = true
      resolve(parsed)
    })
    req.on('error', error => fail(error))
  })
}

/**
 * 在宿主 webServer 上注册测活路由（`POST /plugins/consult-advisor/test`）。
 * 若当前环境没有 webServer，则静默跳过并返回空清理函数。
 * @param {object} ctx 宿主上下文。
 * @param {() => object} _readConfig 已废弃的全局配置读取器；保留位置兼容，探活不再使用全局路由。
 * @returns {() => void} 清理函数。
 */
export function registerProbeRoute(ctx, _readConfig, options = {}) {
  if (typeof ctx?.inject !== 'function') return () => {}
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const rateWindowMs = Number.isSafeInteger(options.rateWindowMs) && options.rateWindowMs > 0
    ? options.rateWindowMs
    : PROBE_RATE_WINDOW_MS
  const rateMax = Number.isSafeInteger(options.rateMax) && options.rateMax > 0
    ? options.rateMax
    : PROBE_RATE_MAX_REQUESTS
  const dailyMax = Number.isSafeInteger(options.dailyMax) && options.dailyMax > 0
    ? options.dailyMax
    : PROBE_DAILY_MAX_REQUESTS
  let disposed = false
  let disposeRoute
  let disposeInject
  let inFlight = false
  let dailyDay = ''
  let dailyUsed = 0
  const limiter = createRateLimiter({ windowMs: rateWindowMs, max: rateMax, now })
  try {
    disposeInject = ctx.inject(['webServer'], scope => {
      if (disposed) return
      const webServer = scope?.webServer ?? (typeof scope?.get === 'function' ? scope.get('webServer') : undefined)
      if (typeof webServer?.register !== 'function') return
      disposeRoute?.()
      disposeRoute = webServer.register({
        kind: 'exact',
        path: PROBE_ROUTE_PATH,
        handler: async (req, res, peer) => {
          const rejected = rejectIfUntrusted(ctx, req, peer)
          if (rejected !== undefined) {
            sendJson(res, rejected, { ok: false, status: 'forbidden', reason: 'untrusted_request' })
            return
          }
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, status: 'method_not_allowed', reason: 'post_required' })
            return
          }
          // 限流、独立日上限与在途并发闸门前移至读 body 之前，且 inFlight 同步占位、finally 释放。
          if (inFlight) {
            sendRateLimited(res, 'probe_in_progress', 1)
            return
          }
          const today = dayKey(now())
          if (dailyDay !== today) {
            dailyDay = today
            dailyUsed = 0
          }
          if (dailyUsed >= dailyMax) {
            sendRateLimited(res, 'probe_daily_limit', 60)
            return
          }
          if (typeof options.budgetCheck === 'function') {
            const budget = options.budgetCheck()
            if (budget && budget.allowed === false) {
              sendRateLimited(res, 'budget_exhausted', 60)
              return
            }
          }
          if (!limiter.take()) {
            sendRateLimited(res, 'rate_limited', limiter.retryAfterSeconds())
            return
          }
          inFlight = true
          const controller = new AbortController()
          const onClose = () => {
            if (!res.writableEnded) controller.abort(new Error('client_disconnected'))
          }
          try {
            let body
            try {
              body = await readProbeJsonObject(req)
            } catch (error) {
              const status = error?.status ?? 400
              sendJson(res, status, { ok: false, status: 'bad_request', reason: error?.message ?? 'invalid_body', routeScope: 'session' })
              return
            }
            // 按对话自决：测活端点必须绑定一个真实存在的本对话；缺失/空白 sessionId、
            // 空体或坏 JSON 一律拒绝，不再降级到全局 legacy 路由派发。
            const rawSessionId = body.sessionId
            if (typeof rawSessionId !== 'string' || rawSessionId.trim() === '') {
              sendJson(res, 400, { ok: false, status: 'bad_request', reason: 'session_id_required', routeScope: 'session' })
              return
            }
            const sessionId = rawSessionId.trim()
            if (typeof options.readSessionConfig !== 'function') {
              sendJson(res, 503, { ok: false, status: 'unavailable', reason: 'session_probe_unavailable', routeScope: 'session' })
              return
            }
            let config
            try {
              config = options.readSessionConfig(sessionId)
            } catch {
              config = undefined
            }
            if (config === null || config === undefined || typeof config !== 'object') {
              sendJson(res, 404, { ok: false, status: 'not_found', reason: 'session_not_found', routeScope: 'session', sessionId })
              return
            }
            const routeScope = 'session'
            const reqProvider = typeof body.provider === 'string' ? body.provider.trim() : ''
            const reqModel = typeof body.model === 'string' ? body.model.trim() : ''
            const provider = reqProvider !== '' ? reqProvider : config.provider
            const model = reqModel !== '' ? reqModel : config.model
            // 路由白名单：只允许探测当前已配置的顾问路由，
            // 防止本机未授权方借助宿主凭据探测任意 provider/model。
            if (reqProvider !== '' || reqModel !== '') {
              const requestedKey = normalizeModelKey(provider, model)
              const configuredKey = normalizeModelKey(config.provider, config.model)
              const allowed = requestedKey !== '' && requestedKey === configuredKey
              if (!allowed) {
                sendJson(res, 403, { ok: false, status: 'forbidden', reason: 'route_not_allowed' })
                return
              }
            }
            const effortInput = body.reasoningEffort !== undefined ? body.reasoningEffort : config.reasoningEffort
            const effortCheck = validateProbeReasoningEffort(effortInput, config.reasoningEffort)
            if (!effortCheck.ok) {
              sendJson(res, 400, { ok: false, status: 'bad_request', reason: 'invalid_reasoning_effort' })
              return
            }
            dailyUsed += 1
            // `req` 在 readJsonBody 后已读完销毁（Node 20+ autoDestroy），断连信号需绑在 `res` 上。
            res.on?.('close', onClose)
            const result = await probeAdvisorRoute(ctx, {
              provider,
              model,
              reasoningEffort: effortCheck.value,
              configuredReasoningEffort: config.reasoningEffort,
              signal: controller.signal,
            })
            if (!res.writableEnded) {
              sendJson(res, 200, {
                ...result,
                routeScope,
                sessionId,
              })
            }
          } finally {
            inFlight = false
            res.off?.('close', onClose)
          }
        },
      })
    })
  } catch (error) {
    ctx.logger?.warn?.('consult-advisor: 注册测活路由失败：%s', String(error))
  }
  return () => {
    disposed = true
    if (typeof disposeInject === 'function') disposeInject()
    else if (typeof disposeInject?.dispose === 'function') disposeInject.dispose()
    disposeInject = undefined
    disposeRoute?.()
    disposeRoute = undefined
  }
}

/** 独立复核允许通过统计端点透出的状态枚举。 */
const STATS_AUDIT_STATES = new Set(['none', 'pending', 'armed', 'in_flight', 'delivered', 'closed', 'expired'])
const STATS_MODEL_EFFORT_SET = new Set(REASONING_EFFORT_LEVELS)
const STATS_MODEL_EFFORT_MAX = 10

/**
 * 把当前模型的思考档位列表白名单化：只保留合法枚举内的非空字符串，去重且最多 10 项。
 * @param {unknown} raw 原始档位数组。
 * @returns {string[]|undefined} 白名单档位；无有效项时返回 undefined（不透出该字段）。
 */
function sanitizeModelEfforts(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  const out = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const level = item.trim()
    if (level === '' || !STATS_MODEL_EFFORT_SET.has(level) || out.includes(level)) continue
    out.push(level)
    if (out.length >= STATS_MODEL_EFFORT_MAX) break
  }
  return out.length > 0 ? out : undefined
}

/**
 * 把独立复核状态裁剪为纯元数据白名单：只保留状态枚举、模板枚举与可选过期时间戳，
 * 绝不透出 `reason` 等自由文本或任何会话正文。
 * @param {unknown} raw 原始状态快照。
 * @returns {{state: string, template: string, expiresAt?: number}|undefined} 可公开元数据。
 */
function sanitizeAuditStatus(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const state = typeof raw.state === 'string' && STATS_AUDIT_STATES.has(raw.state) ? raw.state : ''
  if (state === '') return undefined
  const template = normalizeAuditTemplate(raw.template) ?? 'general'
  const expiresAt = typeof raw.expiresAt === 'number' && Number.isFinite(raw.expiresAt) && raw.expiresAt > 0
    ? raw.expiresAt
    : 0
  return {
    state,
    template,
    ...(expiresAt > 0 ? { expiresAt } : {}),
  }
}

/**
 * 在宿主 webServer 上注册轻量统计只读路由（`GET /plugins/consult-advisor/stats`）。
 * 仅返回元数据（调用次数、成败、耗时、累计 token 与最近状态），绝不返回任何正文。
 * @param {object} ctx 宿主上下文。
 * @param {{globalStats?: () => object, statsOf?: (sessionId: string) => object|undefined}} runtime 运行时对象。
 * @param {{rateWindowMs?: number, rateMax?: number, now?: () => number, auditSummary?: () => object,
 *   readAuditStatus?: (sessionId: string) => object|undefined,
 *   readModelEfforts?: (sessionId: string) => Promise<string[]|undefined>|string[]|undefined}} [options] 限流参数（默认每分钟 120 次）；
 *   auditSummary 为只读登记状态汇总；readAuditStatus 为按会话读取独立复核状态（只透出白名单元数据）；
 *   readModelEfforts 为按会话读取当前顾问模型真实思考档位（只透出合法档位白名单数组）。
 * @returns {() => void} 清理函数。
 */
export function registerStatsRoute(ctx, runtime, options = {}) {
  if (typeof ctx?.inject !== 'function') return () => {}
  let disposed = false
  let disposeRoute
  let disposeInject
  const limiter = createRateLimiter({
    windowMs: Number.isSafeInteger(options.rateWindowMs) && options.rateWindowMs > 0
      ? options.rateWindowMs
      : READ_RATE_WINDOW_MS,
    max: Number.isSafeInteger(options.rateMax) && options.rateMax > 0
      ? options.rateMax
      : READ_RATE_MAX_REQUESTS,
    now: options.now,
  })
  try {
    disposeInject = ctx.inject(['webServer'], scope => {
      if (disposed) return
      const webServer = scope?.webServer ?? (typeof scope?.get === 'function' ? scope.get('webServer') : undefined)
      if (typeof webServer?.register !== 'function') return
      disposeRoute?.()
      disposeRoute = webServer.register({
        kind: 'exact',
        path: STATS_ROUTE_PATH,
        handler: async (req, res, peer) => {
          const rejected = rejectIfUntrusted(ctx, req, peer)
          if (rejected !== undefined) {
            sendJson(res, rejected, { ok: false, status: 'forbidden', reason: 'untrusted_request' })
            return
          }
          if (req.method !== 'GET') {
            sendJson(res, 405, { ok: false, status: 'method_not_allowed', reason: 'get_required' })
            return
          }
          if (!limiter.take()) {
            sendRateLimited(res)
            return
          }
          let sessionId = ''
          try {
            const parsedUrl = new URL(String(req.url ?? STATS_ROUTE_PATH), 'http://127.0.0.1')
            sessionId = (parsedUrl.searchParams.get('sessionId') ?? '').trim()
          } catch {
            sessionId = ''
          }
          const global = typeof runtime?.globalStats === 'function' ? runtime.globalStats() : null
          const session = sessionId !== '' && typeof runtime?.statsOf === 'function'
            ? runtime.statsOf(sessionId)
            : undefined
          const auditRegistration = typeof options?.auditSummary === 'function' ? options.auditSummary() : undefined
          let rawAuditStatus
          if (sessionId !== '' && typeof options?.readAuditStatus === 'function') {
            try {
              rawAuditStatus = options.readAuditStatus(sessionId)
            } catch {
              rawAuditStatus = undefined
            }
          }
          const audit = sanitizeAuditStatus(rawAuditStatus)
          let rawModelEfforts
          if (sessionId !== '' && typeof options?.readModelEfforts === 'function') {
            try {
              rawModelEfforts = await options.readModelEfforts(sessionId)
            } catch {
              rawModelEfforts = undefined
            }
          }
          const modelEfforts = sanitizeModelEfforts(rawModelEfforts)
          sendJson(res, 200, {
            ok: true,
            global: auditRegistration === undefined || global === null || typeof global !== 'object'
              ? global
              : { ...global, auditRegistration },
            ...(session === undefined ? {} : { session }),
            ...(audit !== undefined && (audit.state !== 'none' || session !== undefined) ? { audit } : {}),
            ...(modelEfforts !== undefined ? { modelEfforts } : {}),
          })
        },
      })
    })
  } catch (error) {
    ctx.logger?.warn?.('consult-advisor: 注册统计路由失败：%s', String(error))
  }
  return () => {
    disposed = true
    if (typeof disposeInject === 'function') disposeInject()
    else if (typeof disposeInject?.dispose === 'function') disposeInject.dispose()
    disposeInject = undefined
    disposeRoute?.()
    disposeRoute = undefined
  }
}
