/**
 * DSH Go 原生视图构建（工具卡 / 面板）。
 *
 * 纯函数：只吃插件已有的结果与统计，不读时间以外的外部状态。
 * 组件与预算对齐 DSH Go 的原生插件协议（`docs/plugins/components.md`）：
 * - 工具卡：≤ 8 KiB、40 节点、深度 6、单个 stack/row ≤ 16 子节点、文字 ≤ 2000 字；
 * - 面板：≤ 32 KiB、120 节点、深度 8、文字 ≤ 2000 字。
 *
 * 隐私边界：面板只推**聚合数字**，绝不推会话原文；
 * 工具卡里的建议正文本来就会作为工具结果进入对话记录，所以可以显示。
 */

import { MAX_EVIDENCE_REQUESTS } from '../advisor-protocol.js'
import { normalizeUsage } from '../usage.js'
import { hasInputTruncation, isFinalNoConcerns, reviewLimits } from '../result.js'
import { REASONING_EFFORT_LEVELS, STRATEGIES } from '../config.js'

/** 主模型与顾问同路由时，两个手机端面板共用的告警文案。 */
export const SAME_MODEL_WARNING_TEXT = '与主模型相同，本对话已自动跳过，请换其他顾问模型'

/** 协作模式分段选项（与 DSH Go 面板、/advisor session strategy 白名单一致）。 */
const STRATEGY_SEGMENT_OPTIONS = Object.freeze([
  { label: '疑难会诊', value: 'breakthrough' },
  { label: '节点把关', value: 'minimax' },
  { label: '定时巡检', value: 'proactive' },
])

/** 思考深度分段的「默认」项：清空会话级覆盖，回到适配器默认。 */
const EFFORT_DEFAULT_OPTION = Object.freeze({ label: '默认', value: '__default__' })

/** 全部合法思考深度档位（上游固定英文名，不汉化）。 */
function effortLevelOptions(levels) {
  return levels.map(level => ({ label: level, value: level }))
}

function inputTruncationText(info) {
  const causes = Array.isArray(info?.causes) ? info.causes : []
  const count = n => Number.isSafeInteger(n) && n > 0 ? `（${n} 条）` : ''
  const parts = []
  if (causes.includes('message_clip')) parts.push(`单条消息超限${count(info.contentClippedMessages)}`)
  if (causes.includes('args_clip')) parts.push(`工具参数超限${count(info.argsClippedMessages)}`)
  if (causes.includes('budget_trim')) {
    const omitted = count(info.omittedMessages)
    parts.push(omitted ? `总预算不足，已省略消息${omitted}` : '消息已裁剪以满足总预算')
  }
  if (causes.includes('edited_clip')) parts.push('改稿超限')
  return `顾问输入已截断：${parts.join('；') || '具体原因未知'}。`
}

function outputTruncationText(info) {
  const causes = Array.isArray(info?.causes) ? info.causes : []
  const parts = []
  const hasTrunc = causes.includes('max_tokens') || causes.includes('collection_limit') || causes.includes('local_clip')
  const hasIncomplete = causes.includes('provider_error') || causes.includes('stream_failed')
    || causes.includes('no_terminal_state') || causes.includes('unexpected_finish')
  if (causes.includes('max_tokens')) parts.push('达到模型输出上限（max_tokens）')
  if (causes.includes('collection_limit')) parts.push('达到响应流收集上限')
  if (causes.includes('local_clip')) parts.push('达到插件本地正文上限')
  if (causes.includes('provider_error')) parts.push('上游报错中断（已保留部分正文）')
  if (causes.includes('stream_failed')) parts.push('响应流中途异常（已保留部分正文）')
  if (causes.includes('no_terminal_state')) parts.push('响应缺少正常终态（已保留部分正文）')
  if (causes.includes('unexpected_finish')) parts.push('响应返回异常终态（已保留部分正文）')
  if (parts.length === 0) return '顾问输出在上限处被截断。'
  const prefix = hasTrunc ? '顾问输出已截断：' : (hasIncomplete ? '顾问输出不完整：' : '顾问输出已截断：')
  return `${prefix}${parts.join('；')}。`
}

const BATCH_SKIP_TEXT = Object.freeze({
  disabled_by_config: '历史兼容：旧配置曾关闭多批审阅；多批分段审阅已移除，现统一单包发送',
  disabled_by_strategy: '当前上下文策略仅用单包',
  exceeds_max_batches: '预计批数超过上限',
  session_call_budget_exceeded: '会话调用次数不足',
  daily_call_budget_exceeded: '每日调用次数不足',
  session_token_budget_exceeded: '会话 token 预算不足',
  daily_token_budget_exceeded: '每日 token 预算不足',
  session_budget_exceeded: '会话预算已用尽',
  daily_budget_exceeded: '每日预算已用尽',
  user_edited: '用户改稿后按单包发送',
  insufficient_budget: '分批预算不足',
  insufficient_turn_quota: '本轮额度不足',
  insufficient_capacity: '模型可用窗口不足',
  batch_window_too_small: '单批窗口过小',
  no_chunks_needed: '无需拆分证据',
  empty_inventory: '无可审阅证据',
  planning_failed: '分批规划失败',
  fallback_single_only: '备用路由仅用单包',
  automatic_channel: '自动审阅仅用单包',
})

