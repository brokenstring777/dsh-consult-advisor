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
  buildSessionScopeSnapshotMarker,
  parseRouteText,
  parseSessionScopeCommand,
  SESSION_SCOPE_MIGRATION_MARKER,
} from './session-scope.js'

/** 命令名（不含斜杠）。 */
export const COMMAND_NAME = 'advisor'

/** 命令描述。 */
const DESCRIPTION = 'Turn the advisor on or off, show the advisor model, list the models this host supports, or pick one for this session.'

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
      error: 'missing <provider>/<model> and <focus>',
    }
  }
  const routeMatch = /^(\S+)(?:[\t\r\n ]+([\s\S]*))?$/.exec(afterAsk)
  const rawRoute = routeMatch ? routeMatch[1] : ''
  const route = parseRouteText(rawRoute)
  if (route === undefined) {
    return {
      action: 'ask-bad',
      error: `invalid route "${rawRoute}" (must be provider/model without angle brackets or spaces)`,
    }
  }
  const afterRoute = (routeMatch?.[2] ?? '').trim()
  if (afterRoute === '') {
    return {
      action: 'ask-bad',
      error: 'missing <focus> text',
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
        error: `missing value for ${firstToken} (expected one of ${REASONING_EFFORT_LEVELS.join(', ')})`,
      }
    }
    const levelMatch = /^(\S+)(?:[\t\r\n ]+([\s\S]*))?$/.exec(afterFlag)
    const rawLevel = levelMatch ? levelMatch[1] : ''
    const normalized = normalizeLockedReasoningEffort(rawLevel)
    if (normalized === undefined) {
      return {
        action: 'ask-bad',
        error: `invalid effort "${rawLevel}" (expected one of ${REASONING_EFFORT_LEVELS.join(', ')})`,
      }
    }
    const focus = (levelMatch?.[2] ?? '').trim()
    if (focus === '') {
      return {
        action: 'ask-bad',
        error: 'missing <focus> text',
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
        error: `missing value for ${firstToken.slice(0, eqIdx)} (expected one of ${REASONING_EFFORT_LEVELS.join(', ')})`,
      }
    }
    const normalized = normalizeLockedReasoningEffort(rawLevel)
    if (normalized === undefined) {
      return {
        action: 'ask-bad',
        error: `invalid effort "${rawLevel}" (expected one of ${REASONING_EFFORT_LEVELS.join(', ')})`,
      }
    }
    const focus = (optMatch?.[2] ?? '').trim()
    if (focus === '') {
      return {
        action: 'ask-bad',
        error: 'missing <focus> text',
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

/**
 * 渲染当前状态（若本会话已有顾问调用记录，一并附带轻量耗时/用量统计）。
 * @param {{enabled: boolean, provider: string, model: string, stats?: object}} state 当前状态。
 * @param {boolean} [isDefault] 路由是否完全来自全局配置。
 * @returns {string} 供 UI 显示的文本。
 */
export function renderAdvisorStatus(state, isDefault = true) {
  let headline
  if (!state.enabled) {
    const modelMissing = state.provider === '' || state.model === ''
    headline = modelMissing
      ? 'Advisor: off for this conversation. No advisor model is configured for this conversation; run `/advisor <provider>/<model>` to configure it here, then `/advisor on` or `/advisor session on`.'
      : 'Advisor: off for this conversation. The model is configured for this conversation; run `/advisor on` or `/advisor session on` to enable the advisor here.'
  } else if (state.provider === '' || state.model === '') {
    headline = 'Advisor: off for this conversation. No advisor model is configured for this conversation; `/advisor on` requires selecting an advisor model here first (`/advisor <provider>/<model>`).'
  } else {
    const suffix = ' (this conversation)'
    const extras = []
    if (state.strategy === 'breakthrough') extras.push('strategy: breakthrough')
    else if (state.strategy === 'proactive') extras.push(`strategy: proactive (every ${state.reviewEverySteps ?? 10} steps)`)
    if (state.scope === 'selected') {
      const count = Array.isArray(state.mainModels) ? state.mainModels.length : 0
      extras.push(`scope: selected (${count})`)
    }
    const meta = extras.length > 0 ? ` [${extras.join(', ')}]` : ''
    headline = `Advisor: on · ${state.provider}/${state.model}${suffix}${meta}`
  }

  const lines = [headline]

  // 触发组合可见性：策略、收尾复核、定时巡检与近期提醒响应一目了然；
  // breakout + finalReview 关时主模型不调工具就没有任何自动兜底，必须明文警告。
  const strategyName = typeof state.strategy === 'string' && state.strategy !== '' ? state.strategy : 'breakthrough'
  const proactiveSweep = strategyName === 'proactive'
  const triggerParts = [
    `strategy=${strategyName}`,
    `finalReview=${state.finalReview === true ? 'on' : 'off'}`,
    `proactive=${proactiveSweep ? 'on' : 'off'}`,
    `stuckNudge=${strategyName === 'breakthrough' ? 'on' : 'off'}`,
  ]
  lines.push(`Triggers: ${triggerParts.join(' · ')}`)
  if (state.sessionSources && typeof state.sessionSources === 'object') {
    const sources = state.sessionSources
    const enabledDesc = `${state.enabled && state.provider !== '' && state.model !== '' ? 'on' : 'off'} (${sources.enabled})`
    const effortDesc = typeof state.reasoningEffort === 'string' && state.reasoningEffort !== '' ? state.reasoningEffort : 'adapter default'
    const finalReviewDesc = `${state.finalReview === true ? 'on' : 'off'} (${sources.finalReview ?? 'default'})`
    lines.push(`Session scope: enabled=${enabledDesc} · strategy=${strategyName} (${sources.strategy}) · model=${state.provider && state.model ? `${state.provider}/${state.model}` : 'unset'} (${sources.route}) · effort=${effortDesc} (${sources.reasoningEffort ?? 'default'}) · finalReview=${finalReviewDesc}`)
  }
  if (strategyName === 'breakthrough' && state.finalReview !== true) {
    lines.push('Note: strategy defaults to breakthrough (manual consultation). finalReview is off for this conversation; no automatic turn-end review or proactive sweep will run unless you turn on `/advisor session finalReview on` (or switch strategy to proactive).')
  }
  // 显式独立复核（audit）只读提示：无登记时也显示可用性与用法；不登记、不派发、不改配置。
  const auditPolicy = state.auditPolicy === 'off' ? 'off' : 'explicit'
  const auditFamily = state.auditFamilyPolicy === 'require_verified_different' ? 'require_verified_different' : 'prefer_different'
  const auditRoute = typeof state.provider === 'string' && state.provider.trim() !== ''
    && typeof state.model === 'string' && state.model.trim() !== ''
    ? `${state.provider.trim()}/${state.model.trim()}`
    : 'unset'
  let auditAvailability = 'available'
  let auditDetail = ''
  if (state.enabled !== true) {
    auditAvailability = 'unavailable'
    auditDetail = 'advisor is off'
  } else if (auditPolicy === 'off') {
    auditAvailability = 'unavailable'
    auditDetail = 'auditPolicy=off'
  } else if (auditRoute === 'unset') {
    auditAvailability = 'unavailable'
    auditDetail = 'no advisor route configured'
  } else if (auditFamily === 'require_verified_different') {
    auditAvailability = 'blocked'
    auditDetail = 'require_verified_different cannot be verified on this host; dispatch is refused as family_unverified'
  }
  const audit = state.auditStatus
  const auditRegistrationState = audit && typeof audit.state === 'string' && audit.state !== '' ? audit.state : 'none'
  const auditActive = auditRegistrationState === 'pending'
    || auditRegistrationState === 'armed'
    || auditRegistrationState === 'in_flight'
    || auditRegistrationState === 'delivered'
  const auditTemplate = auditActive && typeof audit?.template === 'string' && audit.template !== '' && audit.template !== 'general'
    ? audit.template
    : ''
  const auditRegistration = auditRegistrationState === 'none'
    ? 'none'
    : (auditRegistrationState === 'closed' && audit.terminal ? `closed (${audit.terminal})` : auditRegistrationState)
  const auditTemplatePart = auditTemplate !== '' ? ` · template=${auditTemplate}` : ''
  lines.push(`Explicit audit: ${auditAvailability}${auditDetail !== '' ? ` (${auditDetail})` : ''} · auditPolicy=${auditPolicy} · route=${auditRoute} · lineage=${auditFamily} · usage: /advisor audit marks the next message · registration: ${auditRegistration}${auditTemplatePart}`)
  if (state.recentTurnNudges && typeof state.recentTurnNudges === 'object') {
    const r = state.recentTurnNudges
    const windowSize = Number.isSafeInteger(r.windowSize) ? r.windowSize : 20
    lines.push(`Recent ${windowSize} turns (${r.turns ?? 0} recorded): reminders injected ${r.nudgeInjected ?? 0} · followed ${r.nudgeFollowed ?? 0} · succeeded ${r.nudgeSucceeded ?? 0} · consult calls ${r.calls ?? 0}`)
  } else {
    lines.push('Recent turns: reminder statistics unavailable in this host')
  }

  // 路由冲突警告：provider+model 同时非空时优先生效，route 只是遗留/冗余字段。
  const cfgRoute = typeof state.route === 'string' ? state.route.trim() : ''
  const cfgProvider = typeof state.provider === 'string' ? state.provider.trim() : ''
  const cfgModel = typeof state.model === 'string' ? state.model.trim() : ''
  if (cfgRoute !== '' && cfgProvider !== '' && cfgModel !== '') {
    const slash = cfgRoute.indexOf('/')
    const routeProvider = slash > 0 ? cfgRoute.slice(0, slash).trim() : ''
    const routeModel = slash > 0 && slash < cfgRoute.length - 1 ? cfgRoute.slice(slash + 1).trim() : ''
    if (routeProvider !== cfgProvider || routeModel !== cfgModel) {
      lines.push(`Warning: route conflict — route="${cfgRoute}" is ignored because provider/model are both set; effective route is ${cfgProvider}/${cfgModel}. Remove or align the stale route field.`)
    }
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
    effectiveParts.push(`maxConv=${state.maxConversationBytes}B (explicit cap; remove maxConversationBytes to enable adaptive up to 320KB)`)
  }
  if (typeof state.maxResponseBytes === 'number' && state.maxResponseBytes > 0 && state.maxResponseBytes < 32768) {
    effectiveParts.push(`maxResp=${state.maxResponseBytes}B (below 32KB default)`)
  }
  if (effectiveParts.length > 0) {
    lines.push(`Effective settings: ${effectiveParts.join(' · ')}`)
  }
  // O4 推理强度生效态展示：默认留空明确标注走适配器默认，门禁回退时说明原因与声明档位。
  const effortCapacity = state.routeCapacity
    ?? (state.modelInfo !== undefined ? resolveRouteCapacity({ modelInfo: state.modelInfo }) : routeCapacity)
  const effortMeta = state.effortResolution
    ?? resolveEffectiveReasoningEffort({
      configuredEffort: state.reasoningEffort,
      routeCapacity: effortCapacity,
    })
  if (effortMeta.source === 'adapter_default') {
    const modelDef = effortMeta.defaultEffort !== '' ? ` (model default: ${effortMeta.defaultEffort})` : ''
    const decl = effortMeta.declaredEfforts.length > 0 ? ` · declared: ${effortMeta.declaredEfforts.join(', ')}` : ''
    lines.push(`Effort: adapter default${modelDef}${decl}`)
  } else if (effortMeta.source === 'configured') {
    const note = effortMeta.reason === 'capabilities_undeclared' ? 'configured; model efforts undeclared' : 'configured'
    lines.push(`Effort: ${effortMeta.effectiveEffort} (${note})`)
  } else if (effortMeta.source === 'fallback_undeclared') {
    lines.push(`Effort: adapter default (fallback-undeclared: configured "${effortMeta.configuredEffort}" not in [${effortMeta.declaredEfforts.join(', ')}])`)
  } else if (effortMeta.source === 'fallback_unsupported') {
    lines.push(`Effort: adapter default (fallback-unsupported: model does not support reasoning; configured "${effortMeta.configuredEffort}" omitted)`)
  }
  if (budgetMeta !== undefined) {
    lines.push('Output budget:')
    if (budgetMeta.explicit) {
      const legacyHint = budgetMeta.source === 'legacy_persisted_2048'
        ? '; legacy persisted cap — remove maxOutputTokens to let the host/model default apply'
        : ''
      lines.push(`  - maxOutputTokens: configured=${budgetMeta.maxTokens} (explicit); plugin sends maxTokens=${budgetMeta.maxTokens}; host effective value is reported after dispatch${legacyHint}`)
    } else {
      lines.push('  - maxOutputTokens: not explicitly configured; plugin does not send maxTokens; host prepareCall decides the effective value (reported as hostMaxOut after dispatch, not an unlimited claim)')
    }
    lines.push(`  - maxResponseBytes: configured=${Number.isSafeInteger(state.maxResponseBytes) && state.maxResponseBytes > 0 ? `${state.maxResponseBytes}B` : 'default (32768B)'} (local response text limit, unchanged and independent of provider maxTokens)`)
    lines.push(`  - maxConversationBytes: ${state.maxConversationBytesExplicit === true && typeof state.maxConversationBytes === 'number' ? `configured=${state.maxConversationBytes}B (explicit hard cap); dynamicTarget=up to 320000B when the model window is verified${routeCapacity ? ` (declared window ${routeCapacity.contextWindow})` : ' (window unverified here, stays 120000B)'}; binding=${state.maxConversationBytesExplicit ? 'conversation_bytes' : 'model_window'}; remove maxConversationBytes to enable adaptive up to 320KB` : `configured=${state.maxConversationBytes ?? 'default'}B (implicit adaptive default, up to 320000B with verified window; no legacy cap to remove)`}`)
    lines.push(`  - maxEvents: configured=${state.maxEvents ?? 'default'}${state.maxEventsExplicit === true ? ` (explicit legacy window; default=${4000}; binding=event_window; remove maxEvents to use the default 4000)` : ' (default/implicit; no explicit legacy cap to remove)'}`)
  }

  const runtimeParts = []
  if (audit && typeof audit.state === 'string' && audit.state !== 'none') {
    if (audit.state === 'delivered') {
      runtimeParts.push(`audit=delivered (${audit.unresolved ?? 0}/${audit.riskCount ?? 0} unresolved)`)
    } else if (audit.state === 'closed' && audit.terminal) {
      const unresolvedSuffix = (audit.unresolved ?? 0) > 0 ? ` (${audit.unresolved} unresolved)` : ''
      runtimeParts.push(`audit=${audit.terminal}${unresolvedSuffix}`)
    } else {
      runtimeParts.push(`audit=${audit.state}`)
    }
  }
  const rt = state.runtimeStatus
  if (rt?.declined === true) {
    runtimeParts.push('auto-channels=paused (user declined this task)')
  }
  if (typeof rt?.strategyEpoch === 'number' && rt.strategyEpoch > 0) {
    runtimeParts.push(`epoch=${rt.strategyEpoch}`)
  }
  if (state.stats?.budget?.exceeded === true) {
    runtimeParts.push(`budget=stopped (${state.stats.budget.reason ?? 'exceeded'})`)
  }
  if (runtimeParts.length > 0) {
    lines.push(`Disposition & runtime: ${runtimeParts.join(' · ')}`)
  }

  const stats = state.stats
  const bucketHints = {
    delivered: '',
    no_concerns: '',
    gated: 'nit-only filtered',
    not_confirmed: 'confirm or check confirmBeforeSend',
    blocked_content: 'check secretPolicy/redaction',
    focus_too_long: 'shorten focus text',
    budget_or_limit: 'check turn/session/day caps',
    truncated: 'raise or remove maxOutputTokens',
    empty_or_unparsable: 'retry or run /advisor test',
    auth_or_quota: 'run /advisor test or switch route',
    transient_or_failed: 'retry or check network/route',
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
      const meta = [ts ? `last ${ts}` : '', hint].filter(Boolean).join(' — ')
      bucketParts.push(`${key} ${slot.count}${meta ? ` (${meta})` : ''}`)
    }
  }
  const hasCalls = stats && typeof stats.totalCalls === 'number' && stats.totalCalls > 0
  if (!hasCalls && bucketParts.length === 0) return lines.join('\n')
  if (hasCalls) {
    const parts = [`${stats.totalCalls} call${stats.totalCalls > 1 ? 's' : ''} (${stats.okCalls ?? 0} ok, ${stats.failedCalls ?? 0} failed)`]
    if (stats.proactiveCalls > 0) parts.push(`${stats.proactiveCalls} proactive`)
    if (typeof stats.totalDurationMs === 'number' && stats.totalCalls > 0) {
      parts.push(`avg ${formatDuration(stats.totalDurationMs / stats.totalCalls)}`)
    }
    if (stats.lastStatus) {
      const lastMeta = [stats.lastVerdict, formatDuration(stats.lastDurationMs)].filter(Boolean).join(', ')
      parts.push(`last: ${stats.lastStatus}${lastMeta ? ` (${lastMeta})` : ''}`)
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
        ? `, cache ${cacheRead} read / ${cacheWrite} write`
        : ''
      const reportPart = ` (${reportedCalls}/${stats.totalCalls} calls reported${unknownCalls > 0 ? `, ${unknownCalls} unreported` : ''})`
      parts.push(`tokens: ${stats.inputTokens} in / ${stats.outputTokens} out${cachePart}${reportPart}`)
    } else if (unknownCalls > 0) {
      parts.push(`tokens: unreported (0/${stats.totalCalls} calls reported, ${unknownCalls} unreported)`)
    }
    if (typeof stats.lastActivityAt === 'number' && Number.isFinite(stats.lastActivityAt) && stats.lastActivityAt > 0) {
      parts.push(`last activity: ${new Date(stats.lastActivityAt).toISOString()}`)
    }
    lines.push(`Session stats: ${parts.join(' · ')}`)
  }
  if (bucketParts.length > 0) {
    lines.push(`Outcomes & drops: ${bucketParts.join(' · ')}`)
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
export function createAdvisorCommand(io) {
  return {
    name: COMMAND_NAME,
    description: DESCRIPTION,
    input: { hint: 'status | on | off | test | reset | ask <provider>/<model> [--effort <level>] <focus> | audit [general|security|architecture|release|off|status] | provider/model | session on|off|enabled <on|off>|strategy <minimax|breakthrough|proactive>|model <provider/model|clear>|reasoningEffort <off|minimal|low|medium|high|xhigh|max|clear>|finalReview <on|off|clear>|reset|status' },
    recordInput: true,
    async handler(invocation) {
      const sessionId = invocation?.agent?.session?.id
      const parsed = parseAdvisorCommand(invocation?.rawInput ?? '')
      if (parsed.action === 'ask-bad') {
        return {
          kind: 'error',
          text: `Advisor ask: ${parsed.error}. Usage: /advisor ask <provider>/<model> [--effort <level>] <focus>`,
        }
      }
      if (parsed.action === 'ask') {
        if (typeof io.askOnce !== 'function') {
          return { kind: 'error', text: 'Advisor ask: one-shot consultation is unavailable in this host.' }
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
          return { kind: 'error', text: 'Advisor audit: this channel is unavailable in this host.' }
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
        return { kind: 'success', text: renderAdvisorStatus(current, isDefault) }
      }
      if (parsed.action === 'session') {
        const spec = parsed.session
        if (spec.kind === 'status') return { kind: 'success', text: renderAdvisorStatus(current, isDefault) }
        if (spec.kind === 'bad') {
          return { kind: 'error', text: `Advisor session: ${spec.error}. Use session on|off|enabled <on|off>|strategy <minimax|breakthrough|proactive>|model <provider/model|clear>|reasoningEffort <off|minimal|low|medium|high|xhigh|max|clear>|finalReview <on|off|clear>|reset|status.` }
        }
        if (typeof sessionId !== 'string' || sessionId === '') {
          return { kind: 'error', text: 'Advisor session: no current session to scope this to.' }
        }
        if (spec.kind === 'reset') {
          io.resetSession(sessionId)
          const resetProvider = globalHasRoute ? global.provider : ''
          const resetModel = globalHasRoute ? global.model : ''
          const resetStrategy = globalHasStrategy ? global.strategy : 'breakthrough'
          const resetEffort = typeof global.reasoningEffort === 'string' ? global.reasoningEffort : ''
          const reset = {
            ...current,
            enabled: false,
            enabledReason: 'session_not_enabled',
            provider: resetProvider,
            model: resetModel,
            route: resetProvider !== '' && resetModel !== '' ? `${resetProvider}/${resetModel}` : '',
            strategy: resetStrategy,
            reasoningEffort: resetEffort,
            finalReview: false,
            sessionSources: {
              enabled: 'default',
              strategy: globalHasStrategy ? 'remembered' : 'default',
              route: globalHasRoute ? 'remembered' : 'none',
              reasoningEffort: resetEffort !== '' ? 'remembered' : 'default',
              finalReview: 'default',
            },
          }
          return { kind: 'success', text: renderAdvisorStatus(reset, true) }
        }
        if (spec.kind === 'enabled' && spec.value === true) {
          if (activeProvider === '' || activeModel === '') {
            return {
              kind: 'error',
              text: 'Advisor: choose an advisor model in this conversation first (`/advisor <provider>/<model>` or the chat capsule). Nothing was enabled.',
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
        const nextRoutePresent = nextProvider !== '' && nextModel !== ''
        const nextEnabled = next.enabled === true
        const nextHasStrategy = typeof next.strategy === 'string' && next.strategy !== ''
        const nextStrategy = nextHasStrategy ? next.strategy : (globalHasStrategy ? global.strategy : 'breakthrough')
        const nextHasEffort = typeof next.reasoningEffort === 'string' && next.reasoningEffort !== ''
        const nextEffort = nextHasEffort
          ? next.reasoningEffort
          : ((spec.kind === 'reasoningEffort' && spec.value === null) || clearedIncompatibleEffort ? '' : (typeof global.reasoningEffort === 'string' ? global.reasoningEffort : ''))
        const nextHasFinalReview = typeof next.finalReview === 'boolean'
        const nextFinalReview = nextHasFinalReview ? next.finalReview : false
        const updated = {
          ...current,
          enabled: nextEnabled,
          enabledReason: nextEnabled
            ? (nextRoutePresent ? 'enabled' : 'model_unconfigured')
            : (next.enabled === false ? 'session_off' : 'session_not_enabled'),
          provider: nextProvider,
          model: nextModel,
          route: nextRoutePresent ? `${nextProvider}/${nextModel}` : '',
          strategy: nextStrategy,
          reasoningEffort: nextEffort,
          finalReview: nextFinalReview,
          sessionSources: {
            enabled: typeof next.enabled === 'boolean' ? 'session' : 'default',
            strategy: nextHasStrategy ? 'session' : (globalHasStrategy ? 'remembered' : 'default'),
            route: nextHasRoute ? 'session' : (nextRoutePresent ? 'remembered' : 'none'),
            reasoningEffort: nextHasEffort ? 'session' : (nextEffort !== '' ? 'remembered' : 'default'),
            finalReview: nextHasFinalReview ? 'session' : 'default',
          },
        }
        const nextIsDefault = !next.provider && !next.model
          && typeof next.enabled !== 'boolean' && typeof next.strategy !== 'string'
          && typeof next.reasoningEffort !== 'string' && typeof next.finalReview !== 'boolean'
        const statusText = renderAdvisorStatus(updated, nextIsDefault)
        const snapshotMarker = lockedSnapshot !== undefined ? encodeSessionScopeSnapshot(lockedSnapshot) : ''
        return {
          kind: 'success',
          text: lockedSnapshot !== undefined
            ? `${statusText}\n\n${SESSION_SCOPE_MIGRATION_MARKER}${snapshotMarker !== '' ? `\n${snapshotMarker}` : ''}`
            : statusText,
        }
      }
      if (parsed.action === 'test') {
        if (current.provider === '' || current.model === '') {
          return { kind: 'error', text: 'Advisor test: no advisor model is configured.' }
        }
        if (typeof io.probeRoute !== 'function') {
          return { kind: 'error', text: 'Advisor test: probe is unavailable in this host.' }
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
            text: `Advisor test OK · ${result.route} · ${result.durationMs}ms${preview}`,
          }
        }
        const detail = [result?.reason, result?.code, result?.httpStatus].filter(Boolean).join(' / ') || 'failed'
        return {
          kind: 'error',
          text: `Advisor test failed · ${result?.route || `${current.provider}/${current.model}`} · ${result?.durationMs ?? 0}ms · ${detail}`,
        }
      }
      if (parsed.action === 'models') {
        if (typeof io.readCatalog !== 'function') {
          return { kind: 'error', text: 'Advisor models: the model catalog is unavailable in this host.' }
        }
        const catalog = await io.readCatalog()
        const groups = Array.isArray(catalog?.groups) ? catalog.groups : []
        if (groups.length === 0) {
          return {
            kind: 'error',
            text: `Advisor models: this host advertises no models (${catalog?.error ?? 'empty catalog'}).`,
          }
        }
        const lines = ['Models this host supports (pick one with /advisor <provider>/<model>):', ...renderCatalogLines(groups)]
        return { kind: 'success', text: lines.join('\n') }
      }
      if (parsed.action === 'on') {
        if (typeof sessionId !== 'string' || sessionId === '') {
          return { kind: 'error', text: 'Advisor: no current conversation to enable.' }
        }
        if (activeProvider === '' || activeModel === '') {
          return {
            kind: 'error',
            text: 'Advisor: choose an advisor model in this conversation first (`/advisor <provider>/<model>` or the chat capsule). `/advisor on` did not enable anything.',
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
        return {
          kind: 'success',
          text: renderAdvisorStatus({
            ...current,
            enabled: next.enabled === true,
            enabledReason: 'enabled',
            strategy: typeof next.strategy === 'string' && next.strategy !== '' ? next.strategy : strategyForSession,
            reasoningEffort: typeof next.reasoningEffort === 'string' && next.reasoningEffort !== '' ? next.reasoningEffort : reasoningEffortForSession,
            sessionSources: {
              ...sessionSources,
              enabled: 'session',
              strategy: typeof next.strategy === 'string' && next.strategy !== '' ? 'session' : sessionSources.strategy,
              route: typeof next.provider === 'string' && next.provider !== '' && typeof next.model === 'string' && next.model !== '' ? 'session' : sessionSources.route,
              reasoningEffort: typeof next.reasoningEffort === 'string' && next.reasoningEffort !== '' ? 'session' : sessionSources.reasoningEffort,
            },
          }, false) + `\n\n${SESSION_SCOPE_MIGRATION_MARKER}${snapshotMarker !== '' ? `\n${snapshotMarker}` : ''}`,
        }
      }
      if (parsed.action === 'off') {
        if (typeof sessionId !== 'string' || sessionId === '') {
          return { kind: 'error', text: 'Advisor: no current conversation to disable.' }
        }
        io.writeSession(sessionId, { enabled: false })
        return {
          kind: 'success',
          text: renderAdvisorStatus({
            ...current,
            enabled: false,
            enabledReason: 'session_off',
            sessionSources: { ...sessionSources, enabled: 'session' },
          }, false),
        }
      }
      if (parsed.action === 'reset') {
        if (typeof sessionId !== 'string' || sessionId === '') {
          return { kind: 'error', text: 'Advisor: no current conversation to reset.' }
        }
        io.resetSession(sessionId)
        const resetProvider = globalHasRoute ? global.provider : ''
        const resetModel = globalHasRoute ? global.model : ''
        const resetStrategy = globalHasStrategy ? global.strategy : 'breakthrough'
        const resetEffort = typeof global.reasoningEffort === 'string' ? global.reasoningEffort : ''
        return {
          kind: 'success',
          text: renderAdvisorStatus({
            ...current,
            enabled: false,
            enabledReason: 'session_not_enabled',
            provider: resetProvider,
            model: resetModel,
            route: resetProvider !== '' && resetModel !== '' ? `${resetProvider}/${resetModel}` : '',
            strategy: resetStrategy,
            reasoningEffort: resetEffort,
            finalReview: false,
            sessionSources: {
              enabled: 'default',
              strategy: globalHasStrategy ? 'remembered' : 'default',
              route: globalHasRoute ? 'remembered' : 'none',
              reasoningEffort: resetEffort !== '' ? 'remembered' : 'default',
              finalReview: 'default',
            },
          }, true),
        }
      }
      if (parsed.action === 'set') {
        if (typeof sessionId !== 'string') {
          return { kind: 'error', text: 'Advisor: no session to scope this model to.' }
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
        const nextHasEffort = typeof next.reasoningEffort === 'string' && next.reasoningEffort !== ''
        const clearedSetEffort = setEffortPatch !== undefined
        return {
          kind: 'success',
          text: renderAdvisorStatus({
            ...current,
            enabled: nextEnabled,
            enabledReason: nextEnabled ? 'enabled' : (next.enabled === false ? 'session_off' : 'session_not_enabled'),
            provider: next.provider,
            model: next.model,
            route: `${next.provider}/${next.model}`,
            reasoningEffort: nextHasEffort
              ? next.reasoningEffort
              : (clearedSetEffort ? '' : (typeof global.reasoningEffort === 'string' ? global.reasoningEffort : '')),
            sessionSources: {
              enabled: typeof next.enabled === 'boolean' ? 'session' : 'default',
              strategy: typeof next.strategy === 'string' && next.strategy !== '' ? 'session' : sessionSources.strategy,
              route: 'session',
              reasoningEffort: nextHasEffort ? 'session' : (clearedSetEffort ? 'default' : sessionSources.reasoningEffort),
            },
          }, false),
        }
      }
      return {
        kind: 'error',
        text: `Unrecognized advisor argument "${parsed.text}". Use on, off, status, test, models, reset, <provider>/<model>, ask <provider>/<model> [--effort <level>] <focus>, session ..., or audit [general|security|architecture|release|off|status].`,
      }
    },
  }
}
