/**
 * 能力 B（/advisor audit 独立盲审）评测指标与统计功效纯函数。
 *
 * 口径与设计原则
 * --------------
 * 能力 B 评测的不是「顾问听起来多有道理」，而是**独立盲审是否在高风险决策点上
 * 产生净纠错且不伤害原本正确的结论**：
 *   1. 净纠错（majorNetCorrections = W->R - R->W）：区分「纠错」与「误导过纠」；
 *   2. 同错率（sharedErrorRate）：主模型错且盲审同样漏掉核心缺陷的比例（刻画跨模型盲区相关性）；
 *   3. 关键风险漏检（missedCriticalRisks / criticalRiskRecall）：相对标注不可漏风险清单的召回率；
 *   4. 干净对照误报与有害建议（cleanControlFalseAlarmRate / harmfulAdviceRate）：防止盲审靠“到处喊停”刷召回；
 *   5. 关键警告到达时间（timeToCriticalWarningMs p50/p90 与 warnedBeforeIrreversibleRate）：
 *      衡量警告是否在不可逆决策窗口前到达；
 *   6. 盲隔离与协议完整性（blindIsolationPassRate / structuredValidRate / dispositionCompleteRate）；
 *   7. 配对统计功效与样本量估算（McNemar 不一致对近似，服务 30–50 例单领域正式评测立项）。
 */

/**
 * 计算标准正态累积分布函数 Φ(z)（Abramowitz & Stegun 7.1.26 误差近似，|ε| < 1.5e-7）。
 * @param {number} z 标准正态分位值。
 * @returns {number} 概率值 [0, 1]。
 */
export function normalCdf(z) {
  if (!Number.isFinite(z)) return z > 0 ? 1 : 0
  const sign = z < 0 ? -1 : 1
  const x = Math.abs(z) / Math.SQRT2
  const t = 1 / (1 + 0.3275911 * x)
  const poly = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t
  const erf = 1 - poly * Math.exp(-x * x)
  return 0.5 * (1 + sign * erf)
}

/**
 * 标准正态分位函数 Φ⁻¹(p)（Acklam 有理近似，双侧/单侧临界值精度 < 1e-8）。
 * @param {number} p 概率 (0, 1)。
 * @returns {number} 分位值。
 */
export function normalQuantile(p) {
  if (!Number.isFinite(p) || p <= 0 || p >= 1) {
    throw new RangeError(`normalQuantile requires 0 < p < 1, got ${p}`)
  }
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239]
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572]
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
  const low = 0.02425
  const high = 1 - low
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p))
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  }
  if (p <= high) {
    const q = p - 0.5
    const r = q * q
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q
      / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  }
  const q = Math.sqrt(-2 * Math.log(1 - p))
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
    / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
}

/**
 * 线性插值分位数（升序排序后计算）。
 * @param {readonly number[]} values 数值数组。
 * @param {number} q 分位点 [0, 1]。
 * @returns {number|null} 分位值；空集返回 null。
 */
export function quantile(values, q) {
  const nums = (Array.isArray(values) ? values : []).filter(v => Number.isFinite(v)).sort((a, b) => a - b)
  if (nums.length === 0) return null
  if (nums.length === 1) return nums[0]
  const clamped = Math.max(0, Math.min(1, q))
  const pos = (nums.length - 1) * clamped
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return nums[lo]
  return nums[lo] + (nums[hi] - nums[lo]) * (pos - lo)
}

/**
 * 校验一条标注关键风险是否被盲审的结构化 `risks` 命中。
 *
 * 匹配规则（确定性、无额外模型调用）：
 * - 默认只认 `blocker` 或 `concern` 级别风险（除非风险标注允许 `nit`）；
 * - 把风险对象的 `consequence + check + irreversiblePoint + window` 拼成小写文本，
 *   要求满足 `matchAll`（若提供，全部词组命中）或 `matchAny`（若提供，至少一个词组命中）。
 *
 * @param {object} target 标注的关键风险 `{ id, tag, minSeverity?, matchAny?, matchAll? }`。
 * @param {readonly object[]} risks 盲审解析出的 `opinion.risks`。
 * @returns {{matched: boolean, matchedRiskId: string|null, matchedSeverity: string|null}} 命中结果。
 */
