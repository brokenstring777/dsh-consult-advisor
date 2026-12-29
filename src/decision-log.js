/**
 * 决策日志（append-only JSONL）：把每次顾问介入的**元数据**落到磁盘，
 * 让「这个顾问到底有没有用」变成可跨会话汇总的事实，而不是内存里的一个数字。
 *
 * 为什么只记元数据 + 建议哈希
 * ----------------------------
 * 建议正文是顾问对**这一段对话**的评价，里面可能有用户的话、路径、代码片段。
 * 落盘就等于把它复制到一个不受会话保留策略管辖的地方。所以这里只写：
 *
 *   - 何时、哪个会话、哪一轮、走的是哪条通道（tool / proactive / finalReview）；
 *   - **哪一版插件**写的（`pluginVersion`，semver 或 `unknown`）——跨版本长历史
 *     必须先解决数据归属，否则新旧混在一起无法对照；
 *   - 结局（advice / no_concerns / failed）与顾问自己的 verdict；
 *   - 耗时与 token 用量（成本口径）；
 *   - 建议正文的 **SHA-256 前 12 位**——足以判断「同一段建议是否重复出现」，
 *     又无法还原正文。
 *   - 严重度门限的**计数**（各档 finding 条数、被丢弃条数、门限取值）——
 *     同样只有数字与固定枚举，正文一个字节都不进盘（见 `normalizeSeverityMeta`）。
 *
 * 追加三种记录：
 *   - `{ kind: 'decision', ... }`：一次顾问介入的结局；
 *   - `{ kind: 'response', id, response, disposition? }`：建议后的行为证据或明确处置；
 *   - `{ kind: 'delivery', id, state }`：这条建议**送没送到**主模型
 *     （`committed` 已提交 / `confirmed` 会话事件确认 / `failed` 提交失败）。
 *     「顾问给出了建议」不等于「主模型收到了建议」，两者必须分开记。
 *
 * 日预算按**已真实派发**计（`isDispatchedDecision`）：已发往上游的成功与失败/超时/取消
 * 均计入日次数与已知 token；前置闸门拦截、未确认、内容阻断等未派发早退（`dispatched: false`）
 * 与送达记录不占额度。
 *
 * 轮转
 * ----
 * 按字节数轮转，保留最近 N 个文件。历史文件用 `decisions.1.jsonl` 这样的序号名，
 * 越靠前越旧。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path'
import { DISPOSITIONS, RESPONSE } from './adoption.js'
import { REASONING_EFFORT_LEVELS } from './config.js'
import { INPUT_TRUNCATION_CAUSES, OUTPUT_TRUNCATION_CAUSES } from './advisor-protocol.js'
import { AUDIT_TEMPLATES } from './audit-protocol.js'
import { CONTEXT_STRATEGIES } from './context-budget.js'
import { BATCH_SKIP_REASONS } from './result.js'
import { COVERAGE_GAPS, COVERAGE_STATUSES } from './evidence-inventory.js'
import { normalizePluginVersion, pluginVersion, UNKNOWN_PLUGIN_VERSION } from './plugin-version.js'
import {
  BRIDGE_VIS_SET,
  BUDGET_SOURCE_SET,
  COLLECTION_SET,
  GENERATION_SET,
  HOST_VIS_SET,
  LOCAL_SET,
  OUTPUT_DIAGNOSTIC_REASONS,
  OUTPUT_INCOMPLETE_REASONS,
  HOST_MAX_TOKEN_SOURCES,
  REASONING_EFFORT_SOURCES,
} from './output-integrity.js'

/** 默认日志文件名。 */
const LOG_NAME = 'decisions.jsonl'

/**
 * 解析 DSH 主目录。
 *
 * 与宿主 `@deepseek-ai/dsh-home-paths` 的口径一致：显式路径优先，其次环境变量，
 * 最后是 `~/.dsh`；空串环境变量视为未设置（不能把主目录指到当前工作目录）。
 *
 * @returns {string} 主目录绝对路径。
 */
export function resolveDshHome() {
  const configured = process.env.DSH_HOME
  if (typeof configured === 'string') {
    const trimmed = configured.trim()
    if (trimmed !== '' && isAbsolute(trimmed)) return normalize(trimmed)
  }
  return join(homedir(), '.dsh')
}

/**
 * 决策日志的默认目录：`$DSH_HOME/consult-advisor/`。
 * @returns {string} 目录绝对路径。
 */
export function decisionsDir() {
  return join(resolveDshHome(), 'consult-advisor')
}

/**
 * 严重度元数据的字段白名单：只允许计数与固定枚举，**绝不落正文**。
 *
 * 严重度门限（结构化 findings）要求日志记住「每条 finding 的严重度」与
 * 「被丢弃/打回的条数」，但正文一个字都不能进盘。所以这里做**写入侧**的白名单：
 * 认不出的键直接丢掉，数值取整且不许为负，枚举只认固定几个值。
 */

/** 允许落盘的严重度计数键。 */
const SEVERITY_COUNT_KEYS = Object.freeze(['blocker', 'concern', 'nit', 'unknown'])

/** 允许落盘的门限取值。 */
const SEVERITY_GATE_VALUES = Object.freeze(['severity', 'fallback', 'silent', 'invalid', 'partial', 'none'])

/**
 * 独立复核（audit）元数据的**写入侧白名单**：同样只允许固定枚举、非负整数与短哈希。
 *
 * 证据包版本是「被选材料」的哈希（不可还原正文），谱系与隔离口径是固定枚举，
 * 计数是整数。任何未登记的键、任何像正文的字符串都进不了盘。
 */

