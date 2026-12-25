import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply } from '../index.js'
import { createAdvisorAsk } from '../src/advisor-ask.js'
import { createAdvisorCommand } from '../src/advisor-command.js'
import { createAdvisorState } from '../src/advisor-state.js'
import { normalizeConfig } from '../src/config.js'
import { createInsights } from '../src/insights.js'
import { createRuntime } from '../src/runtime.js'
import {
  SESSION_SCOPE_PROJECTION_KEY,
  createSessionScopeProjectionDefinition,
  foldSessionScopeEvent,
} from '../src/session-scope.js'
import { CONFIRM_LABEL, CONFIRM_QUESTION_ID, EDIT_QUESTION_ID } from '../src/consent.js'
import { SYNTHETIC_API_KEY_24, SYNTHETIC_SK_TOKEN } from './fixtures/synthetic-secrets.mjs'

const ADVICE = '1. Root cause — lock order differs across threads.\n2. Fix — acquire lock A before lock B and add a regression test.'

function baseEvents({
  humanText = '排查 /Users/alice/secret-proj/app.js 里的并发竞态，联系 alice@example.com',
  toolText = 'src/worker.js: lockB acquired before lockA',
  images,
} = {}) {
  const userContent = [{ type: 'text', text: humanText }]
  if (Array.isArray(images)) userContent.push(...images)
  return [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { role: 'user', content: userContent, source: { kind: 'user' } } },
    { seq: 3, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: '我先读一下 worker.js' }] } } },
    { seq: 4, type: 'tool/call', data: { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{"path":"/Users/alice/secret-proj/worker.js"}' } },
    { seq: 5, type: 'tool/result', data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: toolText }] } } },
  ]
}

function makeAgent({
  sessionId = 'sess-ask-1',
  origin,
  delegationDepth = 0,
  isSeeded = false,
  mainModel = { provider: 'local', model: 'main-model' },
} = {}) {
  let injectCalls = 0
  let currentModel = mainModel
  const header = { delegationDepth, isSeeded }
  if (origin !== undefined) header.origin = origin
  return {
    id: sessionId,
    session: { id: sessionId, header },
    model: {
      current: () => currentModel,
      set(next) { currentModel = next },
    },
    inject() {
      injectCalls += 1
      throw new Error('advisor ask must never call agent.inject()')
    },
    get injectCalls() { return injectCalls },
  }
}

