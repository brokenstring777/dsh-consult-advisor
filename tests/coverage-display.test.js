import assert from 'node:assert/strict'
import test from 'node:test'
import { summarize } from '../scripts/report.mjs'
import { isDispatchedDecision, sanitizeLogEntry } from '../src/decision-log.js'
import { advisorCardView } from '../src/dsh-go/views.js'
import { buildResult, OUTPUT_SCHEMA, renderResult } from '../src/result.js'

const base = { status: 'compacted', requiredCovered: 3, requiredTotal: 3 }
const soft = { omittedBackground: 4, clippedBackground: 2, omittedOptional: 7, clippedOptional: 1, compactedOptional: 8 }
const card = result => advisorCardView({}, result).children.map(node => node.text).join('\n')
const model = result => renderResult({}, result)[0].text

test('软收敛：模型结果与 schema 区分背景和可选历史，不误报输入缺口', () => {
  const result = buildResult('ok', { verdict: 'on_track', coverage: { ...base, ...soft } })
  for (const [key, count] of Object.entries(soft)) {
    assert.equal(result.coverage[key], count, key)
    assert.equal(OUTPUT_SCHEMA.properties.coverage.properties[key]?.type, 'number')
  }
  assert.match(model(result), /background: 4 omitted, 2 clipped/)
  assert.match(model(result), /optional history: 7 omitted, 1 clipped/)
  assert.doesNotMatch(model(result), /incomplete input|partial review/i)
})

test('软收敛：卡片区分两种历史，背景单独省略时不显示压缩历史零条', () => {
  const show = fields => card(buildResult('ok', { verdict: 'on_track', coverage: { ...base, ...fields } }))
  assert.match(show(soft), /背景省略 4 条、裁剪 2 条/)
  assert.match(show(soft), /可选历史省略 7 条、裁剪 1 条/)
  const background = show({ omittedBackground: 3 })
  assert.match(background, /必要证据 3\/3 · 背景省略 3 条/)
  assert.doesNotMatch(background, /压缩历史 0 条|审阅不完整|输入已截断/)
})

const skips = ['disabled_by_config', 'disabled_by_strategy', 'exceeds_max_batches', 'session_call_budget_exceeded',
  'daily_call_budget_exceeded', 'session_token_budget_exceeded', 'daily_token_budget_exceeded', 'session_budget_exceeded',
  'daily_budget_exceeded', 'user_edited', 'insufficient_budget', 'insufficient_turn_quota', 'insufficient_capacity',
  'no_chunks_needed', 'empty_inventory', 'planning_failed', 'fallback_single_only', 'automatic_channel', 'batch_window_too_small']
const skipped = reason => buildResult('ok', {
  verdict: 'insufficient_evidence', partialReasons: ['input_truncated'],
  coverage: { ...base, status: 'partial', requiredCovered: 2, missingRefs: ['E2'], batchSkipReason: reason,
    plannedBatches: 7, maxBatches: 6, batchesPlanned: 1, totalDispatches: 2 },
})

test('分批跳过：模型结果保留固定原因和预计证据批数，与实际派发分开', () => {
  const schema = OUTPUT_SCHEMA.properties.coverage.properties
  assert.deepEqual(new Set(schema.batchSkipReason?.enum), new Set(skips))
  for (const key of ['plannedBatches', 'maxBatches', 'totalDispatches']) assert.equal(schema[key].type, 'number')
  for (const reason of skips) {
    const text = model(skipped(reason))
    assert.ok(text.includes(`multi-batch skipped: ${reason}`))
    assert.match(text, /planned evidence batches: 7, limit: 6/)
    assert.match(text, /dispatches: 2/)
    assert.doesNotMatch(text, /synthesis saw/)
  }
  assert.equal(skipped('free text').coverage.batchSkipReason, undefined)
})

test('分批跳过：卡片显示不同中文原因、预计批次上限和实际派发，保留缺失证据', () => {
  const labels = new Set()
  for (const reason of skips) {
    const text = card(skipped(reason))
    const label = text.match(/未分批：([^·\n]+)/)?.[1]
    assert.match(label ?? '', /[\u4e00-\u9fff]/, reason)
    labels.add(label)
    assert.match(text, /预计 7 批，上限 6 批/)
    assert.match(text, /实际派发 2 次/)
    assert.match(text, /缺 E2/)
    assert.doesNotMatch(text, /综合仅见/)
  }
  assert.equal(labels.size, skips.length)
  assert.match(card(skipped('daily_token_budget_exceeded')), /每日 token 预算不足/)
  assert.doesNotMatch(card(skipped('constructor')), /未分批/)
})

test('卡片把具体输入、输出限制合并为一条，历史跳批原因不再引导开启多批', () => {
  const value = { ...skipped('disabled_by_config'), advice: '核对缺失证据。', partial: true, partialReasons: ['input_truncated', 'images_missing', 'max_tokens'],
    inputTruncation: { causes: ['budget_trim'], omittedMessages: 0 } }
  const text = card(value)
  assert.match(text, /多批分段审阅已移除/)
  assert.doesNotMatch(text, /开启多批审阅|multiBatchEnabled/)
  assert.match(text, /消息已裁剪以满足总预算/)
  assert.match(text, /未包含全部图片/)
  assert.match(text, /顾问输出/)
  assert.doesNotMatch(text, /部分输入未送达|审阅不完整|已省略消息/)
  assert.equal(advisorCardView({}, value).children.filter(node => node.tone === 'muted').length, 2)
})

const limited = (partialReasons, fields = {}, extra = {}) => buildResult('ok', {
  verdict: 'insufficient_evidence', partialReasons, coverage: { ...base, status: 'complete', ...fields }, ...extra,
})

