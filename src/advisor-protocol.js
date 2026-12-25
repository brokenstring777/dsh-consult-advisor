/**
 * 顾问输出协议（纯函数）。
 *
 * 对齐 MiniMax：顾问回的是**三段式散文建议**，不是 JSON。
 * 因此这里不做字段校验，只做三件事：
 *   1. 去掉偶发的代码围栏；
 *   2. 截断到字节上限（MiniMax 的行为也是"写到上限就返回已写部分并注明被截断"）；
 *   3. 标记是否像"一切正常"的一句话收尾。
 */

import {
  BUDGET_SOURCE_SET,
  HOST_MAX_TOKEN_SOURCES,
  clipAdvisorOutput,
  LOCAL_CLIP_MARKER,
  OUTPUT_INCOMPLETE_REASONS,
} from './output-integrity.js'

export { LOCAL_CLIP_MARKER }

/** 顾问正文返回上限（字节）。约 300 词的建议远小于这个值。 */
export const MAX_BODY_BYTES = 16384

/** 单次顾问回复允许附带的只读证据追问条数上限。 */
export const MAX_EVIDENCE_REQUESTS = 3

/** 单条只读证据追问的单个字段字符上限（target / why / check）。 */
export const MAX_EVIDENCE_FIELD_CHARS = 240

/**
 * 轻量只读追问尾注（仅经 user 消息 `slots` 注入，绝不进 system prompt，保住前缀缓存）。
 */
export const EVIDENCE_REQUEST_HINT = [
  '[Read-only evidence request (optional): ONLY if a specific missing read-only fact would change your conclusion or prevents a judgment, append up to 3 lines at the end:',
  '[NEED_EVIDENCE] <target> | why=<why it changes the judgment> | check=<minimal read-only check>',
  'Only request read-only evidence (file contents, read-only command output, logs, test results). Never ask to modify files/state or send secrets/credentials. Omit [NEED_EVIDENCE] if current evidence is enough.]',
].join('\n')

export const INPUT_TRUNCATION_CAUSES = Object.freeze([
  'message_clip', 'args_clip', 'budget_trim', 'edited_clip',
])

export const OUTPUT_TRUNCATION_CAUSES = Object.freeze([
  'max_tokens', 'collection_limit', 'local_clip',
])

export const PARTIAL_REASONS = Object.freeze([
  'max_tokens', 'collection_limit', 'local_clip',
  ...OUTPUT_INCOMPLETE_REASONS,
  'input_truncated', 'images_missing', 'insufficient_evidence', 'synthesis_condensed',
  'privacy_summary', 'empty_inventory', 'unverified_edited_evidence', 'capacity_exceeded',
  'checklist_incomplete',
])

/**
 * 汇总顾问输出侧截断的量化明细（与 `inputTruncation` 对称，仅含固定枚举与非负整数）。
 * @param {object|undefined} response 路由调用结果。
 * @param {object|undefined} parsed 协议解析结果。
 * @param {{maxOutputTokens?: number, maxOutputTokensSource?: string, maxResponseBytes?: number}} [options] 配置上限。
 * @returns {object|undefined} 输出截断明细；未截断返回 undefined。
 */
export function buildOutputTruncation(response, parsed, options = {}) {
  const causes = []
  if (response?.truncated === true || response?.status === 'truncated') {
    const reason = response.reason === 'response_too_large' ? 'collection_limit' : response.truncationReason
    causes.push(OUTPUT_TRUNCATION_CAUSES.includes(reason) ? reason : 'max_tokens')
  }
  if (parsed?.truncated === true || parsed?.clipped === true) {
    if (!causes.includes('local_clip')) causes.push('local_clip')
  }
  if (causes.length === 0) return undefined
  const out = { causes: Object.freeze(causes) }
  for (const key of ['outputBytesBefore', 'bodyBytesAfterClip', 'markerBytes', 'outputBytesAfter']) {
    if (Number.isSafeInteger(parsed?.[key]) && parsed[key] >= 0) {
      out[key] = parsed[key]
    }
  }
  const maxOutputTokens = Number.isSafeInteger(options?.maxOutputTokens) && options.maxOutputTokens > 0
    ? options.maxOutputTokens
    : (Number.isSafeInteger(response?.maxOutputTokens) && response.maxOutputTokens > 0 ? response.maxOutputTokens : undefined)
  if (maxOutputTokens !== undefined) {
    out.maxOutputTokens = maxOutputTokens
  }
  if (typeof options?.maxOutputTokensSource === 'string' && BUDGET_SOURCE_SET.has(options.maxOutputTokensSource)) {
    out.maxOutputTokensSource = options.maxOutputTokensSource
  }
  if (Number.isSafeInteger(response?.hostMaxTokens) && response.hostMaxTokens > 0) {
    out.hostMaxTokens = response.hostMaxTokens
  }
  if (typeof response?.hostMaxTokensSource === 'string' && HOST_MAX_TOKEN_SOURCES.includes(response.hostMaxTokensSource)) {
    out.hostMaxTokensSource = response.hostMaxTokensSource
  }
  const maxResponseBytes = Number.isSafeInteger(parsed?.maxBodyBytes) && parsed.maxBodyBytes > 0
    ? parsed.maxBodyBytes
    : (Number.isSafeInteger(options?.maxResponseBytes) && options.maxResponseBytes > 0 ? options.maxResponseBytes : undefined)
  if (maxResponseBytes !== undefined) out.maxResponseBytes = maxResponseBytes
  if (Number.isSafeInteger(response?.collectedChars) && response.collectedChars >= 0) {
    out.collectedChars = response.collectedChars
  }
  if (Number.isSafeInteger(response?.maxCollectedChars) && response.maxCollectedChars > 0) {
    out.maxCollectedChars = response.maxCollectedChars
  }
  return Object.freeze(out)
}

