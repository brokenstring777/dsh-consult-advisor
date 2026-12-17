/**
 * 审阅专用提示词族与「审阅」结局解析（对齐上游 minimax-code 0.8.5 `advisor-review.ts`）。
 *
 * 上游把「主动审阅」与「工具模式询问」刻意分成两套提示词：
 * 工具模式那套逐条标 met / not met，中途审阅时每条未完成的需求都被判成「没满足」，
 * 于是顾问几乎从不沉默、每轮重复清单。审阅模式改成**静默优先**，只报「现在必须改或必须查」的事。
 *
 * 三个不可破的约束（都是从上游抄来的机制，不是文风）：
 * 1. **system prompt 逐字不变**：中途审阅与交付前审阅用同一段固定文本，
 *    两者只靠**转录之后**的阶段说明（note）区分——这样 provider 的前缀缓存断点
 *    才能在两次审阅之间命中（上游 `REVIEW_NOTES` 的做法）。
 * 2. **静默结局**：没有问题时只回 `NO_CONCERNS`，插件据此**不打扰**主模型。
 * 3. **建议不是用户的话**：注入主模型的文本用 `<advisor-review>` 标签包住，
 *    并明确写「这是运行时要求的审阅，不是用户的话，也不是指令」。
 *
 * 严重度门限（结构化 findings）是**建立在这三条之上**的第四层，不是替代品：
 * 顾问明确说 `NO_CONCERNS` 仍然静默；只有当顾问给出了带严重度标记的 findings 时，
 * 才由门限决定「blocker/concern 打回、其余静默丢弃」。
 */

import { OUTPUT_TRUNCATION_CAUSES, partialReasonsOf, sanitizeAdvisorResponse } from './advisor-protocol.js'
import { clipAdvisorOutput, OUTPUT_INCOMPLETE_REASONS } from './output-integrity.js'
import { cutToBytesKeepingEnds } from './redaction.js'
import { COMPACTED_EVIDENCE_NOTE, FINAL_ADOPTION_CHECK, FINAL_AUTO_DELIVERY_CHECK } from './policy.js'

/** 审阅开标签（上游 `ADVISOR_REVIEW_OPENING_TAG`）。 */
export const ADVISOR_REVIEW_OPENING_TAG = '<advisor-review>'

/** 审阅闭标签（上游 `ADVISOR_REVIEW_CLOSING_TAG`）。 */
export const ADVISOR_REVIEW_CLOSING_TAG = '</advisor-review>'

/** 静默结局标记（上游 `NO_CONCERNS`）。 */
export const NO_CONCERNS = 'NO_CONCERNS'

/** 审阅正文上限（字节），与顾问正文上限一致。 */
const MAX_REVIEW_BYTES = 16384

/**
 * notice 摘要上限（字符），对齐 DSH `CONTEXT_SUMMARY_MAX_CHARS = 120`。
 *
 * 摘要要落在会话日志里（跨会话、跨语言都读得到），所以它必须是**语言无关**的：
 * 这里只写「审阅发生过 + 结论如何 + 走的哪条路由」，不写具体句子——具体句子在
 * `<advice>` 里，由客户端按当前语言渲染。
 */
export const REVIEW_SUMMARY_MAX_CHARS = 120

/**
 * 构造审阅的 notice 摘要。
 *
 * 摘要进会话日志，必须语言无关；路由与结论用固定格式写进去，客户端按
 * `route=` / `outcome=` 两个键解析，超长按 DSH 的同一上限截断。
 *
 * `outcome` 有三种：
 * - `advice`：顾问给了建议；
 * - `no_concerns`：顾问明确说没问题（静默）；
 * - `failed`：顾问这一轮**没给出意见**（调用失败/超时/被取消/输出无法解析）。
 *   这个结局必须能被用户看见，否则会被误读成「顾问看过没问题」。
 * @param {{outcome: 'advice'|'partial'|'no_concerns'|'failed', route?: string}} input 审阅结论与路由。
 * @returns {string} notice 摘要。
 */
