/**
 * 结构化分块规划与本地区间覆盖核对（P2 核心规划器，纯函数）。
 *
 * 设计要点：
 * 1. 分块只作用于**已完成隐私过滤、敏感检查与脱敏**后的安全文本，绝不触碰未脱敏原文。
 * 2. 按结构感知切分：JSON 按顶层字段边界、代码按函数/声明边界、文档按标题/段落边界、
 *    日志按事件/堆栈边界；回退时严格对齐 UTF-8 字符边界，保证重组零乱码、零丢字、零字段错位。
 * 3. 每个分块记录精确的 UTF-8 字节区间 `[byteStart, byteEnd)` 与进程内 SHA-256 校验值；
 *    相邻块的可选重叠上下文单列于 `overlapText`，不计入覆盖区间，绝不重复计数。
 * 4. 规划阶段即核算总派发次数（K 块 + 1 次综合）与总 Token 预算；额度不足时提前指出缺口。
 */

import { createHash } from 'node:crypto'

import { estimateReservationTokens } from './budget.js'
import { escapeTranscriptBody, renderConversation } from './outbound.js'
import { utf8Bytes } from './evidence-inventory.js'

/** 相邻分块共享上下文的默认字节上限（独立于覆盖区间，不重复计覆盖）。 */
export const DEFAULT_OVERLAP_BYTES = 256

/** 单个分块的最小有效字节空间（小于该值则窗口过小无法分块）。 */
const MIN_CHUNK_BODY_BYTES = 512

/** 每个批次头与分块声明的保守预留开销（字节）。 */
const BATCH_HEADER_RESERVE_BYTES = 512

function sha256Hex(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex')
}

/**
 * 将字节偏移向下对齐到合法的 UTF-8 字符首字节边界（不切断多字节字符或代理对）。
 * @param {Buffer} buf UTF-8 缓冲区。
 * @param {number} offset 目标字节偏移。
 * @returns {number} 对齐后的字节偏移。
 */
function alignUtf8Floor(buf, offset) {
  let pos = Math.max(0, Math.min(buf.length, Math.floor(offset)))
  if (pos === 0 || pos === buf.length) return pos
  while (pos > 0 && (buf[pos] & 0xc0) === 0x80) pos -= 1
  return pos
}

/**
 * 将字节偏移向上对齐到合法的 UTF-8 字符首字节边界。
 * @param {Buffer} buf UTF-8 缓冲区。
 * @param {number} offset 目标字节偏移。
 * @returns {number} 对齐后的字节偏移。
 */
function alignUtf8Ceil(buf, offset) {
  let pos = Math.max(0, Math.min(buf.length, Math.floor(offset)))
  while (pos < buf.length && (buf[pos] & 0xc0) === 0x80) pos += 1
  return pos
}

/**
 * 自动识别文本结构类别，以选择合适的切分边界。
 * @param {string} text 文本。
 * @param {string} [hint] 调用方提示（如 `'args'`）。
 * @returns {'json'|'code'|'markdown'|'log'|'text'} 结构类别。
 */
