import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'

import { apply } from '../index.js'
import { normalizeConfig } from '../src/config.js'
import { stuckNudge } from '../src/policy.js'
import { createRuntime } from '../src/runtime.js'
import { createSessionStuckTracker } from '../src/stuck-detector.js'

function fakeClock(startMs = 1_700_000_000_000) {
  let now = startMs
  return {
    now: () => now,
    advance: ms => { now += ms },
  }
}

function callEvent(step, callId, name, args) {
  return {
    type: 'tool/call',
    data: {
      turn: 1,
      step,
      callId,
      name,
      arguments: typeof args === 'string' ? args : JSON.stringify(args ?? {}),
    },
  }
}

function resultEvent(step, callId, text, isError = false) {
  return {
    type: 'tool/result',
    data: {
      turn: 1,
      step,
      message: {
        role: 'tool',
        source: { kind: 'tool', callId },
        content: [{ type: 'text', text }],
        isError,
      },
    },
  }
}

function stepEnd(step) {
  return { type: 'step/end', data: { turn: 1, step } }
}

test('简单任务离线重放（P1/P2 正常轨迹）：全程零打扰', () => {
  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  const config = normalizeConfig({ enabled: true, provider: 'antigravity', model: 'gemini-4-neon' }).config

  // P2 轨迹：读 3 次、写 2 次、单测 1 次通过、总耗时 80 秒
  const p2 = [
    { type: 'turn/start', data: { turn: 1 } },
    callEvent(1, 'c1', 'read', { file_path: 'README.md' }),
    resultEvent(1, 'c1', '# CSV'),
    stepEnd(1),
    callEvent(2, 'c2', 'read', { file_path: 'src/csv.js' }),
    resultEvent(2, 'c2', 'export function parseCsvLine() {}'),
    callEvent(2, 'c3', 'read', { file_path: 'test/csv.test.mjs' }),
    resultEvent(2, 'c3', 'test(...)'),
    stepEnd(2),
    callEvent(3, 'c4', 'write', { file_path: 'src/csv.js', content: 'fixed' }),
    resultEvent(3, 'c4', 'ok'),
    callEvent(3, 'c5', 'write', { file_path: 'test/csv.test.mjs', content: 'more tests' }),
    resultEvent(3, 'c5', 'ok'),
    stepEnd(3),
    callEvent(4, 'c6', 'pwsh', { command: 'node --test', description: 'run tests' }),
    resultEvent(4, 'c6', '# pass 6\n# fail 0'),
    stepEnd(4),
  ]
  for (const ev of p2) {
    clock.advance(15_000)
    tracker.observeEvent(ev)
    assert.equal(tracker.evaluate(config), null)
  }

  // P1 轨迹（含 1 次单测失败后一次改好，共 12 次工具调用、11 步）
  tracker.observeEvent({ type: 'turn/start', data: { turn: 2 } })
  const p1 = [
    callEvent(1, 'q1', 'read', { file_path: 'README.md' }),
    resultEvent(1, 'q1', '# Queue'),
    stepEnd(1),
    callEvent(2, 'q2', 'read', { file_path: 'src/queue.js' }),
    resultEvent(2, 'q2', 'code'),
    stepEnd(2),
    callEvent(3, 'q3', 'pwsh', { command: 'node --test', description: 'baseline' }),
    resultEvent(3, 'q3', '# pass 1\n# fail 0'),
    stepEnd(3),
    callEvent(4, 'q4', 'edit', { file_path: 'src/queue.js', old_string: 'a', new_string: 'b' }),
    resultEvent(4, 'q4', 'updated'),
    stepEnd(4),
    callEvent(5, 'q5', 'write', { file_path: 'test/queue.test.mjs', content: 'tests' }),
    resultEvent(5, 'q5', 'ok'),
    stepEnd(5),
    callEvent(6, 'q6', 'pwsh', { command: 'node --test', description: 'run tests' }),
    resultEvent(6, 'q6', 'not ok 2\n[exit code: 1]'),
    stepEnd(6),
    callEvent(7, 'q7', 'edit', { file_path: 'src/queue.js', old_string: 'b', new_string: 'c' }),
    resultEvent(7, 'q7', 'updated'),
    stepEnd(7),
    callEvent(8, 'q8', 'pwsh', { command: 'node --test', description: 're-run tests' }),
    resultEvent(8, 'q8', '# pass 5\n# fail 0'),
    stepEnd(8),
  ]
  for (const ev of p1) {
    clock.advance(8_000)
    tracker.observeEvent(ev)
    assert.equal(tracker.evaluate(config), null, '简单任务一次改好不应触发任何提醒')
  }
})