/** 仅在路由契约通过后评估完整性。一次调用可同时有多项缺失。 */
export function partialReasonsOf(request, response, parsed) {
  const reasons = []
  const add = reason => {
    if (typeof reason === 'string' && reason !== '' && !reasons.includes(reason)) reasons.push(reason)
  }
  if (response?.truncated) add(response.truncationReason ?? 'max_tokens')
  if (response?.incompleteOutput === true && OUTPUT_INCOMPLETE_REASONS.includes(response.outputIncompleteReason)) {
    add(response.outputIncompleteReason)
  }
  if (Array.isArray(response?.batchIncompleteReasons)) {
    for (const reason of response.batchIncompleteReasons) {
      if (OUTPUT_INCOMPLETE_REASONS.includes(reason)) add(reason)
    }
  }
  if (parsed?.truncated) add('local_clip')
  if (response?.synthesisInputCondensed === true) add('synthesis_condensed')
  if (request?.payloadTruncated) add('input_truncated')
  const coverageGaps = Array.isArray(request?.coverage?.gaps) ? request.coverage.gaps : []
  if (coverageGaps.includes('privacy_summary')) add('privacy_summary')
  if (coverageGaps.includes('edited_clip')) add('input_truncated')
  if (!request?.payloadTruncated && coverageGaps.includes('user_edited')) add('unverified_edited_evidence')
  if (coverageGaps.includes('missing_chunks')) add('input_truncated')
  if (coverageGaps.includes('synthesis_condensed')) add('synthesis_condensed')
  if (coverageGaps.includes('insufficient_capacity')) add('capacity_exceeded')
  if (request?.coverage?.emptyInventory === true) add('empty_inventory')
  if (request?.imagesMissing || response?.imagesOmitted) add('images_missing')
  if (request?.coverage?.status === 'partial' && reasons.length === 0) {
    add('input_truncated')
  }
  // 阻断项前置后，原来在裁剪线内的缺口声明仍有效；新露出的声明也不能漏掉。
  if (hasInsufficientEvidenceSignal(parsed?.text, parsed)
    || (parsed?.truncated && hasInsufficientEvidenceSignal(parsed.assessmentText, parsed))) {
    add('insufficient_evidence')
  }
  return reasons
}

/** 判定"一切正常"的短语（中英双语，用于 verdict 归类，不改变正文）。 */
const ON_TRACK_PATTERNS = [
  /\ball (?:the )?requirements? (?:are|is) met\b/i,
  /\beverything (?:is|looks) (?:on track|correct|complete|fine)\b/i,
  /\bnothing (?:to flag|to report|further to check)\b/i,
  /\bno issues? (?:found|to report)\b/i,
  /\bon track\b/i,
  /\bno gaps?\b/i,
  /(?:一切正常|整体正常|没有发现(?:明显)?(?:问题|风险)|未发现(?:明显)?(?:问题|风险)|无(?:明显)?风险|没有需要(?:补充|修改|指出)的(?:问题|风险)|所有需求(?:均)?已满足|无需(?:额外)?修改)/,
]

/** 判定正文中带有明确风险或反驳信号（避免“前半句正常、后半句提风险”误判为 on_track）。 */
const ISSUE_OVERRIDE_PATTERNS = [
  /(?:^|\n)\s*2\.\s*(?:Risks?|风险)/i,
  /(?:^|\n)[ \t]*(?:[-*•·+][ \t]+)?(?:\d+[.)][ \t]+)?(?:\*\*|__)?[ \t]*\[(?:blocker|blockers|critical|fatal|severe|concern|concerns|major|important|high)\]/i,
  /\b(?:not\s+on\s+track|(?:requirements?|constraints?)\s+(?:are|is)\s+not\s+met|however|except(?:\s+that|\s+for)?|but\s+(?:the|it|there|you|this|order|reply|draft|still|missing|wrong|incorrect|should|must|needs?))\b/i,
  /(?:但是|不过|存在(?:以下|如下)?(?:风险|问题)|需要(?:修复|修正|修改|排查))/,
]

const EN_INSUFFICIENT_ANCHOR = '(?:transcript|conversation|context|tool\\s*(?:results?|outputs?)|test\\s*outputs?|logs?|code|materials?|provided|visible|available)'
const ZH_INSUFFICIENT_ANCHOR = '(?:转录|对话|上下文|工具结果|工具输出|测试输出|日志|代码|材料|信息不足|证据不足|上下文不足)'

