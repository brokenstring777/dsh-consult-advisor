/**
 * 顾问输出完整性、本地字节核算、宿主修剪可见性与最小诊断（CT-06 单一事实源，纯函数）。
 *
 * 隐私边界：
 * - 所有诊断结构只包含固定枚举、非负整数、短哈希与关联 ID；
 * - 绝不包含顾问正文、凭据、文件路径或工具参数。
 */

import { REASONING_EFFORT_LEVELS } from './config.js'
import { cutToBytes } from './redaction.js'
import { normalizeUsage } from './usage.js'

/** 插件本地响应字节上限触发时追加的尾注（明确归因为插件本地裁剪，绝不写成模型输出上限）。 */
export const LOCAL_CLIP_MARKER = '[The advice was cut off here at the plugin local response size limit.]'

/** DSH `@deepseek-ai/dsh-compaction-tool-result-pruner` 的固定中段修剪标记。 */
export const HOST_PRUNE_MARKER = '\n\n[... tool result middle pruned ...]\n\n'

/** DSH 工具结果修剪器默认阈值与尾部保护区（Unicode 码点）。 */
export const HOST_PRUNE_DEFAULT_THRESHOLD_CHARS = 8192
export const HOST_PRUNE_DEFAULT_TAIL_CHARS = 1024

/** 上游模型生成终态完整性枚举。 */
export const GENERATION_INTEGRITY = Object.freeze([
  'complete', 'truncated', 'error', 'aborted', 'invalid', 'unknown',
])

/** 流收集阶段完整性枚举。 */
export const COLLECTION_INTEGRITY = Object.freeze([
  'complete', 'truncated', 'partial', 'empty', 'unknown',
])

/** 插件本地解析与裁剪交付枚举。 */
export const LOCAL_DELIVERY = Object.freeze([
  'complete', 'clipped', 'empty', 'unstructured', 'failed', 'unknown',
])

/** DSH 宿主对主模型的可见性枚举。 */
export const HOST_VISIBILITY = Object.freeze([
  'full', 'compacted', 'not_delivered', 'unknown',
])

/** 仅排除有明确未投递标记的 partial；缺少标记的历史记录沿用原口径。 */
export function hasSubstantiveDelivery(outcome, entry) {
  if (outcome === 'partial') {
    return entry?.severity?.injected !== false && entry?.outputDiagnostics?.hostVisibility !== 'not_delivered'
  }
  return outcome === 'advice' || outcome === 'audit'
}

/** 外部桥接输入可见性枚举（保留 'unobserved' 仅用于兼容读取历史决策日志，新记录不再产生该值）。 */
export const BRIDGE_INPUT_VISIBILITY = Object.freeze([
  'unobserved', 'not_applicable', 'unknown',
])

/** 非正常终态（带已收正文时）对应的唯一输出残缺原因码。 */
export const OUTPUT_INCOMPLETE_REASONS = Object.freeze([
  'provider_error', 'stream_failed', 'no_terminal_state', 'unexpected_finish',
])

/** 诊断对象允许出现的 partialReasons 固定白名单枚举（绝不透传自由文本）。 */
export const DIAGNOSTIC_PARTIAL_REASONS = Object.freeze([
  'max_tokens', 'collection_limit', 'local_clip',
  ...OUTPUT_INCOMPLETE_REASONS,
  'input_truncated', 'images_missing', 'insufficient_evidence',
  'capacity_exceeded', 'refs_dropped', 'checklist_incomplete', 'unverified_edited_evidence',
  'synthesis_condensed', 'privacy_summary', 'empty_inventory',
])

/** `maxOutputTokens` 生效来源枚举。 */
export const MAX_OUTPUT_TOKEN_SOURCES = Object.freeze([
  'model_default',
  'default',
  'legacy_persisted_2048',
  'explicit_config',
  'unknown',
])

/** 宿主 prepareCall 实际生效 maxTokens 的来源枚举。 */
export const HOST_MAX_TOKEN_SOURCES = Object.freeze([
  'unset', 'host_default', 'host_config', 'request_explicit', 'unknown',
])