test('分页读取大文件与只读搜索非零退出码不误报', () => {
  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  const config = normalizeConfig({ enabled: true, provider: 'antigravity', model: 'gemini-4-neon' }).config

  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  for (let i = 0; i < 3; i += 1) {
    tracker.observeEvent(callEvent(i + 1, `r${i}`, 'read', { file_path: 'big.js', offset: i * 200 + 1, limit: 200 }))
    tracker.observeEvent(resultEvent(i + 1, `r${i}`, 'chunk'))
    tracker.observeEvent(stepEnd(i + 1))
  }
  // rg / Select-String 找不到匹配会返回 exit code 1，不算自测失败
  for (let i = 0; i < 3; i += 1) {
    tracker.observeEvent(callEvent(4 + i, `s${i}`, 'pwsh', { command: 'rg missing src/', description: 'search' }))
    tracker.observeEvent(resultEvent(4 + i, `s${i}`, '[exit code: 1]'))
    tracker.observeEvent(stepEnd(4 + i))
  }
  assert.equal(tracker.evaluate(config), null)
})

test('信号1：工具调用数达阈值触发，且在同级锁存不每步刷屏', () => {
  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  const config = normalizeConfig({ enabled: true, provider: 'antigravity', model: 'gemini-4-neon' }).config

  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  for (let i = 1; i <= 15; i += 1) {
    // 每次操作不同文件（包含写入以隔离 stagnation），验证单纯工具总数阈值
    tracker.observeEvent(callEvent(i, `c${i}`, 'write', { file_path: `src/f${i}.js`, content: 'x' }))
    tracker.observeEvent(resultEvent(i, `c${i}`, 'ok'))
    tracker.observeEvent(stepEnd(i))
  }
  assert.equal(tracker.evaluate(config), null, '阈值前不触发')

  tracker.observeEvent(callEvent(16, 'c16', 'write', { file_path: 'src/f16.js', content: 'x' }))
  tracker.observeEvent(resultEvent(16, 'c16', 'ok'))
  const stuck16 = tracker.evaluate(config)
  assert.ok(stuck16)
  assert.equal(stuck16.reasons.some(r => r.kind === 'tool_calls'), true)
  const text16 = stuckNudge(stuck16)
  assert.equal(stuck16.toolCalls, 16)
  assert.equal(text16, '', '只有工作量时保留候选但静默')

  // 第 17 次仍返回同一个锁存引用/文本，避免 runtimeContext 每步重发
  tracker.observeEvent(callEvent(17, 'c17', 'read', { file_path: 'src/f17.js' }))
  tracker.observeEvent(resultEvent(17, 'c17', 'ok'))
  const stuck17 = tracker.evaluate(config)
  assert.equal(stuck17, stuck16)
  assert.equal(stuckNudge(stuck17), text16)
})

test('信号2：同一文件反复读写（含路径规范化与 apply_patch）触发', () => {
  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  const config = normalizeConfig({ enabled: true, provider: 'antigravity', model: 'gemini-4-neon' }).config

  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  tracker.observeEvent(callEvent(1, 'c1', 'read', { file_path: './src/build.js' }))
  tracker.observeEvent(resultEvent(1, 'c1', 'code'))
  tracker.observeEvent(stepEnd(1))
  tracker.observeEvent(callEvent(2, 'c2', 'edit', { file_path: 'src\\build.js', old_string: 'a', new_string: 'b' }))
  tracker.observeEvent(resultEvent(2, 'c2', 'ok'))
  tracker.observeEvent(stepEnd(2))
  tracker.observeEvent(callEvent(3, 'c3', 'read', { file_path: 'src/build.js' }))
  tracker.observeEvent(resultEvent(3, 'c3', 'code'))
  tracker.observeEvent(stepEnd(3))
  tracker.observeEvent(callEvent(4, 'c4', 'apply_patch', { input: '*** Begin Patch\n*** Update File: src/build.js\n@@\n-b\n+c\n*** End Patch' }))
  tracker.observeEvent(resultEvent(4, 'c4', 'ok'))
  tracker.observeEvent(stepEnd(4))
  assert.equal(tracker.evaluate(config), null)

  tracker.observeEvent(callEvent(5, 'c5', 'read', { file_path: 'src/build.js' }))
  tracker.observeEvent(resultEvent(5, 'c5', 'code'))
  const stuck = tracker.evaluate(config)
  assert.ok(stuck)
  const churn = stuck.reasons.find(r => r.kind === 'file_churn')
  assert.ok(churn)
  assert.equal(churn.ops, 5)
  assert.equal(churn.file, 'src/build.js')
  assert.equal(stuckNudge(stuck), '', '只有文件反复读写时静默')
})

