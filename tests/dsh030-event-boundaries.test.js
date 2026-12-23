import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { apply } from '../index.js'
import { createAuditState } from '../src/advisor-state.js'
import { armAudit, createAuditHook, createAuditObserver, createAuditPreStep } from '../src/audit.js'
import { normalizeConfig } from '../src/config.js'
import { boundSessionEvents, buildConversation } from '../src/conversation.js'
import { createDecisionLog, sanitizeLogEntry } from '../src/decision-log.js'
import { buildEvidencePack } from '../src/evidence-pack.js'
import { createFinalReviewHook } from '../src/final-review.js'
import { createInsights } from '../src/insights.js'
import { prepareAdvisorOutbound, summarizeConversation } from '../src/outbound.js'
import { createProactivePreStep } from '../src/proactive.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'
import { beginTurnGuard } from '../src/turn-guard.js'
import { SYNTHETIC_CREDENTIAL_SAMPLES, SYNTHETIC_SK_TOKEN } from './fixtures/synthetic-secrets.mjs'

const SYNTHETIC_GITHUB_PAT = SYNTHETIC_CREDENTIAL_SAMPLES.find(([name]) => name === 'github')[1]
const SYNTHETIC_PEM_KEY = SYNTHETIC_CREDENTIAL_SAMPLES.find(([name]) => name === 'pem-key')[1]
const SYNTHETIC_PEM_BODY_FRAGMENT = SYNTHETIC_CREDENTIAL_SAMPLES.find(([name]) => name === 'pem-key')[2]

const SENSITIVE_BODIES = {
  autoResume: `AUTO_RESUME_BODY_DO_NOT_LEAK ${SYNTHETIC_SK_TOKEN} C:\\Users\\SecretOwner\\private\\resume.env owner@secret.example.com`,
  latestReminder: `<system-reminder>LATEST_REMINDER_BODY_DO_NOT_LEAK ${SYNTHETIC_GITHUB_PAT} /Users/alice/private/note.md alice@secret.example.com</system-reminder>`,
  compactionSummary: `COMPACTION_SUMMARY_BODY_DO_NOT_LEAK ${SYNTHETIC_PEM_KEY}`,
}

function makeThreeBoundaryEvents(seqBase = 10) {
  return [
    {
      seq: seqBase,
      type: 'user/message',
      data: {
        id: `m-auto-resume-${seqBase}`,
        role: 'user',
        source: { kind: 'session-auto-resume', form: 'notice', summary: 'Session resumed after restart' },
        content: [{ type: 'text', text: SENSITIVE_BODIES.autoResume }],
      },
    },
    {
      seq: seqBase + 1,
      type: 'user/message',
      data: {
        id: `m-latest-reminder-${seqBase}`,
        role: 'user',
        source: { kind: 'latest-reminder', form: 'snapshot' },
        content: [{ type: 'text', text: SENSITIVE_BODIES.latestReminder }],
      },
    },
    {
      seq: seqBase + 2,
      type: 'compaction/summary',
      data: {
        summaryEventSeq: seqBase + 2,
        summary: SENSITIVE_BODIES.compactionSummary,
        content: [{ type: 'text', text: SENSITIVE_BODIES.compactionSummary }],
      },
    },
  ]
}

function makeNoOwnerSessionEvents() {
  return [
    { type: 'turn/start', seq: 1, data: { turn: 1 } },
    ...makeThreeBoundaryEvents(2),
    { type: 'tool/call', seq: 5, data: { turn: 1, step: 1, callId: 'c1', name: 'edit', arguments: '{"file":"a.js"}' } },
    { type: 'tool/result', seq: 6, data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'edited a.js' }] } } },
    { type: 'assistant/message', seq: 7, data: { message: { role: 'assistant', content: [{ type: 'text', text: '已自动继续并完成修改。' }] } } },
  ]
}

function makeOwnerSessionEvents() {
  return [
    { type: 'turn/start', seq: 1, data: { turn: 1 } },
    {
      type: 'user/message',
      seq: 2,
      data: {
        id: 'u-real-1',
        role: 'user',
        source: { kind: 'user' },
        content: [{ type: 'text', text: '请帮我核查 a.js 的边界条件' }],
      },
    },
    ...makeThreeBoundaryEvents(3),
    { type: 'tool/call', seq: 6, data: { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{"file":"a.js"}' } },
    { type: 'tool/result', seq: 7, data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'export function check(x) { return x > 0 }' }] } } },
    { type: 'assistant/message', seq: 8, data: { message: { role: 'assistant', content: [{ type: 'text', text: '已核查 a.js 边界条件。' }] } } },
  ]
}