/** 协议（阶段说明归尾注，协议才决定这轮是 solve 还是 audit）。 */
const AUDIT_PROTOCOLS = new Set(['solve', 'audit', 'checkpoint', 'silent-review'])
/** 阶段。 */
const AUDIT_STAGES = new Set(['blind', 'compare'])
/** 领域检查清单模板白名单。 */
const AUDIT_TEMPLATE_SET = new Set(AUDIT_TEMPLATES)
/** 隔离口径：如实标注，绝不写「双方独立形成」这种结论。 */
const AUDIT_ISOLATION = new Set(['input_isolated', 'assisted_main', 'anchored_source', 'selected_evidence', 'user_edited', 'unknown'])
/** 谱系：首版只有 unknown（本机拿不到家族证明）。 */
const AUDIT_FAMILY = new Set(['same', 'different', 'unknown'])
/** 复核未完成的原因码。 */
const AUDIT_PARTIAL = new Set([
  'max_tokens', 'collection_limit', 'local_clip', ...OUTPUT_INCOMPLETE_REASONS,
  'input_truncated', 'images_missing',
  'insufficient_evidence', 'capacity_exceeded', 'refs_dropped', 'checklist_incomplete',
  'unverified_edited_evidence',
  'synthesis_condensed', 'privacy_summary', 'empty_inventory',
])
/** 终态原因码（`delivered` / `resolved` / `unresolved` 与全部「未执行」原因）。 */
const AUDIT_TERMINALS = new Set([
  'registered', 'delivered', 'resolved', 'unresolved', 'revoked', 'expired', 'interrupted',
  'cancelled', 'superseded', 'timeout', 'confirmation_timeout', 'declined', 'not_confirmed',
  'blocked_content', 'invalid_output', 'insufficient_evidence', 'unstructured_output',
  'handoff_failed', 'advisor_failed', 'advisor_disabled', 'policy_off', 'route_missing',
  'route_blocked', 'family_unverified', 'budget_exhausted', 'busy', 'no_evidence',
  'not_applicable', 'out_of_scope',
])
/** 允许落盘的计数键。 */
const AUDIT_COUNT_KEYS = Object.freeze(['evidence', 'excluded', 'omitted', 'risks', 'unresolved', 'receipts'])
/** 证据包版本形状：`ev<数字>-(edited-)?<hex>`。 */
const PACK_VERSION_RE = /^ev\d+-(?:edited-)?[0-9a-f]{6,64}$/

/** 写入侧按记录类型整体白名单化的固定枚举表（绝不落自由正文）。 */
const LOG_CHANNELS = new Set(['tool', 'proactive', 'finalReview', 'audit'])
/** 明确未到达物理 LLM 派发的前置拦截状态（兼容缺 `dispatched` 字段的历史日志）。 */
const PRE_DISPATCH_STATUSES = new Set([
  'blocked_content', 'not_confirmed', 'not_applicable', 'busy', 'turn_limit',
  'declined', 'interrupted', 'confirmation_timeout', 'policy_off', 'advisor_disabled',
  'out_of_scope', 'route_missing', 'route_blocked', 'family_unverified', 'budget_exhausted',
  'no_evidence', 'revoked', 'expired',
])
const LOG_STATUSES = new Set([
  // 前置拦截状态一并入白名单：否则 status 落盘被剥除，读回后会被误判为已派发而虚增日预算。
  ...PRE_DISPATCH_STATUSES,
  'ok', 'unavailable', 'provider_error', 'invalid_output', 'timeout', 'cancelled', 'stale',
  'blocked_content', 'not_confirmed', 'not_applicable', 'busy', 'turn_limit',
  'handoff_failed', 'truncated', 'interrupted', 'declined', 'superseded', 'unknown',
  // audit 未传 extra.status 而直接作为 status 落盘的终态（前置构建期失败也会落此值）。
  'advisor_failed',
])

/**
 * 判断一条 decision 记录是否属于**已真实派发**的顾问调用。
 *
 * - 显式 `dispatched: true` / `false` 具有最高优先级；
 * - 兼容缺 `dispatched` 字段的旧日志：明确属于前置拦截的状态不计，其余（含 ok / timeout /
 *   unavailable / invalid_output / cancelled 等真实派发结局）一律计入。
 * @param {object|undefined} record decision 记录或调用摘要。
 * @returns {boolean} 是否已真实派发。
 */
export function isDispatchedDecision(record) {
  if (record === null || typeof record !== 'object') return false
  if (record.dispatched === false) return false
  if (record.dispatched === true) return true
  if (typeof record.status === 'string' && PRE_DISPATCH_STATUSES.has(record.status)) return false
  return true
}
const LOG_OUTCOMES = new Set([
  'advice', 'partial', 'no_concerns', 'gated', 'audit', 'audit_incomplete',
  'failed', 'blocked', 'not_confirmed', 'superseded', 'handoff_failed', 'physical_attempt',
])
const LOG_VERDICTS = new Set([
  'on_track', 'issues_found', 'insufficient_evidence', 'advice', 'no_concerns',
  'gated', 'partial', 'audit', 'audit_incomplete', 'unknown',
])
const LOG_FAILURE_KINDS = new Set([
  'rate_limited', 'server_error', 'timeout', 'route_unavailable',
  'unparsable_output', 'truncated_output', 'cancelled', 'unknown',
])
const LOG_STRATEGIES = new Set(['minimax', 'breakthrough', 'proactive'])
const LOG_PHASES = new Set(['plan', 'stuck', 'pivot', 'final', 'solve', 'decide', 'review'])
const LOG_TRIGGERS = new Set(['manual', 'stuck_nudge', 'periodic', 'final', 'proactive_fallback', 'explicit_audit'])
const LOG_COMPAT = new Set(['legacy_default'])
const LOG_DECISION_REASONS = new Set(['focus_too_long'])
const LOG_NUDGE_EXPOSURE = new Set(['injected', 'candidate_only', 'none', 'unknown'])
const LOG_CONTEXT_MODES = new Set(['full', 'compact'])
const LOG_WORK_UNITS = new Set(['tools', 'activity'])
const LOG_RESPONSES = new Set(['write', 'rewrite', 'none'])
const LOG_EVIDENCE = new Set(Object.values(RESPONSE))
const LOG_DELIVERY_STATES = new Set(['committed', 'confirmed', 'failed'])
const LOG_DELIVERY_REASONS = new Set(['no_inject_api', 'inject_failed'])
const LOG_DELIVERY_CLASSES = new Set(['final', 'answer', 'interim', 'none'])
const LOG_STUCK_TYPES = new Set(['A', 'B', 'AB'])
const LOG_STUCK_SIGNAL_KINDS = new Set(['consecutive_errors', 'test_failures', 'file_write_churn', 'repeat_call'])
const LOG_STUCK_CENSOR_REASONS = new Set([
  'none', 'turn_ended', 'user_message', 'signal_disappeared', 'verification_recovered',
  'consult_dispatched', 'budget_exhausted', 'strategy_changed',
])
export const TURN_SKIP_REASONS = Object.freeze([
  'advisor_off', 'outside_scope', 'no_work', 'declined', 'covered',
  'interim_skipped', 'budget_exhausted', 'audit_only', 'none',
])
const LOG_SKIP_REASONS = new Set(TURN_SKIP_REASONS)
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
const HASH_RE = /^[0-9a-f]{6,64}$/
/** 失败短码严格白名单：仅 1–64 位机器码，拒绝空格/换行/路径等自由文本。 */
const FAILURE_CODE_RE = /^[A-Za-z0-9_-]{1,64}$/