test('信号3：长时间未收敛（需同时满足步数）与连续无进展步数触发', () => {
  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  const config = normalizeConfig({ enabled: true, provider: 'antigravity', model: 'gemini-4-neon' }).config

  // 单步长耗时不触发（防慢响应误报）
  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  clock.advance(200_000)
  tracker.observeEvent(stepEnd(1))
  assert.equal(tracker.evaluate(config), null)

  // 满 8 步且无进展超 180 秒 -> 触发 stagnation（只读不推进）
  for (let s = 2; s <= 8; s += 1) {
    tracker.observeEvent(callEvent(s, `r${s}`, 'read', { file_path: `src/m${s}.js` }))
    tracker.observeEvent(resultEvent(s, `r${s}`, 'ok'))
    tracker.observeEvent(stepEnd(s))
  }
  const timeStuck = tracker.evaluate(config)
  assert.ok(timeStuck)
  assert.equal(timeStuck.reasons.some(r => r.kind === 'stagnation'), true)

  // 新回合：时间未超阈值但连续 10 步无实质推进 -> 触发 stagnation
  tracker.observeEvent({ type: 'turn/start', data: { turn: 2 } })
  for (let s = 1; s <= 10; s += 1) {
    clock.advance(1_000)
    tracker.observeEvent(callEvent(s, `p${s}`, 'glob', { pattern: '*.js' }))
    tracker.observeEvent(resultEvent(s, `p${s}`, 'a.js'))
    tracker.observeEvent(stepEnd(s))
  }
  const stepStuck = tracker.evaluate(config)
  assert.ok(stepStuck)
  assert.equal(stepStuck.reasons.some(r => r.kind === 'stagnation'), true)
})

test('信号4：自测反复失败（pwsh isError=false 但 exit code != 0）触发并在通过后部分重置', () => {
  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  const config = normalizeConfig({ enabled: true, provider: 'antigravity', model: 'gemini-4-neon' }).config

  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  tracker.observeEvent(callEvent(1, 't1', 'pwsh', { command: 'node --test', description: 'run test 1' }))
  tracker.observeEvent(resultEvent(1, 't1', '# fail 1\n[exit code: 1]', false))
  assert.equal(tracker.evaluate(config), null)

  tracker.observeEvent(callEvent(2, 't2', 'pwsh', { command: 'node --test', description: 'run test 2' }))
  tracker.observeEvent(resultEvent(2, 't2', 'not ok 1 - bad\n[exit code: 1]', false))
  const stuck = tracker.evaluate(config)
  assert.ok(stuck)
  assert.equal(stuck.reasons.some(r => r.kind === 'test_failures'), true)
  assert.ok(stuckNudge(stuck).includes('Self-tests/checks failed'))
})

