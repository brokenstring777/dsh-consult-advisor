import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { requestAdvisor } from '../src/advisor-client.js'
import { createBudgetGuard, estimateTokens } from '../src/budget.js'
import { advisorCardView } from '../src/dsh-go/views.js'
import { createInsights } from '../src/insights.js'
import { normalizeConfig } from '../src/config.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'
import { normalizeUsage } from '../src/usage.js'

const ADVICE = '1. Requirements — fine.\n2. Risks — none.'

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'ca-budget-'))
}

/** 一个可控的闸门：用量、日键、配置都在测试手里。 */
function makeGuard({ config = {}, session = { totalCalls: 0, totalTokens: 0 }, day = { calls: 0, tokens: 0 }, now } = {}) {
  let currentConfig = { ...config }
  let currentSession = { ...session }
  let currentDay = { ...day }
  const guard = createBudgetGuard({
    readConfig: () => currentConfig,
    now: now ?? (() => 1_700_000_000_000),
    dayKey: () => '2026-12-12',
    sessionUsage: () => currentSession,
    dayUsage: () => currentDay,
  })
  return {
    guard,
    setConfig: next => { currentConfig = { ...currentConfig, ...next } },
    setSession: next => { currentSession = { ...currentSession, ...next } },
    setDay: next => { currentDay = { ...currentDay, ...next } },
  }
}

// --- B4：原子预占与幂等结算 -----------------------------------------------

test('B4 上限 1：两个会话同时预占，只有一个拿到最后一席', () => {
  const { guard } = makeGuard({ config: { budgetMaxCallsPerDay: 1 } })
  const first = guard.reserve('s1', { tokens: 10 })
  const second = guard.reserve('s2', { tokens: 10 })
  assert.equal(first.ok, true)
  assert.equal(second.ok, false)
  assert.equal(second.reason, 'daily_call_budget_exceeded')
  assert.equal(second.scope, 'day')
  // 预占期间只读检查也必须看到在途量，否则面板会以为还能发。
  assert.equal(guard.check('s3').allowed, false)
  const snap = guard.snapshot('s3')
  assert.equal(snap.pendingDayCalls, 1)
  assert.equal(snap.exceeded, true)
})

test('B4 并发名额：预占即占位，结算后立刻可再占', () => {
  const { guard } = makeGuard()
  const a = guard.reserve('s1', { tokens: 100 })
  assert.equal(a.ok, true)
  assert.equal(guard.settle(a.id), true)
  // 幂等：同一条预占结算两次只生效一次。
  assert.equal(guard.settle(a.id), false)
  assert.equal(guard.pendingCount(), 0)
  const b = guard.reserve('s1', { tokens: 100 })
  assert.equal(b.ok, true)
})

test('B4 预占的估算额度在结算前挡住越线，结算后按实际用量重新判', () => {
  const { guard, setSession } = makeGuard({ config: { budgetMaxTokensPerSession: 1000 } })
  const a = guard.reserve('s1', { tokens: 900 })
  assert.equal(a.ok, true)
  // 在途 900 + 本次预估 200 >= 1000 → 停发。
  const blocked = guard.reserve('s1', { tokens: 200 })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.reason, 'session_token_budget_exceeded')
  // 记账（实际只用 100）之后结算：额度回来了。
  setSession({ totalTokens: 100 })
  guard.settle(a.id)
  const again = guard.reserve('s1', { tokens: 200 })
  assert.equal(again.ok, true)
})

test('B4 跨日：昨天的在途预占不占今天的额度', () => {
  let day = '2026-12-11'
  const guard = createBudgetGuard({
    readConfig: () => ({ budgetMaxCallsPerDay: 1 }),
    now: () => 1,
    dayKey: () => day,
    sessionUsage: () => ({ totalCalls: 0, totalTokens: 0 }),
    dayUsage: () => ({ calls: 0, tokens: 0 }),
  })
  const yesterday = guard.reserve('s1', { tokens: 10 })
  assert.equal(yesterday.ok, true)
  day = '2026-12-12'
  const today = guard.reserve('s1', { tokens: 10 })
  assert.equal(today.ok, true, '换一天后昨天的预占不该再挡今天')
})