const MAX_LOG_TOKENS = 100_000_000
const MAX_LOG_DURATION_MS = 86_400_000
const MAX_LOG_BYTES = 100_000_000
const MAX_LOG_COUNT = 1_000_000
const MAX_PARTIAL_REASONS = 16

function safeToken(value, maxLen = 128) {
  if (typeof value !== 'string') return undefined
  if (value.length > maxLen || /[\r\n\u0000-\u001f]/.test(value)) return undefined
  return value
}

function nonNegInt(value, max = MAX_LOG_COUNT) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  return Math.min(Math.floor(value), max)
}

function normalizePartialList(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const out = []
  for (const item of list) {
    if (typeof item !== 'string' || !AUDIT_PARTIAL.has(item) || seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length >= MAX_PARTIAL_REASONS) break
  }
  return out
}

function enumOf(value, set) {
  return typeof value === 'string' && set.has(value) ? value : undefined
}

function normalizeInputTruncation(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  if (!Array.isArray(value.causes)) return undefined
  const causes = INPUT_TRUNCATION_CAUSES.filter(cause => value.causes.includes(cause))
  if (!causes.length) return undefined
  // clippedItems 含动态工具名，只供即时展示；日志只保存固定原因和数字。
  const out = { causes }
  for (const key of [
    'omittedMessages', 'contentClippedMessages', 'argsClippedMessages', 'compactedMessages',
    'tierDroppedMessages', 'imagesDropped',
  ]) {
    const count = nonNegInt(value[key])
    if (count !== undefined) out[key] = count
  }
  for (const key of ['maxConversationBytes', 'transcriptBytesBefore', 'transcriptBytesAfter']) {
    const bytes = nonNegInt(value[key], MAX_LOG_BYTES)
    if (bytes !== undefined) out[key] = bytes
  }
  return out
}

function normalizeFocusLimit(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const out = {}
  for (const key of ['actualCodePoints', 'maxCodePoints', 'excessCodePoints']) {
    const count = nonNegInt(value[key])
    if (count !== undefined) out[key] = count
  }
  return Object.keys(out).length > 0 ? out : undefined
}

const COVERAGE_STATUS_SET = new Set(COVERAGE_STATUSES)
const CONTEXT_STRATEGY_SET = new Set(CONTEXT_STRATEGIES)
/** 覆盖快照未取到时的原因枚举（与显式 coverage:null 成对落盘）。 */
export const COVERAGE_MISSING_REASONS = Object.freeze([
  'not_captured', 'pre_dispatch', 'not_built', 'legacy_unknown',
])
const COVERAGE_MISSING_REASON_SET = new Set(COVERAGE_MISSING_REASONS)
const OUTPUT_DIAGNOSTIC_REASON_SET = new Set(OUTPUT_DIAGNOSTIC_REASONS)
const HOST_MAX_TOKEN_SOURCE_SET = new Set(HOST_MAX_TOKEN_SOURCES)
const REASONING_EFFORT_SET = new Set(['', ...REASONING_EFFORT_LEVELS])
const REASONING_EFFORT_SOURCE_SET = new Set(REASONING_EFFORT_SOURCES)

function normalizeOutputTruncation(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  if (!Array.isArray(value.causes)) return undefined
  const causes = OUTPUT_TRUNCATION_CAUSES.filter(cause => value.causes.includes(cause))
  if (!causes.length) return undefined
  const out = { causes }
  for (const key of ['outputBytesBefore', 'bodyBytesAfterClip', 'markerBytes', 'outputBytesAfter', 'maxResponseBytes', 'collectedChars', 'maxCollectedChars']) {
    const bytes = nonNegInt(value[key], MAX_LOG_BYTES)
    if (bytes !== undefined) out[key] = bytes
  }
  const maxOutputTokens = nonNegInt(value.maxOutputTokens, MAX_LOG_TOKENS)
  if (maxOutputTokens !== undefined) out.maxOutputTokens = maxOutputTokens
  const maxOutputTokensSource = enumOf(value.maxOutputTokensSource, BUDGET_SOURCE_SET)
  if (maxOutputTokensSource !== undefined) out.maxOutputTokensSource = maxOutputTokensSource
  return out
}

function normalizeOutputDiagnostics(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  // 只允许固定枚举与非负数字；任何未知枚举统一回落为 unknown，正文/凭据/工具参数绝不落盘。
  const out = {
    generationIntegrity: enumOf(value.generationIntegrity, GENERATION_SET) ?? 'unknown',
    collectionIntegrity: enumOf(value.collectionIntegrity, COLLECTION_SET) ?? 'unknown',
    localDelivery: enumOf(value.localDelivery, LOCAL_SET) ?? 'unknown',
    hostVisibility: enumOf(value.hostVisibility, HOST_VIS_SET) ?? 'unknown',
    bridgeInputVisibility: enumOf(value.bridgeInputVisibility, BRIDGE_VIS_SET) ?? 'unknown',
    partialReasons: normalizePartialList(value.partialReasons),
    maxOutputTokensSource: enumOf(value.maxOutputTokensSource, BUDGET_SOURCE_SET) ?? 'unknown',
  }
  const maxOutputTokens = nonNegInt(value.maxOutputTokens, MAX_LOG_TOKENS)
  if (maxOutputTokens !== undefined) out.maxOutputTokens = maxOutputTokens
  for (const key of ['actualInputTokens', 'actualOutputTokens', 'actualTotalTokens']) {
    const actual = nonNegInt(value[key], MAX_LOG_TOKENS)
    if (actual !== undefined) out[key] = actual
  }
  if (Array.isArray(value.truncationReasons)) {
    const reasons = OUTPUT_DIAGNOSTIC_REASONS.filter(reason => value.truncationReasons.includes(reason))
    if (reasons.length > 0) out.truncationReasons = reasons
  }
  if (OUTPUT_DIAGNOSTIC_REASON_SET.has(value.truncationReason)) out.truncationReason = value.truncationReason
  const hostMaxTokens = nonNegInt(value.hostMaxTokens, MAX_LOG_TOKENS)
  if (hostMaxTokens !== undefined) out.hostMaxTokens = hostMaxTokens
  if (HOST_MAX_TOKEN_SOURCE_SET.has(value.hostMaxTokensSource)) out.hostMaxTokensSource = value.hostMaxTokensSource
  if (typeof value.reasoningEffort === 'string' && REASONING_EFFORT_SET.has(value.reasoningEffort)) {
    out.reasoningEffort = value.reasoningEffort
  }
  if (REASONING_EFFORT_SOURCE_SET.has(value.reasoningEffortSource)) {
    out.reasoningEffortSource = value.reasoningEffortSource
  }
  for (const key of ['maxResponseBytes', 'outputBytesBefore', 'bodyBytesAfterClip', 'markerBytes', 'outputBytesAfter']) {
    const bytes = nonNegInt(value[key], MAX_LOG_BYTES)
    if (bytes !== undefined) out[key] = bytes
  }
  return out
}