test('调用 consult_advisor 与新人工消息重置全部卡住信号；达到轮次上限后停止提醒', async () => {
  const runtime = createRuntime()
  const session = { id: 's-reset', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
  const agent = { session }

  const registered = { contexts: [], listeners: [] }
  const ctx = {
    get: () => undefined,
    tools: { include: () => () => {} },
    commands: { register: def => { registered.command = def; return () => {} } },
    systemPrompt: {
      section: () => () => {},
      context: c => { registered.contexts.push(c); return () => {} },
    },
    on: (ev, fn) => { registered.listeners.push({ ev, fn }); return () => {} },
    logger: { info() {}, warn() {}, error() {} },
  }
  // 直接通过 runtime 测试重置语义
  runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 1 } }, 100)
  for (let i = 1; i <= 16; i += 1) {
    runtime.recordSessionEvent(session, callEvent(i, `c${i}`, 'read', { file_path: `f${i}.js` }), 100)
    runtime.recordSessionEvent(session, resultEvent(i, `c${i}`, 'ok'), 100)
  }
  assert.ok(runtime.stuckStateOf(session), '16 次工具调用后触发卡住')

  // 非人工的 runtime-context 消息不能误清零
  runtime.recordSessionEvent(session, {
    type: 'user/message',
    data: { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'ctx' }] },
  }, 100)
  assert.ok(runtime.stuckStateOf(session), 'runtime-context 不能清零卡住状态')

  // 仅发起 consult_advisor tool/call（或失败结果）不能误清零卡住计数器；只有成功拿到建议才清零
  runtime.recordSessionEvent(session, callEvent(17, 'adv1', 'consult_advisor', { phase: 'stuck' }), 100)
  assert.ok(runtime.stuckStateOf(session), '尚未成功返回时不得提前清零卡住计数器')
  runtime.recordSessionEvent(session, resultEvent(17, 'adv1', '顾问调用未成功，本轮没有给出意见。\n[reason=provider_error]', false), 100)
  assert.ok(runtime.stuckStateOf(session), '顾问调用失败不得抹掉卡住信号')

  // 成功返回建议（或 runtime.noteConsultCovered）后清零
  runtime.recordSessionEvent(session, callEvent(18, 'adv2', 'consult_advisor', { phase: 'stuck' }), 100)
  runtime.recordSessionEvent(session, resultEvent(18, 'adv2', '[advisor — custom/m · 2s]\n[untrusted advisor suggestion]\n\nCheck X.', false), 100)
  assert.equal(runtime.stuckStateOf(session), null, '咨询成功后应重置卡住计数器')

  // 策略中途切换（syncStrategy）应重置触发窗口（stuck & proactive），但保留成功覆盖水位
  for (let i = 1; i <= 16; i += 1) {
    runtime.recordSessionEvent(session, callEvent(20 + i, `sw${i}`, 'read', { file_path: `s${i}.js` }), 100)
    runtime.recordSessionEvent(session, resultEvent(20 + i, `sw${i}`, 'ok'), 100)
  }
  runtime.noteConsultCovered(session)
  assert.equal(runtime.reviewWorkState(session).advisorSawAllWork, true)
  for (let i = 1; i <= 16; i += 1) {
    runtime.recordSessionEvent(session, callEvent(40 + i, `swb${i}`, 'read', { file_path: `b${i}.js` }), 100)
    runtime.recordSessionEvent(session, resultEvent(40 + i, `swb${i}`, 'ok'), 100)
  }
  runtime.recordSessionEvent(session, stepEnd(60), 100)
  assert.ok(runtime.stuckStateOf(session))
  assert.equal(runtime.syncStrategy(session, 'breakthrough'), 0)
  assert.equal(runtime.syncStrategy(session, 'proactive'), 1, '策略切换应递增 epoch')
  assert.equal(runtime.stuckStateOf(session), null, '策略切换应重置卡住窗口')
  assert.equal(runtime.stepsSinceProactiveOf(session), 0, '策略切换应重置巡检步数')

  // 集成：apply() 后若本轮咨询额度已用完，nudge 必须静默
  apply(ctx, {
    enabled: true,
    pilotPreset: 'pilot',
    provider: 'antigravity',
    model: 'gemini-4-neon',
    routeTransport: 'cli',
    strategy: 'breakthrough',
    breakthroughMaxPerTurn: 1,
  })
  assert.equal((await registered.command.handler({ agent, rawInput: ' antigravity/gemini-4-neon' })).kind, 'success')
  assert.equal((await registered.command.handler({ agent, rawInput: ' session on' })).kind, 'success')
  const nudgeCtx = registered.contexts.find(c => c.name === 'consult-advisor-stuck-nudge')
  assert.ok(nudgeCtx)
  assert.equal(nudgeCtx.interpolate, false)
  const onEvent = registered.listeners.find(l => l.ev === 'session/event').fn
  onEvent(session, { type: 'turn/start', data: { turn: 1 } })
  for (let i = 1; i <= 16; i += 1) {
    onEvent(session, callEvent(i, `x${i}`, 'read', { file_path: `x${i}.js` }))
    onEvent(session, resultEvent(i, `x${i}`, 'ok'))
  }
  const context = { agent, modelSelection: { provider: 'workbuddy', model: 'deepseek-v4.1-flash' } }
  assert.equal(nudgeCtx.text(context), '')
  for (const step of [17, 18]) {
    onEvent(session, callEvent(step, `v${step}`, 'pwsh', { command: 'npm test' }))
    onEvent(session, resultEvent(step, `v${step}`, '1 failed'))
    onEvent(session, stepEnd(step))
  }
  assert.ok(nudgeCtx.text(context).includes('consult_advisor'))
})

test('自测通过后未再改动代码时，收尾读取超阈值也不强制打断；再次改写后恢复检测', () => {  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  const config = normalizeConfig({ enabled: true, provider: 'antigravity', model: 'gemini-4-neon' }).config

  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  for (let i = 1; i <= 14; i += 1) {
    tracker.observeEvent(callEvent(i, `w${i}`, 'write', { file_path: `src/f${i}.js`, content: 'x' }))
    tracker.observeEvent(resultEvent(i, `w${i}`, 'ok'))
    tracker.observeEvent(stepEnd(i))
  }
  // 第 15 步自测通过
  tracker.observeEvent(callEvent(15, 't1', 'pwsh', { command: 'node --test', description: 'run tests' }))
  tracker.observeEvent(resultEvent(15, 't1', '# pass 5\n# fail 0'))
  tracker.observeEvent(stepEnd(15))

  // 第 16、17 步只做收尾读取，已跨过 16 工具门槛但仍静默
  tracker.observeEvent(callEvent(16, 'r16', 'read', { file_path: 'README.md' }))
  tracker.observeEvent(resultEvent(16, 'r16', 'ok'))
  tracker.observeEvent(stepEnd(16))
  tracker.observeEvent(callEvent(17, 'r17', 'read', { file_path: 'src/f1.js' }))
  tracker.observeEvent(resultEvent(17, 'r17', 'ok'))
  assert.equal(tracker.evaluate(config), null)

  // 一旦再次改写代码，恢复检测并在达阈值时触发
  tracker.observeEvent(callEvent(18, 'e18', 'edit', { file_path: 'src/f1.js', old_string: 'x', new_string: 'y' }))
  tracker.observeEvent(resultEvent(18, 'e18', 'ok'))
  const stuck = tracker.evaluate(config)
  assert.ok(stuck)
  assert.equal(stuck.reasons.some(r => r.kind === 'tool_calls'), true)
})

