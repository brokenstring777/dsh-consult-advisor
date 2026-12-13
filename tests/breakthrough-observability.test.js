import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntime } from '../src/runtime.js'
import { createInsights } from '../src/insights.js'
import { renderMarkdown, summarize } from '../scripts/report.mjs'

function start(rt, session, turn) {
  rt.recordSessionEvent(session, { type: 'turn/start', data: { turn } }, 100)
}

test('same session: each round contributes its unique nudge and follow-up', () => {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-observation-'))
  try {
    const insights = createInsights({ readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: join(dir, 'decisions.jsonl') }) })
    const rt = createRuntime({ insights })
    const session = { id: 'same' }
    for (const turn of [1, 2]) {
      start(rt, session, turn)
      rt.noteStuckNudgeInjected(session, {})
      rt.consumeStuckNudgeFollow(session)
      rt.flushTurnSummary(session)
    }
    const rows = insights.decisionLog.readAll()
    const result = summarize(rows).turns
    assert.equal(result.nudgeInjected, 2)
    assert.equal(result.nudgeFollowed, 2)
    const legacy = { kind: 'turn', sessionId: 'same', turn: 0, nudgeInjected: 109, nudgeFollowed: 4 }
    const mixed = summarize([legacy, ...rows, rows[0]]).turns
    assert.equal(mixed.total, 3)
    assert.equal(mixed.nudgeInjected, 111)
    assert.equal(mixed.nudgeFollowed, 6)
    assert.deepEqual(mixed.nudgeResponse, { rounds: 2, injected: 2, followed: 2, succeeded: 0, rate: 0 })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('影子评分：两轮事件经 JSONL 到 Markdown，强信号不实注，旧轮与正文均隔离', () => {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-shadow-'))
  try {
    const insights = createInsights({ readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: join(dir, 'decisions.jsonl') }) })
    const rt = createRuntime({ insights })
    const session = { id: 'shadow' }
    const emit = (type, data) => rt.recordSessionEvent(session, { type, data }, 100)
    start(rt, session, 1)
    for (const step of [1, 2]) {
      const callId = `c${step}`
      emit('step/start', { step })
      emit('tool/call', { step, callId, name: 'pwsh', arguments: { command: 'node --test private.test.js' } })
      emit('tool/result', { step, message: { source: { callId }, content: [{ type: 'text', text: '2 failed, 10 passed\nprivate-failure' }] } })
      emit('step/end', { step })
    }
    rt.flushTurnSummary(session, { strategy: 'breakthrough' })
    start(rt, session, 2)
    rt.flushTurnSummary(session, { strategy: 'breakthrough' })
    insights.recordTurnSummary({ shadowScore: 'private-score', shadowSignal: 'private-signal', shadowKey: 'private-key' })
    const rows = insights.decisionLog.readAll()
    assert.doesNotMatch(JSON.stringify(rows), /private|node --test|2 failed|shadowKey/)
    assert.deepEqual(rows.map(r => [r.shadowPeak, r.shadowSignal, r.shadowSteps, r.nudgeInjected]), [
      [4, 'strong', 2, 0], [0, 'none', 0, 0], [undefined, undefined, undefined, 0],
    ])
    const data = summarize([...rows, rows[0]])
    assert.deepEqual(data.turns.shadow, { rounds: 2, maxScore: 4, maxPeak: 4, steps: 2, weak: 0, strong: 1, signals: { weak: 0, strong: 1, none: 1 } })
    assert.match(renderMarkdown(data, 'fixture'), /S 影子评分.*2 轮.*峰值 4.*弱 0 次.*强 1 次.*仅观测/)
    assert.doesNotMatch(renderMarkdown(summarize([rows[2]]), 'fixture'), /S 影子评分/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('report aggregates shadow S score without treating it as an active threshold', () => {
  const data = summarize([
    { kind: 'turn', shadowScore: 4, shadowPeak: 6, shadowSteps: 8, shadowWeak: 1, shadowStrong: 0, shadowSignal: 'weak' },
    { kind: 'turn', shadowScore: 0, shadowPeak: 7, shadowSteps: 3, shadowWeak: 0, shadowStrong: 1, shadowSignal: 'strong' },
  ])
  assert.deepEqual(data.turns.shadow, { rounds: 2, maxScore: 4, maxPeak: 7, steps: 11, weak: 1, strong: 1, signals: { weak: 1, strong: 1, none: 0 } })
})

test('影子统计只含完整会诊样本，按实际模拟次数确定每轮最高信号', () => {
  const row = { kind: 'turn', strategy: 'breakthrough', shadowScore: 1, shadowPeak: 5, shadowSteps: 8, shadowWeak: 1, shadowStrong: 1, shadowSignal: 'weak' }
  const data = summarize([
    row, { ...row, strategy: 'proactive' }, { ...row, strategy: 'minimax' },
    { ...row, shadowPeak: 0 }, { ...row, shadowScore: -1 }, { ...row, shadowStrong: 2 },
    { kind: 'turn', shadowSteps: 0 },
  ])
  assert.deepEqual(data.turns.shadow, { rounds: 1, maxScore: 1, maxPeak: 5, steps: 8, weak: 1, strong: 1, signals: { weak: 0, strong: 1, none: 0 } })
  const rows = []
  const rt = createRuntime({ insights: { recordTurnSummary: row => rows.push(row) } })
  const session = { id: 'other' }
  start(rt, session, 1)
  rt.flushTurnSummary(session, { strategy: 'minimax' })
  assert.equal(rows[0].shadowScore, undefined)
  assert.equal(rows[0].shadowSignal, undefined)
})

test('effective response uses all modern injections, including unheeded ones, as denominator', () => {
  const row = { kind: 'turn', nudgeInjected: 3, nudgeFollowed: 2, nudgeSucceeded: 1 }
  assert.equal(summarize([row]).turns.nudgeResponse.rate, 1 / 3)
  assert.equal(summarize([{ kind: 'turn', nudgeSucceeded: 0 }]).turns.nudgeResponse.rate, null)
})

test('first solve bins include step zero, exclude missing and impossible positions, and split at both thirds', () => {
  const rows = [0, 2, 3, 5, 6, 9, 10, undefined].map(firstSolveStep => ({ kind: 'turn', firstSolveStep, totalSteps: 9 }))
  rows.push({ kind: 'turn', firstSolveStep: 0, totalSteps: 0 })
  assert.deepEqual(summarize(rows).turns.firstSolveByStage, { early: 2, middle: 2, late: 2 })
})

test('repeat rendering of one latched nudge does not emit or rearm it', () => {
  const rt = createRuntime()
  const session = { id: 'same' }
  const candidate = Object.freeze({ reasons: [] })
  start(rt, session, 1)
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), true)
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), false)
  assert.equal(rt.consumeStuckNudgeFollow(session), true)
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), false)
  assert.equal(rt.wasStuckNudgeInjected(session), false)
  start(rt, session, 2)
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), true)
})

test('first dispatched interactive solve is placed using completed steps and final turn length', () => {
  const rows = []
  const rt = createRuntime({ insights: { recordTurnSummary(row) { rows.push({ kind: 'turn', ...row }); return true } } })
  const session = { id: 'timing' }
  start(rt, session, 1)
  const end = () => rt.recordSessionEvent(session, { type: 'step/end', data: {} }, 100)
  rt.recordAdvisorCall(session.id, { channel: 'tool', protocol: 'solve', status: 'blocked_content', dispatched: false })
  end(); end(); end()
  rt.recordAdvisorCall(session.id, { channel: 'tool', protocol: 'solve', status: 'ok' })
  end(); end(); end()
  rt.recordAdvisorCall(session.id, { channel: 'tool', protocol: 'solve', status: 'ok' })
  end(); end(); end()
  rt.flushTurnSummary(session)
  assert.equal(rows[0].firstSolveStep, 3)
  assert.equal(rows[0].totalSteps, 9)
  assert.equal(summarize(rows).turns.firstSolveByStage.middle, 1)
})
