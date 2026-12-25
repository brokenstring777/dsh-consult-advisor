/**
 * A1 观测脚本 0.15.1 适配：stuck-nudge-v2 独立汇总块 + report.mjs 的
 * O1 分通道 [nit] 统计、O8 纯文本长答终审统计与 v2 轻摘要。
 * 纯函数离线测试，不读写真实全局日志。
 */
import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  T0_MS,
  renderObservationText,
  summarizeObservation,
  summarizeStuckNudgeV2,
} from '../scripts/observe-nudges.mjs'
import { renderMarkdown, summarize } from '../scripts/report.mjs'

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

function v2Event(overrides = {}) {
  return {
    kind: 'stuck-event',
    mechanismVersion: 'stuck-nudge-v2',
    sessionHash: HASH_A,
    type: 'A',
    signalKinds: ['consecutive_errors'],
    reminderSteps: { L0: 0, L1: 4 },
    independentSample: true,
    advisorDispatched: true,
    f3: true,
    e8: false,
    lateFollow: true,
    usableAdvice: true,
    censorReason: 'none',
    ...overrides,
  }
}

test('observe-nudges：summarizeStuckNudgeV2 独立汇总 v2 事件并剔除合成会话前缀', () => {
  const records = [
    v2Event({ ts: T0_MS + 400 }),
    v2Event({
      ts: T0_MS + 500,
      sessionHash: HASH_A,
      type: 'B',
      signalKinds: ['file_churn', 'repeat_call'],
      reminderSteps: { L0: 0, L1: 4, L2: 8 },
      independentSample: false,
      advisorDispatched: false,
      f3: false,
      e8: true,
      lateFollow: false,
      usableAdvice: false,
      censorReason: 'budget_exhausted',
    }),
    v2Event({
      sessionHash: HASH_B,
      type: 'AB',
      signalKinds: ['consecutive_errors', 'test_failures'],
      reminderSteps: { L0: 0 },
      independentSample: true,
      advisorDispatched: false,
      f3: false,
      e8: false,
      lateFollow: false,
      usableAdvice: false,
      censorReason: 'signal_disappeared',
    }),
    v2Event({
      sessionHash: '',
      type: 'C',
      signalKinds: ['repeat_call'],
      reminderSteps: {},
      independentSample: false,
      advisorDispatched: false,
      f3: false,
      e8: false,
      lateFollow: false,
      usableAdvice: false,
      censorReason: '',
    }),
    // 合成会话命中前缀：即使带 v2 标记也不计入。
    v2Event({ sessionId: 'synth-v2-1' }),
    // 旧版本 / 非 stuck-event 记录不混入。
    v2Event({ mechanismVersion: 'stuck-nudge-v1' }),
    { kind: 'decision', id: 'd-1', channel: 'tool', status: 'ok' },
  ]
  const v2 = summarizeStuckNudgeV2(records)
  assert.equal(v2.events, 4)
  assert.equal(v2.independentSamples, 2)
  assert.equal(v2.sessions, 2)
  assert.deepEqual(v2.byType, { A: 1, B: 1, AB: 1, other: 1 })
  assert.deepEqual(v2.bySignalKind, { consecutive_errors: 2, test_failures: 1, file_churn: 1, repeat_call: 2 })
  assert.deepEqual(v2.ladder, { L0: 3, L1: 2, L2: 1 })
  assert.equal(v2.dispatched, 1)
  assert.equal(v2.followRate, 0.25)
  assert.equal(v2.independentDispatched, 1)
  assert.equal(v2.independentFollowRate, 0.5)
  assert.equal(v2.f3, 1)
  assert.equal(v2.e8, 1)
  assert.equal(v2.lateFollow, 1)
  assert.equal(v2.usableAdvice, 1)
  assert.deepEqual(v2.byCensorReason, { none: 1, budget_exhausted: 1, signal_disappeared: 1 })

  // 自定义 prefixes 同样生效。
  const custom = summarizeStuckNudgeV2([v2Event({ sessionId: 'test-x' }), v2Event()], { prefixes: ['test-'] })
  assert.equal(custom.events, 1)

  // 空输入：比率为 null 而不是 0。
  const empty = summarizeStuckNudgeV2([])
  assert.equal(empty.events, 0)
  assert.equal(empty.followRate, null)
  assert.equal(empty.independentFollowRate, null)
})