test('B4 配置下调：限额调低后，在途预占与已用量一起按新上限判', () => {
  const { guard, setConfig } = makeGuard({ config: { budgetMaxCallsPerSession: 5 } })
  const a = guard.reserve('s1', { tokens: 10 })
  assert.equal(a.ok, true)
  setConfig({ budgetMaxCallsPerSession: 1 })
  const blocked = guard.reserve('s1', { tokens: 10 })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.reason, 'session_call_budget_exceeded')
  guard.settle(a.id)
})

test('B4 取消释放：结算后并发与额度都归还', () => {
  const runtime = createRuntime()
  const first = runtime.reserveDispatch({ sessionId: 's1', bytes: 300, maxTokens: 100, maxConcurrent: 1 })
  assert.equal(first.ok, true)
  assert.equal(runtime.inFlight, 1)
  const blocked = runtime.reserveDispatch({ sessionId: 's2', bytes: 300, maxTokens: 100, maxConcurrent: 1 })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.reason, 'concurrency_limit')
  // 被取消的调用：结算归还名额，下一次可以再发。
  assert.equal(runtime.settleDispatch(first.handle), true)
  assert.equal(runtime.settleDispatch(first.handle), false, '重复结算不算数')
  assert.equal(runtime.inFlight, 0)
  const next = runtime.reserveDispatch({ sessionId: 's2', bytes: 300, maxTokens: 100, maxConcurrent: 1 })
  assert.equal(next.ok, true)
  assert.equal(runtime.settleDispatches([next.handle]), 1)
})

test('B4 会话隔离：并发名额是 profile 级的，会话额度是会话级的', () => {
  const insights = {
    record: () => 'd-1',
    budget: createBudgetGuard({
      readConfig: () => ({ budgetMaxCallsPerSession: 1 }),
      sessionUsage: () => ({ totalCalls: 0, totalTokens: 0 }),
      dayUsage: () => ({ calls: 0, tokens: 0 }),
    }),
  }
  const runtime = createRuntime({ insights })
  const a = runtime.reserveDispatch({ sessionId: 's1', bytes: 90, maxTokens: 10, maxConcurrent: 5 })
  assert.equal(a.ok, true)
  // 另一个会话不受 s1 的会话额度影响。
  const b = runtime.reserveDispatch({ sessionId: 's2', bytes: 90, maxTokens: 10, maxConcurrent: 5 })
  assert.equal(b.ok, true)
  // 同一个会话再占一次就撞会话上限。
  const c = runtime.reserveDispatch({ sessionId: 's1', bytes: 90, maxTokens: 10, maxConcurrent: 5 })
  assert.equal(c.ok, false)
  assert.equal(c.reason, 'session_call_budget_exceeded')
  assert.equal(runtime.settleDispatches([a.handle, b.handle]), 2)
})

test('B4 未显式 maxTokens：reserveDispatch 按 ceil(输入字节/3)+4096 预占，不按 0', () => {
  const seen = []
  const runtime = createRuntime({ insights: { budget: { reserve: (_sid, info) => { seen.push(info.tokens); return { ok: true, id: 'r-1' } }, settle() {} } } })
  const a = runtime.reserveDispatch({ sessionId: 's1', bytes: 301, maxConcurrent: 4 })
  assert.equal(a.ok, true)
  assert.equal(seen[0], Math.ceil(301 / 3) + 4096, 'ceil(301/3)+4096 = 4197')
  assert.ok(seen[0] >= 4096 && seen[0] !== 0)
  assert.equal(runtime.settleDispatch(a.handle), true)
  const b = runtime.reserveDispatch({ sessionId: 's1', bytes: 300, maxTokens: 100, maxConcurrent: 4 })
  assert.equal(seen[1], 200, '显式 maxTokens 仍按输入估算+显式输出预占')
  runtime.settleDispatch(b.handle)
})