export function buildReviewSummary(input) {
  const outcome = ['advice', 'partial', 'failed'].includes(input?.outcome) ? input.outcome : 'no_concerns'
  const route = typeof input?.route === 'string' && input.route.length > 0 ? input.route : 'unknown'
  const text = `Advisor final review (route=${route}, outcome=${outcome})`
  return text.length <= REVIEW_SUMMARY_MAX_CHARS
    ? text
    : `${text.slice(0, REVIEW_SUMMARY_MAX_CHARS - 1)}…`
}

/** 中途审阅的阶段说明（写在转录之后）。 */
export const REVIEW_NOTE_PROACTIVE = [
  'This is a check partway through the task: the transcript ends in the middle of the work, after the agent\'s latest tool results.',
  'The work is unfinished at this point, and that is expected: steps the agent has not reached and requirements it has not verified yet are normal progress, not problems.',
].join(' ')

/** 交付前审阅的阶段说明（写在转录之后，产物交付口径）。 */
export const REVIEW_NOTE_FINAL = [
  'This is the review before the final delivery: the transcript ends with what the agent means as its final reply for this turn.',
  'First, check whether the reply directly answers the user\'s latest human message for this turn and meets its core constraints; if it missed or drifted away from that question, flag that first, then report any substantive errors or unverified requirements.',
  'Flag omitted requirements and direct factual contradictions. If the reply presents unverified work as complete, challenge the claim of certainty (condition 3); an unseen result alone does not prove failure.',
  'Do not push the agent to strip out its direct answer to the user\'s question just to chase edge-case wording.',
].join(' ')

/** 纯只读回答回合的阶段说明（写在转录之后，换口径而非关闸）。 */
export const REVIEW_NOTE_ANSWER = [
  'This is the review before the final delivery for an answer-only turn: every tool call in this turn was read-only inspection, with no file or state mutations.',
  'First, check whether the reply directly answers the user\'s latest human message for this turn and matches its requested deliverable, format, and core constraints.',
  'If the user\'s latest request asks for an answer, diagnosis, lookup, or read-only audit: focus on whether the reply meets those constraints, avoids direct contradictions with transcript evidence, and does not falsely claim unperformed changes. Do not demand file edits or extra deliverables, and do not demand deleting bounded judgments or recommendations merely because complete historical baselines are absent.',
  'If the user\'s latest request explicitly asked to modify files, code, or state, yet the reply claims the change is done without performing it, flag that as an unmet requirement.',
].join(' ')

/** 同轮二次复核的追加边界说明（仅在显式产物变更重武装后附在阶段说明之后）。 */
export const REVIEW_NOTE_FOLLOWUP = [
  'Follow-up review constraint: this turn was already reviewed once before, and the agent subsequently modified artifacts.',
  'Check ONLY whether the new artifact changes after the prior <advisor-review> introduced a new substantive defect, or whether a concrete bug or factual error raised in the prior review remains unfixed.',
  'Do not nitpick the agent\'s meta-commentary responding to the prior review, and never cite this review itself as evidence. If there is no substantive new defect or unresolved factual error, reply NO_CONCERNS.',
].join(' ')

/** 用户已看到回复；先按证据独立核验，改稿范围由尾部的统一交付契约规则决定。 */
const FINAL_REVIEW_PREAMBLE = [
  'The user has seen your reply. This runtime review is not a user request. Reply to the user; do NOT address the advisor.',
  'Test each finding against firsthand evidence or a minimal deciding check.',
  FINAL_ADOPTION_CHECK,
].join(' ')

/** 残缺审阅没有实质建议时仅报告状态；保留会话重建识别的固定短语。 */
const PARTIAL_SILENT_PREAMBLE = [
  'The runtime review ended partially without substantive findings from the advisor.',
  'This is a runtime status notice, not a message from the user and not a clearance: verify any unverified scope independently.',
].join(' ')