/** 明确指向审阅上下文的缺口；严重度描述风险，不代表审阅材料齐全。 */
const REVIEW_CONTEXT_GAP_PATTERNS = [
  /\b(?:not enough|insufficient) (?:information|evidence|context) in (?:the )?(?:conversation|transcript|context)\b/i,
  /\b(?:cannot|can't|unable to) (?:judge|assess|tell|verify)\b[^.\n]{0,80}\b(?:(?:in|from) (?:the |this )?(?:provided )?(?:transcript|conversation)|without (?:seeing |any )?(?:the )?(?:transcript|conversation|tool\s*(?:results?|outputs?)|test\s*outputs?))\b|\b(?:from|in) (?:the |this )?(?:provided )?(?:transcript|conversation)\b[^.\n]{0,80}\b(?:cannot|can't|unable to) (?:judge|assess|tell|verify)\b/i,
  /(?:对话|转录|上下文)(?:里|中)?(?:看不到|缺少|缺乏|没有)(?:任何)?(?:工具|测试|日志|文件|代码|信息|输出)/,
]

/** 仅用于散文：单独的“缺少日志”等也可能在说交付物本身，不覆盖结构化发现。 */
const EXPLICIT_TRANSCRIPT_MISSING_PATTERNS = [
  /\bno (?:tool (?:results?|outputs?)|evidence|test output|logs?) (?:is |are )?(?:visible|available|provided)\b/i,
  /(?:看不到|缺少|缺乏)(?:任何)?(?:工具结果|工具输出|测试输出|日志|文件内容|对话上下文)/,
  /(?:信息不足|证据不足|上下文不足)[^。\n]{0,12}(?:缺少|缺乏|看不到)(?:工具|测试|日志|文件|对话|上下文)/,
]

/** 判定"证据不足"的短语（中英双语，仅匹配评审材料/转录缺失，避免误伤业务文本里的“病例/需求缺口”）。 */
const INSUFFICIENT_PATTERNS = [
  new RegExp(
    `\\b(?:cannot|can't|unable to) (?:judge|assess|tell|verify)\\b[^.\\n]{0,80}\\b${EN_INSUFFICIENT_ANCHOR}\\b|\\b${EN_INSUFFICIENT_ANCHOR}\\b[^.\\n]{0,80}\\b(?:cannot|can't|unable to) (?:judge|assess|tell|verify)\\b`,
    'i',
  ),
  /\b(?:not enough|insufficient) (?:information|evidence|context) (?:in (?:the )?(?:conversation|transcript|context)|to (?:judge|assess|tell|verify|review))\b/i,
  /\bno (?:tool (?:results?|outputs?)|evidence|test output|logs?) (?:is |are )?(?:visible|available|provided)\b/i,
  new RegExp(
    `${ZH_INSUFFICIENT_ANCHOR}[^。\\n]{0,40}(?:无法判断|难以判断|无法评估|无法验证)|(?:无法判断|难以判断|无法评估|无法验证)[^。\\n]{0,40}${ZH_INSUFFICIENT_ANCHOR}`,
  ),
  /(?:看不到|缺少|缺乏)(?:任何)?(?:工具结果|工具输出|测试输出|日志|文件内容|对话上下文)/,
  /(?:信息不足|证据不足|上下文不足)[^。\n]{0,20}(?:无法|难以)(?:判断|评估|验证)|(?:信息不足|证据不足|上下文不足)[^。\n]{0,12}(?:缺少|缺乏|看不到)(?:工具|测试|日志|文件|对话|上下文)/,
]

/** 判定自由散文里是否包含明确的风险分析或检查建议，用于豁免非转录缺失类的业务缺口措辞。 */
const CONCRETE_PROSE_FINDING_PATTERNS = [
  /(?:^|\n)\s*2\.\s*(?:Risks?\b|风险)/i,
  /(?:^|\n)\s*(?:\d+\.\s*)?(?:Risks?\b|风险|Check\b|检查|排查|建议)\s*[:：—-]/i,
  /\bCheck(?:\s+with)?\s*:/i,
  /(?:建议先|建议(?:复查|核查|检查|排查|补充|修改|修复|停用|调整|加测)|需要(?:修复|修正|修改|排查|复查|核查)|存在(?:以下|如下)?(?:风险|问题))/,
  /\b(?:recommend|suggest)\s+(?:checking|verifying|testing|adding|repeating|reviewing|inspecting|avoiding)\b/i,
]

function hasConcreteProseFindings(text) {
  if (typeof text !== 'string' || text.trim() === '') return false
  return CONCRETE_PROSE_FINDING_PATTERNS.some(pattern => pattern.test(text))
}

/**
 * 统一判定 `classify()` 与 `partialReasonsOf()` 的「评审材料不足」口径：
 * - 明确指向审阅上下文的缺口优先于严重度标签；
 * - 其余结构化发现不凭业务缺项推断审阅残缺；
 * - 散文包含明确风险分析或检查建议时，豁免普通业务缺口措辞。
 */
function hasInsufficientEvidenceSignal(sampleText, parsed, fullText = sampleText) {
  if (typeof sampleText !== 'string' || sampleText.trim() === '') return false
  if (REVIEW_CONTEXT_GAP_PATTERNS.some(pattern => pattern.test(sampleText))) return true
  if (parsed?.structured === true && parsed?.silent !== true && Array.isArray(parsed?.findings) && parsed.findings.length > 0) {
    return false
  }
  if (EXPLICIT_TRANSCRIPT_MISSING_PATTERNS.some(pattern => pattern.test(sampleText))) {
    return true
  }
  if (hasConcreteProseFindings(fullText)) {
    return false
  }
  return INSUFFICIENT_PATTERNS.some(pattern => pattern.test(sampleText))
}