test('B4 三路并发预占：未定义输出上限时每路都真实占额度，并发满后第三路被拦，结算后可续发', () => {
  const seen = []
  const runtime = createRuntime({ insights: { budget: { reserve: (_sid, info) => { seen.push(info.tokens); return { ok: true, id: 'r-' + seen.length } }, settle() {} } } })
  const a = runtime.reserveDispatch({ sessionId: 's-audit', bytes: 900, maxConcurrent: 2 })
  const b = runtime.reserveDispatch({ sessionId: 's-multi', bytes: 1200, maxConcurrent: 2 })
  assert.equal(a.ok, true); assert.equal(b.ok, true)
  assert.deepEqual(seen, [ceil(900 / 3) + 4096, ceil(1200 / 3) + 4096])
  assert.equal(runtime.inFlight, 2)
  const c = runtime.reserveDispatch({ sessionId: 's-tool', bytes: 600, maxConcurrent: 2 })
  assert.equal(c.ok, false)
  assert.equal(c.reason, 'concurrency_limit')
  assert.equal(runtime.settleDispatch(a.handle), true)
  const d = runtime.reserveDispatch({ sessionId: 's-proactive', bytes: 600, maxConcurrent: 2 })
  assert.equal(d.ok, true)
  assert.equal(seen.at(-1), ceil(600 / 3) + 4096)
  assert.equal(runtime.settleDispatches([b.handle, d.handle]), 2)
  assert.equal(runtime.inFlight, 0)
})
function ceil(n) { return Math.ceil(n) }

// --- B4：三通道共用同一把原子闸门 -----------------------------------------

function channelHarness({ config = {}, gate } = {}) {
  const base = normalizeConfig({
    enabled: true,
    pilotPreset: 'pilot',
    provider: 'llm-deepseek',
    model: 'deepseek-v4',
    confirmBeforeSend: false,
    // 日口径只走本进程计数：测试之间不共用一份落盘日志，结果才可判定。
    decisionLogEnabled: false,
    ...config,
  }).config
  let currentConfig = base
  const insights = createInsights({
    readConfig: () => currentConfig,
    sessionUsage: sessionId => runtime.sessionUsageOf(sessionId),
  })
  const runtime = createRuntime({ insights })
  const sent = []
  const eventsOf = sessionId => [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '合并两个有序数组' }], source: { kind: 'user' } } },
    { seq: 3, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: '先分组再合并' }] } } },
    { seq: 4, type: 'tool/call', data: { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{}' } },
    { seq: 5, type: 'tool/result', data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'def merge(a, b): ...' }] } } },
  ]
  const ctx = {
    get: () => undefined,
    observe: session => ({ events: eventsOf(session.id), overflow: false, turn: 1 }),
    userQuestions: { async ask() { return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] } } },
    llm: {
      async prepareCall(route) {
        return {
          config: { ...route },
          async *stream() {
            sent.push(route.model)
            await gate?.()
            yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }
            yield { type: 'text-delta', index: 0, text: ADVICE }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const tool = createTool(ctx, () => currentConfig, runtime, session => ctx.observe(session))
  const run = sessionId => tool.execute({ phase: 'solve' }, {
    agent: { session: { id: sessionId, header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } } },
    callId: `call-${sessionId}`,
    signal: new AbortController().signal,
    parent: undefined,
  })
  return { ctx, runtime, tool, run, sent, setConfig: next => { currentConfig = { ...currentConfig, ...next } } }
}

test('B4 并发上限 1：两个会话同时放行，实际只启动 1 个请求', async () => {
  let release
  const gate = () => new Promise(resolve => { release = resolve })
  const h = channelHarness({ config: { maxConcurrentPerProfile: 1 }, gate })
  const first = h.run('s1')
  // 让第一个真正进入流式派发，再放第二个进来。
  await new Promise(resolve => setTimeout(resolve, 10))
  const second = await h.run('s2')
  release?.()
  const result = await first
  assert.equal(h.sent.length, 1, '上限 1 时最多启动 1 个')
  assert.notEqual(second.status, 'ok', '第二个会话必须被拦下')
  assert.equal(result.status, 'ok')
  assert.equal(h.runtime.inFlight, 0, '派发结束后名额必须归还')
})

test('B4 日次数上限 1：并发再高也只发 1 次', async () => {
  const h = channelHarness({ config: { maxConcurrentPerProfile: 4, budgetMaxCallsPerDay: 1 } })
  const [a, b] = await Promise.all([h.run('s1'), h.run('s2')])
  assert.equal(h.sent.length, 1)
  const blocked = [a, b].find(r => r.status !== 'ok')
  assert.ok(blocked, '必须有一次被预算拦下')
  assert.equal(blocked.reason, 'daily_call_budget_exceeded')
})

test('B4 等待确认不占名额：确认期间另一个会话可以先发', async () => {
  const h = channelHarness({ config: { maxConcurrentPerProfile: 1, confirmBeforeSend: true } })
  // 确认被挂起：第一个会话停在确认窗口里，此时还没占任何名额。
  let asked = 0
  h.ctx.userQuestions.ask = async () => {
    asked += 1
    if (asked === 1) await new Promise(resolve => setTimeout(resolve, 30))
    return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] }
  }
  const first = h.run('s1')
  await new Promise(resolve => setTimeout(resolve, 5))
  assert.equal(h.runtime.inFlight, 0, '确认前不占并发名额')
  const second = await h.run('s2')
  const firstResult = await first
  assert.equal(h.sent.length, 2, '两个会话各自在确认后派发（确认窗口不占名额）')
  assert.equal(second.status, 'ok')
  assert.equal(firstResult.status, 'ok')
})