/**
 * 判断一段文本是不是静默结局（`NO_CONCERNS`）。
 *
 * 上游允许把标记包在 Markdown 强调或代码围栏里，所以先剥掉这些装饰再比。
 * @param {string} text 顾问正文。
 * @returns {boolean} 是否为静默结局。
 */
export function isNoConcerns(text) {
  if (typeof text !== 'string') return false
  return text.replace(/^[*_`\s]+|[*_`.!\s]+$/gu, '') === NO_CONCERNS
}

/**
 * 去掉包裹整段正文的外层代码围栏（与顾问正文解析同一套规则）。
 * @param {string} text 原文。
 * @returns {string} 清理后的文本。
 */
function stripFence(text) {
  const trimmed = text.trim()
  if (!trimmed.startsWith('```') || !trimmed.endsWith('```')) return trimmed
  const openMatch = /^```[A-Za-z0-9_-]*\s*\r?\n/.exec(trimmed)
  if (!openMatch) return trimmed
  const inner = trimmed.slice(openMatch[0].length, trimmed.length - 3)
  if (/^```/m.test(inner)) return trimmed
  return inner.trim()
}

// --- 结构化 findings + 严重度门限 -----------------------------------------
//
// 上面那条「静默结局」机制是上游的硬约束，本节**建立**在它之上而不是替代它：
// 顾问明确说 NO_CONCERNS → 静默；否则它给出 findings，由门限决定要不要打扰主模型。

/** 严重度档位（顾问在行首打的标记）。 */
export const SEVERITY_TIERS = Object.freeze(['blocker', 'concern', 'nit'])

/** 未按格式输出时使用的默认档（保守：按打回处理，不静默）。 */
export const SEVERITY_DEFAULT = 'unknown'

/** 门限：只有这两档会打回主模型。 */
export const SEVERITY_GATE_TIERS = Object.freeze(['blocker', 'concern'])

/**
 * 严重度别名 → 档位。
 *
 * 顾问可能换词（critical / major / minor…），这里把它们收敛到三档；
 * **认不出来的词不算标记**——那一行会被判为「不是 finding 行」，
 * 整段因此判为未结构化（保守回落），不会「部分解析」后静默丢掉正文。
 */
const SEVERITY_ALIASES = Object.freeze({
  blocker: 'blocker', blockers: 'blocker', critical: 'blocker', fatal: 'blocker', severe: 'blocker',
  concern: 'concern', concerns: 'concern', major: 'concern', important: 'concern', high: 'concern',
  nit: 'nit', nits: 'nit', minor: 'nit', low: 'nit', suggestion: 'nit', suggestions: 'nit',
  info: 'nit', informational: 'nit', note: 'nit', optional: 'nit',
})

/** 供终审净化阶段区分严重度标记和同形的引用标签。 */
export function isFindingLabel(label) {
  return /^[A-Za-z]+$/.test(label) && Object.hasOwn(SEVERITY_ALIASES, label.toLowerCase())
}

/**
 * 严重度标记行：`[blocker] 正文`。
 *
 * 允许行首的列表符号、编号与加粗（`**[concern]**`）——模型很爱加这些装饰，
 * 但装饰不改变「这一行是不是一条 finding」。
 */
const SEVERITY_MARKER = /^[ \t]*(?:[-*•·+][ \t]+)?(?:\d+[.)][ \t]+)?(?:\*\*|__)?[ \t]*\[([A-Za-z]+)\](?:\*\*|__)?[ \t]*[:：]?[ \t]*(.*)$/

/**
 * 造一份全零的严重度计数。
 * @returns {{blocker: number, concern: number, nit: number, unknown: number}} 计数。
 */
function zeroSeverityCounts() {
  return { blocker: 0, concern: 0, nit: 0, unknown: 0 }
}

/**
 * 统计一组 finding 的严重度分布。
 * @param {Array<{severity: string}>} findings finding 列表。
 * @returns {{blocker: number, concern: number, nit: number, unknown: number}} 分布。
 */