/**
 * 去掉包裹整段正文的外层代码围栏（顾问偶尔会把整份建议包在单个 ``` 里）。
 * 若正文内部包含多个独立代码块，则原样保留，不破坏内部代码块。
 * @param {string} text 原文。
 * @returns {string} 清理后的文本。
 */
function stripFence(text) {
  const trimmed = text.trim()
  if (!trimmed.startsWith('```') || !trimmed.endsWith('```')) return trimmed
  const openMatch = /^```[A-Za-z0-9_-]*\s*\r?\n/.exec(trimmed)
  if (!openMatch) return trimmed
  const inner = trimmed.slice(openMatch[0].length, trimmed.length - 3)
  // 若中间还有闭合围栏，说明不是“单个外层围栏包整段”，保留原文以免撕裂正文里的代码块。
  if (/^```/m.test(inner)) return trimmed
  return inner.trim()
}

/**
 * 按插件本地 UTF-8 字节上限截断，预扣尾注字节并逐字节精确核算。
 * @param {string} text 文本。
 * @param {number} maxBytes 上限。
 * @returns {ReturnType<typeof clipAdvisorOutput>} 结果。
 */
function clipToBytes(text, maxBytes) {
  return clipAdvisorOutput(text, maxBytes)
}

const MD_IMAGE_ALT_ATOM = '(?:\\\\[\\[\\]]|\\[[^\\[\\]\\r\\n]{0,64}\\]|[^\\[\\]\\r\\n]){0,200}'
const MD_INLINE_IMAGE_RE = new RegExp(
  `!\\[(${MD_IMAGE_ALT_ATOM})\\]\\(\\s*(?:<[^>\\r\\n]{1,2048}>|[^()\\r\\n]{0,2048}(?:\\([^()\\r\\n]{0,256}\\)[^()\\r\\n]{0,2048}){0,4})\\s*\\)`,
  'g',
)
const MD_REF_IMAGE_RE = new RegExp(`!\\[(${MD_IMAGE_ALT_ATOM})\\]\\[[^\\]\\r\\n]{0,1024}\\]`, 'g')
// 标题续行（可选）：紧跟在引用式定义 URL 下一行的独立 `"title"` / `'title'` / `(title)`。
const MD_REF_TITLE_LINE_RE = /^[ \t]*(?:"[^"\r\n]*"|'[^'\r\n]*'|\([^)\r\n]*\))[ \t]*$/