function makeHarness({
  configPatch = {},
  events = baseEvents(),
  advisorOutput = ADVICE,
  streamImpl,
  prepareImpl,
  askImpl,
  answer,
  listModels,
} = {}) {
  let raw = {
    enabled: false,
    provider: '',
    model: '',
    confirmBeforeSend: false,
    decisionLogEnabled: false,
    ...configPatch,
  }
  const readNormalized = () => normalizeConfig(raw).config
  const calls = {
    asked: 0,
    prepared: [],
    streamed: [],
    recorded: [],
  }
  const insights = createInsights({
    readConfig: readNormalized,
    sessionUsage: sid => runtime.sessionUsageOf(sid),
  })
  const origRecord = insights.record.bind(insights)
  insights.record = entry => {
    calls.recorded.push(entry)
    return origRecord(entry)
  }
  const runtime = createRuntime({ insights })
  const ctx = {
    get: () => undefined,
    userQuestions: {
      async ask(req) {
        calls.asked += 1
        if (typeof askImpl === 'function') return askImpl(req, { getRaw: () => raw, setRaw: patch => { raw = { ...raw, ...patch } } })
        if (answer === undefined) throw new Error('no answerer')
        return { answers: [{ id: req.questions[0].id, selected: answer }] }
      },
    },
    llm: {
      ...(typeof listModels === 'function' ? { listModels } : {}),
      async prepareCall(cfg, signal) {
        calls.prepared.push({ ...cfg })
        if (typeof prepareImpl === 'function') return prepareImpl(cfg, signal)
        return {
          config: { ...cfg },
          async *stream(input) {
            calls.streamed.push(input)
            if (typeof streamImpl === 'function') {
              yield* streamImpl(input)
              return
            }
            yield { type: 'text-delta', index: 0, text: advisorOutput }
            yield { type: 'usage', usage: { inputTokens: 120, outputTokens: 45, totalTokens: 165 } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const askOnce = createAdvisorAsk({
    ctx,
    readConfig: () => readNormalized(),
    readConfigProblems: () => normalizeConfig(raw).problems,
    runtime,
    observeTurn: () => ({ events, overflow: false, turn: 1 }),
  })
  return {
    ctx,
    runtime,
    calls,
    askOnce,
    getRaw: () => raw,
    setRaw: patch => { raw = { ...raw, ...patch } },
  }
}

test('关闭态且未配置默认顾问模型时，/advisor ask 可显式点名成功且零工具、零 inject', async () => {
  const h = makeHarness({ configPatch: { enabled: false, provider: '', model: '' } })
  const agent = makeAgent()
  const res = await h.askOnce({
    agent,
    provider: 'openai',
    model: 'o3-pro',
    reasoningEffort: 'xhigh',
    focus: '检查锁顺序是否可能死锁',
  })
  assert.equal(res.kind, 'success')
  assert.match(res.text, /one-shot; conversation default advisor unchanged/)
  assert.match(res.text, /openai\/o3-pro/)
  assert.match(res.text, /effort=xhigh/)
  assert.ok(res.text.includes(ADVICE))
  assert.equal(agent.injectCalls, 0, '绝不得调用 agent.inject()')
  assert.equal(h.calls.prepared.length, 1)
  assert.equal(h.calls.prepared[0].provider, 'openai')
  assert.equal(h.calls.prepared[0].model, 'o3-pro')
  assert.equal(h.calls.prepared[0].reasoningEffort, 'xhigh')
  assert.equal(h.calls.streamed.length, 1)
  assert.deepEqual(h.calls.streamed[0].tools, [], '严守零工具契约 tools: []')
  assert.equal(h.calls.streamed[0].purpose, 'advisor')
  assert.equal(h.runtime.inFlight, 0, '结束后并发预占必须归零')
  // 验证记账口径与四通道兼容
  assert.equal(h.calls.recorded.length, 1)
  assert.equal(h.calls.recorded[0].channel, 'tool')
  assert.equal(h.calls.recorded[0].trigger, 'manual')
  assert.equal(h.calls.recorded[0].protocol, 'solve')
  assert.equal(h.calls.recorded[0].phase, 'solve')
  assert.equal(h.calls.recorded[0].route, 'openai/o3-pro')
  assert.equal(h.calls.recorded[0].dispatched, true)
  const stats = h.runtime.statsOf(agent.session.id)
  assert.equal(stats.totalCalls, 1)
  assert.equal(stats.okCalls, 1)
  assert.equal(stats.totalTokens, 165)
})

test('状态零污染：成功与失败路径均零写入 advisorState / rememberSelection / writeGlobal，投影零变更', async () => {
  const advisorState = createAdvisorState()
  advisorState.set('sess-ask-1', {
    enabled: false,
    provider: 'default-p',
    model: 'default-m',
    strategy: 'minimax',
    reasoningEffort: 'low',
    finalReview: true,
  })
  const revBefore = advisorState.revisionOf('sess-ask-1')
  const writes = []
  const sessionWrites = []
  const sessionResets = []
  const remembered = []
  const h = makeHarness({ configPatch: { enabled: false, provider: 'global-p', model: 'global-m' } })
  const cmd = createAdvisorCommand({
    readConfig: () => h.getRaw(),
    readSession: id => advisorState.get(id),
    writeSession: (id, patch) => { sessionWrites.push({ id, patch }); return advisorState.set(id, patch) },
    resetSession: id => { sessionResets.push(id); return advisorState.reset(id) },
    rememberSelection: async patch => { remembered.push(patch); return true },
    writeGlobal: async patch => { writes.push(patch); return true },
    askOnce: h.askOnce,
  })
  const agent = makeAgent({ sessionId: 'sess-ask-1' })

  const ok = await cmd.handler({ agent, rawInput: ' ask remote/strong --effort high check deadlock' })
  assert.equal(ok.kind, 'success')
  const failSame = await cmd.handler({ agent, rawInput: ' ask local/main-model check self' })
  assert.equal(failSame.kind, 'error')
  const failBad = await cmd.handler({ agent, rawInput: ' ask <provider>/<model> check bad' })
  assert.equal(failBad.kind, 'error')

  assert.equal(advisorState.revisionOf('sess-ask-1'), revBefore, 'advisorState 版本不得变化')
  assert.deepEqual(advisorState.get('sess-ask-1'), {
    enabled: false,
    provider: 'default-p',
    model: 'default-m',
    strategy: 'minimax',
    reasoningEffort: 'low',
    finalReview: true,
  })
  assert.deepEqual(sessionWrites, [], '绝不调用 writeSession')
  assert.deepEqual(sessionResets, [], '绝不调用 resetSession')
  assert.deepEqual(remembered, [], '绝不调用 rememberSelection')
  assert.deepEqual(writes, [], '绝不调用 writeGlobal')

  // 验证会话投影折叠：command/run + command/done(success) 返回原状态同一引用、rev 不变
  const projDef = createSessionScopeProjectionDefinition()
  const initialState = projDef.init()
  const runEv = {
    type: 'command/run',
    data: { commandId: 'cmd-ask-1', name: 'advisor', args: ' ask remote/strong --effort high check deadlock', source: { kind: 'user' } },
  }
  const afterRun = foldSessionScopeEvent(initialState, runEv)
  assert.equal(afterRun, initialState, 'command/run 必须原样返回原状态引用')
  const afterDone = foldSessionScopeEvent(afterRun, {
    type: 'command/done',
    data: { commandId: 'cmd-ask-1', kind: 'success', text: ok.text },
  })
  assert.equal(afterDone, initialState, 'command/done 必须原样返回原状态引用')
  assert.equal(afterDone.rev, 0)
})

test('前置校验：缺 agent/sessionId、非顶层子代理、同主模型、路由策略拦截、空对话、无 owner 消息', async () => {
  const h = makeHarness({ configPatch: { routeContract: 'single-dispatch', routeTransport: '' } })

  // 1) 无 agent / 无 sessionId
  assert.equal((await h.askOnce({ provider: 'p', model: 'm', focus: 'hi' })).kind, 'error')
  assert.equal((await h.askOnce({ agent: { session: {} }, provider: 'p', model: 'm', focus: 'hi' })).kind, 'error')

  // 2) 子代理 / 非顶层
  for (const agent of [
    makeAgent({ origin: 'subagent' }),
    makeAgent({ delegationDepth: 1 }),
    makeAgent({ isSeeded: true }),
    { id: 's-no-header', session: { id: 's-no-header' }, model: { current: () => ({ provider: 'a', model: 'b' }) } },
  ]) {
    const res = await h.askOnce({ agent, provider: 'remote', model: 'strong', focus: 'check' })
    assert.equal(res.kind, 'error')
    assert.match(res.text, /top-level/)
  }

  // 3) 同主模型拒绝（含大小写归一化）
  const sameAgent = makeAgent({ mainModel: { provider: 'OpenAI', model: 'o3-pro' } })
  const sameRes = await h.askOnce({ agent: sameAgent, provider: 'openai', model: 'o3-pro', focus: 'check' })
  assert.equal(sameRes.kind, 'error')
  assert.match(sameRes.text, /same_model_as_main/)

  // 4) 路由策略检查（antigravity 在 single-dispatch 下要求 cli 传输）
  const blockedRoute = await h.askOnce({ agent: makeAgent(), provider: 'antigravity', model: 'gemini-4-neon', focus: 'check' })
  assert.equal(blockedRoute.kind, 'error')
  assert.match(blockedRoute.text, /antigravity_requires_cli_transport/)
  assert.equal(h.calls.streamed.length, 0, '前置拦截必须零派发')

  // 5) 空对话
  const hEmpty = makeHarness({ events: [] })
  const emptyRes = await hEmpty.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'check' })
  assert.equal(emptyRes.kind, 'error')
  assert.match(emptyRes.text, /empty_conversation/)
  assert.equal(hEmpty.calls.streamed.length, 0)

  // 6) 违反 requireOwnerSource
  const hNoOwner = makeHarness({
    configPatch: { requireOwnerSource: true },
    events: [
      { seq: 1, type: 'turn/start', data: { turn: 1 } },
      { seq: 2, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: 'system prompt reply' }] } } },
    ],
  })
  const noOwnerRes = await hNoOwner.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'check' })
  assert.equal(noOwnerRes.kind, 'error')
  assert.match(noOwnerRes.text, /no_owner_user_message/)
  assert.equal(hNoOwner.calls.streamed.length, 0)
})