function countSeverities(findings) {
  const counts = zeroSeverityCounts()
  for (const finding of findings) {
    if (Object.prototype.hasOwnProperty.call(counts, finding.severity)) counts[finding.severity] += 1
    else counts.unknown += 1
  }
  return counts
}

/**
 * 解析正文里的严重度标记行。
 *
 * 规则是**全有或全无**：只要有一行不是标记行，就返回 null（未结构化）。
 * 这样「部分解析」不会把没标记的续行静默吞掉——那正是漏报的来源。
 * @param {string[]} lines 正文行。
 * @returns {Array<{severity: string, body: string, raw: string}>|null} finding 列表；未结构化时为 null。
 */
function parseSeverityLines(lines) {
  const findings = []
  for (const line of lines) {
    if (line.trim() === '') continue
    const match = SEVERITY_MARKER.exec(line)
    if (match === null) return null
    const tier = SEVERITY_ALIASES[match[1].toLowerCase()]
    if (tier === undefined) return null
    findings.push({ severity: tier, body: match[2] ?? '', raw: line.trim() })
  }
  return findings.length === 0 ? null : findings
}

/** 只整理上游写完且逐行标注的实质意见。散文、空标记和中断输出沿用原裁剪。 */
function orderedFinalBody(body, response) {
  if (response?.status !== 'ok' || response.truncated || response.incompleteOutput || response.batchIncompleteReasons?.length
    || (response.generationIntegrity && response.generationIntegrity !== 'complete')
    || (response.collectionIntegrity && response.collectionIntegrity !== 'complete')) return

  const lines = body.split('\n')
  const findings = parseSeverityLines(lines)
  if (!findings || findings.some(f => !SEVERITY_TIERS.includes(f.severity) || !f.body.trim())
    || !findings.some(f => SEVERITY_GATE_TIERS.includes(f.severity))) return
  if (findings.length === 1 || !findings.some(f => f.severity === 'blocker')) return body

  // 只交换非空行的文字，空行、缩进和行尾空白留在原位，裁剪前总字节数不变。
  const blockers = [], others = []
  for (const finding of findings) {
    const group = finding.severity === 'blocker' ? blockers : others
    group.push(finding.raw)
  }
  const ordered = blockers.concat(others)
  let index = 0
  return lines.map(line => {
    const raw = line.trim()
    return raw ? line.replace(raw, () => ordered[index++]) : line
  }).join('\n')
}

// 不跨越被省略的意见；只恢复紧邻且放得下的整条实质意见，保留原有空白。
function adjacentFindings(ordered, end, budget) {
  if (end < 0) return ''
  let stop = end
  for (const line of ordered.slice(end + 1).split('\n')) {
    budget -= 1 + Buffer.byteLength(line)
    if (budget < 0) break
    if (line.trim()) {
      const label = SEVERITY_MARKER.exec(line)?.[1]
      if (!label || !SEVERITY_GATE_TIERS.includes(SEVERITY_ALIASES[label.toLowerCase()])) break
    }
    stop += 1 + line.length
  }
  return ordered.slice(end, stop).trimEnd()
}

// 只在交付副本中摘录；原序前缀仍供证据缺口、裁决和完成度判断。
const FINDING_GAP = '\n[… middle omitted; excerpt resumes …] '

