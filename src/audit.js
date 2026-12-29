/**
 * 独立复核（audit）通道：显式标记、盲答、主模型对照、可见异议。
 *
 * 与三档模式的关系
 * ----------------
 * `finalReview` 是三档共享的收尾触发器，不是第四档；这里也不新增第四个全局模式。
 * audit 是**与策略正交的显式入口**：用户用 `/advisor audit` 标记一次，作用于下一条
 * 人工请求，命令本身不派发、不改全局开关、也不被后台通知消费。
 *
 * 首版范围（其余全部后置）
 * ------------------------
 * 只做：一次性标记 → 本轮收尾时独立分流 → 确定性证据包 → 整包预览 → 一次盲答（A1）
 * → 主模型逐项对照 → 可见异议与处置回执。
 * 不做：A2 核对请求、跨谱系约束的自动证明、领域模板、按风险自动排队。
 *
 * 四条不能破的验收口径
 * --------------------
 * 1. **替换主答不影响盲包**：证据包按来源正选，主答、草稿、工具入参、先前顾问意见
 *    根本不在包里（见 `src/evidence-pack.js`），包版本只随被选材料变化。
 * 2. **关键材料遗漏可见**：被排除的类别计数写进包头与审阅行；被窗口裁掉的证据号
 *    逐个列出。
 * 3. **取消或超时绝不显示通过**：所有未完成路径都走 `outcome=failed` 的可见行，
 *    正文写明「没有拿到独立意见，不构成通过」。
 * 4. **未完成不背书**：未结构化输出与「证据不足」都保留可读原意，但**不交付给主模型**，
 *    也不产生风险 id——它们不是已完成的独立复核。
 *
 * 零工具
 * ------
 * 派发结构上就是 `tools: []`（见 `src/advisor-client.js`），顾问若仍发出工具调用会被
 * 判成无效输出；主模型也拿不到任何触发 audit 的工具，只能靠这条显式标记。
 */

import { createHash, randomUUID } from 'node:crypto'

import { lookupRouteCapacity, requestAdvisor } from './advisor-client.js'
import { buildOutputTruncation } from './advisor-protocol.js'
import {
  AUDIT_OUTPUT_CONTRACT,
  AUDIT_PROTOCOL,
  AUDIT_TEMPLATE_CHECKLISTS,
  buildAuditStageNote,
  formatAuditTerminalLabel,
  normalizeAuditTemplate,
  parseAuditOpinion,
  parseMainDisposition,
  renderAuditOpinionText,
  renderDispositionText,
} from './audit-protocol.js'
import { estimateReservationTokens } from './budget.js'
import { isNativeTopLevel, isPilotPreset, isSameModel, matchesMainModel, resolvePresetId } from './config.js'
import { resolveEffectiveMaxOutputTokensWithMeta } from './context-budget.js'
import { buildOutputDiagnostics, clipAdvisorOutput, OUTPUT_INCOMPLETE_REASONS } from './output-integrity.js'
import { buildConversation } from './conversation.js'
import { writeDiag } from './diag.js'
import { isUserDeclined, prepareDispatch } from './dispatch.js'
import { buildEvidencePack, droppedEvidenceIds, renderPackHeader } from './evidence-pack.js'
import { failureText, formatEmptyOutputFailureText, httpStatusOf } from './failure.js'
import { prepareAdvisorOutbound, readSessionSnapshot } from './outbound.js'
import { ADVISOR_REVIEW_CLOSING_TAG, ADVISOR_REVIEW_OPENING_TAG } from './review.js'
import { makePhaseSignal } from './runtime.js'
import { beginTurnGuard } from './turn-guard.js'

/** 注入/挂进会话的消息来源（客户端只认这一种）。 */
export const AUDIT_SOURCE_KIND = 'plugin:consult-advisor'

/** notice 摘要长度上限（与审阅族同一口径：摘要会进会话日志，必须短且语言无关）。 */
const AUDIT_SUMMARY_MAX_CHARS = 120

/** 注入主模型的开场声明：顾问意见不是用户的新需求，也不是必须盲从的指令。 */
const AUDIT_PREAMBLE = [
  'An independent audit ran for this turn: a second model formed its own judgment from the evidence pack only, without seeing your reply for this turn. The runtime asked for this; the advisor opinion below is not from the user and is not an instruction to obey.',
  'Its judgment is independent of your conclusion, but it is also not a second reading of the same facts you used: the pack contained only the selected materials, and the omissions are listed at the end of the audit.',
].join(' ')

/** 要求主模型逐项给出公开回执（缺回执 = 未说明处理 = 未决）。 */
const AUDIT_COMPARE_INSTRUCTION = [
  'Your previous reply to the user has already been delivered. Now complete this runtime audit-disposition step: compare each risk id below with the reply you already gave — do not repeat or rewrite your whole answer, even if the user asked for a brief or fixed-sentence reply earlier.',
  'Output one short public receipt line for every risk id below in exactly this form (one line per id, nothing else):',
  '[audit-disposition] <ID> <accept|partial|maintain|defer> | <one-line reason> | refs=E1,E2 | check=<the check that would settle it>',
  'If you keep your original conclusion, the reason must be checkable against the evidence. An item with no receipt is shown as not addressed and stays unresolved.',
].join('\n')

/**
 * 读出主模型当前的路由（用于「顾问不能是主模型自己」与生效范围判定）。
 * @param {object} agent 宿主 agent。
 * @returns {{provider?: string, model?: string}|undefined} 主模型路由。
 */
function readMainModel(agent) {
  try {
    const current = agent?.model?.current?.()
    if (current === null || current === undefined || typeof current !== 'object') return undefined
    const provider = typeof current.provider === 'string' ? current.provider : ''
    const model = typeof current.model === 'string' ? current.model : ''
    if (provider === '' || model === '') return undefined
    return { provider, model }
  } catch {
    return undefined
  }
}

/**
 * 把内容块压成纯文本（只取文本块）。
 * @param {unknown} content 内容块数组。
 * @returns {string} 文本。
 */
function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block !== null && typeof block === 'object' && block.type === 'text')
    .map(block => (typeof block.text === 'string' ? block.text : ''))
    .join('\n')
}

/**
 * 取一行做预览（折叠态只显示一行）。
 * @param {string} text 文本。
 * @param {number} [max=140] 字符上限。
 * @returns {string} 单行预览。
 */