test('focus 码点上限：精确计 Unicode 码点（含非 BMP emoji），超限拒发并按 focus_too_long 记账', async () => {
  const h = makeHarness({ configPatch: { maxFocusCodePoints: 2048 } })
  const agent = makeAgent()

  // 恰好 2048 个非 BMP emoji（UTF-16 长度为 4096，但 Unicode 码点数为 2048）必须放行
  const exactOk = await h.askOnce({ agent, provider: 'remote', model: 'strong', focus: '🔍'.repeat(2048) })
  assert.equal(exactOk.kind, 'success')
  assert.equal(h.calls.streamed.length, 1)

  // 2049 码点必须拒绝，零派发并记录 focus_too_long (dispatched: false)
  const overRes = await h.askOnce({ agent, provider: 'remote', model: 'strong', focus: '🔍'.repeat(2049) })
  assert.equal(overRes.kind, 'error')
  assert.match(overRes.text, /focus_too_long/)
  assert.match(overRes.text, /2049/)
  assert.match(overRes.text, /2048/)
  assert.equal(h.calls.streamed.length, 1, '超限后不得派发')
  const lastRec = h.calls.recorded.at(-1)
  assert.equal(lastRec.reason, 'focus_too_long')
  assert.equal(lastRec.dispatched, false)
  assert.deepEqual(lastRec.focusLimit, { actualCodePoints: 2049, maxCodePoints: 2048, excessCodePoints: 1 })
  // 预算计数不受未派发早退污染
  assert.equal(h.runtime.statsOf(agent.session.id).totalCalls, 1)

  // 可配范围收敛在 [256, 8192]
  const hCustom = makeHarness({ configPatch: { maxFocusCodePoints: 100 } })
  const clampedOk = await hCustom.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'a'.repeat(256) })
  assert.equal(clampedOk.kind, 'success', '低于 256 的配置按 256 下限收敛')
  const clampedFail = await hCustom.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'a'.repeat(257) })
  assert.equal(clampedFail.kind, 'error')
  assert.match(clampedFail.text, /focus_too_long/)
})

