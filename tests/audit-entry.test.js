/**
 * audit 只读可见入口：
 * - /advisor status 在无登记时也显示显式独立复核的可用性（auditPolicy、路由、谱系策略）、用法与登记状态；
 * - 设置页「生效触发组合」区显示同一行只读提示，不加按钮、不调用 armAudit。
 */
import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import test from 'node:test'

import { createAdvisorCommand, renderAdvisorStatus } from '../src/advisor-command.js'
import { DEFAULTS, normalizeConfig } from '../src/config.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAuditState } from '../src/advisor-state.js'
import { createAuditHook, createAuditObserver } from '../src/audit.js'
import { createDecisionLog } from '../src/decision-log.js'
import { createInsights } from '../src/insights.js'
import { createRuntime } from '../src/runtime.js'
import { SYNTHETIC_SK_TOKEN } from './fixtures/synthetic-secrets.mjs'
import {
  collectText,
  createCordisLikeCtx,
  createReactHarness,
  findNodes,
  flush,
  loadClientModule,
} from './client-harness.mjs'

function statusOf(overrides = {}) {
  return renderAdvisorStatus({
    enabled: true,
    provider: 'antigravity',
    model: 'claude-opus-5-5',
    strategy: 'breakthrough',
    finalReview: true,
    auditPolicy: 'explicit',
    auditFamilyPolicy: 'prefer_different',
    ...overrides,
  }, true, { verbose: true })
}

test('status：无登记时仍显示 audit 可用性、策略、路由、谱系策略、用法与登记状态', () => {
  const text = statusOf()
  assert.match(text, /独立复核：可用 · auditPolicy=explicit · 路由=antigravity\/claude-opus-5-5 · lineage=prefer_different · 用法：\/advisor audit 标记下一条消息 · 登记=none/)
  assert.doesNotMatch(text, /audit=(pending|armed|in_flight|delivered|closed)/, '无登记时不得伪造现行状态')
})

test('status：关闭总开关 / auditPolicy=off / 谱系强制不同 / 已有登记分别如实显示', () => {
  assert.match(statusOf({ enabled: false }), /独立复核：不可用（顾问未开启）/)
  assert.match(statusOf({ auditPolicy: 'off' }), /独立复核：不可用（auditPolicy=off）/)
  assert.match(statusOf({ auditFamilyPolicy: 'require_verified_different' }), /独立复核：受阻（require_verified_different 在当前宿主无法核验，派发会以 family_unverified 被拒绝）/)
  assert.match(statusOf({ auditStatus: { state: 'pending' } }), /登记=pending/)
  assert.match(statusOf({ auditStatus: { state: 'closed', terminal: 'expired' } }), /登记=closed\(expired\)/)
  assert.match(statusOf({ provider: '', model: '' }), /独立复核：不可用（未配置顾问模型）/)
})

test('/advisor status 命令在无登记会话下返回可用提示且不触发登记', async () => {
  let armCalls = 0
  const cmd = createAdvisorCommand({
    readConfig: () => ({ ...DEFAULTS, enabled: true, provider: 'antigravity', model: 'claude-opus-5-5', finalReview: false }),
    readSession: () => ({}),
    readStats: () => undefined,
    readRuntimeStatus: () => undefined,
    readAuditStatus: () => undefined,
    armAudit: () => { armCalls += 1; return { kind: 'success', text: 'armed' } },
    writeGlobal: async () => true,
    writeSession: () => ({}),
    resetSession: () => {},
  })
  const result = await cmd.handler({ rawInput: 'status --verbose', agent: { session: { id: 's-audit-entry' } } })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /顾问：已关闭（本对话）· antigravity\/claude-opus-5-5（沿用上次）/)
  assert.match(result.text, /model=antigravity\/claude-opus-5-5 \(remembered\)/)
  assert.match(result.text, /独立复核：不可用（顾问未开启） · auditPolicy=explicit · 路由=antigravity\/claude-opus-5-5 · lineage=prefer_different/)
  assert.match(result.text, /用法：\/advisor audit 标记下一条消息 · 登记=none/)
  assert.equal(armCalls, 0, 'status 必须只读，不得调用 armAudit')
})