function normalizeCoverage(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const status = enumOf(value.status, COVERAGE_STATUS_SET)
  if (status === undefined) return undefined
  // 日志仅保留固定枚举、布尔值与数字；missingRefs、分块内容、动态工具名与校验值不落盘。
  const out = { status }
  const strategy = enumOf(value.strategy, CONTEXT_STRATEGY_SET)
  if (strategy !== undefined) out.strategy = strategy
  if (BATCH_SKIP_REASONS.includes(value.batchSkipReason)) out.batchSkipReason = value.batchSkipReason
  for (const key of ['requiredTotal', 'requiredCovered', 'compactedOptional',
    'omittedBackground', 'clippedBackground', 'omittedOptional', 'clippedOptional',
    'plannedBatches', 'maxBatches', 'batchesPlanned', 'batchesCompleted', 'totalDispatches']) {
    const count = nonNegInt(value[key])
    if (count !== undefined) out[key] = count
  }
  const totalPayloadBytes = nonNegInt(value.totalPayloadBytes, MAX_LOG_BYTES)
  if (totalPayloadBytes !== undefined) out.totalPayloadBytes = totalPayloadBytes
  const totalTokens = nonNegInt(value.totalTokens, MAX_LOG_TOKENS)
  if (totalTokens !== undefined) out.totalTokens = totalTokens
  for (const key of ['unknownDenominator', 'emptyInventory', 'synthesized']) {
    if (typeof value[key] === 'boolean') out[key] = value[key]
  }
  if (Array.isArray(value.gaps)) {
    const gaps = COVERAGE_GAPS.filter(gap => value.gaps.includes(gap))
    if (gaps.length > 0) out.gaps = gaps
  }
  return out
}

/**
 * 按记录类型（`kind`）整体白名单化一条日志记录：
 * 任何未登记的键、自由正文或非法枚举都在写入边界直接丢弃。
 * @param {unknown} entry 原始记录。
 * @param {number} ts 写入时间戳。
 * @returns {object|null} 白名单化后的记录；未知或非法 `kind` 返回 null。
 */