test('observe-nudges：summarizeObservation 旧队列零污染，追加 stuckNudgeV2 并在文本中渲染独立小节', () => {
  const records = [
    { kind: 'turn', sessionId: 'real-1', ts: T0_MS + 100, turn: 1, calls: 1, nudgeInjected: 1, nudgeFollowed: 1, nudgeSucceeded: 1 },
    { kind: 'turn', sessionId: 'real-2', ts: T0_MS + 200, turn: 1, calls: 0, nudgeInjected: 1, nudgeFollowed: 0, nudgeSucceeded: 0 },
    // v2 回合与事件只进 v2 块，不进入旧 T0 队列。
    { kind: 'turn', sessionId: 'real-3', ts: T0_MS + 300, turn: 1, nudgeInjected: 3, nudgeFollowed: 1, stuckNudgeVersion: 'stuck-nudge-v2' },
    v2Event({ ts: T0_MS + 400 }),
    v2Event({
      ts: T0_MS + 500,
      sessionHash: HASH_A,
      type: 'B',
      signalKinds: ['file_churn'],
      reminderSteps: { L0: 0, L1: 4, L2: 8 },
      independentSample: false,
      advisorDispatched: false,
      f3: false,
      e8: true,
      lateFollow: false,
      usableAdvice: false,
      censorReason: 'budget_exhausted',
    }),
  ]
  const summary = summarizeObservation(records)
  // 旧队列口径保持原样：只数两个旧回合。
  assert.equal(summary.sinceT0.records, 2)
  assert.equal(summary.sinceT0.turns, 2)
  assert.equal(summary.sinceT0.excludedByVersion, 3)
  assert.equal(summary.reminders.independentReminderEvents, 2)
  assert.equal(summary.reminders.followedEvents, 1)
  assert.equal(summary.reminders.followRate, 0.5)
  assert.equal(summary.verdict, 'accruing')

  assert.equal(summary.stuckNudgeV2.events, 2)
  assert.equal(summary.stuckNudgeV2.independentSamples, 1)
  assert.equal(summary.stuckNudgeV2.sessions, 1)
  assert.deepEqual(summary.stuckNudgeV2.byType, { A: 1, B: 1, AB: 0, other: 0 })
  assert.deepEqual(summary.stuckNudgeV2.bySignalKind, { consecutive_errors: 1, file_churn: 1 })
  assert.deepEqual(summary.stuckNudgeV2.ladder, { L0: 2, L1: 2, L2: 1 })
  assert.equal(summary.stuckNudgeV2.followRate, 0.5)
  assert.equal(summary.stuckNudgeV2.independentFollowRate, 1)
  assert.equal(summary.stuckNudgeV2.f3, 1)
  assert.equal(summary.stuckNudgeV2.e8, 1)
  assert.equal(summary.stuckNudgeV2.lateFollow, 1)
  assert.equal(summary.stuckNudgeV2.usableAdvice, 1)
  assert.deepEqual(summary.stuckNudgeV2.byCensorReason, { none: 1, budget_exhausted: 1 })

  const text = renderObservationText(summary, 'decisions.jsonl')
  assert.match(text, /stuck-nudge-v2: 2 events/)
  assert.match(text, /types: A=1 B=1 AB=0 other=0/)
  assert.match(text, /ladder reached: L0=2 L1=2 L2=1/)
  assert.match(text, /signals: consecutive_errors=1, file_churn=1/)
  assert.match(text, /follow: dispatched=1\/2 \(50\.0%\)/)
  assert.match(text, /f3=1 e8=1 lateFollow=1 usableAdvice=1/)
  assert.match(text, /censor reasons: none=1, budget_exhausted=1/)

  // 无 v2 事件时仍输出固定一行。
  const emptyText = renderObservationText(summarizeObservation([]), 'decisions.jsonl')
  assert.match(emptyText, /stuck-nudge-v2: 0 events/)
})

function decision(overrides = {}) {
  return {
    kind: 'decision',
    id: 'd',
    pluginVersion: '0.15.1',
    channel: 'tool',
    status: 'ok',
    outcome: 'advice',
    dispatched: true,
    tokens: 10,
    durationMs: 10,
    ...overrides,
  }
}

