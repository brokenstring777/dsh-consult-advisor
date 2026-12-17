import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import test from 'node:test'

import { apply } from '../index.js'
import { createAuditState } from '../src/advisor-state.js'
import { createAuditHook } from '../src/audit.js'
import { normalizeConfig } from '../src/config.js'
import { createFinalReviewHook } from '../src/final-review.js'
import { createPromptLifecycle } from '../src/prompt-lifecycle.js'
import { createRuntime } from '../src/runtime.js'

/**
 * 模拟 Cordis 0.3 的事件总线语义：
 *   1. `emit(event, ...args)` 跑完全部活跃监听器，把所有同步/异步异常合包为 `AggregateError` 抛出；
 *   2. 活跃分发过程中被注销（`disposed = true`）的尚未执行监听器不再执行。
 */
function createCordis03Bus() {
  /** @type {Map<string, Array<{ fn: Function, active: boolean }>>} */
  const buckets = new Map()

  const on = (event, fn) => {
    if (!buckets.has(event)) buckets.set(event, [])
    const entry = { fn, active: true }
    buckets.get(event).push(entry)
    return () => {
      if (!entry.active) return
      entry.active = false
      const list = buckets.get(event)
      if (!list) return
      const idx = list.indexOf(entry)
      if (idx >= 0) list.splice(idx, 1)
    }
  }

  const emit = async (event, ...args) => {
    const snapshot = [...(buckets.get(event) ?? [])]
    const errors = []
    for (const entry of snapshot) {
      // Cordis 0.3：活跃分发中被注销的监听器不再执行。
      if (!entry.active) continue
      try {
        await entry.fn(...args)
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, `event "${event}" failed with ${errors.length} error(s)`)
    }
  }

  return { on, emit, count: event => (buckets.get(event) ?? []).length }
}

/**
 * 模拟 DSH 0.3 严格同名约束的 `systemPrompt` 服务：
 * 同一 name 未 dispose 前再次注册立即抛错（复现 0.3 同名 context 重注册冲突）。
 */
function createStrictSystemPrompt(options = {}) {
  const activeSections = new Map()
  const activeContexts = new Map()
  let sectionRegisterCalls = 0
  let contextRegisterCalls = 0
  let sectionDisposeCalls = 0
  let contextDisposeCalls = 0
  let failSectionNext = options.failSectionNext === true
  let failContextNext = options.failContextNext === true
  let failSectionDisposeNext = options.failSectionDisposeNext === true

  return {
    api: {
      section(def) {
        sectionRegisterCalls += 1
        if (failSectionNext) {
          failSectionNext = false
          throw new Error(`injected section failure for "${def.name}"`)
        }
        if (activeSections.has(def.name)) {
          throw new Error(`duplicate systemPrompt.section "${def.name}"`)
        }
        activeSections.set(def.name, def)
        let alive = true
        return () => {
          if (!alive) return
          alive = false
          sectionDisposeCalls += 1
          activeSections.delete(def.name)
          if (failSectionDisposeNext) {
            failSectionDisposeNext = false
            throw new Error(`injected section dispose failure for "${def.name}"`)
          }
        }
      },
      context(def) {
        contextRegisterCalls += 1
        if (failContextNext) {
          failContextNext = false
          throw new Error(`injected context failure for "${def.name}"`)
        }
        if (activeContexts.has(def.name)) {
          throw new Error(`duplicate systemPrompt.context "${def.name}"`)
        }
        activeContexts.set(def.name, def)
        let alive = true
        return () => {
          if (!alive) return
          alive = false
          contextDisposeCalls += 1
          activeContexts.delete(def.name)
        }
      },
    },
    setFailSection(flag) { failSectionNext = flag },
    setFailContext(flag) { failContextNext = flag },
    setFailSectionDispose(flag) { failSectionDisposeNext = flag },
    stats() {
      return {
        activeSections: activeSections.size,
        activeContexts: activeContexts.size,
        sectionRegisterCalls,
        contextRegisterCalls,
        sectionDisposeCalls,
        contextDisposeCalls,
      }
    },
  }
}