test('安全管线：secretPolicy=block 拦 focus 与对话敏感凭据；redactBeforeSend 脱敏；privacyTier=summary 去工具输出', async () => {
  // 1) focus 含高置信密钥被 secretPolicy=block 拦截
  const hFocusSecret = makeHarness({ configPatch: { secretPolicy: 'block' } })
  const resFocus = await hFocusSecret.askOnce({
    agent: makeAgent(),
    provider: 'remote',
    model: 'strong',
    focus: `请检查这个令牌 ${SYNTHETIC_SK_TOKEN}`,
  })
  assert.equal(resFocus.kind, 'error')
  assert.match(resFocus.text, /blocked_content/)
  assert.equal(hFocusSecret.calls.streamed.length, 0)
  assert.equal(hFocusSecret.calls.recorded.at(-1).status, 'blocked_content')
  assert.equal(hFocusSecret.calls.recorded.at(-1).dispatched, false)

  // 2) 对话含高置信密钥被 secretPolicy=block 拦截
  const hConvSecret = makeHarness({
    configPatch: { secretPolicy: 'block' },
    events: baseEvents({ toolText: `API_KEY=${SYNTHETIC_API_KEY_24}` }),
  })
  const resConv = await hConvSecret.askOnce({
    agent: makeAgent(),
    provider: 'remote',
    model: 'strong',
    focus: '看看哪里报错',
  })
  assert.equal(resConv.kind, 'error')
  assert.match(resConv.text, /blocked_content/)
  assert.equal(hConvSecret.calls.streamed.length, 0)

  // 3) redactBeforeSend=true 脱敏路径/邮箱，secretPolicy=mask 原地打码
  const hRedact = makeHarness({
    configPatch: { redactBeforeSend: true, secretPolicy: 'mask' },
    events: baseEvents({ toolText: `token=${SYNTHETIC_API_KEY_24}` }),
  })
  const resRedact = await hRedact.askOnce({
    agent: makeAgent(),
    provider: 'remote',
    model: 'strong',
    focus: '核查路径与认证逻辑',
  })
  assert.equal(resRedact.kind, 'success')
  const sentText = hRedact.calls.streamed[0].messages[0].content[0].text
  assert.ok(!sentText.includes('/Users/alice/secret-proj'), '路径必须脱敏')
  assert.ok(!sentText.includes('alice@example.com'), '邮箱必须脱敏')
  assert.ok(!sentText.includes(SYNTHETIC_API_KEY_24), '高置信凭据必须打码')

  // 4) privacyTier=summary 剔除工具结果与工具参数
  const hSummary = makeHarness({ configPatch: { privacyTier: 'summary', redactBeforeSend: false } })
  const resSummary = await hSummary.askOnce({
    agent: makeAgent(),
    provider: 'remote',
    model: 'strong',
    focus: '纯文字回顾',
  })
  assert.equal(resSummary.kind, 'success')
  const summaryText = hSummary.calls.streamed[0].messages[0].content[0].text
  assert.ok(!summaryText.includes('lockB acquired before lockA'), 'summary 档不得外发工具结果')
  assert.match(summaryText, /Privacy tier: summary/)

  // 5) outboundImagesEnabled=false 图片闸门关闭时不外发图片，并标注 images_missing
  const fakeImg = { type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' }
  const hImgGate = makeHarness({
    configPatch: { outboundImagesEnabled: false, redactBeforeSend: false },
    events: baseEvents({ images: [fakeImg] }),
  })
  const resImg = await hImgGate.askOnce({
    agent: makeAgent(),
    provider: 'remote',
    model: 'strong',
    focus: '检查页面问题',
  })
  assert.equal(resImg.kind, 'success')
  const imgBlocks = hImgGate.calls.streamed[0].messages[0].content.filter(b => b.type === 'image')
  assert.equal(imgBlocks.length, 0, '图片闸门关闭时必须零图片外发')
  assert.match(resImg.text, /images_missing/, '图片被闸门过滤时应如实提示覆盖缺口')
})

test('confirmBeforeSend=true：同意、改稿、拒绝三路径，以及确认期间修改安全设置触发 stale', async () => {
  // 1) 同意发送
  const hApprove = makeHarness({ configPatch: { confirmBeforeSend: true }, answer: ['发送这一次'] })
  const ok = await hApprove.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: '确认发送测试' })
  assert.equal(ok.kind, 'success')
  assert.equal(hApprove.calls.asked, 1)
  assert.equal(hApprove.calls.streamed.length, 1)

  // 2) 改稿后发送（二次确认）
  let editStep = 0
  const hEdit = makeHarness({
    configPatch: { confirmBeforeSend: true },
    askImpl: async () => {
      editStep += 1
      if (editStep === 1) {
        return {
          answers: [
            { id: CONFIRM_QUESTION_ID, selected: [CONFIRM_LABEL] },
            { id: EDIT_QUESTION_ID, selected: [], custom: 'EDITED_PAYLOAD_ONLY: check race condition' },
          ],
        }
      }
      return { answers: [{ id: CONFIRM_QUESTION_ID, selected: [CONFIRM_LABEL] }] }
    },
  })
  const editedOk = await hEdit.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: '原始焦点' })
  assert.equal(editedOk.kind, 'success')
  assert.equal(hEdit.calls.asked, 2, '改稿后需走一次只读终审确认')
  assert.equal(hEdit.calls.streamed.length, 1)
  assert.ok(hEdit.calls.streamed[0].messages[0].content[0].text.includes('EDITED_PAYLOAD_ONLY'))
  assert.equal(hEdit.calls.recorded.at(-1).edited, true)

  // 2b) 改稿中含高置信密钥且 secretPolicy=block -> 拦截零派发
  const hEditBlocked = makeHarness({
    configPatch: { confirmBeforeSend: true, secretPolicy: 'block' },
    askImpl: async () => ({
      answers: [
        { id: CONFIRM_QUESTION_ID, selected: [CONFIRM_LABEL] },
        { id: EDIT_QUESTION_ID, selected: [], custom: `EDITED_WITH_SECRET ${SYNTHETIC_SK_TOKEN}` },
      ],
    }),
  })
  const editBlocked = await hEditBlocked.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: '安全改稿测试' })
  assert.equal(editBlocked.kind, 'error')
  assert.match(editBlocked.text, /blocked_content/)
  assert.equal(hEditBlocked.calls.streamed.length, 0)

  // 3) 拒绝发送（零派发，不污染 autoChannelDeclined 与 turnKey）
  const hDecline = makeHarness({ configPatch: { confirmBeforeSend: true }, answer: ['不发送'] })
  const declineAgent = makeAgent()
  const declined = await hDecline.askOnce({ agent: declineAgent, provider: 'remote', model: 'strong', focus: '拒绝测试' })
  assert.equal(declined.kind, 'error')
  assert.match(declined.text, /not_confirmed/)
  assert.equal(hDecline.calls.streamed.length, 0)
  assert.equal(hDecline.runtime.autoChannelDeclined(declineAgent.session), false, '拒绝一次性 ask 不得静默关闭自动通道')
  assert.equal(hDecline.runtime.promptCountOf(`${declineAgent.session.id}#1`), 0, '不消耗普通工具的 turnKey 计数')

  // 4) 确认期间修改 privacyTier（安全设置变更）-> fail-closed stale，零派发
  const hStale = makeHarness({
    configPatch: { confirmBeforeSend: true, privacyTier: 'full' },
    askImpl: async (req, { setRaw }) => {
      setRaw({ privacyTier: 'summary' })
      return { answers: [{ id: req.questions[0].id, selected: ['发送这一次'] }] }
    },
  })
  const staleRes = await hStale.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: '检查改配置作废' })
  assert.equal(staleRes.kind, 'error')
  assert.match(staleRes.text, /stale/)
  assert.match(staleRes.text, /dispatch_scope_changed/)
  assert.equal(hStale.calls.streamed.length, 0, '确认期间改安全设置必须零派发')
})

