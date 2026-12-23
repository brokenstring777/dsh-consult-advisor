import assert from 'node:assert/strict'
import test from 'node:test'
import { requestAdvisor } from '../src/advisor-client.js'
import { prepareDispatch, scopeFingerprint } from '../src/dispatch.js'
import { createInsights } from '../src/insights.js'
import { createRuntime } from '../src/runtime.js'
import { executeMultiBatchReview } from '../src/batch-review.js'
import { planMultiBatchReview } from '../src/chunk-planner.js'
import { buildEvidenceInventory } from '../src/evidence-inventory.js'

function fixture(config = {}, failure = { status: 429, code: 'rate_limit' }) {
  const insights = createInsights({
    readConfig: () => ({ decisionLogEnabled: false, ...config }),
    now: () => 0,
    sessionUsage: id => runtime.sessionUsageOf(id),
  })
  const runtime = createRuntime({ insights })
  const sent = []
  const ctx = { llm: { async prepareCall(config) {
    return { config, async *stream(req) {
      sent.push(req)
      if (sent.length === 1) {
        yield { type: 'usage', usage: { totalTokens: 11 } }
        yield { type: 'finish', reason: { kind: 'error', failure } }
        return
      }
      yield { type: 'text-delta', index: 0, text: 'No concerns.' }
      yield { type: 'usage', usage: { inputTokens: 8, outputTokens: 1, cacheReadTokens: 2 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } }
  } } }
  async function call(extra = {}) {
    const res = await requestAdvisor(ctx, {
      provider: 'openai', model: 'primary', fallbackRoute: 'backup/other',
      payloadText: 'check', signal: new AbortController().signal, maxTokens: 10,
      reserve: args => runtime.reserveDispatch({ sessionId: 's', maxConcurrent: 1, ...args }),
      settleReservation: handle => runtime.settleDispatch(handle), ...extra,
    })
    runtime.recordAdvisorCall('s', { status: res.status, dispatched: res.dispatched, usage: res.usage })
    runtime.settleDispatches(res.reservations)
    assert.equal(insights.budget.pendingCount(), 0)
    return res
  }
  const costs = () => {
    const { sessionCalls, dayCalls, sessionTokens, dayTokens } = runtime.budgetSnapshot('s')
    return [sessionCalls, dayCalls, sessionTokens, dayTokens]
  }
  return { runtime, ctx, call, sent, costs }
}

test('429 不再换路，会话仅派发一次并保留主路由成本', async () => {
  const f = fixture({ budgetMaxCallsPerSession: 1 })
  const res = await f.call()
  assert.equal(f.sent.length, 1)
  assert.equal(res.status, 'unavailable')
  assert.deepEqual(f.costs(), [1, 1, 11, 11])
})

test('去图重试同样受每日上限限制，首发用量保留', async () => {
  const f = fixture({ budgetMaxCallsPerDay: 1 }, { status: 400, message: 'unsupported image' })
  const res = await f.call({ images: [{ type: 'image' }] })
  assert.equal(f.sent.length, 1)
  assert.equal(res.reason, 'daily_call_budget_exceeded')
  assert.deepEqual(f.costs(), [1, 1, 11, 11])
})

test('去图重试确认取消只计主路由，未派发的下一请求计零', async () => {
  const f = fixture({ budgetMaxCallsPerSession: 1 }, { status: 400, message: 'unsupported image' })
  const res = await f.call({ images: [{ type: 'image' }], confirmRetry: async () => ({ status: 'not_confirmed' }) })
  assert.equal(res.status, 'not_confirmed')
  assert.equal(res.totalDispatches, 1)
  assert.equal(res.totalUsage.totalTokens, 11)
  assert.equal(res.dispatched, false)
  const blocked = await f.call({ images: [{ type: 'image' }] })
  assert.equal(blocked.totalDispatches, 0)
  assert.equal(blocked.totalUsage, undefined)
  assert.equal(f.sent.length, 1)
  assert.deepEqual(f.costs(), [1, 1, 11, 11])
})

test('去图成功重试逐次汇总显式总数与含缓存的用量桶，末次仅结算一次', async () => {
  const f = fixture({}, { status: 400, message: 'unsupported image' })
  const res = await f.call({ images: [{ type: 'image' }] })
  assert.equal(res.status, 'ok')
  assert.equal(res.totalDispatches, 2)
  assert.equal(res.totalUsage.totalTokens, 22)
  assert.deepEqual(f.costs(), [2, 2, 22, 22])
})

test('流异常或非正常结束保留此前上报的用量', async () => {
  for (const end of ['throw', 'no_finish', 'tool_call']) {
    const f = fixture()
    f.ctx.llm.prepareCall = async config => ({ config, async *stream() {
      yield { type: 'usage', usage: { totalTokens: 3 } }
      if (end === 'throw') throw new Error('interrupted')
      if (end === 'tool_call') yield { type: 'tool-call-start' }
    } })
    const res = await f.call({ fallbackRoute: '' })
    assert.notEqual(res.status, 'ok')
    assert.deepEqual(f.costs(), [1, 1, 3, 3])
  }
})

test('分块成功仅记物理消耗，不产生建议或逻辑投递', () => {
  const records = []
  const runtime = createRuntime({ insights: {
    record: () => assert.fail('物理尝试不得调用逻辑投递观察器'),
    recordPhysicalAttempt: entry => records.push(entry), recordTurnSummary: entry => records.push(entry),
  } })
  const session = { id: 's' }
  runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 1 } })
  runtime.recordAdvisorCall('s', { status: 'ok', dispatched: true, physicalOnly: true })
  runtime.flushTurnSummary(session)
  assert.equal(records[1].delivered, 0)
  assert.equal(records[1].calls, 0)
  assert.equal(records[1].dispatched, 1)
  assert.notEqual(records[0].outcome, 'advice')
  assert.equal(runtime.sessionUsageOf('s').totalCalls, 1)
  assert.equal(runtime.globalStats().okCalls, 0)
})

