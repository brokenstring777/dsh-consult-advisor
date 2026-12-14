/**
 * 顾问输出完整性、本地字节核算、宿主修剪可见性与最小诊断（CT-06 单一事实源，纯函数）。
 *
 * 隐私边界：
 * - 所有诊断结构只包含固定枚举、非负整数、短哈希与关联 ID；
 * - 绝不包含顾问正文、凭据、文件路径或工具参数。
 */

import { cutToBytes } from './redaction.js'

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

/** 外部桥接输入可见性枚举（排除项说明：Agylink 桥接输入预算/省略不在插件内追踪，显式记为未观测）。 */
export const BRIDGE_INPUT_VISIBILITY = Object.freeze([
  'unobserved', 'not_applicable', 'unknown',
])

/** 非正常终态（带已收正文时）对应的唯一输出残缺原因码。 */
export const OUTPUT_INCOMPLETE_REASONS = Object.freeze([
  'provider_error', 'stream_failed', 'no_terminal_state', 'unexpected_finish',
])

/** `maxOutputTokens` 生效来源枚举。 */
export const MAX_OUTPUT_TOKEN_SOURCES = Object.freeze([
  'default',
  'dynamic_reasoning',
  'dynamic_audit',
  'legacy_persisted_2048',
  'explicit_config',
  'unknown',
])

const GENERATION_SET = new Set(GENERATION_INTEGRITY)
const COLLECTION_SET = new Set(COLLECTION_INTEGRITY)
const LOCAL_SET = new Set(LOCAL_DELIVERY)
const HOST_VIS_SET = new Set(HOST_VISIBILITY)
const BRIDGE_VIS_SET = new Set(BRIDGE_INPUT_VISIBILITY)
const BUDGET_SOURCE_SET = new Set(MAX_OUTPUT_TOKEN_SOURCES)

const DECISION_META_ID_RE = /\[advisor-meta:\s*[^\]]*\bid=([A-Za-z0-9._:-]{1,128})\b/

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
 * 无法观测的阶段显式标记为 `'unknown'`；外部桥接路由（如 `antigravity`）显式记录 `bridgeInputVisibility: 'unobserved'`。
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
  const bridgeInputVisibility = provider === 'antigravity'
    ? 'unobserved'
    : (provider !== '' ? 'not_applicable' : 'unknown')

  const maxOutputTokens = posInt(input?.maxOutputTokens) ?? posInt(response.maxOutputTokens)
  const maxOutputTokensSource = BUDGET_SOURCE_SET.has(input?.maxOutputTokensSource)
    ? input.maxOutputTokensSource
    : 'unknown'
  const maxResponseBytes = posInt(parsed?.maxBodyBytes) ?? posInt(input?.maxResponseBytes)
  const outputBytesBefore = nonNegInt(parsed?.outputBytesBefore)
    ?? (typeof response.text === 'string' ? Buffer.byteLength(response.text, 'utf8') : undefined)
  const bodyBytesAfterClip = nonNegInt(parsed?.bodyBytesAfterClip)
  const markerBytes = nonNegInt(parsed?.markerBytes)
  const outputBytesAfter = nonNegInt(parsed?.outputBytesAfter)

  const reasons = Array.isArray(input?.partialReasons)
    ? [...new Set(input.partialReasons.filter(r => typeof r === 'string' && r.length > 0))]
    : []

  return Object.freeze({
    generationIntegrity,
    collectionIntegrity,
    localDelivery,
    hostVisibility,
    bridgeInputVisibility,
    partialReasons: Object.freeze(reasons),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    maxOutputTokensSource,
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

/** 从工具结果渲染文本中提取插件写入的 `decisionId` 恢复锚点（不含正文）。 */
export function extractAdvisorMetaDecisionId(text) {
  if (typeof text !== 'string' || text.length === 0) return undefined
  const match = DECISION_META_ID_RE.exec(text)
  return match ? match[1] : undefined
}

/** 判断一条 `tool/result` 事件是否属于 DSH 宿主修剪替换事件。 */
export function isHostPrunedToolResultEvent(event, shadowedSeqs) {
  if (event?.type !== 'tool/result') return false
  const op = event.surfaceOp
  const isReplace = op !== null && typeof op === 'object' && op.op === 'replace'
  const sources = Array.isArray(event.sourceEventSeqs) ? event.sourceEventSeqs : []
  const text = extractToolResultText(event)
  const hasMarker = text.includes(HOST_PRUNE_MARKER.trim())
  if (isReplace && (hasMarker || sources.some(seq => shadowedSeqs?.has?.(seq)))) return true
  if (isReplace && sources.length > 0) return true
  if (hasMarker) return true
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
  for (const ev of events) {
    if (ev?.type === 'compaction/prune' && Array.isArray(ev.data?.shadowedSeqs)) {
      for (const seq of ev.data.shadowedSeqs) {
        if (Number.isSafeInteger(seq)) shadowedSeqs.add(seq)
      }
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
    const sources = Array.isArray(ev.sourceEventSeqs) ? ev.sourceEventSeqs : []

    const matchesOriginal = !isReplace && (
      (targetSeq !== undefined && ev.seq === targetSeq)
      || (targetCallId !== undefined && cid === targetCallId)
      || (targetDecisionId !== undefined && metaId === targetDecisionId)
    )
    if (matchesOriginal && originalEvent === undefined) {
      originalEvent = ev
      continue
    }

    const matchesReplacement = isReplace && (
      (originalEvent !== undefined && Number.isSafeInteger(originalEvent.seq) && sources.includes(originalEvent.seq))
      || (targetSeq !== undefined && sources.includes(targetSeq))
      || (targetCallId !== undefined && cid === targetCallId)
      || (targetDecisionId !== undefined && metaId === targetDecisionId)
    )
    if (matchesReplacement) {
      replacementEvent = ev
    }
  }

  if (originalEvent === undefined) return undefined
  const text = extractToolResultText(originalEvent)
  const visibleText = replacementEvent !== undefined ? extractToolResultText(replacementEvent) : text
  const compacted = replacementEvent !== undefined
    && (isHostPrunedToolResultEvent(replacementEvent, shadowedSeqs) || visibleText !== text)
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