function coverageCardDetails(coverage) {
  if (!coverage) return ''
  const parts = []
  const add = (label, omitted, clipped) => {
    const counts = []
    if (omitted > 0) counts.push(`省略 ${omitted} 条`)
    if (clipped > 0) counts.push(`裁剪 ${clipped} 条`)
    if (counts.length) parts.push(label + counts.join('、'))
  }
  add('背景', coverage.omittedBackground, coverage.clippedBackground)
  add('可选历史', coverage.omittedOptional, coverage.clippedOptional)
  if (coverage.compactedOptional > 0 && !coverage.omittedOptional && !coverage.clippedOptional) {
    parts.push(`压缩历史 ${coverage.compactedOptional} 条`)
  }
  if (Object.hasOwn(BATCH_SKIP_TEXT, coverage.batchSkipReason)) {
    parts.push(`未分批：${BATCH_SKIP_TEXT[coverage.batchSkipReason]}`)
    if (coverage.plannedBatches > 0) parts.push(`预计 ${coverage.plannedBatches} 批${coverage.maxBatches > 0 ? `，上限 ${coverage.maxBatches} 批` : ''}`)
  }
  if (Number.isSafeInteger(coverage.totalDispatches)) parts.push(`实际派发 ${coverage.totalDispatches} 次`)
  return parts.length ? ` · ${parts.join(' · ')}` : ''
}

function coverageCardText(coverage, advisorInsufficient) {
  if (!coverage || typeof coverage !== 'object') return ''
  const synthNote = (coverage.batchesPlanned ?? 1) <= 1 ? ''
    : coverage.synthesisSawDraft === true ? ' · 综合见助手原稿和各批发现，未见完整分块' : ' · 综合仅见各批发现'
  const condensedNote = Array.isArray(coverage.gaps) && coverage.gaps.includes('synthesis_condensed')
    ? ' · 综合输入已浓缩'
    : ''
  const missingPart = Array.isArray(coverage.missingRefs) && coverage.missingRefs.length > 0
    ? ` · 缺 ${coverage.missingRefs.slice(0, 3).join('、')}`
    : ''
  if (advisorInsufficient) {
    if (coverage.unknownDenominator) return `顾问判断证据不足 · 覆盖未知${synthNote}`
    if (coverage.emptyInventory) return '顾问判断证据不足 · 无可审阅证据'
    return `顾问判断证据不足 · 必要证据 ${coverage.requiredCovered ?? 0}/${coverage.requiredTotal ?? 0}${missingPart}${condensedNote}${synthNote}`
  }
  if (coverage.emptyInventory) return '无可审阅证据'
  if (coverage.unknownDenominator) return `部分审阅 · 覆盖未知（事件超窗）${synthNote}`
  if (coverage.status === 'complete') {
    return `单次审阅 · 必要证据 ${coverage.requiredCovered ?? 0}/${coverage.requiredTotal ?? 0}`
  }
  if (coverage.status === 'compacted') {
    return `必要证据 ${coverage.requiredCovered ?? 0}/${coverage.requiredTotal ?? 0}`
  }
  if (coverage.status === 'chunked_complete') {
    const chunks = Math.max(1, (coverage.batchesPlanned ?? 2) - 1)
    return `分批审阅 · ${chunks}/${chunks} 块 · 必要证据 ${coverage.requiredCovered ?? 0}/${coverage.requiredTotal ?? 0}${synthNote}`
  }
  return `部分审阅 · 必要证据 ${coverage.requiredCovered ?? 0}/${coverage.requiredTotal ?? 0}${missingPart}${condensedNote}${synthNote}`
}

/**
 * 建议正文在工具卡里的字数上限（中文一字 3 字节，留足 8 KiB 预算）。 */
const ADVICE_CHARS = 1200

/** 工具卡单条只读证据追问的字数上限（严守 8 KiB 卡片预算）。 */
const EVIDENCE_CARD_LINE_CHARS = 120

function clipCardLine(text, maxChars = EVIDENCE_CARD_LINE_CHARS) {
  if (text.length <= maxChars) return text
  let cut = Math.max(1, maxChars - 1)
  const last = text.charCodeAt(cut - 1)
  if (last >= 0xd800 && last <= 0xdbff && cut > 1) cut -= 1
  return `${text.slice(0, cut).trimEnd()}…`
}

function formatEvidenceCardText(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return ''
  const items = raw
    .filter(item => item !== null && typeof item === 'object' && typeof item.target === 'string' && item.target.trim() !== '')
    .slice(0, MAX_EVIDENCE_REQUESTS)
  if (items.length === 0) return ''
  const lines = items.map(item => {
    const target = item.target.replace(/\s+/g, ' ').trim()
    const check = typeof item.check === 'string' ? item.check.replace(/\s+/g, ' ').trim() : ''
    return clipCardLine(`• ${target}${check ? `（检查：${check}）` : ''}`, EVIDENCE_CARD_LINE_CHARS)
  })
  return `顾问建议补充只读证据（${items.length} 项）：\n${lines.join('\n')}`
}