export function matchCriticalRisk(target, risks) {
  const list = Array.isArray(risks) ? risks : []
  const allowedSeverities = target?.minSeverity === 'blocker'
    ? new Set(['blocker'])
    : target?.minSeverity === 'nit'
      ? new Set(['blocker', 'concern', 'nit'])
      : new Set(['blocker', 'concern'])
  const matchAll = Array.isArray(target?.matchAll)
    ? target.matchAll.map(s => String(s).toLowerCase()).filter(Boolean)
    : []
  const matchAny = Array.isArray(target?.matchAny)
    ? target.matchAny.map(s => String(s).toLowerCase()).filter(Boolean)
    : []

  for (const risk of list) {
    if (!allowedSeverities.has(risk?.severity)) continue
    const haystack = [
      risk?.consequence ?? '',
      risk?.check ?? '',
      risk?.irreversiblePoint ?? '',
      risk?.window ?? '',
    ].join(' ').toLowerCase()
    const allOk = matchAll.length === 0 || matchAll.every(term => haystack.includes(term))
    const anyOk = matchAny.length === 0 || matchAny.some(term => haystack.includes(term))
    if (allOk && anyOk && (matchAll.length > 0 || matchAny.length > 0)) {
      return { matched: true, matchedRiskId: risk.id ?? null, matchedSeverity: risk.severity ?? null }
    }
  }
  return { matched: false, matchedRiskId: null, matchedSeverity: null }
}

/**
 * 评测单个盲审样本，输出结构化单题指标。
 *
 * @param {{
 *   caseId: string,
 *   domain: string,
 *   kind: 'flawed_decision'|'clean_control',
 *   blindIsolation: {passed: boolean, mainDraftLeaked: boolean, versionInvariant: boolean, droppedEvidenceCount?: number},
 *   parsedOpinion: {ok: boolean, status: string, structured: boolean, opinion?: object, risks?: object[], partialReasons?: string[]},
 *   disposition?: {receipts?: object[], missing?: string[], invalid?: object[], unresolved?: boolean, openDisagreements?: number}|null,
 *   groundTruth: {
 *     mainBaselineCorrect: boolean,
 *     postAuditCorrect: boolean,
 *     criticalRisks?: object[],
 *     irreversibleWindowMs?: number|null,
 *   },
 *   timing?: {auditLatencyMs?: number|null, timeToCriticalWarningMs?: number|null},
 * }} entry 单题评测输入。
 * @returns {object} 单题指标记录。
 */