test('并发满拒绝、预算超限拦截、预占句柄在成功与异常路径均被结算', async () => {
  // 1) 并发已满
  const hBusy = makeHarness({ configPatch: { maxConcurrentPerProfile: 1 } })
  const held = hBusy.runtime.beginRequest()
  const busyRes = await hBusy.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'busy check' })
  hBusy.runtime.endRequest(held)
  assert.equal(busyRes.kind, 'error')
  assert.match(busyRes.text, /busy/)
  assert.equal(hBusy.calls.streamed.length, 0)
  assert.equal(hBusy.runtime.activeRequestStats('sess-ask-1').length, 0)

  // 2) 预算超限（确认前即拦截）
  const hBudget = makeHarness({ configPatch: { confirmBeforeSend: true, budgetMaxCallsPerSession: 1 }, answer: ['发送这一次'] })
  const agent = makeAgent()
  const first = await hBudget.askOnce({ agent, provider: 'remote', model: 'strong', focus: 'first call' })
  assert.equal(first.kind, 'success')
  assert.equal(hBudget.calls.asked, 1)
  const second = await hBudget.askOnce({ agent, provider: 'remote', model: 'strong', focus: 'second call' })
  assert.equal(second.kind, 'error')
  assert.match(second.text, /budget/)
  assert.equal(hBudget.calls.asked, 1, '预算拦截在确认卡之前发生，不打扰用户')
  assert.equal(hBudget.calls.streamed.length, 1)

  // 3) 异常路径（流抛错）同样释放全部预占句柄，runtime.inFlight 归零
  const hThrow = makeHarness({
    streamImpl: async function* () {
      throw new Error('upstream boom')
    },
  })
  const settledCalls = []
  const origSettleDispatches = hThrow.runtime.settleDispatches.bind(hThrow.runtime)
  hThrow.runtime.settleDispatches = handles => {
    settledCalls.push(Array.isArray(handles) ? handles.length : 0)
    return origSettleDispatches(handles)
  }
  const throwRes = await hThrow.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'boom' })
  assert.equal(throwRes.kind, 'error')
  assert.equal(hThrow.runtime.inFlight, 0, '流抛错后并发槽必须完全归还')
  assert.ok(settledCalls.length >= 1, 'finally 必须调用 settleDispatches')

  // 4) 极端路径：prepareCall 同步抛出不可捕获前，reserve 已占住；验证 inFlight 归零
  const hPrepareThrow = makeHarness({
    prepareImpl: async () => { throw Object.assign(new Error('network down'), { code: 'ECONNRESET' }) },
  })
  const prepRes = await hPrepareThrow.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'prep fail' })
  assert.equal(prepRes.kind, 'error')
  assert.equal(hPrepareThrow.runtime.inFlight, 0)
})