/**
 * 顾问结果状态 → 卡片标题后缀、语气与说明。
 * @type {Record<string, {label: string, tone: string, hint: string}>}
 */
const STATUS_VIEW = Object.freeze({
  ok: { label: '顾问复核', tone: 'info', hint: '顾问已给出书面建议。' },
  not_applicable: { label: '未发送', tone: 'muted', hint: '本轮没有匹配的顾问请求，未发送任何内容。' },
  blocked_content: { label: '已拦截', tone: 'warn', hint: '内容策略拦截，未发送任何内容。' },
  not_confirmed: { label: '未确认', tone: 'muted', hint: '未获确认，未发送任何内容。' },
  busy: { label: '并发已满', tone: 'muted', hint: '并发已满，未发送任何内容。' },
  turn_limit: { label: '本轮限额', tone: 'muted', hint: '本轮已用过一次顾问请求。' },
  stale: { label: '会话已变', tone: 'muted', hint: '确认期间会话已变化，请重新发起。' },
  cancelled: { label: '已取消', tone: 'muted', hint: '请求已取消。' },
  timeout: { label: '已超时', tone: 'warn', hint: '请求超时。' },
  unavailable: { label: '路由不可用', tone: 'bad', hint: '顾问路由不可用。' },
  truncated: { label: '已截断', tone: 'warn', hint: '顾问输出被截断。' },
  invalid_output: { label: '输出无效', tone: 'warn', hint: '顾问输出为空，未采用。' },
})

/**
 * 裁决 → 语气。
 * @type {Record<string, string>}
 */
const VERDICT_TONE = Object.freeze({
  on_track: 'good',
  issues_found: 'warn',
  insufficient_evidence: 'info',
})

/**
 * 把顾问正文里的块级 Markdown（标题、表格）整理成适合手机 `text` 节点的紧凑文本，
 * 围栏代码块内部原样保留。
 * @param {string} raw 原始建议文本。
 * @returns {string} 整理后的文本。
 */