// --- B7：成功验证不得被判失败 ---------------------------------------------

function verificationConfig() {
  return normalizeConfig({ enabled: true, provider: 'antigravity', model: 'gemini-4-neon' }).config
}

function runVerification(tracker, step, callId, command, text, isError = false) {
  tracker.observeEvent(callEvent(step, callId, 'pwsh', { command }))
  tracker.observeEvent(resultEvent(step, callId, text, isError))
}

for (const [tool, failure] of [
  ['ops_bash', '[exit code: 1]'],
  ['pwsh', 'ℹ tests 6\nℹ pass 4\nℹ fail 2'],
  ['agy_tool', '# fail 2'],
]) {
  test(`连续验证：${tool} 第二次失败提醒，通过后清除`, () => {
    const tracker = createSessionStuckTracker()
    const input = { command: 'node --test' }
    const args = tool === 'agy_tool' ? { tool: 'pwsh', input } : input
    const verify = (step, text) => {
      tracker.observeEvent(callEvent(step, `v${step}`, tool, args))
      tracker.observeEvent(resultEvent(step, `v${step}`, text))
      return stuckNudge(tracker.evaluate())
    }
    assert.equal(verify(1, failure), '')
    assert.match(verify(2, failure), /Self-tests\/checks failed 2 times/)
    assert.equal(verify(3, 'ℹ pass 6\nℹ fail 0'), '')
  })
}

test('连续验证：后台排队不证明上次失败已解决', () => {
  const tracker = createSessionStuckTracker()
  runVerification(tracker, 1, 'a', 'npm test', '# fail 1')
  runVerification(tracker, 2, 'b', 'npm test', 'still running')
  assert.equal(stuckNudge(tracker.evaluate()), '')
  runVerification(tracker, 3, 'c', 'npm test', '# fail 1')
  assert.match(stuckNudge(tracker.evaluate()), /Self-tests\/checks failed 2 times/)
})

test('连续验证：只读前缀不遮蔽随后实际执行的测试', () => {
  const tracker = createSessionStuckTracker()
  for (const step of [1, 2]) {
    runVerification(tracker, step, `v${step}`, 'git status --short && npm test', '# fail 1')
  }
  assert.match(stuckNudge(tracker.evaluate()), /Self-tests\/checks failed 2 times/)
})

test('连续验证：只检索测试命令不触发失败提醒', () => {
  const tracker = createSessionStuckTracker()
  for (const step of [1, 2]) {
    tracker.observeEvent(callEvent(step, `s${step}`, 'ops_bash', { command: 'rg "npm test" src/' }))
    tracker.observeEvent(resultEvent(step, `s${step}`, '[exit code: 1]'))
  }
  assert.equal(stuckNudge(tracker.evaluate()), '')
})

test('B7 零失败：两次 `12 passed, 0 failed` 不触发 test_failures', () => {
  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  const config = verificationConfig()
  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  runVerification(tracker, 1, 'v1', 'npm test', '12 passed, 0 failed')
  assert.equal(tracker.evaluate(config), null)
  runVerification(tracker, 2, 'v2', 'npm test', '12 passed, 0 failed')
  const stuck = tracker.evaluate(config)
  assert.equal(stuck, null, '成功的验证一次都不该算失败')
})

test('B7 明确终态优先：失败数为 0 即通过，哪怕正文里有 FAIL 字样', () => {
  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  const config = verificationConfig()
  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  runVerification(tracker, 1, 'v1', 'npm test', 'FAIL src/legacy.js (skipped)\nTests: 12 passed, 0 failed, 12 total')
  runVerification(tracker, 2, 'v2', 'npm test', 'Tests: 12 passed, 0 failed, 12 total')
  assert.equal(tracker.evaluate(config), null)
})

test('B7 多种输出：正失败数、失败标记与零失败各自判定正确', () => {
  const cases = [
    { text: '3 failed, 9 passed', failed: true },
    { text: 'Tests: 2 failed, 10 passed', failed: true },
    { text: '0 failing', failed: false },
    { text: '# pass 12\n# fail 0', failed: false },
    { text: '# pass 12\n# fail 2', failed: true },
    { text: 'not ok 3 - bad\n# fail 1', failed: true },
    { text: 'AssertionError: expected 1 to equal 2', failed: true },
    { text: 'all good', failed: false },
  ]
  for (const { text, failed } of cases) {
    const tracker = createSessionStuckTracker({ now: fakeClock().now })
    const config = verificationConfig()
    tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
    runVerification(tracker, 1, 'v1', 'npm test', text)
    runVerification(tracker, 2, 'v2', 'npm test', text)
    const stuck = tracker.evaluate(config)
    assert.equal(stuck !== null && stuck.reasons.some(r => r.kind === 'test_failures'), failed, text)
  }
})