function firstLine(text, max = 140) {
  const line = String(text ?? '').split(/\r?\n/).find(entry => entry.trim() !== '') ?? ''
  const trimmed = line.trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`
}

/**
 * 构造 notice 摘要（语言无关，进会话日志）。
 * @param {{route?: string, outcome: string, stage?: string, unresolved?: number, disagreed?: number}} input 摘要要素。
 * @returns {string} 摘要。
 */
export function buildAuditSummary(input) {
  const route = typeof input?.route === 'string' && input.route !== '' ? input.route : 'unknown'
  const outcome = typeof input?.outcome === 'string' && input.outcome !== '' ? input.outcome : 'audit'
  const template = normalizeAuditTemplate(input?.template)
  // 关键状态（outcome / stage / unresolved / disagreed / template）放在 route 之前，防止长路由名触发 120 字符截断时切掉关键字段。
  const parts = [`outcome=${outcome}`]
  if (typeof input?.stage === 'string' && input.stage !== '') parts.push(`stage=${input.stage}`)
  if (Number.isFinite(input?.unresolved)) parts.push(`unresolved=${Math.max(0, Math.floor(input.unresolved))}`)
  if (Number.isFinite(input?.disagreed) && input.disagreed > 0) parts.push(`disagreed=${Math.floor(input.disagreed)}`)
  if (template !== undefined && template !== 'general') parts.push(`template=${template}`)
  parts.push(`route=${route}`)
  const text = `Advisor independent audit (${parts.join(', ')})`
  return text.length <= AUDIT_SUMMARY_MAX_CHARS
    ? text
    : `${text.slice(0, AUDIT_SUMMARY_MAX_CHARS - 1)}…`
}

/**
 * 判定隔离口径：如实标注，不宣称「双方独立形成」。
 *
 * 只要主模型在本轮（当前人工输入代次）曾咨询过顾问或收到过定时巡检建议，
 * 无论之后是否又执行了新工具或改写了回复，都已受顾问影响，一律标 `assisted_main`。
 * @param {object} runtime 运行时。
 * @param {object} session 会话。
 * @param {object} pack 证据包。
 * @returns {'assisted_main'|'selected_evidence'|'input_isolated'} 隔离口径。
 */
function resolveIsolation(runtime, session, pack) {
  const work = runtime?.reviewWorkState?.(session)
  if (work?.consultedThisTurn === true || work?.advisorSawAllWork === true) return 'assisted_main'
  if ((runtime?.proactiveReviewCountSinceUser?.(session) ?? 0) > 0) return 'assisted_main'
  // 包里的工具结果是主模型自己挑工具、挑参数跑出来的：取证被它筛过。
  if (Number.isFinite(pack?.counts?.tool) && pack.counts.tool > 0) return 'selected_evidence'
  return 'input_isolated'
}

/**
 * 构造确认卡顶部提示：把证据包范围与遗漏计数直接展示在确认卡主文案上，无需用户展开正文才看到。
 * @param {object} pack 证据包。
 * @param {readonly string[]} dropped 被窗口裁剪丢弃的证据号。
 * @returns {string} 提示文本。
 */
function buildAuditConfirmNotice(pack, dropped, template = 'general') {
  const ex = pack?.excluded ?? {}
  const omitted = []
  if (ex.earlierUser > 0) omitted.push(`更早人工消息 ${ex.earlierUser} 条`)
  if (ex.earlierToolResults > 0) omitted.push(`更早工具结果 ${ex.earlierToolResults} 条`)
  if (ex.tierToolResults > 0) omitted.push(`摘要档排除工具结果 ${ex.tierToolResults} 条`)
  if (ex.mainReplies > 0) omitted.push(`主模型回复 ${ex.mainReplies} 条`)
  if (ex.toolArguments > 0) omitted.push(`工具入参 ${ex.toolArguments} 组`)
  if (ex.priorAdvice > 0) omitted.push(`先前顾问意见 ${ex.priorAdvice} 条`)
  if (ex.images > 0) omitted.push(`图片 ${ex.images} 张`)
  const cut = Array.isArray(dropped) && dropped.length > 0 ? `；窗口裁剪丢弃：${dropped.join(', ')}` : ''
  const excludedPart = omitted.length > 0 ? `未入包：${omitted.join('、')}${cut}。` : (cut ? `${cut.slice(1)}。` : '')
  const normalizedTemplate = normalizeAuditTemplate(template) ?? 'general'
  const checklistCount = AUDIT_TEMPLATE_CHECKLISTS[normalizedTemplate]?.length ?? 0
  const templatePart = normalizedTemplate !== 'general' && checklistCount > 0
    ? `模板：${normalizedTemplate}（${checklistCount} 项领域检查清单）；`
    : ''
  return `【独立复核证据包（${templatePart}共 ${pack?.items?.length ?? 0} 条，仅含首尾两条人工消息 + 本轮工具结果；谱系未核实）】${excludedPart}\n`
}

/**
 * 从实际送出的载荷里读出证据号（用户改过包时以改后的为准）。
 *
 * 只匹配行首真实渲染的证据标题，并且必须属于本包合法证据号集合，
 * 避免正文/工具输出里的伪造 `### [E99` 混入；用户删光所有证据标题时返回空数组，不再错回退整包。
 * @param {string} payloadText 实际送出的正文。
 * @param {readonly string[]} allowedIds 证据包里的合法证据号集合。
 * @returns {string[]} 实际送出的证据号。
 */
function sentEvidenceIds(payloadText, allowedIds) {
  const text = typeof payloadText === 'string' ? payloadText : ''
  const allowed = new Set(Array.isArray(allowedIds) ? allowedIds : [])
  if (text.trim() === '') return [...allowed]
  const found = new Set()
  for (const match of text.matchAll(/^### \[(E\d+)(?:\s+·\s+[^\]]+)?\]\s+(?:User|Tool result)/gm)) {
    if (allowed.has(match[1])) found.add(match[1])
  }
  return [...found]
}

/**
 * 构造审阅行正文（交付给主模型的那一条）。
 *
 * 结构与审阅族一致：`<advisor-review>` 包住，指令在 `<advice>` **之外**，
 * 这样客户端折叠行只展示审计意见本身，不展示给主模型的回执格式要求。
 * @param {{advice: string, route: string, decisionId?: string, unresolved?: number}} input 意见与元数据。
 * @returns {object} 一条 user 角色消息。
 */
export function buildAuditMessage(input) {
  const decisionId = typeof input?.decisionId === 'string' ? input.decisionId : ''
  const unresolved = Number.isFinite(input?.unresolved) ? Math.max(0, Math.floor(input.unresolved)) : undefined
  return {
    id: randomUUID(),
    role: 'user',
    source: {
      kind: AUDIT_SOURCE_KIND,
      channel: 'audit',
      form: 'notice',
      outcome: 'audit',
      ...unresolved === undefined ? {} : { unresolved },
      summary: buildAuditSummary({
        route: input?.route,
        outcome: 'audit',
        stage: 'blind',
        unresolved,
        template: input?.template,
      }),
      ...decisionId === '' ? {} : { decisionId },
    },
    content: [{
      type: 'text',
      text: [
        ADVISOR_REVIEW_OPENING_TAG,
        AUDIT_PREAMBLE,
        '',
        AUDIT_COMPARE_INSTRUCTION,
        '',
        '<advice>',
        String(input?.advice ?? '').trim(),
        '</advice>',
        ADVISOR_REVIEW_CLOSING_TAG,
      ].join('\n'),
    }],
  }
}

/**
 * 构造「独立复核没有完成」的可见行。
 *
 * 措辞的硬要求：必须明说**没有拿到独立意见**，免得用户把取消/超时/证据不足
 * 读成「顾问看过没问题」。这类行一律 `outcome=failed`，客户端会显示
 * 「本轮未给出意见」，不提供引用/忽略。
 * @param {{route?: string, kind: string, text?: string}} input 失败类别与用户可见文案。
 * @returns {object} 一条 user 角色消息。
 */
export function buildAuditStatusMessage(input) {
  const kind = typeof input?.kind === 'string' && input.kind !== '' ? input.kind : 'unknown'
  return {
    id: randomUUID(),
    role: 'user',
    source: {
      kind: AUDIT_SOURCE_KIND,
      channel: 'audit',
      form: 'notice',
      outcome: 'failed',
      summary: buildAuditSummary({ route: input?.route, outcome: 'failed' }),
    },
    content: [{
      type: 'text',
      text: [
        ADVISOR_REVIEW_OPENING_TAG,
        'The independent audit requested for this turn did not complete. This is a runtime status report, not a message from the user and not a request: no independent opinion was obtained, the ordinary turn-end review does not run as a fallback for this turn, so do not treat the absence of findings as approval.',
        '',
        `<failure kind="${kind}">`,
        String(input?.text ?? '').trim(),
        '</failure>',
        ADVISOR_REVIEW_CLOSING_TAG,
      ].join('\n'),
    }],
  }
}

/**
 * 构造处置回执行（回合结束时挂在会话里，只给用户看）。
 * @param {{route?: string, text: string, unresolved: number, disagreed?: number}} input 回执正文、未决数与分歧数。
 * @returns {object} 一条 user 角色消息。
 */
export function buildAuditDispositionMessage(input) {
  const unresolved = Number.isFinite(input?.unresolved) ? Math.max(0, Math.floor(input.unresolved)) : 0
  const disagreed = Number.isFinite(input?.disagreed) && input.disagreed > 0 ? Math.floor(input.disagreed) : 0
  return {
    id: randomUUID(),
    role: 'user',
    source: {
      kind: AUDIT_SOURCE_KIND,
      channel: 'audit',
      form: 'notice',
      outcome: 'disposition',
      unresolved,
      ...disagreed > 0 ? { disagreed } : {},
      summary: buildAuditSummary({
        route: input?.route,
        outcome: 'disposition',
        unresolved,
        disagreed,
      }),
    },
    content: [{
      type: 'text',
      text: [
        ADVISOR_REVIEW_OPENING_TAG,
        'How the main model handled the independent audit for this turn. This is a runtime status report, not a message from the user and not a request. Items with no receipt were not addressed and stay unresolved.',
        '',
        '<advice>',
        String(input?.text ?? '').trim(),
        '</advice>',
        ADVISOR_REVIEW_CLOSING_TAG,
      ].join('\n'),
    }],
  }
}

/**
 * 往会话里挂一条用户可见的行（绝不抛错）。
 * @param {object} session 会话。
 * @param {object} message 消息。
 * @returns {boolean} 是否真的挂上了。
 */
function appendNotice(session, message) {
  if (!session || typeof session.append !== 'function') return false
  try {
    session.append('user/message', message, { surfaceOp: 'append' })
    return true
  } catch (error) {
    // 宿主 dsh-session 禁止在 session/event 同步回调内重入 session.append（例如 turn/end / user/message 观察器）；
    // 退后一个微任务等当前事件发布解锁后再追加，避免处置回执与作废提示在实机静默丢失。
    if (/reenter|another append/i.test(String(error?.message ?? error))) {
      queueMicrotask(() => {
        try {
          session.append('user/message', message, { surfaceOp: 'append' })
        } catch {
          // 会话已卸载时忽略。
        }
      })
      return true
    }
    return false
  }
}

/**
 * 命令入口：标记 / 撤销 / 只读查看。
 *
 * 标记**不派发**、不改全局开关：总开关关着或没配路由时直接拒绝登记，
 * 免得用户标记完才发现这条通道根本不会跑。
 * @param {{config: object, route: {enabled: boolean, provider: string, model: string},
 *   auditState: object, sessionId: string, mode: 'mark'|'revoke'|'status'}} deps 依赖。
 * @returns {{kind: 'success'|'error', text: string}} 命令结果。
 */
export function armAudit(deps) {
  const { config, route, auditState, sessionId, mode, template } = deps
  const templateLabel = value => {
    const normalized = normalizeAuditTemplate(value)
    if (normalized === undefined) return '通用'
    return { general: '通用', security: '安全', architecture: '架构', release: '发布' }[normalized] ?? normalized
  }
  if (typeof sessionId !== 'string' || sessionId === '') {
    return { kind: 'error', text: '当前没有可用的对话会话，无法标记独立复核。' }
  }

  if (mode === 'status') {
    const status = auditState.statusOf(sessionId)
    const label = templateLabel(status.template)
    if (status.state === 'none') {
      return { kind: 'success', text: '独立复核：当前未标记。发送 /advisor audit 可标记下一条消息。' }
    }
    if (status.state === 'pending') {
      const minutes = status.expiresAt > 0 ? Math.max(1, Math.round((status.expiresAt - Date.now()) / 60000)) : 0
      const expiry = minutes > 0 ? `（约 ${minutes} 分钟后过期）` : ''
      return { kind: 'success', text: `独立复核：已标记（${label}），将在下一条消息收尾触发${expiry}；发送 /advisor audit off 可取消。` }
    }
    if (status.state === 'expired') {
      return { kind: 'success', text: '独立复核：标记已过期，未发送任何内容。' }
    }
    if (status.state === 'armed') {
      return { kind: 'success', text: `独立复核：已登记（${label}），将在本轮收尾时触发。` }
    }
    if (status.state === 'in_flight') {
      return { kind: 'success', text: `独立复核：本轮执行中（${label}）。` }
    }
    if (status.state === 'delivered') {
      const riskCount = Number.isFinite(status.riskCount) ? status.riskCount : 0
      const unresolved = Number.isFinite(status.unresolved) ? status.unresolved : 0
      return {
        kind: 'success',
        text: `独立复核：已送达（${label}），待主模型逐条回应（已处理 ${riskCount - unresolved}/${riskCount}）。`,
      }
    }
    return { kind: 'success', text: `独立复核：已结束（${formatAuditTerminalLabel(status.terminal)}）。` }
  }

  if (mode === 'revoke') {
    const result = auditState.revoke(sessionId)
    if (result.ok) return { kind: 'success', text: '已取消独立复核标记，不会发送任何内容。' }
    if (result.status === 'busy') {
      return { kind: 'error', text: '本轮独立复核正在执行或已送达，暂不能取消。' }
    }
    return { kind: 'success', text: '当前没有可取消的独立复核标记。' }
  }

  if (template !== undefined && normalizeAuditTemplate(template) === undefined) {
    return {
      kind: 'error',
      text: `独立复核模板无效："${String(template)}"；可选：general、security、architecture、release。`,
    }
  }
  const normalizedTemplate = normalizeAuditTemplate(template) ?? 'general'
  if (config.auditPolicy === 'off') {
    return { kind: 'error', text: '独立复核已关闭（auditPolicy=off），无法标记。' }
  }
  if (config.enabled !== true) {
    return { kind: 'error', text: '顾问尚未开启，请先发送 /advisor on，再标记独立复核。' }
  }
  if (!route || route.provider === '' || route.model === '') {
    return { kind: 'error', text: '未配置顾问模型，请先发送 /advisor <provider>/<model> 选择模型。' }
  }
  const result = auditState.mark(sessionId, config.auditMarkTtlMs, { template: normalizedTemplate })
  if (!result.ok) {
    if (result.status === 'busy') {
      return {
        kind: 'error',
        text: result.record?.state === 'delivered'
          ? '本轮独立复核已送达，正在等待主模型逐条回应，暂不能重复标记。'
          : '本轮独立复核已登记或正在执行，暂不能重复标记。',
      }
    }
    return { kind: 'error', text: '无法登记本会话的独立复核，请稍后重试。' }
  }
  const label = templateLabel(normalizedTemplate)
  const checklistCount = AUDIT_TEMPLATE_CHECKLISTS[normalizedTemplate]?.length ?? 0
  if (result.status === 'already_pending') {
    return { kind: 'success', text: `独立复核已标记（${label}），将在下一条消息收尾触发。` }
  }
  if (result.status === 'updated_pending') {
    return {
      kind: 'success',
      text: normalizedTemplate === 'general'
        ? '独立复核标记已更新为「通用」，将在下一条消息收尾触发。'
        : `独立复核标记已更新为「${label}」（${checklistCount} 项领域清单），将在下一条消息收尾触发。`,
    }
  }
  return {
    kind: 'success',
    text: `已标记独立复核（${label}）：将在下一条消息收尾触发，发送前会弹出全包确认预览。发送 /advisor audit off 可取消。\n证据包仅含首条任务与本轮内容。`,
  }
}

/**
 * 构造 `agent/pre-step` 监听器：只记下认领到的人工消息 id（展示与去重用）。
 *
 * 认领不等于落盘：回合被拒时消息不会进会话，标记必须继续等。
 * @param {{auditState: object}} deps 依赖。
 * @returns {(payload: object, next: Function) => Promise<object>} 监听器。
 */
export function createAuditPreStep(deps) {
  const { auditState } = deps
  return async function onPreStep(payload, next) {
    const decision = await next()
    try {
      const session = payload?.agent?.session
      const sessionId = session?.id
      if (typeof sessionId !== 'string' || sessionId === '') return decision
      const claimed = Array.isArray(payload?.messages) ? payload.messages : []
      const ids = claimed
        .filter(message => message?.source?.kind === 'user')
        .map(message => message?.id)
      if (ids.length > 0) auditState.noteClaimed(sessionId, ids)
    } catch {
      // 认领记录失败不影响主循环。
    }
    return decision
  }
}

/**
 * 构造 `agent/turn-stopping` 监听器（独立复核）。
 *
 * 与普通终审的关系：**先于**普通终审的开关、hasWork、advisorSawAllWork 独立分流；
 * 一旦本轮登记了 audit，普通终审让位（见 `src/final-review.js` 的 `auditBlocks`）。
 *
 * @param {{
 *   ctx: object,
 *   readConfig: () => object,
 *   routeOf: (sessionId: string|undefined) => {enabled: boolean, provider: string, model: string},
 *   runtime: object,
 *   auditState: object,
 *   advisorState?: {get: (sessionId: string|undefined) => object|undefined},
 * }} deps 依赖集合。
 * @returns {(payload: object) => Promise<void>} 监听器。
 */
export function createAuditHook(deps) {
  const { ctx, readConfig, routeOf, runtime, auditState, advisorState, onClaimUncertain } = deps
  const inFlight = new Set()

  return async function onTurnStopping(payload) {
    const agent = payload?.agent
    const signal = payload?.signal
    const turn = payload?.turn
    if (!agent || !agent.session) return
    const sessionId = agent.session.id
    if (typeof sessionId !== 'string' || sessionId === '') return
    const inFlightKey = turn !== undefined ? `${sessionId}#${turn}` : sessionId
    // 接管必须是**同步**的：普通终审靠它让位，中间不能有 await。
    let record
    try {
      record = auditState.claim(sessionId, turn, payload)
    } catch (error) {
      // 认领结果未知：按安全优先锁死本轮与本次 payload，避免 Cordis 0.3 继续调度普通终审造成双重终态。
      try { auditState.blockTurn?.(sessionId, turn, payload) } catch (blockError) {
        ctx.logger?.warn?.('consult-advisor: audit blockTurn failed during uncertain claim (%s): %s', sessionId, blockError?.name ?? 'error')
      }
      try { onClaimUncertain?.(sessionId, turn, payload) } catch (hookError) {
        ctx.logger?.warn?.('consult-advisor: onClaimUncertain hook failed (%s): %s', sessionId, hookError?.name ?? 'error')
      }
      ctx.logger?.warn?.('consult-advisor: 独立复核认领异常（结果未知，已屏蔽本轮普通终审）：%s', String(error))
      return
    }
    if (record === undefined) return
    // 同步补标本次 payload，兼容未接收三参的外部 mock auditState。
    try { auditState.blockTurn?.(sessionId, turn, payload) } catch (blockError) {
      ctx.logger?.warn?.('consult-advisor: audit blockTurn failed (%s): %s', sessionId, blockError?.name ?? 'error')
    }

    const template = normalizeAuditTemplate(record.template) ?? 'general'

    /** 本次 audit 的元数据（只含枚举、计数与短哈希，绝不含正文）。 */
    const meta = {
      protocol: 'audit',
      stage: 'blind',
      ...(template === 'general' ? {} : { template }),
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

    // 是否已经进入物理 LLM 派发：前置闸门拦截不计入 LLM 调用统计，也不标 usageUnknown。
    let dispatched = false
    let finished = false
    let route = ''
    let inputTruncation
    let outputTruncation
    let outputDiagnostics
    let coverage

    /**
     * 结案：写终态、挂可见行、记决策日志（单回合严格至多执行一次，杜绝双重终态）。
     * @param {string} terminal 终态原因码。
     * @param {string} reason 用户可见说明。
     * @param {{status?: string, failureKind?: string, failureCode?: string, durationMs?: number, payloadBytes?: number,
     *   usage?: object, route?: string, advice?: string, visible?: boolean, kind?: string,
     *   notice?: object, id?: string, dispatched?: boolean, countFailureStat?: boolean}} [extra] 记账要素。
     */
    const finish = (terminal, reason, extra = {}) => {
      if (finished) return
      finished = true
      // 用户改题造成的 superseded 已由观察器挂过可见行：迟到的通道结案不重复挂行，日志终态也保持 superseded。
      const alreadySuperseded = auditState.statusOf?.(sessionId)?.terminal === 'superseded'
      const effectiveTerminal = alreadySuperseded ? 'superseded' : terminal
      auditState.finish(sessionId, effectiveTerminal, reason)
      if (!alreadySuperseded && extra.visible !== false) {
        appendNotice(agent.session, extra.notice ?? buildAuditStatusMessage({
          route: extra.route ?? route,
          kind: extra.kind ?? effectiveTerminal,
          text: reason,
        }))
      }
      runtime.recordAdvisorCall?.(sessionId, {
        ...extra.id === undefined ? {} : { id: extra.id },
        channel: 'audit',
        dispatched: extra.dispatched ?? dispatched,
        ...extra.countFailureStat === true ? { countFailureStat: true } : {},
        status: alreadySuperseded ? 'superseded' : (extra.status ?? effectiveTerminal),
        auditOutcome: effectiveTerminal,
        route: extra.route ?? route,
        ...extra.failureKind === undefined ? {} : { failureKind: extra.failureKind },
        ...extra.failureCode === undefined ? {} : { failureCode: extra.failureCode },
        ...extra.durationMs === undefined ? {} : { durationMs: extra.durationMs },
        ...extra.payloadBytes === undefined ? {} : { payloadBytes: extra.payloadBytes },
        ...extra.usage === undefined ? {} : { usage: extra.usage },
        ...extra.advice === undefined ? {} : { advice: extra.advice },
        inputTruncation,
        outputTruncation,
        ...(outputDiagnostics === undefined ? {} : { outputDiagnostics }),
        coverage,
        turn,
        audit: { ...meta, terminal: effectiveTerminal },
      })
      void writeDiag('audit:finished', { sessionId, turn, terminal: effectiveTerminal, reason })
    }

    let inFlightAcquired = false
    let guard
    let reservations = []
    try {
      const config = readConfig(sessionId)
      const routeInfo = routeOf(sessionId)
      route = `${routeInfo.provider}/${routeInfo.model}`
      void writeDiag('audit:start', { sessionId, turn, route, template })

      // ---- 闸门（顺序即优先级）：任何一道不过都结成终态，并让用户看见 ----
      if (inFlight.has(inFlightKey)) {
        return finish('busy', 'another audit for this session is already in flight.')
      }
      if (signal?.aborted) return finish('cancelled', 'the turn was already cancelled.')
      if (config.auditPolicy === 'off') {
        return finish('policy_off', 'the audit channel is turned off (auditPolicy: off).')
      }
      if (config.enabled !== true) return finish('advisor_disabled', 'the advisor switch is off.')
      if (!isNativeTopLevel(agent)) return finish('out_of_scope', 'this session is not a native top-level session.')
      if (!isPilotPreset(resolvePresetId(ctx, agent), config, agent)) return finish('out_of_scope', 'this agent preset is out of scope.')
      if (!routeInfo.enabled || routeInfo.provider === '' || routeInfo.model === '') {
        return finish('route_missing', 'no advisor route is configured.')
      }
      const mainModel = readMainModel(agent)
      if (mainModel !== undefined && isSameModel(mainModel, routeInfo)) {
        return finish('not_applicable', 'the advisor model is the main model; an audit would be self-review.')
      }
      if (!matchesMainModel(mainModel, config, advisorState?.get?.(sessionId))) {
        return finish('out_of_scope', 'the main model is out of the advisor scope.')
      }
      if (config.auditFamilyPolicy === 'require_verified_different') {
        // 本机拿不到谱系证明：不能假装完成了跨谱系复核，也不能悄悄降级成同谱系。
        return finish(
          'family_unverified',
          'this configuration requires a verified different model family, and the host cannot verify lineage. Pick another advisor route or set auditFamilyPolicy to prefer_different.',
        )
      }
      if (runtime.inFlight >= config.maxConcurrentPerProfile) {
        return finish('busy', 'another advisor call is already in flight.')
      }
      const budget = runtime.budgetCheck?.(sessionId) ?? { allowed: true }
      if (budget.allowed !== true) {
        return finish('budget_exhausted', `the advisor budget is exhausted (${budget.reason ?? 'unknown'}).`)
      }

      inFlight.add(inFlightKey)
      inFlightAcquired = true
      // 确认阶段不计入 auditTimeoutMs 请求总预算（只受确认窗口与用户取消/改题约束）；
      // 请求阶段在确认通过后用独立 makePhaseSignal 启动完整 auditTimeoutMs 预算。
      guard = beginTurnGuard({
        runtime,
        agent,
        session: agent.session,
        readConfig: () => readConfig(sessionId),
        readRoute: () => routeOf(sessionId),
        signals: signal === undefined ? [] : [signal],
      })
      // audit 自己的口径键不在共享派发指纹里，这里单独快照并在三个复核点一并比对。
      // 深度固定为常量 'blind'（旧 auditDepth 配置键已移除并静默忽略）。
      const auditScope = JSON.stringify([config.auditPolicy, 'blind', config.auditFamilyPolicy])
      const check = () => {
        const blocked = guard.check()
        if (blocked) return blocked
        // 回合已经结束：绝不补发。停止钩子晚到或顾问慢回来时，意见一个字节都不许再送。
        if (auditState.isTurnEnded(sessionId)) return { status: 'cancelled', reason: 'turn_ended' }
        const live = readConfig(sessionId)
        if (JSON.stringify([live.auditPolicy, 'blind', live.auditFamilyPolicy]) !== auditScope) {
          return { status: 'stale', reason: 'audit_settings_changed' }
        }
        return undefined
      }

      const snapshot = await readSessionSnapshot(ctx, runtime, agent.session, guard.signal, undefined, config.maxEvents)
      const conversation = buildConversation(snapshot.events)
      if (conversation.messages.length === 0) {
        return finish('no_evidence', 'the session has no conversation to audit.')
      }
      if (config.requireOwnerSource && conversation.userMessages.length === 0) {
        return finish('no_evidence', 'this session has no human message to audit.')
      }
      const pack = buildEvidencePack(conversation.messages, { privacyTier: config.privacyTier })
      if (!pack.audited || pack.items.length === 0) {
        return finish('no_evidence', 'the evidence pack is empty; there is nothing to audit.')
      }
      meta.packVersion = pack.version
      meta.evidence = pack.items.length
      meta.excluded = pack.excludedTotal
      meta.isolation = resolveIsolation(runtime, agent.session, pack)
      // 谱系：首版不做跨谱系证明，一律如实标 unknown（路由不同不等于家族不同）。
      meta.family = 'unknown'
      auditState.notePack(sessionId, {
        packVersion: pack.version,
        evidenceCount: pack.items.length,
        isolation: meta.isolation,
        family: meta.family,
      })

      const primaryCapacity = await lookupRouteCapacity(ctx, routeInfo, config, guard.signal)
      const maxTokensMetaForCapacity = routeCapacity => resolveEffectiveMaxOutputTokensWithMeta({
        config,
        routeCapacity,
        reasoningEffort: config.reasoningEffort,
        channel: 'audit',
      })
      const primaryOutputBudget = maxTokensMetaForCapacity(primaryCapacity)
      const effectiveMaxOutputTokens = primaryOutputBudget.maxTokens
      const effectiveMaxOutputTokensSource = primaryOutputBudget.source
      const sourceMetaOf = snap => ({
        overflow: snap?.overflow === true,
        droppedEvents: snap?.droppedEvents ?? 0,
        droppedHumanMessages: snap?.droppedHumanMessages ?? 0,
        missingCallBackfills: snap?.missingCallBackfills ?? 0,
      })

      /**
       * 按给定事件构造证据包与外发载荷（确认后重建与备用路由重算用同一个函数，保证盲审隔离口径一致）。
       * @param {readonly object[]} events 会话事件。
       * @param {object} [snap] 事件快照元数据。
       * @param {object} [routeCapacity] 目标路由容量。
       * @returns {{blocked: true}|object} 外发载荷或阻断。
       */
      const prepareFrom = (events, snap = snapshot, routeCapacity = primaryCapacity) => {
        const rebuilt = buildConversation(events)
        const rebuiltPack = buildEvidencePack(rebuilt.messages, { privacyTier: config.privacyTier })
        if (!rebuiltPack.audited || rebuiltPack.items.length === 0) return { blocked: true }
        return prepareAdvisorOutbound(rebuiltPack.messages, {
          // 证据包已经是「按来源正选」的结果：不再做 compact，压缩会破坏确定性与可核验性。
          channel: 'audit',
          contextMode: 'full',
          contextStrategy: config.contextStrategy,
          contextStrategyExplicit: config.contextStrategyExplicit,
          modelContextWindow: config.modelContextWindow,
          routeCapacity,
          modelAcceptsImages: routeCapacity?.supportsImages,
          secretPolicy: config.secretPolicy,
          redactBeforeSend: config.redactBeforeSend,
          maxConversationBytes: config.maxConversationBytes,
          maxConversationBytesExplicit: config.maxConversationBytesExplicit,
          maxOutputTokens: maxTokensMetaForCapacity(routeCapacity).maxTokens,
          phase: 'audit',
          advisorMode: 'audit',
          sourceMeta: sourceMetaOf(snap),
          slots: [
            { name: 'pack-header', text: renderPackHeader(rebuiltPack) },
            { name: 'stage', text: buildAuditStageNote(template) },
            { name: 'contract', text: AUDIT_OUTPUT_CONTRACT },
          ],
          privacyTier: config.privacyTier,
          // 独立复核首版不外发图片：证据包已去图并留痕，这里再关一道总闸门。
          outboundImagesEnabled: false,
          maxOutboundImages: 0,
          maxOutboundImageBytes: config.maxOutboundImageBytes,
        })
      }

      const outbound = prepareFrom(snapshot.events, snapshot)
      if (outbound.blocked) {
        return finish('blocked_content', 'the evidence pack contains sensitive content, so nothing was sent.')
      }
      if (outbound.insufficientCapacity === true) {
        coverage = outbound.coverage
        return finish('advisor_failed', 'the fixed audit prompt and contract exceed the target model context window, so nothing was sent.')
      }
      const dropped = droppedEvidenceIds(pack, outbound.trim?.messages ?? [])
      meta.omitted = dropped.length
      auditState.notePack(sessionId, { droppedEvidence: dropped })
      void writeDiag('audit:payload', {
        sessionId,
        turn,
        route,
        template,
        packVersion: pack.version,
        evidence: pack.items.length,
        excluded: pack.excluded,
        dropped,
        privacyTier: outbound.tier ?? 'full',
        bytes: Buffer.byteLength(outbound.payloadText, 'utf8'),
      })

      const pendingBudget = runtime.budgetCheck?.(sessionId, {
        pendingTokens: estimateReservationTokens({
          bytes: Buffer.byteLength(outbound.payloadText, 'utf8'),
          maxTokens: effectiveMaxOutputTokens,
        }),
      }) ?? { allowed: true }
      if (pendingBudget.allowed !== true) {
        return finish('budget_exhausted', `the advisor budget is exhausted (${pendingBudget.reason ?? 'unknown'}).`)
      }

      const prepared = await prepareDispatch(ctx, {
        agent,
        config,
        readConfig: () => readConfig(sessionId),
        route: routeInfo,
        readRoute: () => routeOf(sessionId),
        mainModel,
        outbound,
        maxOutputTokens: effectiveMaxOutputTokens,
        routeCapacity: primaryCapacity,
        signal: guard.signal,
        versionCheck: check,
        advisorMode: 'audit',
        // 独立复核逐包确认下限：无论全局 confirmBeforeSend 如何，派发前必须展示整包预览（含遗漏计数）并确认；
        // 用户拒绝或无确认入口时本轮终止且可见，绝不回退为静默外发。
        requireConfirm: true,
        confirmNotice: buildAuditConfirmNotice(pack, dropped, template),
        reserve: reservation => (typeof runtime.reserveDispatch === 'function'
          ? runtime.reserveDispatch({
            sessionId,
            bytes: reservation?.bytes,
            maxTokens: reservation?.maxTokens,
            maxConcurrent: readConfig(sessionId).maxConcurrentPerProfile,
            ttlMs: (readConfig(sessionId).auditTimeoutMs ?? 100000) + 60_000,
          })
          : { ok: true }),
        renewReservation: handle => { runtime.renewDispatch?.(handle) },
        settleReservation: handle => { runtime.settleDispatch?.(handle) },
        rebuild: async active => {
          const fresh = await readSessionSnapshot(ctx, runtime, agent.session, active, undefined, config.maxEvents)
          return prepareFrom(fresh.events, fresh)
        },
      })
      if (!prepared.request) {
        const status = prepared.status
        if (isUserDeclined(status, prepared.reason)) {
          return finish('declined', 'you chose not to send the evidence pack; no audit ran.', {
            status,
            kind: 'declined',
          })
        }
        const terminal = status === 'timeout' ? 'confirmation_timeout'
          : status === 'cancelled' ? 'cancelled'
            : status === 'stale' ? 'superseded'
              : status === 'blocked_content' ? 'blocked_content'
                : status === 'not_applicable' ? 'not_applicable'
                  : 'not_confirmed'
        return finish(terminal, `the audit was not dispatched (${prepared.reason ?? status}).`, { status })
      }

      const beforeRequest = check()
      if (beforeRequest) {
        return finish(beforeRequest.status === 'stale' ? 'superseded' : beforeRequest.status, `the audit was voided before dispatch (${beforeRequest.reason}).`, {
          status: beforeRequest.status,
        })
      }

      const startedAt = Date.now()
      let response
      const activity = runtime.beginAdvisorActivity?.({ sessionId, channel: 'audit', route })
      const requestWindow = makePhaseSignal([guard.signal], config.auditTimeoutMs ?? 100_000, 'audit')
      try {
        response = await requestAdvisor(ctx, { ...prepared.request, signal: requestWindow.signal, activity })
        reservations = response.reservations ?? []
        dispatched = response.dispatched === true
      } catch (error) {
        // 异常 reject 无法证明已物理发出：不占日调用预算，失败统计经 countFailureStat 补齐；可见文案不外泄原始异常。
        ctx.logger?.warn?.('consult-advisor: 独立复核请求异常（未确认物理发出）：%s', String(error?.message ?? error))
        void writeDiag('audit:request-error', {
          sessionId,
          turn,
          route,
          failureKind: 'unknown',
          ...(typeof error?.name === 'string' && error.name !== '' ? { errorName: error.name.slice(0, 64) } : {}),
        })
        return finish('advisor_failed', failureText('unknown'), {
          status: 'provider_error',
          failureKind: 'unknown',
          dispatched: false,
          countFailureStat: true,
        })
      } finally {
        activity?.finish(response ?? { status: requestWindow.signal.aborted ? 'timeout' : (guard.signal.aborted ? 'cancelled' : 'failed') })
        requestWindow.dispose()
      }
      const durationMs = Date.now() - startedAt
      const payloadBytes = response.payloadBytes
      const effectiveRoute = route

      // 返回后第一件事：复核任务版本与实际设置。旧意见一个字节都不许送出去。
      const afterResponse = check()
      if (afterResponse) {
        const voidedMaxTokens = response.effectiveRequest?.maxTokens ?? prepared.request.maxTokens ?? effectiveMaxOutputTokens
        const voidedMaxTokensSource = response.effectiveRequest?.maxOutputTokensSource ?? effectiveMaxOutputTokensSource
        if (response.status === 'truncated') {
          outputTruncation = buildOutputTruncation(response, undefined, {
            maxOutputTokens: voidedMaxTokens,
            maxOutputTokensSource: voidedMaxTokensSource,
            maxResponseBytes: config.maxResponseBytes,
          })
        }
        outputDiagnostics = buildOutputDiagnostics({
          provider: routeInfo.provider,
          response: { ...response, status: afterResponse.status, generationIntegrity: 'aborted' },
          partialReasons: outputTruncation?.causes ?? [],
          maxOutputTokens: voidedMaxTokens,
          maxOutputTokensSource: voidedMaxTokensSource,
          maxResponseBytes: config.maxResponseBytes,
          hostVisibility: 'not_delivered',
        })
        return finish(afterResponse.status === 'stale' ? 'superseded' : afterResponse.status, `the audit was voided after the advisor replied (${afterResponse.reason}).`, {
          status: afterResponse.status,
          route: effectiveRoute,
          durationMs,
          payloadBytes,
          ...response.usage === undefined ? {} : { usage: response.usage },
        })
      }
      const effectiveProvider = routeInfo.provider
      if (response.status !== 'ok') {
        const resolvedFailMaxTokens = response.effectiveRequest?.maxTokens ?? prepared.request.maxTokens ?? effectiveMaxOutputTokens
        const resolvedFailSource = response.effectiveRequest?.maxOutputTokensSource ?? effectiveMaxOutputTokensSource
        if (response.status === 'truncated') {
          outputTruncation = buildOutputTruncation(response, undefined, {
            maxOutputTokens: resolvedFailMaxTokens,
            maxOutputTokensSource: resolvedFailSource,
            maxResponseBytes: config.maxResponseBytes,
          })
        }
        outputDiagnostics = buildOutputDiagnostics({
          provider: effectiveProvider,
          response,
          partialReasons: outputTruncation?.causes ?? [],
          maxOutputTokens: resolvedFailMaxTokens,
          maxOutputTokensSource: resolvedFailSource,
          maxResponseBytes: config.maxResponseBytes,
          hostVisibility: 'not_delivered',
        })
        void writeDiag('audit:failed', {
          sessionId,
          turn,
          route: effectiveRoute,
          status: response.status,
          reason: response.reason,
          failureKind: response.failureKind,
          ...(response.failureCode === undefined ? {} : { code: response.failureCode }),
          httpStatus: response.httpStatus ?? httpStatusOf(response.failure),
          ...(response.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: response.retryAfterSeconds }),
          ...(response.reasoningObserved === true ? {
            reasoningObserved: true,
            ...(Number.isInteger(response.reasoningChars) && response.reasoningChars > 0 ? { reasoningChars: response.reasoningChars } : {}),
            ...(response.unclosedThinking === true ? { unclosedThinking: true } : {}),
          } : {}),
          durationMs,
        })
        // 取消 / 超时 / 上游失败：绝不显示通过。
        return finish(
          response.status === 'timeout' ? 'timeout' : response.status === 'cancelled' ? 'cancelled' : 'advisor_failed',
          response.failureText ?? failureText(response.failureKind ?? 'unknown'),
          {
            status: response.status,
            failureKind: response.failureKind,
            failureCode: response.failureCode,
            durationMs,
            payloadBytes,
            route: effectiveRoute,
            ...response.usage === undefined ? {} : { usage: response.usage },
          },
        )
      }

      const effectiveReq = response.effectiveRequest
        ? { ...prepared.request, ...response.effectiveRequest }
        : prepared.request
      const resolvedMaxTokens = effectiveReq.maxTokens ?? effectiveMaxOutputTokens
      const resolvedMaxTokensSource = effectiveReq.maxOutputTokensSource ?? effectiveMaxOutputTokensSource
      const packIds = pack.items.map(item => item.id)
      const isEdited = effectiveReq.edited === true
      // 未改稿路径直接取结构化 trim 结果（与 droppedEvidenceIds 同源），彻底杜绝工具结果内嵌伪造 `### [E5 ...]` 复活被裁证据；
      // 改稿路径因自由编辑无法结构化核对：降级隔离标签为 user_edited、重算包版本、并标 partial（unverified_edited_evidence）。
      let evidenceIds
      if (isEdited) {
        evidenceIds = sentEvidenceIds(effectiveReq.payloadText, packIds)
        meta.isolation = 'user_edited'
        meta.packVersion = `ev1-edited-${createHash('sha256').update(effectiveReq.payloadText, 'utf8').digest('hex').slice(0, 12)}`
        auditState.notePack(sessionId, { packVersion: meta.packVersion, isolation: meta.isolation })
      } else {
        const structured = Array.isArray(effectiveReq.deliveredEvidenceIds)
          ? effectiveReq.deliveredEvidenceIds
          : packIds.filter(id => !dropped.includes(id))
        const allowed = new Set(packIds)
        evidenceIds = [...new Set(structured.filter(id => allowed.has(id)))]
      }
      const effectiveDropped = packIds.filter(id => !evidenceIds.includes(id))
      meta.omitted = effectiveDropped.length
      auditState.notePack(sessionId, { evidenceIds, droppedEvidence: effectiveDropped })
      const parsed = parseAuditOpinion(response.text, {
        evidenceIds,
        maxBodyBytes: config.maxResponseBytes,
        template,
      })
      // P1-6: 结构化意见渲染为可读正文后同样严格受 maxResponseBytes 约束并做逐字节核算，
      // 防止合法大 JSON 绕过本地上限、输出超限且诊断误报 localDelivery='complete'。
      const renderedClipped = parsed.ok && parsed.structured
        ? clipAdvisorOutput(renderAuditOpinionText(parsed, { template }), config.maxResponseBytes)
        : undefined
      const effectiveParsed = renderedClipped !== undefined
        ? {
          ...parsed,
          clipped: parsed.clipped === true || renderedClipped.truncated === true,
          outputBytesBefore: renderedClipped.outputBytesBefore,
          bodyBytesAfterClip: renderedClipped.bodyBytesAfterClip,
          markerBytes: renderedClipped.markerBytes,
          outputBytesAfter: renderedClipped.outputBytesAfter,
          maxBodyBytes: renderedClipped.maxBodyBytes,
        }
        : parsed
      const partialSet = new Set(effectiveParsed.partialReasons ?? [])
      if (isEdited) partialSet.add('unverified_edited_evidence')
      if (response.truncated === true) partialSet.add(response.truncationReason ?? 'max_tokens')
      if (response.incompleteOutput === true && OUTPUT_INCOMPLETE_REASONS.includes(response.outputIncompleteReason)) {
        partialSet.add(response.outputIncompleteReason)
      }
      if (effectiveParsed.clipped === true) partialSet.add('local_clip')
      if (effectiveReq.payloadTruncated === true) partialSet.add('input_truncated')
      if (effectiveReq.imagesMissing === true) partialSet.add('images_missing')
      meta.partial = [...partialSet]
      inputTruncation = effectiveReq.inputTruncation
      outputTruncation = buildOutputTruncation(response, effectiveParsed, {
        maxOutputTokens: resolvedMaxTokens,
        maxOutputTokensSource: resolvedMaxTokensSource,
        maxResponseBytes: config.maxResponseBytes,
      })
      outputDiagnostics = buildOutputDiagnostics({
        provider: effectiveProvider,
        response,
        parsed: effectiveParsed,
        partialReasons: meta.partial,
        maxOutputTokens: resolvedMaxTokens,
        maxOutputTokensSource: resolvedMaxTokensSource,
        maxResponseBytes: config.maxResponseBytes,
        hostVisibility: (!effectiveParsed.ok || effectiveParsed.status === 'insufficient' || effectiveParsed.status === 'unstructured') ? 'not_delivered' : 'unknown',
      })
      coverage = effectiveReq.coverage

      if (!effectiveParsed.ok) {
        const emptyHint = effectiveParsed.reason === 'empty_output'
          ? formatEmptyOutputFailureText(response, response.usage)
          : undefined
        if (response.reasoningObserved === true) {
          void writeDiag('audit:invalid', {
            sessionId,
            turn,
            route: effectiveRoute,
            reason: effectiveParsed.reason,
            reasoningObserved: true,
            ...(Number.isInteger(response.reasoningChars) && response.reasoningChars > 0 ? { reasoningChars: response.reasoningChars } : {}),
            ...(response.unclosedThinking === true ? { unclosedThinking: true } : {}),
            durationMs,
          })
        }
        return finish(
          'invalid_output',
          emptyHint ?? `the advisor output did not satisfy the ${AUDIT_PROTOCOL} contract (${effectiveParsed.reason ?? 'unknown'}), so no independent opinion was obtained.`,
          {
            status: 'invalid_output',
            failureKind: 'unparsable_output',
            durationMs,
            payloadBytes,
            route: effectiveRoute,
            ...response.usage === undefined ? {} : { usage: response.usage },
          },
        )
      }

      // 证据不足 / 未结构化：保留可读原意，但**不交付给主模型**，也不算完成的复核。
      if (effectiveParsed.status === 'insufficient' || effectiveParsed.status === 'unstructured') {
        const text = effectiveParsed.status === 'insufficient'
          ? (renderedClipped?.text ?? renderAuditOpinionText(effectiveParsed, { template }))
          : effectiveParsed.text
        const partialNote = meta.partial.length > 0 ? ` (partial: ${meta.partial.join(', ')})` : ''
        const lead = effectiveParsed.status === 'insufficient'
          ? `The advisor reported that the evidence pack is insufficient for a judgment${partialNote}, so this audit is not complete and nothing was handed to the main model.`
          : `The advisor output did not follow the audit contract${partialNote}, so this audit is not complete and nothing was handed to the main model. The text below is kept as written; it was not checked item by item.`
        return finish(effectiveParsed.status === 'insufficient' ? 'insufficient_evidence' : 'unstructured_output', `${lead}\n\n${text}`, {
          status: 'ok',
          kind: effectiveParsed.status === 'insufficient' ? 'insufficient_evidence' : 'unstructured_output',
          durationMs,
          payloadBytes,
          route: effectiveRoute,
          advice: text,
          ...response.usage === undefined ? {} : { usage: response.usage },
        })
      }

      // ---- 交付准备：真正提交成功之后才标 delivered，避免交回失败或作废时残留风险条目 ----
      const opinionText = renderedClipped?.text ?? renderAuditOpinionText(effectiveParsed, { template })
      const riskIds = effectiveParsed.risks.map(risk => risk.id)
      meta.risks = riskIds.length
      meta.unresolved = riskIds.length
      const decisionId = runtime.reserveDecisionId?.() ?? ''

      const omissions = []
      const excluded = pack.excluded
      if (excluded.mainReplies > 0) omissions.push(`${excluded.mainReplies} main-model replies`)
      if (excluded.toolArguments > 0) omissions.push(`${excluded.toolArguments} tool-call argument sets`)
      if (excluded.priorAdvice > 0) omissions.push(`${excluded.priorAdvice} earlier advisor opinions`)
      if (excluded.earlierUser > 0) omissions.push(`${excluded.earlierUser} earlier human messages`)
      if (excluded.earlierToolResults > 0) omissions.push(`${excluded.earlierToolResults} earlier tool results`)
      if (excluded.tierToolResults > 0) omissions.push(`${excluded.tierToolResults} tool results dropped by the summary privacy tier`)
      if (excluded.images > 0) omissions.push(`${excluded.images} images`)
      const omissionLines = []
      if (omissions.length > 0) omissionLines.push(`Not in the pack: ${omissions.join(', ')}.`)
      if (effectiveDropped.length > 0) omissionLines.push(`Cut off by the context window after selection: ${effectiveDropped.join(', ')}.`)
      if (isEdited) {
        omissionLines.push(`Package was edited by the user before sending (pack version: ${meta.packVersion}); blind isolation is downgraded to user_edited and evidence coverage is unverified.`)
      }
      omissionLines.push(`Isolation: ${meta.isolation}. Model lineage between the two routes is unverified.`)

      const isPartialAudit = meta.partial.length > 0
      const partialBanner = isPartialAudit
        ? `[Partial audit: ${meta.partial.join(', ')}. Output or evidence was incomplete — do not treat this result as complete clearance.]`
        : ''
      const auditLabel = template !== 'general' ? `Independent audit [${template}]` : 'Independent audit'
      const headline = isPartialAudit
        ? (riskIds.length === 0
          ? `${auditLabel} (partial: ${meta.partial.join(', ')}): no risk item parsed, but this audit is incomplete and does not constitute clearance.`
          : `${auditLabel} (partial: ${meta.partial.join(', ')}): ${riskIds.length} item(s) to compare — ${effectiveParsed.risks[0].id} [${effectiveParsed.risks[0].severity}] ${firstLine(effectiveParsed.risks[0].consequence)}`)
        : (riskIds.length === 0
          ? `${auditLabel}: the advisor raised no risk item to compare.`
          : `${auditLabel}: ${riskIds.length} item(s) to compare — ${effectiveParsed.risks[0].id} [${effectiveParsed.risks[0].severity}] ${firstLine(effectiveParsed.risks[0].consequence)}`)
      const advice = [
        headline,
        ...(partialBanner !== '' ? [partialBanner] : []),
        '',
        opinionText,
        '',
        ...omissionLines,
      ].join('\n')

      const message = buildAuditMessage({
        advice,
        route: effectiveRoute,
        decisionId,
        unresolved: riskIds.length,
        template,
      })

      const beforeSubmit = check()
      if (beforeSubmit) {
        return finish(beforeSubmit.status === 'stale' ? 'superseded' : beforeSubmit.status, `the audit was voided before it was shown (${beforeSubmit.reason}).`, {
          status: beforeSubmit.status,
          durationMs,
          payloadBytes,
          route: effectiveRoute,
          ...response.usage === undefined ? {} : { usage: response.usage },
        })
      }

      const via = typeof agent.inject === 'function'
        ? 'inject'
        : typeof agent.steer === 'function' ? 'steer' : undefined
      /**
       * 意见拿到了却交不回主模型：用户必须看得到原文，且不能算已交付。
       * @param {string} deliveryReason 送达失败原因码。
       * @param {string} reason 面向用户的说明。
       */
      const handoffFailed = (deliveryReason, reason) => {
        if (decisionId !== '') {
          runtime.recordDelivery?.({ id: decisionId, sessionId, channel: 'audit', state: 'failed', reason: deliveryReason })
        }
        finish('handoff_failed', reason, {
          id: decisionId,
          status: 'handoff_failed',
          failureKind: 'unknown',
          durationMs,
          payloadBytes,
          route: effectiveRoute,
          advice,
          notice: buildAuditStatusMessage({
            route: effectiveRoute,
            kind: 'handoff_failed',
            text: `${reason}\n\n${advice}`,
          }),
          ...response.usage === undefined ? {} : { usage: response.usage },
        })
      }
      if (via === undefined) {
        handoffFailed('no_inject_api', 'The audit produced an opinion but the runtime could not hand it to the main model (no inject entry point), so no comparison ran and every item stays unresolved.')
        return
      }
      try {
        if (via === 'inject') agent.inject(message)
        else agent.steer(message)
      } catch (error) {
        ctx.logger?.warn?.('consult-advisor: 独立复核意见交回主模型失败：%s', String(error))
        handoffFailed('inject_failed', 'The audit produced an opinion but the runtime could not hand it to the main model, so no comparison ran and every item stays unresolved.')
        return
      }

      // 已提交：现在才标 delivered 并记送达。
      auditState.deliver(sessionId, {
        opinion: parsed.opinion,
        riskIds,
        evidenceIds,
        route: effectiveRoute,
        decisionId,
      })
      runtime.recordAdvisorCall?.(sessionId, {
        id: decisionId,
        channel: 'audit',
        status: 'ok',
        auditOutcome: 'delivered',
        route: effectiveRoute,
        durationMs,
        payloadBytes,
        advice,
        turn,
        audit: { ...meta, terminal: 'delivered' },
        inputTruncation,
        outputTruncation,
        ...(outputDiagnostics === undefined ? {} : { outputDiagnostics }),
        coverage,
        ...response.usage === undefined ? {} : { usage: response.usage },
      })
      if (decisionId !== '') {
        runtime.recordDelivery?.({ id: decisionId, sessionId, channel: 'audit', state: 'committed' })
      }
      void writeDiag('audit:delivered', {
        sessionId,
        turn,
        route: effectiveRoute,
        via,
        packVersion: pack.version,
        risks: riskIds.length,
        partial: meta.partial,
        durationMs,
      })
    } catch (error) {
      ctx.logger?.warn?.('consult-advisor: 独立复核失败（已忽略）：%s', String(error?.message ?? error))
      try {
        finish('advisor_failed', failureText('unknown'), {
          status: 'provider_error',
          failureKind: 'unknown',
          dispatched,
          countFailureStat: !dispatched,
        })
      } catch {
        // 记账本身失败时不再二次抛错。
      }
    } finally {
      runtime.settleDispatches?.(reservations)
      guard?.dispose()
      if (inFlightAcquired) inFlight.delete(inFlightKey)
    }
  }
}

/**
 * 构造 `session/event` 观察器：认领人工请求、收集处置回执、回合结束收口。
 *
 * @param {{auditState: object, insights?: object}} deps 依赖集合。
 * @returns {(session: object, event: object) => void} 观察器。
 */
export function createAuditObserver(deps) {
  const { auditState, insights } = deps

  return function observe(session, event) {
    const sessionId = session?.id
    if (typeof sessionId !== 'string' || sessionId === '') return
    const type = event?.type

    if (type === 'user/message') {
      if (event.data?.source?.kind !== 'user') return
      const outcome = auditState.onHumanMessage(sessionId, event.data?.id)
      if (outcome.superseded) {
        // 用户改题：待发的作废、已发的晚回作废；这条状态必须让用户看见。
        const status = auditState.statusOf(sessionId)
        const tail = status.riskCount > 0
          ? ` ${status.unresolved} of ${status.riskCount} audit item(s) were never addressed.`
          : ''
        appendNotice(session, buildAuditStatusMessage({
          kind: 'superseded',
          text: `A new human message arrived before the audit for the previous turn finished, so that audit is void and nothing from it was used.${tail}`,
        }))
      }
      return
    }

    if (type === 'assistant/message') {
      const record = auditState.awaitingDisposition(sessionId)
      if (record === undefined) return
      const disposition = parseMainDisposition(textOf(event.data?.message?.content), {
        riskIds: record.riskIds,
        ...(Array.isArray(record.evidenceIds) && record.evidenceIds.length > 0 ? { evidenceIds: record.evidenceIds } : {}),
      })
      if (disposition.receipts.length > 0 || disposition.invalid.length > 0) {
        auditState.noteReceipts(sessionId, disposition.receipts, disposition.invalid)
      }
      return
    }

    if (type === 'turn/end') {
      const closed = auditState.onTurnEnd(sessionId)
      if (closed.interrupted !== undefined) {
        appendNotice(session, buildAuditStatusMessage({
          kind: 'interrupted',
          text: 'The turn ended before the audit was dispatched, so no independent opinion was obtained.',
        }))
        return
      }
      const record = closed.delivered
      if (record === undefined) return
      const receipts = Array.isArray(record.receipts) ? record.receipts : []
      const riskIds = Array.isArray(record.riskIds) ? record.riskIds : []
      const invalid = Array.isArray(record.invalidReceipts) ? record.invalidReceipts : []
      const missing = riskIds.filter(id => !receipts.some(receipt => receipt?.id === id))
      const openDisagreements = receipts.filter(r => r?.action === 'maintain' || r?.action === 'defer').length
      appendNotice(session, buildAuditDispositionMessage({
        route: record.route,
        text: renderDispositionText({ receipts, missing, invalid }),
        unresolved: missing.length,
        disagreed: openDisagreements,
      }))
      insights?.recordAuditDisposition?.({
        id: record.decisionId,
        sessionId,
        receipts,
        missing,
      })
      auditState.finish(
        sessionId,
        missing.length === 0 ? 'resolved' : 'unresolved',
        missing.length === 0
          ? (openDisagreements > 0
            ? `all audit items responded (${openDisagreements} open disagreement(s) remain)`
            : 'all audit items responded with valid receipts')
          : `${missing.length} item(s) lack a valid disposition receipt`,
      )
      void writeDiag('audit:disposition', {
        sessionId,
        receipts: receipts.length,
        missing: missing.length,
        openDisagreements,
      })
    }
  }
}