function reportFixture() {
  return [
    // tool（O1）：纯 [nit] 被门限静默。
    decision({
      id: 'd-1', channel: 'tool', outcome: 'gated', tokens: 100,
      severity: { blocker: 0, concern: 0, nit: 2, unknown: 0, dropped: 2, gate: 'severity', injected: false },
    }),
    // tool（O1）：有实质 finding，注入。
    decision({
      id: 'd-2', channel: 'tool', outcome: 'advice', tokens: 200,
      severity: { blocker: 1, concern: 0, nit: 1, unknown: 0, dropped: 1, gate: 'severity', injected: true },
    }),
    // 无 severity 的 tool 决策不进入 byChannel.tool.decisions。
    decision({ id: 'd-3', channel: 'tool', outcome: 'advice', tokens: 10 }),
    // finalReview + workUnit=activity：O8 纯文本长答终审。
    decision({
      id: 'd-4', channel: 'finalReview', workUnit: 'activity', outcome: 'advice', tokens: 300,
      severity: { blocker: 0, concern: 1, nit: 0, unknown: 0, dropped: 0, gate: 'severity', injected: true },
    }),
    decision({
      id: 'd-5', channel: 'finalReview', workUnit: 'activity', outcome: 'gated', tokens: 150,
      severity: { blocker: 0, concern: 0, nit: 3, unknown: 0, dropped: 3, gate: 'severity', injected: false },
    }),
    // finalReview 工具通道（非 activity）：不计入 O8。
    decision({ id: 'd-6', channel: 'finalReview', workUnit: 'tools', outcome: 'no_concerns', tokens: 50 }),
    // O8 失败调用（未派发）。
    decision({ id: 'd-7', channel: 'finalReview', workUnit: 'activity', status: 'failed', outcome: 'failed', dispatched: false }),
    // 其他通道带 severity：自动归桶。
    decision({
      id: 'd-8', channel: 'audit', outcome: 'audit', tokens: 20,
      severity: { blocker: 0, concern: 0, nit: 1, unknown: 0, dropped: 1, gate: 'severity', injected: false },
    }),
    // stuck-event v2：不带 pluginVersion，也不参与版本过滤。
    v2Event(),
    v2Event({
      sessionHash: HASH_B,
      type: 'B',
      signalKinds: ['file_churn'],
      reminderSteps: { L0: 0, L1: 4, L2: 8 },
      independentSample: false,
      advisorDispatched: false,
      f3: false,
      e8: true,
      lateFollow: false,
      usableAdvice: false,
      censorReason: 'budget_exhausted',
    }),
    v2Event({ mechanismVersion: 'stuck-nudge-v1' }),
  ]
}