test('流式等待期间收到新人工输入取消或超时：零送达、照记已派发用量、不消耗 stuckNudgeFollow', async () => {
  // 1) 新人工输入触发取消
  const agent = makeAgent({ sessionId: 'sess-cancel' })
  const hCancel = makeHarness({
    configPatch: { strategy: 'breakthrough' },
    streamImpl: async function* () {
      yield { type: 'text-delta', index: 0, text: 'halfway advice' }
      yield { type: 'usage', usage: { inputTokens: 80, outputTokens: 20, totalTokens: 100 } }
      hCancel.runtime.cancelAgent(agent)
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  // 在本轮种一个活跃的 stuckNudge 事件，验证 /advisor ask 绝不消耗或误归因它
  for (const ev of [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'fix build' }] } },
    { type: 'tool/result', data: { isError: true, message: { role: 'tool', isError: true, content: [{ type: 'text', text: 'err 1' }] } } },
    { type: 'tool/result', data: { isError: true, message: { role: 'tool', isError: true, content: [{ type: 'text', text: 'err 2' }] } } },
  ]) hCancel.runtime.recordSessionEvent(agent.session, ev, 100)
  const stuck = hCancel.runtime.stuckStateOf(agent.session, hCancel.getRaw())
  if (stuck) hCancel.runtime.noteStuckNudgeInjected(agent.session, stuck)
  const wasInjectedBefore = hCancel.runtime.wasStuckNudgeInjected(agent.session)

  const cancelRes = await hCancel.askOnce({ agent, provider: 'remote', model: 'strong', focus: '中途取消测试' })
  assert.equal(cancelRes.kind, 'error')
  assert.match(cancelRes.text, /cancelled/)
  assert.ok(!cancelRes.text.includes('halfway advice'), '取消后必须零送达')
  assert.equal(hCancel.runtime.inFlight, 0)
  assert.equal(hCancel.runtime.statsOf('sess-cancel').totalTokens, 100, '已派发用量照记')
  assert.equal(hCancel.runtime.wasStuckNudgeInjected(agent.session), wasInjectedBefore, '绝不消耗 stuckNudgeFollow')
  assert.equal(hCancel.runtime.requestCountOf('sess-cancel#1'), 0, '不干扰普通工具 turnKey 计数')

  // 2) invocation.signal 取消
  const ac = new AbortController()
  const hSig = makeHarness({
    streamImpl: async function* () {
      yield { type: 'text-delta', index: 0, text: 'ignored text' }
      ac.abort(new Error('user aborted'))
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const sigRes = await hSig.askOnce({ agent: makeAgent(), signal: ac.signal, provider: 'remote', model: 'strong', focus: 'abort test' })
  assert.equal(sigRes.kind, 'error')
  assert.match(sigRes.text, /cancelled/)
  assert.ok(!sigRes.text.includes('ignored text'))
  assert.equal(hSig.runtime.inFlight, 0)

  // 3) 请求超时
  const hTimeout = makeHarness({
    configPatch: { requestTimeoutMs: 30 },
    streamImpl: async function* (input) {
      await new Promise((resolve) => {
        input.signal.addEventListener('abort', resolve, { once: true })
      })
    },
  })
  const toRes = await hTimeout.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'timeout test' })
  assert.equal(toRes.kind, 'error')
  assert.match(toRes.text, /timeout/)
  assert.equal(hTimeout.runtime.inFlight, 0)
})

