import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { normalizeConfig } from '../src/config.js'
import { createInsights } from '../src/insights.js'
import { sanitizeLogEntry } from '../src/decision-log.js'
import { stuckNudge } from '../src/policy.js'
import {
  STUCK_NUDGE_L1_STEPS,
  STUCK_NUDGE_L2_STEPS,
  STUCK_NUDGE_MECHANISM_VERSION,
  createRuntime,
} from '../src/runtime.js'
import { createTool } from '../src/tool.js'
import { summarizeObservation, T0_MS } from '../scripts/observe-nudges.mjs'

const MAIN = { provider: 'local', model: 'main-fast' }

function makeLoggedRuntime() {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-stuck-v2-'))
  const file = join(dir, 'decisions.jsonl')
  const config = { decisionLogEnabled: true, decisionLogPath: file }
  const insights = createInsights({ readConfig: () => config, now: () => 1_700_000_000_000 })
  const runtime = createRuntime({ insights })
  return { dir, file, runtime, insights, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

function readStuckEvents(file) {
  try {
    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line))
      .filter(record => record.kind === 'stuck-event')
  } catch {
    return []
  }
}

function emit(rt, session, type, data) {
  rt.recordSessionEvent(session, { type, data }, 100)
}

function startTurn(rt, session, turn = 1) {
  emit(rt, session, 'turn/start', { turn })
}

function stepEnd(rt, session, step) {
  emit(rt, session, 'step/end', { step })
}

function toolCall(rt, session, step, callId, name, args) {
  emit(rt, session, 'tool/call', {
    turn: 1,
    step,
    callId,
    name,
    arguments: JSON.stringify(args ?? {}),
  })
}

function toolResult(rt, session, step, callId, text, isError = false) {
  emit(rt, session, 'tool/result', {
    turn: 1,
    step,
    message: {
      role: 'tool',
      source: { kind: 'tool', callId },
      content: [{ type: 'text', text }],
      isError,
    },
  })
}

function runTool(rt, session, step, callId, name, args, text, isError = false) {
  toolCall(rt, session, step, callId, name, args)
  toolResult(rt, session, step, callId, text, isError)
}

function consecutiveErrors(rt, session, base = 1, count = 2) {
  for (let i = 0; i < count; i += 1) {
    const id = `err-${base + i}`
    runTool(rt, session, 1, id, 'read', { file_path: `missing-${base + i}.js` }, 'Error: command failed', true)
  }
}

function verification(rt, session, step, callId, command, text) {
  runTool(rt, session, step, callId, 'pwsh', { command }, text)
}

function maybeInject(rt, session) {
  const stuck = rt.stuckStateOf(session)
  if (!stuck) return { stuck: null, text: '', injected: false }
  const text = stuckNudge(stuck)
  if (text === '') return { stuck, text: '', injected: false }
  const injected = rt.noteStuckNudgeInjected(session, stuck) === true
  return { stuck, text: injected ? text : '', rawText: text, injected }
}

function deliverSuccessfulConsult(rt, session, path) {
  if (path === 'noteConsultCovered') {
    rt.noteConsultCovered(session)
    return
  }
  rt.recordAdvisorCall(session.id, {
    status: 'ok',
    channel: 'tool',
    phase: 'stuck',
    protocol: 'solve',
    dispatched: true,
  })
}

