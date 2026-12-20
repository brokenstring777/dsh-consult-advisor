/**
 * audit 只读可见入口：
 * - /advisor status 在无登记时也显示显式独立复核的可用性（auditPolicy、路由、谱系策略）、用法与登记状态；
 * - 设置页「生效触发组合」区显示同一行只读提示，不加按钮、不调用 armAudit。
 */
import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import test from 'node:test'

import { createAdvisorCommand, renderAdvisorStatus } from '../src/advisor-command.js'
import { DEFAULTS } from '../src/config.js'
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
  })
}

test('status：无登记时仍显示 audit 可用性、策略、路由、谱系策略、用法与登记状态', () => {
  const text = statusOf()
  assert.match(text, /Explicit audit: available · auditPolicy=explicit · route=antigravity\/claude-opus-5-5 · lineage=prefer_different · usage: \/advisor audit marks the next message · registration: none/)
  assert.doesNotMatch(text, /audit=(pending|armed|in_flight|delivered|closed)/, '无登记时不得伪造现行状态')
})

test('status：关闭总开关 / auditPolicy=off / 谱系强制不同 / 已有登记分别如实显示', () => {
  assert.match(statusOf({ enabled: false }), /Explicit audit: unavailable \(advisor is off\)/)
  assert.match(statusOf({ auditPolicy: 'off' }), /Explicit audit: unavailable \(auditPolicy=off\)/)
  assert.match(statusOf({ auditFamilyPolicy: 'require_verified_different' }), /Explicit audit: blocked \(require_verified_different cannot be verified on this host/)
  assert.match(statusOf({ auditStatus: { state: 'pending' } }), /registration: pending/)
  assert.match(statusOf({ auditStatus: { state: 'closed', terminal: 'expired' } }), /registration: closed \(expired\)/)
  assert.match(statusOf({ provider: '', model: '' }), /Explicit audit: unavailable \(no advisor route configured\)/)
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
  const result = await cmd.handler({ rawInput: 'status', agent: { session: { id: 's-audit-entry' } } })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /Explicit audit: available · auditPolicy=explicit · route=antigravity\/claude-opus-5-5 · lineage=prefer_different/)
  assert.match(result.text, /usage: \/advisor audit marks the next message · registration: none/)
  assert.equal(armCalls, 0, 'status 必须只读，不得调用 armAudit')
})

test('设置页「生效触发组合」区显示只读 audit 提示，无按钮且不改登记逻辑', async () => {
  const harness = createReactHarness()
  let statsPayload = {
    totalCalls: 0, okCalls: 0, failedCalls: 0, proactiveCalls: 0, totalDurationMs: 0,
    inputTokens: 0, outputTokens: 0, totalTokens: 0, hasUsage: false, lastRoute: '', lastStatus: '', sessionCount: 0,
    recentTurns: { windowSize: 20, turns: 0, nudgeInjected: 0, nudgeFollowed: 0, nudgeSucceeded: 0, calls: 0 },
    auditRegistration: { active: 0, pending: 0, armed: 0, inFlight: 0, delivered: 0, closed: 0, sessions: 0 },
  }
  const mod = loadClientModule(harness.react, {
    fetch: async () => ({
      ok: true,
      status: 200,
      async json() { return { ok: true, global: statsPayload } },
    }),
  })
  const ctx = createCordisLikeCtx()
  const registrations = []
  const formState = {
    enabled: true,
    provider: 'antigravity',
    model: 'claude-opus-5-5',
    strategy: 'breakthrough',
    finalReview: false,
    auditPolicy: 'explicit',
    auditFamilyPolicy: 'prefer_different',
  }
  const formListeners = []
  const form = {
    getSnapshot: () => ({ status: 'ready', writable: true, value: { ...formState } }),
    subscribe: fn => { formListeners.push(fn); return () => {} },
    mutate: async () => true,
  }
  const modelsNamespace = { catalog: async () => ({ ok: true, value: { groups: [] } }) }
  ctx.provide('locale', { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', writable: true, value: { ...formState } }),
      subscribe: () => () => {},
      mutate: async () => true,
    }),
  })
  ctx.provide('remote', { models: modelsNamespace })
  ctx.provide('remote.models', modelsNamespace)
  ctx.provide('slots', {
    inject: (_name, cb) => cb(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })
  mod.apply(ctx)
  const section = registrations.find(r => r.meta.name === 'settings.section')
  assert.ok(section, '应注册 settings.section')
  let tree = harness.render(section.component, {})
  await flush()
  tree = harness.rerender()

  const trigger = findNodes(tree, n => n.props?.['data-section'] === 'triggers')[0]
  assert.ok(trigger, '设置页应显示生效触发组合区域')
  const lineNode = findNodes(trigger, n => n.props?.['data-audit-entry'] === 'true')[0]
  assert.ok(lineNode, '生效触发组合区应有 audit 只读入口一行')
  const text = collectText(trigger).join(' ')
  assert.match(text, /显式独立复核：可用/)
  assert.match(text, /通道：仅显式标记/)
  assert.match(text, /路由：antigravity\/claude-opus-5-5/)
  assert.match(text, /模型谱系：尽量不同/)
  assert.match(text, /用法：\/advisor audit 作用于下一条消息/)
  assert.match(text, /登记状态：当前无登记/)
  assert.doesNotMatch(text, /auditPolicy=|prefer_different|require_verified_different/, '设置页只读行不得直接暴露内部枚举键')
  assert.equal(findNodes(lineNode, n => n.type === 'button' || n.type === 'input' || n.type === 'select').length, 0, 'audit 入口不得带任何按钮/输入控件')

  // 统计接口报告有 1 条 pending 登记时，只读展示为已登记（不提供登记控件）
  statsPayload = { ...statsPayload, auditRegistration: { active: 1, pending: 1, armed: 0, inFlight: 0, delivered: 0, closed: 2, sessions: 3 } }
  harness.unmount()
  tree = harness.render(section.component, {})
  await flush()
  tree = harness.rerender()
  const trigger2 = findNodes(tree, n => n.props?.['data-section'] === 'triggers')[0]
  const text2 = collectText(trigger2).join(' ')
  assert.match(text2, /登记状态：已登记 1 条（待用 1 · 待收尾 0 · 复核中 0 · 待回应 0）/)

  // 谱系策略改为强制不同且未验证时，显示受限
  formState.auditFamilyPolicy = 'require_verified_different'
  harness.unmount()
  tree = harness.render(section.component, {})
  await flush()
  tree = harness.rerender()
  const trigger3 = findNodes(tree, n => n.props?.['data-section'] === 'triggers')[0]
  const text3 = collectText(trigger3).join(' ')
  assert.match(text3, /显式独立复核：受限（谱系无法核实，不外发）/)
  assert.match(text3, /模型谱系：必须核实不同/)
  assert.doesNotMatch(text3, /require_verified_different/, '受限原因也应使用人话而非内部枚举')
  harness.unmount()
  ctx.dispose()
})