test('B7 失败后同组全过：旧失败被清掉，不再继续触发', () => {
  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  const config = verificationConfig()
  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  runVerification(tracker, 1, 'v1', 'npm test', '2 failed, 10 passed')
  runVerification(tracker, 2, 'v2', 'npm test', '2 failed, 10 passed')
  assert.ok(tracker.evaluate(config)?.reasons.some(r => r.kind === 'test_failures'), '两次失败要触发')
  // 同一个验证器修好之后通过：它的失败集合必须清空。
  runVerification(tracker, 3, 'v3', 'npm test', '12 passed, 0 failed')
  assert.equal(tracker.evaluate(config), null, '通过后旧失败不得残留')
  runVerification(tracker, 4, 'v4', 'npm test', '12 passed, 0 failed')
  assert.equal(tracker.evaluate(config), null, '两次成功验证不触发')
})

test('B7 不同验证器：不相干的脚本通过不能抹掉另一个验证器的失败', () => {
  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  const config = verificationConfig()
  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  runVerification(tracker, 1, 'a1', 'npm test', '2 failed, 10 passed')
  runVerification(tracker, 2, 'a2', 'npm test', '2 failed, 10 passed')
  // 另一个脚本通过：npm test 的失败必须留存。
  runVerification(tracker, 3, 'b1', 'npm run lint', '0 problems')
  const stuck = tracker.evaluate(config)
  assert.ok(stuck?.reasons.some(r => r.kind === 'test_failures'), '别的验证器通过不该清掉 npm test 的失败')
  // 只有 npm test 自己通过才清。
  runVerification(tracker, 4, 'a3', 'npm test', '12 passed, 0 failed')
  assert.equal(tracker.evaluate(config), null)
})

test('B7 只读脚本非零退出不算验证失败；验证命令的非零退出仍然算', () => {
  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  const config = verificationConfig()
  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  for (let i = 1; i <= 3; i += 1) {
    runVerification(tracker, i, `s${i}`, 'rg missing src/', '[exit code: 1]')
  }
  assert.equal(tracker.evaluate(config), null, 'rg 找不到匹配不是自测失败')
  // 验证命令自己非零退出（isError=false）仍然必须算失败。
  runVerification(tracker, 4, 'v1', 'npm test', '[exit code: 1]')
  runVerification(tracker, 5, 'v2', 'npm test', '[exit code: 1]')
  assert.ok(tracker.evaluate(config)?.reasons.some(r => r.kind === 'test_failures'))
})

// --- Shadow S scoring ------------------------------------------------------

test('影子验证结果：只接受实际验证器，明确终态才认可通过', async () => {
  const { isShadowVerifier, verificationOutcome, explicitFailureCount } = await import('../src/stuck-detector.js')
  assert.equal(typeof verificationOutcome, 'function')
  for (const cmd of ['rg "npm test"', 'echo pytest', 'python report.py', 'node -e "console.log(1)"']) {
    assert.equal(isShadowVerifier(cmd), false, cmd)
  }
  for (const cmd of ['npm test', 'node --test tests/q.test.js', 'python -m pytest', 'cargo check']) {
    assert.equal(isShadowVerifier(cmd), true, cmd)
  }
  assert.equal(explicitFailureCount('Tests: 2 failed, 1 passed'), 2)
  assert.equal(explicitFailureCount('ℹ pass 2\nℹ fail 3'), 3)
  assert.equal(verificationOutcome('✖ previous failure\nℹ fail 0'), 'passed')
  assert.equal(verificationOutcome('ℹ fail 0\n[exit code: 1]'), 'failed')
  assert.equal(verificationOutcome(''), 'unknown')
  assert.equal(verificationOutcome('still running'), 'unknown')
  assert.equal(verificationOutcome('# pass 4\n# fail 0'), 'passed')
  assert.equal(verificationOutcome('12 passed in 1.01s'), 'passed')
  assert.equal(verificationOutcome('12 passed, 0 failed\n[exit code: 1]'), 'failed')
  assert.equal(verificationOutcome('12 passed', true), 'failed')
})

function endShadowStep(tracker, step) {
  tracker.observeEvent(stepEnd(step))
  return tracker.shadowSnapshot()
}

test('影子评分公开纯数字快照，重复同一验证器失败给强信号 +4', () => {
  const tracker = createSessionStuckTracker({ now: fakeClock().now })
  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  runVerification(tracker, 1, 'sf1', 'npm test', '2 failed, 10 passed')
  assert.deepEqual(endShadowStep(tracker, 1), { score: 0, peak: 0, weak: 0, strong: 0, steps: 1 })
  runVerification(tracker, 2, 'sf2', 'npm test', '2 failed, 10 passed')
  const snapshot = endShadowStep(tracker, 2)
  assert.deepEqual(snapshot, { score: 4, peak: 4, weak: 0, strong: 1, steps: 2 })
  for (const value of Object.values(snapshot)) assert.equal(typeof value, 'number')
})