test('report：O1 severity.byChannel 区分 tool 与 finalReview 的 droppedLow / nitOnlySilent', () => {
  const data = summarize(reportFixture())
  assert.deepEqual(data.severity.byChannel.tool, {
    decisions: 2, blocker: 1, concern: 0, nit: 3, unknown: 0, droppedLow: 3, nitOnlySilent: 1,
  })
  assert.deepEqual(data.severity.byChannel.finalReview, {
    decisions: 2, blocker: 0, concern: 1, nit: 3, unknown: 0, droppedLow: 3, nitOnlySilent: 1,
  })
  assert.deepEqual(data.severity.byChannel.audit, {
    decisions: 1, blocker: 0, concern: 0, nit: 1, unknown: 0, droppedLow: 1, nitOnlySilent: 1,
  })
  // 全局口径保持原样。
  assert.equal(data.severity.blocker, 1)
  assert.equal(data.severity.concern, 1)
  assert.equal(data.severity.nit, 7)
  assert.equal(data.severity.droppedLow, 7)
  assert.equal(data.severity.decisions, 5)

  const markdown = renderMarkdown(data, 'decisions.jsonl')
  assert.match(markdown, /### 分通道 \[nit\] 过滤（O1）/)
  assert.match(markdown, /\| tool \| 2 \| 1 \| 0 \| 3 \| 0 \| 3 \| 1 \|/)
  assert.match(markdown, /\| finalReview \| 2 \| 0 \| 1 \| 3 \| 0 \| 3 \| 1 \|/)
  assert.match(markdown, /\| audit \| 1 \| 0 \| 0 \| 1 \| 0 \| 1 \| 1 \|/)
  // 空数据时固定列出 tool / finalReview 两行零值。
  const emptyMd = renderMarkdown(summarize([]), 'decisions.jsonl')
  assert.match(emptyMd, /\| tool \| 0 \| 0 \| 0 \| 0 \| 0 \| 0 \| 0 \|/)
  assert.match(emptyMd, /\| finalReview \| 0 \| 0 \| 0 \| 0 \| 0 \| 0 \| 0 \|/)
})

test('report：O8 textOnlyFinalReview 只统计 finalReview + workUnit=activity', () => {
  const data = summarize(reportFixture())
  assert.deepEqual(data.textOnlyFinalReview, {
    calls: 3,
    dispatched: 2,
    succeeded: 2,
    failed: 1,
    advice: 1,
    partial: 0,
    gated: 1,
    noConcerns: 0,
    tokens: 450,
    shareOfFinalReview: 0.75,
  })
  const markdown = renderMarkdown(data, 'decisions.jsonl')
  assert.match(markdown, /O8 纯文本长答终审（workUnit=activity）：3 次调用（占终审 75\.0%）/)
  assert.match(markdown, /有建议 1，残缺 0，门限静默 1，静默 0，消耗 450 token/)
  // 无 finalReview 通道时比例为 null，不伪造 0%。
  const empty = summarize([])
  assert.equal(empty.textOnlyFinalReview.calls, 0)
  assert.equal(empty.textOnlyFinalReview.shareOfFinalReview, null)
})

test('report：stuckNudgeV2 轻摘要与 --version 过滤时的 unscopedByVersion 标注', () => {
  const records = reportFixture()
  const full = summarize(records)
  assert.equal(full.stuckNudgeV2.events, 2)
  assert.equal(full.stuckNudgeV2.independentSamples, 1)
  assert.equal(full.stuckNudgeV2.sessions, 2)
  assert.deepEqual(full.stuckNudgeV2.byType, { A: 1, B: 1, AB: 0, other: 0 })
  assert.deepEqual(full.stuckNudgeV2.ladder, { L0: 2, L1: 2, L2: 1 })
  assert.deepEqual(full.stuckNudgeV2.bySignalKind, { consecutive_errors: 1, file_churn: 1 })
  assert.equal(full.stuckNudgeV2.followRate, 0.5)
  assert.equal(full.stuckNudgeV2.usableAdvice, 1)
  assert.equal(full.stuckNudgeV2.unscopedByVersion, false)

  const fullMd = renderMarkdown(full, 'decisions.jsonl')
  assert.match(fullMd, /## 卡住提醒 v2（stuck-nudge-v2）/)
  assert.match(fullMd, /总事件 2，独立样本 1，会话 2；类型 A=1, B=1, AB=0, other=0/)
  assert.match(fullMd, /阶梯触达：L0=2, L1=2, L2=1/)
  assert.match(fullMd, /可用建议 usableAdvice=1/)
  assert.doesNotMatch(fullMd, /全日志 v2 汇总，不按版本号过滤/)

  // 版本过滤：决策按版本保留，stuck-event 无 pluginVersion，仍统计全日志并显式标注。
  const filtered = summarize(records, { version: '0.15.1' })
  assert.equal(filtered.versionFilter, '0.15.1')
  assert.equal(filtered.decisions, 8)
  assert.equal(filtered.stuckNudgeV2.events, 2)
  assert.equal(filtered.stuckNudgeV2.unscopedByVersion, true)
  const filteredMd = renderMarkdown(filtered, 'decisions.jsonl')
  assert.match(filteredMd, /`stuck-event` 不带 `pluginVersion`，以下为全日志 v2 汇总，不按版本号过滤/)
  assert.match(filteredMd, /## 卡住提醒 v2（stuck-nudge-v2）/)

  // 其他版本过滤后决策为 0，但 v2 汇总仍如实保留并标注。
  const otherVersion = summarize(records, { version: '0.14.0' })
  assert.equal(otherVersion.decisions, 0)
  assert.equal(otherVersion.stuckNudgeV2.events, 2)
  assert.equal(otherVersion.stuckNudgeV2.unscopedByVersion, true)
})