async function review(f) {
  const sanitizedMessages = [
    { role: 'user', human: true, content: 'check' },
    { role: 'tool', name: 'write', content: 'a'.repeat(280000) },
  ]
  const opts = {
    sanitizedMessages, inventory: buildEvidenceInventory(sanitizedMessages), effectiveConversationBytes: 120000,
    phase: 'final', advisorMode: 'review', maxOutputTokens: 2048, maxBatches: 6,
  }
  const plan = planMultiBatchReview(opts)
  assert.equal(plan.plannedCalls, 4)
  const parse = text => ({ ok: true, text })
  return executeMultiBatchReview({
    ...opts, plan, dispatchBatch: payloadText => f.call({ payloadText }),
    parseBatchOutput: parse, parseSynthesisOutput: parse,
  })
}

test('三批遇 429 后上限四次，综合拦截记零，汇总对齐四次物理派发', async () => {
  const f = fixture({ budgetMaxCallsPerSession: 4 })
  const result = await review(f)
  assert.equal(result.reason, 'session_call_budget_exceeded')
  assert.equal(f.sent.length, 4)
  assert.equal(result.totalDispatches, 4)
  assert.equal(result.synthesisDispatch.dispatched, false)
  assert.equal(result.batchSummary.totalTokens, 44)
  assert.equal(result.totalPayloadBytes, f.sent.reduce((sum, r) => sum + Buffer.byteLength(r.messages[0].content[0].text), 0))
  assert.deepEqual(f.costs(), [4, 4, 44, 44])
})

test('三批一次换路全部成功，返回五次物理调用与总用量', async () => {
  const f = fixture({ budgetMaxCallsPerDay: 5 })
  const result = await review(f)
  assert.equal(result.status, 'ok')
  assert.equal(result.response.totalDispatches, 5)
  assert.equal(result.response.totalUsage.totalTokens, 55)
  assert.equal(result.batchSummary.totalDispatches, 5)
  assert.equal(result.response.physicalAttempts.length, 5)
  assert.deepEqual(f.costs(), [5, 5, 55, 55])
})

test('自动通道去图重试确认抛错，首发仍归入原通道且没有预占残留', async () => {
  const entries = []
  const runtime = createRuntime({ insights: { recordPhysicalAttempt: e => entries.push(e) } })
  const activity = runtime.beginAdvisorActivity({ channel: 'proactive', sessionId: 's' })
  const { ctx } = fixture({}, { status: 400, message: 'unsupported image' })
  await assert.rejects(requestAdvisor(ctx, {
    provider: 'openai', model: 'primary', images: [{ type: 'image' }], activity,
    payloadText: 'check', signal: new AbortController().signal, maxTokens: 10,
    reserve: args => runtime.reserveDispatch({ sessionId: 's', ...args }),
    settleReservation: handle => runtime.settleDispatch(handle),
    confirmRetry: async () => { throw new Error('ask failed') },
  }), /ask failed/)
  assert.equal(runtime.inFlight, 0)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].channel, 'proactive')
  assert.equal(entries[0].tokens, 11)
})

test('相同字节数切换显式预算会使确认指纹失效', () => {
  const config = { maxConversationBytes: 120000 }
  assert.notEqual(scopeFingerprint({ ...config, maxConversationBytesExplicit: true }),
    scopeFingerprint({ ...config, maxConversationBytesExplicit: false }))
})

async function editedRequest(explicit, needsChunking = false) {
  const editedText = 'abcdef'.repeat(3000)
  let asks = 0
  const ctx = { userQuestions: { async ask() {
    return { answers: [
      { id: 'consult-advisor-send', selected: ['发送这一次'] },
      ...(asks++ ? [] : [{ id: 'consult-advisor-edit', selected: [], custom: editedText }]),
    ] }
  } } }
  const route = { provider: 'openai', model: 'main-reviewer' }
  const outbound = {
    needsChunking, payloadText: 'source', images: [], imagesDropped: 0, inventory: buildEvidenceInventory([{ role: 'user', human: true, content: 'source' }]),
    budgetPlan: { effectiveConversationBytes: 22000 },
  }
  const config = { confirmBeforeSend: true, maxConversationBytes: 12000, maxConversationBytesExplicit: explicit }
  const result = await prepareDispatch(ctx, {
    config, route, outbound, agent: {}, signal: new AbortController().signal,
    readRoute: () => route, readConfig: () => config, rebuild: async () => outbound,
  })
  assert.equal(result.request?.edited, true)
  return result.request
}

test('隐式上限的改稿沿用适配预算，显式上限仍然裁剪', async () => {
  assert.equal((await editedRequest(false)).payloadTruncated, false)
  assert.equal((await editedRequest(true)).payloadTruncated, true)
})

test('改稿对覆盖信息明示未走多批的原因', async () => {
  assert.equal((await editedRequest(false)).coverage.batchSkipReason, undefined)
  const { coverage } = await editedRequest(false, true)
  assert.equal(coverage.batchSkipReason, 'user_edited')
  assert.deepEqual(coverage.gaps, ['user_edited'])
})