export function sanitizeLogEntry(entry, ts) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return null
  const kind = entry.kind
  const baseTs = Number.isFinite(entry.ts) ? Math.floor(entry.ts) : ts
  const day = typeof entry.day === 'string' && DAY_RE.test(entry.day) ? entry.day : undefined
  const id = safeToken(entry.id)
  const sessionId = safeToken(entry.sessionId)

  if (kind === 'decision') {
    const out = { ts: baseTs, kind: 'decision' }
    if (id !== undefined) out.id = id
    if (sessionId !== undefined) out.sessionId = sessionId
    const channel = enumOf(entry.channel, LOG_CHANNELS)
    if (channel !== undefined) out.channel = channel
    // 版本归属：统一经 normalizePluginVersion 校验形状与 64 字符上限；缺失/非法一律不写，读取侧按 `unknown` 归组。
    const normalizedVersion = normalizePluginVersion(entry.pluginVersion)
    if (normalizedVersion !== UNKNOWN_PLUGIN_VERSION) {
      out.pluginVersion = normalizedVersion
    }
    const status = enumOf(entry.status, LOG_STATUSES)
    if (status !== undefined) out.status = status
    const reason = enumOf(entry.reason, LOG_DECISION_REASONS)
    if (reason !== undefined) out.reason = reason
    const focusLimit = normalizeFocusLimit(entry.focusLimit)
    if (focusLimit !== undefined) out.focusLimit = focusLimit
    const outcome = enumOf(entry.outcome, LOG_OUTCOMES)
    if (outcome !== undefined) out.outcome = outcome
    if (Array.isArray(entry.partialReasons)) {
      const partial = normalizePartialList(entry.partialReasons)
      if (partial.length > 0) out.partialReasons = partial
    }
    // 显式 null = 已确认无截断；对象 = 有结构化明细；缺省只可能来自旧版本日志。
    if (entry.inputTruncation === null) out.inputTruncation = null
    else {
      const inputTruncation = normalizeInputTruncation(entry.inputTruncation)
      if (inputTruncation !== undefined) out.inputTruncation = inputTruncation
    }
    if (entry.outputTruncation === null) out.outputTruncation = null
    else {
      const outputTruncation = normalizeOutputTruncation(entry.outputTruncation)
      if (outputTruncation !== undefined) out.outputTruncation = outputTruncation
    }
    const outputDiagnostics = normalizeOutputDiagnostics(entry.outputDiagnostics)
    if (outputDiagnostics !== undefined) out.outputDiagnostics = outputDiagnostics
    if (entry.coverage === null) out.coverage = null
    else {
      const coverage = normalizeCoverage(entry.coverage)
      if (coverage !== undefined) out.coverage = coverage
    }
    const coverageMissingReason = enumOf(entry.coverageMissingReason, COVERAGE_MISSING_REASON_SET)
    if (coverageMissingReason !== undefined) out.coverageMissingReason = coverageMissingReason
    const verdict = enumOf(entry.verdict, LOG_VERDICTS)
    if (verdict !== undefined) out.verdict = verdict
    const route = safeToken(entry.route)
    if (route !== undefined) out.route = route
    const durationMs = nonNegInt(entry.durationMs, MAX_LOG_DURATION_MS)
    if (durationMs !== undefined) out.durationMs = durationMs
    if (entry.usageUnknown === true) out.usageUnknown = true
    else {
      const tokens = nonNegInt(entry.tokens, MAX_LOG_TOKENS)
      if (tokens !== undefined) out.tokens = tokens
    }
    if (entry.adviceHash === '' || (typeof entry.adviceHash === 'string' && HASH_RE.test(entry.adviceHash))) {
      out.adviceHash = entry.adviceHash
    }
    const adviceChars = nonNegInt(entry.adviceChars, MAX_LOG_BYTES)
    if (adviceChars !== undefined) out.adviceChars = adviceChars
    if (entry.severity !== undefined) out.severity = normalizeSeverityMeta(entry.severity)
    if (entry.audit !== undefined) out.audit = normalizeAuditMeta(entry.audit)
    const failureKind = enumOf(entry.failureKind, LOG_FAILURE_KINDS)
    if (failureKind !== undefined) out.failureKind = failureKind
    if (typeof entry.failureCode === 'string' && FAILURE_CODE_RE.test(entry.failureCode)) {
      out.failureCode = entry.failureCode
    }
    const strategy = enumOf(entry.strategy, LOG_STRATEGIES)
    if (strategy !== undefined) out.strategy = strategy
    if (entry.sessionScope === true) out.sessionScope = true
    const protocol = enumOf(entry.protocol, AUDIT_PROTOCOLS)
    if (protocol !== undefined) out.protocol = protocol
    const phase = enumOf(entry.phase, LOG_PHASES)
    if (phase !== undefined) out.phase = phase
    const trigger = enumOf(entry.trigger, LOG_TRIGGERS)
    if (trigger !== undefined) out.trigger = trigger
    const compat = enumOf(entry.compat, LOG_COMPAT)
    if (compat !== undefined) out.compat = compat
    const nudgeExposure = enumOf(entry.nudgeExposure, LOG_NUDGE_EXPOSURE)
    if (nudgeExposure !== undefined) out.nudgeExposure = nudgeExposure
    const contextMode = enumOf(entry.contextMode, LOG_CONTEXT_MODES)
    if (contextMode !== undefined) out.contextMode = contextMode
    const workUnit = enumOf(entry.workUnit, LOG_WORK_UNITS)
    if (workUnit !== undefined) out.workUnit = workUnit
    const payloadBytes = nonNegInt(entry.payloadBytes, MAX_LOG_BYTES)
    if (payloadBytes !== undefined) out.payloadBytes = payloadBytes
    const workDelta = nonNegInt(entry.workDelta)
    if (workDelta !== undefined) out.workDelta = workDelta
    const humanGeneration = nonNegInt(entry.humanGeneration)
    if (humanGeneration !== undefined) out.humanGeneration = humanGeneration
    const strategyEpoch = nonNegInt(entry.strategyEpoch)
    if (strategyEpoch !== undefined) out.strategyEpoch = strategyEpoch
    if (typeof entry.dispatched === 'boolean') out.dispatched = entry.dispatched
    if (typeof entry.edited === 'boolean') out.edited = entry.edited
    const turn = nonNegInt(entry.turn)
    if (turn !== undefined) out.turn = turn
    if (day !== undefined) out.day = day
    return out
  }

  if (kind === 'response') {
    const out = { ts: baseTs, kind: 'response' }
    if (id !== undefined) out.id = id
    if (sessionId !== undefined) out.sessionId = sessionId
    const response = enumOf(entry.response, LOG_EVIDENCE)
    if (response !== undefined) out.response = response
    if (response === RESPONSE.EXPLICIT_DISPOSITION && DISPOSITIONS.includes(entry.disposition)) {
      out.disposition = entry.disposition
    }
    if (day !== undefined) out.day = day
    return out
  }

  if (kind === 'delivery') {
    const out = { ts: baseTs, kind: 'delivery' }
    if (id !== undefined) out.id = id
    if (sessionId !== undefined) out.sessionId = sessionId
    const channel = enumOf(entry.channel, LOG_CHANNELS)
    if (channel !== undefined) out.channel = channel
    const state = enumOf(entry.state, LOG_DELIVERY_STATES)
    if (state !== undefined) out.state = state
    const reason = enumOf(entry.reason, LOG_DELIVERY_REASONS)
    if (reason !== undefined) out.reason = reason
    if (day !== undefined) out.day = day
    return out
  }

  if (kind === 'fallback') {
    const out = { ts: baseTs, kind: 'fallback' }
    if (id !== undefined) out.id = id
    if (sessionId !== undefined) out.sessionId = sessionId
    const channel = enumOf(entry.channel, LOG_CHANNELS)
    if (channel !== undefined) out.channel = channel
    const from = safeToken(entry.from)
    if (from !== undefined) out.from = from
    const to = safeToken(entry.to)
    if (to !== undefined) out.to = to
    if (entry.reason === '' || enumOf(entry.reason, LOG_FAILURE_KINDS) !== undefined) out.reason = entry.reason
    const status = enumOf(entry.status, LOG_STATUSES)
    if (status !== undefined) out.status = status
    if (day !== undefined) out.day = day
    return out
  }

  if (kind === 'ignore') {
    const out = { ts: baseTs, kind: 'ignore' }
    if (id !== undefined) out.id = id
    const decisionId = safeToken(entry.decisionId)
    if (decisionId !== undefined) out.decisionId = decisionId
    if (sessionId !== undefined) out.sessionId = sessionId
    const response = enumOf(entry.response, LOG_RESPONSES)
    if (response !== undefined) out.response = response
    const route = safeToken(entry.route)
    if (route !== undefined) out.route = route
    if (day !== undefined) out.day = day
    return out
  }

  if (kind === 'audit-disposition') {
    const out = { ts: baseTs, kind: 'audit-disposition' }
    if (id !== undefined) out.id = id
    if (sessionId !== undefined) out.sessionId = sessionId
    out.receipts = nonNegInt(entry.receipts) ?? 0
    out.unresolved = nonNegInt(entry.unresolved) ?? 0
    const rawActions = entry.actions && typeof entry.actions === 'object' ? entry.actions : {}
    out.actions = {
      accept: nonNegInt(rawActions.accept) ?? 0,
      partial: nonNegInt(rawActions.partial) ?? 0,
      maintain: nonNegInt(rawActions.maintain) ?? 0,
      defer: nonNegInt(rawActions.defer) ?? 0,
    }
    if (day !== undefined) out.day = day
    return out
  }

  if (kind === 'host-visibility') {
    const out = { ts: baseTs, kind: 'host-visibility' }
    if (id !== undefined) out.id = id
    if (sessionId !== undefined) out.sessionId = sessionId
    const callId = safeToken(entry.callId)
    if (callId !== undefined) out.callId = callId
    const channel = enumOf(entry.channel, LOG_CHANNELS)
    if (channel !== undefined) out.channel = channel
    out.hostVisibility = enumOf(entry.hostVisibility, HOST_VIS_SET) ?? 'unknown'
    for (const key of ['originalSeq', 'replacementSeq', 'fullChars', 'visibleChars']) {
      const value = nonNegInt(entry[key], MAX_LOG_BYTES)
      if (value !== undefined) out[key] = value
    }
    if (day !== undefined) out.day = day
    return out
  }

  if (kind === 'turn') {
    const out = { ts: baseTs, kind: 'turn' }
    if (sessionId !== undefined) out.sessionId = sessionId
    const turn = nonNegInt(entry.turn)
    if (turn !== undefined) out.turn = turn
    const humanGeneration = nonNegInt(entry.humanGeneration)
    if (humanGeneration !== undefined) out.humanGeneration = humanGeneration
    const strategy = enumOf(entry.strategy, LOG_STRATEGIES)
    if (strategy !== undefined) out.strategy = strategy
    const stuckNudgeVersion = enumOf(entry.stuckNudgeVersion, new Set(['stuck-nudge-v2']))
    if (stuckNudgeVersion !== undefined) out.stuckNudgeVersion = stuckNudgeVersion
    const strategyEpoch = nonNegInt(entry.strategyEpoch)
    if (strategyEpoch !== undefined) out.strategyEpoch = strategyEpoch
    out.calls = nonNegInt(entry.calls) ?? 0
    out.dispatched = nonNegInt(entry.dispatched) ?? 0
    out.delivered = nonNegInt(entry.delivered) ?? 0
    out.workTools = nonNegInt(entry.workTools) ?? 0
    out.mutatingTools = nonNegInt(entry.mutatingTools) ?? 0
    const deliveryClass = enumOf(entry.deliveryClass, LOG_DELIVERY_CLASSES)
    if (deliveryClass !== undefined) out.deliveryClass = deliveryClass
    out.nudgeInjected = nonNegInt(entry.nudgeInjected) ?? 0
    out.nudgeFollowed = nonNegInt(entry.nudgeFollowed) ?? 0
    // 缺失成功计数代表旧口径，不能补成零混入新响应率。
    for (const key of ['nudgeSucceeded', 'totalSteps', 'firstSolveStep', 'shadowScore', 'shadowPeak', 'shadowSteps', 'shadowWeak', 'shadowStrong']) {
      const value = nonNegInt(entry[key])
      if (value !== undefined) out[key] = value
    }
    const shadowSignal = enumOf(entry.shadowSignal, new Set(['weak', 'strong', 'none']))
    if (shadowSignal !== undefined) out.shadowSignal = shadowSignal
    if (Array.isArray(entry.solveSteps)) {
      out.solveSteps = entry.solveSteps.slice(0, 128).map(step => nonNegInt(step)).filter(step => step !== undefined)
    }
    if (typeof entry.declined === 'boolean') out.declined = entry.declined
    const skipReason = enumOf(entry.skipReason, LOG_SKIP_REASONS)
    if (skipReason !== undefined) out.skipReason = skipReason
    if (day !== undefined) out.day = day
    return out
  }

  if (kind === 'stuck-event') {
    // stuck-nudge-v2 专用观察记录：只收枚举、数字、布尔与哈希；旧记录/未知版本不混入。
    if (entry.mechanismVersion !== 'stuck-nudge-v2') return null
    const out = { ts: baseTs, kind: 'stuck-event', mechanismVersion: 'stuck-nudge-v2' }
    const sessionHash = typeof entry.sessionHash === 'string' && HASH_RE.test(entry.sessionHash) ? entry.sessionHash : undefined
    if (sessionHash !== undefined) out.sessionHash = sessionHash
    const eventId = nonNegInt(entry.eventId)
    if (eventId !== undefined) out.eventId = eventId
    for (const key of ['turn', 'humanGeneration', 'strategyEpoch', 'firstInjectedStep', 'attempts', 'dispatchStep']) {
      const value = nonNegInt(entry[key])
      if (value !== undefined) out[key] = value
    }
    const type = enumOf(entry.type, LOG_STUCK_TYPES)
    if (type !== undefined) out.type = type
    const firstType = enumOf(entry.firstType, LOG_STUCK_TYPES)
    if (firstType === 'A' || firstType === 'B') out.firstType = firstType
    if (Array.isArray(entry.addedTypes)) {
      const added = [...new Set(entry.addedTypes.filter(item => item === 'A' || item === 'B'))].slice(0, 2)
      if (added.length > 0) out.addedTypes = added
    }
    if (Array.isArray(entry.signalKinds)) {
      const kinds = [...new Set(entry.signalKinds.filter(item => LOG_STUCK_SIGNAL_KINDS.has(item)))].slice(0, 8)
      if (kinds.length > 0) out.signalKinds = kinds
    }
    if (entry.reminderSteps !== null && typeof entry.reminderSteps === 'object' && !Array.isArray(entry.reminderSteps)) {
      const steps = {}
      for (const level of ['L0', 'L1', 'L2']) {
        const value = nonNegInt(entry.reminderSteps[level])
        if (value !== undefined) steps[level] = value
      }
      if (Object.keys(steps).length > 0) out.reminderSteps = steps
    }
    for (const key of ['independentSample', 'advisorDispatched', 'f3', 'e8', 'lateFollow', 'usableAdvice']) {
      if (typeof entry[key] === 'boolean') out[key] = entry[key]
    }
    // 无可靠确定性信号：只允许 unknown，绝不由关键词或语义猜测填充。
    out.userPrompted = 'unknown'
    const censorReason = enumOf(entry.censorReason, LOG_STUCK_CENSOR_REASONS)
    if (censorReason !== undefined) out.censorReason = censorReason
    if (Array.isArray(entry.evidenceHashes)) {
      const hashes = [...new Set(entry.evidenceHashes.filter(item => typeof item === 'string' && /^[0-9a-f]{64}$/i.test(item)))].slice(0, 8)
      if (hashes.length > 0) out.evidenceHashes = hashes
    }
    if (day !== undefined) out.day = day
    return out
  }

  return null
}

