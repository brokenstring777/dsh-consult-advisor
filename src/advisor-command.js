/**
 * `/advisor` 斜杠命令（对齐 MiniMax Code）。
 *
 * MiniMax 的 `/advisor` 与设置页的「顾问」开关是**同一个全局开关**：
 *   - 没有参数 / `on`：打开全局开关（已开则报告当前模型）
 *   - `off`：关闭全局开关
 *   - `status`：只读查看
 *   - `test`：发一条极短探活请求，验证当前顾问模型能否正常应答
 *   - `models`：列出当前宿主支持的 provider / model 清单（手机端没有原生选择器时的入口）
 *   - `<provider>/<model>` 或 `<model>`：给本会话指定顾问模型
 *   - `reset`：清掉本会话的模型覆盖，回到全局配置
 *   - `audit`：给**下一条人工消息**登记一次独立复核（只登记，不派发、不改全局开关）
 *   - `audit off|cancel|revoke|clear`：撤销登记
 *   - `audit status|show`：只读查看登记与本轮进展
 *
 * 写全局开关走宿主的 settings 服务（写进 profile patch 的 volatile 字段），
 * 因此不需要重启，设置页与模型菜单会同时跟着变。
 */

import {
  resolveEffectiveMaxOutputTokensWithMeta,
  resolveEffectiveReasoningEffort,
  resolveRouteCapacity,
} from './context-budget.js'
import { renderCatalogLines } from './dsh-go/model-catalog.js'
import { parseRouteText, parseSessionScopeCommand } from './session-scope.js'

/** 命令名（不含斜杠）。 */
export const COMMAND_NAME = 'advisor'

/** 命令描述。 */
const DESCRIPTION = 'Turn the advisor on or off, show the advisor model, list the models this host supports, or pick one for this session.'

/**
 * 解析 `/advisor` 的参数。
 * @param {string} rawInput 命令后的原文（含分隔空白）。
 * @returns {{action: 'status'|'on'|'off'|'reset'|'set'|'test'|'models'|'audit'|'audit-revoke'|'audit-status'|'bad', provider?: string, model?: string, text?: string}} 解析结果。
 */
