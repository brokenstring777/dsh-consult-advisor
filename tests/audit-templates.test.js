import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { apply } from '../index.js'
import {
  createAdvisorCommand,
  parseAdvisorCommand,
  renderAdvisorStatus,
} from '../src/advisor-command.js'
import { createAuditState } from '../src/advisor-state.js'
import {
  AUDIT_CAPACITY,
  AUDIT_OUTPUT_CONTRACT,
  AUDIT_STAGE_BLIND_NOTE,
  AUDIT_TEMPLATE_CHECKLISTS,
  AUDIT_TEMPLATES,
  buildAuditStageNote,
  normalizeAuditTemplate,
  parseAuditOpinion,
  renderAuditOpinionText,
} from '../src/audit-protocol.js'
import { armAudit, buildAuditSummary, createAuditHook } from '../src/audit.js'
import { buildConversation } from '../src/conversation.js'
import { createDecisionLog, normalizeAuditMeta } from '../src/decision-log.js'
import { buildEvidencePack } from '../src/evidence-pack.js'
import { createInsights } from '../src/insights.js'
import { buildAdvisorPolicy } from '../src/policy.js'
import { createRuntime } from '../src/runtime.js'
import {
  createSessionScopeProjectionDefinition,
  foldSessionScopeEvent,
  overrideFromProjectionState,
} from '../src/session-scope.js'

const ROUTE = { enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }
const MAIN_MODEL = { provider: 'local-main', model: 'main-model' }

const BASE_CONFIG = {
  enabled: true,
  provider: ROUTE.provider,
  model: ROUTE.model,
  pilotPreset: '',
  strategy: 'breakthrough',
  scope: 'all',
  mainModels: [],
  finalReview: true,
  routeContract: 'allow-unverified',
  routeTransport: '',
  routeSandbox: false,
  reasoningEffort: '',
  maxOutputTokens: 2048,
  maxConversationBytes: 120000,
  maxResponseBytes: 32768,
  reviewProfile: 'general',
  confirmBeforeSend: false,
  confirmationTimeoutMs: 120000,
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
  auditFamilyPolicy: 'prefer_different',
  auditTimeoutMs: 100000,
  auditMarkTtlMs: 1800000,
}

function makeOpinionJson(overrides = {}) {
  return JSON.stringify({
    v: 1,
    stage: 'blind',
    status: 'opinion',
    judgment: 'Review the trust boundary and state cleanup before merging.',
    alternatives: [
      { claim: 'Bounded fallback handles empty input', for: ['E1'], against: ['E2'], falsifier: 'Inspect E3' },
    ],
    risks: [
      {
        id: 'R1',
        severity: 'blocker',
        consequence: 'Missing permission guard lets unauthorized callers mutate state.',
        refs: ['E1'],
        window: 'before release',
        irreversiblePoint: 'deployment',
        check: 'verify auth guard in E1',
      },
    ],
    missing: [],
    uncertainty: 'medium',
    externalCheck: ['run security test suite'],
    checks: [
      { key: 'secret_exposure', state: 'met', refs: ['E2'] },
      { key: 'auth_boundary', state: 'gap', refs: ['E1', 'E3'] },
      { key: 'trust_and_supply_chain', state: 'na', refs: [] },
      { key: 'fail_closed_defaults', state: 'unknown', refs: [] },
      { key: 'input_injection', state: 'met', refs: ['E1'] },
    ],
    ...overrides,
  })
}

function makeEvents(mainReply = '主模型本轮答案 A：已经完成修改。') {
  return [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'Audit auth boundary and input handling.' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'read', arguments: { path: 'src/auth.js', secretArg: 'args-must-not-leak' } } },
    { seq: 4, type: 'tool/result', data: { message: { source: { callId: 'c1' }, content: [{ type: 'text', text: 'export function checkAuth(req) { return Boolean(req.token) }' }] } } },
    { seq: 5, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: mainReply }] } } },
    { seq: 6, type: 'user/message', data: { id: 'u2', source: { kind: 'user' }, content: [{ type: 'text', text: 'Confirm if any security gaps remain.' }] } },
    { seq: 7, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: mainReply }] } } },
  ]
}

