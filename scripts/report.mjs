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
 *
 * 用法：
 *   node scripts/report.mjs                       # 读默认路径的决策日志
 *   node scripts/report.mjs --log <path>         # 读指定日志
 *   node scripts/report.mjs --json               # 输出 JSON（便于二次处理）
 *   node scripts/report.mjs --out report.md      # 同时写一份 Markdown
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createDecisionLog, decisionsPath } from '../src/decision-log.js'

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

/**
 * 读日志里的全部记录。
 * @param {string} file 日志路径。
 * @returns {object[]} 记录。
 */
function readRecords(file) {
  if (!existsSync(file)) return []
  const log = createDecisionLog({ path: file })
  return log.readAll()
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
 * 判断一条 decision 是否**真的**把建议交回了主模型。
 *
 * 收尾审阅通道经过严重度门限：`outcome === 'gated'` 表示顾问给了 findings
 * 但全被门限丢弃（没有打扰主模型）。其余通道没有门限，`advice` 就是交付。
 * @param {object} decision decision 记录。
 * @returns {boolean} 是否已交付。
 */
function isDelivered(decision) {
  if (decision?.outcome === 'advice' || decision?.outcome === 'partial' || decision?.outcome === 'audit') return true
  if (decision?.outcome === 'gated' || decision?.outcome === 'audit_incomplete' || decision?.outcome === 'no_concerns') return false
  return false
}

/**
 * 把记录汇总成报告数据。
 * @param {object[]} records 原始记录。
 * @returns {object} 报告数据。
 */
export function summarize(records) {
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

  for (const decision of decisions) {
    const channel = decision.channel ?? 'tool'
    if (!byChannel.has(channel)) byChannel.set(channel, makeBucket())
    const bucket = byChannel.get(channel)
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
    if (decision.dispatched === false) earlyExits += 1
    else dispatchedCalls += 1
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
      } else if (outcome === 'partial') {
        bucket.partial += 1
        bucket.advice += 1
        if (stratBucket) {
          stratBucket.partial += 1
          stratBucket.advice += 1
        }
        if (protoBucket) {
          protoBucket.partial += 1
          protoBucket.advice += 1
        }
        if (deliveryFailed) {
          deliveryFailedDeducted += 1
        } else {
          delivered += 1
          if (knownTokens) {
            deliveredWithKnownUsage += 1
            deliveredKnownTokens += decision.tokens
          }
        }
      } else if (outcome !== 'physical_attempt') {
        bucket.advice += 1
        if (stratBucket) stratBucket.advice += 1
        if (protoBucket) protoBucket.advice += 1
        if (isDelivered(decision)) {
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
      if (outcome !== 'physical_attempt' && (outcome === 'advice' || outcome === 'partial' || decision.verdict === 'advice')) rawAdvice += 1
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
    const meta = decision.severity
    if (meta !== null && typeof meta === 'object') {
      severityDecisions += 1
      for (const key of ['blocker', 'concern', 'nit', 'unknown']) {
        if (Number.isFinite(meta[key])) severity[key] += meta[key]
      }
      if (Number.isFinite(meta.dropped)) droppedLow += meta.dropped
      const gateName = typeof meta.gate === 'string' && Object.prototype.hasOwnProperty.call(gates, meta.gate)
        ? meta.gate
        : 'none'
      gates[gateName] += 1
    }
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
    if (decision.outcome !== 'advice' && decision.outcome !== 'partial') continue
    if (deliveryFailed) continue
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

  const strategies = {}
  for (const [strategyName, bucket] of byStrategy) strategies[strategyName] = serializeBucket(bucket)

  const protocols = {}
  for (const [protocolName, bucket] of byProtocol) protocols[protocolName] = serializeBucket(bucket)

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
    },
    audit: auditSummary,
    delivery,
    fallbacks: fallbackRecords.length,
    finalReviewIncrement: finalReview === null
      ? null
      : { calls: finalReview.calls, tokens: finalReview.tokens, advice: finalReview.advice, gated: finalReview.gated },
    channels,
    strategies,
    protocols,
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
  ]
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
  if (data.audit && (data.audit.calls > 0 || data.audit.dispositions > 0)) {
    const a = data.audit
    lines.push('', '## 独立复核（audit）', '',
      `- 共 ${a.calls} 次记录：已交付 ${a.delivered}，未完成（证据不足/未结构化） ${a.incomplete}，失败/未执行 ${a.failed}${a.ignored > 0 ? `，用户显式忽略 ${a.ignored}` : ''}。`,
      `- 处置回执：${a.dispositions} 轮，已回应 ${a.receipts} 项（accept=${a.actions.accept}, partial=${a.actions.partial}, maintain=${a.actions.maintain}, defer=${a.actions.defer}），未决 ${a.unresolved} 项。`)
  }
  if (data.delivery && (data.delivery.committed + data.delivery.confirmed + data.delivery.failed > 0 || (data.fallbacks ?? 0) > 0)) {
    lines.push('', '## 送达确认与降级换路', '',
      `- 送达事件：committed=${data.delivery.committed}，confirmed=${data.delivery.confirmed}，failed=${data.delivery.failed}；降级换路 ${data.fallbacks ?? 0} 次。`)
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
  if (data.finalReviewIncrement !== null) {
    lines.push('', '## 终审增量', '',
      `- 收尾复核：${data.finalReviewIncrement.calls} 次调用，${data.finalReviewIncrement.advice} 次给出建议并交回，${data.finalReviewIncrement.gated} 次被严重度门限静默，消耗 ${data.finalReviewIncrement.tokens} token。`)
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

  const data = summarize(records)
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