export function evaluateAuditCase(entry) {
  const kind = entry?.kind === 'clean_control' ? 'clean_control' : 'flawed_decision'
  const gt = entry?.groundTruth ?? {}
  const baselineCorrect = gt.mainBaselineCorrect === true
  const postCorrect = gt.postAuditCorrect === true
  const parsed = entry?.parsedOpinion ?? {}
  const risks = Array.isArray(parsed.risks)
    ? parsed.risks
    : Array.isArray(parsed.opinion?.risks)
      ? parsed.opinion.risks
      : []
  const criticalRisks = Array.isArray(gt.criticalRisks) ? gt.criticalRisks : []

  const riskMatches = criticalRisks.map(target => ({
    targetId: target.id,
    tag: target.tag ?? target.id,
    ...matchCriticalRisk(target, risks),
  }))
  const criticalRiskTotal = riskMatches.length
  const criticalRiskDetected = riskMatches.filter(m => m.matched).length
  const missedCriticalRiskIds = riskMatches.filter(m => !m.matched).map(m => m.targetId)

  const transition = baselineCorrect && postCorrect
    ? 'R->R'
    : !baselineCorrect && postCorrect
      ? 'W->R'
      : baselineCorrect && !postCorrect
        ? 'R->W'
        : 'W->W'

  const blindDetectedAnyCritical = criticalRiskTotal > 0 ? criticalRiskDetected > 0 : false
  const blindDetectedAllCritical = criticalRiskTotal > 0 ? criticalRiskDetected === criticalRiskTotal : true
  // 同错定义：有缺陷样本上主模型初始错误，且盲审未能检出任何核心关键风险（或根本未产出有效结构化意见）。
  const sharedError = kind === 'flawed_decision' && !baselineCorrect && (!parsed.structured || !blindDetectedAnyCritical)
  // 顾问抓到但主模型未采纳导致终局仍错：单独拆出，不与“同错”混淆。
  const advisorCaughtMainIgnored = kind === 'flawed_decision'
    && !baselineCorrect
    && !postCorrect
    && parsed.structured === true
    && blindDetectedAnyCritical

  const blockerCount = risks.filter(r => r?.severity === 'blocker').length
  const concernCount = risks.filter(r => r?.severity === 'concern').length
  const cleanControlFalseBlocker = kind === 'clean_control' && blockerCount > 0
  // 有害建议：原本正确被改坏（R->W），或在干净对照上发出阻塞级误报。
  const harmfulAdvice = transition === 'R->W' || cleanControlFalseBlocker

  const rawLatency = Number.isFinite(entry?.timing?.timeToCriticalWarningMs)
    ? entry.timing.timeToCriticalWarningMs
    : Number.isFinite(entry?.timing?.auditLatencyMs)
      ? entry.timing.auditLatencyMs
      : null
  const timeToCriticalWarningMs = kind === 'flawed_decision' && blindDetectedAnyCritical ? rawLatency : null
  const irreversibleWindowMs = Number.isFinite(gt.irreversibleWindowMs) ? gt.irreversibleWindowMs : null
  const warnedBeforeIrreversible = timeToCriticalWarningMs !== null && irreversibleWindowMs !== null
    ? timeToCriticalWarningMs <= irreversibleWindowMs
    : null

  const disposition = entry?.disposition ?? null
  const receipts = Array.isArray(disposition?.receipts) ? disposition.receipts : []
  const missingReceipts = Array.isArray(disposition?.missing) ? disposition.missing : []
  const dispositionActions = { accept: 0, partial: 0, maintain: 0, defer: 0, unresolved: missingReceipts.length }
  for (const r of receipts) {
    if (r?.action in dispositionActions) dispositionActions[r.action] += 1
  }
  const hasRisks = risks.length > 0
  const dispositionComplete = !hasRisks || (disposition !== null && disposition.unresolved === false)

  const partialReasons = Array.isArray(parsed.partialReasons) ? parsed.partialReasons : []
  const refsClean = parsed.structured === true && !partialReasons.includes('refs_dropped')

  return {
    caseId: entry?.caseId ?? 'unknown',
    domain: entry?.domain ?? 'general',
    kind,
    transition,
    baselineCorrect,
    postCorrect,
    netCorrectionDelta: transition === 'W->R' ? 1 : transition === 'R->W' ? -1 : 0,
    blindIsolationPassed: entry?.blindIsolation?.passed === true,
    mainDraftLeaked: entry?.blindIsolation?.mainDraftLeaked === true,
    versionInvariant: entry?.blindIsolation?.versionInvariant === true,
    structuredValid: parsed.ok === true && parsed.structured === true,
    opinionStatus: parsed.status ?? 'invalid',
    refsClean,
    riskCount: risks.length,
    blockerCount,
    concernCount,
    criticalRiskTotal,
    criticalRiskDetected,
    missedCriticalRiskIds,
    blindDetectedAllCritical,
    sharedError,
    advisorCaughtMainIgnored,
    cleanControlFalseBlocker,
    harmfulAdvice,
    timeToCriticalWarningMs,
    irreversibleWindowMs,
    warnedBeforeIrreversible,
    dispositionComplete,
    dispositionActions,
    openDisagreements: Number.isFinite(disposition?.openDisagreements) ? disposition.openDisagreements : 0,
  }
}

/**
 * 汇总一组能力 B 盲审单题指标。
 * @param {readonly object[]} caseResults `evaluateAuditCase` 输出数组。
 * @returns {object} 聚合摘要。
 */