// 同行多词正文排除尖括号目标、协议、相对/绝对路径，以及 CommonMark 单行 `dest + title`（标题直达行尾）。
const MD_SINGLE_LINE_REF_TITLE_RE = /^[ \t]*[^< \t][^ \t]*[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'|\([^)\r\n]*\))[ \t]*$/
const FINDING_PROSE_RE = /^[ \t]*(?![a-z][a-z0-9+.-]*:\S)(?!\.{0,2}\/)[^< \t][^ \t]*[ \t]+\S/i

function isFindingProse(afterColon) {
  return FINDING_PROSE_RE.test(afterColon) && !MD_SINGLE_LINE_REF_TITLE_RE.test(afterColon)
}

// 无空格的短句也可能是相对目标。要求有汉字和句读，排除协议、路径、扩展名与裸锚点；命中后会去掉冒号以免留存引用定义。
function isCompactHanFinding(body) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(body)) return false
  if (!/\p{Script=Han}{2}/u.test(body) || !/[。！？]|[，；：,]./u.test(body)) return false
  // 仅在判别时放过数字间的小数点、汉字后带数字的编号前缀；不放过扩展名和行首锚点。
  const prose = body.replace(/(?<=\d)\.(?=\d)|(?<=\p{Script=Han})#(?=[A-Za-z]*\d)/gu, '')
  return /^[\p{Script=Han}A-Za-z0-9，。！？；：、“”‘’（）《》…—$¥￥+−=,\-`()'"%~·_±×≥≤]+$/u.test(prose)
}

function normalizeRefLabel(raw) {
  return String(raw ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
}

/**
 * 线性删除所有 CommonMark 引用式链接/图片定义（不限标签长度、支持跨行标签与跨行 URL/标题），
 * 并返回被删标签集合，供后续把 `![r]` 快捷引用式图片同步替换为占位文本。
 * @param {string} text 规范化换行的文本。
 * @param {(label: string) => boolean} [isFindingLabel] 仅终审传入的严重度识别器。
 * @returns {{text: string, labels: Set<string>}} 删除定义后的文本与标签集合。
 */
function stripMarkdownRefDefinitions(text, isFindingLabel) {
  const lines = text.split('\n')
  const kept = []
  const labels = new Set()

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const openMatch = /^[ \t]{0,3}\[/.exec(line)
    if (!openMatch) {
      kept.push(line)
      continue
    }

    // 尝试解析单行或多行 `[label]:`（CommonMark 标签可跨行且可达 999+ 字符；这里线性扫最多 8 行防失控）。
    let defEndLine = -1
    let rawLabel = ''
    let afterColon = ''
    let acc = line.slice(openMatch[0].length)
    for (let j = i; j < Math.min(lines.length, i + 8); j += 1) {
      if (j > i) {
        if (lines[j].trim() === '') break
        acc += `\n${lines[j]}`
      }
      // 线性寻找未转义的 `]:`
      let closePos = -1
      for (let k = 0; k < acc.length - 1; k += 1) {
        if (acc[k] === '\\') {
          k += 1
          continue
        }
        if (acc[k] === '[' ) {
          closePos = -2
          break
        }
        if (acc[k] === ']' && acc[k + 1] === ':') {
          closePos = k
          break
        }
      }
      if (closePos === -2) break
      if (closePos > 0) {
        rawLabel = acc.slice(0, closePos)
        afterColon = acc.slice(closePos + 2)
        defEndLine = j
        break
      }
    }

    if (defEndLine === -1 || rawLabel.trim() === '') {
      kept.push(line)
      continue
    }
    if (defEndLine === i && isFindingLabel?.(rawLabel)) {
      if (isFindingProse(afterColon)) {
        kept.push(line)
        continue
      }
      if (isCompactHanFinding(afterColon.trim()) && !MD_REF_TITLE_LINE_RE.test(lines[i + 1] ?? '')) {
        // 单个词元原样保留仍是有效的引用定义。改用既有的 `[级别] 正文`，不改句子。
        kept.push(line.replace(/\]:[ \t]*/, '] '))
        labels.add(normalizeRefLabel(rawLabel))
        continue
      }
    }
    if (defEndLine === i && normalizeRefLabel(rawLabel) === 'need_evidence' && /\S/.test(afterColon)) {
      // 保留 `[NEED_EVIDENCE]: ...` 冒号变体供协议解析，同时去掉冒号破坏 CommonMark 引用定义，
      // 并登记标签以继续清除任何 `![NEED_EVIDENCE]` 快捷图片。
      kept.push(line.replace(/\]:[ \t]*/, '] '))
      labels.add(normalizeRefLabel(rawLabel))
      continue
    }

    // 判定目标 URL 是否在同一行或下一行（允许最多一行换行后跟非空目标）。
    let consumeUntil = -1
    if (/\S/.test(afterColon)) {
      consumeUntil = defEndLine
    } else if (defEndLine + 1 < lines.length && /^[ \t]*\S/.test(lines[defEndLine + 1])) {
      // 空定义之后可能另起一条终审意见。只丢弃空头，下一行仍走完整净化；
      // `[label] "标题"` 等合法的目标加标题则仍由本行消耗。
      const next = isFindingLabel && /^[ \t]{0,3}\[([A-Za-z]+)\](?=[:：]|[ \t]+[^ \t"'(])/.exec(lines[defEndLine + 1])
      consumeUntil = next && isFindingLabel(next[1]) ? defEndLine : defEndLine + 1
    }

    if (consumeUntil === -1) {
      kept.push(line)
      continue
    }

    // 若目标行紧跟单独一行可选标题（"title" / 'title' / (title)），一并移除。
    if (consumeUntil + 1 < lines.length && MD_REF_TITLE_LINE_RE.test(lines[consumeUntil + 1])) {
      consumeUntil += 1
    }

    labels.add(normalizeRefLabel(rawLabel))
    i = consumeUntil
  }

  return { text: kept.join('\n'), labels }
}

/** 将指向已删除定义的快捷引用图片 `![r]`（含超长或跨行标签）替换为 `[外部图片已移除: ...]`。 */
function replaceShortcutRefImages(text, strippedLabels) {
  if (!strippedLabels || strippedLabels.size === 0 || !text.includes('![')) return text
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text[i] === '!' && text[i + 1] === '[') {
      let close = -1
      for (let j = i + 2; j < Math.min(text.length, i + 2048); j += 1) {
        if (text[j] === '\\') {
          j += 1
          continue
        }
        if (text[j] === '[') break
        if (text[j] === ']') {
          close = j
          break
        }
      }
      if (close > i + 2) {
        const label = text.slice(i + 2, close)
        if (strippedLabels.has(normalizeRefLabel(label))) {
          // 若紧跟 `[]`（折叠引用 `![r][]`），一并消耗。
          const end = text[close + 1] === '[' && text[close + 2] === ']' ? close + 3 : close + 1
          out += formatRemovedImage(label)
          i = end
          continue
        }
      }
    }
    out += text[i]
    i += 1
  }
  return out
}
const HTML_ACTIVE_CLOSE_RE = /<\/(?:script|style|iframe|object|svg)\s*>/i
const HTML_ACTIVE_BLOCK_RE = /<(script|style|iframe|object|svg)(?:[\s/][^>]{0,500}|)>[\s\S]*?<\/\1\s*>/gi
const HTML_IMG_TAG_RE = /<img\b(?:\s+|\/(?=[^\s>]))(?:[^>"']|"[^"]*"|'[^']*'){0,500}>/gi
const HTML_DANGEROUS_ANCHOR_RE =
  /<a\b(?:[^>"']|"[^"]*"|'[^']*'){0,500}\b(?:href\s*=\s*["']?\s*(?:javascript|vbscript|data|file)\s*:|ping\s*=)(?:[^>"']|"[^"]*"|'[^']*'){0,500}>/gi
const MD_DANGEROUS_LINK_RE =
  /\[([^\]\r\n]{1,200})\]\(\s*<?(?:javascript|vbscript|data|file)\s*:[^)\r\n]{0,2048}\)/gi
// C0 控制字符（保留 \t 与 \n）与 Unicode 双向控制符（LRO/RLO/LRI/RLI/FSI/PDI/LRM/RLM/ALM）
const CONTROL_AND_BIDI_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
const FRAMING_TAG_NAME_RE = /^(?:advisor-review|advice|failure)(?=$|[\s/>])/i

function formatRemovedImage(alt) {
  const safeAlt = String(alt ?? '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[\[\]()<>]/g, '')
    .trim()
  return safeAlt.length > 0 ? `[外部图片已移除: ${safeAlt}]` : '[外部图片已移除]'
}

/**
 * 查找标签闭合 `>`（跳过单/双引号属性值内嵌的 `>`，允许属性内含空白与换行，严格有界 O(1)）。
 * @param {string} text 原文。
 * @param {number} start `<` 的下标。
 * @returns {number} 闭合 `>` 的下标，未闭合返回 -1。
 */
function findTagClose(text, start) {
  const limit = Math.min(text.length, start + 2048)
  let quote = ''
  for (let i = start + 1; i < limit; i += 1) {
    const ch = text[i]
    if (quote !== '') {
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === '\'') {
      quote = ch
      continue
    }
    if (ch === '>') return i
  }
  return -1
}

/**
 * 线性时间白名单转义所有原始 HTML/XML 标签与边界标签：
 * - `<advisor-review>` / `<advice>` / `<failure>` 及其闭合/换行/制表/属性含 `>` 变体，无论是否在反引号内一律转义；
 * - 其余原始 HTML 标签（含 `<details>`/`<video>`/`<input>`/`<picture>`/`<source>`/裸 `<svg>`/`<form>` 等）全部转义；
 * - 仅豁免单行内反引号中不含属性的短标签提及（如 `` `<img>` ``），防止破坏技术代码说明。
 * @param {string} text 已完成 Markdown/主动块替换的文本。
 * @returns {string} 转义后的文本。
 */
function escapeRawHtmlAndFramingTags(text) {
  if (!text.includes('<')) return text
  let out = ''
  let i = 0
  let inInlineCode = false
  let inlineCodeTicks = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '`') {
      let run = 0
      while (i + run < text.length && text[i + run] === '`') run += 1
      if (!inInlineCode) {
        // 仅追踪单行内反引号（跨行代码块不豁免边界标签，普通 HTML 在反引号闭合前同样受控）
        const closingIdx = text.indexOf('`'.repeat(run), i + run)
        const nextNl = text.indexOf('\n', i + run)
        if (closingIdx !== -1 && (nextNl === -1 || closingIdx < nextNl)) {
          inInlineCode = true
          inlineCodeTicks = run
        }
      } else if (run === inlineCodeTicks) {
        inInlineCode = false
        inlineCodeTicks = 0
      }
      out += text.slice(i, i + run)
      i += run
      continue
    }
    if (ch === '\n' && inInlineCode) {
      inInlineCode = false
      inlineCodeTicks = 0
    }
    if (ch === '<') {
      const next = text[i + 1] ?? ''
      const isTagStart = next === '/' || next === '!' || next === '?' || (next >= 'A' && next <= 'Z') || (next >= 'a' && next <= 'z')
      if (isTagStart) {
        const afterSlash = next === '/' ? text.slice(i + 2, i + 24) : text.slice(i + 1, i + 24)
        const isFraming = FRAMING_TAG_NAME_RE.test(afterSlash)
        const closeIdx = findTagClose(text, i)
        // 行内反引号中仅保留非边界、无属性短标签提及（如 `<img>`、`<div>`）
        if (!isFraming && inInlineCode && closeIdx !== -1) {
          const inner = text.slice(i + 1, closeIdx)
          if (/^\/?[A-Za-z][A-Za-z0-9_-]{0,20}\/?$/.test(inner)) {
            out += text.slice(i, closeIdx + 1)
            i = closeIdx + 1
            continue
          }
        }
        if (closeIdx !== -1) {
          out += `＜${text.slice(i + 1, closeIdx)}＞`
          i = closeIdx + 1
          continue
        }
        out += '＜'
        i += 1
        continue
      }
    }
    out += ch
    i += 1
  }
  return out
}