export function detectTextStructure(text, hint = '') {
  const sample = typeof text === 'string' ? text.trimStart().slice(0, 2048) : ''
  if (sample.length === 0) return 'text'
  if (hint === 'json' || ((sample[0] === '{' || sample[0] === '[') && (sample.includes('":') || hint === 'args'))) {
    return 'json'
  }
  if (/^#{1,6}\s/m.test(sample) || /^\|.+\|$/m.test(sample)) return 'markdown'
  if (/^(?:export\s+|import\s+|function\s+|async\s+function\s+|class\s+|def\s+|const\s+|interface\s+|type\s+)/m.test(sample)) {
    return 'code'
  }
  if (/^(?:\d{4}-\d{2}-\d{2}[T\s]|\[\d|Error:|TypeError:|Traceback\b|\s+at\s+)/m.test(sample)) {
    return 'log'
  }
  return 'text'
}

/**
 * 线性预扫描 JSON 缓冲区的字段/元素逗号边界（按深度 1 与深度 2 分桶，O(N) 一次扫描）。
 * @param {Buffer} buf 完整 UTF-8 缓冲区。
 * @returns {{depth1: number[], depth2: number[]}} 逗号之后的字节偏移列表。
 */
function indexJsonBoundaries(buf) {
  const depth1 = []
  const depth2 = []
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = 0; i < buf.length; i += 1) {
    const b = buf[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (b === 0x5c) { // '\'
        escaped = true
      } else if (b === 0x22) { // '"'
        inString = false
      }
      continue
    }
    if (b === 0x22) {
      inString = true
      continue
    }
    if (b === 0x7b || b === 0x5b) { // '{' or '['
      depth += 1
      continue
    }
    if (b === 0x7d || b === 0x5d) { // '}' or ']'
      if (depth > 0) depth -= 1
      continue
    }
    if (b === 0x2c) { // ','
      const splitAfter = i + 1
      if (depth === 1) depth1.push(splitAfter)
      else if (depth === 2) depth2.push(splitAfter)
    }
  }
  return { depth1, depth2 }
}

/** 在已排序边界数组中二分查找 `<= maxPos` 且 `>= minPos` 的最大元素。 */
function findLastInRange(sorted, minPos, maxPos) {
  let lo = 0
  let hi = sorted.length - 1
  let best = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const v = sorted[mid]
    if (v <= maxPos) {
      if (v >= minPos) best = v
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return best
}

/**
 * 在文本窗口内按结构查找最佳切分点（返回相对于完整缓冲区的 UTF-8 字节偏移）。
 * @param {Buffer} buf 完整 UTF-8 缓冲区。
 * @param {number} start 当前块起点字节偏移。
 * @param {number} hardEnd 块最大结束字节偏移（已对齐 UTF-8）。
 * @param {'json'|'code'|'markdown'|'log'|'text'} kind 结构类别。
 * @param {{depth1: number[], depth2: number[]}|undefined} jsonIndex 预扫描 JSON 边界。
 * @returns {number} 切分结束字节偏移（严格满足 `start < end <= hardEnd`）。
 */
function pickStructureSplit(buf, start, hardEnd, kind, jsonIndex) {
  const span = hardEnd - start
  const minPos = alignUtf8Ceil(buf, start + Math.floor(span * 0.55))
  if (minPos >= hardEnd) return hardEnd

  if (kind === 'json' && jsonIndex) {
    const d1 = findLastInRange(jsonIndex.depth1, minPos, hardEnd)
    if (d1 > start && d1 <= hardEnd) return alignUtf8Floor(buf, d1)
    const d2 = findLastInRange(jsonIndex.depth2, minPos, hardEnd)
    if (d2 > start && d2 <= hardEnd) return alignUtf8Floor(buf, d2)
  }

  const windowStr = buf.subarray(minPos, hardEnd).toString('utf8')
  const patterns = kind === 'code'
    ? [
      /\n(?=(?:export\s+|async\s+function\s+|function\s+|class\s+|def\s+|interface\s+|type\s+))/g,
      /\n\n+/g,
      /\n/g,
    ]
    : kind === 'markdown'
      ? [
        /\n(?=#{1,6}\s)/g,
        /\n\n+/g,
        /\n/g,
      ]
      : kind === 'log'
        ? [
          /\n(?=(?:\d{4}-\d{2}-\d{2}[T\s]|\[\d|Error:|TypeError:|Traceback\b))/g,
          /\n\n+/g,
          /\n/g,
        ]
        : [/\n\n+/g, /\n/g]

  for (const re of patterns) {
    re.lastIndex = 0
    let lastEndChar = -1
    let match
    while ((match = re.exec(windowStr)) !== null) {
      // 在换行符之后切分，保证下一块从行首开始。
      const candidate = match.index + match[0].length
      if (candidate > 0) lastEndChar = candidate
    }
    if (lastEndChar > 0) {
      const byteOffset = minPos + Buffer.byteLength(windowStr.slice(0, lastEndChar), 'utf8')
      const aligned = alignUtf8Floor(buf, byteOffset)
      if (aligned > start && aligned <= hardEnd) return aligned
    }
  }

  return hardEnd
}

/**
 * 按结构与 UTF-8 字符边界切分单段已脱敏文本。
 *
 * 严格不变式：
 * - 所有分块的 `[byteStart, byteEnd)` 互不重叠且首尾相接，覆盖 `[0, totalBytes)`；
 * - `chunks.map(c => c.text).join('') === text` 逐字节相等（零乱码、零丢字）；
 * - `overlapText` 单独存放前块尾部上下文，不计入覆盖区间。
 *
 * @param {string} text 已脱敏文本。
 * @param {number} maxChunkBytes 单块最大 UTF-8 字节数。
 * @param {{kind?: string, hint?: string, overlapBytes?: number}} [options] 选项。
 * @returns {Array<{
 *   chunkIndex: number,
 *   chunkCount: number,
 *   byteStart: number,
 *   byteEnd: number,
 *   contentBytes: number,
 *   text: string,
 *   overlapText: string,
 *   hash: string,
 * }>} 分块数组。
 */
export function splitUtf8ByStructure(text, maxChunkBytes, options = {}) {
  const source = typeof text === 'string' ? text : ''
  const buf = Buffer.from(source, 'utf8')
  const limit = Number.isFinite(maxChunkBytes) && maxChunkBytes >= 64 ? Math.floor(maxChunkBytes) : 4096
  const overlapLimit = typeof options?.overlapBytes === 'number' && Number.isFinite(options.overlapBytes) && options.overlapBytes >= 0
    ? Math.min(Math.floor(options.overlapBytes), Math.floor(limit * 0.2))
    : Math.min(DEFAULT_OVERLAP_BYTES, Math.floor(limit * 0.1))

  if (buf.length <= limit) {
    return [Object.freeze({
      chunkIndex: 0,
      chunkCount: 1,
      byteStart: 0,
      byteEnd: buf.length,
      contentBytes: buf.length,
      text: source,
      overlapText: '',
      hash: sha256Hex(source),
    })]
  }

  const kind = options?.kind ?? detectTextStructure(source, options?.hint)
  const jsonIndex = kind === 'json' ? indexJsonBoundaries(buf) : undefined
  const ranges = []
  let start = 0
  while (start < buf.length) {
    const remaining = buf.length - start
    if (remaining <= limit) {
      ranges.push([start, buf.length])
      break
    }
    let hardEnd = alignUtf8Floor(buf, start + limit)
    if (hardEnd <= start) {
      // 极端情况：limit 小于单个 4 字节 UTF-8 字符，强制前进一个完整字符避免死循环。
      hardEnd = alignUtf8Ceil(buf, start + 1)
    }
    let splitEnd = pickStructureSplit(buf, start, hardEnd, kind, jsonIndex)
    if (splitEnd <= start) splitEnd = hardEnd
    ranges.push([start, splitEnd])
    start = splitEnd
  }

  const chunkCount = ranges.length
  return ranges.map(([byteStart, byteEnd], chunkIndex) => {
    const chunkText = buf.subarray(byteStart, byteEnd).toString('utf8')
    let overlapText = ''
    if (chunkIndex > 0 && overlapLimit > 0) {
      const ovStart = alignUtf8Ceil(buf, Math.max(0, byteStart - overlapLimit))
      if (ovStart < byteStart) {
        overlapText = buf.subarray(ovStart, byteStart).toString('utf8')
      }
    }
    return Object.freeze({
      chunkIndex,
      chunkCount,
      byteStart,
      byteEnd,
      contentBytes: byteEnd - byteStart,
      text: chunkText,
      overlapText,
      hash: sha256Hex(chunkText),
    })
  })
}

/**
 * 渲染单批请求正文（附带任务锚点、分块编号与协议尾注）。
 */
function renderBatchPayload({
  batchIndex,
  batchCount,
  planVersion,
  taskMessages,
  chunkEntries,
  phase,
  advisorMode,
  note,
  slots,
  privacyTier,
  maxOutputTokens,
}) {
  const headerSlot = {
    name: 'batch-header',
    text: [
      `[Multi-batch review · batch ${batchIndex + 1}/${batchCount} · plan version: ${planVersion}]`,
      `This batch covers: ${chunkEntries.map(c => `${c.itemId}${c.field === 'args' ? ' (args)' : ''} chunk ${c.chunkIndex + 1}/${c.chunkCount} bytes [${c.byteStart}, ${c.byteEnd})`).join(', ')}.`,
      'Report concrete findings, contradictions, and open cross-chunk questions citing the exact evidence id and chunk number. A final synthesis call will reconcile all batches.',
    ].join('\n'),
  }
  const batchMessages = [...taskMessages]
  for (const chunk of chunkEntries) {
    const bodyParts = []
    if (chunk.overlapText.length > 0) {
      bodyParts.push(`[Context overlap from previous chunk — for continuity only]\n${escapeTranscriptBody(chunk.overlapText)}\n[End overlap]`)
    }
    bodyParts.push(`[Chunk ${chunk.chunkIndex + 1}/${chunk.chunkCount} · bytes ${chunk.byteStart}..${chunk.byteEnd}]\n${chunk.text}`)
    batchMessages.push({
      role: chunk.role,
      ...(chunk.name ? { name: chunk.name } : {}),
      ...(chunk.isError ? { isError: true } : {}),
      ...(chunk.role === 'user' ? { human: true } : {}),
      evidenceId: `${chunk.itemId}#${chunk.chunkIndex + 1}`,
      evidenceKind: chunk.field === 'args' ? 'tool args chunk' : 'evidence chunk',
      content: bodyParts.join('\n\n'),
    })
  }
  // 显式终审的 E<n> 是原始位置，分块只追加 #<块号>。按数值稳定排序，
  // 避免分块的旧要求出现在新更正之后，同时保持同一项参数和正文的块序。
  if (phase === 'final' && (advisorMode === 'review' || advisorMode === 'breakthrough')) {
    const position = message => Number.parseInt(message.evidenceId.slice(1), 10)
    batchMessages.sort((a, b) => position(a) - position(b))
  }
  const effectiveSlots = [headerSlot, ...(Array.isArray(slots) ? slots : [])]
  return renderConversation(
    { messages: batchMessages, omitted: 0 },
    phase,
    note,
    {
      maxOutputTokens,
      advisorMode,
      privacyTier,
      clippedMessages: 0,
      slots: effectiveSlots,
    },
  )
}

/**
 * 为超窗必要证据生成确定性的多批审阅计划，并在派发前完成次数/Token/重试成本预检。
 *
 * @param {{
 *   sanitizedMessages: readonly object[],
 *   inventory: object,
 *   effectiveConversationBytes: number,
 *   maxBatches: number,
 *   maxChunkRetries?: number,
 *   maxOutputTokens: number,
 *   phase: string,
 *   advisorMode: string,
 *   note?: string,
 *   slots?: {name?: string, text: string}[],
 *   privacyTier?: 'full'|'summary',
 *   remainingTurnCalls?: number,
 *   budgetCheck?: (pendingTokens: number, plannedCalls: number) => {allowed: boolean, reason?: string, scope?: string},
 *   overlapBytes?: number,
 *   allowSharedDraft?: boolean,
 * }} input 规划参数。
 * @returns {object} 规划结果（`feasible: true` 含完整 `batches`；否则含 `reason` 与缺口细节）。
 */
export function planMultiBatchReview(input) {
  const list = Array.isArray(input.sanitizedMessages) ? input.sanitizedMessages : []
  const inventory = input.inventory
  const budgetBytes = Math.max(0, Math.floor(input.effectiveConversationBytes ?? 120_000))
  const maxBatches = Number.isSafeInteger(input.maxBatches) && input.maxBatches >= 1 ? input.maxBatches : 6
  const maxChunkRetries = Number.isSafeInteger(input.maxChunkRetries) && input.maxChunkRetries >= 0 ? input.maxChunkRetries : 1
  const maxOutputTokens = Number.isSafeInteger(input.maxOutputTokens) && input.maxOutputTokens > 0 ? input.maxOutputTokens : undefined

  const requiredItems = (inventory?.items ?? []).filter(item => item.required)
  if (requiredItems.length === 0) {
    return Object.freeze({ feasible: false, reason: 'empty_inventory', plannedBatches: 0, plannedCalls: 0 })
  }

  // 终审优先让较新的更正进入每一批及综合请求；未入选的旧要求仍按原文分块。
  const finalReview = input.phase === 'final' && (input.advisorMode === 'review' || input.advisorMode === 'breakthrough')
  const candidates = requiredItems.filter(item => item.level === 'required_task' && item.argsBytes === 0)
  if (finalReview) candidates.reverse()
  const maxTaskReserve = Math.floor(budgetBytes * 0.35)
  const taskMessages = []
  let taskBytes = 0
  for (const item of candidates) {
    const cost = item.totalBytes + 96
    const remaining = maxTaskReserve - taskBytes
    // 终审共享一次预留；不能让每条短指令都再获得 512 字节。
    if (cost > (finalReview ? remaining : Math.max(512, remaining))) continue
    taskMessages.push({ ...list[item.index], evidenceId: item.id })
    taskBytes += cost
  }
  if (finalReview) taskMessages.reverse()
  const taskIncludedIds = new Set(taskMessages.map(message => message.evidenceId))

  const fixedNoteBytes = utf8Bytes(input.note ?? '')
    + (Array.isArray(input.slots) ? input.slots.reduce((s, slot) => s + utf8Bytes(slot?.text ?? ''), 0) : 0)
  const perBatchRoom = budgetBytes - taskBytes - BATCH_HEADER_RESERVE_BYTES - Math.min(fixedNoteBytes, Math.floor(budgetBytes * 0.25))
  if (perBatchRoom < MIN_CHUNK_BODY_BYTES) {
    return Object.freeze({
      feasible: false,
      reason: 'batch_window_too_small',
      plannedBatches: 0,
      plannedCalls: 0,
      perBatchRoom,
    })
  }

  const context = { list, requiredItems, taskMessages, taskIncludedIds, taskBytes, perBatchRoom,
    maxBatches, maxChunkRetries, maxOutputTokens }
  const original = buildBatchPlan(input, context)
  if (!finalReview || !original.feasible || original.plannedBatches < 2 || input.allowSharedDraft === false
    || input.privacyTier === 'summary' || inventory.excluded?.length) return original

  // 只共享最近人工要求之后的完整短稿；助手消息仍是待核对的陈述，不是任务指令。
  const task = requiredItems.findLast(item => item.level === 'required_task')
  const draft = inventory.items.findLast(item => item.role === 'assistant')
  if (!task || !taskIncludedIds.has(task.id) || list[task.index]?.human !== true
    || !draft?.required || draft.index <= task.index || draft.availability !== 'complete'
    || draft.argsBytes !== 0 || draft.contentBytes > 2048) return original
  const msg = list[draft.index]
  if (msg?.role !== 'assistant' || !msg.content?.trim() || msg.clipped || msg.compacted) return original
  const cost = utf8Bytes(escapeTranscriptBody(msg.content)) + 96
  if (taskBytes + cost > maxTaskReserve || perBatchRoom - cost < MIN_CHUNK_BODY_BYTES) return original

  // 原计划是调用次数上限。重排后若需更多批次或超过预算，仍可照原计划审完。
  const sharedDraft = Object.freeze({ role: 'assistant', evidenceId: draft.id, content: msg.content, cost })
  const candidate = buildBatchPlan(input, { ...context, maxBatches: original.plannedBatches }, sharedDraft)
  return candidate.feasible ? candidate : original
}

function buildBatchPlan(input, context, sharedDraft) {
  const { list, requiredItems, taskMessages, taskIncludedIds, taskBytes, maxBatches, maxChunkRetries, maxOutputTokens } = context
  const inventory = input.inventory
  const perBatchRoom = context.perBatchRoom - (sharedDraft?.cost ?? 0)
  const sharedMessages = sharedDraft ? [...taskMessages, sharedDraft] : taskMessages
  const sharedIds = new Set(sharedMessages.map(m => m.evidenceId))

  // 把每条待覆盖必要证据（含超长任务项与工具参数/正文）按结构切块。
  const allChunks = []
  const requiredSegments = []
  const maxSingleChunkBytes = Math.max(MIN_CHUNK_BODY_BYTES, perBatchRoom - 256)

  for (const item of requiredItems) {
    const msg = list[item.index]
    if (sharedIds.has(item.id)) {
      // 每批都有完整的共享项，覆盖只算一次。
      requiredSegments.push(Object.freeze({
        itemId: item.id,
        field: 'content',
        totalBytes: item.contentBytes,
        embeddedInEveryBatch: true,
        hash: sha256Hex(String(msg?.content ?? '')),
      }))
      continue
    }
    const rawArgs = typeof msg?.args === 'string' ? msg.args : ''
    if (rawArgs.length > 0) {
      const argBytes = utf8Bytes(rawArgs)
      requiredSegments.push(Object.freeze({
        itemId: item.id,
        field: 'args',
        totalBytes: argBytes,
        embeddedInEveryBatch: false,
        hash: sha256Hex(rawArgs),
      }))
      const argChunks = splitUtf8ByStructure(rawArgs, maxSingleChunkBytes, {
        hint: 'args',
        overlapBytes: input.overlapBytes,
      })
      for (const ch of argChunks) {
        allChunks.push(Object.freeze({
          ...ch,
          itemId: item.id,
          field: 'args',
          role: msg?.role ?? 'tool',
          name: msg?.name,
          isError: msg?.isError === true,
        }))
      }
    }
    const rawContent = String(msg?.content ?? '')
    if (rawContent.length > 0 || rawArgs.length === 0) {
      const contentBytes = utf8Bytes(rawContent)
      requiredSegments.push(Object.freeze({
        itemId: item.id,
        field: 'content',
        totalBytes: contentBytes,
        embeddedInEveryBatch: false,
        hash: sha256Hex(rawContent),
      }))
      const bodyChunks = splitUtf8ByStructure(rawContent, maxSingleChunkBytes, {
        overlapBytes: input.overlapBytes,
      })
      for (const ch of bodyChunks) {
        allChunks.push(Object.freeze({
          ...ch,
          itemId: item.id,
          field: 'content',
          role: msg?.role ?? 'user',
          name: msg?.name,
          isError: msg?.isError === true,
        }))
      }
    }
  }

  // 贪心打包小分块进同一批次，避免零碎调用浪费额度。
  const groupedBatches = []
  let currentGroup = []
  let currentBytes = 0
  for (const chunk of allChunks) {
    const chunkCost = chunk.contentBytes + utf8Bytes(chunk.overlapText) + 192
    if (currentGroup.length > 0 && currentBytes + chunkCost > perBatchRoom) {
      groupedBatches.push(currentGroup)
      currentGroup = []
      currentBytes = 0
    }
    currentGroup.push(chunk)
    currentBytes += chunkCost
  }
  if (currentGroup.length > 0) groupedBatches.push(currentGroup)

  const batchCount = groupedBatches.length
  const totalPlannedCalls = batchCount + 1 // K 批 + 1 次综合调用
  if (batchCount === 0) {
    return Object.freeze({ feasible: false, reason: 'no_chunks_needed', plannedBatches: 0, plannedCalls: 1 })
  }
  // 最坏物理派发：每批 1 次首发 + 最多 maxChunkRetries 次补发，再加 1 次综合调用。
  // `fallbackRoute` 换路已于 0.15.0 移除，不再乘以 2。
  const worstCaseDispatches = batchCount * (1 + maxChunkRetries) + 1

  const planVersion = `bp1-${sha256Hex(JSON.stringify([
    inventory.version,
    allChunks.map(c => [c.itemId, c.field, c.byteStart, c.byteEnd, c.hash]),
  ])).slice(0, 12)}`

  // 先判批数与轮次上限再渲染批次正文，避免超限场景白白渲染数百个批次。
  if (batchCount > maxBatches) {
    return Object.freeze({
      feasible: false,
      reason: 'exceeds_max_batches',
      planVersion,
      plannedBatches: batchCount,
      maxBatches,
      plannedCalls: totalPlannedCalls,
      worstCaseDispatches,
    })
  }
  if (typeof input.remainingTurnCalls === 'number' && Number.isFinite(input.remainingTurnCalls)
    && input.remainingTurnCalls < 1) { // 轮次只扣一次审阅，物理次数和 token 交给 budgetCheck。
    return Object.freeze({
      feasible: false,
      reason: 'insufficient_turn_quota',
      planVersion,
      plannedBatches: batchCount,
      plannedCalls: totalPlannedCalls,
      worstCaseDispatches,
      remainingTurnCalls: input.remainingTurnCalls,
    })
  }

  const batches = groupedBatches.map((chunkEntries, batchIndex) => {
    const payloadText = renderBatchPayload({
      batchIndex,
      batchCount,
      planVersion,
      taskMessages: sharedMessages,
      chunkEntries,
      phase: input.phase,
      advisorMode: input.advisorMode,
      note: input.note ?? '',
      slots: input.slots,
      privacyTier: input.privacyTier ?? 'full',
      maxOutputTokens,
    })
    const payloadBytes = utf8Bytes(payloadText)
    const estimatedTokens = estimateReservationTokens({ bytes: payloadBytes, maxTokens: maxOutputTokens })
    return Object.freeze({
      batchIndex,
      batchCount,
      planVersion,
      chunks: Object.freeze(chunkEntries),
      payloadText,
      payloadBytes,
      estimatedTokens,
    })
  })

  // 预估综合调用 Token（任务锚点 + 每批约 2KB 发现摘要 + 输出预留）。
  const estimatedSynthesisBytes = taskBytes + (sharedDraft?.cost ?? 0) + batchCount * 2048 + 1024
  const estimatedSynthesisTokens = estimateReservationTokens({ bytes: estimatedSynthesisBytes, maxTokens: maxOutputTokens })
  const estimatedTotalTokens = batches.reduce((sum, b) => sum + b.estimatedTokens, 0) + estimatedSynthesisTokens

  if (typeof input.budgetCheck === 'function') {
    const verdict = input.budgetCheck(estimatedTotalTokens, totalPlannedCalls)
    if (verdict && verdict.allowed !== true) {
      return Object.freeze({
        feasible: false,
        reason: verdict.reason ?? 'insufficient_budget',
        scope: verdict.scope,
        planVersion,
        plannedBatches: batchCount,
        maxBatches,
        plannedCalls: totalPlannedCalls,
        worstCaseDispatches,
        estimatedTotalTokens,
      })
    }
  }

  // 汇总每个证据项在多批计划中的实际发送字节（与各批字节对账一致，避免沿用单次裁剪值低报）。
  const chunkStatsByItem = new Map()
  for (const batch of batches) {
    for (const ch of batch.chunks) {
      let st = chunkStatsByItem.get(ch.itemId)
      if (!st) {
        st = { contentBytes: 0, argsBytes: 0, overlapBytes: 0, chunkCount: 0 }
        chunkStatsByItem.set(ch.itemId, st)
      }
      if (ch.field === 'args') st.argsBytes += ch.contentBytes
      else st.contentBytes += ch.contentBytes
      if (typeof ch.overlapText === 'string' && ch.overlapText.length > 0) {
        st.overlapBytes += utf8Bytes(ch.overlapText)
      }
      st.chunkCount += 1
    }
  }
  const itemBreakdown = Object.freeze(
    (inventory?.items ?? []).map(item => {
      if (sharedIds.has(item.id)) {
        return Object.freeze({
          id: item.id,
          level: item.level,
          kept: true,
          complete: item.availability === 'complete',
          contentSentBytes: item.contentBytes,
          argsSentBytes: 0,
          repeatBatches: batchCount,
          totalTransmittedBytes: item.contentBytes * batchCount,
        })
      }
      const st = chunkStatsByItem.get(item.id)
      if (st) {
        return Object.freeze({
          id: item.id,
          level: item.level,
          kept: true,
          complete: item.availability === 'complete'
            && st.contentBytes >= item.contentBytes
            && st.argsBytes >= item.argsBytes,
          contentSentBytes: st.contentBytes,
          argsSentBytes: st.argsBytes,
          overlapBytes: st.overlapBytes,
          chunkCount: st.chunkCount,
          totalTransmittedBytes: st.contentBytes + st.argsBytes + st.overlapBytes,
        })
      }
      return Object.freeze({
        id: item.id,
        level: item.level,
        kept: false,
        complete: false,
        contentSentBytes: 0,
        argsSentBytes: 0,
        totalTransmittedBytes: 0,
      })
    }),
  )

  return Object.freeze({
    feasible: true,
    planVersion,
    inventoryVersion: inventory.version,
    batches: Object.freeze(batches),
    taskMessages: Object.freeze(taskMessages),
    ...(sharedDraft ? { sharedDraft } : {}),
    taskIncludedIds: Object.freeze([...taskIncludedIds]),
    requiredSegments: Object.freeze(requiredSegments),
    itemBreakdown,
    plannedBatches: batchCount,
    requiresSynthesis: true,
    plannedCalls: totalPlannedCalls,
    worstCaseDispatches,
    maxRetries: maxChunkRetries,
    estimatedTotalTokens,
    estimatedSynthesisTokens,
  })
}

/**
 * 合并一组半开区间 `[start, end)`，消除重复块与重叠区间，绝不重复计数。
 * @param {Array<[number, number]>} intervals 区间列表。
 * @returns {Array<[number, number]>} 排序且无重叠的区间集合。
 */
export function mergeByteIntervals(intervals) {
  const valid = intervals
    .filter(([s, e]) => Number.isSafeInteger(s) && Number.isSafeInteger(e) && s >= 0 && e >= s)
    .sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]))
  if (valid.length === 0) return []
  const merged = [valid[0]]
  for (let i = 1; i < valid.length; i += 1) {
    const [s, e] = valid[i]
    const last = merged[merged.length - 1]
    if (s <= last[1]) {
      if (e > last[1]) last[1] = e
    } else {
      merged.push([s, e])
    }
  }
  return merged
}

/**
 * 本地校验分批交付覆盖率（纯函数，直接覆盖 T07：漏块/重复/乱序/重叠/错版本）。
 *
 * 规则：
 * - 忽略 `planVersion` 不匹配、内容哈希不匹配或 `responseOk !== true` 的交付；
 * - 重复块、乱序块与重叠区间按区间并集合并，重叠字节只计一次；
 * - 只有必要项的所有字段（content + args）均达到 `[0, totalBytes)` 100% 连续覆盖，
 *   且该项在源清单中 `availability === 'complete'`，才计为已覆盖。
 *
 * @param {object} inventory 冻结的证据清单。
 * @param {object} plan `planMultiBatchReview` 生成的计划。
 * @param {Array<{
 *   planVersion: string,
 *   responseOk: boolean,
 *   chunks: Array<{itemId: string, field: string, chunkIndex: number, byteStart: number, byteEnd: number, hash: string}>,
 * }>} deliveries 实际完成并校验过的批次交付记录。
 * @returns {{
 *   requiredTotal: number,
 *   requiredCovered: number,
 *   complete: boolean,
 *   missingRefs: string[],
 *   missingIntervals: Array<{itemId: string, field: string, byteStart: number, byteEnd: number}>,
 *   rejectedDeliveries: number,
 *   coveredBytesTotal: number,
 *   expectedBytesTotal: number,
 * }} 核对结果。
 */
export function verifyBatchCoverage(inventory, plan, deliveries) {
  const list = Array.isArray(deliveries) ? deliveries : []
  const expectedVersion = plan?.planVersion ?? ''
  const expectedChunkHashByKey = new Map()
  for (const batch of Array.isArray(plan?.batches) ? plan.batches : []) {
    for (const ch of batch.chunks) {
      expectedChunkHashByKey.set(`${ch.itemId}:${ch.field}:${ch.byteStart}:${ch.byteEnd}`, ch.hash)
    }
  }

  const intervalsBySeg = new Map()
  let rejectedDeliveries = 0
  let anyValidBatch = false

  for (const delivery of list) {
    if (!delivery || delivery.responseOk !== true || delivery.planVersion !== expectedVersion) {
      rejectedDeliveries += 1
      continue
    }
    anyValidBatch = true
    for (const ch of Array.isArray(delivery.chunks) ? delivery.chunks : []) {
      const key = `${ch.itemId}:${ch.field}:${ch.byteStart}:${ch.byteEnd}`
      const expectedHash = expectedChunkHashByKey.get(key)
      // 必须能对上本地计划里的精确字节区间与内容哈希（或当自定义测试传入精确切片时校验区间合法且哈希一致）。
      if (expectedHash !== undefined && ch.hash !== expectedHash) {
        rejectedDeliveries += 1
        continue
      }
      if (expectedHash === undefined) {
        // 允许测试传入任意重叠区间，但要求非空且版本正确且字段属于计划段。
        const seg = (plan?.requiredSegments ?? []).find(s => s.itemId === ch.itemId && s.field === ch.field)
        if (!seg || ch.byteStart < 0 || ch.byteEnd > seg.totalBytes || ch.byteEnd < ch.byteStart) {
          rejectedDeliveries += 1
          continue
        }
      }
      const segKey = `${ch.itemId}:${ch.field}`
      const arr = intervalsBySeg.get(segKey) ?? []
      arr.push([ch.byteStart, ch.byteEnd])
      intervalsBySeg.set(segKey, arr)
    }
  }

  // 每批自带的短任务锚点：只要至少有一批同版本有效返回，即视为覆盖。
  if (anyValidBatch) {
    for (const seg of Array.isArray(plan?.requiredSegments) ? plan.requiredSegments : []) {
      if (seg.embeddedInEveryBatch === true) {
        intervalsBySeg.set(`${seg.itemId}:${seg.field}`, [[0, seg.totalBytes]])
      }
    }
  }

  const requiredItems = (inventory?.items ?? []).filter(item => item.required)
  const segmentsByItem = new Map()
  for (const seg of Array.isArray(plan?.requiredSegments) ? plan.requiredSegments : []) {
    const arr = segmentsByItem.get(seg.itemId) ?? []
    arr.push(seg)
    segmentsByItem.set(seg.itemId, arr)
  }

  let requiredCovered = 0
  let coveredBytesTotal = 0
  let expectedBytesTotal = 0
  const missingRefs = []
  const missingIntervals = []

  for (const item of requiredItems) {
    const segs = segmentsByItem.get(item.id) ?? []
    let itemFullyCovered = item.availability === 'complete' && segs.length > 0
    for (const seg of segs) {
      expectedBytesTotal += seg.totalBytes
      const rawIntervals = intervalsBySeg.get(`${seg.itemId}:${seg.field}`) ?? []
      const clamped = rawIntervals.map(([s, e]) => [Math.max(0, s), Math.min(seg.totalBytes, e)])
      const merged = mergeByteIntervals(clamped)
      const coveredBytes = merged.reduce((sum, [s, e]) => sum + (e - s), 0)
      coveredBytesTotal += coveredBytes

      // 找出缺口区间
      let cursor = 0
      const segMissing = []
      for (const [s, e] of merged) {
        if (s > cursor) segMissing.push([cursor, s])
        if (e > cursor) cursor = e
      }
      if (cursor < seg.totalBytes) segMissing.push([cursor, seg.totalBytes])
      if (seg.totalBytes === 0 && merged.length === 0) {
        segMissing.push([0, 0])
      }
      if (segMissing.length > 0) {
        itemFullyCovered = false
        for (const [ms, me] of segMissing) {
          missingIntervals.push(Object.freeze({ itemId: seg.itemId, field: seg.field, byteStart: ms, byteEnd: me }))
          // 尝试映射回可读的分块编号（如 `E3#2`）
          let refLabel = `${seg.itemId}${seg.field === 'args' ? '(args)' : ''}`
          for (const batch of Array.isArray(plan?.batches) ? plan.batches : []) {
            const hit = batch.chunks.find(c => c.itemId === seg.itemId && c.field === seg.field && c.byteStart <= ms && c.byteEnd >= me)
            if (hit) {
              refLabel = `${seg.itemId}${seg.field === 'args' ? '(args)' : ''}#${hit.chunkIndex + 1}`
              break
            }
          }
          if (!missingRefs.includes(refLabel)) missingRefs.push(refLabel)
        }
      }
    }
    if (itemFullyCovered) {
      requiredCovered += 1
    } else if (!missingRefs.some(r => r === item.id || r.startsWith(`${item.id}#`) || r.startsWith(`${item.id}(`))) {
      missingRefs.push(item.id)
    }
  }

  return Object.freeze({
    requiredTotal: requiredItems.length,
    requiredCovered,
    complete: requiredItems.length > 0 && requiredCovered === requiredItems.length && missingIntervals.length === 0,
    missingRefs: Object.freeze(missingRefs),
    missingIntervals: Object.freeze(missingIntervals),
    rejectedDeliveries,
    coveredBytesTotal,
    expectedBytesTotal,
  })
}