const AUDIT_OK_REPLY = [
  '### Independent Conclusion',
  'Everything checked.',
  '',
  '### Risk Items',
  '- [R1][low] Minor naming check. Evidence: [E1]',
  '',
  '### Evidence Gaps',
  '- None.',
].join('\n')

function buildTurnFixture({ llmHandler, confirmAnswer = ['发送这一次'], configOverrides = {} } = {}) {
  const runtime = createRuntime()
  const auditState = createAuditState()
  const session = {
    id: 's-ad07',
    header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false },
    notices: [],
    append(type, data) {
      this.notices.push({ type, data })
      return { seq: this.notices.length }
    },
  }
  const agent = {
    id: session.id,
    session,
    injected: [],
    model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) },
    inject(msg) { this.injected.push(msg) },
  }

  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { id: 'u1', role: 'user', content: [{ type: 'text', text: '重构模块 A' }], source: { kind: 'user' } } },
    { seq: 3, type: 'tool/call', data: { turn: 1, step: 1, callId: 'c1', name: 'edit', arguments: '{"file":"a.js"}' } },
    { seq: 4, type: 'tool/result', data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'updated a.js' }] } } },
    { seq: 5, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: '已完成 a.js 修改。' }] } } },
  ]
  for (const ev of events) {
    runtime.recordSessionEvent(session, ev, 200)
  }

  const dispatches = { total: 0, audit: 0, finalReview: 0 }
  const config = normalizeConfig({
    enabled: true,
    pilotPreset: 'pilot',
    provider: 'custom-adv',
    model: 'adv-model',
    finalReview: true,
    confirmBeforeSend: false,
    ...configOverrides,
  }).config

  const ctx = {
    get: () => undefined,
    logger: { info() {}, warn() {}, error() {} },
    userQuestions: {
      async ask({ questions }) {
        return { answers: [{ id: questions[0].id, selected: confirmAnswer }] }
      },
    },
    llm: {
      async prepareCall(reqConfig) {
        return {
          config: { ...reqConfig },
          async *stream(input) {
            const text = input?.messages?.[0]?.content?.[0]?.text ?? ''
            const isAudit = text.includes('AUDIT') || text.includes('Evidence:') || text.includes('Independent Conclusion') || text.includes('[E1')
            dispatches.total += 1
            if (isAudit) dispatches.audit += 1
            else dispatches.finalReview += 1
            if (typeof llmHandler === 'function') {
              yield* llmHandler({ isAudit, input, reqConfig })
              return
            }
            yield { type: 'text-delta', index: 0, text: isAudit ? AUDIT_OK_REPLY : '1. Found issue X.' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }

  const armTurn = () => {
    auditState.mark(session.id, 60_000)
    auditState.onHumanMessage(session.id, 'u1')
  }

  return {
    ctx,
    runtime,
    auditState,
    session,
    agent,
    config,
    dispatches,
    armTurn,
    routeOf: () => ({ enabled: config.enabled, provider: config.provider, model: config.model }),
  }
}

// =============================================================================
// AD-07: Cordis 0.3 事件派发语义（全量执行 + AggregateError + 动态注销）与复核互斥
// =============================================================================

test('AD-07：audit 认领后，普通终审监听器被调度但业务派发严格为 0（同步异常 / 异步失败 / 取消）', async () => {
  // 1) 同步异常：claim 后 readConfig 抛同步错 → audit 单一终态 advisor_failed，普通终审调度 1 次、派发 0 次
  {
    const fx = buildTurnFixture()
    fx.armTurn()
    const bus = createCordis03Bus()
    const scheduled = { audit: 0, finalReview: 0 }

    const auditHook = createAuditHook({
      ctx: fx.ctx,
      readConfig: () => { throw new Error('sync config failure') },
      routeOf: fx.routeOf,
      runtime: fx.runtime,
      auditState: fx.auditState,
    })
    const finalReviewHook = createFinalReviewHook({
      ctx: fx.ctx,
      readConfig: () => fx.config,
      routeOf: fx.routeOf,
      runtime: fx.runtime,
      auditBlocks: (sid, turn, payload) => fx.auditState.blocksOrdinaryReview(sid, turn, payload),
    })

    bus.on('agent/turn-stopping', async payload => { scheduled.audit += 1; await auditHook(payload) })
    bus.on('agent/turn-stopping', async payload => { scheduled.finalReview += 1; await finalReviewHook(payload) })

    // 刻意传 turn: undefined 覆盖无 turn 编号场景的同 payload 互斥
    const payload = { agent: fx.agent, turn: undefined, signal: new AbortController().signal }
    await bus.emit('agent/turn-stopping', payload)

    assert.equal(scheduled.audit, 1)
    assert.equal(scheduled.finalReview, 1, '监听器调度应跑完')
    assert.equal(fx.dispatches.finalReview, 0, 'audit 认领并同步异常后，普通终审业务派发必须严格为 0')
    assert.equal(fx.auditState.statusOf(fx.session.id).terminal, 'advisor_failed')
    assert.equal(fx.session.notices.length, 1, '单回合只产生 1 条终态通知，无双重终态')
  }

  // 2) 异步失败：audit 的 LLM 派发异步 reject → 单一终态，普通终审业务派发严格为 0
  {
    const fx = buildTurnFixture({
      llmHandler: async function* ({ isAudit }) {
        if (isAudit) throw new Error('upstream 502 async fail')
        yield { type: 'text-delta', index: 0, text: '1. Should not run.' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    fx.armTurn()
    const bus = createCordis03Bus()
    const scheduled = { audit: 0, finalReview: 0 }

    const auditHook = createAuditHook({
      ctx: fx.ctx,
      readConfig: () => fx.config,
      routeOf: fx.routeOf,
      runtime: fx.runtime,
      auditState: fx.auditState,
    })
    const finalReviewHook = createFinalReviewHook({
      ctx: fx.ctx,
      readConfig: () => fx.config,
      routeOf: fx.routeOf,
      runtime: fx.runtime,
      auditBlocks: (sid, turn, payload) => fx.auditState.blocksOrdinaryReview(sid, turn, payload),
    })

    bus.on('agent/turn-stopping', async payload => { scheduled.audit += 1; await auditHook(payload) })
    bus.on('agent/turn-stopping', async payload => { scheduled.finalReview += 1; await finalReviewHook(payload) })

    await bus.emit('agent/turn-stopping', { agent: fx.agent, turn: 1, signal: new AbortController().signal })

    assert.equal(scheduled.audit, 1)
    assert.equal(scheduled.finalReview, 1)
    assert.equal(fx.dispatches.audit, 1)
    assert.equal(fx.dispatches.finalReview, 0, 'audit 异步失败后普通终审业务派发必须为 0')
    assert.equal(fx.auditState.statusOf(fx.session.id).terminal, 'advisor_failed')
    assert.equal(fx.session.notices.length, 1)
  }

  // 3) 取消路径（signal.aborted，含 turn: undefined）→ audit 结案 cancelled，普通终审业务派发为 0，且不永久锁死下轮
  {
    const fx = buildTurnFixture()
    fx.armTurn()
    const bus = createCordis03Bus()
    const scheduled = { audit: 0, finalReview: 0 }

    const auditHook = createAuditHook({
      ctx: fx.ctx,
      readConfig: () => fx.config,
      routeOf: fx.routeOf,
      runtime: fx.runtime,
      auditState: fx.auditState,
    })
    const finalReviewHook = createFinalReviewHook({
      ctx: fx.ctx,
      readConfig: () => fx.config,
      routeOf: fx.routeOf,
      runtime: fx.runtime,
      auditBlocks: (sid, turn, payload) => fx.auditState.blocksOrdinaryReview(sid, turn, payload),
    })

    bus.on('agent/turn-stopping', async payload => { scheduled.audit += 1; await auditHook(payload) })
    bus.on('agent/turn-stopping', async payload => { scheduled.finalReview += 1; await finalReviewHook(payload) })

    const ac = new AbortController()
    ac.abort()
    await bus.emit('agent/turn-stopping', { agent: fx.agent, turn: undefined, signal: ac.signal })

    assert.equal(scheduled.audit, 1)
    assert.equal(scheduled.finalReview, 1)
    assert.equal(fx.dispatches.audit, 0)
    assert.equal(fx.dispatches.finalReview, 0, 'audit 取消路径下普通终审业务派发必须为 0')
    assert.equal(fx.auditState.statusOf(fx.session.id).terminal, 'cancelled')

    // 下一轮（新 payload、无新 audit 标记、未取消）普通终审恢复正常派发
    await bus.emit('agent/turn-stopping', { agent: fx.agent, turn: undefined, signal: new AbortController().signal })
    assert.equal(fx.dispatches.finalReview, 1, '新回合新 payload 不得被上一轮匿名 turn 永久屏蔽')
  }
})

test('AD-07：认领结果未知（claim 抛错 / auditBlocks 抛错 / 返回非 false）与 0.3 AggregateError 均不误放行普通终审', async () => {
  // 1) auditState.claim 抛同步异常（认领结果未知）→ 兜底锁死，普通终审业务派发严格为 0
  {
    const fx = buildTurnFixture()
    const bus = createCordis03Bus()
    const scheduled = { audit: 0, finalReview: 0 }
    const uncertainPayloads = new WeakSet()

    const brokenAuditState = {
      claim() { throw new Error('state store corrupted') },
      blocksOrdinaryReview: () => false,
    }
    const auditHook = createAuditHook({
      ctx: fx.ctx,
      readConfig: () => fx.config,
      routeOf: fx.routeOf,
      runtime: fx.runtime,
      auditState: brokenAuditState,
      onClaimUncertain: (_sid, _turn, payload) => {
        if (payload && typeof payload === 'object') uncertainPayloads.add(payload)
      },
    })
    const finalReviewHook = createFinalReviewHook({
      ctx: fx.ctx,
      readConfig: () => fx.config,
      routeOf: fx.routeOf,
      runtime: fx.runtime,
      auditBlocks: (sid, turn, payload) => (
        uncertainPayloads.has(payload) || brokenAuditState.blocksOrdinaryReview(sid, turn, payload)
      ),
    })

    bus.on('agent/turn-stopping', async payload => { scheduled.audit += 1; await auditHook(payload) })
    bus.on('agent/turn-stopping', async payload => { scheduled.finalReview += 1; await finalReviewHook(payload) })

    await bus.emit('agent/turn-stopping', { agent: fx.agent, turn: 1, signal: new AbortController().signal })
    assert.equal(scheduled.audit, 1)
    assert.equal(scheduled.finalReview, 1)
    assert.equal(fx.dispatches.finalReview, 0, 'claim 抛错认领结果未知时普通终审必须让位')
  }

  // 2) auditBlocks 自身抛错或返回 undefined（认领结果未知）→ createFinalReviewHook 自身 fail-closed
  for (const [label, badAuditBlocks] of [
    ['auditBlocks 抛异常', () => { throw new Error('query failed') }],
    ['auditBlocks 返回 undefined', () => undefined],
  ]) {
    const fx = buildTurnFixture()
    const finalReviewHook = createFinalReviewHook({
      ctx: fx.ctx,
      readConfig: () => fx.config,
      routeOf: fx.routeOf,
      runtime: fx.runtime,
      auditBlocks: badAuditBlocks,
    })
    await finalReviewHook({ agent: fx.agent, turn: 1, signal: new AbortController().signal })
    assert.equal(fx.dispatches.finalReview, 0, `${label} 时普通终审业务派发必须为 0`)
  }

  // 3) 模拟 Cordis 0.3 emit 抛 AggregateError：audit 侧监听器抛出未捕获同步/异步错，
  //    Cordis 0.3 仍继续调度 final-review 并合包 AggregateError，但 final-review 业务派发必须为 0
  {
    const fx = buildTurnFixture()
    fx.armTurn()
    const bus = createCordis03Bus()
    const scheduled = { audit: 0, crashingListener: 0, finalReview: 0 }

    const auditHook = createAuditHook({
      ctx: fx.ctx,
      readConfig: () => fx.config,
      routeOf: fx.routeOf,
      runtime: fx.runtime,
      auditState: fx.auditState,
    })
    const finalReviewHook = createFinalReviewHook({
      ctx: fx.ctx,
      readConfig: () => fx.config,
      routeOf: fx.routeOf,
      runtime: fx.runtime,
      auditBlocks: (sid, turn, payload) => fx.auditState.blocksOrdinaryReview(sid, turn, payload),
    })

    bus.on('agent/turn-stopping', async payload => {
      scheduled.audit += 1
      await auditHook(payload)
      throw new Error('post-audit listener failure')
    })
    bus.on('agent/turn-stopping', () => {
      scheduled.crashingListener += 1
      throw new Error('sync peer listener failure')
    })
    bus.on('agent/turn-stopping', async payload => {
      scheduled.finalReview += 1
      await finalReviewHook(payload)
    })

    let caught
    try {
      await bus.emit('agent/turn-stopping', { agent: fx.agent, turn: 1, signal: new AbortController().signal })
    } catch (error) {
      caught = error
    }
    assert.ok(caught instanceof AggregateError, '0.3 emit 必须合包所有监听器错误为 AggregateError')
    assert.equal(caught.errors.length, 2)
    assert.equal(scheduled.audit, 1)
    assert.equal(scheduled.crashingListener, 1)
    assert.equal(scheduled.finalReview, 1, '即使前面监听器抛错，0.3 emit 仍会调度普通终审监听器')
    assert.equal(fx.dispatches.audit, 1)
    assert.equal(fx.dispatches.finalReview, 0, 'AggregateError 场景下普通终审业务派发严格为 0')
  }
})

test('AD-07：Cordis 0.3 活跃分发中注销监听器不再执行，且 apply() 端到端互斥成立', async () => {
  // 1) 活跃分发中动态注销普通终审监听器 → 本次分发调度次数与业务派发次数均为 0
  {
    const fx = buildTurnFixture()
    const bus = createCordis03Bus()
    const scheduled = { first: 0, finalReview: 0 }
    let disposeFinal = () => {}

    bus.on('agent/turn-stopping', () => {
      scheduled.first += 1
      disposeFinal()
    })
    const finalReviewHook = createFinalReviewHook({
      ctx: fx.ctx,
      readConfig: () => fx.config,
      routeOf: fx.routeOf,
      runtime: fx.runtime,
    })
    disposeFinal = bus.on('agent/turn-stopping', async payload => {
      scheduled.finalReview += 1
      await finalReviewHook(payload)
    })

    await bus.emit('agent/turn-stopping', { agent: fx.agent, turn: 1, signal: new AbortController().signal })
    assert.equal(scheduled.first, 1)
    assert.equal(scheduled.finalReview, 0, '活跃分发中被注销的监听器不得再执行')
    assert.equal(fx.dispatches.finalReview, 0)
  }

  // 2) 通过 apply() 端到端接入 Cordis 0.3 总线：/advisor audit 标记 → 人工消息落盘 → turn-stopping
  {
    const bus = createCordis03Bus()
    const prompt = createStrictSystemPrompt()
    const commands = []
    const dispatches = { audit: 0, finalReview: 0 }
    const session = {
      id: 's-e2e-ad07',
      header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false },
      notices: [],
      append(type, data) { this.notices.push({ type, data }); return { seq: this.notices.length } },
    }
    const agent = {
      id: session.id,
      session,
      injected: [],
      model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) },
      inject(msg) { this.injected.push(msg) },
    }
    const ctx = {
      agents: { list: () => [agent], get: id => (id === session.id ? agent : undefined) },
      tools: { include: () => () => {} },
      commands: { register(def) { commands.push(def); return () => {} } },
      systemPrompt: prompt.api,
      userQuestions: {
        async ask({ questions }) {
          return { answers: [{ id: questions[0].id, selected: ['发送这一次'] }] }
        },
      },
      llm: {
        async prepareCall(cfg) {
          return {
            config: { ...cfg },
            async *stream(input) {
              const text = input?.messages?.[0]?.content?.[0]?.text ?? ''
              const isAudit = text.includes('Independent Conclusion') || text.includes('[E1')
              if (isAudit) dispatches.audit += 1
              else dispatches.finalReview += 1
              yield { type: 'text-delta', index: 0, text: isAudit ? AUDIT_OK_REPLY : '1. Final review.' }
              yield { type: 'finish', reason: { kind: 'stop' } }
            },
          }
        },
      },
      get: () => undefined,
      on: bus.on,
      logger: { info() {}, warn() {}, error() {} },
    }

    const dispose = apply(ctx, {
      enabled: true,
      pilotPreset: 'pilot',
      provider: 'custom-adv',
      model: 'adv-model',
      finalReview: true,
      confirmBeforeSend: false,
    })
    try {
      const cmd = commands.find(c => c.name === 'advisor')
      const markRes = await cmd.handler({ agent, rawInput: 'audit' })
      assert.equal(markRes.kind, 'success')

      await bus.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
      await bus.emit('session/event', session, {
        type: 'user/message',
        data: { id: 'm-e2e-1', role: 'user', content: [{ type: 'text', text: '重构模块 B' }], source: { kind: 'user' } },
      })
      await bus.emit('session/event', session, {
        type: 'tool/call',
        data: { turn: 1, step: 1, callId: 'tc1', name: 'edit', arguments: '{}' },
      })
      await bus.emit('session/event', session, {
        type: 'tool/result',
        data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'tc1' }, content: [{ type: 'text', text: 'ok' }] } },
      })
      await bus.emit('session/event', session, {
        type: 'assistant/message',
        data: { message: { role: 'assistant', content: [{ type: 'text', text: '已完成。' }] } },
      })

      await bus.emit('agent/turn-stopping', { agent, turn: 1, signal: new AbortController().signal })
      assert.equal(dispatches.audit, 1)
      assert.equal(dispatches.finalReview, 0, '端到端 apply() 下 audit 认领回合普通终审业务派发严格为 0')
    } finally {
      dispose()
    }
  }
})

// =============================================================================
// AD-08: syncPrompt() 独立生命周期、幂等防重注册、部分失败反向清理与兜底
// =============================================================================

test('AD-08：全局/会话开关往返 10 次与热更新下，严格同名 systemPrompt 零重注册异常、零重复、零残留', async () => {
  const bus = createCordis03Bus()
  const prompt = createStrictSystemPrompt()
  const commands = []
  const state = {
    enabled: false,
    provider: 'antigravity',
    model: 'gemini-4-hydrogen-medium',
    route: 'antigravity/gemini-4-hydrogen-medium',
    strategy: 'breakthrough',
  }
  const ref = key => ({ get: () => state[key] })
  const session = { id: 's-prompt-10', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
  const agent = { id: session.id, session, model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) } }

  const settings = {
    invalidate() {},
    async update(_ns, patch) {
      Object.assign(state, patch)
      await bus.emit('loader/volatile-update', Object.keys(patch).map(k => [k]))
    },
  }

  const ctx = {
    agents: { list: () => [agent], get: id => (id === session.id ? agent : undefined) },
    tools: { include: () => () => {} },
    commands: { register(def) { commands.push(def); return () => {} } },
    systemPrompt: prompt.api,
    get: name => (name === 'settings' ? settings : undefined),
    on: bus.on,
    logger: { info() {}, warn() {}, error() {} },
  }

  const dispose = apply(ctx, {
    enabled: ref('enabled'),
    pilotPreset: 'pilot',
    provider: ref('provider'),
    model: ref('model'),
    route: ref('route'),
    strategy: ref('strategy'),
    routeTransport: 'cli',
  })

  try {
    assert.equal(prompt.stats().activeSections, 0)
    assert.equal(prompt.stats().activeContexts, 0)

    const cmd = commands.find(c => c.name === 'advisor')
    assert.ok(cmd)

    // 1) 全局开关往返 10 次（含 loader/volatile-update 与 /advisor on/off 交替）
    for (let i = 0; i < 10; i += 1) {
      if (i % 2 === 0) {
        state.enabled = true
        await bus.emit('loader/volatile-update', [['enabled']])
      } else {
        const onRes = await cmd.handler({ agent, rawInput: 'on' })
        assert.equal(onRes.kind, 'success')
      }
      assert.equal(prompt.stats().activeSections, 1, `第 ${i + 1} 轮开启后 section 应恰为 1`)
      assert.equal(prompt.stats().activeContexts, 1, `第 ${i + 1} 轮开启后 context 应恰为 1`)

      // 同状态下重复热更新事件必须严格幂等（不触发同名重注册抛错）
      await bus.emit('loader/volatile-update', [['strategy']])
      await bus.emit('app-boot/config-reload')
      assert.equal(prompt.stats().activeSections, 1)
      assert.equal(prompt.stats().activeContexts, 1)

      if (i % 2 === 0) {
        state.enabled = false
        await bus.emit('loader/volatile-update', [['enabled']])
      } else {
        const offRes = await cmd.handler({ agent, rawInput: 'off' })
        assert.equal(offRes.kind, 'success')
      }
      assert.equal(prompt.stats().activeSections, 0, `第 ${i + 1} 轮关闭后 section 应清零`)
      assert.equal(prompt.stats().activeContexts, 0, `第 ${i + 1} 轮关闭后 context 应清零`)
    }

    // 2) 会话覆盖往返 10 次（/advisor <provider>/<model> ↔ /advisor reset）
    state.enabled = true
    await bus.emit('loader/volatile-update', [['enabled']])
    const regsBeforeSessionLoop = {
      sec: prompt.stats().sectionRegisterCalls,
      ctx: prompt.stats().contextRegisterCalls,
    }
    for (let i = 0; i < 10; i += 1) {
      const setRes = await cmd.handler({ agent, rawInput: `custom-p/model-${i}` })
      assert.equal(setRes.kind, 'success')
      const resetRes = await cmd.handler({ agent, rawInput: 'reset' })
      assert.equal(resetRes.kind, 'success')
      assert.equal(prompt.stats().activeSections, 1)
      assert.equal(prompt.stats().activeContexts, 1)
    }
    assert.equal(prompt.stats().sectionRegisterCalls, regsBeforeSessionLoop.sec, '会话覆盖往返不得重复注册 section')
    assert.equal(prompt.stats().contextRegisterCalls, regsBeforeSessionLoop.ctx, '会话覆盖往返不得重复注册 context')
  } finally {
    dispose()
  }

  // 卸载后彻底清零且可无冲突热重载
  assert.equal(prompt.stats().activeSections, 0)
  assert.equal(prompt.stats().activeContexts, 0)

  const disposeReload = apply(ctx, {
    enabled: ref('enabled'),
    pilotPreset: 'pilot',
    provider: ref('provider'),
    model: ref('model'),
    route: ref('route'),
    strategy: ref('strategy'),
    routeTransport: 'cli',
  })
  assert.equal(prompt.stats().activeSections, 1, '热重载后 section 应恰为 1')
  assert.equal(prompt.stats().activeContexts, 1, '热重载后 context 应恰为 1')
  disposeReload()
  assert.equal(prompt.stats().activeSections, 0)
  assert.equal(prompt.stats().activeContexts, 0)
})

test('AD-08：单侧注入抛错（context 失败 / section 失败 / dispose 失败）均反向清理、无残留、无 AggregateError', async () => {
  // 1) section 成功但 context 抛错 → 反向清理 section，无残留，不冒泡到 loader/volatile-update
  {
    const bus = createCordis03Bus()
    const prompt = createStrictSystemPrompt({ failContextNext: true })
    const warnings = []
    const state = { enabled: false, provider: 'antigravity', model: 'gemini-4-hydrogen-medium' }
    const ctx = {
      agents: { list: () => [], get: () => undefined },
      tools: { include: () => () => {} },
      commands: { register: () => () => {} },
      systemPrompt: prompt.api,
      get: () => undefined,
      on: bus.on,
      logger: { info() {}, warn(...args) { warnings.push(args) }, error(...args) { warnings.push(args) } },
    }
    const dispose = apply(ctx, {
      enabled: { get: () => state.enabled },
      provider: { get: () => state.provider },
      model: { get: () => state.model },
      routeTransport: 'cli',
    })
    try {
      state.enabled = true
      // 不得抛 AggregateError
      await bus.emit('loader/volatile-update', [['enabled']])
      assert.equal(prompt.stats().activeSections, 0, 'context 注入失败必须反向清理刚注册的 section，零残留')
      assert.equal(prompt.stats().activeContexts, 0)
      assert.equal(prompt.stats().sectionDisposeCalls, 1, '反向清理必须真实调用 section disposer')
      assert.ok(warnings.length >= 1)

      // 故障恢复后再次刷新 → 两条同时干净注册，无重复、无冲突
      await bus.emit('loader/volatile-update', [['enabled']])
      assert.equal(prompt.stats().activeSections, 1)
      assert.equal(prompt.stats().activeContexts, 1)
    } finally {
      dispose()
    }
    assert.equal(prompt.stats().activeSections, 0)
    assert.equal(prompt.stats().activeContexts, 0)
  }

  // 2) section 抛错 → 不注册孤立 context，无残留，故障恢复后正常注册
  {
    const prompt = createStrictSystemPrompt({ failSectionNext: true })
    const warnings = []
    let wanted = true
    const lifecycle = createPromptLifecycle({
      ctx: { systemPrompt: prompt.api, logger: { warn(...args) { warnings.push(args) } } },
      isWanted: () => wanted,
      buildSection: () => ({ name: 'consult-advisor', order: 10300, text: () => 'sec' }),
      buildContext: () => ({ name: 'consult-advisor-stuck-nudge', order: 10300, interpolate: false, text: () => 'ctx' }),
    })

    assert.equal(lifecycle.sync(), false)
    assert.equal(prompt.stats().activeSections, 0)
    assert.equal(prompt.stats().activeContexts, 0)
    assert.equal(prompt.stats().contextRegisterCalls, 0, 'section 失败时不得继续挂载孤立 context')
    assert.deepEqual(lifecycle.state(), { disposed: false, sectionActive: false, contextActive: false })

    // 恢复正常后重试成功
    assert.equal(lifecycle.sync(), true)
    assert.equal(prompt.stats().activeSections, 1)
    assert.equal(prompt.stats().activeContexts, 1)

    // 3) 释放时 section disposer 抛错 → 仍必须把 context 安全注销，且保留诚实残留态（不误报 inactive），
    //    后续失败解除后再调 sync(false) 可重放 disposer 真正清零并恢复开启。
    prompt.setFailSectionDispose(true)
    wanted = false
    assert.equal(lifecycle.sync(), false)
    assert.equal(prompt.stats().activeContexts, 0, 'section 注销抛错不得阻断 context 注销')
    assert.deepEqual(lifecycle.state(), { disposed: false, sectionActive: true, contextActive: false, orphaned: true })

    // 故障解除后重试关闭：重放保留的 section disposer 彻底清零
    prompt.setFailSectionDispose(false)
    assert.equal(lifecycle.sync(), true)
    assert.equal(prompt.stats().activeSections, 0)
    assert.deepEqual(lifecycle.state(), { disposed: false, sectionActive: false, contextActive: false })

    // 再次开启正常，dispose 后再 sync 静默忽略
    wanted = true
    assert.equal(lifecycle.sync(), true)
    assert.equal(prompt.stats().activeSections, 1)
    assert.equal(prompt.stats().activeContexts, 1)
    lifecycle.dispose()
    lifecycle.dispose()
    assert.equal(lifecycle.sync(), false, '卸载后 sync 不得重新挂载')
    assert.equal(prompt.stats().activeSections, 0)
    assert.equal(prompt.stats().activeContexts, 0)
  }
})