function setupAuditEnv({
  template = 'security',
  reply = makeOpinionJson(),
  mainReply,
  config = BASE_CONFIG,
  consent,
  decisionLogPath,
} = {}) {
  const calls = []
  const consentCalls = []
  const injected = []
  const appended = []
  const insights = decisionLogPath
    ? createInsights({ readConfig: () => ({ decisionLogEnabled: true, decisionLogPath }) })
    : undefined
  const runtime = createRuntime({ insights })
  const auditState = createAuditState()
  const session = {
    id: `s-tpl-${template}`,
    header: { delegationDepth: 0, isSeeded: false },
    append(type, message, opts) {
      appended.push({ type, message, opts })
      return { seq: appended.length }
    },
  }
  const events = makeEvents(mainReply)
  for (const ev of events) runtime.recordSessionEvent(session, ev, 100)
  const agent = {
    session,
    model: { current: () => MAIN_MODEL },
    inject(message) { injected.push(message) },
  }
  const ctx = {
    calls,
    consentCalls,
    get: () => undefined,
    logger: { info() {}, warn() {}, error() {} },
    userQuestions: {
      async ask(input) {
        consentCalls.push(input)
        if (typeof consent === 'function') return consent(input, consentCalls.length)
        return { answers: [{ id: input.questions[0].id, selected: ['发送这一次'] }] }
      },
    },
    llm: {
      async prepareCall(route) {
        calls.push({ kind: 'prepare', route })
        return {
          config: { ...route },
          async *stream(request) {
            calls.push({ kind: 'stream', request })
            yield { type: 'text-delta', index: 0, text: reply }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const marked = armAudit({
    config,
    route: ROUTE,
    auditState,
    sessionId: session.id,
    mode: 'mark',
    template,
  })
  assert.equal(marked.kind, 'success')
  auditState.onHumanMessage(session.id, 'u2')
  const hook = createAuditHook({
    ctx,
    readConfig: () => config,
    routeOf: () => ROUTE,
    runtime,
    auditState,
  })
  return { ctx, runtime, auditState, session, agent, hook, calls, consentCalls, injected, appended }
}

// --- 1. 命令解析与状态展示 ---

test('命令解析：audit 支持 general/security/architecture/release 模板与 on/mark 形式，非法参数仍判 bad', () => {
  assert.deepEqual(parseAdvisorCommand('audit'), { action: 'audit', template: 'general' })
  assert.deepEqual(parseAdvisorCommand('audit on'), { action: 'audit', template: 'general' })
  assert.deepEqual(parseAdvisorCommand('audit mark'), { action: 'audit', template: 'general' })
  assert.deepEqual(parseAdvisorCommand('audit general'), { action: 'audit', template: 'general' })
  assert.deepEqual(parseAdvisorCommand('audit security'), { action: 'audit', template: 'security' })
  assert.deepEqual(parseAdvisorCommand('audit SECURITY'), { action: 'audit', template: 'security' })
  assert.deepEqual(parseAdvisorCommand('audit on architecture'), { action: 'audit', template: 'architecture' })
  assert.deepEqual(parseAdvisorCommand('audit mark RELEASE'), { action: 'audit', template: 'release' })

  assert.deepEqual(parseAdvisorCommand('audit off'), { action: 'audit-revoke' })
  assert.deepEqual(parseAdvisorCommand('audit cancel'), { action: 'audit-revoke' })
  assert.deepEqual(parseAdvisorCommand('audit revoke'), { action: 'audit-revoke' })
  assert.deepEqual(parseAdvisorCommand('audit clear'), { action: 'audit-revoke' })
  assert.deepEqual(parseAdvisorCommand('audit status'), { action: 'audit-status' })
  assert.deepEqual(parseAdvisorCommand('audit show'), { action: 'audit-status' })

  for (const bad of [
    'audit nonsense',
    'audit security extra',
    'audit on nonsense',
    'audit mark security extra',
    'audit off security',
    'audit status release',
  ]) {
    const res = parseAdvisorCommand(bad)
    assert.equal(res.action, 'bad', `${bad} 必须判为 bad`)
    assert.equal(res.text, bad)
  }
})

test('命令处理器与状态展示：透传 template 给 armAudit，renderAdvisorStatus 仅在活跃非 general 时展示模板', async () => {
  const armedCalls = []
  const cmd = createAdvisorCommand({
    readConfig: () => ({ ...BASE_CONFIG }),
    readSession: () => ({ enabled: true, provider: ROUTE.provider, model: ROUTE.model }),
    writeSession: (_id, patch) => patch,
    resetSession: () => {},
    armAudit: input => {
      armedCalls.push(input)
      return { kind: 'success', text: `ok:${input.mode}:${input.template}` }
    },
  })
  assert.ok(cmd.input.hint.includes('audit [general|security|architecture|release|off|status]'))

  const secRes = await cmd.handler({ agent: { session: { id: 's1' } }, rawInput: ' audit security' })
  assert.equal(secRes.kind, 'success')
  assert.equal(armedCalls[0].mode, 'mark')
  assert.equal(armedCalls[0].template, 'security')

  const badRes = await cmd.handler({ agent: { session: { id: 's1' } }, rawInput: ' audit nonsense' })
  assert.equal(badRes.kind, 'error')
  assert.ok(badRes.text.includes('audit [general|security|architecture|release|off|status]'))

  // renderAdvisorStatus：活跃非 general 才追加 template=；general / none / closed 保持原样
  const baseState = {
    enabled: true,
    provider: ROUTE.provider,
    model: ROUTE.model,
    auditPolicy: 'explicit',
    auditFamilyPolicy: 'prefer_different',
  }
  const activeSec = renderAdvisorStatus({ ...baseState, auditStatus: { state: 'pending', template: 'security' } })
  assert.match(activeSec, /Explicit audit:.*registration: pending · template=security/)

  const activeArmed = renderAdvisorStatus({ ...baseState, auditStatus: { state: 'armed', template: 'release' } })
  assert.match(activeArmed, /Explicit audit:.*registration: armed · template=release/)

  const activeGeneral = renderAdvisorStatus({ ...baseState, auditStatus: { state: 'pending', template: 'general' } })
  assert.doesNotMatch(activeGeneral, /template=/)

  const closedSec = renderAdvisorStatus({
    ...baseState,
    auditStatus: { state: 'closed', terminal: 'resolved', template: 'security' },
  })
  assert.doesNotMatch(closedSec, /template=/)
})

// --- 2. 状态机与 armAudit 模板切换 ---

test('状态机与 armAudit：mark 写入模板、同模板 already_pending、异模板原地更新 updated_pending、活跃态拒绝 busy', () => {
  let clock = 1000
  const auditState = createAuditState({ now: () => clock })
  assert.equal(auditState.statusOf('s').template, 'general')

  // 非法模板被 armAudit 拒绝，不落状态机
  const bad = armAudit({ config: BASE_CONFIG, route: ROUTE, auditState, sessionId: 's', mode: 'mark', template: 'bogus' })
  assert.equal(bad.kind, 'error')
  assert.equal(auditState.statusOf('s').state, 'none')

  // 首次标记 security
  const m1 = armAudit({ config: BASE_CONFIG, route: ROUTE, auditState, sessionId: 's', mode: 'mark', template: 'security' })
  assert.equal(m1.kind, 'success')
  assert.match(m1.text, /template: security/)
  assert.equal(auditState.statusOf('s').state, 'pending')
  assert.equal(auditState.statusOf('s').template, 'security')
  const firstExpiry = auditState.statusOf('s').expiresAt

  // 同模板重复标记 → already_pending
  const rSame = auditState.mark('s', BASE_CONFIG.auditMarkTtlMs, { template: 'security' })
  assert.equal(rSame.ok, true)
  assert.equal(rSame.status, 'already_pending')
  assert.equal(auditState.statusOf('s').template, 'security')

  // pending 态切换为不同模板 → 原地 updated_pending 并刷新有效期
  clock = 5000
  const mSwitch = armAudit({
    config: BASE_CONFIG,
    route: ROUTE,
    auditState,
    sessionId: 's',
    mode: 'mark',
    template: 'architecture',
  })
  assert.equal(mSwitch.kind, 'success')
  assert.match(mSwitch.text, /updated pending mark.*architecture/i)
  assert.equal(auditState.statusOf('s').state, 'pending')
  assert.equal(auditState.statusOf('s').template, 'architecture')
  assert.ok(auditState.statusOf('s').expiresAt > firstExpiry, '切换模板应刷新有效期')

  // status 文案回显当前模板
  const stPending = armAudit({ config: BASE_CONFIG, route: ROUTE, auditState, sessionId: 's', mode: 'status' })
  assert.match(stPending.text, /\[template: architecture\]/)

  // armed / in_flight / delivered 态拒绝覆盖且保持原模板不变
  auditState.onHumanMessage('s', 'm1')
  assert.equal(auditState.statusOf('s').state, 'armed')
  assert.match(armAudit({ config: BASE_CONFIG, route: ROUTE, auditState, sessionId: 's', mode: 'status' }).text, /\[template: architecture\]/)
  const armedBusy = auditState.mark('s', BASE_CONFIG.auditMarkTtlMs, { template: 'release' })
  assert.equal(armedBusy.ok, false)
  assert.equal(armedBusy.status, 'busy')
  assert.equal(auditState.statusOf('s').template, 'architecture')

  auditState.claim('s', 1)
  assert.match(armAudit({ config: BASE_CONFIG, route: ROUTE, auditState, sessionId: 's', mode: 'status' }).text, /\[template: architecture\]/)
  assert.equal(auditState.mark('s', BASE_CONFIG.auditMarkTtlMs, { template: 'security' }).status, 'busy')

  auditState.deliver('s', { riskIds: ['R1'], route: 'p/m', decisionId: 'd-1' })
  assert.match(armAudit({ config: BASE_CONFIG, route: ROUTE, auditState, sessionId: 's', mode: 'status' }).text, /\[template: architecture\]/)
  assert.equal(auditState.mark('s', BASE_CONFIG.auditMarkTtlMs, { template: 'general' }).status, 'busy')
  assert.equal(auditState.statusOf('s').template, 'architecture')
})

// --- 3. 协议定义、stage 槽位与盲审隔离 ---

test('协议定义与阶段尾注：general 逐字不变，三套领域清单各 5 项且位于 stage 槽位、零改动 system prompt', () => {
  assert.deepEqual(AUDIT_TEMPLATES, ['general', 'security', 'architecture', 'release'])
  assert.equal(normalizeAuditTemplate('  SeCuRiTy '), 'security')
  assert.equal(normalizeAuditTemplate('unknown'), undefined)

  assert.equal(buildAuditStageNote(), AUDIT_STAGE_BLIND_NOTE)
  assert.equal(buildAuditStageNote('general'), AUDIT_STAGE_BLIND_NOTE)
  assert.equal(AUDIT_TEMPLATE_CHECKLISTS.general.length, 0)

  const expected = {
    security: ['auth_boundary', 'input_injection', 'secret_exposure', 'fail_closed_defaults', 'trust_and_supply_chain'],
    architecture: ['module_boundaries', 'state_invariants', 'compatibility_contract', 'failure_isolation', 'verification_leverage'],
    release: ['version_and_artifacts', 'rollback_and_migration', 'breaking_changes', 'ci_and_regression_gates', 'docs_and_changelog'],
  }

  for (const [template, keys] of Object.entries(expected)) {
    const items = AUDIT_TEMPLATE_CHECKLISTS[template]
    assert.equal(items.length, 5)
    assert.ok(items.length < AUDIT_CAPACITY.checks)
    assert.deepEqual(items.map(i => i.key), keys)

    const note = buildAuditStageNote(template)
    assert.ok(note.startsWith(AUDIT_STAGE_BLIND_NOTE))
    assert.ok(note.includes(`[Domain checklist: ${template}]`))
    for (const key of keys) {
      assert.ok(note.includes(`- ${key}:`), `${template} 尾注必须包含 ${key}`)
    }
  }
})

test('盲审隔离不变量与改稿保护：替换主答不影响 pack.version；用户改稿裁剪后仍保留领域清单 stage 槽位', async () => {
  const packA = buildEvidencePack(buildConversation(makeEvents('主模型答案 Alpha')).messages)
  const packB = buildEvidencePack(buildConversation(makeEvents('主模型答案 Beta：完全不同')).messages)
  assert.equal(packA.version, packB.version, '替换主模型回复绝不能影响盲包版本')

  // 改稿截断：把 maxConversationBytes 设小，验证 stage 槽位中的领域检查清单仍受 requiredTail 保护
  const env = setupAuditEnv({
    template: 'architecture',
    config: { ...BASE_CONFIG, maxConversationBytes: 4200, maxConversationBytesExplicit: true },
    consent: async (input, callIndex) => {
      if (callIndex === 1) {
        return {
          answers: [{ id: input.questions[0].id, selected: ['发送这一次'] }],
          editedText: '### [E1 · task_anchor] User\n' + 'x'.repeat(6000),
        }
      }
      return { answers: [{ id: input.questions[0].id, selected: ['发送这一次'] }] }
    },
  })
  await env.hook({ agent: env.agent, turn: 1, signal: new AbortController().signal })

  const streamCall = env.calls.find(c => c.kind === 'stream')
  assert.ok(streamCall, '应完成一次派发')
  assert.equal(streamCall.request.system, buildAdvisorPolicy('general', 'audit'), '不得改动 audit system prompt')
  const sentPayload = streamCall.request.messages[0].content[0].text
  assert.ok(sentPayload.includes('[Domain checklist: architecture]'), '改稿裁剪后仍必须保留领域检查清单')
  assert.ok(sentPayload.includes('- module_boundaries:'))
  assert.ok(sentPayload.includes('- verification_leverage:'))
  assert.ok(sentPayload.includes(AUDIT_OUTPUT_CONTRACT))
  assert.equal(sentPayload.includes('主模型本轮答案'), false)
  assert.equal(sentPayload.includes('args-must-not-leak'), false)
})

// --- 4. 解析与漏检护栏 ---

test('parseAuditOpinion & renderAuditOpinionText：完整 5 项按 gap→unknown→met→na 排序；漏报补齐并标 checklist_incomplete', () => {
  // 1) 完整返回 5 项（含大小写与重复 key 去重）
  const completeRaw = makeOpinionJson({
    checks: [
      { key: 'secret_exposure', state: 'met', refs: ['E2'] },
      { key: 'AUTH_BOUNDARY', state: 'gap', refs: ['E1', 'E3'] },
      { key: 'auth_boundary', state: 'met', refs: ['E2'] }, // 重复项：保留首条 gap
      { key: 'trust_and_supply_chain', state: 'na', refs: [] },
      { key: 'fail_closed_defaults', state: 'unknown', refs: [] },
      { key: 'input_injection', state: 'met', refs: ['E1'] },
    ],
  })
  const complete = parseAuditOpinion(completeRaw, { evidenceIds: ['E1', 'E2', 'E3'], template: 'security' })
  assert.equal(complete.ok, true)
  assert.equal(complete.template, 'security')
  assert.deepEqual(complete.missingChecks, [])
  assert.equal(complete.partialReasons.includes('checklist_incomplete'), false)
  assert.equal(complete.opinion.checks.length, 5)
  assert.equal(complete.opinion.checks.find(c => c.key === 'auth_boundary').state, 'gap', '重复 key 必须保留首条')

  const renderedComplete = renderAuditOpinionText(complete, { template: 'security' })
  assert.ok(renderedComplete.startsWith('Audit template: security\n'))
  const idxGap = renderedComplete.indexOf('- auth_boundary=gap (refs E1, E3)')
  const idxUnknown = renderedComplete.indexOf('- fail_closed_defaults=unknown')
  const idxMet = renderedComplete.indexOf('- secret_exposure=met (refs E2)')
  const idxNa = renderedComplete.indexOf('- trust_and_supply_chain=na')
  assert.ok(idxGap > 0 && idxGap < idxUnknown && idxUnknown < idxMet && idxMet < idxNa, '必须按 gap → unknown → met → na 排序')

  // 2) 漏报 3 项 + 伪造 E99 引用 → 补齐 unknown (omitted by advisor) 并标 checklist_incomplete + refs_dropped
  const partialRaw = makeOpinionJson({
    checks: [
      { key: 'auth_boundary', state: 'gap', refs: ['E1', 'E99'] },
      { key: 'input_injection', state: 'met', refs: ['E1'] },
    ],
  })
  const partial = parseAuditOpinion(partialRaw, { evidenceIds: ['E1', 'E2'], template: 'security' })
  assert.equal(partial.ok, true)
  assert.deepEqual(partial.missingChecks, ['secret_exposure', 'fail_closed_defaults', 'trust_and_supply_chain'])
  assert.ok(partial.partialReasons.includes('checklist_incomplete'))
  assert.ok(partial.partialReasons.includes('refs_dropped'))
  assert.deepEqual(partial.opinion.checks.find(c => c.key === 'auth_boundary').refs, ['E1'])
  const omitted = partial.opinion.checks.find(c => c.key === 'secret_exposure')
  assert.deepEqual(omitted, { key: 'secret_exposure', state: 'unknown', refs: [], missing: true })

  const renderedPartial = renderAuditOpinionText(partial, { template: 'security' })
  assert.ok(renderedPartial.includes('- secret_exposure=unknown (omitted by advisor)'))
  assert.ok(renderedPartial.includes('- fail_closed_defaults=unknown (omitted by advisor)'))
  assert.ok(renderedPartial.includes('- trust_and_supply_chain=unknown (omitted by advisor)'))

  // 3) status === 'insufficient' 时漏报不加 checklist_incomplete
  const insufficientRaw = makeOpinionJson({ status: 'insufficient', checks: [] })
  const insuff = parseAuditOpinion(insufficientRaw, { evidenceIds: ['E1'], template: 'release' })
  assert.equal(insuff.status, 'insufficient')
  assert.equal(insuff.missingChecks.length, 5)
  assert.equal(insuff.partialReasons.includes('checklist_incomplete'), false)

  // 4) general 模板 100% 保持原行为
  const gen = parseAuditOpinion(partialRaw, { evidenceIds: ['E1', 'E2'], template: 'general' })
  assert.deepEqual(gen.missingChecks, [])
  assert.equal(gen.partialReasons.includes('checklist_incomplete'), false)
  const genText = renderAuditOpinionText(gen)
  assert.equal(genText.includes('Audit template:'), false)
  assert.ok(genText.includes('Checklist: auth_boundary=gap; input_injection=met'))
})

// --- 5. 端到端 createAuditHook、摘要上限、决策日志白名单与 index.js 接线 ---

test('createAuditHook 端到端：强制确认卡展示模板名、漏检标 Partial audit、decision-log 白名单落盘', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-c1-log-'))
  const decisionLogPath = join(dir, 'decisions.jsonl')
  try {
    const partialReply = makeOpinionJson({
      checks: [
        { key: 'auth_boundary', state: 'gap', refs: ['E1'] },
        { key: 'input_injection', state: 'met', refs: ['E1'] },
      ],
    })
    const env = setupAuditEnv({
      template: 'security',
      reply: partialReply,
      config: { ...BASE_CONFIG, confirmBeforeSend: false },
      decisionLogPath,
    })

    await env.hook({ agent: env.agent, turn: 1, signal: new AbortController().signal })

    // 即使 confirmBeforeSend: false 也必须强制整包确认，且确认卡顶部提示标出模板名
    assert.equal(env.consentCalls.length, 1, '领域模板审计仍必须强制整包确认')
    const confirmQuestion = env.consentCalls[0].questions[0]
    assert.ok(
      String(confirmQuestion.question ?? '').includes('模板：security（5 项领域检查清单）'),
      `确认卡主文案应展示模板名：${confirmQuestion.question}`,
    )

    // 仅单次派发、零工具、system prompt 未变
    assert.equal(env.calls.filter(c => c.kind === 'stream').length, 1)
    const streamReq = env.calls.find(c => c.kind === 'stream').request
    assert.deepEqual(streamReq.tools, [])
    assert.equal(streamReq.system, buildAdvisorPolicy('general', 'audit'))
    assert.ok(streamReq.messages[0].content[0].text.includes('[Domain checklist: security]'))

    // 交付行带 Partial audit: checklist_incomplete、模板名与漏报提示
    assert.equal(env.injected.length, 1)
    const delivered = env.injected[0]
    assert.ok(delivered.source.summary.includes('template=security'))
    assert.ok(delivered.source.summary.length <= 120)
    const body = delivered.content[0].text
    assert.ok(body.includes('Independent audit [security] (partial: checklist_incomplete)'))
    assert.ok(body.includes('[Partial audit: checklist_incomplete.'))
    assert.ok(body.includes('Audit template: security'))
    assert.ok(body.includes('- auth_boundary=gap (refs E1)'))
    assert.ok(body.includes('- secret_exposure=unknown (omitted by advisor)'))

    // decision-log 白名单记录 audit.template 与 checklist_incomplete
    assert.equal(existsSync(decisionLogPath), true)
    const entries = readFileSync(decisionLogPath, 'utf8')
      .split(/\r?\n/)
      .filter(line => line.trim() !== '')
      .map(line => JSON.parse(line))
    const decision = entries.find(e => e.kind === 'decision')
    assert.ok(decision)
    assert.equal(decision.audit.template, 'security')
    assert.ok(decision.audit.partial.includes('checklist_incomplete'))

    // normalizeAuditMeta 白名单防线：合法模板保留，非法模板拒绝，未传模板不凭空写入
    assert.equal(normalizeAuditMeta({ template: 'release', partial: ['checklist_incomplete'] }).template, 'release')
    assert.deepEqual(normalizeAuditMeta({ template: 'release', partial: ['checklist_incomplete'] }).partial, ['checklist_incomplete'])
    assert.equal(normalizeAuditMeta({ template: 'arbitrary free text' }).template, undefined)
    assert.equal(Object.hasOwn(normalizeAuditMeta({ protocol: 'audit' }), 'template'), false)

    // 决策日志写入侧验证
    const log = createDecisionLog({ path: join(dir, 'whitelist.jsonl') })
    log.append({
      kind: 'decision',
      channel: 'audit',
      status: 'ok',
      audit: { protocol: 'audit', stage: 'blind', template: 'evil_injection', partial: ['checklist_incomplete', 'bogus'] },
    })
    const [written] = log.readAll()
    assert.equal(written.audit.template, undefined)
    assert.deepEqual(written.audit.partial, ['checklist_incomplete'])

    // buildAuditSummary 超长路由下仍不超过 120 字符且保留 outcome / unresolved / disagreed / template
    const longSummary = buildAuditSummary({
      outcome: 'audit',
      stage: 'blind',
      unresolved: 2,
      disagreed: 1,
      template: 'architecture',
      route: `very-long-provider-${'p'.repeat(50)}/very-long-model-${'m'.repeat(50)}`,
    })
    assert.ok(longSummary.length <= 120)
    assert.ok(longSummary.includes('outcome=audit'))
    assert.ok(longSummary.includes('unresolved=2'))
    assert.ok(longSummary.includes('disagreed=1'))
    assert.ok(longSummary.includes('template=architecture'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('index.js 接线与会话投影零污染：/advisor audit security 透传模板且不修改会话作用域与 rev', async () => {
  // 1) 验证 index.js 注册的 /advisor 命令把 template 透传到 armAudit 与 auditState
  let registeredCmd
  const ctx = {
    config: { enabled: false, provider: ROUTE.provider, model: ROUTE.model, decisionLogEnabled: false },
    logger: { info() {}, warn() {}, error() {} },
    on: () => () => {},
    waterfall: () => () => {},
    inject: () => () => {},
    commands: {
      register(def) { registeredCmd = def; return () => {} },
    },
    tools: { register: () => () => {} },
    agents: { get: () => undefined, list: () => [] },
    sessionProjections: { register: () => () => {} },
  }
  const dispose = apply(ctx, ctx.config)
  try {
    assert.ok(registeredCmd, '应注册 /advisor 命令')
    const agent = { session: { id: 's-index-wire' } }
    assert.equal((await registeredCmd.handler({ agent, rawInput: ' on' })).kind, 'success')
    const marked = await registeredCmd.handler({ agent, rawInput: ' audit security' })
    assert.equal(marked.kind, 'success')
    assert.match(marked.text, /template: security/)
    const status = await registeredCmd.handler({ agent, rawInput: ' audit status' })
    assert.equal(status.kind, 'success')
    assert.match(status.text, /\[template: security\]/)
    const fullStatus = await registeredCmd.handler({ agent, rawInput: ' status' })
    assert.match(fullStatus.text, /Explicit audit:.*registration: pending · template=security/)
  } finally {
    if (typeof dispose === 'function') dispose()
  }

  // 2) 会话投影零污染：foldSessionScopeEvent 对所有 /advisor audit 模板命令原样返回原状态引用
  const definition = createSessionScopeProjectionDefinition()
  let state = definition.init()
  const run = (args, id) => ({ type: 'command/run', data: { name: 'advisor', args, commandId: id, source: { kind: 'user' } } })
  const done = id => ({ type: 'command/done', data: { commandId: id, kind: 'success', text: 'ok' } })
  state = foldSessionScopeEvent(state, run(' session model custom-gpt/gpt-6.2-sol', 'c0'))
  state = foldSessionScopeEvent(state, done('c0'))
  const revBefore = state.rev

  for (const [idx, args] of [
    ' audit',
    ' audit security',
    ' audit on architecture',
    ' audit mark release',
    ' audit off',
    ' audit status',
  ].entries()) {
    const cid = `audit-${idx}`
    const afterRun = foldSessionScopeEvent(state, run(args, cid))
    assert.equal(afterRun, state, `command/run (${args}) 必须返回原引用`)
    const afterDone = foldSessionScopeEvent(afterRun, done(cid))
    assert.equal(afterDone, state, `command/done (${args}) 必须返回原引用`)
    assert.equal(afterDone.rev, revBefore)
  }
  assert.deepEqual(overrideFromProjectionState(state), { provider: 'custom-gpt', model: 'gpt-6.2-sol' })
})
