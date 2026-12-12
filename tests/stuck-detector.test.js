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
  assert.ok(text16.includes('16 tool calls'))

  // 第 17 次仍返回同一个锁存引用/文本，避免 runtimeContext 每步重发
  tracker.observeEvent(callEvent(17, 'c17', 'read', { file_path: 'src/f17.js' }))
  tracker.observeEvent(resultEvent(17, 'c17', 'ok'))
  const stuck17 = tracker.evaluate(config)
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
  assert.ok(stuckNudge(stuck).includes('src/build.js'))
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

test('调用 consult_advisor 与新人工消息重置全部卡住信号；达到轮次上限后停止提醒', () => {
  const runtime = createRuntime()
  const session = { id: 's-reset', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
  const agent = { session }

  const registered = { contexts: [], listeners: [] }
  const ctx = {
    get: () => undefined,
    tools: { register: () => () => {} },
    commands: { register: () => () => {} },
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
  const nudgeCtx = registered.contexts.find(c => c.name === 'consult-advisor-stuck-nudge')
  assert.ok(nudgeCtx)
  assert.equal(nudgeCtx.interpolate, false)
  const onEvent = registered.listeners.find(l => l.ev === 'session/event').fn
  onEvent(session, { type: 'turn/start', data: { turn: 1 } })
  for (let i = 1; i <= 16; i += 1) {
    onEvent(session, callEvent(i, `x${i}`, 'read', { file_path: `x${i}.js` }))
    onEvent(session, resultEvent(i, `x${i}`, 'ok'))
  }
  assert.ok(nudgeCtx.text({ agent, modelSelection: { provider: 'workbuddy', model: 'deepseek-v4.1-flash' } }).includes('consult_advisor'))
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