/** 实际下发 `reasoningEffort` 的解析来源枚举（对齐 `resolveEffectiveReasoningEffort().source`）。 */
export const REASONING_EFFORT_SOURCES = Object.freeze([
  'adapter_default', 'configured', 'fallback_undeclared', 'fallback_unsupported', 'unknown',
])

/** 输出诊断可记录的截断/未完成原因枚举。 */
export const OUTPUT_DIAGNOSTIC_REASONS = Object.freeze([
  'none', 'max_tokens', 'collection_limit', 'local_clip', 'empty_output',
  'provider_error', 'stream_failed', 'no_terminal_state', 'unexpected_finish',
  'timeout', 'cancelled', 'invalid_output', 'unknown',
])

const GENERATION_SET = new Set(GENERATION_INTEGRITY)
const COLLECTION_SET = new Set(COLLECTION_INTEGRITY)
const LOCAL_SET = new Set(LOCAL_DELIVERY)
const HOST_VIS_SET = new Set(HOST_VISIBILITY)
const BRIDGE_VIS_SET = new Set(BRIDGE_INPUT_VISIBILITY)
const BUDGET_SOURCE_SET = new Set(MAX_OUTPUT_TOKEN_SOURCES)
const HOST_MAX_TOKEN_SOURCE_SET = new Set(HOST_MAX_TOKEN_SOURCES)
const REASONING_EFFORT_SET = new Set(['', ...REASONING_EFFORT_LEVELS])
const REASONING_EFFORT_SOURCE_SET = new Set(REASONING_EFFORT_SOURCES)
const DIAGNOSTIC_PARTIAL_SET = new Set(DIAGNOSTIC_PARTIAL_REASONS)
const OUTPUT_DIAGNOSTIC_REASON_SET = new Set(OUTPUT_DIAGNOSTIC_REASONS)

/** 仅识别文末由插件渲染器写入的恢复锚点（必须位于文本末尾且带插件签名字段），防止正文内嵌伪造标签劫持。 */
const TRAILING_ADVISOR_META_RE = /(?:^|\r?\n)\[advisor-meta:([^\r\n\]]{1,512})\]\s*$/
const META_ID_FIELD_RE = /\bid=([A-Za-z0-9._:-]{1,128})\b/
const META_PLUGIN_SIGNATURE_RE = /\bbytes=\d+\b|if middle was pruned by host compaction/

/** 从 `surfaceOp` 提取 replace 替换区间，兼容 `{ startSeq, endSeq }` 与 `{ range: { fromSeq, toSeq } }` 两种形态。 */
export function extractReplaceRange(surfaceOp) {
  if (surfaceOp === null || typeof surfaceOp !== 'object' || surfaceOp.op !== 'replace') return undefined
  if (Number.isSafeInteger(surfaceOp.startSeq) && Number.isSafeInteger(surfaceOp.endSeq) && surfaceOp.endSeq >= surfaceOp.startSeq) {
    return { start: surfaceOp.startSeq, end: surfaceOp.endSeq }
  }
  const range = surfaceOp.range
  if (range !== null && typeof range === 'object') {
    const start = Number.isSafeInteger(range.fromSeq) ? range.fromSeq : range.startSeq
    const end = Number.isSafeInteger(range.toSeq) ? range.toSeq : range.endSeq
    if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && end >= start) {
      return { start, end }
    }
  }
  return undefined
}

/** 从 `compaction/prune` 事件的 `data.shadowedRange` 提取遮蔽区间。 */
export function extractShadowedRange(data) {
  const range = data?.shadowedRange
  if (range === null || typeof range !== 'object') return undefined
  const start = Number.isSafeInteger(range.start) ? range.start : (Number.isSafeInteger(range.fromSeq) ? range.fromSeq : range.startSeq)
  const end = Number.isSafeInteger(range.end) ? range.end : (Number.isSafeInteger(range.toSeq) ? range.toSeq : range.endSeq)
  if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && end >= start) {
    return { start, end }
  }
  return undefined
}

