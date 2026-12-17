/**
 * 顾问复核的"改进轮次"（取自 OpenHands Critic 的 iterative refinement）。
 *
 * 原版机制：顾问给一个 0–1 的成功概率；低于阈值时自动追加一条跟进提示，
 * 让主模型继续改进；达到阈值或轮次上限就停。
 *
 * 本插件的落地方式（不改宿主循环）：
 *   - 顾问每次返回时，同时给出一个 `confidence`（模型自评的完成度）；
 *   - 低于 `refineThreshold` 且未到 `maxRefinements` 时，工具结果里附一段
 *     "改进提示"，并允许主模型在同一轮内**再咨询一次**（放宽每轮额度）；
 *   - 改进提示的文本按 OpenHands 的 followup 结构写：指出分数、列出问题、要求逐项核对。
 */

/** 默认阈值：低于它就算"还没做完"。 */
export const DEFAULT_REFINE_THRESHOLD = 0.6

/** 默认最多改进轮次。 */
export const DEFAULT_MAX_REFINEMENTS = 3

/**
 * 判断这次咨询是否应当触发改进轮次。
 * @param {{confidence?: number, enabled?: boolean, threshold?: number, refinements?: number, max?: number}} input 输入。
 * @returns {boolean} 是否继续改进。
 */
export function shouldRefine({ confidence, enabled, threshold, refinements, max }) {
  if (enabled !== true) return false
  if (typeof confidence !== 'number' || !Number.isFinite(confidence)) return false
  const limit = Number.isSafeInteger(max) && max > 0 ? max : DEFAULT_MAX_REFINEMENTS
  if (Number.isSafeInteger(refinements) && refinements >= limit) return false
  const cut = typeof threshold === 'number' && Number.isFinite(threshold) ? threshold : DEFAULT_REFINE_THRESHOLD
  return confidence < cut
}

/**
 * 构造改进提示（结构对齐 OpenHands 的 get_followup_prompt）。
 * @param {{confidence: number, refinement: number, max: number, advice?: string}} input 输入。
 * @returns {string} 提示文本。
 */
export function buildRefinementPrompt({ confidence, refinement, max, advice }) {
  const percent = Math.round(confidence * 100)
  const lines = [
    `The advisor rates this work at about ${percent}% complete (refinement ${refinement} of ${max}).`,
    '',
    'Before you finish:',
    '1. Re-read what the user asked for and list each requirement.',
    '2. Mark each one as met or not met, using only what you can show.',
    '3. Fix the ones that are not met, then verify with a real check.',
  ]
  if (typeof advice === 'string' && advice.trim().length > 0) {
    lines.push('', 'The advisor pointed at:', '', advice.trim())
  }
  lines.push('', 'When you are done, consult the advisor once more.')
  return lines.join('\n')
}

/**
 * 从顾问建议正文里尽力读出模型自评的完成度。
 *
 * 百分比要求有自评语境（如 "80% complete"）；小数和十分制沿用原规则。
 * 读不到就返回 undefined——绝不猜。
 * @param {string} text 建议正文。
 * @returns {number|undefined} 0–1 的完成度。
 */
export function readConfidence(text) {
  if (typeof text !== 'string' || text.length === 0) return undefined
  // 材料中的比例不是自评；只接受同一行的评分标签或完成度表述，保留原文先后顺序。
  const percent = /(?:\b(?:completeness|progress|confidence)\b|需求覆盖率|完成度|置信度)[ \t]*[:：=]?[ \t]*(\d{1,3})[ \t]*%|(?<!\.)\b(\d{1,3})[ \t]*%[ \t]*(?:complete|done|met|correct|ready)\b/i.exec(text)
  if (percent !== null) {
    const value = Number(percent[1] ?? percent[2])
    if (value >= 0 && value <= 100) return value / 100
  }
  const fraction = /\b(?:completeness|progress|confidence)\s*[:=]\s*(0?\.\d+|1(?:\.0+)?)\b/i.exec(text)
  if (fraction !== null) {
    const value = Number(fraction[1])
    if (value >= 0 && value <= 1) return value
  }
  const ratio = /\b(\d{1,2})\s*\/\s*10\b/.exec(text)
  if (ratio !== null) {
    const value = Number(ratio[1])
    if (value >= 0 && value <= 10) return value / 10
  }
  return undefined
}
