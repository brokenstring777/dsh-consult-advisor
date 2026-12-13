/**
 * 共享顾问外发管线（供 `src/tool.js` 与 `src/proactive.js` 共用）。
 *
 * 统一负责：
 *   1. 读取跨轮会话事件快照（优先 `sessionQuery.observeSession`，回退 `runtime.observeTurn`）；
 *   2. 精简压缩（compact）、高置信凭据扫描（含 tool args）、脱敏（scrub + mask）；
 *   3. 窗口裁剪与顾问消息渲染（含 tool call 参数与字数软约束）。
 */

import {
  DEFAULT_MAX_SESSION_EVENTS,
  MAX_MESSAGE_BYTES,
  MAX_TOOL_ARGS_BYTES,
  boundSessionEvents,
  clip,
  compactConversation,
  formatToolArgsWithMeta,
  parseToolArgs,
  sanitizeImageBlock,
  trimConversation,
} from './conversation.js'
import { advisorBrevityHint, phaseRubricNote } from './policy.js'
import { cutToBytes } from './redaction.js'
import {
  maskSecrets,
  maskTruncatedTailSecrets,
  sanitizeStructuredValue,
  sanitizeText,
  scanHighConfidenceSecrets,
  scanStructuredSecrets,
  scanTruncatedTailSecrets,
  snapshotStructuredArgs,
} from './redaction.js'

/** 单条原始正文扫描/脱敏上限（远超 24KB 外发上限，既护住跨界长凭据，又防止数 MB 单条原文同步冻结宿主）。 */
const MAX_RAW_CONTENT_SCAN_BYTES = 128 * 1024

/** 单条裸字符串工具参数扫描/脱敏上限（远超 2KB 外发上限）。 */
const MAX_RAW_ARGS_SCAN_BYTES = 64 * 1024

