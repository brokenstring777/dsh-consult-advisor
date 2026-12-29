import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'

import { probeAdvisorRoute } from '../src/probe.js'
import { ACTIVITY_STALE_PENDING_MS, createRuntime } from '../src/runtime.js'
import { normalizeConfig } from '../src/config.js'
import { createTool } from '../src/tool.js'
import { createAdvisorAsk } from '../src/advisor-ask.js'
import { createFinalReviewHook } from '../src/final-review.js'
import { renderAdvisorStatus } from '../src/advisor-command.js'
import { CONFIRM_LABEL } from '../src/consent.js'

const ADVICE = '1. Requirements — keep the merge stable.\n2. Risks — check order preservation with a test.'

function quietLogger() {
  return { info() {}, warn() {}, error() {}, debug() {} }
}

function makeProbeCtx({ streamImpl, prepareImpl } = {}) {
  const preparedArgs = []
  const ctx = {
    get: () => undefined,
    logger: quietLogger(),
    llm: {
      async prepareCall(config, signal) {
        preparedArgs.push(config)
        if (typeof prepareImpl === 'function') return prepareImpl(config, signal)
        return {
          config: { ...config },
          stream(input) {
            return streamImpl(input)
          },
        }
      },
    },
  }
  return { ctx, preparedArgs }
}

function toolEvents() {
  return [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '把两个有序数组合并' }], source: { kind: 'user' } } },
    { seq: 3, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: '先分组再合并' }] } } },
    { seq: 4, type: 'tool/call', data: { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{}' } },
    { seq: 5, type: 'tool/result', data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'ok' }] } } },
  ]
}

const TOOL_BASE_CONFIG = normalizeConfig({
  enabled: true,
  pilotPreset: 'pilot',
  provider: 'llm-deepseek',
  model: 'deepseek-v4',
  confirmBeforeSend: true,
}).config