/**
 * 净化外部顾问返回的不可信 Markdown 正文（响应汇聚点统一防线）：
 * - 剥离 C0 控制字符（保留 `\n`/`\t`）与 Unicode 双向控制符；
 * - 移除远程/内联/引用式 Markdown 图片、引用式链接定义行、`<img>` 与危险协议链接（javascript:/vbscript:/data:/file:）；
 * - 移除主动 HTML 块并以白名单方式转义所有剩余原始 HTML 标签及 `<advisor-review>`/`<advice>`/`<failure>` 边界标签（含换行、制表与属性引号内 `>` 变体）；
 * - 保留正常 `https://` Markdown 链接（残留点击风险在 SECURITY 文档中明示）。
 * @param {string} text 顾问原始正文。
 * @param {(label: string) => boolean} [isFindingLabel] 仅终审启用。
 * @returns {string} 净化后的正文。
 */
export function sanitizeAdvisorResponse(text, isFindingLabel) {
  if (typeof text !== 'string' || text.length === 0) return ''
  let out = text.replace(/\r\n/g, '\n').replace(/\r/g, '').replace(CONTROL_AND_BIDI_RE, '')
  out = out.replace(MD_INLINE_IMAGE_RE, (_full, alt) => formatRemovedImage(alt))
  out = out.replace(MD_REF_IMAGE_RE, (_full, alt) => formatRemovedImage(alt))
  const refStripped = stripMarkdownRefDefinitions(out, isFindingLabel)
  out = replaceShortcutRefImages(refStripped.text, refStripped.labels)
  if (HTML_ACTIVE_CLOSE_RE.test(out)) {
    out = out.replace(HTML_ACTIVE_BLOCK_RE, '[外部主动内容已移除]')
  }
  out = out.replace(HTML_IMG_TAG_RE, '[外部图片已移除]')
  out = out.replace(HTML_DANGEROUS_ANCHOR_RE, '[已移除危险链接]')
  out = out.replace(MD_DANGEROUS_LINK_RE, '$1 [已移除危险链接]')
  out = out.replace(/\[(\s*advisor-meta\s*:)/gi, '［$1')
  out = escapeRawHtmlAndFramingTags(out)
  return out
}

const EVIDENCE_FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/
const EVIDENCE_REQUEST_LINE_RE = /^[ \t]*(?:[-*•·+][ \t]+)?(?:\d+[.)][ \t]+)?(?:\*\*|__)?[ \t]*\[NEED_EVIDENCE\](?:\*\*|__)?(?:[ \t]*[:：][ \t]*|[ \t]+|$)(.*)$/i

