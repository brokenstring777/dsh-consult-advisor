/**
 * 观察卫生：T0 截断、合成会话剔除清单、预注册判定口径。
 * 纯函数测试，不读写真实全局日志。
 */
import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import test from 'node:test'

import {
  EXCLUDED_SESSION_PREFIXES,
  PREREGISTERED,
  T0_LOCAL,
  T0_MS,
  excludedPrefixOf,
  summarizeObservation,
} from '../scripts/observe-nudges.mjs'

const T0 = Date.parse('2026-12-18T02:10:08.134+08:00')

function turnRecord(sessionId, ts, { injected = 0, followed = 0, succeeded = 0, calls = 0, turn = 1 } = {}) {
  return {
    kind: 'turn',
    sessionId,
    ts,
    turn,
    calls,
    nudgeInjected: injected,
    nudgeFollowed: followed,
    nudgeSucceeded: succeeded,
  }
}

function events(count, followedCount, prefix = 'real') {
  const out = []
  for (let i = 0; i < count; i += 1) {
    out.push(turnRecord(`${prefix}-${i}`, T0 + 1000 + i, {
      injected: 1,
      followed: i < followedCount ? 1 : 0,
      succeeded: i < followedCount ? 1 : 0,
    }))
  }
  return out
}

test('T0 与预注册门槛为冻结常量', () => {
  assert.equal(T0_MS, T0)
  assert.equal(T0_MS, 1797531008134)
  assert.equal(T0_LOCAL, '2026-12-18T02:10:08.134+08:00')
  assert.deepEqual([...EXCLUDED_SESSION_PREFIXES], ['synth-', 'smoke-', 'ping-'])
  assert.equal(PREREGISTERED.minEvents, 30)
  assert.equal(PREREGISTERED.expandTo, 60)
  assert.equal(PREREGISTERED.effectiveMin, 9)
  assert.equal(PREREGISTERED.ineffectiveMax, 3)
  assert.equal(PREREGISTERED.recoveredReReminders, 0)
  assert.equal(excludedPrefixOf('synth-abc'), 'synth-')
  assert.equal(excludedPrefixOf('smoke-abc'), 'smoke-')
  assert.equal(excludedPrefixOf('ping-abc'), 'ping-')
  assert.equal(excludedPrefixOf('session-real'), '')
  assert.equal(excludedPrefixOf(undefined), '')
})

test('先按 T0 截断，再按清单剔除；清单内会话即使出现在 T0 之后也不计入', () => {
  const records = [
    turnRecord('session-old', T0 - 1, { injected: 1, followed: 1 }), // 早于 T0，不计
    turnRecord('synth-before', T0 - 1000, { injected: 1, followed: 0 }),
    turnRecord('smoke-before', T0 - 500, { injected: 1, followed: 0 }),
    { kind: 'decision', sessionId: 'ping-before', ts: T0 - 200 },
    turnRecord('synth-after', T0 + 5000, { injected: 1, followed: 1 }), // 清单内，T0 后也剔除
    turnRecord('session-real-a', T0 + 100, { injected: 1, followed: 0 }),
    turnRecord('session-real-b', T0 + 200, { injected: 0, followed: 0 }),
  ]
  const summary = summarizeObservation(records)
  assert.equal(summary.logRecordsTotal, 7)
  assert.equal(summary.exclusion.sessions, 4)
  assert.equal(summary.exclusion.records, 4)
  assert.deepEqual(summary.exclusion.kinds, { decision: 1, response: 0, delivery: 0, turn: 3, other: 0 })
  assert.equal(summary.exclusion.byPrefix['synth-'].sessions, 2)
  assert.equal(summary.exclusion.byPrefix['synth-'].records, 2)
  assert.equal(summary.exclusion.byPrefix['smoke-'].records, 1)
  assert.equal(summary.exclusion.byPrefix['ping-'].records, 1)
  assert.equal(summary.sinceT0.recordsBeforeExclusion, 3) // real-a, real-b, synth-after
  assert.equal(summary.sinceT0.excludedByList, 1)
  assert.equal(summary.sinceT0.records, 2)
  assert.equal(summary.sinceT0.turns, 2)
  assert.equal(summary.reminders.independentReminderEvents, 1)
  assert.equal(summary.reminders.followedEvents, 0)
  assert.equal(summary.reminders.followRate, 0)
})

test('独立提醒事件按回合首次实注计：同回合多次注入只计 1 个事件', () => {
  const records = [
    turnRecord('real-a', T0 + 1, { injected: 3, followed: 1, succeeded: 1, calls: 1 }),
    turnRecord('real-b', T0 + 2, { injected: 0, followed: 0 }),
  ]
  const summary = summarizeObservation(records)
  assert.equal(summary.reminders.independentReminderEvents, 1)
  assert.equal(summary.reminders.followedEvents, 1)
  assert.equal(summary.reminders.injectedTotal, 3)
  assert.equal(summary.reminders.followedTotal, 1)
  assert.equal(summary.reminders.reReminderInjectionsInSameTurn, 2)
  assert.equal(summary.reminders.succeededEvents, 1)
})

test('预注册判定：样本不足 30 个事件时仅累积，不提前下结论', () => {
  const summary = summarizeObservation(events(29, 29))
  assert.equal(summary.verdict, 'accruing')
  assert.equal(summary.reminders.independentReminderEvents, 29)
})

test('预注册判定：前 30 个事件跟随 ≥9/30 为有效', () => {
  const summary = summarizeObservation(events(30, 9))
  assert.equal(summary.verdict, 'effective')
  assert.equal(summary.reminders.followedEvents, 9)
  assert.ok(Math.abs(summary.reminders.followRate - 0.3) < 1e-9)
})

test('预注册判定：前 30 个事件跟随 ≤3/30 为无效', () => {
  const summary = summarizeObservation(events(30, 3))
  assert.equal(summary.verdict, 'ineffective')
})

test('预注册判定：介于 3/30 与 9/30 之间扩样到 60', () => {
  const at45 = summarizeObservation(events(45, 5))
  assert.equal(at45.verdict, 'expand_to_60')
  assert.match(at45.verdictDetail, /currently 45\/60/)
  const at60 = summarizeObservation(events(60, 5))
  assert.equal(at60.verdict, 'reported_at_60')
  assert.match(at60.verdictDetail, /followed 5\/60/)
})

test('恢复后重提醒指标不从回合摘要伪造', () => {
  const summary = summarizeObservation(events(30, 10))
  assert.equal(summary.recoveryReReminders, 'guarded-by-tests-not-derivable-from-turn-summary')
})