function makePluginHost(options = {}) {
  const listeners = []
  const included = []
  const agentsMap = new Map()
  const sections = []
  const contexts = []
  const commands = []
  const outboundPayloads = []
  let llmCalls = 0

  const emit = async (event, ...args) => {
    for (const item of [...listeners]) {
      if (item.event === event) await item.listener(...args)
    }
  }

  const tools = {
    register() {
      throw new Error('DSH 0.3 禁止全局注册 consult_advisor')
    },
    include(registry) {
      included.push(registry)
      return () => {
        const idx = included.indexOf(registry)
        if (idx >= 0) included.splice(idx, 1)
      }
    },
    get(toolName, agent) {
      for (const reg of included) {
        const hit = reg.get(toolName, agent)
        if (hit !== undefined) return hit
      }
      return undefined
    },
  }

  const agents = {
    list: () => [...agentsMap.values()],
    get: sessionId => agentsMap.get(sessionId),
    async add(agent) {
      const id = agent?.session?.id
      if (typeof id === 'string' && id !== '') agentsMap.set(id, agent)
      await emit('agent/created', { agent })
      return agent
    },
  }

  const services = {
    agents,
    commands: {
      register(def) {
        commands.push(def)
        return () => {}
      },
    },
    ...(options.observeEvents !== undefined
      ? {
          sessionQuery: {
            async observeSession() {
              return {
                events: options.observeEvents(),
                dispose() {},
              }
            },
          },
        }
      : {}),
  }

  const ctx = {
    get: name => services[name],
    tools,
    agents,
    commands: services.commands,
    systemPrompt: {
      section(def) {
        sections.push(def)
        return () => {}
      },
      context(def) {
        contexts.push(def)
        return () => {}
      },
    },
    userQuestions: {
      async ask({ questions }) {
        return { answers: [{ id: questions[0].id, selected: ['发送这一次'] }] }
      },
    },
    llm: {
      async prepareCall(reqConfig) {
        return {
          config: { ...reqConfig },
          async *stream(input) {
            llmCalls += 1
            const text = input?.messages?.[0]?.content?.[0]?.text ?? ''
            outboundPayloads.push(text)
            if (typeof options.onLlmStream === 'function') {
              yield* options.onLlmStream({ input, reqConfig, text, llmCalls })
              return
            }
            yield { type: 'text-delta', index: 0, text: options.replyText ?? '1. [concern] Check boundary x === 0.' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
    on(event, listener) {
      const entry = { event, listener }
      listeners.push(entry)
      return () => {
        const idx = listeners.indexOf(entry)
        if (idx >= 0) listeners.splice(idx, 1)
      }
    },
    logger: { info() {}, warn() {}, error() {} },
  }

  const makeAgent = ({ sessionId = 's-dsh030', modelSelection = { provider: 'deepseek', model: 'deepseek-chat' } } = {}) => {
    const notices = []
    const injected = []
    const session = {
      id: sessionId,
      header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false },
      notices,
      append(type, data) {
        notices.push({ type, data })
        return { seq: notices.length }
      },
    }
    return {
      id: sessionId,
      session,
      injected,
      notices,
      model: { current: () => modelSelection },
      inject(msg) { injected.push(msg) },
    }
  }

  return {
    ctx,
    emit,
    tools,
    agents,
    commands,
    outboundPayloads,
    getLlmCalls: () => llmCalls,
    makeAgent,
  }
}

function assertNoBoundaryBody(text, contextLabel) {
  for (const [label, body] of Object.entries(SENSITIVE_BODIES)) {
    assert.ok(!text.includes(body), `${contextLabel} 不得包含 ${label} 正文`)
  }
  for (const token of [
    'AUTO_RESUME_BODY_DO_NOT_LEAK',
    'LATEST_REMINDER_BODY_DO_NOT_LEAK',
    'COMPACTION_SUMMARY_BODY_DO_NOT_LEAK',
    SYNTHETIC_SK_TOKEN,
    SYNTHETIC_GITHUB_PAT,
    SYNTHETIC_PEM_BODY_FRAGMENT,
    'SecretOwner',
    'owner@secret.example.com',
    'alice@secret.example.com',
  ]) {
    assert.ok(!text.includes(token), `${contextLabel} 不得包含敏感标记/凭据 "${token}"`)
  }
}

// =============================================================================
// 1. 会话重建与事件裁剪边界：三类来源均不计入人工指令、不入转录、不当锚点
// =============================================================================

test('AD-10 conversation：三类 0.3.0 来源均不进入转录、不计入 userMessages、不当人工锚点', () => {
  const noOwner = buildConversation(makeNoOwnerSessionEvents())
  assert.deepEqual(noOwner.userMessages, [], '仅含三类来源时 userMessages 必须为空')
  assert.equal(noOwner.messages.filter(m => m.role === 'user' || m.role === 'notice').length, 0)
  const serializedNoOwner = JSON.stringify(noOwner.messages)
  assertNoBoundaryBody(serializedNoOwner, 'buildConversation(noOwner)')

  // 含真实 user 消息的混合会话：只保留真 user，三类来源仍然全部被边界过滤（一期不做上下文增强）
  const mixed = buildConversation(makeOwnerSessionEvents())
  assert.deepEqual(mixed.userMessages, ['请帮我核查 a.js 的边界条件'])
  assert.equal(mixed.messages.filter(m => m.role === 'user').length, 1)
  assert.equal(mixed.messages.filter(m => m.role === 'notice').length, 0)
  assertNoBoundaryBody(JSON.stringify(mixed.messages), 'buildConversation(mixed)')

  // boundSessionEvents 超窗裁剪：三类来源既不当首条人工锚点，也不计入 droppedHumanMessages
  const boundaryOnlyPrefix = makeThreeBoundaryEvents(1)
  const filler = Array.from({ length: 12 }, (_, idx) => ({
    seq: idx + 10,
    type: 'assistant/message',
    data: { message: { role: 'assistant', content: [{ type: 'text', text: `step-${idx}` }] } },
  }))
  const boundedNoOwner = boundSessionEvents([...boundaryOnlyPrefix, ...filler], 6)
  assert.equal(boundedNoOwner.overflow, true)
  assert.equal(boundedNoOwner.droppedHumanMessages, 0, '丢弃三类非人工事件不得计入 droppedHumanMessages')
  assert.ok(!boundedNoOwner.events.some(ev => ev.data?.source?.kind === 'session-auto-resume' || ev.data?.source?.kind === 'latest-reminder' || ev.type === 'compaction/summary'))

  // 前置为三类来源、之后才是首条真 user 时，超窗锚点必须锚在真 user 上
  const realAnchor = {
    seq: 5,
    type: 'user/message',
    data: { id: 'real-anchor', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '真正的首条任务' }] },
  }
  const boundedWithAnchor = boundSessionEvents([...boundaryOnlyPrefix, realAnchor, ...filler], 6)
  assert.equal(boundedWithAnchor.events[0].data.id, 'real-anchor')
  assert.equal(boundedWithAnchor.droppedHumanMessages, 0)
})

// =============================================================================
// 2. requireOwnerSource 边界：tool / proactive / finalReview / audit 均不误判为人工指令
// =============================================================================

test('AD-10 requireOwnerSource：仅有三类来源时，tool / proactive / finalReview / audit 全部阻断且 0 次 LLM 派发', async () => {
  const events = makeNoOwnerSessionEvents()
  const config = normalizeConfig({
    enabled: true,
    pilotPreset: 'pilot',
    provider: 'custom-adv',
    model: 'adv-model',
    requireOwnerSource: true,
    confirmBeforeSend: false,
    finalReview: true,
  }).config
  const routeOf = () => ({ enabled: true, provider: config.provider, model: config.model })
  const host = makePluginHost()

  // (a) tool 通道
  const toolRuntime = createRuntime()
  const tool = createTool(host.ctx, () => config, toolRuntime, () => ({ events, turn: 1 }))
  const toolRes = await tool.execute(
    { phase: 'final', focus: 'check' },
    { agent: host.makeAgent(), signal: new AbortController().signal, modelSelection: { provider: 'deepseek', model: 'deepseek-chat' } },
  )
  assert.equal(toolRes.status, 'not_applicable')
  assert.equal(toolRes.reason, 'no_owner_user_message')

  // (b) proactive 通道
  const proactiveRuntime = createRuntime()
  const proactiveAgent = host.makeAgent({ sessionId: 's-pro-no-owner' })
  for (const ev of events) proactiveRuntime.recordSessionEvent(proactiveAgent.session, ev, 200)
  for (let i = 0; i < 10; i += 1) {
    proactiveRuntime.recordSessionEvent(proactiveAgent.session, { type: 'step/end', seq: 100 + i, data: {} }, 200)
  }
  const proactiveConfig = { ...config, strategy: 'proactive', reviewEverySteps: 10 }
  const proactiveHook = createProactivePreStep({
    ctx: host.ctx,
    readConfig: () => proactiveConfig,
    routeOf,
    activeForStep: () => true,
    runtime: proactiveRuntime,
  })
  const baseDecision = { kind: 'allow', messages: [] }
  const proactiveRes = await proactiveHook(
    { agent: proactiveAgent, step: 10, signal: new AbortController().signal, modelSelection: { provider: 'deepseek', model: 'deepseek-chat' }, messages: [] },
    async () => baseDecision,
  )
  assert.equal(proactiveRes, baseDecision)
  assert.equal(proactiveAgent.notices.length, 0)

  // (c) finalReview 通道
  const finalRuntime = createRuntime()
  const finalAgent = host.makeAgent({ sessionId: 's-final-no-owner' })
  for (const ev of events) finalRuntime.recordSessionEvent(finalAgent.session, ev, 200)
  const finalHook = createFinalReviewHook({
    ctx: host.ctx,
    readConfig: () => config,
    routeOf,
    runtime: finalRuntime,
  })
  await finalHook({ agent: finalAgent, turn: 1, signal: new AbortController().signal })
  assert.equal(finalAgent.injected.length, 0)

  // (d) audit 通道：observeEvent 不消费 pending 标记；即便手动 armed 也因 requireOwnerSource 归为 no_evidence
  const auditState = createAuditState()
  const auditObserver = createAuditObserver({ auditState })
  const auditSession = host.makeAgent({ sessionId: 's-audit-no-owner' }).session
  assert.equal(armAudit({ config, route: routeOf(), auditState, sessionId: auditSession.id, mode: 'mark' }).kind, 'success')
  for (const ev of events) auditObserver(auditSession, ev)
  assert.equal(auditState.statusOf(auditSession.id).state, 'pending', '三类来源不得消费 /advisor audit 的 pending 标记')

  auditState.onHumanMessage(auditSession.id, 'synthetic-arm')
  const auditAgent = host.makeAgent({ sessionId: 's-audit-no-owner-2' })
  const auditState2 = createAuditState()
  auditState2.mark(auditAgent.session.id, 60_000)
  auditState2.onHumanMessage(auditAgent.session.id, 'synthetic-arm-2')
  const auditRuntime2 = createRuntime()
  for (const ev of events) auditRuntime2.recordSessionEvent(auditAgent.session, ev, 200)
  const auditHook = createAuditHook({
    ctx: host.ctx,
    readConfig: () => config,
    routeOf,
    runtime: auditRuntime2,
    auditState: auditState2,
  })
  await auditHook({ agent: auditAgent, turn: 1, signal: new AbortController().signal })
  assert.equal(auditState2.statusOf(auditAgent.session.id).terminal, 'no_evidence')

  assert.equal(host.getLlmCalls(), 0, '仅有三类来源时所有通道均不得派发外部 LLM')
})

// =============================================================================
// 3. 改题作废与新人工插话判断：均不误触发
// =============================================================================

test('AD-10 改题作废与插话隔离：三类事件不触发 agent/inbox/inserted 取消、不推进 humanGeneration、不作废 audit 与拒发冷却', async () => {
  const ownerEvents = makeOwnerSessionEvents()
  let streamGateResolve
  const streamEntered = new Promise(resolve => { streamGateResolve = resolve })
  let continueStreamResolve
  const continueStream = new Promise(resolve => { continueStreamResolve = resolve })

  const host = makePluginHost({
    observeEvents: () => ownerEvents,
    onLlmStream: async function* () {
      streamGateResolve()
      await continueStream
      yield { type: 'text-delta', index: 0, text: '1. [concern] Check x === 0.' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })

  const rawConfig = {
    enabled: true,
    pilotPreset: 'pilot',
    provider: 'custom-adv',
    model: 'adv-model',
    confirmBeforeSend: false,
    finalReview: false,
    requireOwnerSource: true,
  }
  const disposePlugin = apply(host.ctx, rawConfig)
  try {
    const agent = host.makeAgent({ sessionId: 's-inbox-boundary' })
    await host.agents.add(agent)
    const cmd = host.commands.find(c => c.name === 'advisor')
    assert.equal((await cmd.handler({ agent, rawInput: ' custom-adv/adv-model' })).kind, 'success')
    assert.equal((await cmd.handler({ agent, rawInput: ' session on' })).kind, 'success')
    for (const ev of ownerEvents) {
      await host.emit('session/event', agent.session, ev)
    }

    const tool = host.tools.get('consult_advisor', agent)
    assert.ok(tool, 'consult_advisor 工具应已注册')

    const callPromise = tool.execute(
      { phase: 'final', focus: 'check boundary' },
      { agent, signal: new AbortController().signal, modelSelection: { provider: 'deepseek', model: 'deepseek-chat' } },
    )
    await streamEntered

    // 在途咨询期间依次注入三类来源的 agent/inbox/inserted 与 session/event，均不得取消或判旧
    await host.emit('agent/inbox/inserted', {
      agent,
      message: { id: 'i1', role: 'user', source: { kind: 'session-auto-resume' }, content: [{ type: 'text', text: SENSITIVE_BODIES.autoResume }] },
    })
    await host.emit('agent/inbox/inserted', {
      agent,
      message: { id: 'i2', role: 'user', source: { kind: 'latest-reminder', form: 'snapshot' }, content: [{ type: 'text', text: SENSITIVE_BODIES.latestReminder }] },
    })
    await host.emit('agent/inbox/inserted', {
      agent,
      message: { id: 'i3', role: 'system', source: { kind: 'compaction/summary' }, content: [{ type: 'text', text: SENSITIVE_BODIES.compactionSummary }] },
    })
    for (const ev of makeThreeBoundaryEvents(50)) {
      await host.emit('session/event', agent.session, ev)
    }

    continueStreamResolve()
    const toolRes = await callPromise
    assert.equal(toolRes.status, 'ok', '三类事件在流式期间到达不得触发取消或改题作废')

    // 正反对照：若真正的人工插话 (source.kind='user') 在流式期间到达，则必须立即取消
    let secondStreamResolve
    const secondEntered = new Promise(resolve => { secondStreamResolve = resolve })
    let secondRelease
    const secondWait = new Promise(resolve => { secondRelease = resolve })
    const host2 = makePluginHost({
      observeEvents: () => ownerEvents,
      onLlmStream: async function* () {
        secondStreamResolve()
        await secondWait
        yield { type: 'text-delta', index: 0, text: 'late' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    const dispose2 = apply(host2.ctx, rawConfig)
    try {
      const agent2 = host2.makeAgent({ sessionId: 's-inbox-real-user' })
      await host2.agents.add(agent2)
      const cmd2 = host2.commands.find(c => c.name === 'advisor')
      assert.equal((await cmd2.handler({ agent: agent2, rawInput: ' custom-adv/adv-model' })).kind, 'success')
      assert.equal((await cmd2.handler({ agent: agent2, rawInput: ' session on' })).kind, 'success')
      for (const ev of ownerEvents) await host2.emit('session/event', agent2.session, ev)
      const tool2 = host2.tools.get('consult_advisor', agent2)
      const p2 = tool2.execute(
        { phase: 'plan', focus: 'check' },
        { agent: agent2, signal: new AbortController().signal, modelSelection: { provider: 'deepseek', model: 'deepseek-chat' } },
      )
      await secondEntered
      await host2.emit('agent/inbox/inserted', {
        agent: agent2,
        message: { id: 'u-interrupt', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '停一下，改做 B' }] },
      })
      secondRelease()
      const res2 = await p2
      assert.equal(res2.status, 'cancelled', '真实人工插话 source.kind=user 必须仍正常取消在途咨询')
    } finally {
      dispose2()
    }
  } finally {
    disposePlugin()
  }
})

test('AD-10 改题作废与任务版本隔离：runtime / turnGuard / auditState / proactive pre-step / insights 均不误判', async () => {
  const insightsLogDir = mkdtempSync(join(tmpdir(), 'dsh030-insights-'))
  try {
    const config = normalizeConfig({
      enabled: true,
      pilotPreset: 'pilot',
      provider: 'custom-adv',
      model: 'adv-model',
      strategy: 'proactive',
      reviewEverySteps: 2,
      confirmBeforeSend: false,
      decisionLogEnabled: true,
      decisionLogPath: join(insightsLogDir, 'decisions.jsonl'),
    }).config
    const insights = createInsights({ readConfig: () => config })
    const runtime = createRuntime({ insights })
    const auditState = createAuditState()
    const auditObserver = createAuditObserver({ auditState, insights })
    const auditPreStep = createAuditPreStep({ auditState })

    const host = makePluginHost()
    const agent = host.makeAgent({ sessionId: 's-version-guard' })
    const session = agent.session

    // 先跑一次真实 user + 工具 + 助手，建立基线
    for (const ev of makeOwnerSessionEvents()) {
      runtime.recordSessionEvent(session, ev, 200)
      auditObserver(session, ev)
      insights.observeEvent(session, ev)
    }
    const genBefore = runtime.versionOf(session).humanGeneration
    assert.equal(genBefore, 1)

    // 登记拒发标记、audit armed 状态、以及一份在途 turnGuard
    runtime.noteUserDeclined(session, { channel: 'tool', reason: 'user_declined' })
    assert.equal(runtime.autoChannelDeclined(session), true)
    auditState.mark(session.id, 60_000)
    auditState.onHumanMessage(session.id, 'u-real-1')
    assert.equal(auditState.statusOf(session.id).state, 'armed')
    const guard = beginTurnGuard({
      runtime,
      agent,
      session,
      readConfig: () => config,
      readRoute: () => ({ enabled: true, provider: config.provider, model: config.model }),
    })

    // 1) 三类事件走 session/event：humanGeneration、guard、declined、auditState 均保持不变
    for (const ev of makeThreeBoundaryEvents(20)) {
      runtime.recordSessionEvent(session, ev, 200)
      auditObserver(session, ev)
      insights.observeEvent(session, ev)
    }
    assert.equal(runtime.versionOf(session).humanGeneration, 1, '三类事件不得递增 humanGeneration')
    assert.equal(guard.check(), undefined, '三类事件不得导致 turnGuard 判旧作废')
    assert.equal(runtime.autoChannelDeclined(session), true, '三类事件不得清除同一任务的拒发标记')
    assert.equal(auditState.statusOf(session.id).state, 'armed', '三类事件不得将 armed 的 audit 作废为 superseded')

    // 2) auditPreStep 与 proactivePreStep 在 claimed messages 仅含 session-auto-resume / latest-reminder 时不误认领/不误作新人工插话
    const proactiveRuntime = createRuntime()
    const proactiveAgent = host.makeAgent({ sessionId: 's-pro-claimed' })
    for (const ev of makeOwnerSessionEvents()) proactiveRuntime.recordSessionEvent(proactiveAgent.session, ev, 200)
    proactiveRuntime.recordSessionEvent(proactiveAgent.session, { type: 'step/end', seq: 90, data: {} }, 200)
    proactiveRuntime.recordSessionEvent(proactiveAgent.session, { type: 'step/end', seq: 91, data: {} }, 200)
    const proactiveHook = createProactivePreStep({
      ctx: host.ctx,
      readConfig: () => config,
      routeOf: () => ({ enabled: true, provider: config.provider, model: config.model }),
      activeForStep: () => true,
      runtime: proactiveRuntime,
    })

    const auditStateClaim = createAuditState()
    auditStateClaim.mark(proactiveAgent.session.id, 60_000)
    const claimedNonUser = [
      { id: 'claim-auto-resume', role: 'user', source: { kind: 'session-auto-resume' }, content: [{ type: 'text', text: SENSITIVE_BODIES.autoResume }] },
      { id: 'claim-latest-reminder', role: 'user', source: { kind: 'latest-reminder', form: 'snapshot' }, content: [{ type: 'text', text: SENSITIVE_BODIES.latestReminder }] },
    ]
    const preStepDecision = await auditPreStep(
      { agent: proactiveAgent, step: 2, signal: new AbortController().signal, modelSelection: { provider: 'deepseek', model: 'deepseek-chat' }, messages: claimedNonUser },
      () => proactiveHook(
        { agent: proactiveAgent, step: 2, signal: new AbortController().signal, modelSelection: { provider: 'deepseek', model: 'deepseek-chat' }, messages: claimedNonUser },
        async () => ({ kind: 'allow', messages: claimedNonUser }),
      ),
    )
    assert.equal(auditStateClaim.statusOf(proactiveAgent.session.id).state, 'pending')
    assert.equal(host.getLlmCalls(), 1, '非人工 claimed messages 不应触发新人工插话早退')
    assert.ok(preStepDecision.messages.some(m => m.source?.kind === 'plugin:consult-advisor'))

    // 3) 真正的 user 消息到达才递增 humanGeneration、触发 guard.check() 判旧、并作废 audit
    const realUser2 = {
      seq: 30,
      type: 'user/message',
      data: { id: 'u-real-2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '改做新任务' }] },
    }
    runtime.recordSessionEvent(session, realUser2, 200)
    auditObserver(session, realUser2)
    assert.equal(runtime.versionOf(session).humanGeneration, 2)
    assert.deepEqual(guard.check(), { status: 'stale', reason: 'human_input_changed' })
    assert.equal(runtime.autoChannelDeclined(session), false)
    assert.equal(auditState.statusOf(session.id).terminal, 'superseded')
    guard.dispose()
  } finally {
    rmSync(insightsLogDir, { recursive: true, force: true })
  }
})

// =============================================================================
// 4. 隐私档位 summary 与默认脱敏/凭据拦截规则：三类来源不绕过门禁、不外泄禁发内容
// =============================================================================

test('AD-10 隐私与脱敏门禁：summary 档与默认 mask/block 规则下三类来源零外泄、不绕过凭据拦截', async () => {
  const eventsWithSensitiveBoundary = makeOwnerSessionEvents()

  // (a) summary 档经 tool / proactive / finalReview / evidencePack：三类事件内容与工具输出均零外泄
  for (const tier of ['summary', 'full']) {
    const config = normalizeConfig({
      enabled: true,
      pilotPreset: 'pilot',
      provider: 'custom-adv',
      model: 'adv-model',
      privacyTier: tier,
      redactBeforeSend: true,
      secretPolicy: 'mask',
      confirmBeforeSend: false,
      finalReview: true,
      reviewEverySteps: 2,
      strategy: 'proactive',
    }).config

    const host = makePluginHost()
    const toolRuntime = createRuntime()
    const toolRes = await createTool(host.ctx, () => ({ ...config, strategy: 'minimax' }), toolRuntime, () => ({ events: eventsWithSensitiveBoundary, turn: 1 })).execute(
      { phase: 'final', focus: 'review safety' },
      { agent: host.makeAgent({ sessionId: `s-tool-${tier}` }), signal: new AbortController().signal, modelSelection: { provider: 'deepseek', model: 'deepseek-chat' } },
    )
    assert.equal(toolRes.status, 'ok')

    const proRuntime = createRuntime()
    const proAgent = host.makeAgent({ sessionId: `s-pro-${tier}` })
    for (const ev of eventsWithSensitiveBoundary) proRuntime.recordSessionEvent(proAgent.session, ev, 200)
    proRuntime.recordSessionEvent(proAgent.session, { type: 'step/end', seq: 90, data: {} }, 200)
    proRuntime.recordSessionEvent(proAgent.session, { type: 'step/end', seq: 91, data: {} }, 200)
    await createProactivePreStep({
      ctx: host.ctx,
      readConfig: () => config,
      routeOf: () => ({ enabled: true, provider: config.provider, model: config.model }),
      activeForStep: () => true,
      runtime: proRuntime,
    })(
      { agent: proAgent, step: 2, signal: new AbortController().signal, modelSelection: { provider: 'deepseek', model: 'deepseek-chat' }, messages: [] },
      async () => ({ kind: 'allow', messages: [] }),
    )

    const finalRuntime = createRuntime()
    const finalAgent = host.makeAgent({ sessionId: `s-final-${tier}` })
    for (const ev of eventsWithSensitiveBoundary) finalRuntime.recordSessionEvent(finalAgent.session, ev, 200)
    await createFinalReviewHook({
      ctx: host.ctx,
      readConfig: () => ({ ...config, strategy: 'minimax' }),
      routeOf: () => ({ enabled: true, provider: config.provider, model: config.model }),
      runtime: finalRuntime,
    })({ agent: finalAgent, turn: 1, signal: new AbortController().signal })

    assert.equal(host.outboundPayloads.length, 3)
    for (const [idx, payload] of host.outboundPayloads.entries()) {
      assertNoBoundaryBody(payload, `${tier} payload #${idx}`)
      if (tier === 'summary') {
        assert.ok(payload.includes('[Privacy tier: summary'), 'summary 档必须显式声明隐私档位')
        assert.ok(!payload.includes('export function check'), 'summary 档不得外发工具结果')
      }
    }
  }

  // (b) 真实用户/助手消息含高置信凭据时，三类事件存在也不会绕过 secretPolicy=block 或 mask+redactBeforeSend
  const secretUserEvents = [
    ...eventsWithSensitiveBoundary,
    {
      type: 'user/message',
      seq: 30,
      data: {
        id: 'u-secret',
        role: 'user',
        source: { kind: 'user' },
        content: [{ type: 'text', text: `请使用密钥 ${SYNTHETIC_GITHUB_PAT} 和 C:\\Users\\RealBob\\work\\cfg.json` }],
      },
    },
  ]
  const rebuiltSecret = buildConversation(secretUserEvents)
  const blockedOut = prepareAdvisorOutbound(rebuiltSecret.messages, {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    privacyTier: 'summary',
    maxConversationBytes: 120000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
  })
  assert.equal(blockedOut.blocked, true, '三类事件存在不得绕过 summary + secretPolicy=block 凭据整包拦截')

  const maskedOut = prepareAdvisorOutbound(rebuiltSecret.messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    privacyTier: 'summary',
    maxConversationBytes: 120000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
  })
  assert.equal(maskedOut.blocked, false)
  assert.ok(!maskedOut.payloadText.includes(SYNTHETIC_GITHUB_PAT), '默认打码必须遮蔽用户凭据')
  assert.ok(!maskedOut.payloadText.includes('RealBob'), '默认脱敏必须遮蔽本机路径用户名')
  assertNoBoundaryBody(maskedOut.payloadText, 'maskedOut')

  // (c) 纵深防御：即使假设未来/外部把三类来源构造为 role='notice' 直接送入 summarizeConversation / prepareAdvisorOutbound / buildEvidencePack
  const syntheticNotices = [
    { role: 'user', human: true, content: '请审阅当前方案' },
    { role: 'notice', name: 'session-auto-resume', content: SENSITIVE_BODIES.autoResume },
    { role: 'notice', name: 'latest-reminder', content: SENSITIVE_BODIES.latestReminder },
    { role: 'notice', name: 'compaction/summary', content: SENSITIVE_BODIES.compactionSummary },
  ]
  const summarized = summarizeConversation(syntheticNotices)
  assert.equal(summarized.messages.length, 1)
  assert.equal(summarized.dropped, 3)

  const outNoticeSummary = prepareAdvisorOutbound(syntheticNotices, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    privacyTier: 'summary',
    maxConversationBytes: 120000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
  })
  assert.equal(outNoticeSummary.blocked, false)
  assertNoBoundaryBody(outNoticeSummary.payloadText, 'synthetic notice under summary tier')

  const outNoticeBlock = prepareAdvisorOutbound(syntheticNotices, {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    privacyTier: 'full',
    maxConversationBytes: 120000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
  })
  assert.equal(outNoticeBlock.blocked, true, 'full 档下若 notice 含高置信凭据必须被 block 门禁拦下')

  const outNoticeMask = prepareAdvisorOutbound(syntheticNotices, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    privacyTier: 'full',
    maxConversationBytes: 120000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
  })
  assert.equal(outNoticeMask.blocked, false)
  assert.ok(!outNoticeMask.payloadText.includes(SYNTHETIC_SK_TOKEN))
  assert.ok(!outNoticeMask.payloadText.includes(SYNTHETIC_GITHUB_PAT))
  assert.ok(!outNoticeMask.payloadText.includes(SYNTHETIC_PEM_BODY_FRAGMENT))
  assert.ok(!outNoticeMask.payloadText.includes('SecretOwner'))
  assert.ok(!outNoticeMask.payloadText.includes('owner@secret.example.com'))
  assert.ok(!outNoticeMask.payloadText.includes('alice@secret.example.com'))

  const pack = buildEvidencePack(syntheticNotices, { privacyTier: 'summary' })
  assert.equal(pack.excluded.runtimeNotices, 3)
  assertNoBoundaryBody(JSON.stringify(pack), 'evidence-pack')
})

// =============================================================================
// 5. 决策日志边界：仅记录元数据，不落盘三类事件正文
// =============================================================================

test('AD-10 decision-log：真实运行链路与写入侧白名单均不落盘三类事件正文', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh030-log-'))
  const logPath = join(dir, 'decisions.jsonl')
  try {
    const events = makeOwnerSessionEvents()
    const host = makePluginHost({ observeEvents: () => events })
    const rawConfig = {
      enabled: true,
      pilotPreset: 'pilot',
      provider: 'custom-adv',
      model: 'adv-model',
      confirmBeforeSend: false,
      finalReview: false,
      decisionLogEnabled: true,
      decisionLogPath: logPath,
      redactBeforeSend: true,
      secretPolicy: 'mask',
    }
    const dispose = apply(host.ctx, rawConfig)
    try {
      const agent = host.makeAgent({ sessionId: 's-log-boundary' })
      await host.agents.add(agent)
      const cmd = host.commands.find(c => c.name === 'advisor')
      assert.equal((await cmd.handler({ agent, rawInput: ' custom-adv/adv-model' })).kind, 'success')
      assert.equal((await cmd.handler({ agent, rawInput: ' session on' })).kind, 'success')
      for (const ev of events) {
        await host.emit('session/event', agent.session, ev)
      }
      const tool = host.tools.get('consult_advisor', agent)
      const res = await tool.execute(
        { phase: 'final', focus: 'check' },
        { agent, signal: new AbortController().signal, modelSelection: { provider: 'deepseek', model: 'deepseek-chat' } },
      )
      assert.equal(res.status, 'ok')
      await host.emit('session/event', agent.session, { type: 'turn/end', seq: 99, data: { turn: 1 } })
    } finally {
      dispose()
    }

    // 额外校验：直接向 createDecisionLog / sanitizeLogEntry 传入带三类事件自由正文字段的脏条目，必须全部剔除
    const log = createDecisionLog({ enabled: true, path: logPath })
    log.append({
      kind: 'decision',
      id: 'd-extra-1',
      sessionId: 's-log-boundary',
      channel: 'tool',
      status: 'ok',
      outcome: 'advice',
      advice: '建议检查 x === 0',
      content: SENSITIVE_BODIES.autoResume,
      latestReminder: SENSITIVE_BODIES.latestReminder,
      compactionSummary: SENSITIVE_BODIES.compactionSummary,
      events,
      source: { kind: 'session-auto-resume', text: SENSITIVE_BODIES.autoResume },
      day: '2026-12-13',
    })
    assert.equal(sanitizeLogEntry({
      kind: 'compaction/summary',
      summary: SENSITIVE_BODIES.compactionSummary,
    }, 1), null, '未知日志 kind=compaction/summary 必须直接拒收')

    const rawDisk = readFileSync(logPath, 'utf8')
    assert.ok(rawDisk.trim().length > 0, '决策日志应成功写入元数据记录')
    assertNoBoundaryBody(rawDisk, 'decisions.jsonl')

    const records = log.readAll()
    assert.ok(records.some(r => r.kind === 'decision'), '应包含 decision 元数据记录')
    assert.ok(records.some(r => r.kind === 'turn'), '应包含 turn 元数据记录')
    for (const rec of records) {
      assert.equal(rec.content, undefined)
      assert.equal(rec.advice, undefined)
      assert.equal(rec.latestReminder, undefined)
      assert.equal(rec.compactionSummary, undefined)
      assert.equal(rec.events, undefined)
      assert.equal(rec.source, undefined)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