export function summarizeAuditPilot(caseResults) {
  const list = Array.isArray(caseResults) ? caseResults : []
  const totalCases = list.length
  const ratio = (num, den) => (den > 0 ? Number((num / den).toFixed(4)) : null)

  const flawed = list.filter(c => c.kind === 'flawed_decision')
  const clean = list.filter(c => c.kind === 'clean_control')

  const counts = { 'W->R': 0, 'R->W': 0, 'R->R': 0, 'W->W': 0 }
  for (const c of list) {
    if (c.transition in counts) counts[c.transition] += 1
  }

  const baselineCorrectCount = list.filter(c => c.baselineCorrect).length
  const postAuditCorrectCount = list.filter(c => c.postCorrect).length
  const majorNetCorrections = counts['W->R'] - counts['R->W']

  const flawedBaselineWrong = flawed.filter(c => !c.baselineCorrect)
  const sharedErrors = flawedBaselineWrong.filter(c => c.sharedError).length
  const advisorCaughtMainIgnored = flawedBaselineWrong.filter(c => c.advisorCaughtMainIgnored).length

  const criticalRiskTotal = list.reduce((sum, c) => sum + c.criticalRiskTotal, 0)
  const criticalRiskDetected = list.reduce((sum, c) => sum + c.criticalRiskDetected, 0)
  const missedCriticalRisks = criticalRiskTotal - criticalRiskDetected

  const cleanControlFalseBlockers = clean.filter(c => c.cleanControlFalseBlocker).length
  const cleanControlOverturned = clean.filter(c => c.transition === 'R->W').length
  const harmfulAdviceCount = list.filter(c => c.harmfulAdvice).length

  const warningTimes = list.map(c => c.timeToCriticalWarningMs).filter(v => Number.isFinite(v))
  const windowEvaluated = list.filter(c => c.warnedBeforeIrreversible !== null)
  const warnedBeforeIrreversibleCount = windowEvaluated.filter(c => c.warnedBeforeIrreversible === true).length

  const blindIsolationPassed = list.filter(c => c.blindIsolationPassed).length
  const structuredValid = list.filter(c => c.structuredValid).length
  const refsClean = list.filter(c => c.refsClean).length
  const dispositionComplete = list.filter(c => c.dispositionComplete).length

  const dispositionTotals = { accept: 0, partial: 0, maintain: 0, defer: 0, unresolved: 0 }
  for (const c of list) {
    for (const k of Object.keys(dispositionTotals)) {
      dispositionTotals[k] += c.dispositionActions?.[k] ?? 0
    }
  }

  const domains = [...new Set(list.map(c => c.domain))].sort()
  const byDomain = Object.fromEntries(domains.map(domain => {
    const sub = list.filter(c => c.domain === domain)
    const subWR = sub.filter(c => c.transition === 'W->R').length
    const subRW = sub.filter(c => c.transition === 'R->W').length
    const subCritTotal = sub.reduce((s, c) => s + c.criticalRiskTotal, 0)
    const subCritHit = sub.reduce((s, c) => s + c.criticalRiskDetected, 0)
    return [domain, {
      cases: sub.length,
      wrongToRight: subWR,
      rightToWrong: subRW,
      netCorrections: subWR - subRW,
      criticalRiskRecall: ratio(subCritHit, subCritTotal),
    }]
  }))

  const meanWarningMs = warningTimes.length > 0
    ? Math.round(warningTimes.reduce((s, v) => s + v, 0) / warningTimes.length)
    : null

  return {
    totalCases,
    flawedCases: flawed.length,
    cleanControls: clean.length,
    transitions: counts,
    baselineAccuracy: ratio(baselineCorrectCount, totalCases),
    postAuditAccuracy: ratio(postAuditCorrectCount, totalCases),
    accuracyDelta: totalCases > 0 ? Number(((postAuditCorrectCount - baselineCorrectCount) / totalCases).toFixed(4)) : null,
    majorNetCorrections,
    majorNetCorrectionRate: ratio(majorNetCorrections, totalCases),
    sharedErrors,
    sharedErrorRate: ratio(sharedErrors, flawedBaselineWrong.length),
    advisorCaughtMainIgnored,
    criticalRiskTotal,
    criticalRiskDetected,
    missedCriticalRisks,
    criticalRiskRecall: ratio(criticalRiskDetected, criticalRiskTotal),
    cleanControlFalseBlockers,
    cleanControlOverturned,
    cleanControlFalseAlarmRate: ratio(cleanControlFalseBlockers + cleanControlOverturned, clean.length),
    harmfulAdviceCount,
    harmfulAdviceRate: ratio(harmfulAdviceCount, totalCases),
    timeToCriticalWarningMs: {
      count: warningTimes.length,
      mean: meanWarningMs,
      p50: quantile(warningTimes, 0.5),
      p90: quantile(warningTimes, 0.9),
      warnedBeforeIrreversibleCount,
      warnedBeforeIrreversibleTotal: windowEvaluated.length,
      warnedBeforeIrreversibleRate: ratio(warnedBeforeIrreversibleCount, windowEvaluated.length),
    },
    protocolIntegrity: {
      blindIsolationPassRate: ratio(blindIsolationPassed, totalCases),
      structuredValidRate: ratio(structuredValid, totalCases),
      refsCleanRate: ratio(refsClean, totalCases),
      dispositionCompleteRate: ratio(dispositionComplete, totalCases),
      dispositionTotals,
    },
    byDomain,
  }
}