test('影子评分弱负荷最多 +1，纯只读研究不会提醒', () => {
  const tracker = createSessionStuckTracker({ now: fakeClock().now })
  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  for (let step = 1; step <= 8; step += 1) {
    tracker.observeEvent(callEvent(step, `read-${step}`, 'read', { file_path: `research/${step}.md` }))
    tracker.observeEvent(resultEvent(step, `read-${step}`, 'source'))
    const snapshot = endShadowStep(tracker, step)
    assert.ok(snapshot.score <= 1)
    assert.equal(snapshot.weak, 0)
    assert.equal(snapshot.strong, 0)
  }
})

test('影子评分负荷合计封顶 1；两个不同错误为 2，叠加负荷只计一次弱提醒', () => {
  const clock = fakeClock()
  const tracker = createSessionStuckTracker({ now: clock.now })
  for (let step = 1; step <= 8; step += 1) {
    clock.advance(30_000)
    for (const id of ['q', 'r']) runVerification(tracker, step, id + step, 'rg "npm test"', '[exit code: 1]', true)
    endShadowStep(tracker, step)
  }
  assert.deepEqual(tracker.shadowSnapshot(), { score: 1, peak: 1, weak: 0, strong: 0, steps: 8 })
  runVerification(tracker, 9, 'first', 'npm test', 'FAIL one\n1 failed')
  endShadowStep(tracker, 9)
  runVerification(tracker, 10, 'other', 'npm test', 'FAIL two\n1 failed')
  assert.deepEqual(endShadowStep(tracker, 10), { score: 3, peak: 3, weak: 1, strong: 0, steps: 10 })
})

test('影子评分：不同工作目录不合并验证器，冷却后新故障可再次弱提醒', () => {
  const tracker = createSessionStuckTracker()
  for (let i = 1; i <= 16; i++) tracker.observeEvent(callEvent(1, `q${i}`, 'grep', { pattern: 'test' }))
  for (let i = 1; i <= 2; ++i) {
    tracker.observeEvent(callEvent(i, `v${i}`, 'pwsh', { command: 'npm test', workdir: `dir${i}` }))
    tracker.observeEvent(resultEvent(i, `v${i}`, 'FAIL first'))
    endShadowStep(tracker, i)
  }
  assert.equal(tracker.shadowSnapshot().weak, 1)
  assert.equal(tracker.shadowSnapshot().strong, 0)
  for (let i = 3; i <= 7; ++i) assert.equal(endShadowStep(tracker, i).weak, 1)
  runVerification(tracker, 8, 'other', 'pytest', 'FAIL other')
  assert.equal(endShadowStep(tracker, 8).weak, 2)
})

test('影子评分：新来源打断盲重试，重复阅读最多加 1，不把检索错误当故障', () => {
  const tracker = createSessionStuckTracker()
  const read = step => {
    tracker.observeEvent(callEvent(step, `r${step}`, 'read', { file_path: 'notes.md' }))
    tracker.observeEvent(resultEvent(step, `r${step}`, 'new evidence'))
    return endShadowStep(tracker, step)
  }
  runVerification(tracker, 1, 'first', 'npm test', '1 failed')
  endShadowStep(tracker, 1)
  read(2)
  runVerification(tracker, 3, 'other', 'npm test', '1 failed')
  assert.equal(endShadowStep(tracker, 3).score, 0)
  for (let i = 4; i <= 11; ++i) read(i)
  assert.deepEqual(tracker.shadowSnapshot(), { score: 1, peak: 1, weak: 0, strong: 0, steps: 11 })
})

test('影子评分：三步同目标修改为中信号，修改后失败集合扩大按强信号计一次', () => {
  const tracker = createSessionStuckTracker()
  runVerification(tracker, 1, 'v1', 'npm test', 'FAIL a\n1 failed')
  endShadowStep(tracker, 1)
  for (let i = 2; i <= 4; ++i) {
    tracker.observeEvent(callEvent(i, `e${i}`, 'edit', { file_path: 'lib.js' }))
    tracker.observeEvent(resultEvent(i, `e${i}`, 'done'))
    endShadowStep(tracker, i)
  }
  assert.equal(tracker.shadowSnapshot().score, 2)
  runVerification(tracker, 5, 'v2', 'npm test', 'FAIL a\nFAIL b\n2 failed')
  assert.equal(endShadowStep(tracker, 5).score, 4)
  runVerification(tracker, 6, 'v3', 'npm test', '12 passed, 0 failed')
  assert.equal(endShadowStep(tracker, 6).score, 0)
  assert.equal(endShadowStep(tracker, 7).score, 0)
})