test('设置页只保留四项全局高级配置：不再渲染 audit 提示或统计区，输入框胶囊保留', async () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const ctx = createCordisLikeCtx()
  const registrations = []
  ctx.provide('locale', { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', {
    get: () => ({ getSnapshot: () => ({ status: 'ready', writable: true, value: { enabled: true, provider: 'antigravity', model: 'claude-opus-5-5', auditPolicy: 'explicit' } }), subscribe: () => () => {}, mutate: async () => true }),
  })
  const modelsNamespace = { catalog: async () => ({ ok: true, value: { groups: [] } }) }
  ctx.provide('remote', { models: modelsNamespace })
  ctx.provide('remote.models', modelsNamespace)
  ctx.provide('slots', { inject: (_name, cb) => cb(), register: (meta, component) => { registrations.push({ meta, component }); return () => {} } })
  mod.apply(ctx)
  const section = registrations.find(r => r.meta.name === 'settings.section' && r.meta.id === 'consult-advisor')
  assert.ok(section, '应注册 settings.section')
  assert.equal(section.meta.label(), '顾问')
  const tree = harness.render(section.component, {})
  assert.equal(findNodes(tree, n => n.props?.['data-section'] === 'triggers').length, 0, '设置页不再渲染触发组合区')
  assert.equal(findNodes(tree, n => n.props?.['data-audit-entry'] === 'true').length, 0, '设置页不再渲染 audit 提示')
  assert.equal(findNodes(tree, n => n.props?.['data-section'] === 'stats').length, 0, '设置页不再渲染统计卡片')
  assert.equal(findNodes(tree, n => n.props?.['data-setting'] !== undefined).length, 4, '设置页只放 4 项高级配置')
  assert.ok(registrations.some(r => r.meta.name === 'conversation.input.right' && r.meta.id === 'consult-advisor'), '输入框胶囊入口保留')
  harness.unmount()
  ctx.dispose()
})


const AU_OPINION = JSON.stringify({
  v: 1,
  stage: 'blind',
  status: 'opinion',
  judgment: 'The dose change is not supported by the evidence in the pack.',
  alternatives: [{ claim: 'The guideline table was misread', for: ['E2'], against: [], falsifier: 'Show the table in E2' }],
  risks: [{
    id: 'R1', severity: 'blocker', consequence: 'The patient receives twice the indicated dose',
    refs: ['E2'], window: 'before the next administration', irreversiblePoint: 'after administration', check: 're-read E2',
  }],
  missing: [{ item: 'renal function', whyItMatters: 'it changes the dose' }],
  uncertainty: 'medium',
  externalCheck: ['check the formulary'],
  checks: [{ key: 'dose', state: 'gap', refs: ['E2'] }],
})

const auUser = (text, id) => ({ type: 'user/message', data: { id, source: { kind: 'user' }, content: [{ type: 'text', text }] } })
const auAssistant = text => ({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } })
const auToolCall = (name, callId, args) => ({ type: 'tool/call', data: { name, callId, arguments: args } })
const auToolResult = (name, callId, text) => ({
  type: 'tool/result',
  data: { message: { source: { kind: 'tool', callId }, content: [{ type: 'text', text }] } },
})

const AU_HISTORY = [
  auUser('原始任务：核对术后镇痛方案', 'u-anchor'),
  auAssistant('主模型第一版答案：把剂量从 5mg 调到 10mg'),
  auToolCall('read', 'c-old', '{"path":"old.md"}'),
  auToolResult('read', 'c-old', '旧工具输出'),
]
const AU_TURN = [
  auUser('本轮请求：这个方案能不能直接执行？', 'u-now'),
  auToolCall('read', 'c-now', '{"path":"guide.md"}'),
  auToolResult('read', 'c-now', '本轮工具输出：指南写 5mg'),
  auAssistant('主模型本轮答案：可以执行，按 10mg'),
]

const AU_ROUTE = { enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }

/**
 * P2-4 / P2-5 audit 回归夹具：真实 insights + 临时 decisionLogPath 落盘，纯内存 ctx 不写实机。
 */