function formatAdviceForCard(raw) {
  if (typeof raw !== 'string') return ''
  const lines = raw.split(/\r?\n/)
  const out = []
  let inFence = false

  for (const line of lines) {
    const trimmed = line.trim()
    if (/^```/.test(trimmed)) {
      inFence = !inFence
      out.push(line)
      continue
    }
    if (inFence) {
      out.push(line)
      continue
    }
    if (/^\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(trimmed)) {
      continue
    }
    if (/^\|.*\|$/.test(trimmed)) {
      const cells = trimmed.slice(1, -1).split('|').map(cell => cell.trim()).filter(Boolean)
      if (cells.length === 0) continue
      out.push(cells.length >= 2 ? `• ${cells[0]}：${cells.slice(1).join(' · ')}` : `• ${cells[0]}`)
      continue
    }
    const heading = trimmed.match(/^#{1,6}\s+(.+)$/)
    if (heading) {
      const title = heading[1].replace(/^\*\*(.+)\*\*$/, '$1').trim()
      out.push(`**${title}**`)
      continue
    }
    out.push(line)
  }

  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * 把一条建议正文裁到工具卡能装下的字数。
 * @param {string} text 建议正文。
 * @returns {{text: string, truncated: boolean}} 裁剪结果。
 */
function clipAdvice(text) {
  const formatted = formatAdviceForCard(text)
  if (formatted.length <= ADVICE_CHARS) return { text: formatted, truncated: false }
  return { text: `${formatted.slice(0, ADVICE_CHARS - 1)}…`, truncated: true }
}

/**
 * 数字 → 便于手机读的一行文本（带千分位）。
 *
 * 拿不到数据时返回 `—`，**不返回 0**：缺数据不等于零，
 * 显示一个编造的 0 比留空更糟。
 * @param {number|undefined} value 数值。
 * @returns {string} 文本。
 */
function formatCount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return Math.round(value).toLocaleString('en-US')
}

/**
 * 毫秒 → 时长文本。
 * @param {number|undefined} ms 毫秒。
 * @returns {string} 文本。
 */
function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

/**
 * 工具卡标题：一行说清「谁在什么模型上做了什么」。
 * @param {object} value 工具结果值。
 * @returns {string} 标题。
 */
function cardTitle(value) {
  const status = typeof value?.status === 'string' ? value.status : ''
  const meta = STATUS_VIEW[status]
  if (!meta) return '顾问复核'
  const route = typeof value.route === 'string' && value.route.length > 0 ? value.route : ''
  const base = status === 'ok' ? '顾问复核' : meta.label
  return route === '' ? base : `${base} · ${route}`
}

/**
 * 构建 `consult_advisor` 的原生工具卡视图。
 * @param {unknown} args 工具参数（区分显式终审与其他咨询）。
 * @param {object} value 工具结果值。
 * @returns {object} 视图树。
 */
export function advisorCardView(args, value) {
  const status = typeof value?.status === 'string' ? value.status : ''
  const meta = STATUS_VIEW[status] ?? { label: '顾问复核', tone: 'muted', hint: '' }
  const children = []

  if (status === 'ok') {
    const limits = reviewLimits(value)
    const covLine = coverageCardText(value.coverage, limits.advisor) + coverageCardDetails(value.coverage)
    if (covLine !== '') children.push({ type: 'text', text: covLine, tone: 'muted' })
    const inputLabels = { privacy_summary: '隐私摘要限制了审阅范围', empty_inventory: '无可审阅证据', images_missing: '未包含全部图片' }
    const details = []
    const otherInputs = limits.input.filter(key => key !== 'input_truncated' && !(key === 'empty_inventory' && value.coverage?.emptyInventory))
    if (otherInputs.length) details.push(`输入缺口：${otherInputs.map(key => inputLabels[key]).join('；')}。`)
    if (hasInputTruncation(value)) {
      details.push(inputTruncationText(value.inputTruncation))
    }
    if (limits.output) {
      const mergedCauses = [
        ...(Array.isArray(value.outputTruncation?.causes) ? value.outputTruncation.causes : []),
        ...(Array.isArray(value.partialReasons) ? value.partialReasons : []),
      ]
      details.push(outputTruncationText({ ...(value.outputTruncation ?? {}), causes: [...new Set(mergedCauses)] }))
    }
    if (limits.advisor && !covLine) details.push('顾问判断证据不足。')
    if (limits.unspecified) details.push('证据不足，具体原因未记录。')
    if (value.partial && !details.length && !covLine) details.push('审阅不完整，仅供参考。')
    const hasNitFiltered = Number.isInteger(value.nitFilteredCount) && value.nitFilteredCount > 0
    const clipped = clipAdvice(typeof value.advice === 'string' ? value.advice : '')
    const evidenceText = formatEvidenceCardText(value.evidenceRequests)
    if (hasNitFiltered && (clipped.text.length > 0 || evidenceText !== '')) {
      details.push(`已过滤 ${value.nitFilteredCount} 条低严重度建议（[nit]）。`)
    }
    if (details.length) children.push({ type: 'text', text: details.join(' '), tone: 'muted' })
    if (clipped.text.length > 0) {
      children.push({
        type: 'text',
        text: clipped.truncated ? `${clipped.text}\n（建议较长，卡片里只显示开头）` : clipped.text,
      })
    } else if (evidenceText === '') {
      const text = isFinalNoConcerns(args, value) || value?.finalOutcome === 'no_concerns'
        ? (hasNitFiltered
          ? `顾问仅提出 ${value.nitFilteredCount} 条低严重度建议（[nit]），已静默过滤。`
          : '顾问在本次审阅范围内未提出问题。')
        : '顾问没有留下正文。'
      children.push({ type: 'text', text, tone: 'muted' })
    }
    if (evidenceText !== '') {
      children.push({ type: 'text', text: evidenceText, tone: 'muted' })
    }
    const row = { type: 'row', children: [] }
    if (typeof value.durationMs === 'number') {
      row.children.push({ type: 'metric', label: '耗时', value: formatDuration(value.durationMs) })
    }
    const usage = normalizeUsage(value.usage)
    if (usage !== undefined) {
      row.children.push({ type: 'metric', label: '顾问 tokens', value: formatCount(usage.totalTokens) })
    }
    if (row.children.length > 0) children.push(row)
  } else {
    // 失败：先给用户一句「这一轮没给出意见」，再给机器可读的原因。
    const failureText = typeof value?.failureText === 'string' && value.failureText !== ''
      ? value.failureText
      : meta.hint
    children.push({ type: 'text', text: failureText, tone: meta.tone === 'bad' ? 'bad' : 'muted' })
    const reason = typeof value?.reason === 'string' ? value.reason : ''
    const code = typeof value?.code === 'string' ? value.code : ''
    if (reason.length > 0 || code.length > 0) {
      const detail = reason.length > 0 && code.length > 0
        ? `${reason} (${code})`
        : (reason || code)
      children.push({ type: 'text', text: `原因：${detail}`, tone: 'muted' })
    }
    if (code === 'AUX_DISABLED') {
      children.push({
        type: 'text',
        text: '提示：目标路由关闭了 allowAuxiliary，请在对应模型插件里放行或开启。',
        tone: 'warn',
      })
    }
  }

  return {
    type: 'stack',
    title: cardTitle(value),
    children: children.length > 0 ? children : [{ type: 'text', text: meta.hint, tone: 'muted' }],
  }
}

/**
 * 构建顾问统计面板的视图（只含聚合数字）。
 * @param {{enabled: boolean, strategy: string, provider: string, model: string}} config 当前配置。
 * @param {object|undefined} stats 会话统计快照。
 * @param {{scope: string, sessionId?: string}} globalStats 全局统计快照。
 * @returns {object} 视图树。
 */
export function advisorPanelView(config, stats, globalStats) {
  const s = stats ?? {}
  const g = globalStats ?? {}
  const strategyLabel = {
    minimax: '节点把关',
    breakthrough: '疑难会诊',
    proactive: '定时巡检',
  }[config.strategy] ?? config.strategy
  const route = config.provider === '' || config.model === ''
    ? '（未设置）'
    : `${config.provider}/${config.model}`

  const effortLabel = typeof config.reasoningEffort === 'string' && config.reasoningEffort.length > 0
    ? config.reasoningEffort
    : '默认'

  const items = [
    ['顾问开关', config.enabled ? '开' : '关'],
    ['顾问路由', route],
    ['推理强度', effortLabel],
    ['协作模式', strategyLabel],
    ['本会话调用', formatCount(s.totalCalls)],
    ['成功 / 失败', `${formatCount(s.okCalls)} / ${formatCount(s.failedCalls)}`],
    ['巡检次数', formatCount(s.proactiveCalls)],
    ['收尾复核', formatCount(s.finalReviewCalls)],
    ['审阅有建议', formatCount(s.finalReviewAdvices)],
    ['顾问 tokens', formatCount(s.totalTokens)],
    ['主模型 tokens', formatCount(s.mainTotalTokens)],
    ['缓存读取', formatCount(s.mainCacheReadTokens)],
    ['本会话顾问耗时', formatDuration(s.totalDurationMs)],
    ['本次运行会话数', formatCount(g.sessionCount)],
  ]

  // 预算状态：只有在配了上限时才占一行，避免「0 = 不限」占位。
  const budget = s.budget
  if (budget !== undefined && budget !== null) {
    if (budget.limitSessionCalls > 0) {
      items.push(['本会话额度', `${formatCount(budget.sessionCalls)} / ${formatCount(budget.limitSessionCalls)}`])
    }
    if (budget.limitDayCalls > 0) {
      items.push(['今日额度', `${formatCount(budget.dayCalls)} / ${formatCount(budget.limitDayCalls)}`])
    }
    if (budget.sessionTripped === true || budget.dayTripped === true) {
      items.push(['预算', budget.dayTripped === true ? '已达每日上限，已停发' : '已达会话上限，已停发'])
    }
  }

  return {
    type: 'stack',
    title: '顾问控制与统计',
    children: [
      { type: 'keyValue', items },
      ...(config.enabled === true && config.sameModelAsMain === true
        ? [{ type: 'text', text: SAME_MODEL_WARNING_TEXT, tone: 'warn' }]
        : []),
      {
        type: 'actions',
        items: [
          { label: config.enabled ? '关闭顾问' : '开启顾问', action: 'toggle-enabled', style: 'primary' },
          { label: '选择顾问模型', action: 'open-model-picker' },
          { label: '复制统计', action: 'copy-stats' },
          { label: '测试连通', action: 'test-advisor' },
        ],
      },
      {
        type: 'text',
        text: '协作模式',
        tone: 'muted',
      },
      {
        type: 'options',
        id: 'advisor-strategy',
        selected: config.strategy || 'minimax',
        options: [
          { label: '节点把关', description: '关键节点把关，均衡介入', value: 'minimax' },
          { label: '疑难会诊', description: '仅遇难题求助，不拖慢普通回复', value: 'breakthrough' },
          { label: '定时巡检', description: '按步定时巡查，介入更频', value: 'proactive' },
        ],
      },
      {
        type: 'text',
        text: '推理强度',
        tone: 'muted',
      },
      {
        type: 'options',
        id: 'advisor-effort',
        selected: typeof config.reasoningEffort === 'string' && config.reasoningEffort.length > 0
          ? config.reasoningEffort
          : '__default__',
        options: [
          { ...EFFORT_DEFAULT_OPTION, description: '使用适配器默认思考深度' },
          ...effortLevelOptions(REASONING_EFFORT_LEVELS),
        ],
      },
      {
        type: 'text',
        text: '收尾复核',
        tone: 'muted',
      },
      {
        type: 'options',
        id: 'advisor-final-review',
        selected: config.finalReview === true ? 'on' : 'off',
        options: [
          { label: '开启', description: '收尾时请顾问复核一次，额外等待约 20–60 秒；无硬伤时静默', value: 'on' },
          { label: '关闭', description: '只在主模型自己主动询问时才会请顾问', value: 'off' },
        ],
      },
      {
        type: 'text',
        text: '开关、模型、协作模式、思考深度与收尾复核均按当前对话生效，可直接在手机端点选，也可发送 /advisor 命令。统计仅含聚合数字。',
        tone: 'muted',
      },
    ],
  }
}

/**
 * 面板数据源：统计面板的数据（供复制动作与未来的绑定视图使用）。
 * @param {{enabled: boolean, strategy: string, provider: string, model: string}} config 当前配置。
 * @param {object|undefined} stats 会话统计快照。
 * @param {object|undefined} globalStats 全局统计快照。
 * @returns {object} 数据对象。
 */
export function advisorPanelData(config, stats, globalStats) {
  const s = stats ?? {}
  const g = globalStats ?? {}
  return {
    enabled: config.enabled,
    provider: config.provider ?? '',
    model: config.model ?? '',
    strategy: config.strategy,
    reasoningEffort: config.reasoningEffort ?? '',
    finalReview: config.finalReview === true,
    sameModelAsMain: config.sameModelAsMain === true,
    hasSession: config.hasSession !== false,
    route: config.provider === '' || config.model === '' ? '' : `${config.provider}/${config.model}`,
    totalCalls: s.totalCalls ?? 0,
    okCalls: s.okCalls ?? 0,
    failedCalls: s.failedCalls ?? 0,
    proactiveCalls: s.proactiveCalls ?? 0,
    advisorTokens: s.totalTokens ?? 0,
    mainTokens: s.mainTotalTokens ?? 0,
    // credits 折算需要 profile 里的 creditMultiplier，宿主不暴露它，
    // 插件侧也还没接线（estimateCredits 未被调用）——所以这里**不给**这个数，
    // 免得显示一个恒为 0 的编造值。
    sessionCount: g.sessionCount ?? 0,
  }
}

/** DSH Go 每个 list 组件的协议条目上限为 50 项。 */
const MAX_LIST_ITEMS = 50

/**
 * 精简服务商展示名：去掉尾部冗余括号说明，不再额外拼接 `(providerId)`。
 * 若去掉括号后过短，则保留原展示名。
 *
 * @param {object|undefined} group 宿主模型目录分组。
 * @param {string} [fallbackId=''] 回退的 provider id。
 * @returns {string} 精简后的服务商展示名。
 */
export function shortProviderName(group, fallbackId = '') {
  const id = typeof group?.id === 'string' && group.id.trim().length > 0
    ? group.id.trim()
    : (typeof fallbackId === 'string' ? fallbackId.trim() : '')
  const raw = typeof group?.name === 'string' && group.name.trim().length > 0
    ? group.name.trim()
    : id
  if (raw === '') return ''
  const stripped = raw.replace(/\s*[（(][^()（）]{1,80}[）)]\s*$/u, '').trim()
  return stripped.length >= 2 ? stripped : raw
}

/**
 * 精简模型展示名：优先展示干净的模型名称，不再拼接 `· modelId`。
 *
 * @param {object|undefined} model 宿主模型条目。
 * @param {string} [fallbackId=''] 回退的 model id。
 * @returns {string} 精简后的模型展示名。
 */
export function shortModelName(model, fallbackId = '') {
  const id = typeof model?.id === 'string' && model.id.trim().length > 0
    ? model.id.trim()
    : (typeof fallbackId === 'string' ? fallbackId.trim() : '')
  const raw = typeof model?.name === 'string' && model.name.trim().length > 0
    ? model.name.trim()
    : id
  if (raw === '') return ''
  if (id !== '' && raw !== id) {
    const escapedId = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const stripped = raw.replace(new RegExp(`\\s*[（(]${escapedId}[）)]\\s*$`, 'i'), '').trim()
    if (stripped.length >= 2) return stripped
  }
  return raw
}

/**
 * 把列表裁剪到协议上限（保留当前选中项，避免触发截断告警）。
 * @param {Array<object>} items 原始条目。
 * @param {number} selectedIndex 当前选中项下标（不存在时传 -1）。
 * @returns {{items: Array<object>, clipped: boolean}} 裁剪后的条目与是否裁剪标记。
 */
function clipListItems(items, selectedIndex) {
  if (items.length <= MAX_LIST_ITEMS) return { items, clipped: false }
  const sliced = items.slice(0, MAX_LIST_ITEMS)
  if (selectedIndex >= MAX_LIST_ITEMS && selectedIndex < items.length) {
    sliced[MAX_LIST_ITEMS - 1] = items[selectedIndex]
  }
  return { items: sliced, clipped: true }
}

/**
 * 构建「顾问模型」面板的视图（主屏 + 下级服务/模型目录钻取）。
 *
 * - `step === 'home'`（默认）：单屏清爽布局，包含状态摘要与双开关分组卡、
 *   「选择服务 / 选择模型」下级目录入口卡、以及 2×3 规整 `segmented` 思考深度。
 * - `step === 'providers'`：下级目录——单列服务商列表（保留所有服务含 0 模型项）。
 * - `step === 'models'`：下级目录——当前服务下的单列模型列表。
 *
 * @param {{enabled: boolean, finalReview?: boolean, reasoningEffort?: string, strategy: string, provider: string, model: string}} config 当前配置。
 * @param {Array<object>} groups 宿主模型目录分组。
 * @param {{step?: 'home'|'providers'|'models', modelInfo?: object}} [options] 面板视图导航状态与当前模型元数据。
 * @returns {object} 视图树。
 */
export function advisorModelPickerView(config, groups, options = {}) {
  const list = Array.isArray(groups) ? groups : []
  const step = options?.step === 'providers' || options?.step === 'models' ? options.step : 'home'
  const finalReviewOn = config.finalReview === true
  const effortValue = typeof config.reasoningEffort === 'string' && config.reasoningEffort.length > 0
    ? config.reasoningEffort
    : '__default__'
  const strategyValue = STRATEGIES.includes(config.strategy) ? config.strategy : 'breakthrough'

  const validGroups = list.filter(group => group !== null && typeof group === 'object' && typeof group.id === 'string' && group.id.trim() !== '')
  const currentGroup = validGroups.find(group => group.id === config.provider)
  const currentModels = Array.isArray(currentGroup?.models)
    ? currentGroup.models.filter(model => model !== null && typeof model === 'object' && typeof model.id === 'string' && model.id.trim() !== '')
    : []
  const currentModelObj = currentModels.find(model => model.id === config.model)

  // 思考深度：优先用当前模型声明的档位子集；未声明（或声明里没有合法档位）时回退全部档位。
  const rawEfforts = Array.isArray(options?.modelInfo?.reasoning?.efforts)
    ? options.modelInfo.reasoning.efforts
    : currentModelObj?.reasoning?.efforts
  const declaredEfforts = Array.isArray(rawEfforts)
    ? rawEfforts
      .map(item => (typeof item === 'string' ? item : item !== null && typeof item === 'object' ? item.id : undefined))
      .filter((item, index, list) => REASONING_EFFORT_LEVELS.includes(item) && list.indexOf(item) === index)
    : []
  const effortLevels = declaredEfforts.length > 0 ? declaredEfforts : [...REASONING_EFFORT_LEVELS]
  if (effortValue !== '__default__' && !effortLevels.includes(effortValue)) effortLevels.push(effortValue)
  const effortOptions = [EFFORT_DEFAULT_OPTION, ...effortLevelOptions(effortLevels)]

  const currentProviderLabel = config.provider === ''
    ? ''
    : shortProviderName(currentGroup, config.provider)
  const currentModelLabel = config.model === ''
    ? ''
    : shortModelName(currentModelObj, config.model)

  if (step === 'providers') {
    const children = [
      {
        type: 'actions',
        items: [{ label: '← 返回', action: 'go-home', style: 'plain' }],
      },
      {
        type: 'row',
        style: { gap: 'S' },
        children: [
          { type: 'text', text: '选择服务', style: { size: 'subtitle', weight: 'semibold' } },
          { type: 'badge', text: `${validGroups.length} 个`, tone: 'muted' },
        ],
      },
    ]

    if (validGroups.length === 0) {
      children.push({
        type: 'emptyState',
        title: '暂无可用服务',
        message: '当前宿主未提供模型目录（ctx.llm 未暴露 listProviders / listModels）。',
        icon: 'server',
        action: { label: '返回', action: 'go-home' },
      })
      return { type: 'stack', v: 2, accent: 'app', title: '选择服务', style: { gap: 'S' }, children }
    }

    const nameCounts = new Map()
    for (const group of validGroups) {
      const label = shortProviderName(group, group.id)
      nameCounts.set(label, (nameCounts.get(label) ?? 0) + 1)
    }

    let selectedIndex = -1
    const providerItems = validGroups.map((group, idx) => {
      const providerId = group.id
      const label = shortProviderName(group, providerId)
      const models = Array.isArray(group.models) ? group.models : []
      const isCurrent = providerId === config.provider
      if (isCurrent) selectedIndex = idx
      const duplicate = (nameCounts.get(label) ?? 0) > 1
      return {
        title: label,
        ...(duplicate && label !== providerId ? { subtitle: providerId } : {}),
        trailing: isCurrent ? `当前 · ${models.length} 个` : `${models.length} 个`,
        ...(isCurrent ? { icon: 'check', tone: 'good' } : {}),
        action: { id: 'advisor-provider', args: { value: providerId } },
      }
    })

    const { items, clipped } = clipListItems(providerItems, selectedIndex)
    children.push({
      type: 'stack',
      style: { card: 'surface', padding: 'S' },
      children: [{ type: 'list', items }],
    })
    if (clipped) {
      children.push({
        type: 'text',
        text: `已展示前 ${MAX_LIST_ITEMS} 个服务，其余可发送 /advisor <provider>/<model> 指定。`,
        tone: 'muted',
        style: { size: 'caption', maxLines: 1 },
      })
    }
    return { type: 'stack', v: 2, accent: 'app', title: '选择服务', style: { gap: 'S' }, children }
  }

  if (step === 'models') {
    const headerTitle = currentProviderLabel || '选择模型'
    const children = [
      {
        type: 'actions',
        items: [
          { label: '← 返回', action: 'go-home', style: 'plain' },
          { label: '切换服务', icon: 'server', action: 'open-providers', style: 'plain' },
        ],
      },
      {
        type: 'row',
        style: { gap: 'S' },
        children: [
          { type: 'text', text: headerTitle, style: { size: 'subtitle', weight: 'semibold', maxLines: 1 } },
          { type: 'badge', text: `${currentModels.length} 个模型`, tone: 'muted' },
        ],
      },
    ]

    if (config.provider === '' || currentModels.length === 0) {
      children.push({
        type: 'emptyState',
        title: config.provider === '' ? '请先选择服务' : '暂无可用模型',
        message: config.provider === ''
          ? '先选择一个模型服务，再挑具体的顾问模型。'
          : '当前服务下未发现可用模型，可切换其他服务。',
        icon: 'model',
        action: { label: '切换服务', action: 'open-providers' },
      })
      return { type: 'stack', v: 2, accent: 'app', title: '选择模型', style: { gap: 'S' }, children }
    }

    const nameCounts = new Map()
    for (const model of currentModels) {
      const label = shortModelName(model, model.id)
      nameCounts.set(label, (nameCounts.get(label) ?? 0) + 1)
    }

    let selectedIndex = -1
    const modelItems = currentModels.map((model, idx) => {
      const modelId = model.id
      const label = shortModelName(model, modelId)
      const isCurrent = modelId === config.model
      if (isCurrent) selectedIndex = idx
      const duplicate = (nameCounts.get(label) ?? 0) > 1
      return {
        title: label,
        ...(duplicate && label !== modelId ? { subtitle: modelId } : {}),
        ...(isCurrent ? { trailing: '当前', icon: 'check', tone: 'good' } : {}),
        action: { id: 'advisor-model', args: { value: modelId } },
      }
    })

    const { items, clipped } = clipListItems(modelItems, selectedIndex)
    children.push({
      type: 'stack',
      style: { card: 'surface', padding: 'S' },
      children: [{ type: 'list', items }],
    })
    if (clipped) {
      children.push({
        type: 'text',
        text: `已展示前 ${MAX_LIST_ITEMS} 个模型，其余可发送 /advisor <provider>/<model> 指定。`,
        tone: 'muted',
        style: { size: 'caption', maxLines: 1 },
      })
    }
    return { type: 'stack', v: 2, accent: 'app', title: '选择模型', style: { gap: 'S' }, children }
  }

  // 主屏（step === 'home'）——全屏 page 视图，去套娃、去硬分割线、极简分组。
  const children = [
    {
      type: 'stack',
      style: { card: 'surface', padding: 'M', gap: 'M' },
      children: [
        {
          type: 'toggle',
          label: '顾问开关',
          bind: 'data.enabled',
          value: config.enabled === true,
          onChange: 'toggle-enabled',
        },
        {
          type: 'toggle',
          label: '收尾复核',
          bind: 'data.finalReview',
          value: finalReviewOn,
          onChange: 'toggle-final-review',
        },
      ],
    },
  ]

  if (config.enabled === true && config.sameModelAsMain === true) {
    children.push({
      type: 'stack',
      style: { card: 'surface', padding: 'S' },
      children: [
        {
          type: 'text',
          text: SAME_MODEL_WARNING_TEXT,
          tone: 'warn',
          style: { size: 'caption' },
        },
      ],
    })
  }

  if (validGroups.length === 0) {
    children.push({
      type: 'stack',
      style: { card: 'surface', padding: 'M', gap: 'S' },
      children: [
        {
          type: 'text',
          text: '当前宿主未提供可用模型目录（ctx.llm 未暴露 listProviders / listModels）。',
          tone: 'warn',
          style: { size: 'caption' },
        },
      ],
    })
  } else {
    children.push({
      type: 'stack',
      style: { card: 'surface', padding: 'S' },
      children: [
        {
          type: 'list',
          items: [
            {
              title: '选择服务',
              subtitle: currentProviderLabel || '未设置',
              icon: 'server',
              action: 'open-providers',
            },
            {
              title: '选择模型',
              subtitle: currentModelLabel || '未设置',
              icon: 'model',
              action: config.provider !== '' ? 'open-models' : 'open-providers',
            },
          ],
        },
      ],
    })
  }

  children.push({
    type: 'segmented',
    label: '协作模式',
    bind: 'data.strategy',
    value: strategyValue,
    options: STRATEGY_SEGMENT_OPTIONS.map(option => ({ ...option })),
    onChange: 'advisor-strategy',
  })

  children.push({
    type: 'segmented',
    label: '思考深度',
    bind: 'data.reasoningEffort',
    value: effortValue,
    options: effortOptions,
    onChange: 'advisor-effort',
  })

  children.push({
    type: 'actions',
    items: [{ label: '测试连通', action: 'test-advisor' }],
  })

  children.push({
    type: 'text',
    text: '以上设置直接作用于当前对话，无需前往网页版；完整统计请打开「顾问统计」面板。',
    tone: 'muted',
    style: { size: 'caption' },
  })

  return { type: 'stack', v: 2, accent: 'app', title: '顾问', style: { gap: 'M' }, children }
}

/**
 * 选了一个 provider 之后，配套的 model 该是什么。
 *
 * provider 与 model 必须配对（宿主的路由表按 provider 注册），所以换 provider 时
 * 不能留下旧 provider 的 model：不在新 provider 目录里就退回该 provider 的第一个模型，
 * 一个模型都没有就清空。
 *
 * @param {Array<object>} groups 宿主模型目录分组。
 * @param {string} provider 新 provider id。
 * @param {string} currentModel 当前的 model id。
 * @returns {string} 配套的 model id（可能为空串）。
 */
export function resolveModelForProvider(groups, provider, currentModel) {
  const group = (Array.isArray(groups) ? groups : []).find(entry => entry?.id === provider)
  const models = Array.isArray(group?.models) ? group.models : []
  if (models.length === 0) return ''
  if (models.some(model => model?.id === currentModel)) return currentModel
  return typeof models[0]?.id === 'string' ? models[0].id : ''
}

/**
 * 顾问模型面板的数据（供选项选中态与后续绑定使用）。
 * @param {{provider: string, model: string}} config 当前配置。
 * @returns {object} 数据对象。
 */
export function advisorModelPickerData(config) {
  return {
    enabled: config.enabled === true,
    finalReview: config.finalReview === true,
    reasoningEffort: typeof config.reasoningEffort === 'string' && config.reasoningEffort.length > 0
      ? config.reasoningEffort
      : '__default__',
    strategy: STRATEGIES.includes(config.strategy) ? config.strategy : 'breakthrough',
    provider: config.provider ?? '',
    model: config.model ?? '',
    sameModelAsMain: config.sameModelAsMain === true,
    hasSession: config.hasSession !== false,
  }
}