test('结论受限：模型结果独立标记输入范围、输出截断和顾问判断，保留综合范围', () => {
  const output = limited(['max_tokens'], { status: 'chunked_complete', synthesized: true, batchesPlanned: 4,
    batchesCompleted: 4, totalDispatches: 5 }, { truncated: true })
  assert.match(model(output), /output truncated/)
  assert.match(model(output), /synthesis saw per-batch findings only/)
  assert.match(model(output), /dispatches: 5/)
  assert.doesNotMatch(model(output), /advisor verdict:|input gap/)
  assert.match(model(limited(['insufficient_evidence'])), /advisor verdict: insufficient_evidence/)
  assert.match(model(limited([], { status: 'partial', gaps: ['privacy_summary'] })), /input gap: privacy_summary/)
  assert.match(model(limited(['empty_inventory'], { status: 'partial', emptyInventory: true })), /input gap: empty_inventory/)
  assert.doesNotMatch(model(skipped('disabled_by_strategy')), /advisor verdict:/)
  assert.doesNotMatch(model(buildResult('ok', { coverage: { ...base, omittedBackground: 2 } })), /compacted optional history 0/)
})

test('结论受限：卡片区分隐私摘要、空清单、输出截断与顾问判断', () => {
  const output = card(limited(['max_tokens'], { status: 'chunked_complete', synthesized: true,
    batchesPlanned: 4, batchesCompleted: 4 }, { truncated: true }))
  assert.match(output, /综合仅见各批发现/)
  assert.match(output, /顾问输出/)
  assert.doesNotMatch(output, /证据不足|输入缺口/)
  assert.match(card(limited(['insufficient_evidence'])), /顾问判断证据不足 · 必要证据 3\/3/)
  for (const reasons of [[], ['privacy_summary']]) {
    const privacy = card(limited(reasons, { status: 'partial', gaps: ['privacy_summary'] }))
    assert.match(privacy, /输入缺口：隐私摘要/)
    assert.doesNotMatch(privacy, /输出已截断|顾问判断证据不足/)
  }
  assert.match(card(limited(['empty_inventory'])), /无可审阅证据/)
  assert.match(card(skipped('disabled_by_strategy')), /顾问输入已截断：具体原因未知/)
})

test('日志保留物理尝试标识，供预算计数并与逻辑投递区分', () => {
  const record = sanitizeLogEntry({ kind: 'decision', status: 'provider_error', outcome: 'physical_attempt', dispatched: true }, 1)
  assert.equal(record.outcome, 'physical_attempt')
  assert.ok(isDispatchedDecision(record))
})

test('日志白名单保留覆盖计数与固定原因，不记录正文、引用和非法值', () => {
  const known = { ...soft, status: 'partial', plannedBatches: 8, maxBatches: 6, totalDispatches: 2, gaps: ['privacy_summary'] }
  const sanitize = fields => sanitizeLogEntry({ kind: 'decision', advice: 'PRIVATE',
    partialReasons: ['privacy_summary', 'empty_inventory', 'PRIVATE'],
    coverage: { ...known, gaps: ['privacy_summary', 'PRIVATE'], missingRefs: ['PRIVATE'], text: 'PRIVATE', ...fields },
  }, 1)
  for (const batchSkipReason of skips) {
    const record = sanitize({ batchSkipReason })
    assert.deepEqual(record.coverage, { ...known, batchSkipReason })
    assert.deepEqual(record.partialReasons, ['privacy_summary', 'empty_inventory'])
    assert.doesNotMatch(JSON.stringify(record), /PRIVATE/)
  }
  const invalid = sanitize({ batchSkipReason: 'PRIVATE', clippedOptional: 'PRIVATE', maxBatches: -1, omittedBackground: Infinity })
  for (const key of ['batchSkipReason', 'clippedOptional', 'maxBatches', 'omittedBackground']) assert.equal(invalid.coverage[key], undefined)
})

test('新计数与旧合计同时出现时只展示一次压缩信息，旧记录仍可见', () => {
  const sample = fields => buildResult('ok', { verdict: 'on_track', coverage: { ...base, ...fields } })
  assert.doesNotMatch(card(sample(soft)), /压缩历史 8 条/)
  assert.doesNotMatch(model(sample(soft)), /compacted optional history 8/)
  assert.match(card(sample({ compactedOptional: 8 })), /压缩历史 8 条/)
  assert.match(model(sample({ compactedOptional: 8 })), /compacted optional history 8/)
})

test('旧结果只有裁决或只有输出原因时，保留受限警示并避免误判输入缺口', () => {
  const unknown = limited([])
  assert.match(card(unknown), /证据不足/)
  assert.match(model(unknown), /verdict: insufficient_evidence/)
  assert.doesNotMatch(model(unknown), /advisor verdict:|input gap/)
  const outputOnly = limited(['max_tokens'])
  assert.match(card(outputOnly), /顾问输出.*截断/)
  assert.doesNotMatch(card(outputOnly), /输入缺口|证据不足/)
})

test('报告保留物理尝试调用和消耗，只对最终建议统计一次投递', () => {
  const common = { kind: 'decision', status: 'ok', channel: 'tool', strategy: 'smart', protocol: 'structured', verdict: 'advice' }
  const data = summarize([
    { ...common, outcome: 'physical_attempt', tokens: 120 },
    { ...common, outcome: 'advice', tokens: 80 },
  ])
  assert.equal(data.dispatchedCalls, 2)
  assert.equal(data.channels.tool.tokens, 200)
  assert.equal(data.channels.tool.advice, 1)
  assert.equal(data.strategies.smart.advice, 1)
  assert.equal(data.protocols.structured.advice, 1)
  assert.equal(data.rawAdvice, 1)
  assert.equal(data.delivered, 1)
})