test('结果呈现：NO_CONCERNS 如实显示、残缺/截断完整标注、空输出清晰报错、不污染 stuckNudge', async () => {
  // 1) NO_CONCERNS
  const hNc = makeHarness({ advisorOutput: 'NO_CONCERNS' })
  const ncRes = await hNc.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'review this' })
  assert.equal(ncRes.kind, 'success')
  assert.match(ncRes.text, /NO_CONCERNS/)
  assert.match(ncRes.text, /no substantive concerns/)
  assert.equal(hNc.calls.recorded.at(-1).outcome, 'no_concerns')

  // 2) 空输出（带思考链消耗 token 提示）
  const hEmptyOut = makeHarness({
    streamImpl: async function* () {
      yield { type: 'usage', usage: { inputTokens: 50, outputTokens: 400, totalTokens: 450 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const emptyOutRes = await hEmptyOut.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'empty out' })
  assert.equal(emptyOutRes.kind, 'error')
  assert.match(emptyOutRes.text, /empty_output/)
  assert.match(emptyOutRes.text, /400/)

  // 3) 上游 max_tokens 截断（带正文 -> success + 截断与 partial 提示）
  const hTrunc = makeHarness({
    streamImpl: async function* () {
      yield { type: 'text-delta', index: 0, text: '1. Partial finding before token limit...' }
      yield { type: 'finish', reason: { kind: 'max-tokens' } }
    },
  })
  const truncRes = await hTrunc.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'trunc test' })
  assert.equal(truncRes.kind, 'success')
  assert.match(truncRes.text, /Partial review:.*max_tokens/)
  assert.match(truncRes.text, /Output truncated:/)
  assert.ok(truncRes.text.includes('Partial finding before token limit...'))

  // 4) 本地 maxResponseBytes 裁剪
  const hLocalClip = makeHarness({
    configPatch: { maxResponseBytes: 4096 },
    advisorOutput: 'A'.repeat(6000),
  })
  const clipRes = await hLocalClip.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'clip test' })
  assert.equal(clipRes.kind, 'success')
  assert.match(clipRes.text, /local_clip/)
  assert.match(clipRes.text, /Output truncated:/)

  // 5) 顾问违规发射工具调用 -> invalid_output 错误
  const hToolEmit = makeHarness({
    streamImpl: async function* () {
      yield { type: 'tool-call-start', index: 0, name: 'bash' }
    },
  })
  const toolEmitRes = await hToolEmit.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'zero tool check' })
  assert.equal(toolEmitRes.kind, 'error')
  assert.match(toolEmitRes.text, /advisor_emitted_tool_call/)

  // 6) 流中途报错但已收到部分正文 -> 保留已收正文并如实标注 partial (stream_failed)
  const hStreamPartial = makeHarness({
    streamImpl: async function* () {
      yield { type: 'text-delta', index: 0, text: '1. Partial advice before stream drop.' }
      throw new Error('socket reset')
    },
  })
  const partialRes = await hStreamPartial.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'stream drop test' })
  assert.equal(partialRes.kind, 'success')
  assert.match(partialRes.text, /Partial review:.*stream_failed/)
  assert.ok(partialRes.text.includes('Partial advice before stream drop.'))
  assert.equal(hStreamPartial.runtime.inFlight, 0)
})

