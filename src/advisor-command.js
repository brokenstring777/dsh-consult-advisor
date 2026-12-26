/**
 * `/advisor` 斜杠命令（对齐 MiniMax Code）。
 *
 * 顾问按对话自决，`/advisor on|off` 只作用于当前对话，不写全局配置：
 *   - 没有参数：只读报告当前对话状态
 *   - `on`：本对话已选顾问模型时开启；未选模型只提示先选模型
 *   - `off`：只关闭本对话
 *   - `status`：只读查看
 *   - `test`：发一条极短探活请求，验证当前顾问模型能否正常应答
 *   - `models`：列出当前宿主支持的 provider / model 清单（手机端没有原生选择器时的入口）
 *   - `<provider>/<model>` 或 `<model>`：给本会话指定顾问模型
 *   - `reset`：清掉本对话全部选择，回到默认关闭/默认会诊策略
 *   - `audit`：给**下一条人工消息**登记一次独立复核（只登记，不派发、不改全局开关）
 *   - `audit off|cancel|revoke|clear`：撤销登记
 *   - `audit status|show`：只读查看登记与本轮进展
 *   - `ask <provider>/<model> [--effort <level>] <focus>`：用临时路由发起一次只读会诊（不改本对话与全局状态）
 *
 * 所有写操作只写当前对话覆盖；全局配置不再作为默认顾问或硬刹车。
 */

import { normalizeAuditTemplate } from './audit-protocol.js'
import {
  resolveEffectiveMaxOutputTokensWithMeta,
  resolveEffectiveReasoningEffort,
  resolveRouteCapacity,
} from './context-budget.js'
import { REASONING_EFFORT_LEVELS } from './config.js'
import { renderCatalogLines } from './dsh-go/model-catalog.js'
import {
  classifyFailure,
  formatFailureText,
  sanitizeFailureCode,
} from './failure.js'
import {
  buildSessionScopeSnapshotMarker,
  parseRouteText,
  parseSessionScopeCommand,
  SESSION_SCOPE_MIGRATION_MARKER,
} from './session-scope.js'

/** 命令名（不含斜杠）。 */
export const COMMAND_NAME = 'advisor'

/** 命令描述。 */
const DESCRIPTION = '查看或开关本对话顾问、切换模型、连通测活、标记独立复核或临时会诊。'

const INPUT_HINT = 'status | diag | on | off | test | models | audit | ask | help'

const HELP_TEXT = [
  '顾问命令速查：',
  '  /advisor [status] 查看状态 · /advisor diag 查看详细诊断',
  '  /advisor on | off 开启或关闭本对话顾问',
  '  /advisor <provider>/<model> 选择本对话顾问模型',
  '  /advisor test | models 连通测活 / 查看宿主可用模型',
  '  /advisor audit [general|security|architecture|release|off|status] 标记或查看独立复核',
  '  /advisor ask <provider>/<model> [--effort <level>] <focus> 发起一次临时会诊',
  '  /advisor reset 重置本对话顾问设置为默认',
].join('\n')

const STRATEGY_LABELS = Object.freeze({
  minimax: '节点把关',
  breakthrough: '疑难会诊',
  proactive: '定时巡检',
})

const AUDIT_TEMPLATE_LABELS = Object.freeze({
  general: '通用',
  security: '安全',
  architecture: '架构',
  release: '发布',
})

function normalizeLockedReasoningEffort(value) {
  if (typeof value !== 'string') return undefined
  const lower = value.trim().toLowerCase()
  const normalized = lower === 'none' ? 'off' : lower
  return REASONING_EFFORT_LEVELS.includes(normalized) ? normalized : undefined
}

/**
 * 切换顾问模型时检查旧思考档位是否仍被新模型声明支持。
 * 仅在拿到明确能力声明（非空 reasoning.efforts 或明确不支持思考）且不兼容时返回清除补丁。
 */
async function incompatibleModelEffortPatch(io, provider, model, currentEffort) {
  if (typeof currentEffort !== 'string' || currentEffort.trim() === '' || typeof io.readModelInfo !== 'function') return undefined
  let info
  try {
    info = await Promise.resolve(io.readModelInfo(provider, model))
  } catch {
    return undefined
  }
  if (info === null || typeof info !== 'object') return undefined
  const efforts = Array.isArray(info.reasoning?.efforts)
    ? [...new Set(info.reasoning.efforts.map(entry => {
      const raw = typeof entry === 'string' ? entry : (entry !== null && typeof entry === 'object' ? entry.id : '')
      const lower = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
      return lower === 'none' ? 'off' : lower
    }).filter(Boolean))]
    : []
  const explicitlyUnsupported = info.reasoning === false
    || info.supportsThinking === false
    || info.thinking === false
    || info.reasoningExplicitlyUnsupported === true
  if (efforts.length === 0 && !explicitlyUnsupported) return undefined
  const currentLower = currentEffort.trim().toLowerCase()
  const normalizedCurrent = currentLower === 'none' ? 'off' : currentLower
  const supported = efforts.length > 0
    ? efforts.includes(normalizedCurrent)
    : normalizedCurrent === 'off'
  return supported ? undefined : { reasoningEffort: undefined }
}

function encodeSessionScopeSnapshot(snapshot) {
  try {
    return buildSessionScopeSnapshotMarker(snapshot)
  } catch {
    return ''
  }
}

function parseAskCommand(text) {
  const match = /^ask(?:[\t\r\n ]+([\s\S]*))?$/i.exec(text)
  if (!match) return null
  const afterAsk = (match[1] ?? '').trim()
  if (afterAsk === '') {
    return {
      action: 'ask-bad',
      error: '缺少 <provider>/<model> 与会诊焦点',
    }
  }
  const routeMatch = /^(\S+)(?:[\t\r\n ]+([\s\S]*))?$/.exec(afterAsk)
  const rawRoute = routeMatch ? routeMatch[1] : ''
  const route = parseRouteText(rawRoute)
  if (route === undefined) {
    return {
      action: 'ask-bad',
      error: `路由无效 "${rawRoute}"（应为 provider/model，不含尖括号或空格）`,
    }
  }
  const afterRoute = (routeMatch?.[2] ?? '').trim()
  if (afterRoute === '') {
    return {
      action: 'ask-bad',
      error: '缺少会诊焦点文本',
    }
  }
  const optMatch = /^(\S+)(?:[\t\r\n ]+([\s\S]*))?$/.exec(afterRoute)
  const firstToken = optMatch ? optMatch[1] : ''
  const firstLower = firstToken.toLowerCase()
  if (firstLower === '--effort' || firstLower === '-e') {
    const afterFlag = (optMatch?.[2] ?? '').trim()
    if (afterFlag === '') {
      return {
        action: 'ask-bad',
        error: `缺少 ${firstToken} 的取值（可选：${REASONING_EFFORT_LEVELS.join(', ')}）`,
      }
    }
    const levelMatch = /^(\S+)(?:[\t\r\n ]+([\s\S]*))?$/.exec(afterFlag)
    const rawLevel = levelMatch ? levelMatch[1] : ''
    const normalized = normalizeLockedReasoningEffort(rawLevel)
    if (normalized === undefined) {
      return {
        action: 'ask-bad',
        error: `思考深度无效 "${rawLevel}"（可选：${REASONING_EFFORT_LEVELS.join(', ')}）`,
      }
    }
    const focus = (levelMatch?.[2] ?? '').trim()
    if (focus === '') {
      return {
        action: 'ask-bad',
        error: '缺少会诊焦点文本',
      }
    }
    return {
      action: 'ask',
      provider: route.provider,
      model: route.model,
      reasoningEffort: normalized,
      focus,
    }
  }
  if (firstLower.startsWith('--effort=') || firstLower.startsWith('-e=')) {
    const eqIdx = firstToken.indexOf('=')
    const rawLevel = firstToken.slice(eqIdx + 1)
    if (rawLevel === '') {
      return {
        action: 'ask-bad',
        error: `缺少 ${firstToken.slice(0, eqIdx)} 的取值（可选：${REASONING_EFFORT_LEVELS.join(', ')}）`,
      }
    }
    const normalized = normalizeLockedReasoningEffort(rawLevel)
    if (normalized === undefined) {
      return {
        action: 'ask-bad',
        error: `思考深度无效 "${rawLevel}"（可选：${REASONING_EFFORT_LEVELS.join(', ')}）`,
      }
    }
    const focus = (optMatch?.[2] ?? '').trim()
    if (focus === '') {
      return {
        action: 'ask-bad',
        error: '缺少会诊焦点文本',
      }
    }
    return {
      action: 'ask',
      provider: route.provider,
      model: route.model,
      reasoningEffort: normalized,
      focus,
    }
  }
  return {
    action: 'ask',
    provider: route.provider,
    model: route.model,
    focus: afterRoute,
  }
}