export function clipFinalFindings(body, response, original) {
  const ordered = orderedFinalBody(body, response)
  if (ordered === undefined) return original
  const clipped = ordered === body ? original : clipAdvisorOutput(ordered, original.maxBodyBytes)
  if (!clipped.truncated) return clipped

  // 完整前行不动；截断行至少保留 3/4 的原预算，不在零碎余量中拼接首尾。
  const start = clipped.bodyText.lastIndexOf('\n') + 1
  const end = ordered.indexOf('\n', start)
  if (end === clipped.bodyText.length) return clipped
  const prefix = ordered.slice(0, start)
  const budget = clipped.bodyBytesAfterClip - Buffer.byteLength(prefix)
  if (budget < 512) return clipped
  const rest = adjacentFindings(ordered, end, budget / 4)
  const line = ordered.slice(start, end < 0 ? undefined : end)
  const cut = cutToBytesKeepingEnds(line, budget - Buffer.byteLength(rest), '', FINDING_GAP)
  if (!cut.truncated) return clipped
  const bodyText = prefix + cut.text + rest
  const text = bodyText + clipped.text.slice(clipped.bodyText.length)
  const markerBytes = clipped.markerBytes + Buffer.byteLength(FINDING_GAP)
  const outputBytesAfter = Buffer.byteLength(text)
  return { ...clipped, bodyText, text, markerBytes, outputBytesAfter, bodyBytesAfterClip: outputBytesAfter - markerBytes }
}

/**
 * 解析一次审阅的结构化结果。
 *
 * 与 `parseReviewOutcome` 共用同一套净化/截断规则，但额外给出：
 * - `silent`：顾问明确说了 `NO_CONCERNS`（上游的静默结局）；
 * - `structured`：正文是否按严重度标记输出；
 * - `findings`：结构化 finding 列表（未结构化时是一条 `unknown` 的整段）。
 *
 * @param {string} text 顾问正文。
 * @returns {{
 *   ok: boolean,
 *   reason?: string,
 *   silent?: boolean,
 *   structured?: boolean,
 *   findings?: Array<{severity: string, body: string, raw: string}>,
 *   counts?: {blocker: number, concern: number, nit: number, unknown: number},
 *   text?: string,
 *   truncated?: boolean,
 * }} 解析结果。
 */
export function parseReviewFindings(text, options = {}) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return { ok: false, reason: 'empty_output' }
  }
  const body = sanitizeAdvisorResponse(stripFence(text), options?.finalResponse ? isFindingLabel : undefined).trim()
  if (body.length === 0) return { ok: false, reason: 'empty_output' }
  const maxBodyBytes = Number.isSafeInteger(options?.maxBodyBytes) && options.maxBodyBytes > 0
    ? options.maxBodyBytes
    : MAX_REVIEW_BYTES
  // 完整自动审阅已有门限排序；只有本地限长会在到达门限前丢掉末条阻断项。
  const original = clipAdvisorOutput(body, maxBodyBytes)
  const clipped = options?.finalResponse && original.truncated
    ? clipFinalFindings(body, options.finalResponse, original)
    : original
  if (isNoConcerns(clipped.text)) {
    return {
      ok: true,
      silent: true,
      structured: true,
      findings: [],
      counts: zeroSeverityCounts(),
      text: '',
      truncated: false,
      outputBytesBefore: clipped.outputBytesBefore,
      bodyBytesAfterClip: 0,
      markerBytes: 0,
      outputBytesAfter: 0,
      maxBodyBytes: clipped.maxBodyBytes,
    }
  }
  // 截断可能正好切掉后面的 blocker：截断一律按未结构化处理（保守整段打回）。
  const findings = clipped.truncated ? null : parseSeverityLines(clipped.bodyText.split(/\r?\n/))
  if (findings === null) {
    return {
      ok: true,
      silent: false,
      structured: false,
      findings: [{ severity: SEVERITY_DEFAULT, body: clipped.bodyText, raw: clipped.bodyText }],
      counts: { blocker: 0, concern: 0, nit: 0, unknown: 1 },
      text: clipped.text,
      ...(clipped === original ? {} : { assessmentText: original.text }),
      truncated: clipped.truncated,
      outputBytesBefore: clipped.outputBytesBefore,
      bodyBytesAfterClip: clipped.bodyBytesAfterClip,
      markerBytes: clipped.markerBytes,
      outputBytesAfter: clipped.outputBytesAfter,
      maxBodyBytes: clipped.maxBodyBytes,
    }
  }
  return {
    ok: true,
    silent: false,
    structured: true,
    findings,
    counts: countSeverities(findings),
    text: clipped.bodyText,
    truncated: clipped.truncated,
    outputBytesBefore: clipped.outputBytesBefore,
    bodyBytesAfterClip: clipped.bodyBytesAfterClip,
    markerBytes: clipped.markerBytes,
    outputBytesAfter: clipped.outputBytesAfter,
    maxBodyBytes: clipped.maxBodyBytes,
  }
}