/** 净化工具名：先走同一脱敏器，再剥控制字符、换行与转录结构分隔符并限长。 */
function sanitizeToolName(name, sanitizeOpts) {
  if (typeof name !== 'string' || name.trim() === '') return 'tool'
  const sanitized = sanitizeText(name, sanitizeOpts)
    .replace(/[\x00-\x1f\x7f\r\n]+/g, ' ')
    .replace(/[()<>[\]#]/g, '')
    .trim()
  if (sanitized === '') return 'tool'
  return sanitized.length <= 64 ? sanitized : sanitized.slice(0, 64)
}

/**
 * 转义消息正文/参数中的行首转录结构标记与伪造框架标签，防止工具结果或用户文本伪造
 * `### User` / `### Assistant` / `### Tool result` / `[Review phase:]` / `<advisor-review>` 边界。
 * @param {string} text 原始正文。
 * @returns {string} 转义后的正文。
 */
export function escapeTranscriptBody(text) {
  if (typeof text !== 'string' || text.length === 0) return ''
  return text
    .replace(/^([ \t]*)(###(?:\s|$))/gm, '$1\\$2')
    .replace(
      /^([ \t]*)(\[(?:Review phase:|Privacy tier:|The other model asked you to look at:|Independent audit pack|runtime notice\b|…earlier messages omitted|\d+ message\(s\) in this transcript|\d+ earlier message\(s\) omitted))/gm,
      '$1\\$2',
    )
    .replace(/^([ \t]*)(Args:[ \t])/gm, '$1\\$2')
    .replace(/<(\/?(?:advisor-review|advice|failure)(?=[\s/>]|$))/gi, '＜$1')
}

/**
 * 净化 focus 槽位文本：压成单行并转义方括号与伪造结构标记，防止逃出 `[The other model asked you to look at: ...]` 槽位。
 * @param {string} text 原始 focus 文本。
 * @returns {string} 净化后的单行 focus 文本。
 */
function sanitizeFocusSlot(text) {
  return escapeTranscriptBody(String(text ?? ''))
    .replace(/[\r\n]+/g, ' ')
    .replace(/\]/g, '］')
    .replace(/\[/g, '［')
    .trim()
}

/**
 * 读取当前会话事件快照（优先宿主 `sessionQuery`，并确保租约释放；对超大会话施加有界事件上限）。
 * @param {object} ctx 宿主上下文。
 * @param {object} runtime 插件运行时状态。
 * @param {object} session 会话对象。
 * @param {AbortSignal} [signal] 取消信号。
 * @param {(session: object) => object} [observeTurn] 测试注入的自定义读取器。
 * @param {number} [maxEvents=DEFAULT_MAX_SESSION_EVENTS] 事件上限。
 * @returns {Promise<{events: object[], overflow: boolean, turn: unknown}>} 事件快照。
 */
export async function readSessionSnapshot(ctx, runtime, session, signal, observeTurn, maxEvents = DEFAULT_MAX_SESSION_EVENTS) {
  if (typeof observeTurn === 'function') return observeTurn(session)
  const sessionQuery = typeof ctx?.get === 'function' ? ctx.get('sessionQuery') : undefined
  if (typeof sessionQuery?.observeSession === 'function' && typeof session?.id === 'string') {
    const observation = await sessionQuery.observeSession(session.id, { projectionMode: 'none', signal })
    try {
      const rawEvents = Array.isArray(observation?.events) ? observation.events : []
      let turn
      for (let i = rawEvents.length - 1; i >= 0; i -= 1) {
        if (rawEvents[i]?.type === 'turn/start' && rawEvents[i]?.data?.turn !== undefined) {
          turn = rawEvents[i].data.turn
          break
        }
      }
      const bounded = boundSessionEvents(rawEvents, maxEvents)
      return { events: [...bounded.events], overflow: bounded.overflow, turn }
    } finally {
      if (typeof observation?.[Symbol.dispose] === 'function') observation[Symbol.dispose]()
      else if (typeof observation?.dispose === 'function') observation.dispose()
    }
  }
  return runtime.observeTurn(session)
}

/**
 * 把裁剪后的对话渲染成一条顾问消息。
 * @param {{messages: object[], omitted: number}} trim 裁剪结果。
 * @param {string} phase 阶段。
 * @param {string} [note=''] 可选的 focus 或巡检说明。
 * @param {{maxOutputTokens?: number, advisorMode?: string, slots?: {name?: string, text: string}[]}} [options] 渲染选项。
 * @returns {string} 发送正文。
 */
export function renderConversation(trim, phase, note = '', options = {}) {
  const lines = []
  lines.push(`[Review phase: ${phase}]`)
  if (options.privacyTier === 'summary') {
    // 明说这份转录是摘要档：顾问不该以为自己看到了工具结果。
    lines.push('[Privacy tier: summary — tool results, tool arguments and runtime notices were not included]')
  }
  // 单条消息被截的声明：顾问看到的**每一条**正文都可能是残缺的。
  //
  // 为什么必须声明：单条消息按 24KB 截、工具参数按 2KB 截，**丢的是尾部**，
  // 而工具结果与产物说明恰恰常在尾部。顾问若不知道，看到的只是半截，
  // 很容易据此判「产物没交付」而误报 blocker。
  if (Number.isFinite(options.clippedMessages) && options.clippedMessages > 0) {
    lines.push(`[${options.clippedMessages} message(s) in this transcript were cut off at a per-message size limit — their tails are missing]`)
  }
  if (trim.omitted > 0) {
    lines.push(`[${trim.omitted} earlier message(s) omitted to fit the context window]`)
  }
  lines.push('')
  for (const message of trim.messages) {
    // 证据包里的消息带证据号：顾问只能引用**看得见**的证据，编号必须在正文里出现。
    const tag = typeof message.evidenceId === 'string' && message.evidenceId !== ''
      ? `[${message.evidenceId}${typeof message.evidenceKind === 'string' && message.evidenceKind !== '' ? ` · ${message.evidenceKind}` : ''}] `
      : ''
    if (message.role === 'user') {
      lines.push(`### ${tag}User\n${escapeTranscriptBody(String(message.content ?? ''))}`)
    } else if (message.role === 'assistant') {
      lines.push(`### ${tag}Assistant\n${escapeTranscriptBody(String(message.content ?? ''))}`)
    } else if (message.role === 'notice') {
      // 运行时事件（定时唤醒、Webhook、团队消息…）：明确标出它不是用户的话，
      // 免得顾问把「调度器叫醒的」当成用户的新要求。
      lines.push(`### ${tag}Runtime notice (${message.name ?? 'runtime'})\n${escapeTranscriptBody(String(message.content ?? ''))}`)
    } else {
      const header = `### ${tag}Tool result (${message.name ?? 'tool'}${message.isError === true ? ', failed' : ''})`
      const parts = [header]
      if (typeof message.args === 'string' && message.args.length > 0) {
        parts.push(`Args: ${escapeTranscriptBody(message.args)}`)
      }
      if (typeof message.content === 'string' && message.content.length > 0) {
        parts.push(escapeTranscriptBody(message.content))
      }
      lines.push(parts.join('\n'))
    }
    lines.push('')
  }
  // 显式槽位（独立复核的包头 / 阶段尾注 / 输出契约）：逐槽扫描与脱敏后按顺序追加。
  // 槽位与 `note` / `focusText` 分开，是因为新协议要求按槽位组合并逐槽扫描，
  // 而不是把不同性质的内容拼成一段再整体过一遍闸门。
  for (const slot of Array.isArray(options.slots) ? options.slots : []) {
    const text = typeof slot?.text === 'string' ? slot.text.trim() : ''
    if (text.length > 0) lines.push(text)
  }
  const rubric = phaseRubricNote(phase, options?.advisorMode)
  if (rubric.length > 0) lines.push(rubric)
  if (note.length > 0) lines.push(note.trim())
  if (typeof options?.maxOutputTokens === 'number') {
    lines.push('')
    lines.push(advisorBrevityHint(options.maxOutputTokens, options.advisorMode))
  }
  return lines.join('\n')
}

/**
 * 统一构造发往顾问模型的安全外发载荷。
 *
 * 会同时对 `message.content` 与 `message.args`（工具调用参数）执行凭据扫描与脱敏，
 * 防止敏感路径、密钥或令牌经由工具入参绕过外发闸门。
 * @param {object[]} messages 重建后的完整对话。
 * @param {{
 *   contextMode: 'full'|'compact',
 *   secretPolicy: 'mask'|'block',
 *   redactBeforeSend: boolean,
 *   maxConversationBytes: number,
 *   maxOutputTokens: number,
 *   phase: string,
 *   advisorMode: 'review'|'breakthrough'|'probe'|'audit',
 *   focusText?: string,
 *   note?: string,
 *   slots?: {name?: string, text: string}[],
 * }} options 外发选项。
 * @returns {{blocked: true}|{blocked: false, trim: object, images: object[], payloadText: string}} 外发载荷。
 */
function resolveStructuredArgs(message) {
  if (message?.argsData !== undefined) return message.argsData
  if (typeof message?.rawArgsText === 'string' && message.rawArgsText.length > 0) {
    return parseToolArgs(message.rawArgsText)
  }
  if (typeof message?.args === 'string' && message.args.length > 0) return parseToolArgs(message.args)
  return undefined
}

function resolveRawArgsString(message) {
  if (typeof message?.rawArgsText === 'string' && message.rawArgsText.length > 0) return message.rawArgsText
  if (typeof message?.args === 'string' && message.args.length > 0) return message.args
  return ''
}

/**
 * 隐私档位 `summary`：只保留**用户与助手的文字轮次**。
 *
 * 丢弃的是本机产生的中间物：工具结果、工具调用参数、运行时通知。
 * 这些往往包含文件内容、路径与命令输出——正是最不该外送的部分。
 *
 * **图片也一并丢弃**：图片挂在用户/助手消息上，只按 role 过滤是滤不掉的；
 * 而这一档的承诺是「只发对话文字」，留着图就是承诺不实。
 * 想要带图的审阅请留在 `full` 档，那里有独立的图片开关与上限。
 * @param {object[]} messages 重建后的对话。
 * @returns {{messages: object[], dropped: number}} 摘要档对话与被丢弃的条数。
 */
export function summarizeConversation(messages) {
  if (!Array.isArray(messages)) return { messages: [], dropped: 0 }
  const kept = []
  let dropped = 0
  for (const message of messages) {
    if (message?.role === 'user' || message?.role === 'assistant') {
      // 这一档只发文字：图片留在本机。
      kept.push(message.images === undefined ? message : { ...message, images: [], strippedImages: message.images.length })
      continue
    }
    dropped += 1
  }
  return { messages: kept, dropped }
}

/**
 * 估算一张图片的编码字节数。
 *
 * 内联图片（`data` 是 base64）按 base64 长度反推；引用图片（`attachment`）
 * 用宿主给的精确字节数；两者都拿不到时返回 0（表示「未知」，不因此拦下）。
 * @param {unknown} image 图片块。
 * @returns {number} 字节数（0 = 未知）。
 */
export function imageBytes(image) {
  if (image === null || typeof image !== 'object') return 0
  const attachmentBytes = image.attachment?.bytes
  if (typeof attachmentBytes === 'number' && Number.isFinite(attachmentBytes) && attachmentBytes >= 0) {
    return attachmentBytes
  }
  const data = image.data
  if (typeof data === 'string' && data.length > 0) {
    // base64：每 4 个字符约 3 字节（去掉补位）。
    const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
    return Math.max(0, Math.floor((data.length * 3) / 4) - padding)
  }
  return 0
}

/**
 * 按外发图片的闸门过滤图片。
 *
 * 三道闸门依次生效：总开关 → 数量上限 → 单图体积上限。
 * 被丢掉的图片不报错，只是**不发**（正文里的 `[image]` 占位仍在，
 * 所以顾问仍知道「这里有过一张图」，但看不到图本身）。
 * 注：`maxBytes <= 0` 在本函数内表示「不限单图体积」（仅供内部/测试直接调用）；
 * 用户配置经 `normalizeConfig` 时，`maxOutboundImageBytes <= 0` 会视为非法并回落默认 1 MB。
 * @param {object[]} images 图片块。
 * @param {{enabled?: boolean, maxImages?: number, maxBytes?: number}} limits 闸门设置。
 * @returns {{images: object[], dropped: number}} 留下的图片与被丢掉的张数。
 */
export function applyImageLimits(images, limits) {
  const list = Array.isArray(images) ? images : []
  if (limits?.enabled === false) return { images: [], dropped: list.length }
  const maxImages = typeof limits?.maxImages === 'number' && Number.isSafeInteger(limits.maxImages) && limits.maxImages >= 0
    ? limits.maxImages
    : 0
  const maxBytes = typeof limits?.maxBytes === 'number' && Number.isSafeInteger(limits.maxBytes) && limits.maxBytes > 0
    ? limits.maxBytes
    : 0
  const kept = []
  let dropped = 0
  for (const image of list) {
    const clean = sanitizeImageBlock(image)
    if (clean === null) {
      dropped += 1
      continue
    }
    if (maxImages > 0 && kept.length >= maxImages) {
      dropped += 1
      continue
    }
    const bytes = imageBytes(clean)
    if (maxBytes > 0 && bytes > maxBytes) {
      dropped += 1
      continue
    }
    kept.push(clean)
  }
  return { images: kept, dropped }
}

/**
 * 把用户在确认预览里**改过**的请求包再走一遍外发闸门。
 *
 * 改过的文本是用户自己写的，但它**照样要过凭据扫描与打码**：编辑不等于豁免。
 * 另外按对话字节上限裁剪，免得一份超长改稿把上下文窗口撑爆。
 * @param {string} edited 用户改过的文本。
 * @param {{secretPolicy?: string, redactBeforeSend?: boolean, maxConversationBytes?: number}} options 外发选项。
 * @returns {{blocked: true}|{blocked: false, text: string, truncated: boolean}} 处理结果。
 */
export function applyEditedPayload(edited, options) {
  const raw = typeof edited === 'string' ? edited : ''
  if (raw.trim() === '') return { blocked: true }
  if (options?.secretPolicy === 'block' && scanHighConfidenceSecrets(raw).length > 0) {
    return { blocked: true }
  }
  const sanitizeOpts = { mask: true, scrub: options?.redactBeforeSend === true }
  const cleaned = sanitizeText(raw, sanitizeOpts)
  const maxBytes = typeof options?.maxConversationBytes === 'number' && options.maxConversationBytes > 0
    ? options.maxConversationBytes
    : 120000
  const originalBytes = Buffer.byteLength(cleaned, 'utf8')
  const requiredTail = Array.isArray(options?.requiredTail)
    ? options.requiredTail.filter(item => typeof item === 'string' && item.trim().length > 0)
    : []
  const cut = cutToBytes(cleaned, maxBytes)
  // 截断必须**留痕**：用户改的稿尾部被无声切掉时，用户和顾问都该知道。
  // 之前这里直接取 `.text`，把 `.truncated` 丢了——改稿被截时用户毫无察觉。
  if (!cut.truncated) {
    return { blocked: false, text: cut.text, truncated: false, originalBytes, sentBytes: originalBytes, maxBytes }
  }
  const marker = '[Your edited request package was cut off here at the conversation size limit; the tail was not sent.]'
  const missingTail = requiredTail.filter(segment => !cut.text.includes(segment))
  if (missingTail.length === 0) {
    const outText = `${cut.text}\n\n${marker}`
    return {
      blocked: false,
      text: outText,
      truncated: true,
      originalBytes,
      sentBytes: Buffer.byteLength(cut.text, 'utf8'),
      maxBytes,
    }
  }
  // 改稿超限被截断时保住协议必需尾注（例如 audit 的阶段说明与输出契约），
  // 从改稿正文预算里扣出尾注空间，避免截断直接切掉 JSON 契约。
  const tailBlock = missingTail.join('\n\n')
  const reserveBytes = Buffer.byteLength(tailBlock, 'utf8') + Buffer.byteLength(marker, 'utf8') + 4
  const bodyBudget = Math.max(0, maxBytes - reserveBytes)
  const trimmedBody = bodyBudget > 0 ? cutToBytes(cleaned, bodyBudget).text : ''
  const outText = trimmedBody.length > 0 ? `${trimmedBody}\n\n${marker}\n\n${tailBlock}` : `${marker}\n\n${tailBlock}`
  return {
    blocked: false,
    text: outText,
    truncated: true,
    originalBytes,
    sentBytes: Buffer.byteLength(trimmedBody, 'utf8'),
    maxBytes,
  }
}

export function prepareAdvisorOutbound(messages, options) {
  // 隐私档位先于一切：'summary' 档只让**用户与助手的文字轮次**进入外发管线，
  // 工具结果 / 工具参数 / 运行时通知一律不出本机（在扫描与脱敏之前就丢掉）。
  const tier = options.privacyTier === 'summary' ? 'summary' : 'full'
  const source = Array.isArray(messages) ? messages : []
  const tiered = tier === 'summary' ? summarizeConversation(source) : { messages: source, dropped: 0 }
  // 先对每条消息的完整未截断原文与结构化参数做一次性纯数据快照：
  // 1. 消除 buildConversation 预截断（24KB/2KB）造成的跨边界半截凭据；
  // 2. 丢弃自有/继承 toJSON 与函数叶子，且避免带副作用 getter 在扫描与脱敏两次读取间产生 TOCTOU。
  const prepared = tiered.messages.map(message => {
    const rawText = typeof message?.rawContent === 'string'
      ? message.rawContent
      : String(message?.content ?? '')
    // 单条原文处理上限：远大于 24KB 外发上限，既保证跨 24KB 边界的长凭据不漏检/不残留前缀，又防止 MB 级单条日志卡顿宿主。
    const boundedContent = rawText.length > MAX_RAW_CONTENT_SCAN_BYTES / 3
      && Buffer.byteLength(rawText, 'utf8') > MAX_RAW_CONTENT_SCAN_BYTES
      ? cutToBytes(rawText, MAX_RAW_CONTENT_SCAN_BYTES)
      : { text: rawText, truncated: false }
    const fullContent = boundedContent.text
    const structured = resolveStructuredArgs(message)
    const argsSnapshot = structured !== undefined ? snapshotStructuredArgs(structured) : undefined
    const rawArgsFull = argsSnapshot === undefined ? resolveRawArgsString(message) : ''
    const boundedRawArgs = rawArgsFull.length > MAX_RAW_ARGS_SCAN_BYTES / 3
      && Buffer.byteLength(rawArgsFull, 'utf8') > MAX_RAW_ARGS_SCAN_BYTES
      ? cutToBytes(rawArgsFull, MAX_RAW_ARGS_SCAN_BYTES)
      : { text: rawArgsFull, truncated: false }
    const rawArgsString = boundedRawArgs.text
    const rawName = typeof message?.name === 'string' ? message.name : ''
    return {
      message,
      fullContent,
      rawContentCapped: boundedContent.truncated,
      argsSnapshot,
      rawArgsString,
      rawArgsCapped: boundedRawArgs.truncated,
      rawName,
    }
  })

  // 顺序固定为：先对完整原文与纯数据参数快照做 block 扫描与脱敏，再执行单条 24KB/2KB 截断、compact 与窗口裁剪。
  // 显式槽位（独立复核的包头 / 阶段尾注 / 输出契约）逐槽扫描：任一槽命中即整包阻断，
  // 不允许「靠包头把密钥带出去」。
  const rawSlots = (Array.isArray(options.slots) ? options.slots : [])
    .filter(slot => slot !== null && typeof slot === 'object'
      && typeof slot.text === 'string' && slot.text.length > 0)
    .map(slot => ({ name: typeof slot.name === 'string' ? slot.name : '', text: slot.text }))
  if (options.secretPolicy === 'block') {
    for (const entry of prepared) {
      if (entry.rawName.length > 0 && scanHighConfidenceSecrets(entry.rawName).length > 0) {
        return { blocked: true }
      }
      if (entry.fullContent.length > 0
        && (scanHighConfidenceSecrets(entry.fullContent).length > 0
          || (entry.rawContentCapped && scanTruncatedTailSecrets(entry.fullContent)))) {
        return { blocked: true }
      }
      if (entry.argsSnapshot !== undefined) {
        if (scanStructuredSecrets(entry.argsSnapshot).length > 0) return { blocked: true }
      } else if (entry.rawArgsString.length > 0
        && (scanHighConfidenceSecrets(entry.rawArgsString).length > 0
          || (entry.rawArgsCapped && scanTruncatedTailSecrets(entry.rawArgsString)))) {
        return { blocked: true }
      }
    }
    for (const slot of rawSlots) {
      if (scanHighConfidenceSecrets(slot.text).length > 0) {
        return { blocked: true }
      }
    }
    if (typeof options.note === 'string' && options.note.length > 0
      && scanHighConfidenceSecrets(options.note).length > 0) {
      return { blocked: true }
    }
    if (typeof options.focusText === 'string' && options.focusText.length > 0
      && scanHighConfidenceSecrets(options.focusText).length > 0) {
      return { blocked: true }
    }
  }
  // 凭据打码始终生效（由 secretPolicy 管辖），不受 redactBeforeSend（身份/路径脱敏）影响；
  // 且顺序固定为「先凭据打码、再身份脱敏、最后按字节上限裁剪」。
  const sanitizeOpts = { mask: true, scrub: options.redactBeforeSend === true }
  const sanitized = []
  for (const { message, fullContent, rawContentCapped, argsSnapshot, rawArgsString, rawArgsCapped, rawName } of prepared) {
    const {
      args: _args,
      argsData: _argsData,
      rawArgsText: _rawArgsText,
      rawContent: _rawContent,
      argsMaxBytes,
      ...rest
    } = message
    const effectiveArgsMaxBytes = typeof argsMaxBytes === 'number' ? argsMaxBytes : MAX_TOOL_ARGS_BYTES
    let formattedArgs
    if (argsSnapshot !== undefined) {
      const cleaned = sanitizeStructuredValue(argsSnapshot, {
        ...sanitizeOpts,
        maxStringBytes: effectiveArgsMaxBytes + 1024,
      })
      formattedArgs = formatToolArgsWithMeta(cleaned, effectiveArgsMaxBytes)
    } else if (rawArgsString.length > 0) {
      const tailSafeRawArgs = rawArgsCapped ? maskTruncatedTailSecrets(rawArgsString) : rawArgsString
      const cleanedRawArgs = sanitizeText(tailSafeRawArgs, sanitizeOpts)
      formattedArgs = formatToolArgsWithMeta(cleanedRawArgs, effectiveArgsMaxBytes)
    }
    let nextArgs = formattedArgs?.text
    // 纵深防线：序列化后的最终 Args 文本复扫/复打码，防止任何序列化边缘形态残余高置信凭据。
    if (typeof nextArgs === 'string' && nextArgs.length > 0) {
      if (options.secretPolicy === 'block' && scanHighConfidenceSecrets(nextArgs).length > 0) {
        return { blocked: true }
      }
      nextArgs = maskSecrets(nextArgs)
    }
    const tailSafeContent = rawContentCapped ? maskTruncatedTailSecrets(fullContent) : fullContent
    const cleanedContent = sanitizeText(tailSafeContent, sanitizeOpts)
    const clippedContent = clip(cleanedContent, MAX_MESSAGE_BYTES)
    const contentClipped = clippedContent.truncated || rawContentCapped
    const argsClipped = formattedArgs?.truncated === true
    const cleanedName = rest.role === 'tool' || rest.role === 'notice'
      ? sanitizeToolName(rawName || (rest.role === 'notice' ? 'runtime' : 'tool'), sanitizeOpts)
      : rest.name
    const rawTextBytes = Buffer.byteLength(
      typeof message?.rawContent === 'string' ? message.rawContent : String(message?.content ?? ''),
      'utf8',
    )
    const preClipContentBytes = Math.max(Buffer.byteLength(cleanedContent, 'utf8'), rawTextBytes)
    const preClipArgsBytes = argsClipped
      ? Math.max(Buffer.byteLength(rawArgsString, 'utf8'), Buffer.byteLength(nextArgs ?? '', 'utf8'))
      : Buffer.byteLength(nextArgs ?? '', 'utf8')
    sanitized.push({
      ...rest,
      ...(cleanedName !== undefined ? { name: cleanedName } : {}),
      ...(typeof nextArgs === 'string' && nextArgs.length > 0 ? { args: nextArgs } : {}),
      ...(contentClipped || argsClipped ? { clipped: true } : {}),
      ...(contentClipped ? { contentClipped: true } : {}),
      ...(argsClipped ? { argsClipped: true } : {}),
      preClipBytes: preClipContentBytes + preClipArgsBytes,
      content: clippedContent.text,
    })
  }
  const scoped = options.contextMode === 'compact' ? compactConversation(sanitized) : sanitized
  const trim = trimConversation(scoped, options.maxConversationBytes)
  // 早期只读输出的例行压缩不影响覆盖。窗口裁掉任务锚点或最近的工作证据则另计。
  const anchors = scoped.filter(message => message.human === true)
  const critical = [anchors[0], anchors.at(-1), scoped.findLast(m => m.role === 'assistant'), scoped.findLast(m => m.role === 'tool')]
  const criticalOmitted = critical.some(m => m && !trim.messages.includes(m))
  const payloadTruncated = trim.messages.some(m => m.clipped && !m.compacted) || criticalOmitted
  // 只数窗口里保留的消息。正文、参数、压缩、锚点裁剪重叠时仍是一条。
  let clippedMessages = 0
  let compactedMessages = 0
  let contentClippedMessages = 0
  let argsClippedMessages = 0
  let anchorClipped = false
  const clippedLabelCounts = new Map()
  const messageByteLen = message => Buffer.byteLength(String(message?.content ?? ''), 'utf8')
    + Buffer.byteLength(typeof message?.args === 'string' ? message.args : '', 'utf8')
  const formatClippedLabel = message => {
    const role = message?.role
    const base = role === 'tool'
      ? `tool:${typeof message?.name === 'string' && message.name !== '' ? message.name : 'tool'}`
      : role === 'notice'
        ? `notice:${typeof message?.name === 'string' && message.name !== '' ? message.name : 'runtime'}`
        : (role === 'user' || role === 'assistant' ? role : 'message')
    if (message?.argsClipped && !message?.contentClipped) return `${base} (args)`
    return base
  }
  for (const message of trim.messages) {
    if (message.clipped || message.compacted) clippedMessages += 1
    if (message.compacted) compactedMessages += 1
    if (message.clipped && !message.compacted) {
      if (message.contentClipped) contentClippedMessages += 1
      if (message.argsClipped) argsClippedMessages += 1
      if (!message.contentClipped && !message.argsClipped) anchorClipped = true
      const label = formatClippedLabel(message)
      clippedLabelCounts.set(label, (clippedLabelCounts.get(label) ?? 0) + 1)
    }
  }
  const transcriptBytesBefore = scoped.reduce((sum, message) => (
    sum + (message.compacted ? messageByteLen(message) : (typeof message.preClipBytes === 'number' ? message.preClipBytes : messageByteLen(message)))
  ), 0)
  const transcriptBytesAfter = trim.messages.reduce((sum, message) => sum + messageByteLen(message), 0)
  const truncationCauses = []
  if (contentClippedMessages > 0) truncationCauses.push('message_clip')
  if (argsClippedMessages > 0) truncationCauses.push('args_clip')
  if (trim.omitted > 0 || criticalOmitted || anchorClipped) truncationCauses.push('budget_trim')
  const clippedItems = [...clippedLabelCounts.entries()]
    .slice(0, 5)
    .map(([label, count]) => (count > 1 ? `${label} ×${count}` : label))
  // 图片闸门：总开关 → 数量上限 → 单图体积上限。被丢掉的图片只是不发，
  // 正文里的 `[image]` 占位仍在（顾问知道那里有过图，但看不到图）。
  const imageGate = applyImageLimits(trim.images ?? [], {
    enabled: options.outboundImagesEnabled !== false,
    maxImages: options.maxOutboundImages,
    maxBytes: options.maxOutboundImageBytes,
  })
  const inputTruncation = payloadTruncated
    ? Object.freeze({
      causes: Object.freeze(truncationCauses),
      omittedMessages: trim.omitted,
      contentClippedMessages,
      argsClippedMessages,
      compactedMessages,
      maxConversationBytes: options.maxConversationBytes,
      transcriptBytesBefore,
      transcriptBytesAfter,
      ...(tiered.dropped > 0 ? { tierDroppedMessages: tiered.dropped } : {}),
      ...(imageGate.dropped > 0 ? { imagesDropped: imageGate.dropped } : {}),
      ...(clippedItems.length > 0 ? { clippedItems: Object.freeze(clippedItems) } : {}),
    })
    : undefined
  let note = typeof options.note === 'string' && options.note.length > 0
    ? sanitizeText(options.note, sanitizeOpts)
    : ''
  if (note === '' && typeof options.focusText === 'string' && options.focusText.length > 0) {
    const safeFocus = sanitizeText(sanitizeFocusSlot(options.focusText), sanitizeOpts)
    note = `\n\n[The other model asked you to look at: ${safeFocus}]`
  }
  // 槽位逐槽脱敏（与正文、参数、note 同一套口径）。
  const slots = rawSlots.map(slot => ({ name: slot.name, text: sanitizeText(slot.text, sanitizeOpts) }))
  const payloadText = renderConversation(trim, options.phase, note, {
    maxOutputTokens: options.maxOutputTokens,
    advisorMode: options.advisorMode,
    privacyTier: tier,
    clippedMessages,
    slots,
  })
  return {
    blocked: false,
    trim,
    images: imageGate.images,
    payloadText,
    payloadTruncated,
    ...(inputTruncation !== undefined ? { inputTruncation } : {}),
    slots,
    // 元数据（供调用方写诊断与展示）：这轮丢了多少工具类内容、多少张图、多少条被截。
    tier,
    tierDroppedMessages: tiered.dropped,
    imagesDropped: imageGate.dropped,
    imagesMissing: trim.messages.some(message => message.offloadedImages > 0 || message.strippedImages > 0),
    clippedMessages,
    compactedMessages,
    omittedMessages: trim.omitted,
  }
}