function parseAuditCommand(text) {
  const parts = text.split(/\s+/)
  if ((parts[0] ?? '').toLowerCase() !== 'audit') return null
  if (parts.length === 1) return { action: 'audit', template: 'general' }
  const second = (parts[1] ?? '').toLowerCase()
  if (parts.length === 2) {
    if (second === 'on' || second === 'mark') return { action: 'audit', template: 'general' }
    if (second === 'off' || second === 'cancel' || second === 'revoke' || second === 'clear') {
      return { action: 'audit-revoke' }
    }
    if (second === 'status' || second === 'show') return { action: 'audit-status' }
    const template = normalizeAuditTemplate(second)
    if (template !== undefined) return { action: 'audit', template }
    return { action: 'bad', text }
  }
  if (parts.length === 3 && (second === 'on' || second === 'mark')) {
    const template = normalizeAuditTemplate(parts[2])
    if (template !== undefined) return { action: 'audit', template }
  }
  return { action: 'bad', text }
}

/**
 * 解析 `/advisor` 的参数。
 * @param {string} rawInput 命令后的原文（含分隔空白）。
 * @returns {{action: 'status'|'on'|'off'|'reset'|'set'|'test'|'models'|'ask'|'ask-bad'|'audit'|'audit-revoke'|'audit-status'|'session'|'bad', provider?: string, model?: string, reasoningEffort?: string, focus?: string, template?: string, error?: string, session?: object, text?: string}} 解析结果。
 */