/**
 * 解析一次审阅的结果。
 *
 * 与工具模式的散文解析分开：审阅族的结局只有两种——
 * `no_concerns`（静默，不打扰）与 `advice`（有建议，交回主模型）。
 *
 * 本函数是 `parseReviewFindings` 的**兼容外壳**：对外的返回结构与旧版逐字一致，
 * 严重度门限是建立在这之上的第二层，不改变二值结局的含义。
 * @param {string} text 顾问正文。
 * @returns {{ok: boolean, reason?: string, outcome?: 'no_concerns'|'advice', text?: string, truncated?: boolean}} 解析结果。
 */
export function parseReviewOutcome(text, options = {}) {
  const parsed = parseReviewFindings(text, options)
  if (!parsed.ok) return { ok: false, reason: parsed.reason }
  if (parsed.silent === true) return { ok: true, outcome: 'no_concerns', text: '', truncated: false }
  return { ok: true, outcome: 'advice', text: parsed.text, truncated: parsed.truncated }
}

/**
 * 严重度门限：决定这次审阅要不要打回主模型。
 *
 * 三种门限结果：
 * - `silent`：顾问明确说 NO_CONCERNS → 不打扰（上游的静默结局）；
 * - `severity`：按标记解析成功，只有 blocker/concern 打回，低严重度**整段丢弃**；
 * - `fallback`：顾问没按格式输出（老模型 / 截断 / 畸形）→ **保守整段打回**，
 *   与本轮改造前的行为一致，绝不因为解析失败而静默（静默是上游机制，不是插件的猜测）。
 *
 * @param {object} parsed `parseReviewFindings` 的结果。
 * @returns {{
 *   inject: boolean,
 *   gate: 'silent'|'severity'|'fallback'|'invalid',
 *   advice: string,
 *   counts: {blocker: number, concern: number, nit: number, unknown: number},
 *   dropped: number,
 * }} 门限结论。
 */
export function gateReviewFindings(parsed) {
  const counts = zeroSeverityCounts()
  if (!parsed || parsed.ok !== true) {
    return { inject: false, gate: 'invalid', advice: '', counts, dropped: 0 }
  }
  if (parsed.silent === true) {
    return { inject: false, gate: 'silent', advice: '', counts, dropped: 0 }
  }
  if (parsed.structured !== true) {
    counts.unknown = Array.isArray(parsed.findings) ? parsed.findings.length : 1
    return { inject: true, gate: 'fallback', advice: parsed.text ?? '', counts, dropped: 0 }
  }
  const findings = Array.isArray(parsed.findings) ? parsed.findings : []
  // 只重排结构化的交付副本。保留同级顺序，重复行不重复施加权重；原始计数不变。
  const high = SEVERITY_GATE_TIERS.flatMap(tier =>
    findings.filter(finding => finding.severity === tier).map(finding => finding.raw))
  return {
    inject: high.length > 0,
    gate: 'severity',
    advice: [...new Set(high)].join('\n'),
    counts: parsed.counts ?? countSeverities(findings),
    dropped: findings.length - high.length,
  }
}