/** O(ranges) 判定某 seq 是否落入任一闭区间（绝不展开循环，避免超大范围 DoS）。 */
export function isSeqInRanges(seq, ranges) {
  if (!Number.isSafeInteger(seq) || !Array.isArray(ranges) || ranges.length === 0) return false
  for (const r of ranges) {
    if (r && seq >= r.start && seq <= r.end) return true
  }
  return false
}

/** 从替换事件提取原始事件 seq（优先 `sourceEventSeqs[0]`，其次 `surfaceOp` 起点，最后回退给定值）。 */
export function extractReplacedSourceSeq(event, fallbackSeq) {
  if (Array.isArray(event?.sourceEventSeqs) && Number.isSafeInteger(event.sourceEventSeqs[0])) {
    return event.sourceEventSeqs[0]
  }
  const range = extractReplaceRange(event?.surfaceOp)
  if (range !== undefined) return range.start
  return Number.isSafeInteger(fallbackSeq) ? fallbackSeq : undefined
}

function isConsultAdvisorToolCallEvent(event) {
  if (event?.type !== 'tool/call') return false
  const name = typeof event.data?.name === 'string' ? event.data.name.trim() : ''
  if (name === 'consult_advisor') return true
  if (name !== 'agy_tool') return false
  const rawArgs = event.data?.arguments ?? event.data?.args ?? event.data?.input
  if (rawArgs !== null && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    return typeof rawArgs.tool === 'string' && rawArgs.tool.trim() === 'consult_advisor'
  }
  if (typeof rawArgs === 'string') {
    try {
      const parsed = JSON.parse(rawArgs)
      return typeof parsed?.tool === 'string' && parsed.tool.trim() === 'consult_advisor'
    } catch {
      return false
    }
  }
  return false
}