export function parseAdvisorCommand(rawInput) {
  const text = typeof rawInput === 'string' ? rawInput.trim() : ''
  if (text === '') return { action: 'status' }
  const lower = text.toLowerCase()
  if (lower === 'help' || lower === '-h' || lower === '--help') return { action: 'help' }
  if (lower === 'diag' || lower === 'status --verbose' || lower === 'status -v'
    || lower === 'show --verbose' || lower === 'show -v') {
    return { action: 'status', verbose: true }
  }
  if (lower === 'session status --verbose' || lower === 'session status -v'
    || lower === 'session show --verbose' || lower === 'session show -v') {
    return { action: 'session', session: { kind: 'status', verbose: true } }
  }
  const sessionParsed = parseSessionScopeCommand(text)
  if (sessionParsed !== null) return { action: 'session', session: sessionParsed }
  const askParsed = parseAskCommand(text)
  if (askParsed !== null) return askParsed
  // 独立复核（显式标记）：只登记、不派发、不改全局开关。
  const auditParsed = parseAuditCommand(text)
  if (auditParsed !== null) return auditParsed
  if (lower === 'on' || lower === 'enable' || lower === 'true') return { action: 'on' }
  if (lower === 'off' || lower === 'disable' || lower === 'false' || lower === 'none') return { action: 'off' }
  if (lower === 'status' || lower === 'show') return { action: 'status' }
  if (lower === 'test' || lower === 'ping' || lower === 'check') return { action: 'test' }
  if (lower === 'models' || lower === 'list' || lower === 'catalog') return { action: 'models' }
  if (lower === 'reset' || lower === 'default') return { action: 'reset' }
  // 仅接受完整 provider/model 形式，与会话投影严格同源；裸模型名一律拒绝，避免内存与投影分叉。
  const route = parseRouteText(text)
  if (route !== undefined) return { action: 'set', provider: route.provider, model: route.model }
  return { action: 'bad', text }
}

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return ''
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`
}

function strategyLabel(strategy, options = {}) {
  const name = typeof strategy === 'string' && strategy !== '' ? strategy : 'breakthrough'
  const label = STRATEGY_LABELS[name] ?? STRATEGY_LABELS.breakthrough
  if (options.withSteps !== true || name !== 'proactive') return label
  const steps = Number.isSafeInteger(options.reviewEverySteps) && options.reviewEverySteps > 0
    ? options.reviewEverySteps
    : 10
  return `${label}（每 ${steps} 步）`
}

function auditTemplateLabel(template) {
  const normalized = normalizeAuditTemplate(template)
  return normalized === undefined ? '通用' : (AUDIT_TEMPLATE_LABELS[normalized] ?? normalized)
}

function auditTerminalLabel(terminal) {
  const map = {
    delivered: '已送达',
    superseded: '已被新消息取代',
    confirmation_timeout: '确认超时，未发送',
    not_confirmed: '未获确认，未发送',
    blocked_content: '内容被拦截，未发送',
    cancelled: '已取消',
    revoked: '已撤销',
    failed: '执行失败',
    dispatch_failed: '派发失败',
    policy_off: '策略关闭，未执行',
    resolved: '已处理完毕',
  }
  if (typeof terminal !== 'string' || terminal === '') return '已结束'
  return map[terminal] ?? `已结束（${terminal}）`
}

function compactAuditLine(audit) {
  const state = audit && typeof audit.state === 'string' ? audit.state : 'none'
  const label = auditTemplateLabel(audit?.template)
  if (state === 'pending') return `已标记（${label}），将在下一条消息收尾触发`
  if (state === 'armed') return `已登记（${label}），将在本轮收尾时触发`
  if (state === 'in_flight') return '本轮执行中'
  if (state === 'delivered') {
    const riskCount = Number.isFinite(audit?.riskCount) ? audit.riskCount : 0
    const unresolved = Number.isFinite(audit?.unresolved) ? audit.unresolved : 0
    return `待主模型回应（未决 ${unresolved}/${riskCount}）`
  }
  if (state === 'expired') return '标记已过期，未发送任何内容'
  if (state === 'closed') {
    const unresolved = Number.isFinite(audit?.unresolved) && audit.unresolved > 0 ? `（未决 ${audit.unresolved} 项）` : ''
    return `${auditTerminalLabel(audit?.terminal)}${unresolved}`
  }
  return '无待处理的标记'
}

function compactStatsLine(stats) {
  const total = stats.totalCalls
  const ok = Number.isFinite(stats.okCalls) ? stats.okCalls : 0
  const failed = Number.isFinite(stats.failedCalls) ? stats.failedCalls : 0
  const parts = [`成功 ${ok} / 失败 ${failed}`]
  if (typeof stats.totalDurationMs === 'number' && Number.isFinite(stats.totalDurationMs)) {
    parts.push(`均值 ${formatDuration(stats.totalDurationMs / total)}`)
  }
  if (stats.hasUsage) {
    const input = Number.isFinite(stats.inputTokens) ? stats.inputTokens : 0
    const output = Number.isFinite(stats.outputTokens) ? stats.outputTokens : 0
    parts.push(`用量 ${input} 入 / ${output} 出`)
  } else if (Number.isFinite(stats.usageUnknownCalls) && stats.usageUnknownCalls > 0) {
    parts.push('用量未上报')
  }
  return `本对话统计：共 ${total} 次（${parts.join(' · ')}）`
}

/**
 * 渲染当前状态。默认输出紧凑中文视图（正常健康态 3 行左右）；
 * `options.verbose === true` 时输出完整分节中文诊断信息。
 * @param {{enabled: boolean, provider: string, model: string, stats?: object}} state 当前状态。
 * @param {boolean} [isDefault] 路由是否完全来自全局配置。
 * @param {{verbose?: boolean}} [options] 渲染选项。
 * @returns {string} 供 UI 显示的文本。
 */
export function renderAdvisorStatus(state, isDefault = true, options = {}) {
  const verbose = options?.verbose === true
  const provider = typeof state.provider === 'string' ? state.provider.trim() : ''
  const model = typeof state.model === 'string' ? state.model.trim() : ''
  const modelMissing = provider === '' || model === ''
  const routeText = modelMissing ? '' : `${provider}/${model}`
  const strategyName = typeof state.strategy === 'string' && state.strategy !== '' ? state.strategy : 'breakthrough'
  const proactiveSweep = strategyName === 'proactive'
  const finalReviewOn = state.finalReview === true
  const effortDisplay = normalizeLockedReasoningEffort(state.reasoningEffort) ?? '默认'

  // 路由冲突警告：provider+model 同时非空时优先生效，route 只是遗留/冗余字段。
  const cfgRoute = typeof state.route === 'string' ? state.route.trim() : ''
  const routeConflict = cfgRoute !== '' && !modelMissing && cfgRoute !== routeText

  let budgetMeta
  const routeCapacity = typeof state.modelContextWindow === 'number' && Number.isSafeInteger(state.modelContextWindow) && state.modelContextWindow > 0
    ? { contextWindow: state.modelContextWindow, windowSource: 'config' }
    : undefined
  if (typeof state.maxOutputTokens === 'number' && Number.isSafeInteger(state.maxOutputTokens) && state.maxOutputTokens > 0) {
    budgetMeta = resolveEffectiveMaxOutputTokensWithMeta({
      config: {
        maxOutputTokens: state.maxOutputTokens,
        maxOutputTokensExplicit: state.maxOutputTokensExplicit === true,
        reasoningEffort: state.reasoningEffort,
      },
      routeCapacity,
      reasoningEffort: state.reasoningEffort,
      channel: 'tool',
    })
  }
  const legacyPersistedCap = budgetMeta !== undefined
    && budgetMeta.explicit === true
    && budgetMeta.source === 'legacy_persisted_2048'

  const audit = state.auditStatus
  const auditRegistrationState = audit && typeof audit.state === 'string' && audit.state !== '' ? audit.state : 'none'

  if (!verbose) {
    const lines = []
    if (modelMissing) {
      lines.push('顾问：已关闭（本对话）· 未选择模型')
    } else if (state.enabled !== true) {
      const explicitInConversation = state.sessionSources && typeof state.sessionSources === 'object'
        ? state.sessionSources.route === 'session'
        : isDefault === false
      lines.push(`顾问：已关闭（本对话）· ${routeText}（${explicitInConversation ? '本对话' : '沿用上次'}）`)
    } else {
      lines.push(`顾问：已开启（本对话）· ${routeText}`)
    }

    const configParts = [
      `模式：${strategyLabel(strategyName, { withSteps: true, reviewEverySteps: state.reviewEverySteps })}`,
      `思考深度：${effortDisplay}`,
      `收尾复核：${finalReviewOn ? '开' : '关'}`,
    ]
    if (state.privacyTier === 'summary') configParts.push('隐私：仅对话文本')
    if (state.confirmBeforeSend === true) configParts.push('发前确认：开')
    if (state.scope === 'selected') {
      const count = Array.isArray(state.mainModels) ? state.mainModels.length : 0
      configParts.push(`主模型范围：指定 ${count} 个`)
    }
    lines.push(configParts.join(' · '))

    if (routeConflict) {
      lines.push(`注意：旧字段 route="${cfgRoute}" 已忽略，当前生效模型为 ${routeText}`)
    }
    if (audit && auditRegistrationState !== 'none') {
      lines.push(`独立复核：${compactAuditLine(audit)}`)
    }
    const stats = state.stats
    if (stats && typeof stats.totalCalls === 'number' && stats.totalCalls > 0) {
      lines.push(compactStatsLine(stats))
    }
    const rt = state.runtimeStatus
    if (stats?.budget?.exceeded === true) {
      const reason = stats.budget.reason ? `（${stats.budget.reason}）` : ''
      lines.push(`预算已熔断${reason}，请调整预算上限后再试。`)
    }
    if (rt?.declined === true) {
      lines.push('自动通道已暂停（你已拒绝本任务），需要时发送 /advisor on 重新开启。')
    }
    if (legacyPersistedCap) {
      lines.push(`注意：检测到遗留输出上限 ${budgetMeta.maxTokens}（legacy_persisted_2048），请在设置中移除 maxOutputTokens 以改用模型默认。`)
    }

    if (modelMissing) {
      lines.push('提示：发送 /advisor <provider>/<model> 选模型，再发送 /advisor on 开启；发送 /advisor help 查看命令。')
    } else if (state.enabled !== true) {
      lines.push('提示：发送 /advisor on 开启本对话顾问；发送 /advisor diag 查看详细诊断。')
    } else {
      lines.push('提示：发送 /advisor diag 查看详细诊断，/advisor help 查看全部命令。')
    }
    return lines.join('\n')
  }

  const lines = []
  if (modelMissing) {
    lines.push('顾问：已关闭（本对话）· 未选择模型')
  } else if (state.enabled !== true) {
    const explicitInConversation = state.sessionSources && typeof state.sessionSources === 'object'
      ? state.sessionSources.route === 'session'
      : isDefault === false
    lines.push(`顾问：已关闭（本对话）· ${routeText}（${explicitInConversation ? '本对话' : '沿用上次'}）`)
  } else {
    lines.push(`顾问：已开启（本对话）· ${routeText}`)
  }

  // 触发组合可见性：策略、收尾复核、定时巡检与近期提醒响应一目了然。
  const triggerParts = [
    `strategy=${strategyName}`,
    `finalReview=${finalReviewOn ? 'on' : 'off'}`,
    `proactive=${proactiveSweep ? 'on' : 'off'}`,
    `stuckNudge=${strategyName === 'breakthrough' ? 'on' : 'off'}`,
  ]
  lines.push(`触发组合：${triggerParts.join(' · ')}`)
  if (state.sessionSources && typeof state.sessionSources === 'object') {
    const sources = state.sessionSources
    const enabledDesc = `${state.enabled && !modelMissing ? 'on' : 'off'} (${sources.enabled})`
    const effortDesc = typeof state.reasoningEffort === 'string' && state.reasoningEffort !== '' ? state.reasoningEffort : 'adapter default'
    const finalReviewDesc = `${finalReviewOn ? 'on' : 'off'} (${sources.finalReview ?? 'default'})`
    lines.push(`会话覆盖：enabled=${enabledDesc} · strategy=${strategyName} (${sources.strategy}) · model=${routeText || 'unset'} (${sources.route}) · effort=${effortDesc} (${sources.reasoningEffort ?? 'default'}) · finalReview=${finalReviewDesc}`)
  }
  if (routeConflict) {
    lines.push(`注意：旧字段 route="${cfgRoute}" 已忽略，当前生效模型为 ${routeText}`)
  }
  if (strategyName === 'breakthrough' && !finalReviewOn) {
    lines.push('注意：当前为疑难会诊模式且本对话未开启收尾复核；需要自动收尾复核请发送 /advisor session finalReview on，或切换到定时巡检模式。')
  }

  // 显式独立复核（audit）只读提示：无登记时也显示可用性与用法；不登记、不派发、不改配置。
  const auditPolicy = state.auditPolicy === 'off' ? 'off' : 'explicit'
  const auditFamily = state.auditFamilyPolicy === 'require_verified_different' ? 'require_verified_different' : 'prefer_different'
  const auditRoute = routeText || 'unset'
  let auditAvailability = '可用'
  let auditDetail = ''
  if (state.enabled !== true) {
    auditAvailability = '不可用'
    auditDetail = '顾问未开启'
  } else if (auditPolicy === 'off') {
    auditAvailability = '不可用'
    auditDetail = 'auditPolicy=off'
  } else if (auditRoute === 'unset') {
    auditAvailability = '不可用'
    auditDetail = '未配置顾问模型'
  } else if (auditFamily === 'require_verified_different') {
    auditAvailability = '受阻'
    auditDetail = 'require_verified_different 在当前宿主无法核验，派发会以 family_unverified 被拒绝'
  }
  const auditActive = auditRegistrationState === 'pending'
    || auditRegistrationState === 'armed'
    || auditRegistrationState === 'in_flight'
    || auditRegistrationState === 'delivered'
  const auditTemplate = auditActive && typeof audit?.template === 'string' && audit.template !== '' && audit.template !== 'general'
    ? audit.template
    : ''
  const auditRegistration = auditRegistrationState === 'none'
    ? 'none'
    : (auditRegistrationState === 'closed' && audit.terminal ? `closed(${audit.terminal})` : auditRegistrationState)
  const auditTemplatePart = auditTemplate !== '' ? ` · template=${auditTemplate}` : ''
  lines.push(`独立复核：${auditAvailability}${auditDetail !== '' ? `（${auditDetail}）` : ''} · auditPolicy=${auditPolicy} · 路由=${auditRoute} · lineage=${auditFamily} · 用法：/advisor audit 标记下一条消息 · 登记=${auditRegistration}${auditTemplatePart}`)
  if (state.recentTurnNudges && typeof state.recentTurnNudges === 'object') {
    const r = state.recentTurnNudges
    const windowSize = Number.isSafeInteger(r.windowSize) ? r.windowSize : 20
    lines.push(`近 ${windowSize} 轮提醒（已记录 ${r.turns ?? 0} 轮）：已注入 ${r.nudgeInjected ?? 0} · 已跟随 ${r.nudgeFollowed ?? 0} · 成功 ${r.nudgeSucceeded ?? 0} · 会诊调用 ${r.calls ?? 0}`)
  } else {
    lines.push('近轮提醒：当前宿主未提供统计')
  }

  const effectiveParts = []
  if (typeof state.strategy === 'string' && state.strategy !== '') {
    effectiveParts.push(`strategy=${state.strategy}`)
  }
  if (typeof state.contextMode === 'string' && state.contextMode !== '') {
    const effectiveContext = state.contextModeExplicit === true
      ? state.contextMode
      : (state.strategy === 'breakthrough' ? 'compact' : state.contextMode)
    effectiveParts.push(`context=${effectiveContext}`)
  }
  if (typeof state.privacyTier === 'string' && state.privacyTier !== '') {
    effectiveParts.push(`privacy=${state.privacyTier}`)
  }
  if (typeof state.confirmBeforeSend === 'boolean') {
    effectiveParts.push(`confirm=${state.confirmBeforeSend ? 'on' : 'off'}`)
  }
  if (typeof state.finalReview === 'boolean') {
    const fallbackNote = state.strategy === 'proactive' && !state.finalReview && state.finalReviewProactiveFallback === true
      ? '+early-stop-fallback'
      : ''
    effectiveParts.push(`finalReview=${state.finalReview ? 'on' : 'off'}${fallbackNote}`)
  }
  if (typeof state.auditPolicy === 'string' && state.auditPolicy !== '') {
    effectiveParts.push(`audit=${state.auditPolicy}`)
  }
  if (state.strictPhaseContract === true) {
    effectiveParts.push('phaseContract=strict')
  }
  if (budgetMeta !== undefined) {
    const last = state.runtimeStatus?.lastOutputDispatch
    if (budgetMeta.explicit) {
      effectiveParts.push(`maxOut=${budgetMeta.maxTokens} (plugin sends explicit maxTokens; ${budgetMeta.source})`)
    } else {
      effectiveParts.push('maxOut=plugin-unset (model_default; plugin does not send maxTokens)')
    }
    if (last && (last.hostMaxTokens !== undefined || last.hostMaxTokensSource !== undefined)) {
      const hostValue = Number.isSafeInteger(last.hostMaxTokens) ? `${last.hostMaxTokens}` : 'not reported'
      effectiveParts.push(`hostMaxOut=${hostValue} (${last.hostMaxTokensSource ?? 'unknown'}; last dispatch)`)
    } else if (!budgetMeta.explicit) {
      effectiveParts.push('hostMaxOut=not reported yet (host prepareCall decides; check after first dispatch)')
    }
    if (last && Number.isSafeInteger(last.maxOutputTokens) && last.maxOutputTokens > 0
      && budgetMeta.explicit && last.maxOutputTokens !== budgetMeta.maxTokens) {
      effectiveParts.push(`lastMaxOut=${last.maxOutputTokens} (${last.maxOutputTokensSource ?? 'unknown'}; last dispatch; current config sends ${budgetMeta.maxTokens})`)
    }
  }
  if (state.maxConversationBytesExplicit === true && typeof state.maxConversationBytes === 'number' && state.maxConversationBytes > 0 && state.maxConversationBytes <= 120000) {
    effectiveParts.push(`maxConv=${state.maxConversationBytes}B (显式上限；移除 maxConversationBytes 可启用最高 320KB 的自适应上限)`)
  }
  if (typeof state.maxResponseBytes === 'number' && state.maxResponseBytes > 0 && state.maxResponseBytes < 32768) {
    effectiveParts.push(`maxResp=${state.maxResponseBytes}B (低于 32KB 默认值)`)
  }
  if (effectiveParts.length > 0) {
    lines.push(`生效设置：${effectiveParts.join(' · ')}`)
  }

  // O4 推理强度生效态展示：默认留空标注走适配器默认，门禁回退时说明原因与声明档位。
  const effortCapacity = state.routeCapacity
    ?? (state.modelInfo !== undefined ? resolveRouteCapacity({ modelInfo: state.modelInfo }) : routeCapacity)
  const effortMeta = state.effortResolution
    ?? resolveEffectiveReasoningEffort({
      configuredEffort: state.reasoningEffort,
      routeCapacity: effortCapacity,
    })
  if (effortMeta.source === 'adapter_default') {
    const modelDef = effortMeta.defaultEffort !== '' ? `（模型默认：${effortMeta.defaultEffort}）` : ''
    const decl = effortMeta.declaredEfforts.length > 0 ? ` · 声明档位：${effortMeta.declaredEfforts.join(', ')}` : ''
    lines.push(`思考深度：适配器默认${modelDef}${decl}`)
  } else if (effortMeta.source === 'configured') {
    const note = effortMeta.reason === 'capabilities_undeclared' ? '已配置；模型未声明档位' : '已配置'
    lines.push(`思考深度：${effortMeta.effectiveEffort}（${note}）`)
  } else if (effortMeta.source === 'fallback_undeclared') {
    lines.push(`思考深度：适配器默认（回退原因：fallback_undeclared；已配置 "${effortMeta.configuredEffort}" 不在声明档位 [${effortMeta.declaredEfforts.join(', ')}] 中）`)
  } else if (effortMeta.source === 'fallback_unsupported') {
    lines.push(`思考深度：适配器默认（回退原因：fallback_unsupported；模型不支持思考，已忽略配置 "${effortMeta.configuredEffort}"）`)
  }

  if (budgetMeta !== undefined) {
    lines.push('输出与上下文预算：')
    if (budgetMeta.explicit) {
      const legacyHint = budgetMeta.source === 'legacy_persisted_2048'
        ? '；遗留持久化上限，请移除 maxOutputTokens 以改用宿主/模型默认'
        : ''
      lines.push(`  - maxOutputTokens：configured=${budgetMeta.maxTokens}（显式）；插件发送 maxTokens=${budgetMeta.maxTokens}；宿主实际值在派发后通过 hostMaxOut 上报${legacyHint}`)
    } else {
      lines.push('  - maxOutputTokens：未显式配置；插件不发送 maxTokens；由宿主 prepareCall 决定实际值（派发后以 hostMaxOut 上报）')
    }
    lines.push(`  - maxResponseBytes：configured=${Number.isSafeInteger(state.maxResponseBytes) && state.maxResponseBytes > 0 ? `${state.maxResponseBytes}B` : 'default (32768B)'}（本地响应文本上限，独立于 provider maxTokens）`)
    lines.push(`  - maxConversationBytes：${state.maxConversationBytesExplicit === true && typeof state.maxConversationBytes === 'number' ? `configured=${state.maxConversationBytes}B（显式硬上限）；dynamicTarget=模型窗口已核验时最高 320000B${routeCapacity ? `（声明窗口 ${routeCapacity.contextWindow}）` : '（此处窗口未核验，保持 120000B）'}；生效约束=${state.maxConversationBytesExplicit ? 'conversation_bytes' : 'model_window'}；移除 maxConversationBytes 可启用最高 320KB 的自适应上限` : `configured=${state.maxConversationBytes ?? 'default'}B（隐式自适应默认，窗口已核验时最高 320000B）`}`)
    lines.push(`  - maxEvents：configured=${state.maxEvents ?? 'default'}${state.maxEventsExplicit === true ? '（显式旧事件窗口；默认=4000；约束=event_window；移除 maxEvents 可改用默认 4000）' : '（默认/隐式）'}`)
  }

  const runtimeParts = []
  if (audit && typeof audit.state === 'string' && audit.state !== 'none') {
    if (audit.state === 'delivered') {
      runtimeParts.push(`audit=delivered（未决 ${audit.unresolved ?? 0}/${audit.riskCount ?? 0}）`)
    } else if (audit.state === 'closed' && audit.terminal) {
      const unresolvedSuffix = (audit.unresolved ?? 0) > 0 ? `（未决 ${audit.unresolved}）` : ''
      runtimeParts.push(`audit=${audit.terminal}${unresolvedSuffix}`)
    } else {
      runtimeParts.push(`audit=${audit.state}`)
    }
  }
  const rt = state.runtimeStatus
  if (rt?.declined === true) {
    runtimeParts.push('auto-channels=paused（用户已拒绝本任务）')
  }
  if (typeof rt?.strategyEpoch === 'number' && rt.strategyEpoch > 0) {
    runtimeParts.push(`epoch=${rt.strategyEpoch}`)
  }
  if (state.stats?.budget?.exceeded === true) {
    runtimeParts.push(`budget=stopped（${state.stats.budget.reason ?? '已超限'}）`)
  }
  if (runtimeParts.length > 0) {
    lines.push(`运行时状态：${runtimeParts.join(' · ')}`)
  }

  const stats = state.stats
  const bucketHints = {
    delivered: '',
    no_concerns: '',
    gated: '仅 nit 已过滤',
    not_confirmed: '检查确认设置 confirmBeforeSend',
    blocked_content: '检查 secretPolicy 与脱敏设置',
    focus_too_long: '缩短 focus 文本',
    budget_or_limit: '检查轮/会话/日预算上限',
    truncated: '调高或移除 maxOutputTokens',
    empty_or_unparsable: '重试或发送 /advisor test',
    auth_or_quota: '发送 /advisor test 或切换路由',
    transient_or_failed: '重试或检查网络/路由',
    blocked_other: '',
  }
  const bucketParts = []
  if (stats?.buckets && typeof stats.buckets === 'object') {
    for (const [key, slot] of Object.entries(stats.buckets)) {
      if (!slot || typeof slot.count !== 'number' || slot.count <= 0) continue
      const ts = typeof slot.lastAt === 'number' && Number.isFinite(slot.lastAt) && slot.lastAt > 0
        ? new Date(slot.lastAt).toISOString()
        : ''
      const hint = bucketHints[key] ?? ''
      const meta = [ts ? `最近 ${ts}` : '', hint].filter(Boolean).join(' — ')
      bucketParts.push(`${key} ${slot.count}${meta ? `（${meta}）` : ''}`)
    }
  }
  const hasCalls = stats && typeof stats.totalCalls === 'number' && stats.totalCalls > 0
  if (!hasCalls && bucketParts.length === 0) return lines.join('\n')
  if (hasCalls) {
    const parts = [`共 ${stats.totalCalls} 次（成功 ${stats.okCalls ?? 0} / 失败 ${stats.failedCalls ?? 0}`]
    if (stats.proactiveCalls > 0) parts.push(`主动调用 ${stats.proactiveCalls}`)
    if (typeof stats.totalDurationMs === 'number' && stats.totalCalls > 0) {
      parts.push(`均值 ${formatDuration(stats.totalDurationMs / stats.totalCalls)}`)
    }
    if (stats.lastStatus) {
      const lastMeta = [stats.lastVerdict, formatDuration(stats.lastDurationMs)].filter(Boolean).join(', ')
      parts.push(`末次：${stats.lastStatus}${lastMeta ? `（${lastMeta}）` : ''}`)
    }
    const unknownCalls = typeof stats.usageUnknownCalls === 'number' && Number.isFinite(stats.usageUnknownCalls) && stats.usageUnknownCalls > 0
      ? Math.floor(stats.usageUnknownCalls)
      : 0
    const reportedCalls = Math.max(0, stats.totalCalls - unknownCalls)
    const cacheRead = typeof stats.cacheReadTokens === 'number' && Number.isFinite(stats.cacheReadTokens) && stats.cacheReadTokens > 0
      ? Math.floor(stats.cacheReadTokens)
      : 0
    const cacheWrite = typeof stats.cacheWriteTokens === 'number' && Number.isFinite(stats.cacheWriteTokens) && stats.cacheWriteTokens > 0
      ? Math.floor(stats.cacheWriteTokens)
      : 0
    if (stats.hasUsage) {
      const cachePart = cacheRead > 0 || cacheWrite > 0
        ? `，缓存 ${cacheRead} 读 / ${cacheWrite} 写`
        : ''
      const reportPart = `（${reportedCalls}/${stats.totalCalls} 次已上报${unknownCalls > 0 ? `，${unknownCalls} 次未上报` : ''}）`
      parts.push(`用量：${stats.inputTokens} 入 / ${stats.outputTokens} 出${cachePart}${reportPart}`)
    } else if (unknownCalls > 0) {
      parts.push(`用量：未上报（0/${stats.totalCalls} 次已上报，${unknownCalls} 次未上报）`)
    }
    if (typeof stats.lastActivityAt === 'number' && Number.isFinite(stats.lastActivityAt) && stats.lastActivityAt > 0) {
      parts.push(`最近活动：${new Date(stats.lastActivityAt).toISOString()}`)
    }
    lines.push(`本对话统计：${parts.join(' · ')}）`)
  }
  if (bucketParts.length > 0) {
    lines.push(`结果与落桶：${bucketParts.join(' · ')}`)
  }
  return lines.join('\n')
}

/**
 * 构造 `/advisor` 命令定义。
 * @param {object} io 读写回调。
 * @param {() => object} io.readConfig 读全局配置（enabled/provider/model）。
 * @param {(sessionId: string) => {provider?: string, model?: string}} io.readSession 读会话覆盖。
 * @param {(sessionId: string, patch: object) => object} io.writeSession 写会话覆盖。
 * @param {(sessionId: string) => void} io.resetSession 清会话覆盖。
 * @param {(patch: object) => Promise<boolean>} [io.writeGlobal] 已废弃：命令不再写全局启停。
 * @param {(patch: object) => Promise<boolean>} [io.rememberSelection] 仅记住上次选择（模型/思考深度/协作模式）作新对话预填，绝不写 enabled。
 * @param {() => Promise<{groups?: Array<object>, error?: string}>} [io.readCatalog] 读宿主模型目录。
 * @param {(input: object) => {kind: string, text: string}} [io.armAudit] 独立复核的标记/撤销/状态（不派发）。
 * @param {(input: object) => Promise<{kind: string, text: string}>} [io.askOnce] 单次临时强顾问路由会诊（零状态写入）。
 * @returns {object} CommandDefinition。
 */
function receiptStrategyName(strategy) {
  return STRATEGY_LABELS[strategy] ?? STRATEGY_LABELS.breakthrough
}

function receiptEffort(effort) {
  return normalizeLockedReasoningEffort(effort) ?? '默认'
}

function onReceiptText(provider, model, strategy, effort) {
  return `顾问已开启（本对话）· ${provider}/${model} · 模式：${receiptStrategyName(strategy)} · 思考深度：${receiptEffort(effort)}`
}

function resetReceiptText(provider, model) {
  return `已重置本对话顾问设置（当前已关闭，模型：${provider !== '' && model !== '' ? `${provider}/${model}` : '未设置'}）。`
}

function sessionBadText(error) {
  const raw = typeof error === 'string' ? error : ''
  if (/takes no extra argument/.test(raw)) {
    const verb = raw.split(' ')[0]
    if (verb === 'on' || verb === 'off') return `session ${verb} 不接受多余参数；示例：/advisor session ${verb}。`
    if (verb === 'reset') return 'session reset 不接受多余参数；示例：/advisor session reset。'
    return `session ${verb} 不接受多余参数；示例：/advisor session status。`
  }
  if (raw === 'enabled must be on or off') {
    return 'session enabled 的参数有误：应为 on 或 off；示例：/advisor session enabled off。'
  }
  if (raw.startsWith('strategy must be one of')) {
    return 'session strategy 的参数有误：应为 minimax、breakthrough 或 proactive；示例：/advisor session strategy proactive。'
  }
  if (raw === 'model must be provider/model, or clear') {
    return 'session model 的参数有误：应为 provider/model 或 clear；示例：/advisor session model openai/o3。'
  }
  if (raw.startsWith('reasoningEffort must be one of')) {
    return `session reasoningEffort 的参数有误：可选 ${REASONING_EFFORT_LEVELS.join(', ')} 或 clear；示例：/advisor session reasoningEffort low。`
  }
  if (raw === 'finalReview must be on, off, or clear') {
    return 'session finalReview 的参数有误：应为 on、off 或 clear；示例：/advisor session finalReview on。'
  }
  if (raw.startsWith('unknown session option')) {
    return '未知的 session 子命令；示例：/advisor session status 或 /advisor session strategy proactive。'
  }
  return 'session 参数有误；示例：/advisor session status。'
}

function probeFailureText(result, fallbackRoute) {
  const route = result?.route || fallbackRoute
  const durationMs = Number.isFinite(result?.durationMs) ? result.durationMs : 0
  const kind = classifyFailure({
    status: result?.status,
    reason: result?.reason,
    code: result?.code,
    httpStatus: result?.httpStatus,
  })
  const sanitizedCode = sanitizeFailureCode(result?.code)
  let reason = formatFailureText(kind, {
    ...(Number.isInteger(result?.retryAfterSeconds) ? { retryAfterSeconds: result.retryAfterSeconds } : {}),
    ...(sanitizedCode !== undefined ? { failureCode: sanitizedCode } : {}),
  }, 'zh')
  const suffixParts = []
  if (sanitizedCode !== undefined && !reason.includes(sanitizedCode)) suffixParts.push(`code=${sanitizedCode}`)
  if (Number.isInteger(result?.httpStatus)) suffixParts.push(`HTTP ${result.httpStatus}`)
  if (suffixParts.length > 0) {
    reason = `${reason.replace(/。$/, '')}（${suffixParts.join('，')}）`
  }
  return `顾问连通失败 · ${route} · ${durationMs}ms · ${reason}`
}

export function createAdvisorCommand(io) {
  return {
    name: COMMAND_NAME,
    description: DESCRIPTION,
    input: { hint: INPUT_HINT },
    recordInput: true,
    async handler(invocation) {
      const sessionId = invocation?.agent?.session?.id
      const parsed = parseAdvisorCommand(invocation?.rawInput ?? '')
      if (parsed.action === 'ask-bad') {
        return {
          kind: 'error',
          text: `临时会诊参数有误：${parsed.error}；示例：/advisor ask openai/o3 检查这段实现。`,
        }
      }
      if (parsed.action === 'help') {
        return { kind: 'success', text: HELP_TEXT }
      }
      if (parsed.action === 'ask') {
        if (typeof io.askOnce !== 'function') {
          return { kind: 'error', text: '临时会诊在当前宿主不可用。' }
        }
        return io.askOnce({
          agent: invocation?.agent,
          signal: invocation?.signal,
          modelSelection: invocation?.modelSelection,
          provider: parsed.provider,
          model: parsed.model,
          ...(parsed.reasoningEffort === undefined ? {} : { reasoningEffort: parsed.reasoningEffort }),
          focus: parsed.focus,
        })
      }
      const global = io.readConfig()
      const session = typeof sessionId === 'string' ? (io.readSession(sessionId) ?? {}) : {}
      const stats = typeof sessionId === 'string' && typeof io.readStats === 'function' ? io.readStats(sessionId) : undefined
      const runtimeStatus = typeof sessionId === 'string' && typeof io.readRuntimeStatus === 'function'
        ? io.readRuntimeStatus(sessionId)
        : undefined
      const auditStatus = typeof sessionId === 'string' && typeof io.readAuditStatus === 'function'
        ? io.readAuditStatus(sessionId)
        : undefined
      // 每个对话默认关闭；模型、思考深度与协作模式优先认本对话覆盖，未设置时预填上次记住的选择。
      const sessionHasRoute = typeof session.provider === 'string' && session.provider !== ''
        && typeof session.model === 'string' && session.model !== ''
      const globalHasRoute = typeof global.provider === 'string' && global.provider !== ''
        && typeof global.model === 'string' && global.model !== ''
      const activeProvider = sessionHasRoute ? session.provider : (globalHasRoute ? global.provider : '')
      const activeModel = sessionHasRoute ? session.model : (globalHasRoute ? global.model : '')
      const enabledForSession = session.enabled === true
      const enabledReason = enabledForSession
        ? (activeProvider !== '' && activeModel !== '' ? 'enabled' : 'model_unconfigured')
        : (session.enabled === false ? 'session_off' : 'session_not_enabled')
      const sessionHasStrategy = typeof session.strategy === 'string' && session.strategy !== ''
      const globalHasStrategy = typeof global.strategy === 'string' && global.strategy !== ''
      const strategyForSession = sessionHasStrategy ? session.strategy : (globalHasStrategy ? global.strategy : 'breakthrough')
      const sessionHasEffort = typeof session.reasoningEffort === 'string' && session.reasoningEffort !== ''
      const reasoningEffortForSession = sessionHasEffort
        ? session.reasoningEffort
        : (typeof global.reasoningEffort === 'string' ? global.reasoningEffort : '')
      const lockedEffort = normalizeLockedReasoningEffort(reasoningEffortForSession)
      const sessionHasFinalReview = typeof session.finalReview === 'boolean'
      const finalReviewForSession = sessionHasFinalReview ? session.finalReview : false
      const routePinned = sessionHasRoute
      const routePresent = activeProvider !== '' && activeModel !== ''
      const sessionSources = {
        enabled: typeof session.enabled === 'boolean' ? 'session' : 'default',
        strategy: sessionHasStrategy ? 'session' : (globalHasStrategy ? 'remembered' : 'default'),
        route: routePinned ? 'session' : (globalHasRoute ? 'remembered' : 'none'),
        reasoningEffort: sessionHasEffort ? 'session' : (reasoningEffortForSession !== '' ? 'remembered' : 'default'),
        finalReview: sessionHasFinalReview ? 'session' : 'default',
      }
      const rememberPatch = async patch => {
        if (typeof io.rememberSelection !== 'function' || !patch || typeof patch !== 'object') return
        const safe = {}
        for (const key of ['provider', 'model', 'route', 'reasoningEffort', 'strategy']) {
          if (Object.hasOwn(patch, key)) safe[key] = patch[key]
        }
        if (Object.keys(safe).length === 0) return
        try { await io.rememberSelection(safe, sessionId) } catch { /* 记住失败不阻断本对话命令 */ }
      }
      let modelInfo
      try {
        modelInfo = typeof io.readModelInfo === 'function' && activeProvider && activeModel
          ? await Promise.resolve(io.readModelInfo(activeProvider, activeModel))
          : undefined
      } catch {
        modelInfo = undefined
      }
      const current = {
        enabled: enabledForSession,
        enabledReason,
        provider: activeProvider,
        model: activeModel,
        modelInfo,
        route: routePresent ? `${activeProvider}/${activeModel}` : '',
        strategy: strategyForSession,
        sessionSources,
        reviewEverySteps: global.reviewEverySteps,
        maxEvents: global.maxEvents,
        maxEventsExplicit: global.maxEventsExplicit,
        scope: global.scope,
        mainModels: global.mainModels,
        contextMode: global.contextMode,
        contextModeExplicit: global.contextModeExplicit,
        privacyTier: global.privacyTier,
        confirmBeforeSend: global.confirmBeforeSend,
        finalReview: finalReviewForSession,
        finalReviewProactiveFallback: strategyForSession === 'proactive' ? global.finalReviewProactiveFallback === true : false,
        auditPolicy: global.auditPolicy,
        auditFamilyPolicy: global.auditFamilyPolicy,
        auditDepth: 'blind',
        auditTemplate: 'general',
        strictPhaseContract: global.strictPhaseContract,
        reasoningEffort: reasoningEffortForSession,
        modelContextWindow: global.modelContextWindow,
        maxOutputTokens: global.maxOutputTokens,
        maxOutputTokensExplicit: global.maxOutputTokensExplicit,
        maxConversationBytes: global.maxConversationBytes,
        maxConversationBytesExplicit: global.maxConversationBytesExplicit,
        maxResponseBytes: global.maxResponseBytes,
        runtimeStatus,
        auditStatus,
        stats,
        recentTurnNudges: typeof io.readRecentTurnStats === 'function' ? io.readRecentTurnStats() : undefined,
      }
      const isDefault = !session.provider && !session.model
        && typeof session.enabled !== 'boolean' && typeof session.strategy !== 'string'
        && typeof session.reasoningEffort !== 'string' && typeof session.finalReview !== 'boolean'

      if (parsed.action === 'audit' || parsed.action === 'audit-revoke' || parsed.action === 'audit-status') {
        if (typeof io.armAudit !== 'function') {
          return { kind: 'error', text: '当前宿主不支持独立复核。' }
        }
        return io.armAudit({
          config: { ...global, enabled: current.enabled, strategy: current.strategy, provider: current.provider, model: current.model, reasoningEffort: current.reasoningEffort },
          route: { enabled: current.enabled, provider: current.provider, model: current.model },
          sessionId: typeof sessionId === 'string' ? sessionId : '',
          mode: parsed.action === 'audit' ? 'mark' : parsed.action === 'audit-revoke' ? 'revoke' : 'status',
          template: parsed.template ?? 'general',
        })
      }
      if (parsed.action === 'status') {
        return { kind: 'success', text: renderAdvisorStatus(current, isDefault, { verbose: parsed.verbose === true }) }
      }
      if (parsed.action === 'session') {
        const spec = parsed.session
        if (spec.kind === 'status') {
          return { kind: 'success', text: renderAdvisorStatus(current, isDefault, { verbose: spec.verbose === true }) }
        }
        if (spec.kind === 'bad') {
          return { kind: 'error', text: sessionBadText(spec.error) }
        }
        if (typeof sessionId !== 'string' || sessionId === '') {
          return { kind: 'error', text: '当前没有可用的对话会话。' }
        }
        if (spec.kind === 'reset') {
          io.resetSession(sessionId)
          const resetProvider = globalHasRoute ? global.provider : ''
          const resetModel = globalHasRoute ? global.model : ''
          return { kind: 'success', text: resetReceiptText(resetProvider, resetModel) }
        }
        if (spec.kind === 'enabled' && spec.value === true) {
          if (activeProvider === '' || activeModel === '') {
            return {
              kind: 'error',
              text: '未选择顾问模型，无法开启；请先发送 /advisor <provider>/<model> 选择模型。',
            }
          }
        }
        const lockedSnapshot = spec.kind === 'enabled' && spec.value === true
          ? {
            provider: activeProvider,
            model: activeModel,
            strategy: strategyForSession,
            ...(lockedEffort !== undefined ? { reasoningEffort: lockedEffort } : {}),
          }
          : undefined
        let patch = spec.kind === 'enabled'
          ? (spec.value === true
            ? { enabled: true, ...lockedSnapshot }
            : { enabled: false })
          : spec.kind === 'strategy' ? { strategy: spec.value }
            : spec.kind === 'reasoningEffort' ? { reasoningEffort: spec.value === null ? undefined : spec.value }
              : spec.kind === 'finalReview' ? { finalReview: spec.value === null ? undefined : spec.value }
                : spec.value === undefined ? { provider: undefined, model: undefined }
                  : { provider: spec.value.provider, model: spec.value.model }
        let clearedIncompatibleEffort = false
        if (spec.kind === 'model' && spec.value !== undefined) {
          const effortPatch = await incompatibleModelEffortPatch(io, spec.value.provider, spec.value.model, reasoningEffortForSession)
          if (effortPatch !== undefined) {
            patch = { ...patch, ...effortPatch }
            clearedIncompatibleEffort = true
          }
        }
        const next = io.writeSession(sessionId, patch)
        if (spec.kind === 'strategy') {
          await rememberPatch({ strategy: spec.value })
        } else if (spec.kind === 'reasoningEffort') {
          await rememberPatch({ reasoningEffort: spec.value === null ? '' : spec.value })
        } else if (spec.kind === 'model') {
          await rememberPatch(spec.value === undefined
            ? { provider: '', model: '', route: '' }
            : { provider: spec.value.provider, model: spec.value.model, route: `${spec.value.provider}/${spec.value.model}` })
        }
        const nextHasRoute = typeof next.provider === 'string' && next.provider !== ''
          && typeof next.model === 'string' && next.model !== ''
        const nextProvider = nextHasRoute ? next.provider : (spec.kind === 'model' && spec.value === undefined ? '' : (globalHasRoute ? global.provider : ''))
        const nextModel = nextHasRoute ? next.model : (spec.kind === 'model' && spec.value === undefined ? '' : (globalHasRoute ? global.model : ''))
        const nextEnabled = next.enabled === true
        const nextHasStrategy = typeof next.strategy === 'string' && next.strategy !== ''
        const nextStrategy = nextHasStrategy ? next.strategy : (globalHasStrategy ? global.strategy : 'breakthrough')
        const nextHasEffort = typeof next.reasoningEffort === 'string' && next.reasoningEffort !== ''
        const nextEffort = nextHasEffort
          ? next.reasoningEffort
          : ((spec.kind === 'reasoningEffort' && spec.value === null) || clearedIncompatibleEffort ? '' : (typeof global.reasoningEffort === 'string' ? global.reasoningEffort : ''))
        const snapshotMarker = lockedSnapshot !== undefined ? encodeSessionScopeSnapshot(lockedSnapshot) : ''
        let receiptText
        if (spec.kind === 'enabled') {
          receiptText = spec.value === true
            ? onReceiptText(nextProvider, nextModel, nextStrategy, nextEffort)
            : '顾问已关闭（本对话）。'
        } else if (spec.kind === 'strategy') {
          receiptText = `本对话协作模式已设为「${receiptStrategyName(spec.value)}」（${spec.value}，下次调用生效）。`
        } else if (spec.kind === 'reasoningEffort') {
          receiptText = spec.value === null
            ? '本对话思考深度已恢复为默认（下次调用生效）。'
            : `本对话思考深度已设为 ${spec.value}（下次调用生效）。`
        } else if (spec.kind === 'finalReview') {
          receiptText = spec.value === null
            ? '本对话收尾复核已恢复为默认（关闭）。'
            : (spec.value === true ? '本对话收尾复核已开启。' : '本对话收尾复核已关闭。')
        } else if (spec.kind === 'model') {
          if (spec.value === undefined) {
            receiptText = nextEnabled
              ? '已清除本对话顾问模型（顾问仍开启，请发送 /advisor <provider>/<model> 重新选择）。'
              : '已清除本对话顾问模型（当前已关闭）。'
          } else {
            const statusSuffix = nextEnabled ? '当前已开启' : '当前已关闭，发送 /advisor on 开启'
            receiptText = `本对话顾问模型已设为 ${nextProvider}/${nextModel}（${statusSuffix}）。`
            if (clearedIncompatibleEffort) receiptText += '\n已自动重置不兼容的思考深度为默认。'
          }
        } else {
          receiptText = '本对话顾问设置已更新。'
        }
        return {
          kind: 'success',
          text: lockedSnapshot !== undefined
            ? `${receiptText}\n\n${SESSION_SCOPE_MIGRATION_MARKER}${snapshotMarker !== '' ? `\n${snapshotMarker}` : ''}`
            : receiptText,
        }
      }
      if (parsed.action === 'test') {
        if (current.provider === '' || current.model === '') {
          return { kind: 'error', text: '未配置顾问模型，请先发送 /advisor <provider>/<model> 选择模型后再测试。' }
        }
        if (typeof io.probeRoute !== 'function') {
          return { kind: 'error', text: '当前宿主不支持顾问连通性测试。' }
        }
        const result = await io.probeRoute({
          provider: current.provider,
          model: current.model,
          reasoningEffort: current.reasoningEffort,
        })
        if (result?.ok === true) {
          const preview = result.replyPreview ? ` · "${result.replyPreview}"` : ''
          return {
            kind: 'success',
            text: `顾问连通正常 · ${result.route} · ${result.durationMs}ms${preview}`,
          }
        }
        return {
          kind: 'error',
          text: probeFailureText(result, `${current.provider}/${current.model}`),
        }
      }
      if (parsed.action === 'models') {
        if (typeof io.readCatalog !== 'function') {
          return { kind: 'error', text: '当前宿主暂不支持读取模型目录。' }
        }
        const catalog = await io.readCatalog()
        const groups = Array.isArray(catalog?.groups) ? catalog.groups : []
        if (groups.length === 0) {
          return {
            kind: 'error',
            text: `当前宿主没有可用的模型目录${catalog?.error ? `（${catalog.error}）` : ''}。`,
          }
        }
        const lines = ['当前宿主可用模型（发送 /advisor <provider>/<model> 选用）：', ...renderCatalogLines(groups)]
        return { kind: 'success', text: lines.join('\n') }
      }
      if (parsed.action === 'on') {
        if (typeof sessionId !== 'string' || sessionId === '') {
          return { kind: 'error', text: '当前没有可用的对话会话，无法开启顾问。' }
        }
        if (activeProvider === '' || activeModel === '') {
          return {
            kind: 'error',
            text: '未选择顾问模型，无法开启；请先发送 /advisor <provider>/<model> 选择模型。',
          }
        }
        const lockedSnapshot = {
          provider: activeProvider,
          model: activeModel,
          strategy: strategyForSession,
          ...(lockedEffort !== undefined ? { reasoningEffort: lockedEffort } : {}),
        }
        const next = io.writeSession(sessionId, {
          enabled: true,
          ...lockedSnapshot,
        })
        const snapshotMarker = encodeSessionScopeSnapshot(lockedSnapshot)
        const receiptStrategy = typeof next.strategy === 'string' && next.strategy !== '' ? next.strategy : strategyForSession
        const receiptEffortValue = typeof next.reasoningEffort === 'string' && next.reasoningEffort !== '' ? next.reasoningEffort : reasoningEffortForSession
        return {
          kind: 'success',
          text: `${onReceiptText(activeProvider, activeModel, receiptStrategy, receiptEffortValue)}\n\n${SESSION_SCOPE_MIGRATION_MARKER}${snapshotMarker !== '' ? `\n${snapshotMarker}` : ''}`,
        }
      }
      if (parsed.action === 'off') {
        if (typeof sessionId !== 'string' || sessionId === '') {
          return { kind: 'error', text: '当前没有可用的对话会话，无法关闭顾问。' }
        }
        io.writeSession(sessionId, { enabled: false })
        return {
          kind: 'success',
          text: '顾问已关闭（本对话）。',
        }
      }
      if (parsed.action === 'reset') {
        if (typeof sessionId !== 'string' || sessionId === '') {
          return { kind: 'error', text: '当前没有可用的对话会话，无法重置顾问。' }
        }
        io.resetSession(sessionId)
        const resetProvider = globalHasRoute ? global.provider : ''
        const resetModel = globalHasRoute ? global.model : ''
        return {
          kind: 'success',
          text: resetReceiptText(resetProvider, resetModel),
        }
      }
      if (parsed.action === 'set') {
        if (typeof sessionId !== 'string' || sessionId === '') {
          return { kind: 'error', text: '当前没有可用的对话会话，无法设置顾问模型。' }
        }
        const setEffortPatch = await incompatibleModelEffortPatch(io, parsed.provider, parsed.model, reasoningEffortForSession)
        const next = io.writeSession(sessionId, setEffortPatch !== undefined
          ? { provider: parsed.provider, model: parsed.model, ...setEffortPatch }
          : { provider: parsed.provider, model: parsed.model })
        await rememberPatch({
          provider: parsed.provider,
          model: parsed.model,
          route: `${parsed.provider}/${parsed.model}`,
        })
        const nextEnabled = next.enabled === true
        const clearedSetEffort = setEffortPatch !== undefined
        const setReceipt = `本对话顾问模型已设为 ${next.provider}/${next.model}（${nextEnabled ? '当前已开启' : '当前已关闭，发送 /advisor on 开启'}）。`
        return {
          kind: 'success',
          text: clearedSetEffort ? `${setReceipt}\n已自动重置不兼容的思考深度为默认。` : setReceipt,
        }
      }
      return {
        kind: 'error',
        text: /^audit\b/i.test(String(parsed.text ?? ''))
          ? `独立复核参数有误："${parsed.text}"；示例：/advisor audit security 或 /advisor audit status。`
          : `无法识别参数 "${parsed.text}"；示例：发送 /advisor status 查看状态，或发送 /advisor help 查看全部命令。`,
      }
    },
  }
}