export function parseAdvisorCommand(rawInput) {
  const text = typeof rawInput === 'string' ? rawInput.trim() : ''
  if (text === '') return { action: 'on' }
  const lower = text.toLowerCase()
  const sessionParsed = parseSessionScopeCommand(text)
  if (sessionParsed !== null) return { action: 'session', session: sessionParsed }
  // 独立复核（显式标记）：只登记、不派发、不改全局开关。
  if (lower === 'audit' || lower === 'audit on' || lower === 'audit mark') return { action: 'audit' }
  if (lower === 'audit off' || lower === 'audit cancel' || lower === 'audit revoke' || lower === 'audit clear') return { action: 'audit-revoke' }
  if (lower === 'audit status' || lower === 'audit show') return { action: 'audit-status' }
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
    headline = state.blockedByGlobalOff === true
      ? 'Advisor: off (blocked by global switch; this session preference is on). Run `/advisor on` to turn the global switch back on (same switch as Settings → 顾问).'
      : `Advisor: off. Run \`/advisor on\` to turn it back on (same switch as Settings → 顾问).`
  } else if (state.provider === '' || state.model === '') {
    headline = 'Advisor: on, but no advisor model is configured. Run `/advisor <provider>/<model>`.'
  } else {
    const suffix = isDefault ? ' (from settings)' : ' (this session)'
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
  const strategyName = typeof state.strategy === 'string' && state.strategy !== '' ? state.strategy : 'minimax'
  const finalReviewKnown = typeof state.finalReview === 'boolean'
  const proactiveSweep = strategyName === 'proactive'
  const triggerParts = [
    `strategy=${strategyName}`,
    `finalReview=${finalReviewKnown ? (state.finalReview ? 'on' : 'off') : 'unknown'}`,
    `proactive=${proactiveSweep ? 'on' : 'off'}`,
    `stuckNudge=${strategyName === 'breakthrough' ? 'on' : 'off'}`,
  ]
  if (proactiveSweep && finalReviewKnown && state.finalReview === false) {
    triggerParts.push(`proactiveEarlyStopFallback=${state.finalReviewProactiveFallback === true ? 'on' : 'off'}`)
  }
  lines.push(`Triggers: ${triggerParts.join(' · ')}`)
  if (state.sessionSources && typeof state.sessionSources === 'object') {
    const sources = state.sessionSources
    const enabledDesc = state.blockedByGlobalOff === true
      ? 'off (blocked by global; session=on)'
      : `${state.enabled ? 'on' : 'off'} (${sources.enabled})`
    lines.push(`Session scope: enabled=${enabledDesc} · strategy=${strategyName} (${sources.strategy}) · model=${state.provider && state.model ? `${state.provider}/${state.model}` : 'unset'} (${sources.route})`)
  }
  if (strategyName === 'breakthrough' && finalReviewKnown && state.finalReview === false) {
    lines.push('Warning: breakthrough + finalReview=off has NO automatic fallback — the only trigger is the main model calling consult_advisor after a reminder. Enable finalReview or switch strategy (e.g. proactive).')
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
  const auditRegistration = auditRegistrationState === 'none'
    ? 'none'
    : (auditRegistrationState === 'closed' && audit.terminal ? `closed (${audit.terminal})` : auditRegistrationState)
  lines.push(`Explicit audit: ${auditAvailability}${auditDetail !== '' ? ` (${auditDetail})` : ''} · auditPolicy=${auditPolicy} · route=${auditRoute} · lineage=${auditFamily} · usage: /advisor audit marks the next message · registration: ${auditRegistration}`)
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
  if (typeof state.fallbackRoute === 'string' && state.fallbackRoute.trim() !== '') {
    effectiveParts.push(`fallback=${state.fallbackRoute.trim()}`)
  }
  if (state.strictPhaseContract === true) {
    effectiveParts.push('phaseContract=strict')
  }
  let budgetMeta
  let unconstrainedMeta
  let routeCapacity
  if (typeof state.maxOutputTokens === 'number' && Number.isSafeInteger(state.maxOutputTokens) && state.maxOutputTokens > 0) {
    routeCapacity = typeof state.modelContextWindow === 'number' && Number.isSafeInteger(state.modelContextWindow) && state.modelContextWindow > 0
      ? { contextWindow: state.modelContextWindow, windowSource: 'config' }
      : undefined
    const budgetConfig = {
      maxOutputTokens: state.maxOutputTokens,
      maxOutputTokensExplicit: state.maxOutputTokensExplicit === true,
      maxInputTokens: state.maxInputTokens,
      maxInputTokensExplicit: state.maxInputTokensExplicit === true,
      reasoningEffort: state.reasoningEffort,
    }
    budgetMeta = resolveEffectiveMaxOutputTokensWithMeta({
      config: budgetConfig,
      routeCapacity,
      reasoningEffort: state.reasoningEffort,
      channel: 'tool',
    })
    unconstrainedMeta = resolveEffectiveMaxOutputTokensWithMeta({
      config: { ...budgetConfig, maxInputTokensExplicit: false },
      routeCapacity,
      reasoningEffort: state.reasoningEffort,
      channel: 'tool',
    })
    const clampNote = budgetMeta.dynamicClampedBy === 'max_input_tokens'
      ? '; dynamic target clamped by legacy maxInputTokens — remove maxInputTokens to unlock full output budget'
      : (budgetMeta.clampedBy === 'max_input_tokens'
        ? '; clamped by legacy maxInputTokens — remove maxInputTokens to unlock full output budget'
        : '')
    const hardClamp = budgetMeta.clampedBy === 'model_cap' || budgetMeta.clampedBy === 'context_window'
      || budgetMeta.dynamicClampedBy === 'model_cap' || budgetMeta.dynamicClampedBy === 'context_window'
    const hardCapSuffix = hardClamp
      ? ` (already at model/window hard cap ${budgetMeta.dynamicCandidate}; do not raise above it)`
      : ' (never set above the model hard cap)'
    const hintSuffix = budgetMeta.source === 'legacy_persisted_2048'
      ? (budgetMeta.explicitBelowDynamic && budgetMeta.dynamicCandidate > budgetMeta.maxTokens
        ? `; legacy persisted cap (dynamic target ${budgetMeta.dynamicCandidate}) — remove maxOutputTokens to use dynamic defaults${hardCapSuffix}`
        : `; legacy persisted cap — remove maxOutputTokens to use dynamic defaults${hardCapSuffix}`)
      : (budgetMeta.explicitBelowDynamic && budgetMeta.dynamicCandidate > budgetMeta.maxTokens
        ? `; explicit cap below dynamic target ${budgetMeta.dynamicCandidate} for reasoning — raise or remove maxOutputTokens${hardCapSuffix}`
        : '; config baseline (route capacity applied per call)')
    // 与实际派发对齐：若已有真实派发记录，用实际生效的 maxOutputTokens 显示，并在括号里说明配置基线与来源。
    const last = state.runtimeStatus?.lastOutputDispatch
    const actualMax = last && Number.isSafeInteger(last.maxOutputTokens) && last.maxOutputTokens > 0 ? last.maxOutputTokens : undefined
    if (actualMax !== undefined && actualMax !== budgetMeta.maxTokens) {
      effectiveParts.push(`maxOut=${actualMax} (actual dispatch ${last.maxOutputTokensSource ?? ''}; config baseline ${budgetMeta.maxTokens}, ${budgetMeta.source}${hintSuffix}${clampNote})`)
    } else if (actualMax !== undefined) {
      effectiveParts.push(`maxOut=${actualMax} (actual dispatch = config ${budgetMeta.source}${hintSuffix}${clampNote})`)
    } else {
      effectiveParts.push(`maxOut=${budgetMeta.maxTokens} (${budgetMeta.source}${hintSuffix}${clampNote})`)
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
    // 四项历史上限一次列全：每项给出当前值/来源、动态目标、绑定约束与移除指引。
    const dynamicTarget = budgetMeta.dynamicCandidate
    const unconstrainedTarget = unconstrainedMeta?.dynamicCandidate ?? dynamicTarget
    const binding = budgetMeta.clampedBy !== 'none'
      ? budgetMeta.clampedBy
      : (state.maxOutputTokensExplicit === true
        ? `explicit maxOutputTokens=${state.maxOutputTokens}`
        : (budgetMeta.dynamicClampedBy !== 'none' ? budgetMeta.dynamicClampedBy : 'none'))
    const inputBinding = budgetMeta.dynamicClampedBy === 'max_input_tokens' || budgetMeta.clampedBy === 'max_input_tokens'
    const hardBy = budgetMeta.dynamicClampedBy !== 'none'
      ? `clamped by ${budgetMeta.dynamicClampedBy}`
      : 'model capacity permitting'
    lines.push('Legacy caps & dynamic targets:')
    lines.push(`  - maxOutputTokens: configured=${state.maxOutputTokens}${state.maxOutputTokensExplicit === true ? ' (explicit)' : ' (implicit default)'}, effective=${budgetMeta.maxTokens}, dynamicTarget=${dynamicTarget}${unconstrainedTarget !== dynamicTarget ? ` (unclamped ${unconstrainedTarget}, ${hardBy})` : ` (${hardBy})`}, binding=${binding}; ` + (budgetMeta.source === 'legacy_persisted_2048' || budgetMeta.explicitBelowDynamic
      ? `remove maxOutputTokens (and maxInputTokens if it binds) to use the dynamic target; do not raise above the model hard cap${budgetMeta.dynamicClampedBy === 'model_cap' || budgetMeta.dynamicClampedBy === 'context_window' ? ` (${dynamicTarget})` : ''}`
      : (state.maxOutputTokensExplicit === true ? 'baseline is at/above the dynamic target; keep or remove it (never above the model hard cap)' : 'dynamic baseline in effect; no legacy output cap to remove')))
    lines.push(`  - maxInputTokens: ${state.maxInputTokensExplicit === true ? `configured=${state.maxInputTokens} (legacy validation cap); ${inputBinding ? `currently binds output at ${budgetMeta.dynamicCandidate}` : `not binding while maxOutputTokens=${state.maxOutputTokens} is lower`}${unconstrainedTarget !== budgetMeta.dynamicCandidate ? `; unconstrained dynamic target is ${unconstrainedTarget}` : ''}; remove maxInputTokens from config to drop this cap (do not replace it with a value above the model hard cap)` : `configured=${state.maxInputTokens ?? 'not set'} (not explicit; no legacy constraint to remove)`}`)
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
 * @param {(patch: object) => Promise<boolean>} io.writeGlobal 写全局开关/路由。
 * @param {() => Promise<{groups?: Array<object>, error?: string}>} [io.readCatalog] 读宿主模型目录。
 * @param {(input: object) => {kind: string, text: string}} [io.armAudit] 独立复核的标记/撤销/状态（不派发）。
 * @returns {object} CommandDefinition。
 */
export function createAdvisorCommand(io) {
  return {
    name: COMMAND_NAME,
    description: DESCRIPTION,
    input: { hint: 'on | off | status | test | reset | audit [off|status] | provider/model | session on|off|enabled <on|off|inherit>|inherit|strategy <mode|inherit>|model <provider/model|inherit>|reset|status' },
    recordInput: true,
    async handler(invocation) {
      const sessionId = invocation?.agent?.session?.id
      const parsed = parseAdvisorCommand(invocation?.rawInput ?? '')
      const global = io.readConfig()
      const session = typeof sessionId === 'string' ? (io.readSession(sessionId) ?? {}) : {}
      const stats = typeof sessionId === 'string' && typeof io.readStats === 'function' ? io.readStats(sessionId) : undefined
      const runtimeStatus = typeof sessionId === 'string' && typeof io.readRuntimeStatus === 'function'
        ? io.readRuntimeStatus(sessionId)
        : undefined
      const auditStatus = typeof sessionId === 'string' && typeof io.readAuditStatus === 'function'
        ? io.readAuditStatus(sessionId)
        : undefined
      const activeProvider = session.provider || global.provider
      const activeModel = session.model || global.model
      const globalEnabled = global.enabled === true
      const enabledForSession = globalEnabled && session.enabled !== false
      const blockedByGlobalOff = !globalEnabled && session.enabled === true
      const strategyForSession = typeof session.strategy === 'string' ? session.strategy : global.strategy
      const routePinned = typeof session.provider === 'string' || typeof session.model === 'string'
      const sessionSources = {
        enabled: typeof session.enabled === 'boolean' ? 'session' : 'global',
        strategy: typeof session.strategy === 'string' ? 'session' : 'global',
        route: routePinned ? 'session' : 'global',
      }
      const modelInfo = typeof io.readModelInfo === 'function' && activeProvider && activeModel
        ? io.readModelInfo(activeProvider, activeModel)
        : undefined
      const current = {
        enabled: enabledForSession,
        blockedByGlobalOff,
        provider: activeProvider,
        model: activeModel,
        modelInfo,
        route: routePinned ? `${activeProvider}/${activeModel}` : global.route,
        strategy: strategyForSession,
        sessionSources,
        reviewEverySteps: global.reviewEverySteps,
        finalReviewProactiveFallback: global.finalReviewProactiveFallback,
        maxEvents: global.maxEvents,
        maxEventsExplicit: global.maxEventsExplicit,
        scope: global.scope,
        mainModels: global.mainModels,
        contextMode: global.contextMode,
        contextModeExplicit: global.contextModeExplicit,
        privacyTier: global.privacyTier,
        confirmBeforeSend: global.confirmBeforeSend,
        finalReview: global.finalReview,
        finalReviewProactiveFallback: global.finalReviewProactiveFallback,
        auditPolicy: global.auditPolicy,
        auditFamilyPolicy: global.auditFamilyPolicy,
        auditDepth: global.auditDepth,
        auditTemplate: global.auditTemplate,
        fallbackRoute: global.fallbackRoute,
        strictPhaseContract: global.strictPhaseContract,
        reasoningEffort: global.reasoningEffort,
        modelContextWindow: global.modelContextWindow,
        maxOutputTokens: global.maxOutputTokens,
        maxOutputTokensExplicit: global.maxOutputTokensExplicit,
        maxInputTokens: global.maxInputTokens,
        maxInputTokensExplicit: global.maxInputTokensExplicit,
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

      if (parsed.action === 'audit' || parsed.action === 'audit-revoke' || parsed.action === 'audit-status') {
        if (typeof io.armAudit !== 'function') {
          return { kind: 'error', text: 'Advisor audit: this channel is unavailable in this host.' }
        }
        return io.armAudit({
          config: { ...global, enabled: current.enabled, strategy: current.strategy, provider: current.provider, model: current.model },
          route: { enabled: current.enabled, provider: current.provider, model: current.model },
          sessionId: typeof sessionId === 'string' ? sessionId : '',
          mode: parsed.action === 'audit' ? 'mark' : parsed.action === 'audit-revoke' ? 'revoke' : 'status',
        })
      }
      if (parsed.action === 'status') {
        return { kind: 'success', text: renderAdvisorStatus(current, isDefault) }
      }
      if (parsed.action === 'session') {
        const spec = parsed.session
        if (spec.kind === 'status') return { kind: 'success', text: renderAdvisorStatus(current, isDefault) }
        if (spec.kind === 'bad') {
          return { kind: 'error', text: `Advisor session: ${spec.error}. Use session on|off|enabled <on|off|inherit>|inherit|strategy <mode|inherit>|model <provider/model|inherit>|reset|status.` }
        }
        if (typeof sessionId !== 'string' || sessionId === '') {
          return { kind: 'error', text: 'Advisor session: no current session to scope this to.' }
        }
        if (spec.kind === 'reset') {
          io.resetSession(sessionId)
          const reset = {
            ...current,
            enabled: globalEnabled,
            blockedByGlobalOff: false,
            provider: global.provider,
            model: global.model,
            route: global.route,
            strategy: global.strategy,
            sessionSources: { enabled: 'global', strategy: 'global', route: 'global' },
          }
          return { kind: 'success', text: renderAdvisorStatus(reset, true) }
        }
        const patch = spec.kind === 'enabled' ? { enabled: spec.value }
          : spec.kind === 'strategy' ? { strategy: spec.value }
            : spec.value === undefined ? { provider: undefined, model: undefined }
              : { provider: spec.value.provider, model: spec.value.model }
        const next = io.writeSession(sessionId, patch)
        const nextProvider = next.provider || global.provider
        const nextModel = next.model || global.model
        const nextRoutePinned = typeof next.provider === 'string' || typeof next.model === 'string'
        const updated = {
          ...current,
          enabled: globalEnabled && next.enabled !== false,
          blockedByGlobalOff: !globalEnabled && next.enabled === true,
          provider: nextProvider,
          model: nextModel,
          route: nextRoutePinned ? `${nextProvider}/${nextModel}` : global.route,
          strategy: typeof next.strategy === 'string' ? next.strategy : global.strategy,
          sessionSources: {
            enabled: typeof next.enabled === 'boolean' ? 'session' : 'global',
            strategy: typeof next.strategy === 'string' ? 'session' : 'global',
            route: nextRoutePinned ? 'session' : 'global',
          },
        }
        const nextIsDefault = !next.provider && !next.model
          && typeof next.enabled !== 'boolean' && typeof next.strategy !== 'string'
        return { kind: 'success', text: renderAdvisorStatus(updated, nextIsDefault) }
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
          reasoningEffort: global.reasoningEffort,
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
        if (global.enabled !== true) {
          const ok = await io.writeGlobal({ enabled: true })
          if (!ok) return { kind: 'error', text: 'Advisor: could not write the global switch.' }
        }
        const effectiveEnabled = session.enabled !== false
        return {
          kind: 'success',
          text: renderAdvisorStatus({
            ...current,
            enabled: effectiveEnabled,
            blockedByGlobalOff: false,
            sessionSources: { ...sessionSources, enabled: typeof session.enabled === 'boolean' ? 'session' : 'global' },
          }, isDefault),
        }
      }
      if (parsed.action === 'off') {
        if (global.enabled === true) {
          const ok = await io.writeGlobal({ enabled: false })
          if (!ok) return { kind: 'error', text: 'Advisor: could not write the global switch.' }
        }
        return {
          kind: 'success',
          text: renderAdvisorStatus({
            ...current,
            enabled: false,
            blockedByGlobalOff: session.enabled === true,
            sessionSources: { ...sessionSources, enabled: typeof session.enabled === 'boolean' ? 'session' : 'global' },
          }, isDefault),
        }
      }
      if (parsed.action === 'reset') {
        if (typeof sessionId === 'string') io.resetSession(sessionId)
        return {
          kind: 'success',
          text: renderAdvisorStatus({
            ...current,
            enabled: globalEnabled,
            blockedByGlobalOff: false,
            provider: global.provider,
            model: global.model,
            route: global.route,
            strategy: global.strategy,
            sessionSources: { enabled: 'global', strategy: 'global', route: 'global' },
          }, true),
        }
      }
      if (parsed.action === 'set') {
        if (typeof sessionId !== 'string') {
          return { kind: 'error', text: 'Advisor: no session to scope this model to.' }
        }
        const next = io.writeSession(sessionId, {
          provider: parsed.provider,
          model: parsed.model,
          enabled: true,
        })
        return {
          kind: 'success',
          text: renderAdvisorStatus({
            ...current,
            enabled: globalEnabled,
            blockedByGlobalOff: !globalEnabled,
            provider: next.provider,
            model: next.model,
            route: `${next.provider}/${next.model}`,
            sessionSources: { enabled: 'session', strategy: sessionSources.strategy, route: 'session' },
          }, false),
        }
      }
      return {
        kind: 'error',
        text: `Unrecognized advisor argument "${parsed.text}". Use on, off, status, test, models, reset, <provider>/<model>, session ..., or audit [off|status].`,
      }
    },
  }
}
