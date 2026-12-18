/**
 * 证据清单、去重与动态预算分配（P0 + P1 核心引擎，纯函数）。
 *
 * 设计原则：
 * 1. 先固定分母，再裁剪：在预算分配前冻结本次任务的证据清单（含每项必要性、可用性、
 *    脱敏后字节长度与进程内校验值），严禁把放不下的必要项移出分母。
 * 2. 四级分类确定性完成：只看消息角色、位置、工具类型与失败状态，不靠主观猜测：
 *    - `required_task`：首条/最新人工指令、中间用户纠正、audit 任务/请求证据；
 *    - `required_evidence`：本轮关键改动/命令/失败/验证结果、最近工具结果与最新助手答复、audit 全部入选证据；
 *    - `relevant_background`：较早助手结论、运行时通知、非重复早期上下文；
 *    - `optional_history`：相同内容的重复只读工具输出、早期只读大日志与历史顾问意见。
 * 3. 单条限制转为软预算参考（64 KB 参数 / 128 KB 正文）：总预算充足时借用剩余空间完整发送；
 *    竞争时先给其他必要项留位，通过注水法（water-filling）均衡分配，绝不让一条大项把更早的小项整批挤掉。
 * 4. 覆盖范围与审阅结论分开记录：空清单与未知分母（事件溢出）均绝不显示 100%。
 */

import { createHash } from 'node:crypto'

import {
  COMPACT_TOOL_KEEP,
  OMITTED_MARKER,
  clip,
  formatToolArgsWithMeta,
  isHumanMessage,
} from './conversation.js'
import { SOFT_MESSAGE_BYTES, SOFT_TOOL_ARGS_BYTES } from './context-budget.js'
import { READONLY_TOOLS } from './delivery.js'
import { cutToBytes, cutToBytesKeepingEnds } from './redaction.js'

/** 覆盖状态固定枚举。 */
export const COVERAGE_STATUSES = Object.freeze([
  'complete',
  'compacted',
  'chunked_complete',
  'partial',
])

/** 允许落盘与结果透传的覆盖缺口固定枚举（不含自由正文与动态工具名）。 */
export const COVERAGE_GAPS = Object.freeze([
  'source_overflow',
  'source_clipped',
  'scan_cap',
  'message_clip',
  'args_clip',
  'budget_trim',
  'edited_clip',
  'user_edited',
  'privacy_summary',
  'images_missing',
  'missing_chunks',
  'synthesis_condensed',
  'synthesis_truncated',
  'insufficient_capacity',
  'batch_budget_insufficient', // 仅兼容历史日志；新计划通过 batchSkipReason 解释跳批。
])

/** 证据必要性级别。 */
export const EVIDENCE_LEVELS = Object.freeze([
  'required_task',
  'required_evidence',
  'relevant_background',
  'optional_history',
])

/** compact 模式下早期只读工具正文预览上限（字节）。 */
const COMPACT_READ_PREVIEW_BYTES = 1200

/** compact 模式下早期只读工具参数预览上限（字节）。 */
const COMPACT_TOOL_ARGS_BYTES = 400

/** 每条消息在转录中的固定 framing 开销估算（字节）。 */
const MESSAGE_FRAMING_BYTES = 64

/** 带 Args 行时的额外 framing 开销（字节）。 */
const ARGS_FRAMING_BYTES = 16

/** 单条必需项被裁剪时的最小可用载荷下限（字节）。 */
const MIN_REQUIRED_BODY_BYTES = 128

/** 最新人工消息之前保留在必要集中的有界最近历史工具条数（防短跟进漏审刚完成的变更/部署，同时避免历史长链撑爆分母）。 */
const RECENT_HISTORY_REQUIRED_LIMIT = 3

/** 单条借用剩余预算的硬天花板（512 KiB，防止调大 maxConversationBytes 后单项膨胀到 ~1 MiB）。 */
export const HARD_MAX_SINGLE_ITEM_BYTES = 524_288

/** 明确确认为只读且无副作用的工具名集合（复用 delivery.js 单一数据源）；未列入的未知工具默认按必要证据处理。 */
export const KNOWN_READONLY_TOOLS = READONLY_TOOLS

/** 顾问历史意见的工具名集合（属于可选历史）。 */
const PRIOR_ADVICE_TOOL_NAMES = new Set(['consult_advisor', 'advisor_review'])

function sha256Hex(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex')
}

export function utf8Bytes(text) {
  return typeof text === 'string' && text.length > 0 ? Buffer.byteLength(text, 'utf8') : 0
}

export function messageSerializedCost(message) {
  const contentBytes = utf8Bytes(String(message?.content ?? ''))
  const argsBytes = typeof message?.args === 'string' && message.args.length > 0
    ? utf8Bytes(message.args) + ARGS_FRAMING_BYTES
    : 0
  return contentBytes + argsBytes + MESSAGE_FRAMING_BYTES
}

function isKeepTool(message) {
  if (message?.role !== 'tool') return false
  if (message.isError === true) return true
  const toolName = String(message.name ?? '').toLowerCase()
  return COMPACT_TOOL_KEEP.has(toolName)
}

export function isPriorAdviceTool(message) {
  if (message?.role !== 'tool') return false
  return PRIOR_ADVICE_TOOL_NAMES.has(String(message.name ?? '').toLowerCase())
}

function isKnownReadOnlyTool(message) {
  if (message?.role !== 'tool') return false
  return KNOWN_READONLY_TOOLS.has(String(message.name ?? '').toLowerCase())
}

function isReadOnlyOptionalCandidate(message, index, recentToolIndices) {
  if (message?.role !== 'tool') return false
  if (message.isError === true || recentToolIndices.has(index)) return false
  if (isKeepTool(message) || isPriorAdviceTool(message)) return false
  return isKnownReadOnlyTool(message)
}

/**
 * 冻结本次任务的证据清单（在预算分配与裁剪之前调用）。
 *
 * 规则：
 * - `audit` 模式下，证据包中所有条目均为必要项（任务/请求为 `required_task`，其余为 `required_evidence`），
 *   绝不混入主模型回复或做跨项合并。
 * - 非 `audit` 模式下：
 *   - 全部人工消息（首条任务、中间纠正、最新指令）均为 `required_task`；
 *   - 最新一条助手回复、最近 2 条工具结果、以及最新人工消息之后的变更/命令/失败工具结果为 `required_evidence`；
 *   - 与更晚条目完全同内容（工具名 + 参数 + 正文哈希一致）的早期只读工具输出标为 `optional_history` + `duplicateOf`
 *     （相同路径不同版本因哈希不同，绝不误合并）。
 *
 * @param {readonly object[]} sanitizedMessages 已完成隐私档位过滤、敏感检查与脱敏的完整候选消息。
 * @param {{
 *   advisorMode?: string,
 *   sourceMeta?: {overflow?: boolean, droppedEvents?: number, droppedHumanMessages?: number, missingCallBackfills?: number},
 *   privacyTier?: 'full'|'summary',
 *   tierDroppedMessages?: number,
 *   sourceSlots?: object[],
 * }} [options] 选项。
 * @returns {object} 冻结的证据清单。
 */