function makeToolHarness({ configPatch = {}, onAsk, prepareImpl, streamImpl } = {}) {
  const runtime = createRuntime()
  const events = toolEvents()
  const sessionId = 'session-tool-rel'
  const session = { id: sessionId, header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
  const agent = { session, model: { current: () => ({ provider: 'local-main', model: 'main-model' }) } }
  const state = { asked: 0, streamed: 0 }
  const ctx = {
    observe: () => ({ events, overflow: false, turn: 1 }),
    get: () => undefined,
    logger: quietLogger(),
    userQuestions: {
      async ask(req) {
        state.asked += 1
        if (typeof onAsk === 'function') return onAsk(req, { runtime, agent, sessionId })
        return { answers: [{ id: req.questions[0].id, selected: ['发送这一次'] }] }
      },
    },
    llm: {
      async prepareCall(config) {
        if (typeof prepareImpl === 'function') return prepareImpl(config)
        return {
          config: { ...config },
          async *stream() {
            state.streamed += 1
            if (typeof streamImpl === 'function') {
              yield* streamImpl()
              return
            }
            yield { type: 'text-delta', index: 0, text: ADVICE }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const config = normalizeConfig({ ...TOOL_BASE_CONFIG, ...configPatch }).config
  const tool = createTool(ctx, config, runtime, () => ({ events, overflow: false, turn: 1 }))
  const run = () => tool.execute({ phase: 'plan' }, { agent, callId: `call-${state.asked + 1}`, signal: new AbortController().signal })
  return { runtime, tool, run, state, sessionId, agent }
}

function makeAskHarness({ configPatch = {}, onAsk, prepareImpl, streamImpl } = {}) {
  const runtime = createRuntime()
  const events = toolEvents()
  const raw = {
    enabled: false,
    provider: 'remote',
    model: 'strong',
    confirmBeforeSend: false,
    decisionLogEnabled: false,
    ...configPatch,
  }
  const state = { asked: 0, streamed: 0 }
  const ctx = {
    get: () => undefined,
    logger: quietLogger(),
    userQuestions: {
      async ask(req) {
        state.asked += 1
        if (typeof onAsk === 'function') return onAsk(req, { runtime, sessionId: 'sess-ask-rel', agent })
        return { answers: [{ id: req.questions[0].id, selected: [CONFIRM_LABEL] }] }
      },
    },
    llm: {
      async prepareCall(config) {
        if (typeof prepareImpl === 'function') return prepareImpl(config)
        return {
          config: { ...config },
          async *stream() {
            state.streamed += 1
            if (typeof streamImpl === 'function') {
              yield* streamImpl()
              return
            }
            yield { type: 'text-delta', index: 0, text: ADVICE }
            yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 40, totalTokens: 140 } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const askOnce = createAdvisorAsk({
    ctx,
    readConfig: () => normalizeConfig(raw).config,
    readConfigProblems: () => normalizeConfig(raw).problems,
    runtime,
    observeTurn: () => ({ events, overflow: false, turn: 1 }),
  })
  const session = { id: 'sess-ask-rel', header: {} }
  const agent = { session, model: { current: () => ({ provider: 'local', model: 'main-model' }) }, inject() {} }
  const run = () => askOnce({ agent, provider: 'remote', model: 'strong', focus: '检查合并逻辑' })
  return { runtime, run, state, sessionId: session.id, agent }
}

const pendingOf = (runtime, sessionId) => runtime.activeRequestStats(sessionId).filter(item => item.outcome === 'pending')

// ---------------------------------------------------------------------------
// 1. probeAdvisorRoute：不再写死 maxTokens: 64；保留小写/连字符机器错误码
// ---------------------------------------------------------------------------

test('probeAdvisorRoute：默认不发送 maxTokens，思考模型 high 档位思考后回 OK 判 ok:true', async () => {
  const { ctx, preparedArgs } = makeProbeCtx({
    async *streamImpl() {
      yield { type: 'block-start', index: 0, blockType: 'reasoning' }
      yield { type: 'reasoning-delta', index: 0, delta: 'Let me think carefully about connectivity.' }
      yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'Let me think carefully about connectivity.' } }
      yield { type: 'block-start', index: 1, blockType: 'text' }
      yield { type: 'text-delta', index: 1, text: 'OK' }
      yield { type: 'block-end', index: 1, block: { type: 'text', text: 'OK' } }
      yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 128, totalTokens: 148 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const res = await probeAdvisorRoute(ctx, { provider: 'custom-gpt', model: 'thinking-model', reasoningEffort: 'high' })
  assert.equal(preparedArgs.length, 1)
  assert.equal(preparedArgs[0].maxTokens, undefined)
  assert.equal('maxTokens' in preparedArgs[0], false, '默认不应向 prepareCall 下发 maxTokens')
  assert.equal(preparedArgs[0].reasoningEffort, 'high')
  assert.equal(res.ok, true)
  assert.equal(res.status, 'ok')
  assert.equal(res.replyPreview, 'OK')
})

test('probeAdvisorRoute：显式合法正整数 maxTokens 原样透传，非法值仍不下发', async () => {
  for (const [maxTokens, expected] of [[512, 512], [0, undefined], [-10, undefined], [64.5, undefined]]) {
    const { ctx, preparedArgs } = makeProbeCtx({
      async *streamImpl() {
        yield { type: 'text-delta', index: 0, text: 'OK' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    const res = await probeAdvisorRoute(ctx, { provider: 'p', model: 'm', maxTokens })
    assert.equal(res.ok, true)
    assert.equal(preparedArgs[0].maxTokens, expected, `maxTokens=${maxTokens} 透传结果不符`)
  }
})

test('probeAdvisorRoute：小写/连字符机器错误码精确保留，自由文本错误码仍丢弃', async () => {
  for (const code of ['invalid_api_key', 'rate_limit_exceeded', 'model-not-found']) {
    const { ctx } = makeProbeCtx({
      prepareImpl: async () => {
        throw Object.assign(new Error('upstream rejected'), { code, status: 429 })
      },
    })
    const res = await probeAdvisorRoute(ctx, { provider: 'p', model: 'm' })
    assert.equal(res.ok, false)
    assert.equal(res.code, code, `机器错误码 ${code} 必须原样保留`)
  }

  const { ctx: streamFailCtx } = makeProbeCtx({
    async *streamImpl() {
      yield { type: 'text-delta', index: 0, text: 'partial' }
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'invalid_api_key', status: 401, message: 'secret detail' } } }
    },
  })
  const streamRes = await probeAdvisorRoute(streamFailCtx, { provider: 'p', model: 'm' })
  assert.equal(streamRes.ok, false)

  const { ctx: freeTextCtx } = makeProbeCtx({
    prepareImpl: async () => {
      throw Object.assign(new Error('upstream rejected'), { code: 'invalid api key: leaked free text' })
    },
  })
  const freeTextRes = await probeAdvisorRoute(freeTextCtx, { provider: 'p', model: 'm' })
  assert.equal(freeTextRes.ok, false)
  assert.equal(freeTextRes.code, undefined, '含空白的自由文本不得作为机器码透出')
})

// ---------------------------------------------------------------------------
// 2. 在途进度句柄防泄漏、僵尸清理与阶段防回跳
// ---------------------------------------------------------------------------

test('tool：等待确认阶段不产生 pending 活动；确认拒绝与正常完成均无残留 pending', async () => {
  let pendingDuringAsk = -1
  const h = makeToolHarness({
    configPatch: { confirmBeforeSend: true },
    onAsk: (req, { runtime, sessionId }) => {
      pendingDuringAsk = pendingOf(runtime, sessionId).length
      return { answers: [{ id: req.questions[0].id, selected: ['不发送'] }] }
    },
  })
  const declined = await h.run()
  assert.equal(declined.status, 'not_confirmed')
  assert.equal(pendingDuringAsk, 0, '确认卡等待期间不得出现 pending 活动')
  assert.equal(h.runtime.activeRequestStats(h.sessionId).length, 0, '拒绝确认后不得留下活动记录')

  const hOk = makeToolHarness({
    configPatch: { confirmBeforeSend: true },
    onAsk: (req, { runtime, sessionId }) => {
      pendingDuringAsk = pendingOf(runtime, sessionId).length
      return { answers: [{ id: req.questions[0].id, selected: ['发送这一次'] }] }
    },
  })
  const ok = await hOk.run()
  assert.equal(ok.status, 'ok')
  assert.equal(pendingDuringAsk, 0)
  assert.equal(pendingOf(hOk.runtime, hOk.sessionId).length, 0)
  const doneRecords = hOk.runtime.activeRequestStats(hOk.sessionId)
  assert.ok(doneRecords.length >= 1, '真实请求应建立过活动记录')
  assert.ok(doneRecords.every(item => item.terminalAt !== undefined && item.outcome !== 'pending'))
})

test('advisor-ask：等待确认阶段不产生 pending 活动；beforeRequest 作废后无残留 pending', async () => {
  let pendingDuringAsk = -1
  const hDecline = makeAskHarness({
    configPatch: { confirmBeforeSend: true },
    onAsk: (req, { runtime, sessionId }) => {
      pendingDuringAsk = pendingOf(runtime, sessionId).length
      return { answers: [{ id: req.questions[0].id, selected: ['不发送'] }] }
    },
  })
  const declined = await hDecline.run()
  assert.equal(declined.kind, 'error')
  assert.equal(pendingDuringAsk, 0, 'ask 确认卡等待期间不得出现 pending 活动')
  assert.equal(hDecline.runtime.activeRequestStats(hDecline.sessionId).length, 0)

  // 确认期间任务版本变化：确认后 guard / prepareDispatch 复核作废，零派发且零 pending 残留。
  const hStale = makeAskHarness({
    configPatch: { confirmBeforeSend: true },
    onAsk: async (req, { runtime, sessionId, agent }) => {
      pendingDuringAsk = pendingOf(runtime, sessionId).length
      const answers = { answers: [{ id: req.questions[0].id, selected: [CONFIRM_LABEL] }] }
      queueMicrotask(() => { runtime.cancelAgent(agent) })
      return answers
    },
  })
  const staleRes = await hStale.run()
  assert.equal(staleRes.kind, 'error')
  assert.equal(pendingDuringAsk, 0)
  assert.equal(hStale.state.streamed, 0, '作废请求不得进入 stream')
  assert.equal(pendingOf(hStale.runtime, hStale.sessionId).length, 0, 'beforeRequest / 作废早退后不得有遗留 pending')
  assert.equal(hStale.runtime.activeRequestStats(hStale.sessionId).length, 0)
})

test('tool / advisor-ask：并发满额与 requestAdvisor 抛错时均无遗留 pending', async () => {
  // 并发满额（确认开启亦不得先开活动）
  const hToolBusy = makeToolHarness({ configPatch: { confirmBeforeSend: false, maxConcurrentPerProfile: 1 } })
  const heldTool = hToolBusy.runtime.beginRequest()
  const busyTool = await hToolBusy.run()
  hToolBusy.runtime.endRequest(heldTool)
  assert.equal(busyTool.status, 'busy')
  assert.equal(hToolBusy.runtime.activeRequestStats(hToolBusy.sessionId).length, 0)

  const hAskBusy = makeAskHarness({ configPatch: { confirmBeforeSend: false, maxConcurrentPerProfile: 1 } })
  const heldAsk = hAskBusy.runtime.beginRequest()
  const busyAsk = await hAskBusy.run()
  hAskBusy.runtime.endRequest(heldAsk)
  assert.equal(busyAsk.kind, 'error')
  assert.equal(hAskBusy.runtime.activeRequestStats(hAskBusy.sessionId).length, 0)

  // requestAdvisor 抛错（prepareCall 返回后的意外异常穿透 requestAdvisor）
  const crashingPrepare = async config => ({
    get config() { throw new Error('unexpected failure after prepareCall') },
    stream() { throw new Error('stream must not be reached') },
  })

  const hToolThrow = makeToolHarness({ configPatch: { confirmBeforeSend: false }, prepareImpl: crashingPrepare })
  const toolErr = await hToolThrow.run()
  assert.equal(toolErr.status, 'unavailable')
  assert.equal(toolErr.reason, 'dispatch_failed')
  assert.equal(toolErr.failureKind, 'unknown')
  assert.ok(typeof toolErr.failureText === 'string' && toolErr.failureText.length > 0)
  assert.ok(!toolErr.failureText.includes('unexpected failure after prepareCall'), 'tool 可见失败文案不得包含原始异常信息')
  assert.equal(pendingOf(hToolThrow.runtime, hToolThrow.sessionId).length, 0, 'tool 在 requestAdvisor 抛错后必须兜底收尾活动')
  assert.ok(hToolThrow.runtime.activeRequestStats(hToolThrow.sessionId).every(item => item.outcome !== 'pending' && item.terminalAt !== undefined))

  const hAskThrow = makeAskHarness({ configPatch: { confirmBeforeSend: false }, prepareImpl: crashingPrepare })
  const askErr = await hAskThrow.run()
  assert.equal(askErr.kind, 'error')
  assert.equal(pendingOf(hAskThrow.runtime, hAskThrow.sessionId).length, 0, 'advisor-ask 在 requestAdvisor 抛错后必须兜底收尾活动')
  assert.ok(hAskThrow.runtime.activeRequestStats(hAskThrow.sessionId).every(item => item.terminalAt !== undefined))
})

test('runtime：超过 15 分钟无事件的僵尸 pending 在 activeRequestStats 读取时自动收尾', () => {
  let clock = 1_000_000
  const runtime = createRuntime({ now: () => clock })
  const zombie = runtime.beginAdvisorActivity({ sessionId: 's-zombie', channel: 'tool', route: 'p/m' })

  clock += ACTIVITY_STALE_PENDING_MS - 1
  assert.equal(pendingOf(runtime, 's-zombie').length, 1, '未满 15 分钟不得提前清理')

  clock += 1 // 恰好 15 分钟
  const keeper = runtime.beginAdvisorActivity({ sessionId: 's-zombie', channel: 'tool', route: 'p/m' })
  keeper.onEvent({ type: 'reasoning-delta', delta: 'still alive' })

  const list = runtime.activeRequestStats('s-zombie')
  const zombieSnap = list.find(item => item.requestId === zombie.requestId)
  assert.ok(zombieSnap, '到期清理后仍保留终态快照供读取')
  assert.equal(zombieSnap.outcome, 'failed')
  assert.equal(zombieSnap.phase, 'closing')
  assert.equal(zombieSnap.terminalAt, clock)
  assert.equal(zombieSnap.activity, 'done')
  assert.deepEqual(pendingOf(runtime, 's-zombie').map(item => item.requestId), [keeper.requestId], '只有活跃请求仍是 pending')
})

test('runtime：reasoning/thinking 块 block-end 不回跳 closing，text 块 block-end 才进入 closing', () => {
  const runtime = createRuntime()
  for (const reasoningType of ['reasoning', 'thinking']) {
    const activity = runtime.beginAdvisorActivity({ sessionId: 's-phase', channel: 'tool', route: 'p/m' })
    const phaseOf = () => activity.snapshot().phase
    activity.onEvent({ type: 'block-start', index: 0, block: { type: reasoningType } })
    assert.equal(phaseOf(), 'thinking')
    activity.onEvent({ type: 'reasoning-delta', index: 0, delta: 'thinking...' })
    assert.equal(phaseOf(), 'thinking')
    activity.onEvent({ type: 'block-end', index: 0, block: { type: reasoningType } })
    assert.equal(phaseOf(), 'thinking', `${reasoningType} block-end 必须保持 thinking 不跳 closing`)

    activity.onEvent({ type: 'block-start', index: 1, block: { type: 'text' } })
    assert.equal(phaseOf(), 'output')
    activity.onEvent({ type: 'text-delta', index: 1, text: 'OK' })
    assert.equal(phaseOf(), 'output')
    activity.onEvent({ type: 'block-end', index: 1, block: { type: 'text' } })
    assert.equal(phaseOf(), 'closing', 'text block-end 进入 closing')
    activity.finish({ status: 'ok' })
  }
})

// ---------------------------------------------------------------------------
// 3. final-review 通知补 session.append 同步重入退避
// ---------------------------------------------------------------------------

function makeFinalReviewFixture({ sessionId, prepareCall, streamImpl, configPatch = {}, humanText = 'Fix the parser and update tests' }) {
  const persisted = []
  let appendAttempts = 0
  const session = {
    id: sessionId,
    header: { delegationDepth: 0, isSeeded: false },
    append(type, message, opts) {
      appendAttempts += 1
      if (appendAttempts === 1) throw new Error('cannot reenter another append')
      persisted.push({ type, message, opts })
    },
  }
  const ctx = {
    get: () => undefined,
    logger: quietLogger(),
    llm: {
      async prepareCall(config) {
        if (typeof prepareCall === 'function') return prepareCall(config)
        return {
          config: { ...config },
          stream() { return streamImpl() },
        }
      },
    },
  }
  const baseConfig = normalizeConfig({
    enabled: true,
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    finalReview: true,
    confirmBeforeSend: false,
  }).config
  const config = { ...baseConfig, ...configPatch }
  const runtime = createRuntime()
  const at = Date.now()
  runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 1 } }, at)
  runtime.recordSessionEvent(session, { seq: 2, type: 'user/message', data: { source: { kind: 'user' }, role: 'user', content: [{ type: 'text', text: humanText }] } }, at)
  runtime.recordSessionEvent(session, { seq: 3, type: 'tool/call', data: { name: 'write', callId: 'c-write' } }, at)
  runtime.recordSessionEvent(session, { seq: 4, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } } }, at)

  const agent = {
    session,
    model: { current: () => ({ provider: 'local-main', model: 'main-model' }) },
    steered: [],
    injected: [],
    steer(m) { this.steered.push(m) },
    inject(m) { this.injected.push(m) },
  }
  const hook = createFinalReviewHook({
    ctx,
    readConfig: () => config,
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    runtime,
  })
  return {
    hook,
    agent,
    persisted,
    getAppendAttempts: () => appendAttempts,
    run: () => hook({ agent, turn: 1, signal: new AbortController().signal }),
  }
}

const flushMicrotasks = () => new Promise(resolve => setTimeout(resolve, 0))

test('final-review：终审失败通知遇 session.append 同步重入时延后重投并落盘', async () => {
  const fx = makeFinalReviewFixture({
    sessionId: 's-fr-fail',
    prepareCall: async () => { throw Object.assign(new Error('Invalid API key'), { code: 'invalid_api_key', status: 401 }) },
  })
  await fx.run()
  await flushMicrotasks()
  assert.equal(fx.getAppendAttempts(), 2, '首次同步抛错后必须在微任务中重投一次')
  assert.equal(fx.persisted.length, 1, '失败通知不得静默丢失')
  assert.equal(fx.persisted[0].type, 'user/message')
  assert.deepEqual(fx.persisted[0].opts, { surfaceOp: 'append' })
  assert.equal(fx.persisted[0].message.source.channel, 'finalReview')
  assert.equal(fx.persisted[0].message.source.outcome, 'failed')
  assert.equal(fx.persisted[0].message.source.form, 'notice')
  assert.equal(fx.agent.steered.length + fx.agent.injected.length, 0, '失败通知不唤醒主模型')
})

test('final-review：残缺零实质建议静默通知遇同步重入时延后重投并落盘', async () => {
  const fx = makeFinalReviewFixture({
    sessionId: 's-fr-partial',
    humanText: 'Fix the parser and update tests '.repeat(40),
    configPatch: { maxConversationBytes: 600 },
    streamImpl: async function* () {
      yield { type: 'text-delta', index: 0, text: '[nit] Rename the heading.' }
      yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  await fx.run()
  await flushMicrotasks()
  assert.equal(fx.getAppendAttempts(), 2, '残缺静默通知首次重入抛错后必须微任务重投')
  assert.equal(fx.persisted.length, 1, '残缺静默通知不得静默丢失')
  assert.equal(fx.persisted[0].message.source.channel, 'finalReview')
  assert.equal(fx.persisted[0].message.source.outcome, 'partial')
  assert.equal(fx.persisted[0].message.source.form, 'notice')
  assert.equal(fx.agent.steered.length + fx.agent.injected.length, 0, '残缺静默通知不唤醒主模型')
})

// ---------------------------------------------------------------------------
// 4. /advisor ask 异常分支补记账
// ---------------------------------------------------------------------------

test('/advisor ask：requestAdvisor 抛错进入 catch 后正确计入失败次数、耗时与失败类别', async () => {
  const h = makeAskHarness({
    configPatch: { confirmBeforeSend: false },
    prepareImpl: async config => ({
      get config() { throw new Error('crash after prepareCall') },
      stream() { throw new Error('unreachable') },
    }),
  })
  const before = h.runtime.statsOf(h.sessionId)
  assert.equal(before?.failedCalls ?? 0, 0)

  const res = await h.run()
  assert.equal(res.kind, 'error')
  const stats = h.runtime.statsOf(h.sessionId)
  assert.ok(stats, '异常后 statsOf 必须存在记录')
  assert.equal(stats.totalCalls, 1)
  assert.equal(stats.failedCalls, 1)
  assert.equal(stats.okCalls, 0)
  assert.equal(typeof stats.totalDurationMs, 'number')
  assert.ok(Number.isFinite(stats.totalDurationMs) && stats.totalDurationMs >= 0)
  assert.equal(stats.lastDurationMs, stats.totalDurationMs)
  assert.equal(stats.lastStatus, 'unavailable')
  assert.equal(stats.buckets.transient_or_failed.count, 1, '异常失败归入失败桶而非拦截桶')
  assert.equal(stats.proactiveCalls, 0)
  assert.equal(pendingOf(h.runtime, h.sessionId).length, 0)
})

// ---------------------------------------------------------------------------
// 5. /advisor diag 统计行括号平衡
// ---------------------------------------------------------------------------

test('/advisor diag：本对话统计行首项闭合且全角括号严格配对，无行尾多余括号', () => {
  const text = renderAdvisorStatus({
    enabled: true,
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    reasoningEffort: 'xhigh',
    maxOutputTokens: 2048,
    maxOutputTokensExplicit: true,
    lastOutputDispatch: { maxOutputTokens: 2048, maxOutputTokensSource: 'explicit_config' },
    stats: {
      totalCalls: 9,
      okCalls: 5,
      failedCalls: 4,
      totalDurationMs: 9900,
      hasUsage: true,
      inputTokens: 1900,
      outputTokens: 600,
      cacheReadTokens: 6000,
      cacheWriteTokens: 800,
      usageUnknownCalls: 6,
      lastStatus: 'ok',
      lastVerdict: 'on_track',
      lastDurationMs: 1000,
      lastActivityAt: 1700000000000,
    },
  }, true, { verbose: true })

  const line = text.split('\n').find(item => item.startsWith('本对话统计：'))
  assert.ok(line, '必须输出本对话统计行')
  assert.ok(line.startsWith('本对话统计：共 9 次（成功 5 / 失败 4）'), line)
  assert.equal(line.includes('失败 4 ·'), false, '首项括号不得在分隔点之后才闭合')

  let depth = 0
  for (const ch of line) {
    if (ch === '（') depth += 1
    else if (ch === '）') {
      depth -= 1
      assert.ok(depth >= 0, `右括号多于左括号：${line}`)
    }
  }
  assert.equal(depth, 0, `全角括号未配对：${line}`)
  assert.equal(line.endsWith('））'), false)
  assert.ok(!line.endsWith('）') || line.endsWith('（3/9 次已上报，6 次未上报）'))
  assert.ok(text.includes('(plugin sends explicit maxTokens;'), '生效设置中的既有诊断片段不得被改动')
})