function setupAuditReliability(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-p25-audit-'))
  const logPath = join(dir, 'decisions.jsonl')
  let liveConfig = normalizeConfig({
    enabled: true,
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    strategy: 'breakthrough',
    scope: 'all',
    mainModels: [],
    reasoningEffort: 'high',
    maxOutputTokens: 2048,
    maxResponseBytes: 65536,
    maxConversationBytes: 120000,
    reviewProfile: 'general',
    confirmBeforeSend: false,
    confirmationTimeoutMs: 10000,
    requireOwnerSource: true,
    maxConcurrentPerProfile: 2,
    contextMode: 'full',
    contextModeExplicit: false,
    secretPolicy: 'mask',
    redactBeforeSend: false,
    privacyTier: 'full',
    outboundImagesEnabled: false,
    maxOutboundImages: 0,
    maxOutboundImageBytes: 500000,
    auditPolicy: 'explicit',
    auditDepth: 'blind',
    auditTemplate: 'general',
    auditFamilyPolicy: 'prefer_different',
    auditTimeoutMs: 60000,
    auditMarkTtlMs: 1800000,
    budgetMaxCallsPerDay: 10,
    decisionLogEnabled: true,
    decisionLogPath: logPath,
    ...(opts.config ?? {}),
  }).config

  const appended = []
  const session = {
    id: opts.sessionId ?? ('s-audit-rel-' + Math.random().toString(16).slice(2)),
    header: { delegationDepth: 0, isSeeded: false },
    appended,
    append(type, message, messageOpts) { appended.push({ type, message, opts: messageOpts }) },
  }
  const agent = {
    session,
    model: { current: () => ({ provider: 'antigravity', model: 'gemini-4-neon' }) },
    steered: [],
    injected: [],
    steer(message) { this.steered.push(message) },
    inject(message) { this.injected.push(message) },
  }

  let runtime
  const insights = createInsights({
    readConfig: () => liveConfig,
    sessionUsage: sid => (runtime ? runtime.sessionUsageOf(sid) : { totalCalls: 0, totalTokens: 0 }),
  })
  const capturedEntries = []
  const origRecord = insights.record.bind(insights)
  insights.record = entry => {
    capturedEntries.push(entry)
    return origRecord(entry)
  }
  runtime = createRuntime({ insights })
  const recordCalls = []
  const origRecordCall = runtime.recordAdvisorCall.bind(runtime)
  runtime.recordAdvisorCall = (sid, entry) => {
    recordCalls.push({ sessionId: sid, entry })
    return origRecordCall(sid, entry)
  }

  const warnings = []
  const asks = []
  const sent = []
  const ctx = {
    get: () => undefined,
    logger: {
      info() {},
      warn(...args) { warnings.push(args) },
      error() {},
    },
    userQuestions: {
      async ask(input) {
        const questions = input?.questions ?? []
        asks.push(questions)
        return { answers: [{ id: questions[0]?.id ?? 'consult-advisor-send', selected: ['发送这一次'] }] }
      },
    },
    llm: {
      async prepareCall(route) {
        return {
          config: { ...route, maxTokens: 4096 },
          stream(request) {
            sent.push(request)
            return (async function* () {
              try {
                yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 30, totalTokens: 50 } }
                const chunkText = opts.reply !== undefined ? opts.reply : AU_OPINION
                if (chunkText !== '') yield { type: 'text-delta', index: 0, text: chunkText }
                yield { type: 'finish', reason: { kind: opts.finish ?? 'stop' } }
              } finally {
                opts.onStreamClosed?.()
              }
            })()
          },
        }
      },
    },
  }

  const auditState = createAuditState()
  const observer = createAuditObserver({ auditState })
  for (const event of [...AU_HISTORY, ...AU_TURN]) runtime.recordSessionEvent(session, event, 100)
  auditState.mark(session.id, liveConfig.auditMarkTtlMs)
  observer(session, AU_TURN[0])

  const hook = createAuditHook({
    ctx,
    readConfig: () => liveConfig,
    routeOf: () => AU_ROUTE,
    runtime,
    auditState,
  })
  const run = () => hook({ agent, turn: 1, signal: new AbortController().signal })
  const readPersisted = () => createDecisionLog({ path: logPath }).readAll()
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  const setConfig = next => { liveConfig = next }
  const getConfig = () => liveConfig

  return {
    ctx, runtime, insights, session, agent, auditState, hook, logPath,
    capturedEntries, recordCalls, warnings, asks, sent, appended,
    run, readPersisted, cleanup, setConfig, getConfig,
  }
}