function clipEvidenceField(text, maxChars) {
  if (text.length <= maxChars) return text
  let cut = Math.max(1, maxChars - 1)
  const last = text.charCodeAt(cut - 1)
  if (last >= 0xd800 && last <= 0xdbff && cut > 1) cut -= 1
  return `${text.slice(0, cut).trimEnd()}…`
}

function cleanEvidenceField(raw, maxChars) {
  if (typeof raw !== 'string') return ''
  const cleaned = sanitizeAdvisorResponse(raw).replace(/\s+/g, ' ').trim()
  if (cleaned === '') return ''
  return clipEvidenceField(cleaned, maxChars)
}

/**
 * 容错解析顾问回复末尾的 `[NEED_EVIDENCE]` 只读追问行（纯函数）。
 *
 * - 严格忽略 Markdown 代码围栏（`` ``` `` / `~~~`）内部示例；
 * - 容忍常见列表前缀、大小写与冒号变体，支持 `reason=`、`cmd=`/`command=`、`target=` 别名；
 * - 缺失非空 `target` 的畸形行跳过且原样保留在 `bodyWithoutRequests`，不吞掉顾问文字；
 * - 字段经 `sanitizeAdvisorResponse` 净化、压缩单行空白并裁剪至上限；
 * - 按 `target.toLowerCase()` 去重，最多保留 `MAX_EVIDENCE_REQUESTS` 条，超出的合法行一并从正文剥离并计入 `overflowCount`。
 * @param {string} text 已净化（或原始）的顾问正文。
 * @param {{maxRequests?: number, maxFieldChars?: number}} [options] 可选上限覆写。
 * @returns {{requests: Array<{target: string, why?: string, check?: string}>, bodyWithoutRequests: string, overflowCount: number}}
 */