test('插件集成：通过 apply() 注册的 /advisor ask 端到端可用，零状态写入且不干扰本对话默认顾问', async () => {
  const registeredCommands = []
  const projections = new Map()
  const projStates = new WeakMap()
  const streamed = []
  const settingsWrites = []
  const ctx = {
    get: name => {
      if (name === 'sessionProjections') {
        return {
          async register(def) {
            projections.set(def.key, def)
            return {
              stateOf: s => projStates.get(s),
              dispose: () => {},
            }
          },
        }
      }
      if (name === 'settings') {
        return {
          async mutate(id, ops) { settingsWrites.push({ id, ops }) },
          invalidate() {},
        }
      }
      return undefined
    },
    tools: {
      include: () => () => {},
      register() { throw new Error('must not register globally') },
    },
    agents: { list: () => [], get: () => undefined },
    commands: {
      register(def) {
        registeredCommands.push(def)
        return () => {}
      },
    },
    systemPrompt: {
      section: () => () => {},
      context: () => () => {},
    },
    userQuestions: {
      async ask() { throw new Error('confirmBeforeSend is false') },
    },
    llm: {
      async prepareCall(cfg) {
        return {
          config: { ...cfg },
          async *stream(input) {
            streamed.push(input)
            yield { type: 'text-delta', index: 0, text: 'Check edge case N=0.' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
    listeners: [],
    on(event, listener) {
      this.listeners.push({ event, listener })
      return () => {}
    },
    logger: { info() {}, warn() {}, error() {} },
  }

  const dispose = apply(ctx, {
    enabled: false,
    provider: '',
    model: '',
    confirmBeforeSend: false,
    decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    const cmd = registeredCommands.find(c => c.name === 'advisor')
    assert.ok(cmd, '/advisor 命令应已注册')
    assert.match(cmd.input.hint, /ask <provider>\/<model> \[--effort <level>\] <focus>/)

    const agent = makeAgent({ sessionId: 'sess-e2e', mainModel: { provider: 'local', model: 'fast' } })
    const emitSession = ev => {
      const def = projections.get(SESSION_SCOPE_PROJECTION_KEY)
      if (def) {
        const prev = projStates.get(agent.session) ?? def.init()
        projStates.set(agent.session, def.apply(prev, ev))
      }
      for (const l of ctx.listeners) {
        if (l.event === 'session/event') l.listener(agent.session, ev)
      }
    }
    for (const ev of baseEvents()) emitSession(ev)

    const projBefore = projStates.get(agent.session) ?? projections.get(SESSION_SCOPE_PROJECTION_KEY).init()
    const runEv = {
      type: 'command/run',
      data: { commandId: 'e2e-ask-1', name: 'advisor', args: ' ask remote/opus --effort high check edge cases', source: { kind: 'user' } },
    }
    emitSession(runEv)
    const res = await cmd.handler({ agent, rawInput: runEv.data.args })
    emitSession({ type: 'command/done', data: { commandId: 'e2e-ask-1', kind: res.kind, text: res.text } })

    assert.equal(res.kind, 'success')
    assert.ok(res.text.includes('Check edge case N=0.'))
    assert.equal(streamed.length, 1)
    assert.deepEqual(streamed[0].tools, [])
    assert.equal(agent.injectCalls, 0)
    assert.equal(settingsWrites.length, 0, '不得写全局 settings')
    assert.equal(projStates.get(agent.session), projBefore, '会话投影保持原引用零变更')

    // /advisor status 仍显示本对话关闭且未配置默认顾问
    const status = await cmd.handler({ agent, rawInput: ' status' })
    assert.equal(status.kind, 'success')
    assert.match(status.text, /Advisor: off for this conversation/)
    assert.match(status.text, /No advisor model is configured for this conversation/)
  } finally {
    dispose()
  }
})

test('C3 诊断衔接：仅结构化思考块无正文走统一排查文案且零思考原文泄漏', async () => {
  const SECRET_COT = 'SECRET_REASONING_TRACE_7f3a_should_never_leak'
  const dir = mkdtempSync(join(tmpdir(), 'advisor-ask-c3-'))
  const diagFile = join(dir, 'route-diag.log')
  const prevDiag = process.env.CONSULT_ADVISOR_DIAG
  const prevDiagFile = process.env.CONSULT_ADVISOR_DIAG_FILE
  process.env.CONSULT_ADVISOR_DIAG = '1'
  process.env.CONSULT_ADVISOR_DIAG_FILE = diagFile
  try {
    const h = makeHarness({
      streamImpl: async function* () {
        yield { type: 'block-start', index: 0, block: { type: 'reasoning' } }
        yield { type: 'reasoning-delta', index: 0, delta: SECRET_COT }
        yield { type: 'block-end', index: 0, block: { type: 'reasoning' } }
        yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 120, reasoningTokens: 88, totalTokens: 308 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    const res = await h.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'reasoning only' })
    assert.equal(res.kind, 'error')
    assert.match(res.text, /empty_output/)
    assert.match(res.text, /观测到 \d+ 字符思考输出/)
    assert.match(res.text, /含 88 个思考 token/)
    assert.match(res.text, /上游消耗了 120 个输出 token/)
    assert.match(res.text, /reasoningEffort/)
    assert.equal(res.text.includes(SECRET_COT), false, '错误文案不得包含思考原文')

    const diag = readFileSync(diagFile, 'utf8')
    assert.match(diag, /route_invalid/)
    assert.match(diag, /"reasoningObserved":true/)
    assert.match(diag, /"reasoningChars":\d+/)
    assert.equal(diag.includes(SECRET_COT), false, '诊断日志不得包含思考原文')
  } finally {
    if (prevDiag === undefined) delete process.env.CONSULT_ADVISOR_DIAG
    else process.env.CONSULT_ADVISOR_DIAG = prevDiag
    if (prevDiagFile === undefined) delete process.env.CONSULT_ADVISOR_DIAG_FILE
    else process.env.CONSULT_ADVISOR_DIAG_FILE = prevDiagFile
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C3 诊断衔接：429 带 Retry-After 时错误文案透出退避秒数并记入 route_failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-ask-c3-429-'))
  const diagFile = join(dir, 'route-diag.log')
  const prevDiag = process.env.CONSULT_ADVISOR_DIAG
  const prevDiagFile = process.env.CONSULT_ADVISOR_DIAG_FILE
  process.env.CONSULT_ADVISOR_DIAG = '1'
  process.env.CONSULT_ADVISOR_DIAG_FILE = diagFile
  try {
    const h = makeHarness({
      streamImpl: async function* () {
        yield {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: {
              status: 429,
              message: 'Too Many Requests',
              headers: new Headers({ 'Retry-After': '18' }),
            },
          },
        }
      },
    })
    const res = await h.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'rate limited' })
    assert.equal(res.kind, 'error')
    assert.match(res.text, /建议约 18 秒后重试或切换顾问路由/)
    assert.match(res.text, /rate_limited/)

    const diag = readFileSync(diagFile, 'utf8')
    assert.match(diag, /route_failure/)
    assert.match(diag, /"retryAfterSeconds":18/)
  } finally {
    if (prevDiag === undefined) delete process.env.CONSULT_ADVISOR_DIAG
    else process.env.CONSULT_ADVISOR_DIAG = prevDiag
    if (prevDiagFile === undefined) delete process.env.CONSULT_ADVISOR_DIAG_FILE
    else process.env.CONSULT_ADVISOR_DIAG_FILE = prevDiagFile
    rmSync(dir, { recursive: true, force: true })
  }
})

test('C3 文案收紧：partial && NO_CONCERNS 标注仅限残缺范围，不冒充完整放行', async () => {
  const h = makeHarness({
    streamImpl: async function* () {
      yield { type: 'text-delta', index: 0, text: 'NO_CONCERNS' }
      yield { type: 'finish', reason: { kind: 'max-tokens' } }
    },
  })
  const res = await h.askOnce({ agent: makeAgent(), provider: 'remote', model: 'strong', focus: 'partial no concerns' })
  assert.equal(res.kind, 'success')
  assert.match(res.text, /Partial review:.*max_tokens/)
  assert.match(res.text, /NO_CONCERNS \(within partial scope; not a full clearance\)\./)
  assert.doesNotMatch(res.text, /NO_CONCERNS \(advisor reported no substantive concerns\)\./)
})
