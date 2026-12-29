#!/usr/bin/env node
/**
 * 效果报告：把决策日志里的原始记录汇总成可读的效果指标。
 *
 * 报告口径（每个都写清分子分母，避免读者自己猜）：
 *
 *   - **NO_CONCERNS 率**：顾问说「没问题」的次数 / 成功次数。
 *     这是「打扰率」的另一半——比率越高，说明顾问越倾向于沉默。
 *   - **送达率**：真正交到主模型手里且未发生 `delivery=failed` 的次数 / 发起调用次数（不含未派发早退）。
 *     被丢弃（cancelled / superseded）、提交失败与未成功均不算送达。
 *     收尾复核通道经过严重度门限：低严重度 findings 会被静默丢弃，
 *     因此这里按**实际有没有打回且成功提交**计，而不是按「顾问有没有说话」计。
 *   - **严重度分布**：各档 finding 的条数，以及**因低严重度被丢弃的条数**
 *     （这是「打扰率下降」的直接证据）。
 *   - **p50 / p90 时延**：从发起请求到拿到结局的毫秒分布。
 *   - **单建议成本**：已送达且已知用量的建议之 token 总和 / 已送达且已知用量的次数（分子分母同口径）。
 *   - **终审增量**：收尾复核这条通道贡献了多少次成功咨询与多少 token。
 *   - **分版本 × 通道**：决策数、实际派发数、token、时延样本数与 p50/p90（p99 仅供参考）。
 *     版本取自每条决策记录自带的 `pluginVersion`，缺这个字段的历史记录归 `unknown`；
 *     空通道显式显示 0 样本，绝不用 0% 冒充「零故障率」。
 *   - **覆盖与截断分列**：`coverage.status`、`partialReasons`、输入/输出裁剪原因与宿主修剪
 *     各自成表；必要证据缺失率只用「分母已知且大于零、计数齐全」的样本做分母，
 *     分母未知、计数缺字段、分母为零、无覆盖元数据、背景省略与裁剪分别计数。
 *     这样「必要证据全到但输出耗尽」与「必要证据全到、仅背景被压缩」分得开。
 *
 * 用法：
 *   node scripts/report.mjs                       # 读默认路径的决策日志
 *   node scripts/report.mjs --log <path>         # 读指定日志
 *   node scripts/report.mjs --json               # 输出 JSON（便于二次处理）
 *   node scripts/report.mjs --version 0.11.5     # 只看指定版本（或 unknown），隔离历史旧样本
 *   node scripts/report.mjs --out report.md      # 同时写一份 Markdown
 */

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createDecisionLog, decisionsPath, isDispatchedDecision } from '../src/decision-log.js'
import { INPUT_TRUNCATION_CAUSES, OUTPUT_TRUNCATION_CAUSES, PARTIAL_REASONS } from '../src/advisor-protocol.js'
import { COVERAGE_GAPS, COVERAGE_STATUSES } from '../src/evidence-inventory.js'
import { hasSubstantiveDelivery, HOST_MAX_TOKEN_SOURCES, HOST_VISIBILITY, REASONING_EFFORT_SOURCES } from '../src/output-integrity.js'
import { UNKNOWN_PLUGIN_VERSION } from '../src/plugin-version.js'
import { summarizeStuckNudgeV2 } from './observe-nudges.mjs'

/** 报告固定列出的四个通道（空通道也要出行，显示零样本而不是零故障率）。 */
const REPORT_CHANNELS = Object.freeze(['tool', 'proactive', 'finalReview', 'audit'])
/** 对齐 src/config.js REASONING_EFFORT_LEVELS（此处内联声明，避免 report.mjs 额外拉入 config/live 模块链）。 */
const REASONING_EFFORT_LEVEL_KEYS = Object.freeze(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i < 0 ? fallback : args[i + 1]
}
const has = name => args.includes(`--${name}`)

const rawLogArg = arg('log', '')
const logPath = rawLogArg !== '' ? resolve(rawLogArg) : decisionsPath()
const asJson = has('json')
const outPath = arg('out', '')
const versionFilterArg = arg('version', '')

/**
 * 读日志里的全部记录（含轮转分片；主文件不存在但分片存在时可正常读出，全不存在返回 []）。
 * @param {string} file 日志路径。
 * @returns {object[]} 记录。
 */
export function readRecords(file) {
  if (typeof file !== 'string' || file === '') return []
  // 主文件与 rotate() 实际命名的 `${file}.N` 分片统一交由 readAll() 合并读取（不再按主文件存在性短路）。
  const current = createDecisionLog({ path: file }).readAll()
  // 兼容 `decisions.1.jsonl` 序号命名分片：同样委托 readAll() 走同一白名单，不自行解析文件内容。
  const dir = dirname(file)
  const base = basename(file)
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const ext = dot > 0 ? base.slice(dot) : '.jsonl'
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    return current
  }
  const legacyShards = []
  for (const entry of names) {
    if (!entry.startsWith(`${stem}.`) || !entry.endsWith(ext)) continue
    const middle = entry.slice(stem.length + 1, entry.length - ext.length)
    if (!/^\d+$/.test(middle)) continue
    legacyShards.push({ index: Number(middle), path: join(dir, entry) })
  }
  legacyShards.sort((a, b) => b.index - a.index || a.path.localeCompare(b.path))
  const older = []
  for (const shard of legacyShards) {
    older.push(...createDecisionLog({ path: shard.path }).readAll())
  }
  return [...older, ...current]
}

/**
 * 取分位数（线性插值）。
 * @param {number[]} values 已排序的数值。
 * @param {number} q 分位（0–1）。
 * @returns {number} 分位值；空数组返回 0。
 */
function quantile(values, q) {
  if (values.length === 0) return 0
  if (values.length === 1) return values[0]
  const position = (values.length - 1) * q
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return values[lower]
  return values[lower] + (values[upper] - values[lower]) * (position - lower)
}

/**
 * 取一条决策记录的归属版本号（缺字段/空串一律归 unknown）。
 * @param {object} decision 决策记录。
 * @returns {string} 版本号或 `unknown`。
 */
function versionOf(decision) {
  return typeof decision?.pluginVersion === 'string' && decision.pluginVersion !== ''
    ? decision.pluginVersion
    : UNKNOWN_PLUGIN_VERSION
}

/**
 * 把记录汇总成报告数据。
 * @param {object[]} rawRecords 原始记录。
 * @param {{version?: string}} [options] 可选过滤参数（按归属版本隔离旧样本）。
 * @returns {object} 报告数据。
 */