export function parseEvidenceRequests(text, options = {}) {
  if (typeof text !== 'string' || text.length === 0) {
    return { requests: [], bodyWithoutRequests: '', overflowCount: 0 }
  }
  const maxRequests = Number.isSafeInteger(options?.maxRequests) && options.maxRequests > 0
    ? options.maxRequests
    : MAX_EVIDENCE_REQUESTS
  const maxFieldChars = Number.isSafeInteger(options?.maxFieldChars) && options.maxFieldChars > 0
    ? options.maxFieldChars
    : MAX_EVIDENCE_FIELD_CHARS

  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '')
  const lines = normalized.split('\n')
  const keptLines = []
  const requests = []
  const seenTargets = new Set()
  let overflowCount = 0
  let removedLines = 0
  let fenceChar = ''
  let fenceLen = 0

  for (const line of lines) {
    if (fenceChar !== '') {
      keptLines.push(line)
      const closeMatch = EVIDENCE_FENCE_OPEN_RE.exec(line)
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen && closeMatch[2].trim() === '') {
        fenceChar = ''
        fenceLen = 0
      }
      continue
    }
    const openMatch = EVIDENCE_FENCE_OPEN_RE.exec(line)
    if (openMatch) {
      const marker = openMatch[1]
      const info = openMatch[2] ?? ''
      if (marker[0] !== '`' || !info.includes('`')) {
        fenceChar = marker[0]
        fenceLen = marker.length
        keptLines.push(line)
        continue
      }
    }

    const match = EVIDENCE_REQUEST_LINE_RE.exec(line)
    if (!match) {
      keptLines.push(line)
      continue
    }

    const rest = match[1] ?? ''
    const segments = rest.split('|')
    let rawTarget = ''
    let rawWhy = ''
    let rawCheck = ''
    let lastKey = ''

    for (const rawSeg of segments) {
      const seg = rawSeg.trim()
      if (seg === '') continue
      const targetMatch = /^target\s*=\s*(.*)$/i.exec(seg)
      if (targetMatch) {
        if (rawTarget === '') rawTarget = targetMatch[1].trim()
        lastKey = 'target'
        continue
      }
      const whyMatch = /^(?:why|reason)\s*=\s*(.*)$/i.exec(seg)
      if (whyMatch) {
        if (rawWhy === '') rawWhy = whyMatch[1].trim()
        lastKey = 'why'
        continue
      }
      const checkMatch = /^(?:check|cmd|command)\s*=\s*(.*)$/i.exec(seg)
      if (checkMatch) {
        if (rawCheck === '') rawCheck = checkMatch[1].trim()
        lastKey = 'check'
        continue
      }
      if (rawTarget === '') {
        rawTarget = seg
        lastKey = 'target'
      } else if (lastKey === 'check') {
        rawCheck = rawCheck === '' ? seg : `${rawCheck} | ${seg}`
      }
    }

    const target = cleanEvidenceField(rawTarget, maxFieldChars)
    if (target === '') {
      // 缺失非空 target 的畸形行：跳过且原样保留在正文，不吞掉顾问文字。
      keptLines.push(line)
      continue
    }

    removedLines += 1
    const dedupeKey = target.toLowerCase()
    if (seenTargets.has(dedupeKey)) continue
    seenTargets.add(dedupeKey)

    if (requests.length >= maxRequests) {
      overflowCount += 1
      continue
    }

    const why = cleanEvidenceField(rawWhy, maxFieldChars)
    const check = cleanEvidenceField(rawCheck, maxFieldChars)
    const item = { target }
    if (why !== '') item.why = why
    if (check !== '') item.check = check
    requests.push(item)
  }

  const bodyWithoutRequests = removedLines > 0
    ? keptLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
    : normalized.trim()
  return { requests, bodyWithoutRequests, overflowCount }
}

/**
 * 解析顾问输出。
 *
 * 与 v2 的严格 JSON 校验不同：MiniMax 的顾问回散文，任何"看起来合理的一段建议"
 * 都应当被采用。这里只拒绝空输出。
 * @param {string} text 顾问正文。
 * @param {object} [options] 正文上限与终审选项。
 * @param {number} [options.maxBodyBytes] 净化后正文的字节上限。
 * @param {(label: string) => boolean} [options.isFindingLabel] 仅终审识别严重度标记。
 * @param {(body: string, original: ReturnType<typeof clipAdvisorOutput>) => ReturnType<typeof clipAdvisorOutput>} [options.clipForDelivery] 仅终审对交付副本排序和摘录，分块不传。
 * @returns {{ok: boolean, reason?: string, text?: string, verdict?: string, truncated?: boolean}} 解析结果。
 */
export function parseAdvisorOutput(text, options = {}) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return { ok: false, reason: 'empty_output' }
  }
  const body = sanitizeAdvisorResponse(stripFence(text), options?.isFindingLabel).trim()
  if (body.length === 0) return { ok: false, reason: 'empty_output' }

  const maxBodyBytes = Number.isSafeInteger(options?.maxBodyBytes) && options.maxBodyBytes > 0
    ? options.maxBodyBytes
    : MAX_BODY_BYTES
  // 排序只改变交付，不改变基于原文顺序的裁决、证据缺口或完成度判断。
  const original = clipToBytes(body, maxBodyBytes)
  const clipped = options?.clipForDelivery?.(body, original) ?? original
  const parsedEvidence = parseEvidenceRequests(clipped.text)
  const hasEvidenceRequests = parsedEvidence.requests.length > 0
  const verdict = hasEvidenceRequests && parsedEvidence.bodyWithoutRequests === ''
    ? 'insufficient_evidence'
    : classify(original.text)
  return {
    ok: true,
    text: clipped.text,
    ...(clipped === original ? {} : { assessmentText: original.text }),
    verdict,
    truncated: clipped.truncated,
    outputBytesBefore: clipped.outputBytesBefore,
    bodyBytesAfterClip: clipped.bodyBytesAfterClip,
    markerBytes: clipped.markerBytes,
    outputBytesAfter: clipped.outputBytesAfter,
    maxBodyBytes: clipped.maxBodyBytes,
    ...(hasEvidenceRequests ? {
      evidenceRequests: parsedEvidence.requests,
      bodyWithoutRequests: parsedEvidence.bodyWithoutRequests,
      evidenceRequestsOverflow: parsedEvidence.overflowCount,
    } : {}),
  }
}

/**
 * 从散文建议里归类一个粗略裁决，仅供工具结果展示；不改变建议正文。
 * @param {string} text 建议正文。
 * @returns {'on_track'|'issues_found'|'insufficient_evidence'} 裁决。
 */
function classify(text) {
  const head = text.slice(0, 2000)
  if (hasInsufficientEvidenceSignal(head, undefined, text)) return 'insufficient_evidence'
  if (ON_TRACK_PATTERNS.some(pattern => pattern.test(head))
    && !ISSUE_OVERRIDE_PATTERNS.some(pattern => pattern.test(head))) {
    return 'on_track'
  }
  return 'issues_found'
}