/** 材料不全不降低建议门限；输出自身残缺时保留整段，避免误丢未写完的发现。 */
export function assessReview(request, response, parsed) {
  const partialReasons = partialReasonsOf(request, response, parsed)
  const gate = gateReviewFindings(parsed)
  if (partialReasons.length) {
    const note = `[Partial review: ${partialReasons.join(', ')}. No clearance; verify independently.]`
    // 本地裁剪已由解析器回退为非结构化；上游中断也可能恰好留下完整的 nit 行。
    const interrupted = partialReasons.some(reason =>
      OUTPUT_TRUNCATION_CAUSES.includes(reason) || OUTPUT_INCOMPLETE_REASONS.includes(reason))
    const body = interrupted ? parsed.text : gate.advice
    return {
      gate: {
        inject: true, gate: 'partial', noticeOnly: !body,
        counts: gate.counts, dropped: interrupted ? 0 : gate.dropped,
        advice: body ? `${note}\n${body}` : note,
      },
      verdict: 'partial', outcome: 'partial', partialReasons,
    }
  }
  const verdict = parsed.silent ? 'no_concerns' : 'advice'
  return { gate, verdict, outcome: parsed.silent || gate.inject ? verdict : 'gated' }
}

/**
 * 把审阅建议包成注入主模型的文本。
 *
 * 标签包住整段，前置说明写清「不是用户的话、不是指令」——上游用同样的办法
 * 让客户端把审阅与用户真话分开，也让我们自己的会话重建能识别它。
 * @param {{advice: string, final?: boolean, header?: string, partialSilent?: boolean, coverageStatus?: string}} input 建议与审阅范围。
 * @returns {string} 注入文本。
 */
export function buildReviewAdviceText(input) {
  const advice = String(input?.advice ?? '').trim()
  const header = typeof input?.header === 'string' ? input.header.trim() : ''
  const preamble = input?.partialSilent === true
    ? PARTIAL_SILENT_PREAMBLE
    : input?.final === false
      ? 'A reviewer model looked at your work so far and wrote the advice below. The runtime asked for this review; it is not a message or instruction from the user. Weigh each point against your own evidence and act on the ones that hold.'
      : FINAL_REVIEW_PREAMBLE
  return [
    ADVISOR_REVIEW_OPENING_TAG,
    ...(header.length > 0 ? [header] : []),
    preamble,
    ...(!input?.partialSilent && input?.coverageStatus === 'compacted' ? [COMPACTED_EVIDENCE_NOTE] : []),
    '',
    '<advice>',
    advice,
    '</advice>',
    ...(input?.final !== false && !input?.partialSilent && advice ? [FINAL_AUTO_DELIVERY_CHECK] : []),
    ADVISOR_REVIEW_CLOSING_TAG,
  ].join('\n')
}

/**
 * 判断一段注入文本是不是审阅块（上游 `isAdvisorReviewUserContent`）。
 * @param {string} text 文本。
 * @returns {boolean} 是否为审阅块。
 */
export function isAdvisorReviewText(text) {
  return typeof text === 'string' && text.trimStart().startsWith(ADVISOR_REVIEW_OPENING_TAG)
}

/**
 * 构造「顾问这一轮没给出意见」的可见文本。
 *
 * 措辞的关键点：明确说「本轮没有给出意见」，避免用户把「调用失败」误读成
 * 「顾问认为没问题」。正文用 `<advisor-review>` 标签包住并声明这是运行时状态、
 * 不是用户的话，主模型即便在后续轮次读到它也不会当成新要求。
 *
 * @param {{advice: string, kind: string}} input 用户可见文案与失败类别。
 * @returns {string} 文本。
 */
export function buildReviewFailureText(input) {
  const advice = String(input?.advice ?? '').trim()
  const kind = typeof input?.kind === 'string' && input.kind !== '' ? input.kind : 'unknown'
  return [
    ADVISOR_REVIEW_OPENING_TAG,
    'The advisor call for the final review did not produce any advice. This is a runtime status report, not a message from the user and not a request: nothing was reviewed this turn, so do not treat the absence of findings as approval.',
    '',
    `<failure kind="${kind}">`,
    advice,
    '</failure>',
    ADVISOR_REVIEW_CLOSING_TAG,
  ].join('\n')
}