export function summarize(rawRecords, options = {}) {
  const versionFilter = typeof options?.version === 'string' && options.version.trim() !== ''
    ? options.version.trim()
    : null
  let records = rawRecords
  if (versionFilter !== null) {
    const matchedDecisions = rawRecords.filter(r => r?.kind === 'decision' && versionOf(r) === versionFilter)
    const matchedIds = new Set(matchedDecisions.map(r => r.id).filter(id => typeof id === 'string' && id !== ''))
    records = rawRecords.filter(r => {
      if (r?.kind === 'decision') return versionOf(r) === versionFilter
      if (r?.kind === 'turn') return false
      const refId = typeof r?.id === 'string' && r.id !== '' ? r.id : (typeof r?.decisionId === 'string' ? r.decisionId : '')
      return refId !== '' && matchedIds.has(refId)
    })
  }
  const decisions = records.filter(r => r?.kind === 'decision')
  const responses = records.filter(r => r?.kind === 'response')
  const deliveries = records.filter(r => r?.kind === 'delivery')
  const auditDispositions = records.filter(r => r?.kind === 'audit-disposition')
  const fallbackRecords = records.filter(r => r?.kind === 'fallback')
  const turnRecords = records.filter(r => r?.kind === 'turn')
  // 用户显式忽略（`kind:'ignore'`）：用户亲口说「这条我不采纳」。
  // 它比采纳**推断**更强，所以覆盖推断给出的结论；单独统计条数，
  // 这样「用户主动否掉」和「没观察到信号」在报告里分得开。
  const ignores = records.filter(r => r?.kind === 'ignore')
  const ignoredDecisionIds = new Set()
  for (const record of ignores) {
    if (typeof record?.decisionId !== 'string' || record.decisionId === '') continue
    ignoredDecisionIds.add(record.decisionId)
  }
  // response 按 id 归并：一个 decision 最多一条结论。
  const responseById = new Map()
  for (const record of responses) {
    if (typeof record?.id !== 'string') continue
    responseById.set(record.id, record)
  }
  // delivery=failed 且未收到 confirmed 的决策 id：实际未送达主模型，必须从送达计数与采纳分母扣除。
  const confirmedDeliveryIds = new Set()
  const failedDeliveryIds = new Set()
  for (const record of deliveries) {
    if (typeof record?.id !== 'string' || record.id === '') continue
    if (record.state === 'confirmed') confirmedDeliveryIds.add(record.id)
    else if (record.state === 'failed') failedDeliveryIds.add(record.id)
  }
  for (const id of confirmedDeliveryIds) failedDeliveryIds.delete(id)

  const makeBucket = () => ({
    calls: 0,
    succeeded: 0,
    noConcerns: 0,
    advice: 0,
    partial: 0,
    audit: 0,
    auditIncomplete: 0,
    gated: 0,
    failed: 0,
    tokens: 0,
    usageUnknown: 0,
    durations: [],
  })

  const byChannel = new Map()
  const byStrategy = new Map()
  const byProtocol = new Map()
  // 版本归属矩阵：版本 → 通道 → 计数桶。数据归属必须先解决，否则新旧版本混算没有意义。
  const byVersion = new Map()
  const makeVersionBucket = () => ({
    calls: 0,
    dispatched: 0,
    succeeded: 0,
    failed: 0,
    tokens: 0,
    durations: [],
  })
  const durations = []
  let succeeded = 0
  let dispatchedCalls = 0
  let earlyExits = 0
  let focusTooLongCount = 0
  let focusTooLongToolCount = 0
  let focusTooLongMaxActual = 0
  let focusTooLongMaxExcess = 0
  let legacyDefault = 0
  let nudgeInjectedDecisions = 0
  let nudgeCandidateOnlyDecisions = 0
  let noConcerns = 0
  let rawAdvice = 0
  let delivered = 0
  let deliveredKnownTokens = 0
  let deliveredWithKnownUsage = 0
  let deliveryFailedDeducted = 0
  let gated = 0
  let totalTokens = 0
  let usageUnknown = 0
  // 独立复核（audit）汇总。
  const auditSummary = {
    calls: 0,
    delivered: 0,
    incomplete: 0,
    failed: 0,
    ignored: 0,
    dispositions: 0,
    receipts: 0,
    unresolved: 0,
    actions: { accept: 0, partial: 0, maintain: 0, defer: 0 },
  }
  // 严重度分布与丢弃统计（只读元数据，不涉正文）。
  const severity = { blocker: 0, concern: 0, nit: 0, unknown: 0 }
  const gates = { severity: 0, fallback: 0, silent: 0, invalid: 0, partial: 0, none: 0 }
  let severityDecisions = 0
  let droppedLow = 0
  // O1 分通道 [nit] 过滤统计：至少固定列出 tool（会诊静默门）与 finalReview，
  // 其他通道只有带 severity 元数据时才自动归桶。
  const makeSeverityChannelBucket = () => ({
    decisions: 0, blocker: 0, concern: 0, nit: 0, unknown: 0, droppedLow: 0, nitOnlySilent: 0,
  })
  const severityByChannel = new Map([
    ['tool', makeSeverityChannelBucket()],
    ['finalReview', makeSeverityChannelBucket()],
  ])

  for (const decision of decisions) {
    const channel = decision.channel ?? 'tool'
    if (!byChannel.has(channel)) byChannel.set(channel, makeBucket())
    const bucket = byChannel.get(channel)
    // 归属维度：记录自带的插件版本；缺字段/非法值一律归 unknown，不冒充当前版本。
    const versionName = typeof decision.pluginVersion === 'string' && decision.pluginVersion !== ''
      ? decision.pluginVersion
      : UNKNOWN_PLUGIN_VERSION
    if (!byVersion.has(versionName)) byVersion.set(versionName, new Map())
    const versionChannels = byVersion.get(versionName)
    if (!versionChannels.has(channel)) versionChannels.set(channel, makeVersionBucket())
    const versionBucket = versionChannels.get(channel)
    versionBucket.calls += 1
    if (isDispatchedDecision(decision)) versionBucket.dispatched += 1
    const strategyName = typeof decision.strategy === 'string' && decision.strategy !== '' ? decision.strategy : ''
    let stratBucket = null
    if (strategyName !== '') {
      if (!byStrategy.has(strategyName)) byStrategy.set(strategyName, makeBucket())
      stratBucket = byStrategy.get(strategyName)
      stratBucket.calls += 1
    }
    const protocolName = typeof decision.protocol === 'string' && decision.protocol !== ''
      ? decision.protocol
      : (typeof decision.audit?.protocol === 'string' ? decision.audit.protocol : '')
    let protoBucket = null
    if (protocolName !== '') {
      if (!byProtocol.has(protocolName)) byProtocol.set(protocolName, makeBucket())
      protoBucket = byProtocol.get(protocolName)
      protoBucket.calls += 1
    }
    if (isDispatchedDecision(decision)) dispatchedCalls += 1
    else earlyExits += 1
    if (decision.reason === 'focus_too_long') {
      focusTooLongCount += 1
      if (channel === 'tool') focusTooLongToolCount += 1
      if (Number.isFinite(decision.focusLimit?.actualCodePoints)) {
        focusTooLongMaxActual = Math.max(focusTooLongMaxActual, decision.focusLimit.actualCodePoints)
      }
      if (Number.isFinite(decision.focusLimit?.excessCodePoints)) {
        focusTooLongMaxExcess = Math.max(focusTooLongMaxExcess, decision.focusLimit.excessCodePoints)
      }
    }
    if (decision.compat === 'legacy_default') legacyDefault += 1
    if (decision.nudgeExposure === 'injected') nudgeInjectedDecisions += 1
    else if (decision.nudgeExposure === 'candidate_only') nudgeCandidateOnlyDecisions += 1
    bucket.calls += 1
    if (channel === 'audit') auditSummary.calls += 1
    if (decision.usageUnknown === true) {
      usageUnknown += 1
      bucket.usageUnknown += 1
      if (stratBucket) stratBucket.usageUnknown += 1
      if (protoBucket) protoBucket.usageUnknown += 1
    }
    if (decision.status === 'ok') {
      succeeded += 1
      bucket.succeeded += 1
      if (stratBucket) stratBucket.succeeded += 1
      if (protoBucket) protoBucket.succeeded += 1
      const outcome = decision.outcome
      const deliveryFailed = typeof decision.id === 'string' && decision.id !== '' && failedDeliveryIds.has(decision.id)
      const knownTokens = decision.usageUnknown !== true && Number.isFinite(decision.tokens)
      if (outcome === 'no_concerns') {
        noConcerns += 1
        bucket.noConcerns += 1
        if (stratBucket) stratBucket.noConcerns += 1
        if (protoBucket) protoBucket.noConcerns += 1
      } else if (outcome === 'gated') {
        // 顾问给了 findings，但全被严重度门限丢弃：没打扰主模型，也**不是**顾问沉默。
        gated += 1
        bucket.gated += 1
        if (stratBucket) stratBucket.gated += 1
        if (protoBucket) protoBucket.gated += 1
      } else if (outcome === 'audit_incomplete') {
        // 独立复核证据不足或未结构化：未交付给主模型，不计入 advice 也不计入 delivered。
        bucket.auditIncomplete += 1
        if (stratBucket) stratBucket.auditIncomplete += 1
        if (protoBucket) protoBucket.auditIncomplete += 1
        if (channel === 'audit') auditSummary.incomplete += 1
      } else if (outcome === 'audit') {
        bucket.audit += 1
        if (stratBucket) stratBucket.audit += 1
        if (protoBucket) protoBucket.audit += 1
        if (deliveryFailed) {
          deliveryFailedDeducted += 1
        } else {
          if (channel === 'audit') auditSummary.delivered += 1
          delivered += 1
          if (knownTokens) {
            deliveredWithKnownUsage += 1
            deliveredKnownTokens += decision.tokens
          }
        }
      } else if (outcome !== 'physical_attempt') {
        const deliveredBody = hasSubstantiveDelivery(outcome, decision)
        if (outcome === 'partial') {
          bucket.partial += 1
          if (stratBucket) stratBucket.partial += 1
          if (protoBucket) protoBucket.partial += 1
        }
        if (outcome !== 'partial' || deliveredBody) {
          bucket.advice += 1
          if (stratBucket) stratBucket.advice += 1
          if (protoBucket) protoBucket.advice += 1
        }
        if (deliveredBody) {
          if (deliveryFailed) {
            deliveryFailedDeducted += 1
          } else {
            delivered += 1
            if (knownTokens) {
              deliveredWithKnownUsage += 1
              deliveredKnownTokens += decision.tokens
            }
          }
        }
      }
      // 「原始 advice 率」按顾问自己的 verdict 算：门限不会把这份数字美化。
      const partialFinding = outcome === 'partial' && (hasSubstantiveDelivery(outcome, decision) || decision.severity?.dropped > 0)
      if (outcome !== 'physical_attempt' && (outcome === 'advice' || partialFinding || decision.verdict === 'advice')) rawAdvice += 1
      if (decision.usageUnknown !== true && Number.isFinite(decision.tokens)) {
        totalTokens += decision.tokens
        bucket.tokens += decision.tokens
        if (stratBucket) stratBucket.tokens += decision.tokens
        if (protoBucket) protoBucket.tokens += decision.tokens
      }
      if (Number.isFinite(decision.durationMs)) {
        durations.push(decision.durationMs)
        bucket.durations.push(decision.durationMs)
        if (stratBucket) stratBucket.durations.push(decision.durationMs)
        if (protoBucket) protoBucket.durations.push(decision.durationMs)
      }
    } else {
      bucket.failed += 1
      if (stratBucket) stratBucket.failed += 1
      if (protoBucket) protoBucket.failed += 1
      if (channel === 'audit') auditSummary.failed += 1
    }
    // 版本矩阵只数「带样本的」口径：成功计 token 与时延样本，失败只计条数。
    if (decision.status === 'ok') {
      versionBucket.succeeded += 1
      if (decision.usageUnknown !== true && Number.isFinite(decision.tokens)) versionBucket.tokens += decision.tokens
      if (Number.isFinite(decision.durationMs)) versionBucket.durations.push(decision.durationMs)
    } else {
      versionBucket.failed += 1
    }
    const meta = decision.severity
    if (meta !== null && typeof meta === 'object') {
      severityDecisions += 1
      if (!severityByChannel.has(channel)) severityByChannel.set(channel, makeSeverityChannelBucket())
      const channelSeverity = severityByChannel.get(channel)
      channelSeverity.decisions += 1
      for (const key of ['blocker', 'concern', 'nit', 'unknown']) {
        if (Number.isFinite(meta[key])) {
          severity[key] += meta[key]
          channelSeverity[key] += meta[key]
        }
      }
      if (Number.isFinite(meta.dropped)) {
        droppedLow += meta.dropped
        channelSeverity.droppedLow += meta.dropped
      }
      // 纯 [nit] 被严重度门限过滤并静默：没有打扰主模型。
      if (meta.gate === 'severity' && meta.injected === false && meta.dropped > 0) {
        channelSeverity.nitOnlySilent += 1
      }
      const gateName = typeof meta.gate === 'string' && Object.prototype.hasOwnProperty.call(gates, meta.gate)
        ? meta.gate
        : 'none'
      gates[gateName] += 1
    }
  }

  // ── 覆盖、截断与宿主可见性：各自分列，分子分母写死口径 ──────────────────
  //
  // 必要证据缺失率只在「分母已知且大于零、覆盖计数齐全」的样本上算：
  // 未知分母、缺字段、分母为零（空清单）与无覆盖元数据**分别计数**，不进分母，
  // 否则一条「不知道分母」的记录会被算成「零缺失」，把缺失率压成假的乐观值。
  const OUTPUT_TRUNCATION_SET = new Set(OUTPUT_TRUNCATION_CAUSES)
  const coverage = {
    decisions: decisions.length,
    samples: 0,
    statuses: Object.fromEntries([...COVERAGE_STATUSES.map(status => [status, 0]), ['unknown', 0]]),
    gaps: Object.fromEntries(COVERAGE_GAPS.map(gap => [gap, 0])),
    denominator: { eligible: 0, unknownDenominator: 0, countsIncomplete: 0, emptyDenominator: 0, noCoverage: 0 },
    necessary: { complete: 0, missing: 0, missingRate: null },
    // 四象限 + 干净样本：把「必要证据全到但输出耗尽」与「仅背景被压缩」分开。
    classification: {
      necessaryCompleteOutputExhausted: 0,
      necessaryCompleteBackgroundOnly: 0,
      necessaryCompleteClean: 0,
      necessaryMissingOutputExhausted: 0,
      necessaryMissingOther: 0,
    },
    background: { omitted: 0, clipped: 0, optionalOmitted: 0, optionalClipped: 0, compactedOptional: 0 },
  }
  const truncation = {
    input: { samples: 0, causes: Object.fromEntries(INPUT_TRUNCATION_CAUSES.map(cause => [cause, 0])) },
    output: { samples: 0, causes: Object.fromEntries(OUTPUT_TRUNCATION_CAUSES.map(cause => [cause, 0])) },
    partialReasons: { samples: 0, reasons: Object.fromEntries(PARTIAL_REASONS.map(reason => [reason, 0])) },
  }
  const hostVisibility = {
    diagnosticSamples: 0,
    diagnostics: Object.fromEntries(HOST_VISIBILITY.map(state => [state, 0])),
    records: 0,
    states: Object.fromEntries(HOST_VISIBILITY.map(state => [state, 0])),
    chars: { full: 0, visible: 0 },
  }
  // 下发档位与宿主上限来源：纯枚举计数，缺失/未识别归 unrecorded，绝不落自由文本。
  const zeroCounts = keys => Object.fromEntries([...keys, 'unrecorded'].map(key => [key, 0]))
  const dispatchConfig = {
    samples: 0,
    withReasoningEffort: 0,
    withReasoningEffortSource: 0,
    withHostMaxTokensSource: 0,
    reasoningEffort: zeroCounts(['adapter_default', ...REASONING_EFFORT_LEVEL_KEYS]),
    reasoningEffortSource: zeroCounts(REASONING_EFFORT_SOURCES),
    hostMaxTokensSource: zeroCounts(HOST_MAX_TOKEN_SOURCES),
  }
  const countEnumField = (counts, value, aliases = null) => {
    if (typeof value !== 'string') {
      counts.unrecorded += 1
      return false
    }
    const key = aliases !== null && Object.hasOwn(aliases, value) ? aliases[value] : value
    const valid = Object.hasOwn(counts, key) && key !== 'unrecorded'
    counts[valid ? key : 'unrecorded'] += 1
    return valid
  }
  // 按版本拆分覆盖与截断摘要，确保全量报告也能把新版与历史 unknown 清晰拆开。
  const versionDiagMap = new Map()
  const diagBucketOf = ver => {
    if (!versionDiagMap.has(ver)) {
      versionDiagMap.set(ver, {
        decisions: 0,
        eligible: 0,
        necessaryMissing: 0,
        necessaryCompleteOutputExhausted: 0,
        necessaryCompleteBackgroundOnly: 0,
        maxTokens: 0,
        inputTruncated: 0,
        hostCompacted: 0,
      })
    }
    return versionDiagMap.get(ver)
  }
  const decisionVersionById = new Map()

  for (const decision of decisions) {
    const ver = versionOf(decision)
    const vDiag = diagBucketOf(ver)
    vDiag.decisions += 1
    if (typeof decision.id === 'string' && decision.id !== '') decisionVersionById.set(decision.id, ver)
    // 输入/输出/partial 原因与覆盖状态独立统计：任一维度缺失都不影响其他维度计数。
    const inputCauses = Array.isArray(decision.inputTruncation?.causes) ? decision.inputTruncation.causes : []
    if (inputCauses.length > 0) {
      truncation.input.samples += 1
      for (const cause of inputCauses) {
        if (Object.hasOwn(truncation.input.causes, cause)) truncation.input.causes[cause] += 1
      }
    }
    const outputCauses = Array.isArray(decision.outputTruncation?.causes) ? decision.outputTruncation.causes : []
    if (outputCauses.length > 0) {
      truncation.output.samples += 1
      for (const cause of outputCauses) {
        if (Object.hasOwn(truncation.output.causes, cause)) truncation.output.causes[cause] += 1
      }
    }
    const partialReasons = Array.isArray(decision.partialReasons) ? decision.partialReasons : []
    if (partialReasons.length > 0) {
      truncation.partialReasons.samples += 1
      for (const reason of partialReasons) {
        if (Object.hasOwn(truncation.partialReasons.reasons, reason)) truncation.partialReasons.reasons[reason] += 1
      }
    }
    if (partialReasons.includes('max_tokens') || outputCauses.includes('max_tokens')) vDiag.maxTokens += 1
    if (partialReasons.includes('input_truncated') || inputCauses.length > 0) vDiag.inputTruncated += 1
    const diagnostics = decision.outputDiagnostics
    if (diagnostics !== null && typeof diagnostics === 'object') {
      hostVisibility.diagnosticSamples += 1
      const state = typeof diagnostics.hostVisibility === 'string' && Object.hasOwn(hostVisibility.diagnostics, diagnostics.hostVisibility)
        ? diagnostics.hostVisibility
        : 'unknown'
      hostVisibility.diagnostics[state] += 1
      if (state === 'compacted') vDiag.hostCompacted += 1
      dispatchConfig.samples += 1
      if (countEnumField(dispatchConfig.reasoningEffort, diagnostics.reasoningEffort, { '': 'adapter_default' })) dispatchConfig.withReasoningEffort += 1
      if (countEnumField(dispatchConfig.reasoningEffortSource, diagnostics.reasoningEffortSource)) dispatchConfig.withReasoningEffortSource += 1
      if (countEnumField(dispatchConfig.hostMaxTokensSource, diagnostics.hostMaxTokensSource)) dispatchConfig.withHostMaxTokensSource += 1
    }

    const cov = decision.coverage
    if (cov === null || typeof cov !== 'object') {
      coverage.denominator.noCoverage += 1
      continue
    }
    coverage.samples += 1
    const status = typeof cov.status === 'string' && Object.hasOwn(coverage.statuses, cov.status) ? cov.status : 'unknown'
    coverage.statuses[status] += 1
    if (Array.isArray(cov.gaps)) {
      for (const gap of cov.gaps) {
        if (Object.hasOwn(coverage.gaps, gap)) coverage.gaps[gap] += 1
      }
    }
    // 背景省略与裁剪始终单独计数：它们不是「必要证据缺失」，不能混进缺失率。
    if (cov.omittedBackground > 0) coverage.background.omitted += 1
    if (cov.clippedBackground > 0) coverage.background.clipped += 1
    if (cov.omittedOptional > 0) coverage.background.optionalOmitted += 1
    if (cov.clippedOptional > 0) coverage.background.optionalClipped += 1
    if (cov.compactedOptional > 0) coverage.background.compactedOptional += 1

    const requiredTotal = cov.requiredTotal
    const requiredCovered = cov.requiredCovered
    const countsComplete = Number.isFinite(requiredTotal) && Number.isFinite(requiredCovered)
      && requiredTotal >= 0 && requiredCovered >= 0 && requiredCovered <= requiredTotal
    if (cov.unknownDenominator === true) {
      coverage.denominator.unknownDenominator += 1
      continue
    }
    if (!countsComplete) {
      coverage.denominator.countsIncomplete += 1
      continue
    }
    if (requiredTotal === 0) {
      // 分母为零（空清单/无必要项）：缺失率对它无定义，绝不写成 0。
      coverage.denominator.emptyDenominator += 1
      continue
    }
    coverage.denominator.eligible += 1
    vDiag.eligible += 1
    const necessaryComplete = requiredCovered === requiredTotal
    if (necessaryComplete) coverage.necessary.complete += 1
    else {
      coverage.necessary.missing += 1
      vDiag.necessaryMissing += 1
    }
    // 「输出耗尽」= 输出侧确有截断证据：结构化 causes、partial 原因码，或生成终态被判为 truncated。
    const outputTruncated = outputCauses.length > 0
      || partialReasons.some(reason => OUTPUT_TRUNCATION_SET.has(reason))
      || diagnostics?.generationIntegrity === 'truncated'
    const backgroundTrimmed = cov.omittedBackground > 0 || cov.clippedBackground > 0
      || cov.omittedOptional > 0 || cov.clippedOptional > 0 || cov.compactedOptional > 0
    if (necessaryComplete && outputTruncated) {
      coverage.classification.necessaryCompleteOutputExhausted += 1
      vDiag.necessaryCompleteOutputExhausted += 1
    } else if (necessaryComplete && backgroundTrimmed) {
      coverage.classification.necessaryCompleteBackgroundOnly += 1
      vDiag.necessaryCompleteBackgroundOnly += 1
    } else if (necessaryComplete) coverage.classification.necessaryCompleteClean += 1
    else if (outputTruncated) coverage.classification.necessaryMissingOutputExhausted += 1
    else coverage.classification.necessaryMissingOther += 1
  }
  coverage.necessary.missingRate = coverage.denominator.eligible === 0
    ? null
    : coverage.necessary.missing / coverage.denominator.eligible

  for (const record of records) {
    if (record?.kind !== 'host-visibility') continue
    hostVisibility.records += 1
    const state = typeof record.hostVisibility === 'string' && Object.hasOwn(hostVisibility.states, record.hostVisibility)
      ? record.hostVisibility
      : 'unknown'
    hostVisibility.states[state] += 1
    if (state === 'compacted' && typeof record.id === 'string' && decisionVersionById.has(record.id)) {
      diagBucketOf(decisionVersionById.get(record.id)).hostCompacted += 1
    }
    if (Number.isFinite(record.fullChars)) hostVisibility.chars.full += record.fullChars
    if (Number.isFinite(record.visibleChars)) hostVisibility.chars.visible += record.visibleChars
  }

  for (const record of auditDispositions) {
    auditSummary.dispositions += 1
    if (Number.isFinite(record?.receipts)) auditSummary.receipts += record.receipts
    if (Number.isFinite(record?.unresolved)) auditSummary.unresolved += record.unresolved
    if (record?.actions && typeof record.actions === 'object') {
      for (const key of ['accept', 'partial', 'maintain', 'defer']) {
        if (Number.isFinite(record.actions[key])) auditSummary.actions[key] += record.actions[key]
      }
    }
  }

  const delivery = { committed: 0, confirmed: 0, failed: 0 }
  for (const record of deliveries) {
    if (record?.state === 'committed' || record?.state === 'confirmed' || record?.state === 'failed') {
      delivery[record.state] += 1
    }
  }

  durations.sort((a, b) => a - b)

  // 采纳统计：统计真正交回主模型（且未 delivery=failed）的「有建议」记录（含 partial）；
  // audit 走独立的处置回执口径，其忽略数单列在 `audit.ignored`，不混入 `adoption.userIgnored`，
  // 保证 JSON 与 Markdown 中采纳分母、未采纳数与忽略数口径完全一致。
  let adviceTotal = 0
  let adopted = 0
  let userIgnored = 0
  // 旧 write/rewrite 只能证明后续动作。保留旧推断与用户忽略的冲突数作历史对照。
  let ignoredButInferredAdopted = 0
  let ignoredButExplicitlyAdopted = 0
  const dispositions = { accept: 0, partial: 0, maintain: 0, defer: 0 }
  const responseBreakdown = {
    verified_after_advice: 0, mutated_unverified: 0, reply_only: 0,
    unobserved: 0, explicit_disposition: 0, ignored: 0,
  }
  for (const decision of decisions) {
    const deliveryFailed = typeof decision.id === 'string' && decision.id !== '' && failedDeliveryIds.has(decision.id)
    if (decision.outcome === 'audit') {
      if (!deliveryFailed && ignoredDecisionIds.has(decision.id)) {
        auditSummary.ignored += 1
      }
      continue
    }
    if (deliveryFailed || !hasSubstantiveDelivery(decision.outcome, decision)) continue
    adviceTotal += 1
    const { response, disposition } = responseById.get(decision.id) ?? {}
    const accepted = response === 'explicit_disposition' && (disposition === 'accept' || disposition === 'partial')
    if (ignoredDecisionIds.has(decision.id) || response === 'ignored') {
      userIgnored += 1
      if (response === 'write' || response === 'rewrite') ignoredButInferredAdopted += 1
      if (accepted) ignoredButExplicitlyAdopted += 1
      responseBreakdown.ignored += 1
      continue
    }
    if (accepted) adopted += 1
    if (response === 'explicit_disposition') {
      if (typeof disposition !== 'string' || !Object.hasOwn(dispositions, disposition)) {
        responseBreakdown.unobserved += 1
        continue
      }
      dispositions[disposition] += 1
    }
    const evidence = response === 'write' ? 'mutated_unverified' : response === 'rewrite' ? 'reply_only' : response
    responseBreakdown[Object.hasOwn(responseBreakdown, evidence) ? evidence : 'unobserved'] += 1
  }

  const serializeBucket = bucket => {
    const sorted = bucket.durations.slice().sort((a, b) => a - b)
    return {
      calls: bucket.calls,
      succeeded: bucket.succeeded,
      failed: bucket.failed,
      advice: bucket.advice,
      partial: bucket.partial,
      audit: bucket.audit,
      auditIncomplete: bucket.auditIncomplete,
      gated: bucket.gated,
      noConcerns: bucket.noConcerns,
      tokens: bucket.tokens,
      usageUnknown: bucket.usageUnknown,
      p50Ms: Math.round(quantile(sorted, 0.5)),
      p90Ms: Math.round(quantile(sorted, 0.9)),
    }
  }

  const channels = {}
  for (const [channel, bucket] of byChannel) channels[channel] = serializeBucket(bucket)

  // O8 纯文本长答终审：与 src/final-review.js 的落盘字段一致（channel=finalReview, workUnit=activity）。
  const textOnlyFinalReview = {
    calls: 0, dispatched: 0, succeeded: 0, failed: 0, advice: 0, partial: 0, gated: 0, noConcerns: 0, tokens: 0,
    shareOfFinalReview: null,
  }
  for (const decision of decisions) {
    if (decision.channel !== 'finalReview' || decision.workUnit !== 'activity') continue
    textOnlyFinalReview.calls += 1
    if (isDispatchedDecision(decision)) textOnlyFinalReview.dispatched += 1
    if (decision.status === 'ok') {
      textOnlyFinalReview.succeeded += 1
      if (decision.outcome === 'advice') textOnlyFinalReview.advice += 1
      else if (decision.outcome === 'partial') textOnlyFinalReview.partial += 1
      else if (decision.outcome === 'gated') textOnlyFinalReview.gated += 1
      else if (decision.outcome === 'no_concerns') textOnlyFinalReview.noConcerns += 1
      if (decision.usageUnknown !== true && Number.isFinite(decision.tokens)) textOnlyFinalReview.tokens += decision.tokens
    } else {
      textOnlyFinalReview.failed += 1
    }
  }
  textOnlyFinalReview.shareOfFinalReview = (channels.finalReview?.calls ?? 0) > 0
    ? textOnlyFinalReview.calls / channels.finalReview.calls
    : null

  // stuck-nudge-v2 轻摘要：stuck-event 不带 pluginVersion，版本过滤时仍统计全日志并显式标注。
  const stuckNudgeV2 = {
    ...summarizeStuckNudgeV2(rawRecords),
    unscopedByVersion: versionFilter !== null,
  }

  const strategies = {}
  for (const [strategyName, bucket] of byStrategy) strategies[strategyName] = serializeBucket(bucket)

  const protocols = {}
  for (const [protocolName, bucket] of byProtocol) protocols[protocolName] = serializeBucket(bucket)

  // 版本矩阵：固定列出四个通道（含零样本通道），并把 p99 标成仅供参考。
  const versionKeyOrder = (a, b) => {
    if (a === UNKNOWN_PLUGIN_VERSION) return 1
    if (b === UNKNOWN_PLUGIN_VERSION) return -1
    return a.localeCompare(b, 'en', { numeric: true })
  }
  const versions = {}
  for (const versionName of [...byVersion.keys()].sort(versionKeyOrder)) {
    const channelsOfVersion = byVersion.get(versionName)
    const stats = { decisions: 0, dispatched: 0, succeeded: 0, failed: 0, tokens: 0, durations: [], channels: {} }
    for (const channelName of REPORT_CHANNELS) {
      const raw = channelsOfVersion.get(channelName)
      const sorted = raw === undefined ? [] : raw.durations.slice().sort((x, y) => x - y)
      const entry = {
        decisions: raw?.calls ?? 0,
        dispatched: raw?.dispatched ?? 0,
        succeeded: raw?.succeeded ?? 0,
        failed: raw?.failed ?? 0,
        tokens: raw?.tokens ?? 0,
        latencySamples: sorted.length,
        p50Ms: sorted.length === 0 ? null : Math.round(quantile(sorted, 0.5)),
        p90Ms: sorted.length === 0 ? null : Math.round(quantile(sorted, 0.9)),
        // P99 只在样本足够时才有意义；这里一律输出，由渲染层标注「仅供参考」。
        p99Ms: sorted.length === 0 ? null : Math.round(quantile(sorted, 0.99)),
      }
      stats.channels[channelName] = entry
      stats.decisions += entry.decisions
      stats.dispatched += entry.dispatched
      stats.succeeded += entry.succeeded
      stats.failed += entry.failed
      stats.tokens += entry.tokens
      stats.durations.push(...sorted)
    }
    const merged = stats.durations.slice().sort((x, y) => x - y)
    const vDiag = diagBucketOf(versionName)
    versions[versionName] = {
      decisions: stats.decisions,
      dispatched: stats.dispatched,
      succeeded: stats.succeeded,
      failed: stats.failed,
      tokens: stats.tokens,
      latencySamples: merged.length,
      p50Ms: merged.length === 0 ? null : Math.round(quantile(merged, 0.5)),
      p90Ms: merged.length === 0 ? null : Math.round(quantile(merged, 0.9)),
      p99Ms: merged.length === 0 ? null : Math.round(quantile(merged, 0.99)),
      channels: stats.channels,
      diagnostics: {
        eligibleCoverage: vDiag.eligible,
        necessaryMissing: vDiag.necessaryMissing,
        necessaryMissingRate: vDiag.eligible === 0 ? null : vDiag.necessaryMissing / vDiag.eligible,
        necessaryCompleteOutputExhausted: vDiag.necessaryCompleteOutputExhausted,
        necessaryCompleteBackgroundOnly: vDiag.necessaryCompleteBackgroundOnly,
        maxTokens: vDiag.maxTokens,
        inputTruncated: vDiag.inputTruncated,
        hostCompacted: vDiag.hostCompacted,
      },
    }
  }

  // 回合分母汇总（含零调用回合）：只按固定枚举与数字统计。
  const turns = {
    total: 0,
    zeroCall: 0,
    withCalls: 0,
    withDelivered: 0,
    nudgeInjected: 0,
    nudgeFollowed: 0,
    bySkipReason: {},
    shadow: { rounds: 0, maxScore: 0, maxPeak: 0, steps: 0, weak: 0, strong: 0, signals: { weak: 0, strong: 0, none: 0 } },
  }
  const seenTurnRows = new Set()
  const response = { rounds: 0, injected: 0, followed: 0, succeeded: 0, rate: null }
  turns.nudgeResponse = response
  turns.firstSolveByStage = { early: 0, middle: 0, late: 0 }
  const isCount = n => Number.isSafeInteger(n) && n >= 0
  for (const record of turnRecords) {
    const { sessionId, turn, humanGeneration, firstSolveStep, totalSteps } = record
    // 会话号本身不标识一轮；缺回合号的旧记录逐条保留。
    if (typeof sessionId === 'string' && sessionId !== '' && isCount(turn)) {
      const key = JSON.stringify([sessionId, turn, isCount(humanGeneration) ? humanGeneration : null])
      if (seenTurnRows.has(key)) continue
      seenTurnRows.add(key)
    }
    // 缺项不是零分。按每轮模拟提醒计数归类，冷却期间的峰值不代表真的模拟过提醒。
    const { shadowScore, shadowPeak, shadowSteps, shadowWeak, shadowStrong } = record
    if ((record.strategy === undefined || record.strategy === 'breakthrough')
      && [shadowScore, shadowPeak, shadowSteps, shadowWeak, shadowStrong].every(isCount)
      && shadowScore <= shadowPeak && shadowWeak + shadowStrong <= Math.min(2, shadowSteps)
      && (shadowPeak === 0 || shadowSteps > 0)
      && (shadowStrong === 0 || shadowPeak >= 4) && (shadowWeak === 0 || shadowPeak >= 3)) {
      const shadow = turns.shadow
      shadow.rounds += 1
      shadow.maxScore = Math.max(shadow.maxScore, shadowScore)
      shadow.maxPeak = Math.max(shadow.maxPeak, shadowPeak)
      shadow.steps += shadowSteps
      shadow.weak += shadowWeak
      shadow.strong += shadowStrong
      shadow.signals[shadowStrong > 0 ? 'strong' : shadowWeak > 0 ? 'weak' : 'none'] += 1
    }
    const nudgeInjected = isCount(record.nudgeInjected) ? record.nudgeInjected : 0
    const nudgeFollowed = isCount(record.nudgeFollowed) ? record.nudgeFollowed : 0
    // 缺少成功计数的旧记录只进历史总数，不混入响应率分母。
    if (isCount(record.nudgeSucceeded) && record.nudgeSucceeded <= nudgeFollowed && nudgeFollowed <= nudgeInjected) {
      response.rounds += 1
      response.injected += nudgeInjected
      response.followed += nudgeFollowed
      response.succeeded += record.nudgeSucceeded
    }
    if (isCount(firstSolveStep) && isCount(totalSteps) && totalSteps > 0 && firstSolveStep <= totalSteps) {
      const ratio = firstSolveStep / totalSteps
      turns.firstSolveByStage[ratio < 1 / 3 ? 'early' : ratio < 2 / 3 ? 'middle' : 'late'] += 1
    }

    turns.total += 1
    const calls = Number.isFinite(record?.calls) ? record.calls : 0
    const deliv = Number.isFinite(record?.delivered) ? record.delivered : 0
    if (calls <= 0) turns.zeroCall += 1
    else turns.withCalls += 1
    if (deliv > 0) turns.withDelivered += 1
    turns.nudgeInjected += nudgeInjected
    turns.nudgeFollowed += nudgeFollowed
    if (calls <= 0 && typeof record?.skipReason === 'string' && record.skipReason !== '' && record.skipReason !== 'none') {
      turns.bySkipReason[record.skipReason] = (turns.bySkipReason[record.skipReason] ?? 0) + 1
    }
  }
  if (response.injected > 0) response.rate = response.succeeded / response.injected

  const finalReview = channels.finalReview ?? null
  return {
    records: records.length,
    decisions: decisions.length,
    dispatchedCalls,
    succeeded,
    failed: decisions.length - succeeded,
    earlyExits,
    focusTooLong: {
      count: focusTooLongCount,
      rate: decisions.length === 0 ? null : focusTooLongCount / decisions.length,
      toolRate: (channels.tool?.calls ?? 0) === 0 ? null : focusTooLongToolCount / channels.tool.calls,
      maxActualCodePoints: focusTooLongMaxActual,
      maxExcessCodePoints: focusTooLongMaxExcess,
    },
    compat: { legacyDefault },
    nudge: { injected: nudgeInjectedDecisions, candidateOnly: nudgeCandidateOnlyDecisions },
    turns,
    noConcerns,
    rawAdvice,
    delivered,
    deliveryFailedDeducted,
    gated,
    usageUnknown,
    noConcernsRate: succeeded === 0 ? null : noConcerns / succeeded,
    rawAdviceRate: succeeded === 0 ? null : rawAdvice / succeeded,
    deliveryRate: dispatchedCalls === 0 ? null : delivered / dispatchedCalls,
    gateDropRate: succeeded === 0 ? null : gated / succeeded,
    p50Ms: Math.round(quantile(durations, 0.5)),
    p90Ms: Math.round(quantile(durations, 0.9)),
    tokensPerAdvice: deliveredWithKnownUsage === 0 ? null : Math.round(deliveredKnownTokens / deliveredWithKnownUsage),
    adoption: {
      total: adviceTotal,
      adopted,
      userIgnored,
      ignoredButInferredAdopted,
      ignoredButExplicitlyAdopted,
      dispositions,
      rate: adviceTotal === 0 ? null : adopted / adviceTotal,
      breakdown: responseBreakdown,
    },
    userIgnoredTotal: userIgnored + auditSummary.ignored,
    severity: {
      ...severity,
      findings: severity.blocker + severity.concern + severity.nit + severity.unknown,
      decisions: severityDecisions,
      droppedLow,
      gates,
      fallbackRate: severityDecisions === 0 ? null : gates.fallback / severityDecisions,
      byChannel: Object.fromEntries(severityByChannel),
    },
    textOnlyFinalReview,
    stuckNudgeV2,
    audit: auditSummary,
    delivery,
    fallbacks: fallbackRecords.length,
    finalReviewIncrement: finalReview === null
      ? null
      : { calls: finalReview.calls, tokens: finalReview.tokens, advice: finalReview.advice, gated: finalReview.gated },
    channels,
    strategies,
    protocols,
    versionFilter,
    versions,
    coverage,
    truncation,
    hostVisibility,
    dispatchConfig,
  }
}