function makeToolCtx() {
  return {
    get: () => undefined,
    logger: { info() {}, warn() {}, error() {} },
    llm: {
      async prepareCall(config) {
        return {
          config: { ...config },
          async *stream() {
            yield { type: 'text-delta', index: 0, text: 'Check the failing invariant.' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
}

test('A 类跨签名仍归同一事件，共享阶梯且文案分类型计数不混说', () => {
  const rt = createRuntime()
  const session = { id: 'a-cross-signature' }
  startTurn(rt, session)
  verification(rt, session, 1, 'check-1', 'npm test', '# fail 1\n[exit code: 1]')
  verification(rt, session, 1, 'check-2', 'npm test', '# fail 2\n[exit code: 1]')
  const l0 = maybeInject(rt, session)
  assert.equal(l0.injected, true)
  assert.match(l0.text, /Self-tests\/checks failed 2 times\./)
  assert.doesNotMatch(l0.text, /tool calls failed in a row/)

  // 换另一个验证器继续失败（A 类内不同失败来源）：仍是同一活跃事件。
  verification(rt, session, 1, 'check-3', 'pytest', '1 failed')
  verification(rt, session, 1, 'check-4', 'pytest', '2 failed')
  assert.equal(maybeInject(rt, session).text, '', '同一活跃事件不因签名变化重发 L0')
  for (let step = 1; step <= 3; step += 1) {
    stepEnd(rt, session, step)
    assert.equal(maybeInject(rt, session).text, '')
  }
  stepEnd(rt, session, 4)
  const l1 = maybeInject(rt, session)
  assert.equal(l1.injected, true)
  assert.match(l1.text, /Since the first reminder, 4 completed steps have passed\./)
  assert.match(l1.text, /Self-tests\/checks failed 4 times\./)
  assert.doesNotMatch(l1.text, /tool calls failed in a row/)
  assert.match(l1.text, /You can continue without consulting\./)
  assert.doesNotMatch(l1.text, /\bmust\b|\brequired\b/i)
})

test('L0/L1/L2 步数间隔、重复求值幂等与 L2 后静默', () => {
  const rt = createRuntime()
  const session = { id: 'ladder-idempotent' }
  startTurn(rt, session)
  consecutiveErrors(rt, session)
  const l0a = maybeInject(rt, session)
  const l0b = maybeInject(rt, session)
  const l0c = maybeInject(rt, session)
  assert.equal(l0a.injected, true)
  assert.equal(l0b.injected, false)
  assert.equal(l0c.injected, false)
  assert.equal(rt.sessionStatusOf(session.id).nudgeInjected, 1)

  for (let step = 1; step < STUCK_NUDGE_L1_STEPS; step += 1) {
    stepEnd(rt, session, step)
    assert.equal(maybeInject(rt, session).text, '')
  }
  stepEnd(rt, session, STUCK_NUDGE_L1_STEPS)
  const l1 = maybeInject(rt, session)
  assert.equal(l1.injected, true)
  assert.match(l1.text, /4 completed steps have passed/)
  assert.equal(maybeInject(rt, session).injected, false)
  assert.equal(maybeInject(rt, session).injected, false)

  for (let step = STUCK_NUDGE_L1_STEPS + 1; step < STUCK_NUDGE_L2_STEPS; step += 1) {
    stepEnd(rt, session, step)
    assert.equal(maybeInject(rt, session).text, '')
  }
  stepEnd(rt, session, STUCK_NUDGE_L2_STEPS)
  const l2 = maybeInject(rt, session)
  assert.equal(l2.injected, true)
  assert.match(l2.text, /This event is still unresolved after 8 additional completed steps\./)
  assert.match(l2.text, /You retain the choice; this reminder does not call a tool or block execution\./)
  assert.doesNotMatch(l2.text, /\bmust\b|\brequired\b/i)
  for (let step = STUCK_NUDGE_L2_STEPS + 1; step <= STUCK_NUDGE_L2_STEPS + 4; step += 1) {
    stepEnd(rt, session, step)
    assert.equal(maybeInject(rt, session).text, '', 'L2 后本事件不再提醒')
  }
  assert.equal(rt.sessionStatusOf(session.id).nudgeInjected, 3)
})

test('B 类文件写入只认纯写入完成步，只读 churn 与混合 churn 不触发', () => {
  for (const mode of ['read', 'mixed']) {
    const rt = createRuntime()
    const session = { id: `b-non-trigger-${mode}` }
    startTurn(rt, session)
    for (let step = 1; step <= 5; step += 1) {
      runTool(rt, session, step, `r${step}`, 'read', { file_path: 'src/read-only.js' }, 'source')
      if (mode === 'mixed' && (step === 2 || step === 4)) {
        runTool(rt, session, step, `w${step}`, 'write', { file_path: 'src/read-only.js', content: `v${step}` }, 'ok')
      }
      stepEnd(rt, session, step)
    }
    const stuck = rt.stuckStateOf(session)
    assert.equal(stuckNudge(stuck), '', `${mode} churn 不得触发 B 类`)
  }

  const env = makeLoggedRuntime()
  try {
    const { runtime: rt } = env
    const session = { id: 'b-file-trigger' }
    startTurn(rt, session)
    for (let step = 1; step <= 2; step += 1) {
      runTool(rt, session, step, `w${step}`, 'write', { file_path: 'src/secret-file.js', content: `v${step}` }, 'ok')
      stepEnd(rt, session, step)
    }
    assert.equal(maybeInject(rt, session).text, '', '未到 3 个完成步不得触发')
    runTool(rt, session, 3, 'w3', 'write', { file_path: 'src/secret-file.js', content: 'v3' }, 'ok')
    assert.equal(maybeInject(rt, session).text, '', '第 3 次写入尚未在完成步内结算')
    stepEnd(rt, session, 3)
    const triggered = maybeInject(rt, session)
    assert.equal(triggered.injected, true)
    assert.match(triggered.text, /File src\/secret-file\.js has been written 3 times across 3 steps without an observed passing check\./)
    assert.match(triggered.text, /I recommend calling `consult_advisor` now/)
    rt.flushTurnSummary(session)
    const records = readStuckEvents(env.file)
    assert.equal(records.length, 1)
    assert.equal(records[0].type, 'B')
    assert.equal(records[0].firstType, 'B')
    assert.deepEqual(records[0].signalKinds, ['file_write_churn'])
    assert.equal(records[0].reminderSteps.L0, 3)
    assert.equal(records[0].evidenceHashes.length, 1)
    assert.match(records[0].evidenceHashes[0], /^[0-9a-f]{64}$/)
    assert.doesNotMatch(JSON.stringify(records), /secret-file|v3|"content"/)
  } finally {
    env.cleanup()
  }
})

test('B 类验证通过后重置写入计数并由 settled 状态继续抑制', () => {
  const rt = createRuntime()
  const session = { id: 'b-pass-suppression' }
  startTurn(rt, session)
  for (let step = 1; step <= 2; step += 1) {
    runTool(rt, session, step, `w${step}`, 'write', { file_path: 'src/pass.js', content: `pre${step}` }, 'ok')
    stepEnd(rt, session, step)
  }
  verification(rt, session, 3, 'pass-1', 'npm test', '# pass 4\n# fail 0')
  stepEnd(rt, session, 3)
  assert.equal(maybeInject(rt, session).text, '', '验证通过后的 settled 状态抑制 B 类')

  // 通过后重新计数：再写两次仍不够，第三次且跨三个完成步才触发。
  for (let step = 4; step <= 5; step += 1) {
    runTool(rt, session, step, `post${step}`, 'write', { file_path: 'src/pass.js', content: `post${step}` }, 'ok')
    stepEnd(rt, session, step)
    assert.equal(maybeInject(rt, session).text, '')
  }
  runTool(rt, session, 6, 'post6', 'write', { file_path: 'src/pass.js', content: 'post6' }, 'ok')
  stepEnd(rt, session, 6)
  const triggered = maybeInject(rt, session)
  assert.equal(triggered.injected, true)
  assert.match(triggered.text, /has been written 3 times across 3 steps/)
  assert.match(triggered.text, /without an observed passing check/)
})

test('B 类稳定重复调用命中、排除只读/天然查询/consult_advisor 与变化参数结果', () => {
  const env = makeLoggedRuntime()
  try {
    const { runtime: rt } = env
    const session = { id: 'b-repeat-trigger' }
    startTurn(rt, session)
    const args = { id: 'SECRET_ARG_card-1', title: 'same' }
    for (let i = 1; i <= 2; i += 1) {
      runTool(rt, session, i, `same-${i}`, 'task_board_update', args, 'SECRET_RESULT_same')
      assert.equal(maybeInject(rt, session).text, '')
    }
    runTool(rt, session, 3, 'same-3', 'task_board_update', args, 'SECRET_RESULT_same')
    const repeated = maybeInject(rt, session)
    assert.equal(repeated.injected, true)
    assert.match(repeated.text, /The same tool call with the same arguments returned the same result 3 times\./)
    rt.flushTurnSummary(session)
    const records = readStuckEvents(env.file)
    assert.equal(records.length, 1)
    assert.deepEqual(records[0].signalKinds, ['repeat_call'])
    assert.doesNotMatch(JSON.stringify(records), /SECRET_ARG|SECRET_RESULT|card-1/)
    assert.match(records[0].evidenceHashes[0], /^[0-9a-f]{64}$/)
  } finally {
    env.cleanup()
  }

  for (const variant of ['args-change', 'result-change', 'readonly-read', 'readonly-shell', 'consult']) {
    const rt = createRuntime()
    const session = { id: `b-repeat-exclude-${variant}` }
    startTurn(rt, session)
    for (let i = 1; i <= 4; i += 1) {
      if (variant === 'args-change') {
        runTool(rt, session, i, `c${i}`, 'task_board_update', { id: `card-${i}` }, 'same')
      } else if (variant === 'result-change') {
        runTool(rt, session, i, `c${i}`, 'task_board_update', { id: 'card-1' }, `result-${i}`)
      } else if (variant === 'readonly-read') {
        runTool(rt, session, i, `c${i}`, 'read', { file_path: 'README.md' }, 'same')
      } else if (variant === 'readonly-shell') {
        runTool(rt, session, i, `c${i}`, 'pwsh', { command: 'git status' }, 'same')
      } else {
        runTool(rt, session, i, `c${i}`, 'consult_advisor', { phase: 'stuck', focus: 'same' }, '[reason=provider_error]', true)
      }
    }
    const stuck = rt.stuckStateOf(session)
    assert.equal(stuckNudge(stuck), '', `${variant} 不得触发 B 类`)
  }
})

test('tool_calls 与 stagnation 候选静默且不建事件、不记样本', () => {
  const env = makeLoggedRuntime()
  try {
    const { runtime: rt } = env
    const session = { id: 'unwired-load-only' }
    startTurn(rt, session)
    for (let i = 1; i <= 17; i += 1) {
      runTool(rt, session, i, `r${i}`, 'read', { file_path: `src/f${i}.js` }, 'ok')
      stepEnd(rt, session, i)
    }
    const stuck = rt.stuckStateOf(session)
    assert.ok(stuck)
    assert.ok(stuck.reasons.some(reason => reason.kind === 'tool_calls'))
    assert.equal(stuckNudge(stuck), '')
    assert.equal(rt.noteStuckNudgeInjected(session, stuck), false)
    rt.flushTurnSummary(session)
    assert.deepEqual(readStuckEvents(env.file), [])
    assert.equal(rt.sessionStatusOf(session.id).nudgeInjected, 0)
  } finally {
    env.cleanup()
  }
})

test('A/B 先后命中合并为同一事件并共享阶梯，记录先到与后加类型', () => {
  for (const first of ['A', 'B']) {
    const env = makeLoggedRuntime()
    try {
      const { runtime: rt } = env
      const session = { id: `merge-${first}` }
      startTurn(rt, session)
      if (first === 'A') {
        verification(rt, session, 1, 't1', 'npm test', '# fail 1\n[exit code: 1]')
        verification(rt, session, 1, 't2', 'npm test', '# fail 2\n[exit code: 1]')
      } else {
        for (let i = 1; i <= 3; i += 1) {
          runTool(rt, session, 1, `b${i}`, 'task_board_update', { id: 'same-card' }, 'same-result')
        }
      }
      const l0 = maybeInject(rt, session)
      assert.equal(l0.injected, true)
      if (first === 'A') {
        assert.match(l0.text, /Self-tests\/checks failed 2 times\./)
        for (let i = 1; i <= 3; i += 1) {
          runTool(rt, session, 2, `b${i}`, 'task_board_update', { id: 'same-card' }, 'same-result')
        }
      } else {
        assert.match(l0.text, /The same tool call with the same arguments returned the same result 3 times\./)
        verification(rt, session, 2, 't1', 'npm test', '# fail 1\n[exit code: 1]')
        verification(rt, session, 2, 't2', 'npm test', '# fail 2\n[exit code: 1]')
      }
      rt.stuckStateOf(session)
      for (let step = 1; step <= 4; step += 1) stepEnd(rt, session, step)
      const l1 = maybeInject(rt, session)
      assert.equal(l1.injected, true)
      assert.match(l1.text, /Self-tests\/checks failed 2 times/)
      assert.match(l1.text, /The same tool call with the same arguments returned the same result 3 times\./)
      rt.flushTurnSummary(session)
      const records = readStuckEvents(env.file)
      assert.equal(records.length, 1, 'A/B 合并后只有一个事件')
      assert.equal(records[0].type, 'AB')
      assert.equal(records[0].firstType, first)
      assert.deepEqual(records[0].addedTypes, [first === 'A' ? 'B' : 'A'])
      assert.ok(records[0].signalKinds.includes('test_failures'))
      assert.ok(records[0].signalKinds.includes('repeat_call'))
      assert.deepEqual(records[0].reminderSteps, { L0: 0, L1: 4 })
      assert.equal(records[0].independentSample, true)
    } finally {
      env.cleanup()
    }
  }
})

test('事件结束：实际派发停止阶梯并记录 F3/E8/晚期与可用建议，派发失败同样停止', () => {
  for (const item of [
    { advance: 2, f3: true, e8: true, lateFollow: false },
    { advance: 5, f3: false, e8: true, lateFollow: false },
    { advance: 9, f3: false, e8: false, lateFollow: true },
  ]) {
    const env = makeLoggedRuntime()
    try {
      const { runtime: rt } = env
      const session = { id: `dispatch-${item.advance}` }
      startTurn(rt, session)
      consecutiveErrors(rt, session)
      assert.equal(maybeInject(rt, session).injected, true)
      for (let step = 1; step <= item.advance; step += 1) stepEnd(rt, session, step)
      assert.equal(rt.consumeStuckNudgeFollow(session), true)
      assert.equal(rt.wasStuckNudgeInjected(session), false)
      assert.equal(maybeInject(rt, session).text, '', '派发后停止阶梯，不再提醒')
      rt.recordAdvisorCall(session.id, {
        status: 'ok',
        channel: 'tool',
        phase: 'stuck',
        protocol: 'solve',
        dispatched: true,
        nudgeFollowed: true,
      })
      rt.flushTurnSummary(session)
      const [record] = readStuckEvents(env.file)
      assert.equal(record.mechanismVersion, STUCK_NUDGE_MECHANISM_VERSION)
      assert.equal(record.advisorDispatched, true)
      assert.equal(record.dispatchStep, item.advance)
      assert.equal(record.f3, item.f3)
      assert.equal(record.e8, item.e8)
      assert.equal(record.lateFollow, item.lateFollow)
      assert.equal(record.usableAdvice, true)
      assert.equal(record.censorReason, 'none')
      assert.equal(record.userPrompted, 'unknown')
    } finally {
      env.cleanup()
    }
  }

  const env = makeLoggedRuntime()
  try {
    const { runtime: rt } = env
    const session = { id: 'dispatch-failed' }
    startTurn(rt, session)
    consecutiveErrors(rt, session)
    assert.equal(maybeInject(rt, session).injected, true)
    assert.equal(rt.consumeStuckNudgeFollow(session), true)
    rt.recordAdvisorCall(session.id, {
      status: 'failed',
      channel: 'tool',
      phase: 'stuck',
      dispatched: true,
      failureKind: 'server_error',
    })
    assert.ok(rt.stuckStateOf(session), '派发失败不重置检测器')
    assert.equal(maybeInject(rt, session).text, '', '派发失败也停止本信号 episode 的阶梯')
    rt.flushTurnSummary(session)
    const [record] = readStuckEvents(env.file)
    assert.equal(record.advisorDispatched, true)
    assert.equal(record.usableAdvice, false)
    assert.equal(record.f3, true)
  } finally {
    env.cleanup()
  }
})

test('本地校验拒绝只记 attempt，不算跟随且不推进或重置阶梯', async () => {
  const env = makeLoggedRuntime()
  try {
    const { runtime: rt } = env
    const config = normalizeConfig({
      enabled: true,
      provider: 'custom-gpt',
      model: 'gpt-6.2-sol',
      strategy: 'breakthrough',
      strictPhaseContract: true,
      confirmBeforeSend: false,
      decisionLogEnabled: true,
      decisionLogPath: env.file,
    }).config
    const session = { id: 'attempts-only', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
    const agent = { session, model: { current: () => MAIN } }
    startTurn(rt, session)
    consecutiveErrors(rt, session)
    assert.equal(maybeInject(rt, session).injected, true)
    const tool = createTool(makeToolCtx(), () => config, rt)
    const missingPhase = await tool.execute({ focus: 'x' }, { agent, modelSelection: MAIN, signal: new AbortController().signal })
    const missingFocus = await tool.execute({ phase: 'stuck', focus: '   ' }, { agent, modelSelection: MAIN, signal: new AbortController().signal })
    assert.equal(missingPhase.reason, 'missing_phase')
    assert.equal(missingFocus.reason, 'missing_focus')
    assert.equal(rt.wasStuckNudgeInjected(session), true, '本地校验拒绝不结束提醒')
    assert.equal(rt.sessionStatusOf(session.id).nudgeFollowed, 0)
    for (let step = 1; step <= 4; step += 1) stepEnd(rt, session, step)
    const l1 = maybeInject(rt, session)
    assert.equal(l1.injected, true, 'attempt 不消耗或重置阶梯')
    assert.match(l1.text, /4 completed steps have passed/)
    rt.flushTurnSummary(session)
    const [record] = readStuckEvents(env.file)
    assert.equal(record.attempts, 2)
    assert.equal(record.advisorDispatched, false)
    assert.equal(record.usableAdvice, false)
    assert.deepEqual(record.reminderSteps, { L0: 0, L1: 4 })
  } finally {
    env.cleanup()
  }
})

test('事件结束：信号消失、新人工消息、验证恢复与回合结束；同回合新事件共享预算且非独立样本', () => {
  const env = makeLoggedRuntime()
  try {
    const { runtime: rt } = env
    const session = { id: 'endings' }
    startTurn(rt, session)
    consecutiveErrors(rt, session, 1, 2)
    assert.equal(maybeInject(rt, session).injected, true)
    runTool(rt, session, 1, 'recover-1', 'read', { file_path: 'ok.js' }, 'ok')
    assert.equal(rt.stuckStateOf(session), null)
    consecutiveErrors(rt, session, 3, 2)
    assert.equal(maybeInject(rt, session).injected, true, '信号消失后再命中是新事件')
    assert.equal(rt.sessionStatusOf(session.id).nudgeInjected, 2)

    emit(rt, session, 'user/message', {
      id: 'u-new',
      role: 'user',
      source: { kind: 'user' },
      content: [{ type: 'text', text: 'Start a new task' }],
    })
    consecutiveErrors(rt, session, 5, 2)
    assert.equal(maybeInject(rt, session).injected, true, '新人工消息后同回合新事件仍共享回合预算')
    startTurn(rt, session, 2)
    consecutiveErrors(rt, session, 7, 2)
    assert.equal(maybeInject(rt, session).injected, true, '新回合重置预算并产生新的独立样本')
    rt.flushTurnSummary(session)
    let records = readStuckEvents(env.file)
    assert.equal(records.length, 4)
    assert.deepEqual(records.map(record => record.independentSample), [true, false, false, true])
    assert.equal(records[0].censorReason, 'signal_disappeared')
    assert.equal(records[1].censorReason, 'user_message')
    assert.equal(records[2].censorReason, 'budget_exhausted')
    assert.equal(records[3].censorReason, 'turn_ended')
  } finally {
    env.cleanup()
  }

  const verifyEnv = makeLoggedRuntime()
  try {
    const { runtime: rt } = verifyEnv
    const session = { id: 'verification-recovery' }
    startTurn(rt, session)
    verification(rt, session, 1, 'v1', 'npm test', '# fail 1\n[exit code: 1]')
    verification(rt, session, 1, 'v2', 'npm test', '# fail 2\n[exit code: 1]')
    assert.equal(maybeInject(rt, session).injected, true)
    verification(rt, session, 2, 'v3', 'npm test', '# pass 2\n# fail 0')
    assert.equal(rt.stuckStateOf(session), null)
    rt.flushTurnSummary(session)
    const [record] = readStuckEvents(verifyEnv.file)
    assert.equal(record.censorReason, 'verification_recovered')
    assert.equal(record.advisorDispatched, false)
  } finally {
    verifyEnv.cleanup()
  }
})

test('归因：signal_disappeared 后无关咨询成功不认领派发/F3/E8', () => {
  for (const path of ['noteConsultCovered', 'recordAdvisorCall']) {
    const env = makeLoggedRuntime()
    try {
      const { runtime: rt } = env
      const session = { id: `signal-gone-${path}` }
      startTurn(rt, session)
      consecutiveErrors(rt, session, 1, 2)
      assert.equal(maybeInject(rt, session).injected, true)
      stepEnd(rt, session, 1)
      runTool(rt, session, 1, 'recover-1', 'read', { file_path: 'ok.js' }, 'ok')
      assert.equal(rt.stuckStateOf(session), null, '连续错误被成功打断，信号消失')
      deliverSuccessfulConsult(rt, session, path)
      rt.flushTurnSummary(session)
      const records = readStuckEvents(env.file)
      assert.equal(records.length, 1)
      const [record] = records
      assert.equal(record.censorReason, 'signal_disappeared')
      assert.equal(record.advisorDispatched, false)
      assert.equal(record.f3, false)
      assert.equal(record.e8, false)
      assert.equal(record.lateFollow, false)
      assert.equal(record.usableAdvice, false)
      assert.equal(record.dispatchStep, undefined)
    } finally {
      env.cleanup()
    }
  }
})

test('归因：verification_recovered 后咨询成功不认领派发/F3/E8', () => {
  for (const path of ['noteConsultCovered', 'recordAdvisorCall']) {
    const env = makeLoggedRuntime()
    try {
      const { runtime: rt } = env
      const session = { id: `verify-recovered-${path}` }
      startTurn(rt, session)
      verification(rt, session, 1, 'v1', 'npm test', '# fail 1\n[exit code: 1]')
      verification(rt, session, 1, 'v2', 'npm test', '# fail 2\n[exit code: 1]')
      assert.equal(maybeInject(rt, session).injected, true)
      stepEnd(rt, session, 1)
      verification(rt, session, 2, 'v3', 'npm test', '# pass 3\n# fail 0')
      assert.equal(rt.stuckStateOf(session), null, '验证通过后恢复')
      stepEnd(rt, session, 2)
      deliverSuccessfulConsult(rt, session, path)
      rt.flushTurnSummary(session)
      const records = readStuckEvents(env.file)
      assert.equal(records.length, 1)
      const [record] = records
      assert.equal(record.censorReason, 'verification_recovered')
      assert.equal(record.advisorDispatched, false)
      assert.equal(record.f3, false)
      assert.equal(record.e8, false)
      assert.equal(record.lateFollow, false)
      assert.equal(record.usableAdvice, false)
      assert.equal(record.dispatchStep, undefined)
    } finally {
      env.cleanup()
    }
  }
})

test('归因回归：活跃事件内咨询成功仍记派发与 F3', () => {
  for (const path of ['noteConsultCovered', 'recordAdvisorCall']) {
    const env = makeLoggedRuntime()
    try {
      const { runtime: rt } = env
      const session = { id: `active-${path}` }
      startTurn(rt, session)
      consecutiveErrors(rt, session, 1, 2)
      assert.equal(maybeInject(rt, session).injected, true)
      stepEnd(rt, session, 1)
      deliverSuccessfulConsult(rt, session, path)
      rt.flushTurnSummary(session)
      const [record] = readStuckEvents(env.file)
      assert.equal(record.censorReason, 'none')
      assert.equal(record.advisorDispatched, true)
      assert.equal(record.dispatchStep, 1)
      assert.equal(record.f3, true)
      assert.equal(record.e8, true)
      assert.equal(record.lateFollow, false)
      assert.equal(record.usableAdvice, true)
    } finally {
      env.cleanup()
    }
  }
})

test('归因回归：L2 后 budget_exhausted 事件咨询成功仍记跟随与 E8', () => {
  for (const path of ['noteConsultCovered', 'recordAdvisorCall']) {
    const env = makeLoggedRuntime()
    try {
      const { runtime: rt } = env
      const session = { id: `l2-follow-${path}` }
      startTurn(rt, session)
      consecutiveErrors(rt, session, 1, 2)
      assert.equal(maybeInject(rt, session).injected, true)
      for (let step = 1; step <= 4; step += 1) stepEnd(rt, session, step)
      assert.equal(maybeInject(rt, session).injected, true, 'L0 后 4 步升级 L1')
      for (let step = 5; step <= 8; step += 1) stepEnd(rt, session, step)
      const l2 = maybeInject(rt, session)
      assert.equal(l2.injected, true, '累计 8 步升级 L2 并耗尽本事件预算')
      deliverSuccessfulConsult(rt, session, path)
      rt.flushTurnSummary(session)
      const [record] = readStuckEvents(env.file)
      assert.equal(record.censorReason, 'budget_exhausted')
      assert.equal(record.advisorDispatched, true)
      assert.equal(record.dispatchStep, 8)
      assert.equal(record.f3, false)
      assert.equal(record.e8, true)
      assert.equal(record.lateFollow, false)
      assert.equal(record.usableAdvice, true)
    } finally {
      env.cleanup()
    }
  }
})

test('stuck-event 日志字段完整、写入哈希且不含路径/参数/结果/命令原文，旧版本不混入', () => {
  const env = makeLoggedRuntime()
  try {
    const { runtime: rt } = env
    const session = { id: 'SECRET_SESSION_xyz' }
    startTurn(rt, session)
    const args = { id: 'SECRET_ARG_xyz', title: 'SECRET_COMMAND_text' }
    for (let i = 1; i <= 3; i += 1) {
      runTool(rt, session, 1, `c${i}`, 'task_board_update', args, 'SECRET_RESULT_xyz')
    }
    assert.equal(maybeInject(rt, session).injected, true)
    for (let step = 1; step <= 4; step += 1) stepEnd(rt, session, step)
    assert.equal(maybeInject(rt, session).injected, true)
    assert.equal(rt.noteStuckNudgeAttempt(session, { strategy: 'breakthrough', reason: 'missing_focus' }), true)
    stepEnd(rt, session, 5)
    assert.equal(rt.consumeStuckNudgeFollow(session), true)
    rt.recordAdvisorCall(session.id, {
      status: 'ok',
      channel: 'tool',
      phase: 'stuck',
      dispatched: true,
      nudgeFollowed: true,
    })
    rt.flushTurnSummary(session)
    const [record] = readStuckEvents(env.file)
    for (const key of [
      'mechanismVersion', 'sessionHash', 'eventId', 'turn', 'humanGeneration', 'strategyEpoch',
      'type', 'firstType', 'signalKinds', 'firstInjectedStep', 'reminderSteps', 'independentSample',
      'attempts', 'advisorDispatched', 'dispatchStep', 'f3', 'e8', 'lateFollow', 'usableAdvice',
      'userPrompted', 'censorReason', 'evidenceHashes',
    ]) {
      assert.ok(Object.hasOwn(record, key), `日志缺少字段 ${key}`)
    }
    assert.equal(record.mechanismVersion, 'stuck-nudge-v2')
    assert.equal(record.type, 'B')
    assert.deepEqual(record.reminderSteps, { L0: 0, L1: 4 })
    assert.equal(record.firstInjectedStep, 0)
    assert.equal(record.independentSample, true)
    assert.equal(record.attempts, 1)
    assert.equal(record.advisorDispatched, true)
    assert.equal(record.dispatchStep, 5)
    assert.equal(record.f3, false)
    assert.equal(record.e8, true)
    assert.equal(record.lateFollow, false)
    assert.equal(record.usableAdvice, true)
    assert.equal(record.userPrompted, 'unknown')
    assert.equal(record.censorReason, 'none')
    assert.match(record.sessionHash, /^[0-9a-f]{64}$/)
    assert.match(record.evidenceHashes[0], /^[0-9a-f]{64}$/)
    const raw = JSON.stringify(record)
    assert.doesNotMatch(raw, /SECRET|task_board_update|missing_focus/)
    const turnRecord = readFileSync(env.file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)).find(item => item.kind === 'turn')
    assert.equal(turnRecord.stuckNudgeVersion, 'stuck-nudge-v2')

    const base = { ...record, mechanismVersion: 'stuck-nudge-v1' }
    assert.equal(sanitizeLogEntry(base, 1), null, '旧版本不写入/不混入 v2 记录')
    const sanitized = sanitizeLogEntry({ ...record, file: '/private/path.js', args: { secret: 'x' }, result: 'raw' }, 1)
    assert.equal(sanitized.mechanismVersion, 'stuck-nudge-v2')
    assert.equal(Object.hasOwn(sanitized, 'file'), false)
    assert.equal(Object.hasOwn(sanitized, 'args'), false)
    assert.equal(Object.hasOwn(sanitized, 'result'), false)
  } finally {
    env.cleanup()
  }
})

test('旧观察队列不合并 stuck-nudge-v2 回合与事件', () => {
  const summary = summarizeObservation([
    { kind: 'turn', sessionId: 's-v2', ts: T0_MS + 1, nudgeInjected: 3, nudgeFollowed: 1, stuckNudgeVersion: 'stuck-nudge-v2' },
    { kind: 'stuck-event', ts: T0_MS + 2, mechanismVersion: 'stuck-nudge-v2' },
  ])
  assert.equal(summary.sinceT0.excludedByVersion, 2)
  assert.equal(summary.sinceT0.records, 0)
  assert.equal(summary.reminders.independentReminderEvents, 0)
})
