/**
 * 决策日志 / 采纳推断 / 预算闸门 / 观测层的离线单测。
 *
 * 这些模块决定「顾问到底有没有用」怎么被度量，所以判定口径必须被锁住：
 * 判定放宽一点，报告就会系统性高估顾问的价值。
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

import { createDecisionLog, dayKey, hashAdvice, resolveDshHome, sanitizeLogEntry } from '../src/decision-log.js'
import { CHANNEL, RESPONSE, createAdoptionTracker } from '../src/adoption.js'
import { BUDGET_SCOPE, createBudgetGuard, normalizeLimit } from '../src/budget.js'
import { normalizeConfig } from '../src/config.js'
import { createInsights } from '../src/insights.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'
import { renderMarkdown, summarize } from '../scripts/report.mjs'
import { verifyNpmPublishedVersion } from '../scripts/market-sync.mjs'

/**
 * 建一个临时目录。
 * @returns {string} 目录路径。
 */
function tempDir() {
  return mkdtempSync(join(tmpdir(), 'advisor-decisions-'))
}

test('决策日志：只写元数据与建议哈希，正文不进盘', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const log = createDecisionLog({ path: file, now: () => 1_700_000_000_000 })
    log.append({
      kind: 'decision',
      id: 'd-1',
      sessionId: 's1',
      channel: CHANNEL.TOOL,
      status: 'ok',
      outcome: 'advice',
      route: 'antigravity/gemini-4-neon',
      durationMs: 1234,
      tokens: 2000,
      adviceHash: hashAdvice('用户路径是 C:\\Users\\Z\\secret'),
      adviceChars: 22,
      day: dayKey(1_700_000_000_000),
    })
    const raw = readFileSync(file, 'utf8')
    assert.ok(raw.includes('"kind":"decision"'))
    assert.ok(!raw.includes('C:\\Users\\Z\\secret'), '正文绝不能落盘')
    // 哈希必须稳定：同一段建议重复出现时能对上。
    assert.equal(hashAdvice('abc'), hashAdvice('abc'))
    assert.notEqual(hashAdvice('abc'), hashAdvice('abd'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('决策日志：超过字节阈值后轮转，且保留上限生效', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const log = createDecisionLog({ path: file, maxBytes: 200, maxFiles: 2, now: () => 1 })
    for (let i = 0; i < 20; i += 1) {
      log.append({ kind: 'decision', id: `d-${i}`, sessionId: 's'.repeat(40) })
    }
    assert.ok(existsSync(file))
    assert.ok(existsSync(`${file}.1`), '应产生轮转文件')
    assert.ok(!existsSync(`${file}.2`), '超出保留上限的旧文件应被删掉')
    // 保留上限是「文件数」而不是「记录数」：更早的记录随轮转被丢弃。
    const all = log.readAll()
    assert.ok(all.length > 0 && all.length < 20, `应只保留最近若干条，实际 ${all.length}`)
    // 保留的必须是**最新**的那些（轮转按时间从旧到新读）。
    assert.equal(all[all.length - 1].id, 'd-19')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('决策日志：dayTotals 只统计当天，且忽略非 decision 记录', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const log = createDecisionLog({ path: file, now: () => 1 })
    log.append({ kind: 'decision', id: 'a', day: '2026-12-11', status: 'ok', tokens: 100 })
    log.append({ kind: 'decision', id: 'b', day: '2026-12-11', status: 'ok', tokens: 50 })
    log.append({ kind: 'response', id: 'a', response: 'write', day: '2026-12-11' })
    log.append({ kind: 'decision', id: 'c', day: '2026-12-10', status: 'ok', tokens: 999 })
    const totals = log.dayTotals('2026-12-11')
    assert.equal(totals.calls, 2)
    assert.equal(totals.tokens, 150)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('决策日志：已真实派发的失败计入日额度与已知 token，未派发早退不占额度', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const log = createDecisionLog({ path: file, now: () => 1 })
    log.append({ kind: 'decision', id: 'ok', day: '2026-12-11', status: 'ok', dispatched: true, tokens: 100 })
    log.append({ kind: 'decision', id: 'timeout', day: '2026-12-11', status: 'timeout', dispatched: true, tokens: 40 })
    log.append({ kind: 'decision', id: 'invalid', day: '2026-12-11', status: 'invalid_output', dispatched: true, usageUnknown: true })
    log.append({ kind: 'decision', id: 'early-exit', day: '2026-12-11', status: 'not_confirmed', dispatched: false, tokens: 0 })
    const totals = log.dayTotals('2026-12-11')
    assert.equal(totals.calls, 3, '已真实派发的成功与失败均计入日次数，未派发早退不计')
    assert.equal(totals.tokens, 140, '已知 token（含已派发失败返回的 token）计入日用量')
    assert.equal(log.dayCallsAll('2026-12-11'), 3)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('决策日志：enabled=false 时完全不写盘', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const log = createDecisionLog({ enabled: false, path: file })
    assert.equal(log.append({ kind: 'decision', id: 'x' }), false)
    assert.equal(existsSync(file), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P1-8 决策日志整体白名单：剥离未登记字段与正文，拒绝未知记录类型', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const log = createDecisionLog({ path: file, now: () => 1_700_000_000_000 })
    assert.equal(log.append({ kind: 'unknown_kind', id: 'x' }), false)
    assert.equal(log.append({
      kind: 'decision',
      id: 'd-wl-1',
      sessionId: 's-1',
      channel: 'tool',
      status: 'ok',
      outcome: 'advice',
      protocol: 'solve',
      compat: 'legacy_default',
      nudgeExposure: 'candidate_only',
      dispatched: true,
      edited: false,
      humanGeneration: 2,
      strategyEpoch: 1,
      advice: '绝对不能落盘的正文',
      focus: '绝密问题原文',
      prompt: '系统提示词',
      padding: '未登记键',
      day: '2026-12-13',
    }), true)
    const [rec] = log.readAll()
    assert.equal(rec.protocol, 'solve')
    assert.equal(rec.compat, 'legacy_default')
    assert.equal(rec.nudgeExposure, 'candidate_only')
    assert.equal(rec.humanGeneration, 2)
    assert.equal(rec.strategyEpoch, 1)
    assert.equal(rec.advice, undefined)
    assert.equal(rec.focus, undefined)
    assert.equal(rec.prompt, undefined)
    assert.equal(rec.padding, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('决策日志：保留输入截断的结构化原因，但不落原文或未知字段', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const log = createDecisionLog({ path: file, now: () => 1_700_000_000_000 })
    log.append({
      kind: 'decision',
      id: 'd-truncation',
      status: 'ok',
      outcome: 'partial',
      partialReasons: ['input_truncated'],
      inputTruncation: {
        causes: ['args_clip', 'budget_trim', 'unknown_cause', 'args_clip'],
        imagesDropped: 2,
        tierDroppedMessages: 1,
        omittedMessages: 2,
        contentClippedMessages: 0,
        argsClippedMessages: 1,
        compactedMessages: 3,
        maxConversationBytes: 10000,
        transcriptBytesBefore: 2_000_000,
        transcriptBytesAfter: 9000,
        clippedItems: ['tool:read', 'tool:private-name'],
        raw: '用户原文不应落盘',
      },
    })
    assert.doesNotMatch(readFileSync(file, 'utf8'), /用户原文|clippedItems|private-name|unknown_cause/)
    const [record] = log.readAll()
    assert.deepEqual(record.inputTruncation, {
      causes: ['args_clip', 'budget_trim'],
      omittedMessages: 2,
      contentClippedMessages: 0,
      argsClippedMessages: 1,
      compactedMessages: 3,
      maxConversationBytes: 10000,
      transcriptBytesBefore: 2_000_000,
      transcriptBytesAfter: 9000,
      imagesDropped: 2,
      tierDroppedMessages: 1,
    })
    assert.equal(record.inputTruncation.raw, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('采纳推断：写类工具调用算采纳，只读工具不算', () => {
  const tracker = createAdoptionTracker({ now: () => 1 })
  tracker.note('s1', { id: 'd-1', channel: CHANNEL.TOOL })
  assert.equal(tracker.observeToolCall('s1', 'read', {}).length, 0, '只读工具不应算采纳')
  assert.equal(tracker.observeToolCall('s1', 'grep', {}).length, 0)
  const hit = tracker.observeToolCall('s1', 'write', { path: 'a.ts' })
  assert.equal(hit.length, 1)
  assert.equal(hit[0].response, RESPONSE.WRITE)
  // 同一条建议不被重复记两次。
  assert.equal(tracker.observeToolCall('s1', 'write', {}).length, 0)
})

test('采纳推断：工具通道不因「又有一条回复」算改写', () => {
  const tracker = createAdoptionTracker({ now: () => 1 })
  tracker.note('s1', { id: 'd-1', channel: CHANNEL.TOOL })
  assert.equal(tracker.observeAssistantMessage('s1').length, 0, '工具通道的下一条回复不是改写')
})

test('采纳推断：收尾审阅通道的后续回复算改写', () => {
  const tracker = createAdoptionTracker({ now: () => 1 })
  tracker.note('s1', { id: 'd-1', channel: CHANNEL.FINAL_REVIEW })
  const hit = tracker.observeAssistantMessage('s1')
  assert.equal(hit.length, 1)
  assert.equal(hit[0].response, RESPONSE.REWRITE)
})

test('采纳推断：settle 把没有信号的记录结为 none', () => {
  const tracker = createAdoptionTracker({ now: () => 1 })
  tracker.note('s1', { id: 'd-1', channel: CHANNEL.FINAL_REVIEW })
  const settled = tracker.settle('s1')
  assert.equal(settled.length, 1)
  assert.equal(settled[0].responded, false)
  assert.equal(settled[0].response, RESPONSE.NONE)
})

test('预算：上限为 0 或非法值一律视为不限', () => {
  assert.equal(normalizeLimit(0), 0)
  assert.equal(normalizeLimit(-5), 0)
  assert.equal(normalizeLimit('abc'), 0)
  assert.equal(normalizeLimit(7), 7)
  const guard = createBudgetGuard({
    readConfig: () => ({ budgetMaxCallsPerSession: 0, budgetMaxCallsPerDay: -1 }),
    sessionUsage: () => ({ totalCalls: 9999, totalTokens: 999999 }),
    dayUsage: () => ({ calls: 9999, tokens: 999999 }),
  })
  assert.equal(guard.check('s1').allowed, true)
})

test('预算：会话次数越线后持续停发', () => {
  const guard = createBudgetGuard({
    readConfig: () => ({ budgetMaxCallsPerSession: 2 }),
    sessionUsage: () => ({ totalCalls: 2, totalTokens: 0 }),
    dayUsage: () => ({ calls: 0, tokens: 0 }),
  })
  const first = guard.check('s1')
  assert.equal(first.allowed, false)
  assert.equal(first.scope, BUDGET_SCOPE.SESSION)
  assert.equal(first.reason, 'session_call_budget_exceeded')
  // 熔断是持续态：再来一次仍然停发。
  assert.equal(guard.check('s1').allowed, false)
})

test('预算：会话 token 预判（本次预计消耗会越线）', () => {
  const guard = createBudgetGuard({
    readConfig: () => ({ budgetMaxTokensPerSession: 1000 }),
    sessionUsage: () => ({ totalCalls: 0, totalTokens: 900 }),
    dayUsage: () => ({ calls: 0, tokens: 0 }),
  })
  assert.equal(guard.check('s1').allowed, true)
  const blocked = guard.check('s1', { pendingTokens: 200 })
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.reason, 'session_token_budget_exceeded')
})

test('预算：每日上限跨会话生效，且跨天自动恢复', () => {
  let day = '2026-12-11'
  const guard = createBudgetGuard({
    readConfig: () => ({ budgetMaxCallsPerDay: 1 }),
    now: () => 1,
    dayKey: () => day,
    sessionUsage: () => ({ totalCalls: 0, totalTokens: 0 }),
    dayUsage: key => (key === '2026-12-11' ? { calls: 1, tokens: 0 } : { calls: 0, tokens: 0 }),
  })
  const blocked = guard.check('s1')
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.scope, BUDGET_SCOPE.DAY)
  // 换一天：恢复。
  day = '2026-12-12'
  assert.equal(guard.check('s1').allowed, true)
})

test('观测层：一次带建议的介入会写 decision 记录，并在采纳后补一条 response', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const config = { decisionLogEnabled: true, decisionLogPath: file }
    const insights = createInsights({
      readConfig: () => config,
      now: () => 1_700_000_000_000,
      sessionUsage: () => ({ totalCalls: 0, totalTokens: 0 }),
    })
    insights.record({
      sessionId: 's1',
      channel: CHANNEL.FINAL_REVIEW,
      status: 'ok',
      outcome: 'advice',
      route: 'antigravity/gemini-4-neon',
      durationMs: 500,
      tokens: 100,
      advice: '请把绝对路径改成相对路径',
    })
    // 主模型随后做了一次写操作 → 采纳。
    insights.observeEvent({ id: 's1' }, { type: 'tool/call', data: { name: 'write', arguments: { path: 'x' } } })
    const records = insights.decisionLog.readAll()
    assert.equal(records.length, 2)
    assert.equal(records[0].kind, 'decision')
    assert.equal(records[0].outcome, 'advice')
    assert.equal(records[0].channel, CHANNEL.FINAL_REVIEW)
    assert.equal(records[1].kind, 'response')
    assert.equal(records[1].response, RESPONSE.WRITE)
    assert.equal(records[1].id, records[0].id, 'response 必须指向同一条 decision')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('观测层：静默结局不进入待采纳队列', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const insights = createInsights({
      readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: file }),
      now: () => 1,
      sessionUsage: () => ({ totalCalls: 0, totalTokens: 0 }),
    })
    insights.record({ sessionId: 's1', channel: CHANNEL.PROACTIVE, status: 'ok', outcome: 'no_concerns' })
    insights.observeEvent({ id: 's1' }, { type: 'tool/call', data: { name: 'write', arguments: {} } })
    const records = insights.decisionLog.readAll()
    assert.equal(records.length, 1, '静默不该产生 response 记录')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('观测层：decisionLogEnabled=false 时不写任何记录', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const insights = createInsights({
      readConfig: () => ({ decisionLogEnabled: false, decisionLogPath: file }),
      now: () => 1,
      sessionUsage: () => ({ totalCalls: 0, totalTokens: 0 }),
    })
    insights.record({ sessionId: 's1', channel: CHANNEL.TOOL, status: 'ok', outcome: 'advice', advice: 'x' })
    assert.equal(existsSync(file), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('观测层：settleTurn 把未观察到采纳的记录结为 none', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const insights = createInsights({
      readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: file }),
      now: () => 1,
      sessionUsage: () => ({ totalCalls: 0, totalTokens: 0 }),
    })
    insights.record({ sessionId: 's1', channel: CHANNEL.FINAL_REVIEW, status: 'ok', outcome: 'advice', advice: 'x' })
    insights.settleTurn({ id: 's1' })
    const records = insights.decisionLog.readAll()
    assert.equal(records.length, 2)
    assert.equal(records[1].response, RESPONSE.NONE)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('观测层：关掉日志后每日上限依然有效（不能形同虚设）', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const config = {
      decisionLogEnabled: false,
      decisionLogPath: file,
      budgetMaxCallsPerDay: 2,
    }
    const insights = createInsights({
      readConfig: () => config,
      now: () => 1_700_000_000_000,
      sessionUsage: () => ({ totalCalls: 0, totalTokens: 0 }),
    })
    // 第一次：放行。
    assert.equal(insights.budget.check('s1').allowed, true)
    insights.record({ sessionId: 's1', channel: CHANNEL.TOOL, status: 'ok', outcome: 'advice', tokens: 100, advice: 'x' })
    // 第二次：放行（上限 2）。
    assert.equal(insights.budget.check('s1').allowed, true)
    insights.record({ sessionId: 's1', channel: CHANNEL.TOOL, status: 'ok', outcome: 'advice', tokens: 100, advice: 'y' })
    // 第三次：越线。
    const blocked = insights.budget.check('s1')
    assert.equal(blocked.allowed, false)
    assert.equal(blocked.scope, BUDGET_SCOPE.DAY)
    // 日志确实没写。
    assert.equal(existsSync(file), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P0-3 回归：日上限=1 首发真实派发后超时则第二发被拦；未派发早退不计；跨日/取消释放/配置下调/长超时续期', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    let clock = Date.UTC(2026, 11, 11, 10, 0, 0)
    const config = { decisionLogEnabled: true, decisionLogPath: file, budgetMaxCallsPerDay: 1, budgetMaxCallsPerSession: 5 }
    const insights = createInsights({
      readConfig: () => config,
      now: () => clock,
      sessionUsage: sessionId => runtime.sessionUsageOf(sessionId),
    })
    const runtime = createRuntime({ now: () => clock, insights })

    // 1) 未派发早退（dispatched: false）不占额度。
    runtime.recordAdvisorCall('s1', { channel: CHANNEL.TOOL, status: 'not_confirmed', dispatched: false })
    assert.equal(runtime.budgetCheck('s1').allowed, true, '未派发早退不占日额度')
    assert.equal(runtime.sessionUsageOf('s1').totalCalls, 0, '未派发早退不占会话额度')

    // 2) 首发真实派发并预占，随后超时结束（dispatched: true）并释放预占 → 计入日与会话次数，第二发被拦。
    const res1 = runtime.reserveDispatch({ sessionId: 's1', bytes: 300, maxTokens: 100, maxConcurrent: 1, ttlMs: 30 * 60_000 })
    assert.equal(res1.ok, true)
    // 20 分钟后（> 默认 15m TTL 但 < 30m 对齐 TTL）预占仍有效，不被提前清掉。
    clock += 20 * 60_000
    assert.equal(insights.budget.pendingCount(), 1, '长请求对齐 TTL 后预占不得在 15m 提前过期')
    assert.equal(runtime.renewDispatch(res1.handle), true, '在途续期应成功')
    // 再过 20 分钟因续期过仍存活。
    clock += 20 * 60_000
    assert.equal(insights.budget.pendingCount(), 1, '续期后的在途预占不得过期')

    runtime.recordAdvisorCall('s1', {
      channel: CHANNEL.TOOL, status: 'timeout', dispatched: true, usage: { inputTokens: 80, outputTokens: 20, totalTokens: 100 },
    })
    runtime.settleDispatch(res1.handle)
    assert.equal(insights.budget.pendingCount(), 0)
    assert.equal(runtime.sessionUsageOf('s1').totalCalls, 1, '已真实派发的超时计入会话次数')
    const blocked = runtime.budgetCheck('s1')
    assert.equal(blocked.allowed, false, '日上限=1 首发真实派发超时后，第二发必须被拦')
    assert.equal(blocked.scope, BUDGET_SCOPE.DAY)

    // 3) 跨日恢复。
    clock += 24 * 60 * 60_000
    assert.equal(runtime.budgetCheck('s1').allowed, true, '跨日后日额度恢复')

    // 4) 预占取消释放：预占期间拦截并发，结算释放后额度完整归还（未派发取消不计入已用）。
    const resCancel = runtime.reserveDispatch({ sessionId: 's1', bytes: 300, maxTokens: 100, maxConcurrent: 1 })
    assert.equal(resCancel.ok, true)
    assert.equal(runtime.reserveDispatch({ sessionId: 's1', bytes: 300, maxTokens: 100, maxConcurrent: 1 }).ok, false)
    runtime.settleDispatch(resCancel.handle)
    assert.equal(runtime.budgetCheck('s1').allowed, true, '取消并释放预占后额度恢复')

    // 5) 配置下调即时生效：会话已有 1 次派发，把会话上限下调为 1 → 立即拦截。
    config.budgetMaxCallsPerDay = 10
    config.budgetMaxCallsPerSession = 1
    const lowered = runtime.budgetCheck('s1')
    assert.equal(lowered.allowed, false, '配置下调后必须立即生效')
    assert.equal(lowered.scope, BUDGET_SCOPE.SESSION)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('resolveDshHome：拒绝相对路径 DSH_HOME，仅接受绝对路径并规范化', () => {
  const prev = process.env.DSH_HOME
  try {
    process.env.DSH_HOME = '../relative-evil'
    assert.notEqual(resolveDshHome(), '../relative-evil')
    assert.ok(resolveDshHome().endsWith('.dsh'))

    const abs = join(tmpdir(), 'dsh-home-norm', '..', 'dsh-home-clean')
    process.env.DSH_HOME = abs
    assert.equal(resolveDshHome(), join(tmpdir(), 'dsh-home-clean'))
  } finally {
    if (prev === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prev
  }
})

test('决策日志：白名单记录 strategy/phase/trigger/contextMode/payloadBytes/workDelta，过滤非法自由文本', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const insights = createInsights({
      readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: file }),
      now: () => 1_700_000_000_000,
    })
    insights.record({
      sessionId: 's1',
      channel: CHANNEL.TOOL,
      status: 'ok',
      outcome: 'advice',
      strategy: 'breakthrough',
      phase: 'solve',
      trigger: 'stuck_nudge',
      contextMode: 'compact',
      payloadBytes: 4096.8,
      workDelta: 5,
    })
    insights.record({
      sessionId: 's1',
      channel: CHANNEL.TOOL,
      status: 'ok',
      outcome: 'advice',
      strategy: 'secret-text-should-drop',
      phase: 'free-text',
      trigger: 'evil',
      contextMode: 'raw',
      payloadBytes: -10,
      workDelta: Number.NaN,
      partialReasons: ['secret-text-should-drop', 'images_missing', 'images_missing'],
      severity: { gate: 'partial' },
    })
    const records = insights.decisionLog.readAll()
    assert.equal(records.length, 2)
    assert.equal(records[0].strategy, 'breakthrough')
    assert.equal(records[0].phase, 'solve')
    assert.equal(records[0].trigger, 'stuck_nudge')
    assert.equal(records[0].contextMode, 'compact')
    assert.equal(records[0].payloadBytes, 4096)
    assert.equal(records[0].workDelta, 5)
    assert.equal(records[1].strategy, undefined)
    assert.equal(records[1].phase, undefined)
    assert.equal(records[1].trigger, undefined)
    assert.equal(records[1].contextMode, undefined)
    assert.equal(records[1].payloadBytes, undefined)
    assert.equal(records[1].workDelta, undefined)
    assert.deepEqual(records[1].partialReasons, ['images_missing'])
    assert.equal(records[1].severity.gate, 'partial')
    assert.ok(!readFileSync(file, 'utf8').includes('secret-text-should-drop'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('效果报告：正确区分 audit / audit_incomplete / partial、gate=partial、usageUnknown 与回执/送达记录', () => {
  const records = [
    { kind: 'decision', id: 'd-1', channel: 'tool', status: 'ok', outcome: 'advice', tokens: 1000, durationMs: 200 },
    { kind: 'decision', id: 'd-2', channel: 'finalReview', status: 'ok', outcome: 'partial', tokens: 600, durationMs: 300, severity: { blocker: 1, concern: 0, nit: 0, unknown: 0, dropped: 0, gate: 'partial' } },
    { kind: 'decision', id: 'd-3', channel: 'audit', status: 'ok', outcome: 'audit', tokens: 800, durationMs: 400 },
    { kind: 'decision', id: 'd-4', channel: 'audit', status: 'ok', outcome: 'audit_incomplete', usageUnknown: true, durationMs: 500 },
    { kind: 'decision', id: 'd-5', channel: 'audit', status: 'ok', outcome: 'audit', usageUnknown: true, durationMs: 600 },
    { kind: 'response', id: 'd-2', response: 'rewrite' },
    { kind: 'audit-disposition', id: 'd-3', receipts: 1, unresolved: 1, actions: { accept: 1, partial: 0, maintain: 0, defer: 0 } },
    { kind: 'delivery', id: 'd-3', state: 'committed' },
    { kind: 'delivery', id: 'd-3', state: 'confirmed' },
    { kind: 'fallback', id: 'f-1', channel: 'audit', from: 'p1/m1', to: 'p2/m2', reason: 'rate_limited' },
  ]
  const data = summarize(records)
  assert.equal(data.succeeded, 5)
  assert.equal(data.delivered, 4, 'advice + partial + 2 次 audit 算送达，audit_incomplete 不算送达')
  assert.equal(data.channels.audit.advice, 0, 'audit 与 audit_incomplete 不得混入 advice')
  assert.equal(data.channels.audit.audit, 2)
  assert.equal(data.channels.audit.auditIncomplete, 1)
  assert.equal(data.severity.gates.partial, 1, 'gate=partial 单独计数，不归入 none')
  assert.equal(data.severity.gates.none, 0)
  assert.equal(data.usageUnknown, 2)
  assert.equal(data.tokensPerAdvice, 800, '单建议 token 分母只计已知用量的 3 次送达：(1000+600+800)/3=800')
  assert.equal(data.adoption.total, 2, 'advice 与 partial 都纳入采纳追踪，audit 不混入')
  assert.equal(data.adoption.adopted, 1)
  assert.equal(data.audit.delivered, 2)
  assert.equal(data.audit.incomplete, 1)
  assert.equal(data.audit.receipts, 1)
  assert.equal(data.audit.unresolved, 1)
  assert.equal(data.delivery.committed, 1)
  assert.equal(data.delivery.confirmed, 1)
  assert.equal(data.fallbacks, 1)

  const md = renderMarkdown(data, 'decisions.jsonl')
  assert.ok(md.includes('## 独立复核（audit）'))
  assert.ok(md.includes('未决 1 项'))
  assert.ok(md.includes('partial=1'))
  assert.ok(md.includes('降级换路 1 次'))
})

test('P0-5 回归：report 送达率以发起次数为分母并扣 delivery=failed；tokensPerAdvice 分子分母同口径', () => {
  const records = [
    // 1) 成功送达 advice：tokens=400
    { kind: 'decision', id: 'd-ok', channel: 'tool', status: 'ok', outcome: 'advice', dispatched: true, tokens: 400, durationMs: 100 },
    // 2) decision 标 advice 但 delivery=failed：必须从送达与采纳分母扣除
    { kind: 'decision', id: 'd-drop', channel: 'finalReview', status: 'ok', outcome: 'advice', dispatched: true, tokens: 900, durationMs: 120 },
    { kind: 'delivery', id: 'd-drop', state: 'failed', reason: 'inject_failed' },
    // 3) no_concerns：tokens=5000，不送达，绝不能混进 tokensPerAdvice 分子
    { kind: 'decision', id: 'd-nc', channel: 'finalReview', status: 'ok', outcome: 'no_concerns', dispatched: true, tokens: 5000, durationMs: 150 },
    // 4) 已派发失败（timeout）：计入发起分母
    { kind: 'decision', id: 'd-fail', channel: 'tool', status: 'timeout', outcome: 'failed', dispatched: true, durationMs: 200 },
    // 5) 未派发早退（dispatched: false）：不计入发起分母
    { kind: 'decision', id: 'd-early', channel: 'audit', status: 'declined', outcome: 'failed', dispatched: false },
  ]
  const data = summarize(records)
  assert.equal(data.dispatchedCalls, 4, '已发起次数不含 dispatched=false 的早退')
  assert.equal(data.delivered, 1, 'd-drop 发生 delivery=failed 后必须扣除，只剩 d-ok')
  assert.equal(data.deliveryFailedDeducted, 1)
  assert.equal(data.deliveryRate, 1 / 4, '送达率 = 有效送达(1) / 已发起次数(4)')
  assert.equal(data.tokensPerAdvice, 400, 'tokensPerAdvice 分子分母均只含已有效送达且已知用量的记录，不混入 no_concerns 的 5000')
  assert.equal(data.adoption.total, 1, 'delivery=failed 的记录不进采纳分母')
})

test('P0-2 回归：market-sync 校验防缺失版本与防同号旧包假绿', () => {
  const packument = {
    'dist-tags': { latest: '0.9.0' },
    versions: {
      '0.9.0': { version: '0.9.0', gitHead: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555' },
    },
    time: { '0.9.0': '2026-12-12T00:00:00.000Z' },
  }
  // 1) 目标版本 0.10.0 在 npm 不存在 → 必须失败
  const absent = verifyNpmPublishedVersion(packument, '0.10.0', { localGitHead: 'ffff0000' })
  assert.equal(absent.ok, false)
  assert.ok(absent.reason.includes('absent'))

  // 2) 忘记 bump（仍是 0.9.0），npm 上有旧同号包但 gitHead 与本地 HEAD 不同 → 拦截同号假绿
  const staleSameVersion = verifyNpmPublishedVersion(packument, '0.9.0', {
    localGitHead: '9999888877776666555544443333222211110000',
  })
  assert.equal(staleSameVersion.ok, false)
  assert.ok(staleSameVersion.reason.includes('gitHead mismatch'))

  // 3) 版本存在且 gitHead 一致 → 通过
  const ok = verifyNpmPublishedVersion(packument, '0.9.0', {
    localGitHead: 'aaaa1111bbbb2222cccc3333dddd4444eeee5555',
  })
  assert.equal(ok.ok, true)
})

test('安全审查回归 #22：决策日志读取侧复用白名单、未知 kind 丢弃、负/超大 tokens 钳制、partialReasons 限长去重与报告转义', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const day = '2026-12-13'
    const dirtyLines = [
      // 未知 kind 必须丢弃
      JSON.stringify({ kind: 'rogue_kind', day, tokens: 999, note: 'injected' }),
      // 负 tokens 试图清零日预算：必须被读取侧过滤掉（不能变负拉低日合计）
      JSON.stringify({ kind: 'decision', day, channel: 'tool', status: 'ok', outcome: 'advice', dispatched: true, tokens: -999999 }),
      // 超大 tokens 与重复/非法 partialReasons + 注入字段
      JSON.stringify({
        kind: 'decision',
        day,
        channel: 'tool',
        status: 'ok',
        outcome: 'partial',
        dispatched: true,
        tokens: 9_999_999_999_999,
        partialReasons: ['max_tokens', 'max_tokens', 'local_clip', 'evil_injected', ...Array(30).fill('input_truncated')],
        injectedBody: 'should never survive readAll',
      }),
    ]
    writeFileSync(file, `${dirtyLines.join('\n')}\n`, 'utf8')

    const log = createDecisionLog({ path: file })
    const records = log.readAll()
    assert.equal(records.length, 2, '未知 kind 记录必须在 readAll 时丢弃')
    assert.equal(records[0].tokens, undefined, '负 tokens 不得保留在读取记录中')
    assert.equal(records[1].tokens, 100_000_000, '超大 tokens 必须钳制到上限')
    assert.deepEqual(records[1].partialReasons, ['max_tokens', 'local_clip', 'input_truncated'], 'partialReasons 必须去重、过滤非法枚举并限长')
    assert.equal('injectedBody' in records[1], false, '未登记自由字段不得通过 readAll')

    const totals = log.dayTotals(day)
    assert.equal(totals.calls, 2)
    assert.equal(totals.tokens, 100_000_000, '负 tokens 记录不得拉低日预算统计')

    // 报告渲染对潜在注入字符做 Markdown 表格转义
    const md = renderMarkdown(summarize(records), '/tmp/bad|path\n<script>.jsonl')
    assert.ok(!md.includes('<script>'), '报告不得原样输出原始 HTML 标签')
    assert.ok(md.includes('\\|'), '报告路径/单元中的管道符应转义')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('focus_too_long 纯元数据记账：仅记 reason 与码点超限数值、不落 focus 正文、不计预算且进 report 汇总', async () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const nowMs = 1_700_000_000_000
    const day = dayKey(nowMs)
    const config = normalizeConfig({
      enabled: true,
      pilotPreset: 'pilot',
      provider: 'llm-deepseek',
      model: 'deepseek-v4',
      confirmBeforeSend: false,
      maxFocusCodePoints: 256,
      budgetMaxCallsPerSession: 1,
      budgetMaxCallsPerDay: 1,
      decisionLogEnabled: true,
      decisionLogPath: file,
    }).config

    const insights = createInsights({
      readConfig: () => config,
      sessionUsage: sessionId => runtime.sessionUsageOf(sessionId),
      now: () => nowMs,
    })
    const runtime = createRuntime({ insights, now: () => nowMs })
    let llmCalls = 0
    const ctx = {
      get: () => undefined,
      userQuestions: { async ask() { throw new Error('should not ask') } },
      llm: {
        async prepareCall() {
          llmCalls += 1
          throw new Error('should not dispatch')
        },
      },
    }
    const tool = createTool(ctx, () => config, runtime, () => ({ events: [], overflow: false, turn: 1 }))
    const session = { id: 's-focus-log', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
    const secretFocus = `SECRET_FOCUS_MARKER_DO_NOT_PERSIST ${'x'.repeat(300)}`
    const expectedActual = [...secretFocus].length
    const expectedExcess = expectedActual - 256

    const res = await tool.execute(
      { phase: 'solve', focus: secretFocus },
      { agent: { session }, signal: new AbortController().signal, modelSelection: { provider: 'deepseek', model: 'deepseek-chat' } },
    )
    assert.equal(res.status, 'not_applicable')
    assert.equal(res.reason, 'focus_too_long')
    assert.equal(llmCalls, 0)

    // 不计入任何会话或日预算消耗
    assert.deepEqual(runtime.sessionUsageOf('s-focus-log'), { totalCalls: 0, totalTokens: 0 })
    assert.deepEqual(insights.decisionLog.dayTotals(day), { calls: 0, tokens: 0 })
    assert.equal(insights.decisionLog.dayCallsAll(day), 0)
    assert.equal(runtime.budgetCheck('s-focus-log').allowed, true)

    // 磁盘仅存纯元数据（reason 与 focusLimit），绝不含 focus 正文
    const rawDisk = readFileSync(file, 'utf8')
    assert.ok(!rawDisk.includes('SECRET_FOCUS_MARKER_DO_NOT_PERSIST'), 'focus 正文不得落盘')
    const records = insights.decisionLog.readAll()
    assert.equal(records.length, 1)
    assert.equal(records[0].status, 'not_applicable')
    assert.equal(records[0].dispatched, false)
    assert.equal(records[0].reason, 'focus_too_long')
    assert.deepEqual(records[0].focusLimit, {
      actualCodePoints: expectedActual,
      maxCodePoints: 256,
      excessCodePoints: expectedExcess,
    })

    // 白名单防御：非法 reason 与 focusLimit 中夹带的自由字段均被剥离
    const sanitized = sanitizeLogEntry({
      kind: 'decision',
      status: 'not_applicable',
      reason: 'free-text-evil',
      focusLimit: { actualCodePoints: 300.9, maxCodePoints: 256, excessCodePoints: -5, focus: 'SECRET_LEAK' },
    }, nowMs)
    assert.equal(sanitized.reason, undefined)
    assert.deepEqual(sanitized.focusLimit, { actualCodePoints: 300, maxCodePoints: 256 })

    // report.mjs 正确汇总与展示 focus_too_long，且不污染已发起分母
    const reportRecords = [
      ...records,
      { kind: 'decision', id: 'd-ok', sessionId: 's-focus-log', channel: 'tool', status: 'ok', outcome: 'advice', dispatched: true, tokens: 500, durationMs: 100 },
    ]
    const data = summarize(reportRecords)
    assert.equal(data.decisions, 2)
    assert.equal(data.dispatchedCalls, 1)
    assert.equal(data.earlyExits, 1)
    assert.equal(data.focusTooLong.count, 1)
    assert.equal(data.focusTooLong.rate, 0.5)
    assert.equal(data.focusTooLong.toolRate, 0.5)
    assert.equal(data.focusTooLong.maxActualCodePoints, expectedActual)
    assert.equal(data.focusTooLong.maxExcessCodePoints, expectedExcess)
    const md = renderMarkdown(data, file)
    assert.ok(md.includes('focus_too_long 早退'))
    assert.ok(md.includes('1（50.0%）'))
    assert.ok(md.includes(`最大实际 ${expectedActual} / 超出 ${expectedExcess} 码点`))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('效果报告：nudgeInjected 按 sessionId 去重取 max 后跨会话求和，并保留无 sessionId 兼容兜底', () => {
  const records = [
    // 会话 s1 三轮上报了累计值 1、3、2 → 应取 max = 3（而不是 1+3+2=6）
    { kind: 'turn', sessionId: 's1', turn: 1, calls: 0, delivered: 0, nudgeInjected: 1, nudgeFollowed: 0 },
    { kind: 'turn', sessionId: 's1', turn: 2, calls: 1, delivered: 1, nudgeInjected: 3, nudgeFollowed: 1 },
    { kind: 'turn', sessionId: 's1', turn: 3, calls: 0, delivered: 0, nudgeInjected: 2, nudgeFollowed: 0 },
    // 会话 s2 两轮上报了 5、5 → 应取 max = 5
    { kind: 'turn', sessionId: 's2', turn: 1, calls: 0, delivered: 0, nudgeInjected: 5, nudgeFollowed: 0 },
    { kind: 'turn', sessionId: 's2', turn: 2, calls: 1, delivered: 0, nudgeInjected: 5, nudgeFollowed: 1 },
    // 无 sessionId 的历史兼容记录：直接相加（2 + 4 = 6）
    { kind: 'turn', turn: 1, calls: 0, delivered: 0, nudgeInjected: 2, nudgeFollowed: 0 },
    { kind: 'turn', sessionId: '', turn: 2, calls: 0, delivered: 0, nudgeInjected: 4, nudgeFollowed: 0 },
  ]
  const data = summarize(records)
  assert.equal(data.turns.total, 7)
  assert.equal(data.turns.nudgeInjected, 3 + 5 + 2 + 4)
  assert.equal(data.turns.nudgeFollowed, 2)
  const md = renderMarkdown(data, 'decisions.jsonl')
  assert.ok(md.includes('实注 nudge：注入 14 次，随后跟进 2 次'))
})