export function buildEvidenceInventory(sanitizedMessages, options = {}) {
  const visible = Array.isArray(sanitizedMessages) ? sanitizedMessages : []
  const list = options.sourceSlots?.map(slot => slot.visibleIndex === undefined
    ? slot : visible[slot.visibleIndex]) ?? visible
  const isAudit = options?.advisorMode === 'audit'
  const contextMode = options?.contextMode === 'compact' ? 'compact' : 'full'
  const strategy = options?.strategy ?? 'smart'
  const sourceMeta = options?.sourceMeta ?? {}

  const humanIndices = []
  const toolIndices = []
  let lastAssistantIndex = -1
  for (let i = 0; i < list.length; i += 1) {
    const msg = list[i]
    if (isHumanMessage(msg) && String(msg?.content ?? '') !== OMITTED_MARKER) {
      humanIndices.push(i)
    } else if (msg?.role === 'tool') {
      toolIndices.push(i)
    } else if (msg?.role === 'assistant') {
      lastAssistantIndex = i
    }
  }
  const firstHuman = humanIndices.length > 0 ? humanIndices[0] : -1
  const lastHuman = humanIndices.length > 0 ? humanIndices[humanIndices.length - 1] : -1
  const recentToolIndices = new Set(toolIndices.slice(-2))
  // 有界最近历史必要集：保留最新人工消息之前最近 K 条非只读/失败/未知工具，
  // 既防止 50 轮历史把分母撑爆，又防止上一轮关键 edit/deploy 在用户回一句 "continue?" 后被静默当背景省略。
  const recentHistoryRequiredIndices = new Set()
  if (!isAudit && lastHuman > 0) {
    for (let i = lastHuman - 1; i >= 0 && recentHistoryRequiredIndices.size < RECENT_HISTORY_REQUIRED_LIMIT; i -= 1) {
      const msg = list[i]
      if (msg?.role !== 'tool' || isPriorAdviceTool(msg)) continue
      if (msg.isError === true || isKeepTool(msg) || !isKnownReadOnlyTool(msg)) {
        recentHistoryRequiredIndices.add(i)
      }
    }
  }

  // 相同内容去重索引：仅对非错误、非写/命令类的只读工具按 (toolName + args + content) 精确哈希匹配，
  // 保留最晚出现的那一条，把更早的完全相同副本标为 duplicateOf；不同版本内容哈希不同，绝不误合并。
  const latestReadBySignature = new Map()
  if (!isAudit) {
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const msg = list[i]
      if (msg?.role !== 'tool' || msg.isError === true) continue
      if (isKeepTool(msg) || isPriorAdviceTool(msg) || !isKnownReadOnlyTool(msg)) continue
      const sig = sha256Hex(`${String(msg.name ?? '').toLowerCase()}\0${String(msg.args ?? '')}\0${String(msg.content ?? '')}`)
      if (!latestReadBySignature.has(sig)) {
        latestReadBySignature.set(sig, i)
      }
    }
  }

  // 预分配每条消息在本轮的稳定证据 ID（audit 沿用 pack 已有 evidenceId）。
  const assignedIds = list.map((msg, i) => (
    isAudit && typeof msg?.evidenceId === 'string' && /^E[1-9]\d{0,5}$/.test(msg.evidenceId) ? msg.evidenceId : `E${i + 1}`
  ))

  // 模型 focus 只作提问。只有明确标记的最新人工消息能点名可见背景。
  const instruction = list[lastHuman]?.human === true ? String(list[lastHuman].content ?? '') : ''
  const refs = new Set(instruction.match(/\bE[1-9]\d{0,5}\b/g) ?? [])
  let promotionsLeft = 8
  const items = []
  const excluded = []
  for (let i = 0; i < list.length; i += 1) {
    const msg = list[i]
    const id = assignedIds[i]
    const content = String(msg?.content ?? '')
    const args = typeof msg?.args === 'string' ? msg.args : ''
    const contentBytes = utf8Bytes(content)
    const argsBytes = utf8Bytes(args)
    const totalBytes = contentBytes + argsBytes
    const contentHash = sha256Hex(`${args}\0${content}`)

    let duplicateOf
    if (!isAudit && msg?.role === 'tool' && msg.isError !== true && !recentToolIndices.has(i)
      && !isKeepTool(msg) && !isPriorAdviceTool(msg) && contentBytes > 128) {
      const sig = sha256Hex(`${String(msg.name ?? '').toLowerCase()}\0${args}\0${content}`)
      const latestIdx = latestReadBySignature.get(sig)
      if (latestIdx !== undefined && latestIdx > i) {
        duplicateOf = assignedIds[latestIdx]
      }
    }

    let level = 'relevant_background'
    let priority = 50
    if (isAudit) {
      if (msg?.evidenceKind === 'task_anchor' || msg?.evidenceKind === 'user_request' || isHumanMessage(msg)) {
        level = 'required_task'
        priority = msg?.evidenceKind === 'user_request' ? 100 : 98
      } else {
        level = 'required_evidence'
        priority = 80
      }
    } else if (isHumanMessage(msg) && content !== OMITTED_MARKER) {
      level = 'required_task'
      if (i === lastHuman) priority = 100
      else if (i === firstHuman) priority = 98 // 原始任务锚点与最新指令同为双核心锚点
      else priority = 95 // 中间用户纠正按新旧优先，次于双核心锚点
    } else if (duplicateOf !== undefined) {
      level = 'optional_history'
      priority = 10
    } else if (isPriorAdviceTool(msg)) {
      level = 'optional_history'
      priority = 15
    } else if (i === lastAssistantIndex) {
      level = 'required_evidence'
      priority = 85
    } else if (msg?.role === 'tool') {
      const inCurrentTurn = lastHuman >= 0 ? i > lastHuman : true
      const knownReadOnly = isKnownReadOnlyTool(msg)
      if (inCurrentTurn && (msg.isError === true || recentToolIndices.has(i) || isKeepTool(msg))) {
        level = 'required_evidence'
        priority = msg.isError === true ? 84 : (recentToolIndices.has(i) ? 82 : 80)
      } else if (inCurrentTurn && (strategy === 'complete' || !knownReadOnly)) {
        level = 'required_evidence'
        priority = knownReadOnly ? 76 : 78
      } else if (inCurrentTurn && contextMode === 'compact') {
        level = 'optional_history'
        priority = 20
      } else if (inCurrentTurn && lastHuman >= 0) {
        level = 'relevant_background'
        priority = 65
      } else if (msg.callArgsMissing === true) {
        // 上游配对 tool/call 丢失导致工具身份不明：保留在必要集以暴露 source_clipped 缺口。
        level = 'required_evidence'
        priority = 72
      } else if (recentHistoryRequiredIndices.has(i)) {
        // 最新人工消息之前的有界最近历史关键工具（写/命令/失败/未知）：留必要集防短跟进漏审。
        level = 'required_evidence'
        priority = msg.isError === true ? 75 : 74
      } else if (msg.isError === true || isKeepTool(msg)) {
        level = 'relevant_background'
        priority = msg.isError === true ? 70 : 55
      } else if (recentToolIndices.has(i)) {
        level = 'relevant_background'
        priority = 60
      } else if (!knownReadOnly) {
        // 历史未知工具：complete 策略下保守进必要集，smart/economy 下归相关背景，避免历史长链虚撑必要分母。
        level = strategy === 'complete' ? 'required_evidence' : 'relevant_background'
        priority = strategy === 'complete' ? 72 : 52
      } else {
        level = 'optional_history'
        priority = 20
      }
    } else if (msg?.role === 'notice') {
      level = (lastHuman >= 0 && i > lastHuman) ? 'relevant_background' : 'optional_history'
      priority = (lastHuman >= 0 && i > lastHuman) ? 50 : 25
    } else {
      // 较早助手消息：保留为相关背景
      level = 'relevant_background'
      priority = 45
    }

    const hidden = options.sourceSlots !== undefined && options.sourceSlots[i].visibleIndex === undefined
    if (!hidden && level === 'relevant_background' && promotionsLeft > 0 && refs.has(id)) {
      level = 'required_evidence'
      priority = 86
      promotionsLeft--
    }
    const required = level === 'required_task' || level === 'required_evidence'
    let availability = 'complete'
    if (msg?.scanCapped === true || msg?.rawContentCapped === true || msg?.rawArgsCapped === true) {
      availability = 'scan_capped'
    } else if (msg?.sourceClipped === true || msg?.structuredArgsTruncated === true || msg?.callArgsMissing === true) {
      availability = 'source_clipped'
    }

    if (hidden) {
      excluded.push(Object.freeze({ id, level, required }))
      continue
    }
    items.push(Object.freeze({
      id,
      index: items.length,
      role: msg?.role ?? 'unknown',
      ...(typeof msg?.name === 'string' && msg.name !== '' ? { name: msg.name } : {}),
      level,
      priority,
      required,
      availability,
      contentBytes,
      argsBytes,
      totalBytes,
      contentHash,
      ...(duplicateOf !== undefined ? { duplicateOf } : {}),
    }))
  }

  const droppedEvents = Number.isSafeInteger(sourceMeta.droppedEvents) && sourceMeta.droppedEvents > 0
    ? sourceMeta.droppedEvents
    : 0
  const droppedHumanMessages = Number.isSafeInteger(sourceMeta.droppedHumanMessages) && sourceMeta.droppedHumanMessages > 0
    ? sourceMeta.droppedHumanMessages
    : 0
  const missingCallBackfills = Number.isSafeInteger(sourceMeta.missingCallBackfills) && sourceMeta.missingCallBackfills > 0
    ? sourceMeta.missingCallBackfills
    : 0
  const upstreamEventsOverflow = sourceMeta.overflow === true || droppedEvents > 0
  const unknownDenominator = upstreamEventsOverflow
  const requiredTotal = items.filter(item => item.required).length + excluded.filter(item => item.required).length
  const versionHash = sha256Hex(JSON.stringify([...items, ...excluded].map(item => [
    item.id, item.role, item.level, item.availability, item.totalBytes, item.contentHash,
  ]))).slice(0, 12)

  return Object.freeze({
    version: `inv1-${versionHash}`,
    items: Object.freeze(items),
    excluded: Object.freeze(excluded),
    requiredTotal,
    totalItems: items.length,
    emptyInventory: requiredTotal === 0,
    unknownDenominator,
    sourceGaps: Object.freeze({
      upstreamEventsOverflow,
      droppedEvents,
      droppedHumanMessages,
      missingCallBackfills,
      sourceClippedItems: items.filter(item => item.availability === 'source_clipped').length,
      scanCappedItems: items.filter(item => item.availability === 'scan_capped').length,
      requiredSourceClippedItems: items.filter(item => item.required && item.availability === 'source_clipped').length,
      requiredScanCappedItems: items.filter(item => item.required && item.availability === 'scan_capped').length,
    }),
  })
}