test('B4 取消释放：流中取消后名额与额度都归还，下一次可以再发', async () => {
  const h = channelHarness({ config: { maxConcurrentPerProfile: 1 } })
  const controller = new AbortController()
  let firstStream = true
  const original = h.ctx.llm.prepareCall
  h.ctx.llm.prepareCall = async route => {
    if (!firstStream) return original(route)
    firstStream = false
    return {
      config: { ...route },
      async *stream() {
        h.sent.push(route.model)
        controller.abort()
        await new Promise(resolve => setTimeout(resolve, 5))
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }
  }
  const cancelled = await h.tool.execute({ phase: 'solve' }, {
    agent: { session: { id: 's1', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } } },
    callId: 'call-cancel',
    signal: controller.signal,
    parent: undefined,
  })
  assert.notEqual(cancelled.status, 'ok')
  assert.equal(h.runtime.inFlight, 0, '取消后名额必须归还')
  const again = await h.run('s2')
  assert.equal(again.status, 'ok', '名额归还后可以再发')
})

// --- B5：四桶用量、未知单列、达到限额即停、面板同源 ------------------------

test('B5 缺 total：按四桶推导，不再只加输入输出', () => {
  const usage = normalizeUsage({ inputTokens: 8, outputTokens: 3 })
  assert.equal(usage.totalTokens, 11)
  assert.equal(usage.billedInputTokens, 8)
  assert.equal(usage.totalFromProvider, false)
})

test('B5 有缓存：缓存两桶计入计费输入与 total', () => {
  const usage = normalizeUsage({ inputTokens: 8, outputTokens: 3, cacheReadTokens: 1000, cacheWriteTokens: 50 })
  assert.equal(usage.billedInputTokens, 1058)
  assert.equal(usage.totalTokens, 1061)
})

