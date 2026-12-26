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