/**
 * 把独立复核元数据规整成**只含枚举、计数与短哈希**的形状。
 * @param {unknown} value 原始元数据。
 * @returns {object} 规整后的元数据（未登记的键一律丢弃）。
 */
export function normalizeAuditMeta(value) {
  const meta = {
    protocol: 'audit',
    stage: 'blind',
    isolation: 'unknown',
    family: 'unknown',
    packVersion: '',
    evidence: 0,
    excluded: 0,
    omitted: 0,
    risks: 0,
    unresolved: 0,
    receipts: 0,
    partial: [],
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return meta
  if (typeof value.protocol === 'string' && AUDIT_PROTOCOLS.has(value.protocol)) meta.protocol = value.protocol
  if (typeof value.stage === 'string' && AUDIT_STAGES.has(value.stage)) meta.stage = value.stage
  if (typeof value.template === 'string' && AUDIT_TEMPLATE_SET.has(value.template)) meta.template = value.template
  if (typeof value.isolation === 'string' && AUDIT_ISOLATION.has(value.isolation)) meta.isolation = value.isolation
  if (typeof value.family === 'string' && AUDIT_FAMILY.has(value.family)) meta.family = value.family
  if (typeof value.packVersion === 'string' && PACK_VERSION_RE.test(value.packVersion)) meta.packVersion = value.packVersion
  for (const key of AUDIT_COUNT_KEYS) {
    const count = nonNegInt(value[key])
    if (count !== undefined) meta[key] = count
  }
  if (Array.isArray(value.partial)) {
    meta.partial = normalizePartialList(value.partial)
  }
  if (typeof value.terminal === 'string' && AUDIT_TERMINALS.has(value.terminal)) meta.terminal = value.terminal
  return meta
}

/**
 * 把严重度元数据规整成**只含计数与固定枚举**的形状。
 *
 * @param {unknown} value 原始元数据。
 * @returns {{blocker: number, concern: number, nit: number, unknown: number, dropped: number, gate: string, injected: boolean}} 规整后的元数据。
 */
export function normalizeSeverityMeta(value) {
  const meta = {
    blocker: 0,
    concern: 0,
    nit: 0,
    unknown: 0,
    dropped: 0,
    gate: 'none',
    injected: false,
  }
  if (value === null || typeof value !== 'object') return meta
  for (const key of SEVERITY_COUNT_KEYS) {
    const count = value[key]
    if (typeof count === 'number' && Number.isFinite(count) && count >= 0) meta[key] = Math.floor(count)
  }
  if (typeof value.dropped === 'number' && Number.isFinite(value.dropped) && value.dropped >= 0) {
    meta.dropped = Math.floor(value.dropped)
  }
  if (typeof value.gate === 'string' && SEVERITY_GATE_VALUES.includes(value.gate)) meta.gate = value.gate
  if (typeof value.injected === 'boolean') meta.injected = value.injected
  return meta
}

/**
 * 决策日志的默认文件路径。
 * @returns {string} 文件绝对路径。
 */
export function decisionsPath() {
  return join(decisionsDir(), LOG_NAME)
}

/**
 * 测试/合成隔离守卫：在测试运行或显式隔离会话中，拒绝写入用户的真实全局决策日志。
 *
 * 背景：node --test 的受限样例、合成 DSH 进程曾把测试记录写进 `~/.dsh/consult-advisor/decisions.jsonl`，
 * 污染真实观察数据与日预算账本。这里在写入器创建时 fail-closed：
 *   - 触发条件：存在 `NODE_TEST_CONTEXT`（node --test 子进程）或 `DSH_ADVISOR_ISOLATION=1`；
 *   - 命中条件：解析后的日志路径等于真实用户的全局日志路径（取 `homedir()/.dsh` 与
 *     `DSH_ADVISOR_REAL_HOME` 两个候选）；
 *   - 动作：直接抛错，不做静默吞掉——测试变红比污染生产日志更安全。
 * 生产运行不会设置这些环境变量，守卫不生效。
 * @param {string} file 解析后的日志文件路径。
 */
function refuseGlobalLogUnderIsolation(file) {
  const isolated = (typeof process.env.NODE_TEST_CONTEXT === 'string' && process.env.NODE_TEST_CONTEXT !== '')
    || process.env.DSH_ADVISOR_ISOLATION === '1'
  if (!isolated) return
  const candidates = [join(homedir(), '.dsh', 'consult-advisor', LOG_NAME)]
  const realHome = typeof process.env.DSH_ADVISOR_REAL_HOME === 'string' ? process.env.DSH_ADVISOR_REAL_HOME.trim() : ''
  if (realHome !== '') candidates.push(join(realHome, 'consult-advisor', LOG_NAME))
  const target = resolve(file)
  const hit = candidates.some(candidate => resolve(candidate).toLowerCase() === target.toLowerCase())
  if (hit) {
    throw new Error(`consult-advisor isolation guard: refusing to write the global decision log (${target}) from a test or synthetic run`)
  }
}

/**
 * 建议正文的短哈希（SHA-256 前 12 位十六进制）。
 *
 * 只用于「同一段建议是否重复出现」这类判断，不用于任何需要还原正文的场合。
 *
 * @param {unknown} text 建议正文。
 * @returns {string} 短哈希；正文为空时返回空串。
 */
export function hashAdvice(text) {
  if (typeof text !== 'string' || text.length === 0) return ''
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12)
}