test('P2-4：audit 在 afterResponse 作废分支落盘完整 outputDiagnostics（截断时同时落 outputTruncation）', async () => {
  for (const truncated of [false, true]) {
    let env
    env = setupAuditReliability({
      finish: truncated ? 'max-tokens' : 'stop',
      reply: truncated ? '' : undefined,
      config: { reasoningEffort: 'high', maxResponseBytes: 65536 },
      onStreamClosed: () => {
        // 在途返回后切换审计策略配置：本地 check() 返回 stale（audit_settings_changed），触发 afterResponse 作废分支。
        env.setConfig({ ...env.getConfig(), auditFamilyPolicy: 'prefer_same' })
      },
    })
    try {
      await env.run()
      assert.equal(env.sent.length, 1, '应已发出一次在途 audit 请求')
      assert.equal(env.agent.injected.length, 0, '作废后意见不得交付主模型')
      const persisted = env.readPersisted().filter(r => r.kind === 'decision')
      assert.equal(persisted.length, 1, 'afterResponse 作废分支必须落盘一条决策记录')
      const row = persisted[0]
      assert.equal(row.status, 'stale')
      assert.equal(row.dispatched, true)
      assert.equal(row.advice, undefined)
      const od = row.outputDiagnostics
      assert.ok(od, '落盘记录必须包含 outputDiagnostics')
      assert.equal(od.hostVisibility, 'not_delivered')
      assert.equal(od.generationIntegrity, 'aborted')
      assert.equal(od.reasoningEffort, 'high')
      assert.equal(od.reasoningEffortSource, 'configured')
      assert.ok(Number.isSafeInteger(od.maxOutputTokens) && od.maxOutputTokens > 0)
      assert.ok(typeof od.maxOutputTokensSource === 'string' && od.maxOutputTokensSource !== '')
      assert.equal(od.maxResponseBytes, 65536)
      assert.ok(Number.isSafeInteger(od.hostMaxTokens), '原 response 的 hostMaxTokens 不得丢失')
      if (truncated) {
        assert.ok(Array.isArray(row.outputTruncation?.causes) && row.outputTruncation.causes.length > 0, 'truncated 响应必须同时落盘 outputTruncation')
      }
    } finally {
      env.cleanup()
    }
  }
})

test('P2-5：audit 内部 requestAdvisor reject 时记 dispatched:false / countFailureStat:true、不占日预算且可见文案不泄露异常原文', async () => {
  const secretMarker = 'internal-audit-reject-marker'
  const secretKey = SYNTHETIC_SK_TOKEN
  const env = setupAuditReliability({ config: { budgetMaxCallsPerDay: 10 } })
  try {
    // 真实链路注入：prepareCall 正常 resolve，但 advisor-client 读取 prepared.config 触发 getter 抛错（在 onDispatch 之前 reject）。
    env.ctx.llm.prepareCall = async () => ({
      get config() { throw new Error(secretMarker + ' ' + secretKey) },
      stream() { throw new Error('must not reach stream') },
    })
    const beforeDayCalls = env.runtime.budgetSnapshot(env.session.id).dayCalls
    await env.run()
    const afterDayCalls = env.runtime.budgetSnapshot(env.session.id).dayCalls

    assert.equal(env.sent.length, 0, 'getter 抛错时不得进入物理流式发送')
    assert.equal(afterDayCalls, beforeDayCalls, '异常 reject 不得占用日调用预算')
    assert.equal(afterDayCalls, 0)

    assert.equal(env.recordCalls.length, 1, '内部 catch 必须完成一次记账')
    const callArg = env.recordCalls[0].entry
    assert.equal(callArg.dispatched, false)
    assert.equal(callArg.countFailureStat, true)
    assert.equal(callArg.status, 'provider_error')
    assert.equal(callArg.failureKind, 'unknown')

    const persisted = env.readPersisted().filter(r => r.kind === 'decision')
    assert.equal(persisted.length, 1)
    assert.equal(persisted[0].status, 'provider_error')
    assert.equal(persisted[0].dispatched, false)
    const log = createDecisionLog({ path: env.logPath })
    assert.equal(log.dayTotals(persisted[0].day).calls, 0, '决策日志 dayTotals 也不计该未派发失败')

    assert.equal(env.warnings.length >= 1, true, '原始异常摘要应仅写入 logger.warn')
    assert.ok(env.warnings.some(args => JSON.stringify(args).includes(secretMarker)))
    assert.equal(env.appended.length >= 1, true, '必须写可见失败提示行')
    const noticeTexts = env.appended.map(a => String(a.message?.content?.[0]?.text ?? ''))
    for (const text of noticeTexts) {
      assert.ok(!text.includes(secretMarker), '可见提示不得包含原始 error.message 标记串')
      assert.ok(!text.includes(secretKey), '可见提示不得包含原始 error.message 中的密钥片段')
    }
    assert.ok(noticeTexts.some(text => text.includes('本轮没有给出意见')), '可见提示应使用固定失败模板')
  } finally {
    env.cleanup()
  }
})