test('同组失败指纹忽略耗时和顺序；缩减或通过只清自己，并对剩余故障扣 2 分', () => {
  const tracker = createSessionStuckTracker()
  const check = (step, command, text) => {
    runVerification(tracker, step, `test-${step}`, command, text)
    return endShadowStep(tracker, step).score
  }
  assert.equal(check(1, 'npm test', 'FAIL a\nFAIL b\n2 failed in 1s'), 0)
  assert.equal(check(2, 'npm test', 'FAIL b\nFAIL a\n2 failed in 9s'), 4)
  check(3, 'pytest', '1 failed in 1s')
  assert.equal(check(4, 'pytest', '1 failed in 2s'), 8)
  assert.equal(check(5, 'npm test', 'FAIL a\n1 failed'), 2)
  assert.equal(check(6, 'npm test', '0 failed'), 2)
  assert.equal(check(7, 'pytest', '1 failed in 3s'), 4)
  assert.equal(check(8, 'pytest', '4 passed'), 0)
})

test('影子评分成功验证清除同指纹失败并扣除进展分', () => {
  const tracker = createSessionStuckTracker({ now: fakeClock().now })
  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  runVerification(tracker, 1, 'pf1', 'npm test', '1 failed, 11 passed')
  endShadowStep(tracker, 1)
  runVerification(tracker, 2, 'pf2', 'npm test', '1 failed, 11 passed')
  assert.equal(endShadowStep(tracker, 2).score, 4)
  runVerification(tracker, 3, 'pp3', 'npm test', '12 passed, 0 failed')
  const snapshot = endShadowStep(tracker, 3)
  assert.deepEqual(snapshot, { score: 0, peak: 4, weak: 0, strong: 1, steps: 3 })
})

test('影子评分：同一写入失败只按完成步累计，第九步淘汰最早证据，失败会诊不重置', () => {
  const tracker = createSessionStuckTracker()
  for (const step of [1, 2]) {
    tracker.observeEvent({ type: 'step/start', data: { step } })
    for (const id of ['a', 'b']) {
      tracker.observeEvent(callEvent(step, id + step, 'edit', { file_path: 'src/missing.js' }))
      tracker.observeEvent(resultEvent(step, id + step, 'old_string not found', true))
    }
    assert.equal(endShadowStep(tracker, step).score, step === 1 ? 0 : 4)
  }
  tracker.observeEvent(callEvent(3, 'bad', 'consult_advisor', {}))
  tracker.observeEvent(resultEvent(3, 'bad', '[reason=provider_error]'))
  for (let i = 3; i <= 8; i++) assert.equal(endShadowStep(tracker, i).score, 4)
  assert.deepEqual(endShadowStep(tracker, 9), { score: 0, peak: 4, weak: 0, strong: 1, steps: 9 })
})

test('影子 reset 语义：成功会诊与 public reset 清窗口保留轮统计，真实用户消息清空轮统计', () => {
  const tracker = createSessionStuckTracker()
  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })
  runVerification(tracker, 1, 'r1', 'npm test', '1 failed')
  endShadowStep(tracker, 1)
  runVerification(tracker, 2, 'r2', 'npm test', '1 failed')
  assert.equal(endShadowStep(tracker, 2).strong, 1)
  tracker.reset()
  assert.deepEqual(tracker.shadowSnapshot(), { score: 0, peak: 4, weak: 0, strong: 1, steps: 2 })
  runVerification(tracker, 3, 'r3', 'npm test', '1 failed')
  endShadowStep(tracker, 3)
  tracker.observeEvent({ type: 'user/message', data: { source: { kind: 'user' } } })
  assert.deepEqual(tracker.shadowSnapshot(), { score: 0, peak: 0, weak: 0, strong: 0, steps: 0 })
})

test('影子评分五步冷却且每轮最多两次提醒；成功会诊清窗口但保留轮统计', () => {
  const tracker = createSessionStuckTracker({ now: fakeClock().now })
  tracker.observeEvent({ type: 'turn/start', data: { turn: 1 } })

  runVerification(tracker, 1, 'a1', 'npm test', '1 failed, 11 passed')
  endShadowStep(tracker, 1)
  runVerification(tracker, 2, 'a2', 'npm test', '1 failed, 11 passed')
  assert.equal(endShadowStep(tracker, 2).strong, 1)

  // 第二个故障源达到阈值也须等待五个已完成步。第三个故障源过了冷却也受预算约束。
  for (let step = 3; step <= 13; step += 1) {
    runVerification(tracker, step, `b${step}`, step < 9 ? 'npm run lint' : 'npm run check', '1 failed')
    assert.equal(endShadowStep(tracker, step).strong, step < 7 ? 1 : 2)
  }

  tracker.observeEvent(callEvent(14, 'advisor', 'consult_advisor', { phase: 'stuck' }))
  tracker.observeEvent(resultEvent(14, 'advisor', '[advisor — test]\nCheck X.'))
  assert.deepEqual(tracker.shadowSnapshot(), { score: 0, peak: 8, weak: 0, strong: 2, steps: 13 })

  tracker.observeEvent({ type: 'turn/start', data: { turn: 2 } })
  assert.deepEqual(tracker.shadowSnapshot(), { score: 0, peak: 0, weak: 0, strong: 0, steps: 0 })
})