// 按完整标识匹配，不把 Q17、Q170、Q17-v1 当成同一条记录；E 编号留给证据清单。
const RECORD_KEY = /(?<![\w#./-])(?:#[A-Za-z]{0,8}|[A-Z]{1,8})[-_]?\d{2,16}(?:[-_][A-Za-z0-9]{1,12})?(?![\w#/-]|\.\w)/g

const MAX_LINKED_KEYS = 64
const MAX_LINKED_LINE_BYTES = 256
const MIN_LINKED_PREVIEW_BYTES = 512

function compactReadSuffix(message) {
  return `\n[earlier ${message.name ?? 'tool'} output compacted]`
}

const RECORD_ID_FIELD = /^(?:id|Id|ID|[A-Za-z]\w*(?:_id|Id|ID))$/

// 同号多行只接受一种可核实的结构：索引可以重复引用，唯一对象键必须与首个 ID 字段相同。
// 先验证整个 JSON，再用结构标记定位原文。不能重序列化（可能改变字段顺序、数字精度或吞掉重名键）。
function linkedObjectExcerpt(raw, keys, budget, key) {
  if (!/^\s*[\[{]/.test(raw)) return ''
  try { JSON.parse(raw) } catch { return '' }
  const stack = []
  let record, start, end
  let seenKey = false
  for (const match of raw.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}\[\]]/g)) {
    const [token, quoted, colon] = match
    const parent = stack.at(-1)
    if (quoted) {
      const value = quoted.includes('\\') ? JSON.parse(quoted) : quoted.slice(1, -1)
      const linked = value === key
      if (!linked) {
        // 同号的自由文本可能是更正；其他被独立引用的编号也不能忽略。
        for (const [ref] of value.matchAll(RECORD_KEY)) {
          if (keys.has(ref) || (!colon && parent === record && RECORD_ID_FIELD.test(parent.field))) return ''
        }
      }
      if (colon) {
        if (parent.names.has(value) || (linked && seenKey)) return ''
        if (linked) seenKey = true
        if (start !== undefined && end === undefined && parent !== record && RECORD_ID_FIELD.test(value)) return ''
        parent.names.add(value)
        parent.field = value
        parent.offset = match.index
      } else if (linked && parent.names) {
        if (parent !== record || parent.names.size !== 1 || !RECORD_ID_FIELD.test(parent.field)) return ''
        start = parent.offset
      }
    } else if (token === '{' || token === '[') {
      if (stack.length >= 64) return ''
      const frame = token === '{' ? { names: new Set() } : {}
      if (parent?.field === key) {
        if (record || !frame.names) return ''
        record = frame
      }
      stack.push(frame)
    } else {
      const closed = stack.pop()
      // 只取 ID 到首个闭合子对象，遇到列表不跨过去找其他记录。
      if (record && stack.at(-1) === record && end === undefined) {
        if (start === undefined || !closed.names?.size) return ''
        end = match.index + 1
      }
    }
  }
  if (end === undefined || utf8Bytes(raw.slice(0, start)) < budget / 2 || utf8Bytes(raw.slice(end)) < budget / 2) return ''
  const excerpt = raw.slice(start, end)
  return utf8Bytes(excerpt) <= Math.min(MAX_LINKED_LINE_BYTES, budget / 5) ? excerpt : ''
}

function uniqueLinkedLine(raw, keys, budget) {
  let start = -1
  let end = -1
  for (const match of raw.matchAll(RECORD_KEY)) {
    if (!keys.has(match[0])) continue
    // 仅结构明确的同号对象允许跨行；普通多行或多个版本仍不选。
    if (start !== -1) {
      if (match.index >= end) return linkedObjectExcerpt(raw, keys, budget, match[0])
      continue
    }
    start = raw.lastIndexOf('\n', match.index) + 1
    end = raw.indexOf('\n', match.index)
    if (start === 0 || end === -1 || end - start > MAX_LINKED_LINE_BYTES + 1) return ''
  }
  if (start === -1) return ''
  const line = raw.slice(start, end).replace(/\r$/, '')
  // 中段最多占原预算的五分之一，且须完全落在原首尾预览之间。
  if (utf8Bytes(line) > Math.min(MAX_LINKED_LINE_BYTES, budget / 5)) return ''
  if (utf8Bytes(raw.slice(0, start)) < budget / 2 || utf8Bytes(raw.slice(end)) < budget / 2) return ''
  return line
}

// 先冻结入选项和裁剪状态，再定位中段。节选不参与下一条定位，避免自证或传递扩散。
function retainLinkedLines(list, inventory, allocation) {
  const keys = new Set()
  const shownBodies = new Set()
  const targets = []
  const messages = allocation.trim.messages
  const lastHuman = list.findLastIndex(isHumanMessage)
  for (const item of inventory.items) {
    const delivery = allocation.itemDelivery.get(item.index)
    if (!delivery?.kept || item.availability !== 'complete' || item.duplicateOf) continue
    const msg = messages[delivery.messageIndex ?? item.index]
    const read = isKnownReadOnlyTool(msg) && !isPriorAdviceTool(msg) && !msg.isError
    const shortened = msg.compacted ? item.contentBytes > COMPACT_READ_PREVIEW_BYTES
      : msg.clipped && item.contentBytes > delivery.contentSentBytes
    if (read && shortened) {
      targets.push({ item, delivery, msg })
    } else if (delivery.complete && item.required && item.index >= lastHuman
      && (read || (item.index === lastHuman && msg.human === true))) {
      const body = String(msg.content ?? '')
      if (shownBodies.has(body)) continue
      shownBodies.add(body)
      for (const [key] of body.matchAll(RECORD_KEY)) {
        if (!/^E\d+$/.test(key)) keys.add(key)
        if (keys.size > MAX_LINKED_KEYS) return
      }
    }
  }
  if (!keys.size) return
  for (const { item, delivery, msg } of targets) {
    const raw = String(list[item.index].content)
    // 清单按工具名、参数和正文去重；这里还要排除不同参数返回的同一份正文。
    if (shownBodies.has(raw)) continue
    const suffix = msg.compacted ? compactReadSuffix(msg) : ''
    const budget = delivery.contentSentBytes - utf8Bytes(suffix)
    if (budget < MIN_LINKED_PREVIEW_BYTES || !msg.content.endsWith(suffix)) continue
    const line = uniqueLinkedLine(raw, keys, budget)
    if (!line) continue
    const cut = cutToBytesKeepingEnds(raw, budget, line)
    const updated = { ...msg, content: cut.text + suffix }
    messages[delivery.messageIndex ?? item.index] = updated
    if (msg.compacted) allocation.workingMessages[item.index] = updated
    delivery.contentSentBytes = cut.bytes + utf8Bytes(suffix)
  }
}

/**
 * 折叠单条早期只读工具输出（与 `compactConversation` 同口径，但可按需精准触发）。
 * @param {object} message 消息。
 * @param {object} [item] 对应清单条目。
 * @param {boolean} [keepReadEnds] 终审同时保留记录开头的身份和末尾的关联或状态。
 * @returns {object} 处理后的消息。
 */
function compactOptionalMessage(message, item, keepReadEnds = false) {
  if (message?.role !== 'tool') return message
  if (item?.duplicateOf) {
    const refText = `[duplicate of ${item.duplicateOf} (${message.name ?? 'tool'}); identical output shown later]`
    const rawArgs = typeof message.args === 'string' ? message.args : ''
    const needsCompactArgs = rawArgs.length > 0 && utf8Bytes(rawArgs) > COMPACT_TOOL_ARGS_BYTES
    const compactArgs = needsCompactArgs
      ? `${cutToBytes(rawArgs, COMPACT_TOOL_ARGS_BYTES).text}…[truncated]`
      : rawArgs
    return {
      ...message,
      compacted: true,
      deduplicated: true,
      ...(compactArgs.length > 0 ? { args: compactArgs } : {}),
      content: refText,
    }
  }
  const raw = String(message.content ?? '')
  const rawArgs = typeof message.args === 'string' ? message.args : ''
  const needsCompactArgs = rawArgs.length > 0 && utf8Bytes(rawArgs) > COMPACT_TOOL_ARGS_BYTES
  const compactArgs = needsCompactArgs
    ? `${cutToBytes(rawArgs, COMPACT_TOOL_ARGS_BYTES).text}…[truncated]`
    : rawArgs
  if (utf8Bytes(raw) <= COMPACT_READ_PREVIEW_BYTES) {
    return needsCompactArgs ? { ...message, args: compactArgs, compacted: true } : message
  }
  const preview = keepReadEnds
    ? cutToBytesKeepingEnds(raw, COMPACT_READ_PREVIEW_BYTES).text
    : clip(raw, COMPACT_READ_PREVIEW_BYTES).text
  return {
    ...message,
    compacted: true,
    ...(compactArgs.length > 0 ? { args: compactArgs } : {}),
    content: preview + compactReadSuffix(message),
  }
}

/**
 * 按给定字节上限裁剪单条消息的正文与工具参数（保留各自应得份额）。
 * @param {object} message 完整脱敏消息。
 * @param {number} maxTotalCost 允许的 `messageSerializedCost` 上限。
 * @param {{softArgsBytes?: number, softBodyBytes?: number, keepEnds?: boolean}} [limits] 软参考上限与终审首尾保留开关。
 * @returns {{message: object, contentClipped: boolean, argsClipped: boolean, contentSentBytes: number, argsSentBytes: number}}
 */
function fitMessageToBudget(message, maxTotalCost, limits = {}) {
  const currentCost = messageSerializedCost(message)
  const rawContent = String(message?.content ?? '')
  const rawArgs = typeof message?.args === 'string' ? message.args : ''
  const origContentBytes = utf8Bytes(rawContent)
  const origArgsBytes = utf8Bytes(rawArgs)
  if (currentCost <= maxTotalCost) {
    return {
      message,
      contentClipped: false,
      argsClipped: false,
      contentSentBytes: origContentBytes,
      argsSentBytes: origArgsBytes,
    }
  }
  const hasArgs = rawArgs.length > 0
  const overhead = MESSAGE_FRAMING_BYTES + (hasArgs ? ARGS_FRAMING_BYTES : 0)
  const payloadRoom = Math.max(0, maxTotalCost - overhead)
  const softArgs = limits.softArgsBytes ?? SOFT_TOOL_ARGS_BYTES
  const softBody = limits.softBodyBytes ?? SOFT_MESSAGE_BYTES

  let argsBudget = origArgsBytes
  let contentBudget = origContentBytes
  if (hasArgs && origContentBytes > 0) {
    if (origArgsBytes + origContentBytes > payloadRoom) {
      // 参数与正文同时存在时，按小项保完整、大项按比例/软上限缩减。
      const half = Math.floor(payloadRoom / 2)
      if (origArgsBytes <= Math.min(softArgs, half)) {
        argsBudget = origArgsBytes
        contentBudget = Math.max(0, payloadRoom - argsBudget)
      } else if (origContentBytes <= half) {
        contentBudget = origContentBytes
        argsBudget = Math.max(0, payloadRoom - contentBudget)
      } else {
        argsBudget = Math.min(origArgsBytes, Math.min(softArgs, Math.floor(payloadRoom * 0.4)))
        contentBudget = Math.max(0, payloadRoom - argsBudget)
      }
    }
  } else if (hasArgs) {
    argsBudget = Math.min(origArgsBytes, payloadRoom)
    contentBudget = 0
  } else {
    argsBudget = 0
    contentBudget = Math.min(origContentBytes, payloadRoom)
  }

  let nextArgs = rawArgs
  let argsClipped = false
  let argsBudgetClipped = false
  let argsSentBytes = origArgsBytes
  if (hasArgs && origArgsBytes > argsBudget) {
    // 预留 `…[truncated]` 后缀约 16 字节。
    const targetArgs = Math.max(0, argsBudget - 16)
    const formatted = formatToolArgsWithMeta(rawArgs, targetArgs)
    nextArgs = formatted.text
    if (formatted.truncated) {
      if (origArgsBytes > softArgs) argsClipped = true
      else argsBudgetClipped = true
    }
    argsSentBytes = targetArgs
  }

  let nextContent = rawContent
  let contentClipped = false
  let contentBudgetClipped = false
  let contentSentBytes = origContentBytes
  if (origContentBytes > contentBudget) {
    // 预留 `\n[…truncated…]` 后缀约 20 字节。
    const targetContent = Math.max(0, contentBudget - 20)
    // 终审的约束、更正、状态或定稿可能在末尾。中段标记计入原额度；极小切片不再二分。
    const cut = limits.keepEnds && targetContent >= MIN_REQUIRED_BODY_BYTES
      ? cutToBytesKeepingEnds(rawContent, targetContent)
      : clip(rawContent, targetContent)
    nextContent = cut.text
    if (cut.truncated) {
      if (origContentBytes > softBody) contentClipped = true
      else contentBudgetClipped = true
    }
    contentSentBytes = cut.bytes ?? targetContent
  }

  const budgetClipped = argsBudgetClipped || contentBudgetClipped
  const changed = contentClipped || argsClipped || budgetClipped
  const outMsg = changed
    ? {
      ...message,
      content: nextContent,
      ...(hasArgs ? { args: nextArgs } : {}),
      clipped: true,
      ...(contentClipped ? { contentClipped: true } : {}),
      ...(argsClipped ? { argsClipped: true } : {}),
      ...(budgetClipped ? { budgetClipped: true } : {}),
    }
    : message
  return {
    message: outMsg,
    contentClipped,
    argsClipped,
    budgetClipped,
    contentSentBytes,
    argsSentBytes,
  }
}

/**
 * 注水法（water-filling）给一组条目分配字节预算：小项先拿满，剩余空间在超额大项之间公平分配。
 * @param {Array<{index: number, cost: number}>} entries 条目及所需字节。
 * @param {number} totalBudget 可用总字节。
 * @returns {Map<number, number>} 每个 index 分到的预算字节数。
 */
function waterFillAllocations(entries, totalBudget) {
  const allocations = new Map()
  if (entries.length === 0) return allocations
  const remaining = [...entries].sort((a, b) => a.cost - b.cost)
  let budgetLeft = Math.max(0, totalBudget)
  let countLeft = remaining.length
  for (const entry of remaining) {
    const share = Math.floor(budgetLeft / countLeft)
    if (entry.cost <= share) {
      allocations.set(entry.index, entry.cost)
      budgetLeft -= entry.cost
    } else {
      allocations.set(entry.index, share)
      budgetLeft -= share
    }
    countLeft -= 1
  }
  return allocations
}

/**
 * 在冻结的证据清单与有效字节预算下，动态分配每条消息的外发预算。
 *
 * 行为保证：
 * 1. 总预算装得下时，单条 3 KB 工具参数与 30 KB 消息正文零裁剪完整发送；
 * 2. `contextMode === 'compact'` 或 `strategy === 'economy'` 时先去重并压缩可选历史；
 * 3. 超预算时先压缩/去重/省略 `optional_history`，再为所有 `required` 项预留预算，
 *    最后从新到旧填充能装下的 `relevant_background`（跳过放不下的大项以容纳更早小项），
 *    若仍有剩余空间则回补给受软上限约束的必要项。
 *
 * @param {readonly object[]} sanitizedMessages 脱敏后的完整候选消息。
 * @param {ReturnType<typeof buildEvidenceInventory>} inventory 冻结的证据清单。
 * @param {number} maxBytes 可用于对话消息的总字节预算。
 * @param {{
 *   contextMode?: 'full'|'compact',
 *   strategy?: 'economy'|'smart'|'complete',
 *   advisorMode?: string,
 *   keepReadEnds?: boolean,
 *   softMessageBytes?: number,
 *   softToolArgsBytes?: number,
 * }} [options] 分配选项。
 * @returns {object} 裁剪与覆盖分配结果。
 */
export function allocateDynamicBudget(sanitizedMessages, inventory, maxBytes, options = {}) {
  const allocation = allocateMessages(sanitizedMessages, inventory, maxBytes, options)
  if (options?.keepReadEnds === true && options.advisorMode !== 'audit' && allocation.trim.messages.length
    && (allocation.compactedOptionalCount || allocation.needsChunking || allocation.trim.truncated)) {
    retainLinkedLines(sanitizedMessages, inventory, allocation)
  }
  return allocation
}

function allocateMessages(sanitizedMessages, inventory, maxBytes, options) {
  const list = Array.isArray(sanitizedMessages) ? sanitizedMessages : []
  if (list.length === 0) {
    return {
      trim: { messages: [], omitted: 0, truncated: false, images: [] },
      workingMessages: [],
      keptIndices: new Set(),
      omittedIndices: new Set(),
      compactedOptionalCount: 0,
      deduplicatedCount: 0,
      requiredCoveredCount: 0,
      requiredIncompleteRefs: [],
      needsChunking: false,
      itemDelivery: new Map(),
    }
  }

  const isAudit = options?.advisorMode === 'audit'
  const contextMode = options?.contextMode === 'compact' ? 'compact' : 'full'
  const strategy = options?.strategy ?? 'smart'
  const softBodyBytes = options?.softMessageBytes ?? SOFT_MESSAGE_BYTES
  const softArgsBytes = options?.softToolArgsBytes ?? SOFT_TOOL_ARGS_BYTES
  const budget = Math.max(0, Math.floor(maxBytes))
  const itemByIndex = new Map(inventory.items.map(item => [item.index, item]))
  const collectImages = msgs => msgs.flatMap(msg => (Array.isArray(msg?.images) ? msg.images : []))

  const toolIndices = []
  for (let i = 0; i < list.length; i += 1) {
    if (list[i]?.role === 'tool') toolIndices.push(i)
  }
  const recentToolIndices = new Set(toolIndices.slice(-2))

  // 工作副本：记录压缩/去重后的消息。
  const working = list.map(msg => msg)
  let deduplicatedCount = 0
  let compactedOptionalCount = 0

  const applyDuplicateCollapse = () => {
    if (isAudit) return
    for (let i = 0; i < working.length; i += 1) {
      const item = itemByIndex.get(i)
      if (!item?.duplicateOf || working[i]?.deduplicated === true) continue
      const next = compactOptionalMessage(working[i], item)
      if (next !== working[i]) {
        working[i] = next
        deduplicatedCount += 1
        compactedOptionalCount += 1
      }
    }
  }

  const applyOptionalCompaction = (includeBackgroundReads = false) => {
    if (isAudit) return
    for (let i = 0; i < working.length; i += 1) {
      if (working[i]?.compacted === true) continue
      const item = itemByIndex.get(i)
      if (item?.required === true) continue
      if (!includeBackgroundReads && item?.level !== 'optional_history') continue
      if (!isReadOnlyOptionalCandidate(working[i], i, recentToolIndices)) continue
      const next = compactOptionalMessage(working[i], item, options.keepReadEnds)
      if (next !== working[i]) {
        working[i] = next
        compactedOptionalCount += 1
      }
    }
  }

  const totalCostOf = indices => indices.reduce((sum, idx) => sum + messageSerializedCost(working[idx]), 0)
  const hasOverHardCap = () => working.some(m => messageSerializedCost(m) > HARD_MAX_SINGLE_ITEM_BYTES)
  const allIndices = list.map((_, i) => i)

  // --- 第一步（快路径，预算优先保真 P0-05A.1）：全量直接装得下且无单项超硬天花板时，原样保留不抢跑压缩 ---
  if (totalCostOf(allIndices) <= budget && !hasOverHardCap()) {
    const itemDelivery = new Map()
    let requiredCoveredCount = 0
    const requiredIncompleteRefs = []
    for (const item of inventory.items) {
      const msg = working[item.index]
      const intact = item.availability === 'complete'
        && msg.clipped !== true
        && msg.compacted !== true
        && msg.deduplicated !== true
      itemDelivery.set(item.index, {
        id: item.id,
        kept: true,
        complete: intact,
        contentSentBytes: utf8Bytes(String(msg.content ?? '')),
        argsSentBytes: utf8Bytes(typeof msg.args === 'string' ? msg.args : ''),
      })
      if (item.required) {
        if (intact) requiredCoveredCount += 1
        else requiredIncompleteRefs.push(item.id)
      }
    }
    return {
      trim: {
        messages: working,
        omitted: 0,
        truncated: false,
        images: collectImages(working),
      },
      workingMessages: working,
      keptIndices: new Set(allIndices),
      omittedIndices: new Set(),
      compactedOptionalCount,
      deduplicatedCount,
      requiredCoveredCount,
      requiredIncompleteRefs,
      needsChunking: false,
      itemDelivery,
    }
  }

  // --- 第二步：仅在超出总预算或触发单项硬天花板时，才按模式执行去重与可选历史压缩（不动必要项与 audit 包） ---
  if (!isAudit && (contextMode === 'compact' || strategy === 'economy')) {
    applyDuplicateCollapse()
    applyOptionalCompaction(strategy === 'economy')
    if (totalCostOf(allIndices) <= budget && !hasOverHardCap()) {
      const itemDelivery = new Map()
      let requiredCoveredCount = 0
      const requiredIncompleteRefs = []
      for (const item of inventory.items) {
        const msg = working[item.index]
        const intact = item.availability === 'complete'
          && msg.clipped !== true
          && msg.compacted !== true
          && msg.deduplicated !== true
        itemDelivery.set(item.index, {
          id: item.id,
          kept: true,
          complete: intact,
          contentSentBytes: utf8Bytes(String(msg.content ?? '')),
          argsSentBytes: utf8Bytes(typeof msg.args === 'string' ? msg.args : ''),
        })
        if (item.required) {
          if (intact) requiredCoveredCount += 1
          else requiredIncompleteRefs.push(item.id)
        }
      }
      return {
        trim: {
          messages: working,
          omitted: 0,
          truncated: false,
          images: collectImages(working),
        },
        workingMessages: working,
        keptIndices: new Set(allIndices),
        omittedIndices: new Set(),
        compactedOptionalCount,
        deduplicatedCount,
        requiredCoveredCount,
        requiredIncompleteRefs,
        needsChunking: false,
        itemDelivery,
      }
    }
  }

  // --- 第三步：非 compact/economy 超预算时，再做去重与可选历史压缩 ---
  if (!isAudit) {
    applyDuplicateCollapse()
    if (totalCostOf(allIndices) > budget) {
      applyOptionalCompaction()
    }
    if (totalCostOf(allIndices) <= budget && !hasOverHardCap()) {
      const itemDelivery = new Map()
      let requiredCoveredCount = 0
      const requiredIncompleteRefs = []
      for (const item of inventory.items) {
        const msg = working[item.index]
        const intact = item.availability === 'complete'
          && msg.clipped !== true
          && msg.compacted !== true
          && msg.deduplicated !== true
        itemDelivery.set(item.index, {
          id: item.id,
          kept: true,
          complete: intact,
          contentSentBytes: utf8Bytes(String(msg.content ?? '')),
          argsSentBytes: utf8Bytes(typeof msg.args === 'string' ? msg.args : ''),
        })
        if (item.required) {
          if (intact) requiredCoveredCount += 1
          else requiredIncompleteRefs.push(item.id)
        }
      }
      return {
        trim: {
          messages: working,
          omitted: 0,
          truncated: false,
          images: collectImages(working),
        },
        workingMessages: working,
        keptIndices: new Set(allIndices),
        omittedIndices: new Set(),
        compactedOptionalCount,
        deduplicatedCount,
        requiredCoveredCount,
        requiredIncompleteRefs,
        needsChunking: false,
        itemDelivery,
      }
    }
  }

  // --- 第三步：先保必要项，再按需填相关背景与可选历史，软上限允许借用剩余空间 ---
  const markerCost = utf8Bytes(OMITTED_MARKER) + MESSAGE_FRAMING_BYTES
  // 保守预留至多 3 处省略标记空间；仅单条消息时无需省略标记。
  const maxMarkerReserve = list.length <= 1 ? 0 : Math.min(markerCost * 3, Math.floor(budget * 0.25))
  const usableBudget = Math.max(0, budget - maxMarkerReserve)

  const requiredItems = inventory.items.filter(item => item.required)
  const backgroundItems = inventory.items.filter(item => item.level === 'relevant_background')
  const optionalItems = inventory.items.filter(item => item.level === 'optional_history')

  // 必要项按优先级降序（最新人工 > 用户纠正 > 首条锚点 > 失败/最新工具/最新助手），同优先级偏新。
  const requiredByPriority = [...requiredItems].sort((a, b) => (
    b.priority !== a.priority ? b.priority - a.priority : b.index - a.index
  ))

  const minSliceCost = MESSAGE_FRAMING_BYTES + MIN_REQUIRED_BODY_BYTES
  const minCostOf = item => Math.min(messageSerializedCost(working[item.index]), minSliceCost)
  let selectedRequired = [...requiredByPriority]
  let selectedMinCostSum = selectedRequired.reduce((sum, item) => sum + minCostOf(item), 0)
  // 若必要项数量极多导致连最小切片都装不下，按实际最小占位降级省略最低优先级项（确保至少保留最高优先级 1 项）。
  while (selectedRequired.length > 1 && selectedMinCostSum > usableBudget) {
    const popped = selectedRequired.pop()
    selectedMinCostSum -= minCostOf(popped)
  }

  const keptIndices = new Set(selectedRequired.map(item => item.index))
  const softCapFor = msg => {
    const hasArgs = typeof msg?.args === 'string' && msg.args.length > 0
    return Math.min(
      HARD_MAX_SINGLE_ITEM_BYTES,
      softBodyBytes + (hasArgs ? softArgsBytes + ARGS_FRAMING_BYTES : 0) + MESSAGE_FRAMING_BYTES,
    )
  }

  // 第一轮：先给每个入选必要项计算「软封顶需求」，为背景项留出公平呼吸空间。
  const requiredSoftDemand = selectedRequired.map(item => ({
    index: item.index,
    cost: Math.min(messageSerializedCost(working[item.index]), softCapFor(working[item.index])),
  }))
  const totalRequiredSoft = requiredSoftDemand.reduce((sum, e) => sum + e.cost, 0)

  const allocatedByIndex = new Map()
  let remainingBudget = usableBudget

  if (totalRequiredSoft <= usableBudget) {
    for (const entry of requiredSoftDemand) {
      allocatedByIndex.set(entry.index, entry.cost)
      remainingBudget -= entry.cost
    }
  } else {
    // 必要项本身在软封顶内也超预算：注水法保住所有小必要项，仅压超额大项。
    const filled = waterFillAllocations(requiredSoftDemand, usableBudget)
    for (const [idx, bytes] of filled.entries()) {
      allocatedByIndex.set(idx, bytes)
      remainingBudget -= bytes
    }
    remainingBudget = Math.max(0, remainingBudget)
  }

  // 从新到旧填充相关背景项：本轮只读工具证据优先按余量注水保留首尾，避免超窗时直接压成 1.2KB 或整条丢弃；
  // 其余背景项沿用从新到旧整条装入，均受 512 KiB 单项硬天花板约束。
  const bgReadItems = []
  const bgOtherItems = []
  for (const item of backgroundItems) {
    if (!isAudit && working[item.index]?.compacted !== true
      && isReadOnlyOptionalCandidate(working[item.index], item.index, recentToolIndices)) {
      bgReadItems.push(item)
    } else {
      bgOtherItems.push(item)
    }
  }
  // 若已有超出软上限的必要项待回补，先为必要项留足差额，绝不因保留背景项（bgRead 或 bgOther）把必要证据降级为 partial。
  const totalRequiredDeficit = selectedRequired.reduce((sum, item) => {
    const fullCost = Math.min(messageSerializedCost(working[item.index]), HARD_MAX_SINGLE_ITEM_BYTES)
    const currentAlloc = allocatedByIndex.get(item.index) ?? 0
    return sum + Math.max(0, fullCost - currentAlloc)
  }, 0)
  if (bgReadItems.length > 0 && remainingBudget > 0) {
    const bgReadBudget = Math.max(0, remainingBudget - totalRequiredDeficit)
    const bgReadsNewestFirst = [...bgReadItems].sort((a, b) => b.index - a.index)
    const minBgReadCost = MESSAGE_FRAMING_BYTES + COMPACT_READ_PREVIEW_BYTES
    const selectedBgReads = []
    let minSum = 0
    for (const item of bgReadsNewestFirst) {
      const fullCost = Math.min(messageSerializedCost(working[item.index]), HARD_MAX_SINGLE_ITEM_BYTES)
      const minCost = Math.min(fullCost, minBgReadCost)
      if (minSum + minCost > bgReadBudget) continue
      selectedBgReads.push({ item, cost: fullCost })
      minSum += minCost
    }
    if (selectedBgReads.length > 0) {
      const totalBgReadCost = selectedBgReads.reduce((sum, entry) => sum + entry.cost, 0)
      if (totalBgReadCost <= bgReadBudget) {
        for (const { item, cost } of selectedBgReads) {
          keptIndices.add(item.index)
          allocatedByIndex.set(item.index, cost)
          remainingBudget -= cost
        }
      } else {
        const filled = waterFillAllocations(
          selectedBgReads.map(({ item, cost }) => ({ index: item.index, cost })),
          bgReadBudget,
        )
        for (const [idx, bytes] of filled.entries()) {
          keptIndices.add(idx)
          allocatedByIndex.set(idx, bytes)
          remainingBudget -= bytes
        }
        remainingBudget = Math.max(0, remainingBudget)
      }
    }
  }
  const backgroundNewestFirst = [...bgOtherItems].sort((a, b) => b.index - a.index)
  let bgOtherBudget = Math.max(0, remainingBudget - totalRequiredDeficit)
  for (const item of backgroundNewestFirst) {
    const cost = Math.min(messageSerializedCost(working[item.index]), HARD_MAX_SINGLE_ITEM_BYTES)
    if (cost <= bgOtherBudget) {
      keptIndices.add(item.index)
      allocatedByIndex.set(item.index, cost)
      remainingBudget -= cost
      bgOtherBudget -= cost
    }
  }

  // 第二轮回补（借用剩余空间）：若有必要项因软封顶被压低且当前还有余量，先补足必要项（受单项硬天花板约束）！
  if (remainingBudget > 0) {
    const needyRequired = selectedRequired
      .map(item => {
        const fullCost = Math.min(messageSerializedCost(working[item.index]), HARD_MAX_SINGLE_ITEM_BYTES)
        const currentAlloc = allocatedByIndex.get(item.index) ?? 0
        return { index: item.index, deficit: Math.max(0, fullCost - currentAlloc) }
      })
      .filter(entry => entry.deficit > 0)
    if (needyRequired.length > 0) {
      const extra = waterFillAllocations(
        needyRequired.map(e => ({ index: e.index, cost: e.deficit })),
        remainingBudget,
      )
      for (const [idx, gain] of extra.entries()) {
        allocatedByIndex.set(idx, (allocatedByIndex.get(idx) ?? 0) + gain)
        remainingBudget -= gain
      }
      remainingBudget = Math.max(0, remainingBudget)
    }
  }

  // 若仍有剩余预算，最后从新到旧填充可选历史项（同样受 512 KiB 单项硬天花板约束）。
  if (remainingBudget > 0) {
    const optionalNewestFirst = [...optionalItems].sort((a, b) => b.index - a.index)
    for (const item of optionalNewestFirst) {
      const cost = Math.min(messageSerializedCost(working[item.index]), HARD_MAX_SINGLE_ITEM_BYTES)
      if (cost <= remainingBudget) {
        keptIndices.add(item.index)
        allocatedByIndex.set(item.index, cost)
        remainingBudget -= cost
      }
    }
  }

  // 组装最终按原时间顺序排列的消息与省略标记。
  const finalMessages = []
  const itemDelivery = new Map()
  const omittedIndices = new Set()
  let omittedOptionalCount = 0
  let requiredCoveredCount = 0
  const requiredIncompleteRefs = []
  let anyClipped = false

  let gap = 0
  for (let i = 0; i < working.length; i += 1) {
    const item = itemByIndex.get(i)
    if (!keptIndices.has(i)) {
      omittedIndices.add(i)
      gap += 1
      if (item?.level === 'optional_history') omittedOptionalCount += 1
      if (item) {
        itemDelivery.set(i, {
          id: item.id,
          kept: false,
          complete: false,
          contentSentBytes: 0,
          argsSentBytes: 0,
        })
        if (item.required) requiredIncompleteRefs.push(item.id)
      }
      continue
    }
    if (gap > 0) {
      finalMessages.push({ role: 'user', content: OMITTED_MARKER })
      gap = 0
    }
    const alloc = allocatedByIndex.get(i) ?? messageSerializedCost(working[i])
    const fitted = fitMessageToBudget(working[i], alloc, {
      softArgsBytes, softBodyBytes,
      keepEnds: !isAudit && options.keepReadEnds === true && (item?.required === true || isKnownReadOnlyTool(working[i])),
    })
    if (fitted.contentClipped || fitted.argsClipped || fitted.budgetClipped) anyClipped = true
    finalMessages.push(fitted.message)
    if (item) {
      const intact = item.availability === 'complete' && !fitted.message.clipped
        && !fitted.message.compacted && !fitted.message.deduplicated
      itemDelivery.set(i, {
        id: item.id,
        kept: true,
        complete: intact,
        messageIndex: finalMessages.length - 1,
        contentSentBytes: fitted.contentSentBytes,
        argsSentBytes: fitted.argsSentBytes,
      })
      if (item.required) {
        if (intact) requiredCoveredCount += 1
        else requiredIncompleteRefs.push(item.id)
      }
    }
  }
  if (gap > 0) {
    finalMessages.push({ role: 'user', content: OMITTED_MARKER })
  }

  const omitted = omittedIndices.size
  // 只有当必要项在单次窗口内被裁剪或遗漏时，才需要触发 P2 分批审阅。
  const needsChunking = requiredIncompleteRefs.some(id => {
    const entry = inventory.items.find(it => it.id === id)
    if (!entry) return false
    const del = itemDelivery.get(entry.index)
    return !del?.kept || del.contentSentBytes < entry.contentBytes || del.argsSentBytes < entry.argsBytes
  })

  return {
    trim: {
      messages: finalMessages,
      omitted,
      truncated: omitted > 0 || anyClipped,
      images: collectImages(finalMessages),
    },
    workingMessages: working,
    keptIndices,
    omittedIndices,
    compactedOptionalCount: compactedOptionalCount + omittedOptionalCount,
    deduplicatedCount,
    requiredCoveredCount,
    requiredIncompleteRefs,
    needsChunking,
    itemDelivery,
  }
}

/**
 * 汇总覆盖范围元数据（供结果、决策日志与工具卡统一使用）。
 *
 * 严格遵循口径：
 * - 空清单 → `emptyInventory: true`，不标 `complete`；
 * - 未知分母（事件溢出）→ `unknownDenominator: true`，强制 `partial`；
 * - 隐私档位排除工具结果或图片缺失 → 强制 `partial`；
 * - 多批模式下只有分块齐全、同版本有效且综合未截断才标 `chunked_complete`。
 *
 * @param {{
 *   inventory: ReturnType<typeof buildEvidenceInventory>,
 *   allocation?: ReturnType<typeof allocateDynamicBudget>,
 *   strategy?: 'economy'|'smart'|'complete',
 *   truncationCauses?: readonly string[],
 *   tierRestricted?: boolean,
 *   imagesMissing?: boolean,
 *   edited?: boolean,
 *   editedClipped?: boolean,
 *   insufficientCapacity?: boolean,
 *   batchSkipReason?: string,
 *   plannedBatches?: number,
 *   maxBatches?: number,
 *   batchSummary?: {
 *     batchesPlanned: number,
 *     batchesCompleted: number,
 *     synthesized: boolean,
 *     requiredCovered: number,
 *     missingRefs?: string[],
 *     synthesisTruncated?: boolean,
 *     totalDispatches?: number,
 *     totalPayloadBytes?: number,
 *     totalTokens?: number,
 *   },
 * }} input 汇总输入。
 * @returns {object} 冻结的覆盖元数据。
 */
export function buildCoverageSummary(input) {
  const inventory = input.inventory
  const allocation = input.allocation
  const strategy = input.strategy ?? 'smart'
  const gaps = new Set()

  if (inventory?.sourceGaps?.upstreamEventsOverflow) gaps.add('source_overflow')
  if ((inventory?.sourceGaps?.requiredSourceClippedItems ?? 0) > 0) gaps.add('source_clipped')
  if ((inventory?.sourceGaps?.requiredScanCappedItems ?? 0) > 0) gaps.add('scan_cap')

  for (const cause of Array.isArray(input.truncationCauses) ? input.truncationCauses : []) {
    if (COVERAGE_GAPS.includes(cause)) gaps.add(cause)
  }
  const excluded = inventory?.excluded ?? []
  // 受限项只计入覆盖分母和隐私缺口，不向主模型返回隐藏编号。
  if (excluded.some(item => item.required) || (input.tierRestricted && !excluded.length)) gaps.add('privacy_summary')
  if (input.imagesMissing) gaps.add('images_missing')
  if (input.edited) gaps.add('user_edited')
  if (input.editedClipped) gaps.add('edited_clip')
  if (input.insufficientCapacity) gaps.add('insufficient_capacity')
  // 未分批只解释发送方式；证据缺口由实际交付决定。
  const batchSkipReason = typeof input.batchSkipReason === 'string' ? input.batchSkipReason : undefined

  const requiredTotal = inventory?.requiredTotal ?? 0
  const unknownDenominator = inventory?.unknownDenominator === true
  const emptyInventory = inventory?.emptyInventory === true || requiredTotal === 0
  // 只看最终交付；先压缩再省略也只计一次。多批只投递必要项。
  const soft = { omittedBackground: 0, clippedBackground: 0, omittedOptional: 0, clippedOptional: 0 }
  for (const item of inventory?.items ?? []) {
    if (item.required) continue
    const delivery = allocation?.itemDelivery?.get(item.index)
    const background = item.level === 'relevant_background'
    if (input.batchSummary || delivery?.kept === false) {
      soft[background ? 'omittedBackground' : 'omittedOptional']++
    } else if (delivery && (!delivery.complete || allocation.workingMessages?.[item.index]?.compacted)) {
      soft[background ? 'clippedBackground' : 'clippedOptional']++
    }
  }
  for (const item of excluded) {
    if (!item.required) soft[item.level === 'relevant_background' ? 'omittedBackground' : 'omittedOptional']++
  }
  const compactedOptional = allocation?.itemDelivery || input.batchSummary
    ? soft.omittedOptional + soft.clippedOptional
    : allocation?.compactedOptionalCount ?? 0

  let requiredCovered = allocation?.requiredCoveredCount ?? 0
  let missingRefs = Array.isArray(allocation?.requiredIncompleteRefs)
    ? [...allocation.requiredIncompleteRefs]
    : []
  let batchesPlanned = 1
  let batchesCompleted = 1
  let synthesized = false
  let totalDispatches
  let totalPayloadBytes
  let totalTokens

  if (input.batchSummary !== undefined) {
    batchesPlanned = input.batchSummary.batchesPlanned
    batchesCompleted = input.batchSummary.batchesCompleted
    synthesized = input.batchSummary.synthesized === true
    requiredCovered = input.batchSummary.requiredCovered
    missingRefs = Array.isArray(input.batchSummary.missingRefs) ? [...input.batchSummary.missingRefs] : []
    if (missingRefs.length > 0 || batchesCompleted < batchesPlanned) gaps.add('missing_chunks')
    if (input.batchSummary.synthesisInputCondensed === true) gaps.add('synthesis_condensed')
    if (input.batchSummary.synthesisTruncated === true) gaps.add('synthesis_truncated')
    if (Number.isSafeInteger(input.batchSummary.totalDispatches)) totalDispatches = input.batchSummary.totalDispatches
    if (Number.isSafeInteger(input.batchSummary.totalPayloadBytes)) totalPayloadBytes = input.batchSummary.totalPayloadBytes
    if (Number.isSafeInteger(input.batchSummary.totalTokens)) totalTokens = input.batchSummary.totalTokens
  }

  const hasHardGap = unknownDenominator
    || emptyInventory
    || requiredCovered < requiredTotal
    || gaps.has('privacy_summary')
    || input.imagesMissing === true
    || input.edited === true
    || input.editedClipped === true
    || input.insufficientCapacity === true
    || gaps.has('message_clip')
    || gaps.has('args_clip')
    || gaps.has('budget_trim')
    || gaps.has('source_clipped')
    || gaps.has('scan_cap')
    || gaps.has('missing_chunks')
    || gaps.has('synthesis_condensed')
    || gaps.has('synthesis_truncated')

  let status = 'partial'
  if (input.batchSummary !== undefined) {
    status = !hasHardGap && synthesized && batchesCompleted >= batchesPlanned
      ? 'chunked_complete'
      : 'partial'
  } else if (!hasHardGap) {
    status = compactedOptional + soft.omittedBackground + soft.clippedBackground > 0 ? 'compacted' : 'complete'
  }

  return Object.freeze({
    status,
    strategy,
    requiredTotal,
    requiredCovered: Math.min(requiredCovered, requiredTotal),
    unknownDenominator,
    emptyInventory,
    compactedOptional,
    ...soft,
    ...(batchSkipReason ? { batchSkipReason } : {}),
    plannedBatches: input.plannedBatches ?? (input.batchSummary?.batchesPlanned ?? undefined),
    maxBatches: input.maxBatches,
    batchesPlanned,
    batchesCompleted,
    synthesized,
    ...(input.batchSummary?.synthesisSawDraft === true ? { synthesisSawDraft: true } : {}),
    gaps: Object.freeze([...gaps]),
    ...(missingRefs.length > 0 ? { missingRefs: Object.freeze(missingRefs.slice(0, 8)) } : {}),
    ...(totalDispatches !== undefined ? { totalDispatches } : {}),
    ...(totalPayloadBytes !== undefined ? { totalPayloadBytes } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  })
}