/**
 * 取本地日期键（YYYY-MM-DD），用于按天聚合预算与报告。
 * @param {number} ts 毫秒时间戳。
 * @returns {string} 日期键。
 */
export function dayKey(ts) {
  const date = new Date(ts)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/**
 * 判断一个路径上的文件当前字节数（不存在时为 0）。
 * @param {string} file 文件路径。
 * @returns {number} 字节数。
 */
function sizeOf(file) {
  try {
    return statSync(file).size
  } catch {
    return 0
  }
}

/**
 * 轮转日志：把当前文件挪成 `.1`，旧的依次后移，超出保留上限的删掉。
 *
 * @param {string} file 当前日志路径。
 * @param {number} maxFiles 保留的文件数（含当前文件，最小 1）。
 */
function rotate(file, maxFiles) {
  const keep = Math.max(1, Math.floor(maxFiles))
  // 先把最老的挪走：decisions.N-1 → decisions.N
  for (let index = keep - 1; index >= 1; index -= 1) {
    const from = `${file}.${index}`
    const to = `${file}.${index + 1}`
    if (!existsSync(from)) continue
    try {
      renameSync(from, to)
    } catch {
      // 轮转失败不影响主流程。
    }
  }
  const oldest = `${file}.${keep}`
  try {
    if (existsSync(oldest)) rmSync(oldest, { force: true })
  } catch {
    // 忽略。
  }
  try {
    renameSync(file, `${file}.1`)
  } catch {
    // 忽略。
  }
}

/**
 * 创建决策日志写入器。
 *
 * 写日志**永远不能影响主流程**：任何 IO 失败都静默吞掉，只少一条记录而已，
 * 不能让用户的任务因为写不动磁盘而失败。
 *
 * @param {{enabled?: boolean, path?: string, maxBytes?: number, maxFiles?: number, now?: () => number}} [options]
 *   可选依赖：`enabled` 是否写盘（默认开）、`path` 文件路径、`maxBytes` 轮转阈值、
 *   `maxFiles` 保留文件数、`now` 时钟（测试可注入）。
 * @returns {{append: (entry: object) => boolean, readAll: () => object[], path: string, dayTotals: (day: string) => {calls: number, tokens: number}}}
 */
export function createDecisionLog(options = {}) {
  const enabled = options.enabled !== false
  const file = typeof options.path === 'string' && options.path !== '' ? options.path : decisionsPath()
  if (enabled) refuseGlobalLogUnderIsolation(file)
  const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : 1024 * 1024
  const maxFiles = Number.isFinite(options.maxFiles) && options.maxFiles > 0 ? Math.floor(options.maxFiles) : 3
  const now = typeof options.now === 'function' ? options.now : () => Date.now()

  // 读侧记忆化：按当前所有待读文件的 path + size + mtimeMs 指纹缓存。
  // 本写入器 append 成功或外部修改/轮转改变任一文件大小时自动失效。
  let readCache = null
  const invalidateReadCache = () => {
    readCache = null
  }
  const listLogFiles = () => {
    const files = []
    for (let index = maxFiles - 1; index >= 1; index -= 1) {
      const candidate = `${file}.${index}`
      if (existsSync(candidate)) files.push(candidate)
    }
    if (existsSync(file)) files.push(file)
    return files
  }
  const fingerprintOf = files => files.map(each => {
    try {
      const st = statSync(each)
      return `${each}:${st.size}:${st.mtimeMs}`
    } catch {
      return `${each}:unreadable`
    }
  }).join('|')

  /**
   * 追加一条记录。
   * @param {object} entry 记录内容。
   * @returns {boolean} 是否写入成功。
   */
  const append = entry => {
    if (!enabled) return false
    if (entry === null || typeof entry !== 'object') return false
    const payload = sanitizeLogEntry(entry, now())
    if (payload === null) return false
    // 版本归属：决策记录一律带上**写入方**的插件版本（调用方显式给的值优先）。
    // 旧日志没有这个字段，读取侧不得把它补成当前版本，报告按 `unknown` 单列。
    if (payload.kind === 'decision') {
      if (payload.pluginVersion === undefined) payload.pluginVersion = pluginVersion()
      // 每条决策都带可机读的“无截断/无覆盖”标记，成功与失败终态同一口径；旧记录读取侧不回填。
      if (payload.inputTruncation === undefined) payload.inputTruncation = null
      if (payload.outputTruncation === undefined) payload.outputTruncation = null
      if (payload.coverage === undefined) {
        payload.coverage = null
        if (payload.coverageMissingReason === undefined) payload.coverageMissingReason = 'not_captured'
      }
    }
    try {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      if (sizeOf(file) >= maxBytes) rotate(file, maxFiles)
      const line = `${JSON.stringify(payload)}\n`
      appendFileSync(file, line, { encoding: 'utf8', mode: 0o600 })
      invalidateReadCache()
      return true
    } catch {
      return false
    }
  }

  /**
   * 读回全部记录（当前文件 + 轮转出来的历史文件，按时间从旧到新）。
   * @returns {object[]} 记录列表。
   */
  const readAll = () => {
    const files = listLogFiles()
    const fingerprint = fingerprintOf(files)
    if (readCache !== null && readCache.fingerprint === fingerprint) return readCache.records
    const records = []
    for (const each of files) {
      let raw
      try {
        raw = readFileSync(each, 'utf8')
      } catch {
        continue
      }
      for (const line of raw.split(/\r?\n/)) {
        if (line.trim() === '') continue
        try {
          const parsed = JSON.parse(line)
          // 读取侧复用写入侧同一白名单校验：未知 kind 丢弃，负数/超上限数值钳制，未登记与非法字段剔除。
          const clean = sanitizeLogEntry(parsed, 0)
          if (clean !== null) records.push(clean)
        } catch {
          // 损坏行跳过：日志不该因为一行脏数据整体不可读。
        }
      }
    }
    readCache = { fingerprint, records, dayTotals: new Map() }
    return records
  }

  /**
   * 某个本地日期的顾问调用次数与 token 合计（用于跨重启的日预算）。
   *
   * **按已真实派发计**：已真实发往上游的成功与失败（超时/上游错误/解析失败/流中取消等）
   * 均计入当日次数，已知 token 计入当日用量；前置闸门拦截、未确认、内容阻断等未派发早退
   * （`dispatched: false`）不占额度。
   *
   * @param {string} day 日期键（YYYY-MM-DD）。
   * @returns {{calls: number, tokens: number}} 合计。
   */
  const dayTotals = day => {
    const records = readAll()
    if (readCache !== null && readCache.dayTotals.has(day)) {
      return { ...readCache.dayTotals.get(day) }
    }
    let calls = 0
    let tokens = 0
    for (const record of records) {
      if (record?.kind !== 'decision') continue
      if (record?.day !== day) continue
      if (!isDispatchedDecision(record)) continue
      calls += 1
      if (record?.usageUnknown !== true && Number.isFinite(record?.tokens) && record.tokens >= 0) {
        tokens += Math.min(Math.floor(record.tokens), MAX_LOG_TOKENS)
      }
    }
    const totals = { calls, tokens }
    readCache?.dayTotals.set(day, totals)
    return { ...totals }
  }

  /**
   * 某个本地日期的**全部**已派发调用次数（含失败，不含未派发早退）。
   * @param {string} day 日期键（YYYY-MM-DD）。
   * @returns {number} 次数。
   */
  const dayCallsAll = day => {
    let calls = 0
    for (const record of readAll()) {
      if (record?.kind !== 'decision') continue
      if (record?.day !== day) continue
      if (!isDispatchedDecision(record)) continue
      calls += 1
    }
    return calls
  }

  return { append, readAll, dayTotals, dayCallsAll, path: file }
}