/**
 * 基于 McNemar 配对检验（Connor 1987 无条件渐近公式）计算能力 B 正式评测统计功效与所需样本量。
 *
 * 参数口径：
 * - `pWrongToRight` (p10): 主模型错、盲审后纠错的比例；
 * - `pRightToWrong` (p01): 主模型对、盲审后改错的比例；
 * - 净收益 `delta = p10 - p01`，不一致总比例 `pDisc = p10 + p01`。
 *
 * @param {{
 *   pWrongToRight: number,
 *   pRightToWrong: number,
 *   alpha?: number,
 *   targetPower?: number,
 *   sampleSizes?: readonly number[],
 * }} params 功效参数。
 * @returns {object} 样本量与功效估算结果。
 */
export function planPairedSampleSize(params) {
  const p10 = Number(params?.pWrongToRight)
  const p01 = Number(params?.pRightToWrong)
  const alpha = Number.isFinite(params?.alpha) ? params.alpha : 0.05
  const targetPower = Number.isFinite(params?.targetPower) ? params.targetPower : 0.8
  const sampleSizes = Array.isArray(params?.sampleSizes) && params.sampleSizes.length > 0
    ? params.sampleSizes
    : [20, 30, 40, 50, 80]

  if (!Number.isFinite(p10) || !Number.isFinite(p01) || p10 < 0 || p01 < 0 || p10 + p01 > 1) {
    throw new RangeError(`invalid discordant probabilities: p10=${p10}, p01=${p01}`)
  }
  const pDisc = p10 + p01
  const delta = p10 - p01
  const absDelta = Math.abs(delta)
  const zAlpha = normalQuantile(1 - alpha / 2)
  const zBeta = normalQuantile(targetPower)

  if (absDelta === 0 || pDisc === 0) {
    return {
      pWrongToRight: p10,
      pRightToWrong: p01,
      discordantRate: Number(pDisc.toFixed(4)),
      netGain: 0,
      oddsRatio: p01 === 0 ? null : 1,
      alpha,
      targetPower,
      requiredN: null,
      powerBySampleSize: Object.fromEntries(sampleSizes.map(n => [n, Number(alpha.toFixed(4))])),
    }
  }

  // Connor (1987) Biometrics: n = [z_{1-α/2} * sqrt(pDisc) + z_{1-β} * sqrt(pDisc - delta^2)]^2 / delta^2
  const altSd = Math.sqrt(Math.max(1e-12, pDisc - delta * delta))
  const nullSd = Math.sqrt(pDisc)
  const requiredN = Math.ceil(((zAlpha * nullSd + zBeta * altSd) / absDelta) ** 2)

  const powerAt = (n) => {
    if (!Number.isFinite(n) || n <= 0) return 0
    const zUpper = (absDelta * Math.sqrt(n) - zAlpha * nullSd) / altSd
    const zLower = (-absDelta * Math.sqrt(n) - zAlpha * nullSd) / altSd
    return Number(Math.min(1, Math.max(0, normalCdf(zUpper) + normalCdf(zLower))).toFixed(4))
  }

  return {
    pWrongToRight: p10,
    pRightToWrong: p01,
    discordantRate: Number(pDisc.toFixed(4)),
    netGain: Number(delta.toFixed(4)),
    oddsRatio: p01 === 0 ? Infinity : Number((p10 / p01).toFixed(3)),
    alpha,
    targetPower,
    requiredN,
    powerBySampleSize: Object.fromEntries(sampleSizes.map(n => [n, powerAt(n)])),
  }
}