function nonNegInt(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function posInt(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

/**
 * 按插件本地 UTF-8 字节上限裁剪顾问输出，并做逐字节精确核算：
 * - 始终满足 `bodyBytesAfterClip + markerBytes === outputBytesAfter === Buffer.byteLength(text, 'utf8') <= maxBodyBytes`；
 * - 尾注本身绝不会使最终输出超过 `maxBodyBytes`；
 * - 原因归属为插件本地响应上限（`local_clip`），绝不写成模型输出上限。
 *
 * @param {string} body 已净化、去围栏与去首尾空白的正文。
 * @param {number} maxBodyBytes 插件本地响应字节上限。
 * @returns {{
 *   text: string,
 *   bodyText: string,
 *   truncated: boolean,
 *   outputBytesBefore: number,
 *   bodyBytesAfterClip: number,
 *   markerBytes: number,
 *   outputBytesAfter: number,
 *   maxBodyBytes: number,
 * }} 裁剪与逐字节核算结果。
 */
export function clipAdvisorOutput(body, maxBodyBytes) {
  const safeBody = typeof body === 'string' ? body : ''
  const limit = posInt(maxBodyBytes) ?? 16384
  const outputBytesBefore = Buffer.byteLength(safeBody, 'utf8')
  if (outputBytesBefore <= limit) {
    return {
      text: safeBody,
      bodyText: safeBody,
      truncated: false,
      outputBytesBefore,
      bodyBytesAfterClip: outputBytesBefore,
      markerBytes: 0,
      outputBytesAfter: outputBytesBefore,
      maxBodyBytes: limit,
    }
  }
  const suffix = `\n\n${LOCAL_CLIP_MARKER}`
  const suffixBytes = Buffer.byteLength(suffix, 'utf8')
  const markerOnlyBytes = Buffer.byteLength(LOCAL_CLIP_MARKER, 'utf8')

  let bodyText = ''
  let text = ''
  if (limit > suffixBytes) {
    const bodyBudget = limit - suffixBytes
    const cut = cutToBytes(safeBody, bodyBudget)
    bodyText = cut.text
    text = bodyText.length > 0 ? `${bodyText}${suffix}` : LOCAL_CLIP_MARKER
  } else if (limit >= markerOnlyBytes) {
    bodyText = ''
    text = LOCAL_CLIP_MARKER
  } else {
    bodyText = ''
    text = cutToBytes(LOCAL_CLIP_MARKER, limit).text
  }

  const bodyBytesAfterClip = Buffer.byteLength(bodyText, 'utf8')
  const outputBytesAfter = Buffer.byteLength(text, 'utf8')
  const markerBytes = Math.max(0, outputBytesAfter - bodyBytesAfterClip)
  return {
    text,
    bodyText,
    truncated: true,
    outputBytesBefore,
    bodyBytesAfterClip,
    markerBytes,
    outputBytesAfter,
    maxBodyBytes: limit,
  }
}

/**
 * 汇总单次调用的最小输出诊断结构（只含固定枚举与非负整数，绝不含正文/凭据/参数）。
 * 无法观测的阶段显式标记为 `'unknown'`；非空 provider 的插件外输入阶段统一记为 `'not_applicable'`。
 *
 * @param {{
 *   provider?: string,
 *   response?: object,
 *   parsed?: object,
 *   partialReasons?: readonly string[],
 *   maxOutputTokens?: number,
 *   maxOutputTokensSource?: string,
 *   maxResponseBytes?: number,
 *   hostVisibility?: string,
 *   localDelivery?: string,
 * }} [input]
 * @returns {object} 冻结的最小诊断对象。
 */
export function buildOutputDiagnostics(input = {}) {
  const response = input?.response ?? {}
  const parsed = input?.parsed
  const provider = typeof input?.provider === 'string' ? input.provider.trim().toLowerCase() : ''

  const generationIntegrity = GENERATION_SET.has(response.generationIntegrity)
    ? response.generationIntegrity
    : (response.status === 'ok'
      ? (response.truncated === true
        ? (response.truncationReason === 'collection_limit' ? 'unknown' : 'truncated')
        : (response.incompleteOutput === true
          ? (response.outputIncompleteReason === 'provider_error' || response.outputIncompleteReason === 'stream_failed' ? 'error' : 'unknown')
          : 'complete'))
      : response.status === 'truncated'
        ? (response.truncationReason === 'collection_limit' ? 'unknown' : 'truncated')
        : response.status === 'cancelled' || response.status === 'timeout'
          ? 'aborted'
          : response.status === 'invalid_output'
            ? 'invalid'
            : 'unknown')

  const collectionIntegrity = COLLECTION_SET.has(response.collectionIntegrity)
    ? response.collectionIntegrity
    : (response.truncationReason === 'collection_limit' || response.reason === 'response_too_large'
      ? 'truncated'
      : response.incompleteOutput === true
        ? 'partial'
        : response.status === 'truncated'
          ? 'empty'
          : response.status === 'ok'
            ? 'complete'
            : 'unknown')

  let localDelivery = LOCAL_SET.has(input?.localDelivery) ? input.localDelivery : 'unknown'
  if (localDelivery === 'unknown') {
    if (parsed !== undefined && parsed !== null) {
      if (parsed.ok !== true) localDelivery = 'empty'
      else if (parsed.status === 'unstructured') localDelivery = 'unstructured'
      else if (parsed.truncated === true || parsed.clipped === true) localDelivery = 'clipped'
      else localDelivery = 'complete'
    } else if (response.status === 'truncated') {
      localDelivery = 'empty'
    } else if (typeof response.status === 'string' && response.status !== 'ok') {
      localDelivery = 'failed'
    }
  }

  const hostVisibility = HOST_VIS_SET.has(input?.hostVisibility) ? input.hostVisibility : 'unknown'
  const bridgeInputVisibility = provider !== '' ? 'not_applicable' : 'unknown'

  const maxOutputTokens = posInt(input?.maxOutputTokens) ?? posInt(response.maxOutputTokens)
  const maxOutputTokensSource = BUDGET_SOURCE_SET.has(input?.maxOutputTokensSource)
    ? input.maxOutputTokensSource
    : 'unknown'
  const hostMaxTokens = posInt(input?.hostMaxTokens) ?? posInt(response.hostMaxTokens)
  const hostMaxTokensSource = HOST_MAX_TOKEN_SOURCE_SET.has(input?.hostMaxTokensSource)
    ? input.hostMaxTokensSource
    : (HOST_MAX_TOKEN_SOURCE_SET.has(response.hostMaxTokensSource) ? response.hostMaxTokensSource : 'unknown')
  const normalizeEffort = val => {
    if (typeof val !== 'string') return undefined
    const trimmed = val.trim().toLowerCase()
    return REASONING_EFFORT_SET.has(trimmed) ? trimmed : undefined
  }
  const reasoningEffort = normalizeEffort(input?.reasoningEffort) ?? normalizeEffort(response.reasoningEffort)
  const reasoningEffortSource = REASONING_EFFORT_SOURCE_SET.has(input?.reasoningEffortSource)
    ? input.reasoningEffortSource
    : (REASONING_EFFORT_SOURCE_SET.has(response.reasoningEffortSource) ? response.reasoningEffortSource : undefined)
  const usage = normalizeUsage(response.usage ?? input?.usage)
  const maxResponseBytes = posInt(parsed?.maxBodyBytes) ?? posInt(input?.maxResponseBytes)
  const outputBytesBefore = nonNegInt(parsed?.outputBytesBefore)
    ?? (typeof response.text === 'string' ? Buffer.byteLength(response.text, 'utf8') : undefined)
  const bodyBytesAfterClip = nonNegInt(parsed?.bodyBytesAfterClip)
  const markerBytes = nonNegInt(parsed?.markerBytes)
  const outputBytesAfter = nonNegInt(parsed?.outputBytesAfter)

  const reasons = Array.isArray(input?.partialReasons)
    ? [...new Set(input.partialReasons.filter(r => typeof r === 'string' && DIAGNOSTIC_PARTIAL_SET.has(r)))]
    : []

  const truncationReasons = []
  const addReason = reason => {
    if (typeof reason === 'string' && OUTPUT_DIAGNOSTIC_REASON_SET.has(reason) && reason !== 'none' && !truncationReasons.includes(reason)) {
      truncationReasons.push(reason)
    }
  }
  if (response.status === 'truncated' || response.truncated === true) {
    addReason(response.truncationReason === 'collection_limit' ? 'collection_limit' : 'max_tokens')
  }
  if (parsed?.truncated === true || parsed?.clipped === true) addReason('local_clip')
  if (parsed?.reason === 'empty_output') addReason('empty_output')
  if (response.status === 'timeout') addReason('timeout')
  if (response.status === 'cancelled') addReason('cancelled')
  if (response.status === 'invalid_output') addReason('invalid_output')
  for (const reason of [
    response.reason, response.truncationReason, response.outputIncompleteReason,
  ]) addReason(reason)
  for (const reason of reasons) addReason(reason)
  const truncationReason = truncationReasons[0] ?? 'none'

  return Object.freeze({
    generationIntegrity,
    collectionIntegrity,
    localDelivery,
    hostVisibility,
    bridgeInputVisibility,
    partialReasons: Object.freeze(reasons),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    maxOutputTokensSource,
    ...(hostMaxTokens === undefined ? {} : { hostMaxTokens }),
    hostMaxTokensSource,
    ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
    ...(reasoningEffortSource === undefined ? {} : { reasoningEffortSource }),
    truncationReason,
    truncationReasons: Object.freeze(truncationReasons),
    ...(usage === undefined ? {} : {
      actualInputTokens: usage.billedInputTokens,
      actualOutputTokens: usage.outputTokens,
      actualTotalTokens: usage.totalTokens,
    }),
    ...(maxResponseBytes === undefined ? {} : { maxResponseBytes }),
    ...(outputBytesBefore === undefined ? {} : { outputBytesBefore }),
    ...(bodyBytesAfterClip === undefined ? {} : { bodyBytesAfterClip }),
    ...(markerBytes === undefined ? {} : { markerBytes }),
    ...(outputBytesAfter === undefined ? {} : { outputBytesAfter }),
  })
}

/** 提取 `tool/result` 消息块拼接文本与 Unicode 码点数。 */
export function extractToolResultText(event) {
  const blocks = event?.data?.message?.content
  if (typeof blocks === 'string') return blocks
  if (!Array.isArray(blocks)) return ''
  return blocks
    .filter(b => b !== null && typeof b === 'object' && b.type === 'text' && typeof b.text === 'string')
    .map(b => b.text)
    .join('\n')
}

/** 从工具结果渲染文本末尾提取插件写入的 `decisionId` 恢复锚点（只认文末签名锚点，绝不被正文内嵌文本劫持）。 */
export function extractAdvisorMetaDecisionId(text) {
  if (typeof text !== 'string' || text.length === 0) return undefined
  const match = TRAILING_ADVISOR_META_RE.exec(text)
  if (!match) return undefined
  const body = match[1]
  if (!META_PLUGIN_SIGNATURE_RE.test(body)) return undefined
  const idMatch = META_ID_FIELD_RE.exec(body)
  return idMatch ? idMatch[1] : undefined
}

/**
 * 判断一条 `tool/result` 事件是否属于 DSH 宿主修剪替换事件。
 * 必须具备结构证据（`surfaceOp.op === 'replace'`，或明确接替已被 `compaction/prune` 遮蔽的同 `callId` 事件且含修剪标记），
 * 仅正文引用了修剪标记字面量时绝不误判为 `compacted`。
 */
export function isHostPrunedToolResultEvent(event, shadowedSeqs, options = {}) {
  if (event?.type !== 'tool/result') return false
  const op = event.surfaceOp
  const isReplace = op !== null && typeof op === 'object' && op.op === 'replace'
  const replaceRange = extractReplaceRange(op)
  const sources = Array.isArray(event.sourceEventSeqs) ? event.sourceEventSeqs : []
  const text = extractToolResultText(event)
  const hasMarker = text.includes(HOST_PRUNE_MARKER.trim())
  if (isReplace) {
    if (hasMarker || sources.length > 0 || replaceRange !== undefined) return true
    if (sources.some(seq => shadowedSeqs?.has?.(seq))) return true
  }
  if (options?.replacesShadowedSeq === true && hasMarker) return true
  return false
}

/**
 * 从会话事件流中恢复未被宿主修剪的原始完整 `tool/result` 文本与关联元数据。
 *
 * @param {readonly object[]} events 会话事件（按 seq 递增）。
 * @param {{callId?: string, originalSeq?: number, decisionId?: string}} ref 恢复引用。
 * @returns {{
 *   callId?: string,
 *   originalSeq?: number,
 *   replacementSeq?: number,
 *   decisionId?: string,
 *   compacted: boolean,
 *   text: string,
 *   visibleText: string,
 *   fullChars: number,
 *   visibleChars: number,
 * }|undefined} 恢复结果；未找到返回 undefined。
 */
export function recoverOriginalToolResult(events, ref = {}) {
  if (!Array.isArray(events) || events.length === 0) return undefined
  const targetCallId = typeof ref?.callId === 'string' && ref.callId !== '' ? ref.callId : undefined
  const targetSeq = Number.isSafeInteger(ref?.originalSeq) ? ref.originalSeq : undefined
  const targetDecisionId = typeof ref?.decisionId === 'string' && ref.decisionId !== '' ? ref.decisionId : undefined
  if (targetCallId === undefined && targetSeq === undefined && targetDecisionId === undefined) return undefined

  const shadowedSeqs = new Set()
  const shadowedRanges = []
  const advisorCallIds = new Set()
  let sawAnyToolCall = false
  for (const ev of events) {
    if (ev?.type === 'tool/call') {
      sawAnyToolCall = true
      if (isConsultAdvisorToolCallEvent(ev) && typeof ev.data?.callId === 'string' && ev.data.callId !== '') {
        advisorCallIds.add(ev.data.callId)
      }
    } else if (ev?.type === 'compaction/prune') {
      if (Array.isArray(ev.data?.shadowedSeqs)) {
        for (const seq of ev.data.shadowedSeqs) {
          if (Number.isSafeInteger(seq)) shadowedSeqs.add(seq)
        }
      }
      const sr = extractShadowedRange(ev.data)
      if (sr !== undefined) shadowedRanges.push(sr)
    }
  }

  let originalEvent
  let replacementEvent

  for (const ev of events) {
    if (ev?.type !== 'tool/result') continue
    const cid = ev.data?.message?.source?.callId
    const text = extractToolResultText(ev)
    const metaId = extractAdvisorMetaDecisionId(text)
    const isReplace = ev.surfaceOp !== null && typeof ev.surfaceOp === 'object' && ev.surfaceOp.op === 'replace'
    const replaceRange = extractReplaceRange(ev.surfaceOp)
    const sources = Array.isArray(ev.sourceEventSeqs) ? ev.sourceEventSeqs : []
    const decisionIdAllowed = targetDecisionId !== undefined
      && metaId === targetDecisionId
      && (!sawAnyToolCall || (typeof cid === 'string' && advisorCallIds.has(cid)))

    const matchesOriginal = !isReplace && (
      (targetSeq !== undefined && ev.seq === targetSeq)
      || (targetCallId !== undefined && cid === targetCallId)
      || decisionIdAllowed
    )
    if (matchesOriginal && originalEvent === undefined) {
      originalEvent = ev
      continue
    }

    const origSeq = originalEvent?.seq
    const origCid = originalEvent?.data?.message?.source?.callId
    const origIsShadowed = Number.isSafeInteger(origSeq)
      && (shadowedSeqs.has(origSeq) || isSeqInRanges(origSeq, shadowedRanges))
    const matchesReplace = isReplace && (
      (Number.isSafeInteger(origSeq) && (sources.includes(origSeq) || (replaceRange !== undefined && isSeqInRanges(origSeq, [replaceRange]))))
      || (targetSeq !== undefined && (sources.includes(targetSeq) || (replaceRange !== undefined && isSeqInRanges(targetSeq, [replaceRange]))))
      || (typeof origCid === 'string' && origCid !== '' && cid === origCid)
      || (targetCallId !== undefined && cid === targetCallId)
    )
    const matchesShadowedNoLink = !isReplace
      && originalEvent !== undefined
      && origIsShadowed
      && typeof origCid === 'string'
      && origCid !== ''
      && cid === origCid
      && text.includes(HOST_PRUNE_MARKER.trim())
    if (matchesReplace || matchesShadowedNoLink) {
      replacementEvent = ev
    }
  }

  if (originalEvent === undefined) return undefined
  const text = extractToolResultText(originalEvent)
  const visibleText = replacementEvent !== undefined ? extractToolResultText(replacementEvent) : text
  const origSeq = originalEvent.seq
  const origIsShadowed = Number.isSafeInteger(origSeq)
    && (shadowedSeqs.has(origSeq) || isSeqInRanges(origSeq, shadowedRanges))
  const compacted = replacementEvent !== undefined
    && (isHostPrunedToolResultEvent(replacementEvent, shadowedSeqs, { replacesShadowedSeq: origIsShadowed }) || visibleText !== text)
  return {
    callId: originalEvent.data?.message?.source?.callId,
    originalSeq: originalEvent.seq,
    ...(replacementEvent !== undefined ? { replacementSeq: replacementEvent.seq } : {}),
    decisionId: extractAdvisorMetaDecisionId(text) ?? targetDecisionId,
    compacted,
    text,
    visibleText,
    fullChars: Array.from(text).length,
    visibleChars: Array.from(visibleText).length,
  }
}

export {
  BUDGET_SOURCE_SET,
  BRIDGE_VIS_SET,
  COLLECTION_SET,
  GENERATION_SET,
  HOST_VIS_SET,
  LOCAL_SET,
}