/**
 * 把报告渲染成 Markdown。
 * @param {object} data 报告数据。
 * @param {string} file 日志路径。
 * @returns {string} Markdown 文本。
 */
const ALLOWED_REPORT_CHANNELS = new Set(['tool', 'proactive', 'finalReview', 'audit'])
const ALLOWED_REPORT_STRATEGIES = new Set(['minimax', 'breakthrough', 'proactive'])

function escapeMdCell(value) {
  return String(value ?? '')
    .replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/</g, '＜')
    .replace(/>/g, '＞')
    .replace(/`/g, '\\`')
    .trim()
}

export function renderMarkdown(data, file) {
  const pct = value => (value === null ? '—' : `${(value * 100).toFixed(1)}%`)
  const safeFile = escapeMdCell(file)
  const lines = [
    '# 顾问效果报告',
    '',
    `数据源：\`${safeFile}\``,
    ...(data.versionFilter ? [`版本过滤：\`${escapeMdCell(data.versionFilter)}\`（仅统计该版本决策及关联记录，不含其他版本与回合分母）`] : []),
    `记录数：${data.records}（decision ${data.decisions}）`,
    '',
    '## 总览',
    '',
    '| 指标 | 值 | 口径 |',
    '|---|---|---|',
    `| 成功咨询 | ${data.succeeded} | status=ok |`,
    `| 失败咨询 | ${data.failed} | 其余全部 |`,
    `| focus_too_long 早退 | ${data.focusTooLong?.count ?? 0}（${pct(data.focusTooLong?.rate ?? null)}） | focus 超限未派发早退次数 / 总记录决策数（占 tool 通道 ${pct(data.focusTooLong?.toolRate ?? null)}；最大实际 ${data.focusTooLong?.maxActualCodePoints ?? 0} / 超出 ${data.focusTooLong?.maxExcessCodePoints ?? 0} 码点） |`,
    `| NO_CONCERNS 率 | ${pct(data.noConcernsRate)} | 静默次数 / 成功次数 |`,
    `| 原始 advice 率 | ${pct(data.rawAdviceRate)} | 顾问自己给出建议的次数 / 成功次数（门限不影响这个口径） |`,
    `| 送达率（有效打回） | ${pct(data.deliveryRate)} | 真正交回主模型且未发生 delivery=failed / 已发起调用次数（${data.dispatchedCalls ?? data.decisions}） |`,
    `| 门限静默率 | ${pct(data.gateDropRate)} | 有 findings 但全被严重度门限丢弃 / 成功次数 |`,
    `| 时延 p50 | ${data.p50Ms} ms | 成功咨询的发起到结局 |`,
    `| 时延 p90 | ${data.p90Ms} ms | 同上 |`,
    `| 单建议 token | ${data.tokensPerAdvice ?? '—'} | 已送达且已知用量的建议 token / 已送达且已知用量的次数（分子分母同口径；总未知用量 ${data.usageUnknown ?? 0} 条） |`,
    `| 明确采纳率 | ${pct(data.adoption.rate)} | 未被用户忽略的 accept 或 partial 回执 / 已送达建议总数（不含 audit）；验证改善不等于采纳 |`,
    `| 有效回执覆盖 | ${data.adoption.breakdown.explicit_disposition} / ${data.adoption.total} | 有明确处置且未被忽略的建议 / 已送达建议；缺少回执不代表未采纳 |`,
    `| 用户显式忽略 | ${data.adoption.userIgnored} | 建议审阅行点「忽略」的条数（与采纳分母同口径；audit 忽略 ${data.audit?.ignored ?? 0} 条单列在独立复核小节） |`,
    `| 忽略与推断冲突 | ${data.adoption.ignoredButInferredAdopted} | 旧日志中同时有用户忽略和 write/rewrite 的条数，仅供对照 |`,
    `| 忽略与明确采纳冲突 | ${data.adoption.ignoredButExplicitlyAdopted} | 同时有忽略和 accept/partial 回执，按忽略统计 |`,
    '',
    '## 分版本 × 通道（数据归属）',
    '',
    '每条决策记录带写入方的插件版本；没有该字段的历史记录归 `unknown`，不并进当前版本。',
    '空通道照样出行：决策数与样本数为 0、比率为 `—`，**不是** 0%（零样本不等于零故障）。',
    '',
    '| 版本 | 通道 | 决策数 | 实际派发 | token | 时延样本 | p50 | p90 | p99（仅供参考） |',
    '|---|---|---|---|---|---|---|---|---|',
  ]
  const ms = value => (value === null || value === undefined ? '—' : `${value} ms`)
  for (const [versionName, stat] of Object.entries(data.versions ?? {})) {
    for (const [channelName, entry] of Object.entries(stat.channels ?? {})) {
      const safeVersion = versionName === UNKNOWN_PLUGIN_VERSION ? '`unknown`' : escapeMdCell(versionName)
      const safeChannel = ALLOWED_REPORT_CHANNELS.has(channelName) ? channelName : escapeMdCell(channelName)
      lines.push(`| ${safeVersion} | ${safeChannel} | ${entry.decisions} | ${entry.dispatched} | ${entry.tokens} | ${entry.latencySamples} | ${ms(entry.p50Ms)} | ${ms(entry.p90Ms)} | ${ms(entry.p99Ms)} |`)
    }
    const safeVersion = versionName === UNKNOWN_PLUGIN_VERSION ? '`unknown`' : escapeMdCell(versionName)
    lines.push(`| ${safeVersion} | **合计** | ${stat.decisions} | ${stat.dispatched} | ${stat.tokens} | ${stat.latencySamples} | ${ms(stat.p50Ms)} | ${ms(stat.p90Ms)} | ${ms(stat.p99Ms)} |`)
  }
  lines.push('', '- P99 仅供参考：时延样本少于 20 条时它基本退化为最大值，不能拿来下结论；决策、派发、token、时延样本数各自是独立分母，不要互相替代。')

  lines.push(
    '',
    '## 严重度分布（只含计数，不含正文）',
    '',
    '| 项 | 条数 | 口径 |',
    '|---|---|---|',
    `| blocker | ${data.severity.blocker} | 必须现在改 |`,
    `| concern | ${data.severity.concern} | 实质风险，交付前值得核实 |`,
    `| nit | ${data.severity.nit} | 低严重度 |`,
    `| unknown | ${data.severity.unknown} | 顾问未按格式输出（保守整段打回） |`,
    `| 合计 findings | ${data.severity.findings} | 上面四档之和 |`,
    `| 因低严重度被丢弃 | ${data.severity.droppedLow} | 被门限静默丢弃、**没有**交回主模型的条数 |`,
    `| 门限生效的决策数 | ${data.severity.decisions} | 带严重度元数据的 decision 条数 |`,
    `| 门限路径分布 | severity=${data.severity.gates.severity}, fallback=${data.severity.gates.fallback}, silent=${data.severity.gates.silent}, invalid=${data.severity.gates.invalid}, partial=${data.severity.gates.partial ?? 0} | 各门限路径的决策数（fallback 占比 ${pct(data.severity.fallbackRate)}） |`,
    '',
    '### 分通道 [nit] 过滤（O1）',
    '',
    '| 通道 | 带严重度决策 | blocker | concern | nit | unknown | droppedLow | 纯 [nit] 转静默（nitOnlySilent） |',
    '|---|---|---|---|---|---|---|---|',
  )
  for (const [channelName, entry] of Object.entries(data.severity.byChannel ?? {})) {
    const safeChannel = ALLOWED_REPORT_CHANNELS.has(channelName) ? channelName : escapeMdCell(channelName)
    lines.push(`| ${safeChannel} | ${entry.decisions} | ${entry.blocker} | ${entry.concern} | ${entry.nit} | ${entry.unknown} | ${entry.droppedLow} | ${entry.nitOnlySilent} |`)
  }
  lines.push(
    '',
    '- `tool` 为 O1 会诊静默门，`finalReview` 为终审通道；`droppedLow` 是因低严重度被门限丢弃的条数，`nitOnlySilent` 是纯 `[nit]` 被严重度门限过滤并静默（未打扰主模型）的次数。',
    '',
    '## 建议送达后的行为',
    '',
    '| 证据 | 次数 | 含义 |',
    '|---|---|---|',
    `| verified_after_advice | ${data.adoption.breakdown.verified_after_advice} | 同一验证器由失败转为通过，仅表示验证改善 |`,
    `| mutated_unverified | ${data.adoption.breakdown.mutated_unverified} | 有写类调用，未观察到验证改善（含旧 write） |`,
    `| reply_only | ${data.adoption.breakdown.reply_only} | 仅有后续回复（含旧 rewrite） |`,
    `| unobserved | ${data.adoption.breakdown.unobserved} | 未观察到相关动作或缺少记录（含旧 none） |`,
    `| explicit_disposition | ${data.adoption.breakdown.explicit_disposition} | 明确处置：accept=${data.adoption.dispositions.accept}，partial=${data.adoption.dispositions.partial}，maintain=${data.adoption.dispositions.maintain}，defer=${data.adoption.dispositions.defer} |`,
    `| ignored | ${data.adoption.breakdown.ignored} | 用户显式忽略，优先于其他证据 |`,
    '',
    '## 分通道',
    '',
    '| 通道 | 调用 | 成功 | 失败 | 有建议 | 独立复核 | 未完成复核 | 门限静默 | 静默 | token | p50 | p90 |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|',
  )
  for (const [channel, stat] of Object.entries(data.channels)) {
    const safeChannel = ALLOWED_REPORT_CHANNELS.has(channel) ? channel : escapeMdCell(channel)
    lines.push(`| ${safeChannel} | ${stat.calls} | ${stat.succeeded} | ${stat.failed} | ${stat.advice} | ${stat.audit ?? 0} | ${stat.auditIncomplete ?? 0} | ${stat.gated} | ${stat.noConcerns} | ${stat.tokens} | ${stat.p50Ms} ms | ${stat.p90Ms} ms |`)
  }
  const strategyEntries = Object.entries(data.strategies ?? {})
  if (strategyEntries.length > 0) {
    lines.push('', '## 分模式', '',
      '| 模式 | 调用 | 成功 | 失败 | 有建议 | 门限静默 | 静默 | token | p50 | p90 |',
      '|---|---|---|---|---|---|---|---|---|---|')
    for (const [strategyName, stat] of strategyEntries) {
      const safeStrategy = ALLOWED_REPORT_STRATEGIES.has(strategyName) ? strategyName : escapeMdCell(strategyName)
      lines.push(`| ${safeStrategy} | ${stat.calls} | ${stat.succeeded} | ${stat.failed} | ${stat.advice} | ${stat.gated} | ${stat.noConcerns} | ${stat.tokens} | ${stat.p50Ms} ms | ${stat.p90Ms} ms |`)
    }
  }
  if (data.coverage && data.truncation) {
    const c = data.coverage
    const den = c.denominator
    const cls = c.classification
    const trunc = data.truncation
    const h = data.hostVisibility ?? { diagnosticSamples: 0, diagnostics: {}, records: 0, states: {}, chars: { full: 0, visible: 0 } }
    const listOf = counts => {
      const parts = Object.entries(counts ?? {}).filter(([, value]) => value > 0).map(([key, value]) => `${escapeMdCell(key)}=${value}`)
      return parts.length === 0 ? '无' : parts.join(', ')
    }
    lines.push('', '## 覆盖、截断与宿主可见性', '',
      '### 覆盖状态（`coverage.status`）', '',
      '| 状态 | 条数 |',
      '|---|---|')
    for (const [status, count] of Object.entries(c.statuses)) lines.push(`| ${escapeMdCell(status)} | ${count} |`)
    lines.push(
      '',
      `- 带覆盖元数据的决策 ${c.samples} 条；无覆盖元数据 ${den.noCoverage} 条（后者只计入「无覆盖」计数，不参与任何比率）。`,
      `- 覆盖缺口计数：${listOf(c.gaps)}（一条记录可出现多个缺口，故各缺口条数之和可能大于样本数）。`,
      `- 背景省略 ${c.background.omitted} 条、背景裁剪 ${c.background.clipped} 条、可选历史省略 ${c.background.optionalOmitted} 条、可选历史裁剪 ${c.background.optionalClipped} 条、可选历史压缩 ${c.background.compactedOptional} 条——**分别计数，都不算必要证据缺失**。`,
      '',
      '### 必要证据覆盖（分子分母写死）',
      '',
      `- 有效样本 **${den.eligible}** 条（分母已知且大于零、覆盖计数齐全）：必要证据全到 ${c.necessary.complete} 条，缺失 ${c.necessary.missing} 条，必要证据缺失率 **${pct(c.necessary.missingRate)}**。`,
      `- 未计入分母（各自单列）：分母未知 ${den.unknownDenominator} 条，覆盖计数缺字段 ${den.countsIncomplete} 条，分母为零（空清单） ${den.emptyDenominator} 条，无覆盖元数据 ${den.noCoverage} 条。`,
      `- 四象限分类（只统计有效样本）：必要证据全到**但输出耗尽** ${cls.necessaryCompleteOutputExhausted} 条；必要证据全到、**仅背景被压缩** ${cls.necessaryCompleteBackgroundOnly} 条；必要证据全到且无裁剪 ${cls.necessaryCompleteClean} 条；必要证据缺失且输出耗尽 ${cls.necessaryMissingOutputExhausted} 条；必要证据缺失（非输出原因） ${cls.necessaryMissingOther} 条。`,
    )
    if (den.eligible === 0) lines.push('- 有效样本为 0：缺失率显示 `—`。这是**无样本**，不是零缺失。')
    lines.push(
      '',
      '### 裁剪原因分列',
      '',
      `- 输入裁剪（\`inputTruncation\`）：${trunc.input.samples} 条样本 → ${listOf(trunc.input.causes)}。`,
      `- 输出截断（\`outputTruncation\`）：${trunc.output.samples} 条样本 → ${listOf(trunc.output.causes)}。`,
      `- \`partialReasons\`：${trunc.partialReasons.samples} 条样本 → ${listOf(trunc.partialReasons.reasons)}。`,
      '',
      '### 宿主修剪（DSH 工具结果修剪）',
      '',
      `- 决策诊断里的 hostVisibility（诊断样本 ${h.diagnosticSamples} 条）：full=${h.diagnostics.full ?? 0}, compacted=${h.diagnostics.compacted ?? 0}, not_delivered=${h.diagnostics.not_delivered ?? 0}, unknown=${h.diagnostics.unknown ?? 0}。`,
      `- \`host-visibility\` 记录 ${h.records} 条：full=${h.states.full ?? 0}, compacted=${h.states.compacted ?? 0}, not_delivered=${h.states.not_delivered ?? 0}, unknown=${h.states.unknown ?? 0}；累计字符 full=${h.chars.full} → visible=${h.chars.visible}${h.chars.full > 0 ? `（主模型实际可见 ${(h.chars.visible / h.chars.full * 100).toFixed(1)}%）` : ''}。`,
      '- 插件本地完整结果与主模型可见结果分开记：被宿主修剪不等于结论错误，但主模型不得把修剪后的正文当作完整正文。',
    )
    const versionDiagRows = Object.entries(data.versions ?? {})
    if (versionDiagRows.length > 0) {
      lines.push(
        '',
        '### 分版本：覆盖、缺失与截断对照',
        '',
        '| 版本 | 决策数 | 有效覆盖样本 | 必要证据缺失率 | 全到但输出耗尽 | 全到仅背景压缩 | max_tokens | input_truncated | 宿主修剪 |',
        '|---|---|---|---|---|---|---|---|---|',
      )
      for (const [ver, vStat] of versionDiagRows) {
        const d = vStat.diagnostics
        if (!d) continue
        const verLabel = ver === UNKNOWN_PLUGIN_VERSION ? '`unknown`' : escapeMdCell(ver)
        lines.push(`| ${verLabel} | ${vStat.decisions} | ${d.eligibleCoverage} | ${pct(d.necessaryMissingRate)} | ${d.necessaryCompleteOutputExhausted} | ${d.necessaryCompleteBackgroundOnly} | ${d.maxTokens} | ${d.inputTruncated} | ${d.hostCompacted} |`)
      }
    }
    const dc = data.dispatchConfig
    if (dc && (dc.withReasoningEffort > 0 || dc.withReasoningEffortSource > 0 || dc.withHostMaxTokensSource > 0)) {
      lines.push('', `### 推理档位与宿主 token 上限来源（诊断样本 ${dc.samples ?? 0} 条）`)
      if (dc.withReasoningEffort > 0) lines.push(`- \`reasoningEffort\`：${listOf(dc.reasoningEffort)}。`)
      if (dc.withReasoningEffortSource > 0) lines.push(`- \`reasoningEffortSource\`：${listOf(dc.reasoningEffortSource)}。`)
      if (dc.withHostMaxTokensSource > 0) lines.push(`- \`hostMaxTokensSource\`：${listOf(dc.hostMaxTokensSource)}。`)
    }
  }
  if (data.audit && (data.audit.calls > 0 || data.audit.dispositions > 0)) {
    const a = data.audit
    lines.push('', '## 独立复核（audit）', '',
      `- 共 ${a.calls} 次记录：已交付 ${a.delivered}，未完成（证据不足/未结构化） ${a.incomplete}，失败/未执行 ${a.failed}${a.ignored > 0 ? `，用户显式忽略 ${a.ignored}` : ''}。`,
      `- 处置回执：${a.dispositions} 轮，已回应 ${a.receipts} 项（accept=${a.actions.accept}, partial=${a.actions.partial}, maintain=${a.actions.maintain}, defer=${a.actions.defer}），未决 ${a.unresolved} 项。`)
  }
  if (data.delivery && (data.delivery.committed + data.delivery.confirmed + data.delivery.failed > 0 || (data.fallbacks ?? 0) > 0)) {
    lines.push('', '## 送达确认与降级换路', '',
      `- 送达事件：committed=${data.delivery.committed}，confirmed=${data.delivery.confirmed}，failed=${data.delivery.failed}${(data.fallbacks ?? 0) > 0 ? `；降级换路 ${data.fallbacks} 次` : ''}。`)
  }
  if (data.turns && data.turns.total > 0) {
    const t = data.turns
    const skipParts = Object.entries(t.bySkipReason ?? {}).map(([k, v]) => `${escapeMdCell(k)}=${v}`).join(', ')
    lines.push('', '## 回合分母（含零调用回合）', '',
      `- 共 ${t.total} 轮：零调用 ${t.zeroCall} 轮，有调用 ${t.withCalls} 轮，有送达 ${t.withDelivered} 轮${skipParts ? `（未触发原因：${skipParts}）` : ''}。`,
      `- 实注 nudge：注入 ${t.nudgeInjected} 次，随后跟进 ${t.nudgeFollowed} 次；旧契约兼容（legacy_default）${data.compat?.legacyDefault ?? 0} 次，未派发早退 ${data.earlyExits ?? 0} 次。`)
    const r = t.nudgeResponse
    if (r) lines.push(`- 提醒有效响应率：${pct(r.rate)}（成功返回 ${r.succeeded} / 实注 ${r.injected}，其中派发 ${r.followed}）；旧口径 ${t.total - r.rounds} 轮仅计入历史总数。`)
    const s = t.shadow
    if (s?.rounds > 0) lines.push(`- S 影子评分：${s.rounds} 轮，共 ${s.steps} 步，峰值 ${s.maxPeak}；模拟提醒弱 ${s.weak} 次、强 ${s.strong} 次。仅观测，不触发实际提醒。`)
    const stage = t.firstSolveByStage
    if (stage) lines.push(`- 首次 solve 派发时机（已完成步数 / 总步数）：前段 ${stage.early} 轮，中段 ${stage.middle} 轮，后段 ${stage.late} 轮；缺少轨迹或总步数为零的回合不分段。`)
  }
  const v2 = data.stuckNudgeV2
  if (v2 && v2.events > 0) {
    const countsText = counts => {
      const parts = Object.entries(counts ?? {}).map(([key, value]) => `${escapeMdCell(key)}=${value}`)
      return parts.length === 0 ? '无' : parts.join(', ')
    }
    lines.push('', '## 卡住提醒 v2（stuck-nudge-v2）', '')
    if (v2.unscopedByVersion === true) {
      lines.push('- `stuck-event` 不带 `pluginVersion`，以下为全日志 v2 汇总，不按版本号过滤。')
    }
    lines.push(
      `- 总事件 ${v2.events}，独立样本 ${v2.independentSamples}，会话 ${v2.sessions}；类型 A=${v2.byType.A}, B=${v2.byType.B}, AB=${v2.byType.AB}, other=${v2.byType.other}。`,
      `- 阶梯触达：L0=${v2.ladder.L0}, L1=${v2.ladder.L1}, L2=${v2.ladder.L2}。`,
      `- 跟随率：派发 ${v2.dispatched}/${v2.events}（${pct(v2.followRate)}）；独立样本派发 ${v2.independentDispatched}/${v2.independentSamples}（${pct(v2.independentFollowRate)}）。`,
      `- 信号分布：${countsText(v2.bySignalKind)}。`,
      `- 可用建议 usableAdvice=${v2.usableAdvice}；f3=${v2.f3}, e8=${v2.e8}, lateFollow=${v2.lateFollow}；删失原因：${countsText(v2.byCensorReason)}。`,
    )
  }
  if (data.finalReviewIncrement !== null) {
    const o8 = data.textOnlyFinalReview ?? {
      calls: 0, dispatched: 0, succeeded: 0, failed: 0, advice: 0, partial: 0, gated: 0, noConcerns: 0, tokens: 0, shareOfFinalReview: null,
    }
    lines.push('', '## 终审增量', '',
      `- 收尾复核：${data.finalReviewIncrement.calls} 次调用，${data.finalReviewIncrement.advice} 次给出建议并交回，${data.finalReviewIncrement.gated} 次被严重度门限静默，消耗 ${data.finalReviewIncrement.tokens} token。`,
      `- O8 纯文本长答终审（workUnit=activity）：${o8.calls} 次调用（占终审 ${pct(o8.shareOfFinalReview)}），成功 ${o8.succeeded} / 失败 ${o8.failed}，有建议 ${o8.advice}，残缺 ${o8.partial}，门限静默 ${o8.gated}，静默 ${o8.noConcerns}，消耗 ${o8.tokens} token。`)
  }
  return `${lines.join('\n')}\n`
}

const isMain = typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const records = readRecords(logPath)
  if (records.length === 0) {
    console.error(`consult-advisor: 决策日志为空或不存在（${logPath}）。`)
    console.error('consult-advisor: 先在装了插件的 profile 里用过一次顾问，日志才会出现。')
    process.exit(1)
  }

  const data = summarize(records, { version: versionFilterArg })
  const markdown = renderMarkdown(data, logPath)

  if (asJson) {
    console.log(JSON.stringify(data, null, 2))
  } else {
    console.log(markdown)
  }

  if (outPath !== '') {
    const target = resolve(outPath)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, markdown, 'utf8')
    console.error(`consult-advisor: wrote ${target}`)
  }
}