test('B5 缺 usage：未知单列，不记 0', () => {
  assert.equal(normalizeUsage(undefined), undefined)
  assert.equal(normalizeUsage({ inputTokens: 0, outputTokens: 0 }), undefined)
  const dir = tempDir()
  try {
    const insights = createInsights({
      readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: join(dir, 'decisions.jsonl') }),
      now: () => 1_700_000_000_000,
      sessionUsage: () => ({ totalCalls: 0, totalTokens: 0 }),
    })
    const runtime = createRuntime({ insights })
    runtime.recordAdvisorCall('s1', { status: 'ok', channel: 'tool', advice: 'x' })
    const record = insights.decisionLog.readAll().find(r => r.kind === 'decision')
    assert.equal(record.usageUnknown, true)
    assert.equal(record.tokens, undefined, '未知用量不该写成 0')
    assert.equal(runtime.statsOf('s1').usageUnknownCalls, 1)
    assert.equal(runtime.statsOf('s1').totalTokens, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('B5 缓存桶进运行时口径：会话统计与预算看到的是四桶合计', () => {
  const runtime = createRuntime({ insights: { record: () => 'd-1' } })
  runtime.recordAdvisorCall('s1', {
    status: 'ok',
    channel: 'tool',
    usage: { inputTokens: 8, outputTokens: 3, cacheReadTokens: 1000, cacheWriteTokens: 50 },
    advice: 'x',
  })
  const stat = runtime.statsOf('s1')
  assert.equal(stat.cacheReadTokens, 1000)
  assert.equal(stat.cacheWriteTokens, 50)
  assert.equal(stat.billedInputTokens, 1058)
  assert.equal(stat.totalTokens, 1061, '只加输入输出会把缓存全丢')
  assert.equal(runtime.sessionUsageOf('s1').totalTokens, 1061, '预算口径必须是同一个数')
})

test('B5 缺 total 的用量同时进会话与日口径（8+3 → 会话 11、日 11）', () => {
  const dir = tempDir()
  try {
    const config = { decisionLogEnabled: true, decisionLogPath: join(dir, 'decisions.jsonl'), budgetMaxTokensPerDay: 15 }
    const insights = createInsights({
      readConfig: () => config,
      now: () => 1_700_000_000_000,
      sessionUsage: sessionId => runtime.sessionUsageOf(sessionId),
    })
    const runtime = createRuntime({ insights })
    runtime.recordAdvisorCall('s1', {
      status: 'ok',
      channel: 'tool',
      usage: { inputTokens: 8, outputTokens: 3 },
      advice: 'x',
    })
    assert.equal(runtime.sessionUsageOf('s1').totalTokens, 11)
    const snap = runtime.budgetSnapshot('s1')
    assert.equal(snap.sessionTokens, 11)
    assert.equal(snap.dayTokens, 11, '日口径必须看到同一笔用量')
    // 已用 11，再发一次预估 4 → 15 达到限额即停。
    const blocked = runtime.budgetCheck('s1', { pendingTokens: 4 })
    assert.equal(blocked.allowed, false)
    assert.equal(blocked.reason, 'daily_token_budget_exceeded')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('B5 恰好等于限额：次数与 token 都停发（>=）', () => {
  const calls = makeGuard({ config: { budgetMaxCallsPerSession: 2 }, session: { totalCalls: 2, totalTokens: 0 } })
  assert.equal(calls.guard.check('s1').allowed, false)
  assert.equal(calls.guard.check('s1').reason, 'session_call_budget_exceeded')

  const tokens = makeGuard({ config: { budgetMaxTokensPerSession: 100 }, session: { totalCalls: 0, totalTokens: 100 } })
  assert.equal(tokens.guard.check('s1').allowed, false)
  assert.equal(tokens.guard.check('s1').reason, 'session_token_budget_exceeded')
  assert.equal(tokens.guard.snapshot('s1').exceeded, true, '面板与闸门同源')
})

test('B5 面板与闸门同源：面板的超限结论等于闸门的放行结论', () => {
  const { guard, setSession } = makeGuard({ config: { budgetMaxTokensPerSession: 100 } })
  setSession({ totalTokens: 40 })
  assert.equal(guard.check('s1').allowed, true)
  assert.equal(guard.snapshot('s1').exceeded, false)
  assert.equal(guard.snapshot('s1').sessionTripped, false, '没用满不该显示熔断')
  setSession({ totalTokens: 100 })
  assert.equal(guard.check('s1').allowed, false)
  assert.equal(guard.snapshot('s1').exceeded, true)
  assert.equal(guard.snapshot('s1').sessionTripped, true, '实际超限必须显示出来')
})

test('B5 跨会话同 turn/step：各会话先折叠再加总，不再互相顶掉', () => {
  const runtime = createRuntime()
  const usageEvent = (turn, step, usage) => ({
    type: 'assistant/message',
    data: { turn, step, usage, message: { role: 'assistant', content: [] } },
  })
  const sessionA = { id: 'A' }
  const sessionB = { id: 'B' }
  runtime.recordSessionEvent(sessionA, usageEvent(1, 1, { inputTokens: 100, outputTokens: 10 }), 100)
  runtime.recordSessionEvent(sessionB, usageEvent(1, 1, { inputTokens: 200, outputTokens: 20 }), 100)
  assert.equal(runtime.statsOf('A').mainTotalTokens, 110)
  assert.equal(runtime.statsOf('B').mainTotalTokens, 220)
  assert.equal(runtime.globalStats().mainTotalTokens, 330, '同号 turn/step 不得跨会话替换')
})

test('B5 重试：同一会话同 (turn, step) 的二次结算替换，retry-started 清槽', () => {
  const runtime = createRuntime()
  const session = { id: 'A' }
  const usageEvent = (type, turn, step, usage) => ({
    type,
    data: { turn, step, usage, message: { role: 'assistant', content: [] } },
  })
  runtime.recordSessionEvent(session, usageEvent('assistant/attempt', 1, 1, { inputTokens: 100, outputTokens: 10 }), 100)
  runtime.recordSessionEvent(session, usageEvent('assistant/message', 1, 1, { inputTokens: 150, outputTokens: 15 }), 100)
  assert.equal(runtime.statsOf('A').mainTotalTokens, 165, '同槽替换而不是叠加')
  runtime.recordSessionEvent(session, { type: 'llm/retry-started', data: { turn: 1, step: 1 } }, 100)
  runtime.recordSessionEvent(session, usageEvent('assistant/attempt', 1, 1, { inputTokens: 150, outputTokens: 15 }), 100)
  assert.equal(runtime.statsOf('A').mainTotalTokens, 330, '重试后重新计入')
})

test('B5 日志开关切换：关掉日志后本进程计数仍然守住每日上限', () => {
  const dir = tempDir()
  try {
    const config = { decisionLogEnabled: true, decisionLogPath: join(dir, 'decisions.jsonl'), budgetMaxCallsPerDay: 2 }
    const insights = createInsights({
      readConfig: () => config,
      now: () => 1_700_000_000_000,
      sessionUsage: sessionId => runtime.sessionUsageOf(sessionId),
    })
    const runtime = createRuntime({ insights })
    runtime.recordAdvisorCall('s1', { status: 'ok', channel: 'tool', usage: { inputTokens: 1, outputTokens: 1 }, advice: 'x' })
    config.decisionLogEnabled = false
    runtime.recordAdvisorCall('s2', { status: 'ok', channel: 'tool', usage: { inputTokens: 1, outputTokens: 1 }, advice: 'y' })
    const blocked = runtime.budgetCheck('s1')
    assert.equal(blocked.allowed, false)
    assert.equal(blocked.reason, 'daily_call_budget_exceeded')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('估算额度：输入按字节/3、输出按上限，结算后由实际用量替换', () => {
  assert.equal(estimateTokens({ bytes: 300, maxTokens: 100 }), 200)
  assert.equal(estimateTokens({}), 0)
  assert.equal(estimateTokens({ bytes: -5, maxTokens: Number.NaN }), 0)
})

test('去图重试异常：confirmRetry 抛错时不泄漏并发预占槽', async () => {
  const runtime = createRuntime()
  const ctx = {
    llm: {
      async prepareCall() {
        const err = new Error('Unsupported image input')
        err.status = 400
        throw err
      },
    },
  }
  await assert.rejects(
    requestAdvisor(ctx, {
      provider: 'primary',
      model: 'm1',
      images: [{ type: 'image' }],
      maxTokens: 100,
      payloadText: 'hello',
      signal: new AbortController().signal,
      confirmRetry: async () => { throw new Error('confirm boom') },
      reserve: info => runtime.reserveDispatch({ sessionId: 's-boom', bytes: info.bytes, maxTokens: info.maxTokens, maxConcurrent: 1 }),
      settleReservation: handle => { runtime.settleDispatch(handle) },
    }),
    /confirm boom/,
  )
  assert.equal(runtime.inFlight, 0, '异常后不得泄漏并发名额')
})

test('runtime.dispose 清空 mainFolders，dsh-go 工具卡按四桶合计且未知用量不显示 0', () => {
  const runtime = createRuntime()
  runtime.recordSessionEvent({ id: 's-dispose' }, {
    type: 'assistant/message',
    data: { turn: 1, step: 1, usage: { inputTokens: 100, outputTokens: 20 }, message: { role: 'assistant', content: [] } },
  }, 100)
  assert.equal(runtime.globalStats().mainTotalTokens, 120)
  runtime.dispose()
  assert.equal(runtime.globalStats().mainTotalTokens, 0, 'dispose 后主模型用量桶必须清空')

  const cardWithCache = advisorCardView({}, {
    status: 'ok',
    advice: '建议内容',
    usage: { inputTokens: 10, outputTokens: 20, cacheReadTokens: 300, cacheWriteTokens: 40 },
  })
  const metricsWithCache = cardWithCache.children.find(c => c.type === 'row')?.children ?? []
  const tokenMetric = metricsWithCache.find(m => m.label === '顾问 tokens')
  assert.equal(tokenMetric?.value, '370', '工具卡总 token 必须包含缓存读写两桶')

  const cardUnknown = advisorCardView({}, {
    status: 'ok',
    advice: '建议内容',
    usage: { inputTokens: 0, outputTokens: 0 },
  })
  const metricsUnknown = cardUnknown.children.find(c => c.type === 'row')?.children ?? []
  assert.equal(metricsUnknown.find(m => m.label === '顾问 tokens'), undefined, '未知用量不显示为 0')
})
