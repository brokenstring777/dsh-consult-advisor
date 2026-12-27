/**
 * 第二批 UX 修复回归：
 * 1. 胶囊写操作与全局 configForms 只读/unavailable 解耦，仅 props.locked 锁定；
 * 2. 巡检失败统一接入 AdvisorReviewRow（人话标题/尾注、无引用忽略、一键恢复，且不外发顾问）；
 * 3. /stats 透传白名单 modelEfforts，胶囊档位与审阅行降档回退真实支持档位；
 * 4. DSH Go advisor-model 面板按会话隔离 pickerStep，并用 readModelInfo 读取真实思考档位。
 */
import './helpers/tmp-home.js'
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  collectText,
  createCordisLikeCtx,
  findNodes,
  flush,
  loadClientModule,
} from './client-harness.mjs'
import { buildConversation } from '../src/conversation.js'
import { failureText } from '../src/failure.js'
import { buildProactiveFailureMessage } from '../src/proactive.js'
import { STATS_ROUTE_PATH, registerStatsRoute } from '../src/probe.js'
import { createDshGoHost } from '../src/dsh-go/host.js'
import { advisorModelPickerView, advisorPanelView } from '../src/dsh-go/views.js'

function createMultiHarness() {
  const active = new Map()
  let rendering = null
  let stateCursor = 0
  let effectCursor = 0
  let pendingEffects = []

  const createElement = (type, props, ...children) => ({ type, props: props || {}, children })

  const useState = initial => {
    const inst = rendering
    const idx = stateCursor++
    if (!(idx in inst.states)) inst.states[idx] = typeof initial === 'function' ? initial() : initial
    const setState = updater => {
      if (inst.unmounted) return
      const prev = inst.states[idx]
      const next = typeof updater === 'function' ? updater(prev) : updater
      if (!Object.is(prev, next)) inst.states[idx] = next
    }
    return [inst.states[idx], setState]
  }

  const useRef = initial => {
    const inst = rendering
    const idx = stateCursor++
    if (!(idx in inst.states)) inst.states[idx] = { current: initial }
    return inst.states[idx]
  }

  const useEffect = (fn, deps) => {
    const inst = rendering
    const idx = effectCursor++
    const prev = inst.effects[idx]
    const changed = prev === undefined
      || deps === undefined
      || deps.length !== prev.deps.length
      || deps.some((dep, i) => !Object.is(dep, prev.deps[i]))
    if (changed) pendingEffects.push({ inst, idx, fn, deps: deps ? [...deps] : undefined })
  }

  const useSyncExternalStore = (_subscribe, getSnapshot) => getSnapshot()

  const react = { createElement, useState, useRef, useEffect, useSyncExternalStore }

  const render = (key, Component, props) => {
    let inst = active.get(key)
    if (!inst) {
      inst = { states: [], effects: [], unmounted: false }
      active.set(key, inst)
    }
    rendering = inst
    stateCursor = 0
    effectCursor = 0
    pendingEffects = []
    const tree = Component(props)
    rendering = null
    for (const eff of pendingEffects.splice(0)) {
      const prev = eff.inst.effects[eff.idx]
      if (prev && typeof prev.cleanup === 'function') prev.cleanup()
      const cleanup = eff.fn()
      eff.inst.effects[eff.idx] = { deps: eff.deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined }
    }
    return tree
  }

  const unmount = key => {
    const inst = active.get(key)
    if (!inst) return
    inst.unmounted = true
    active.delete(key)
    for (const eff of inst.effects) {
      if (eff && typeof eff.cleanup === 'function') eff.cleanup()
    }
  }

  const unmountAll = () => {
    for (const key of [...active.keys()]) unmount(key)
  }

  return { react, render, unmount, unmountAll }
}

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    async json() { return data },
  }
}

const BASE_FORM_VALUE = {
  provider: 'p',
  model: 'm',
  reasoningEffort: 'high',
  strategy: 'breakthrough',
  confirmBeforeSend: false,
  auditPolicy: 'explicit',
}

const CATALOG_WITH_REASONING = [
  {
    id: 'p',
    name: 'Provider P',
    models: [
      { id: 'm', name: 'Model M', reasoning: { efforts: ['low', 'medium', 'high'] } },
      { id: 'm2', name: 'Model M2', reasoning: { efforts: ['medium', 'high'] } },
    ],
  },
]

function createClientSetup(options = {}) {
  const harness = createMultiHarness()
  const calls = { commands: [], fetch: [], stats: [], probe: [], quote: [] }
  const fetchImpl = async (url, init) => {
    const href = String(url)
    calls.fetch.push(href)
    if (href.includes('/plugins/consult-advisor/stats')) {
      calls.stats.push(href)
      const payload = typeof options.statsPayload === 'function'
        ? options.statsPayload(href)
        : (options.statsPayload || { ok: true, session: { totalCalls: 0, activeRequests: [] }, global: { totalCalls: 0 } })
      return Promise.resolve(payload).then(jsonResponse)
    }
    if (href.includes('/plugins/consult-advisor/test')) {
      calls.probe.push(href)
      return jsonResponse({ ok: true, status: 'ok', durationMs: 120 })
    }
    return jsonResponse({ ok: false }, 404)
  }
  const mod = loadClientModule(harness.react, { fetch: fetchImpl })
  const ctx = createCordisLikeCtx()
  const registrations = []
  let formMutations = 0
  const formSnapshot = options.formSnapshot || { status: 'ready', writable: true, value: { ...BASE_FORM_VALUE } }
  const catalogGroups = options.catalogGroups || CATALOG_WITH_REASONING

  ctx.provide('locale', { getSnapshot: () => ({ active: options.locale || 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('uiConversation', { events: { register: () => () => {} } })
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => formSnapshot,
      subscribe: () => () => {},
      mutate: async () => { formMutations += 1; return true },
    }),
  })
  const modelsNamespace = { catalog: async () => ({ ok: true, value: { groups: catalogGroups } }) }
  const commandsNamespace = {
    async execute(sessionId, line) {
      calls.commands.push({ sessionId, line })
      if (typeof options.executeImpl === 'function') options.executeImpl(sessionId, line)
      return { ok: true, value: {} }
    },
  }
  ctx.provide('remote', { models: modelsNamespace, commands: commandsNamespace })
  ctx.provide('remote.models', modelsNamespace)
  ctx.provide('remote.commands', commandsNamespace)
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })
  mod.apply(ctx)

  const capsule = registrations.find(r => r.meta.name === 'conversation.input.right')
  const nodeReg = registrations.find(r => r.meta.name === 'conversation.chat.node' && r.meta.key === 'advisor-review')
  const tailReg = registrations.find(r => r.meta.name === 'conversation.chat.turnTail' && r.meta.id === 'consult-advisor')
  assert.ok(capsule && nodeReg && tailReg, '胶囊、审阅行与尾注均应注册')

  const close = () => {
    harness.unmountAll()
    ctx.dispose()
  }
  const mountCapsule = async (key, props) => {
    let tree = harness.render(key, capsule.component, props)
    await flush()
    tree = harness.render(key, capsule.component, props)
    await flush()
    return harness.render(key, capsule.component, props)
  }

  return { harness, mod, calls, capsule, nodeReg, tailReg, mountCapsule, close, getFormMutations: () => formMutations }
}

function capsuleProps(overrides = {}) {
  const projection = {
    enabled: false,
    provider: 'p',
    model: 'm',
    reasoningEffort: 'high',
    strategy: 'breakthrough',
    finalReview: false,
    ...(overrides.projection || {}),
  }
  const rest = { ...overrides }
  delete rest.projection
  return {
    locked: false,
    sessionId: 'sess-1',
    useSession: selector => selector({ subagent: null }),
    useProjection: key => (key === 'consultAdvisorSession' ? projection : null),
    ...rest,
  }
}

function rerenderCapsule(setup, props) {
  return setup.harness.render('capsule', setup.capsule.component, props)
}

async function settleCapsule(setup, props) {
  await flush()
  await flush()
  return rerenderCapsule(setup, props)
}

function fieldButton(tree, field) {
  return findNodes(tree, n => n.props?.['data-field'] === field)[0]
}

function actionButton(tree, action) {
  return findNodes(tree, n => n.type === 'button' && n.props?.['data-action'] === action)[0]
}

function clickTrigger(tree) {
  const trigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
  assert.ok(trigger, '胶囊触发按钮应存在')
  trigger.props.onClick()
}

test('胶囊与全局只读/unavailable 表单解耦：开关、选模型、思考深度、策略与测活可点且仅走会话命令；props.locked 才锁定', async () => {
  const readonlySnapshots = [
    { status: 'ready', writable: false, value: { ...BASE_FORM_VALUE } },
    { status: 'unavailable' },
  ]
  for (const formSnapshot of readonlySnapshots) {
    const setup = createClientSetup({ formSnapshot })
    try {
      const props = capsuleProps({ sessionId: 'sess-decouple' })
      let tree = await setup.mountCapsule('capsule', props)
      clickTrigger(tree)
      tree = await settleCapsule(setup, props)

      assert.equal(actionButton(tree, 'toggle-enabled').props.disabled, false, `${formSnapshot.status} 下开关不应禁用`)
      assert.equal(fieldButton(tree, 'model').props.disabled, false, `${formSnapshot.status} 下模型行不应禁用`)
      assert.equal(fieldButton(tree, 'reasoningEffort').props.disabled, false, `${formSnapshot.status} 下思考深度不应禁用`)
      assert.equal(fieldButton(tree, 'strategy').props.disabled, false, `${formSnapshot.status} 下策略不应禁用`)
      assert.equal(actionButton(tree, 'test-advisor').props.disabled, false, `${formSnapshot.status} 下测活不应禁用`)

      // 1) 开关
      fieldButton(tree, 'enable')
      findNodes(tree, n => n.props?.['data-action'] === 'toggle-enabled')[0].props.onClick()
      tree = await settleCapsule(setup, props)
      assert.ok(setup.calls.commands.some(c => c.sessionId === 'sess-decouple' && c.line === '/advisor session on'), '应发出 /advisor session on')

      // 2) 选模型
      fieldButton(tree, 'model').props.onClick()
      tree = await settleCapsule(setup, props)
      const modelOption = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-menuItem' && collectText(n).join('').includes('Model M2'))[0]
      assert.ok(modelOption, '模型目录项应可见')
      modelOption.props.onClick()
      tree = await settleCapsule(setup, props)
      assert.ok(setup.calls.commands.some(c => c.line === '/advisor session model p/m2'), '应发出 /advisor session model p/m2')

      // 3) 思考深度
      fieldButton(tree, 'reasoningEffort').props.onClick()
      tree = await settleCapsule(setup, props)
      findNodes(tree, n => n.props?.['data-effort'] === 'medium')[0].props.onClick()
      tree = await settleCapsule(setup, props)
      assert.ok(setup.calls.commands.some(c => c.line === '/advisor session reasoningEffort medium'), '应发出思考深度会话命令')

      // 4) 协作模式
      fieldButton(tree, 'strategy').props.onClick()
      tree = await settleCapsule(setup, props)
      findNodes(tree, n => n.props?.['data-strategy'] === 'minimax')[0].props.onClick()
      tree = await settleCapsule(setup, props)
      assert.ok(setup.calls.commands.some(c => c.line === '/advisor session strategy minimax'), '应发出策略会话命令')

      // 5) 测活
      const probeBefore = setup.calls.probe.length
      actionButton(tree, 'test-advisor').props.onClick()
      await flush()
      tree = rerenderCapsule(setup, props)
      assert.equal(setup.calls.probe.length, probeBefore + 1, '测活应发出 /test 请求')

      assert.equal(setup.getFormMutations(), 0, '胶囊绝不写全局 configForms 表单')
      assert.ok(!setup.calls.commands.some(c => !c.line.startsWith('/advisor session ')), '胶囊命令全部走 /advisor session')

      // props.locked === true 时锁定
      const lockedProps = { ...props, locked: true }
      tree = rerenderCapsule(setup, lockedProps)
      assert.equal(findNodes(tree, n => n.props?.['data-action'] === 'toggle-enabled')[0].props.disabled, true)
      assert.equal(fieldButton(tree, 'model').props.disabled, true)
      assert.equal(fieldButton(tree, 'reasoningEffort').props.disabled, true)
      assert.equal(fieldButton(tree, 'strategy').props.disabled, true)
      assert.equal(actionButton(tree, 'test-advisor').props.disabled, true)
      const commandCountBeforeLockedClick = setup.calls.commands.length
      findNodes(tree, n => n.props?.['data-action'] === 'toggle-enabled')[0].props.onClick()
      fieldButton(tree, 'model').props.onClick()
      await settleCapsule(setup, lockedProps)
      assert.equal(setup.calls.commands.length, commandCountBeforeLockedClick, 'locked 时点击不发命令、不切换面板')
    } finally {
      setup.close()
    }
  }
})

test('巡检失败行统一 AdvisorReviewRow：中英文标题/尾注、人话原因、无引用忽略、一键恢复，且不外发顾问', async () => {
  const rawMsg = buildProactiveFailureMessage({
    route: 'p/m',
    kind: 'timeout',
    text: failureText('timeout'),
  })
  assert.equal(rawMsg.source.channel, 'proactive')
  assert.equal(rawMsg.source.outcome, 'failed')
  assert.equal(rawMsg.source.summary, 'Advisor patrol failed (route=p/m, outcome=failed)')
  const lines = rawMsg.content[0].text.split('\n')
  assert.equal(lines[0], '<advisor-review>')
  assert.equal(lines[1], '[Advisor patrol failed (p/m)]')
  assert.equal(lines.at(-1), '</advisor-review>')
  assert.ok(rawMsg.content[0].text.includes('<failure kind="timeout">'))

  for (const [locale, rowTitle, tailText, kindText] of [
    ['zh-CN', '顾问巡检未完成', '本轮顾问巡检未完成', '原因：响应超时'],
    ['en-US', 'Advisor patrol did not complete', 'Advisor patrol did not complete this turn', 'Reason: Timed out'],
  ]) {
    const setup = createClientSetup({ locale })
    try {
      const sessId = 'sess-patrol-' + locale
      await setup.mountCapsule('capsule', capsuleProps({ sessionId: sessId }))

      const def = setup.mod.__reviewRow.createAdvisorReviewDefinition()
      const event = { type: 'user/message', surfaceOp: 'append', seq: 42, time: 1700000000000, data: rawMsg }
      const match = def.match(event)
      assert.equal(match?.id, rawMsg.id, 'match 应认领巡检失败消息')
      const state = def.start({}, { event })
      assert.equal(state.channel, 'proactive')
      assert.equal(state.outcome, 'failed')
      assert.equal(state.failureKind, 'timeout')
      assert.equal(state.failed, true)
      assert.ok(!state.advice.includes('<failure') && !state.advice.includes('advisor-review'), '展开正文应是失败原因而非标签')

      const viewNode = def.buildViewNode({ key: 'patrol-key', id: state.id, state })
      const rowProps = {
        node: viewNode,
        sessionId: sessId,
        inputActions: { insertQuote() { throw new Error('失败行不应允许引用') } },
      }
      let row = setup.harness.render('patrol-row', setup.nodeReg.component, rowProps)
      assert.ok(collectText(row).join(' ').includes(rowTitle), `${locale} 折叠标题应为巡检未完成`)
      const expandBtn = findNodes(row, n => n.props?.className === 'ca-reviewRowBtn')[0]
      expandBtn.props.onClick()
      row = setup.harness.render('patrol-row', setup.nodeReg.component, rowProps)
      const flatText = collectText(row).join(' ')
      assert.ok(flatText.includes(kindText), `${locale} 应显示人话失败标签 ${kindText}，实际：${flatText}`)
      assert.equal(findNodes(row, n => n.props?.['data-advisor-review-action'] !== undefined).length, 0, '失败行不显示引用/忽略')

      const recoveryIds = findNodes(row, n => n.type === 'button' && n.props?.['data-advisor-recovery-action'] !== undefined)
        .map(n => n.props['data-advisor-recovery-action'])
      assert.deepEqual(recoveryIds, ['lower-effort', 'probe', 'pick-model'], 'timeout 类巡检失败应提供三类一键恢复')
      const lowerBtn = findNodes(row, n => n.props?.['data-advisor-recovery-action'] === 'lower-effort')[0]
      assert.ok(collectText(lowerBtn)[0].includes('medium') || collectText(lowerBtn)[0].includes('low'))

      const snapshot = {
        locations: { getTurn: turn => (turn === 1 ? [viewNode.key] : []) },
        nodes: new Map([[viewNode.key, viewNode]]),
      }
      const tail = setup.harness.render('patrol-tail', setup.tailReg.component, {
        turn: { turn: 1 },
        useChat: selector => selector(snapshot),
      })
      assert.ok(collectText(tail).join(' ').includes(tailText), `${locale} 尾注应为巡检未完成文案`)

      // buildConversation 仍必须过滤：结构化 outcome=failed 与 <failure\b 双重兜底
      const conv = buildConversation([
        { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '继续写代码' }] } },
        { type: 'user/message', data: rawMsg },
        {
          type: 'user/message',
          data: {
            source: { kind: 'plugin:consult-advisor', channel: 'proactive', form: 'notice', summary: rawMsg.source.summary },
            content: [{ type: 'text', text: rawMsg.content[0].text }],
          },
        },
      ])
      assert.equal(conv.messages.length, 1, '只保留真实用户消息，失败消息绝不外发给顾问')
      assert.equal(conv.messages[0].name, undefined, '不应产生 advisor_review / consult_advisor 工具消息')
      assert.ok(!JSON.stringify(conv).includes('patrol failed') && !JSON.stringify(conv).includes('<failure'))
    } finally {
      setup.close()
    }
  }
})

test('/stats 白名单透传 modelEfforts；胶囊下拉与审阅行降档在目录缺 reasoning 时精确回退真实档位', async () => {
  // 1) 后端 registerStatsRoute 白名单过滤
  let registeredRoute
  const routeCtx = {
    inject(deps, cb) {
      if (deps.includes('webServer')) cb({ webServer: { register(route) { registeredRoute = route; return () => {} } } })
    },
  }
  const disposeStats = registerStatsRoute(routeCtx, { globalStats: () => ({ totalCalls: 0 }), statsOf: () => ({ totalCalls: 1 }) }, {
    readModelEfforts: async sessionId => (sessionId === 's-ok' ? ['medium', 'ultra', '', 123, 'high', 'medium', 'low_bad'] : undefined),
  })
  try {
    const invoke = async url => {
      let statusCode = 0
      let raw = ''
      await registeredRoute.handler(
        { method: 'GET', url, headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' } },
        { writeHead(code) { statusCode = code }, end(chunk) { raw += chunk ?? '' }, writableEnded: false },
      )
      return { statusCode, body: JSON.parse(raw) }
    }
    const okRes = await invoke(`${STATS_ROUTE_PATH}?sessionId=s-ok`)
    assert.equal(okRes.statusCode, 200)
    assert.deepEqual(okRes.body.modelEfforts, ['medium', 'high'], '非法档位应被过滤、只透出合法白名单数组')
    const emptyRes = await invoke(`${STATS_ROUTE_PATH}?sessionId=`)
    assert.equal(emptyRes.statusCode, 200)
    assert.equal('modelEfforts' in emptyRes.body, false, '无 sessionId 时不透出 modelEfforts')
  } finally {
    disposeStats()
  }

  // 2) 前端目录无 reasoning：胶囊下拉与审阅行降档都使用 /stats modelEfforts
  const setup = createClientSetup({
    catalogGroups: [{ id: 'p', name: 'Provider P', models: [{ id: 'm', name: 'Model M' }] }],
    statsPayload: { ok: true, session: { totalCalls: 1, activeRequests: [] }, global: { totalCalls: 1 }, modelEfforts: ['medium', 'high'] },
  })
  try {
    const sessId = 'sess-eff'
    const props = capsuleProps({ sessionId: sessId, projection: { enabled: true, provider: 'p', model: 'm', reasoningEffort: 'high', strategy: 'breakthrough' } })
    let tree = await setup.mountCapsule('capsule', props)
    clickTrigger(tree)
    tree = await settleCapsule(setup, props)
    assert.ok(setup.calls.stats.length > 0, '胶囊应拉取 /stats')

    const effortRow = fieldButton(tree, 'reasoningEffort')
    assert.equal(effortRow.props.disabled, false, '有 modelEfforts 回退时思考深度可点')
    effortRow.props.onClick()
    tree = await settleCapsule(setup, props)
    const effortOptions = findNodes(tree, n => n.props?.['data-effort'] !== undefined)
    assert.deepEqual(effortOptions.map(n => n.props['data-effort']), ['default', 'medium', 'high'])
    assert.deepEqual(effortOptions.map(n => collectText(n)[0]), ['默认', 'medium', 'high'])

    const statsResult = await setup.mod.__liveStats.fetchSessionStats(sessId)
    assert.deepEqual(JSON.parse(JSON.stringify(statsResult.modelEfforts)), ['medium', 'high'], 'fetchSessionStats 透传 modelEfforts')

    // 审阅行降档：当前 high，声明 ['medium','high'] -> 精确降为 medium（不误降到 low）
    const node = {
      key: 'node-eff',
      kind: 'advisor-review',
      anchorSeq: 50,
      data: { id: 'r-eff', seq: 50, route: 'p/m', outcome: 'failed', failureKind: 'timeout', advice: 'timeout', channel: 'finalReview' },
    }
    let row = setup.harness.render('row-eff', setup.nodeReg.component, { node, sessionId: sessId })
    findNodes(row, n => n.props?.className === 'ca-reviewRowBtn')[0].props.onClick()
    row = setup.harness.render('row-eff', setup.nodeReg.component, { node, sessionId: sessId })
    const lowerBtn = findNodes(row, n => n.props?.['data-advisor-recovery-action'] === 'lower-effort')[0]
    assert.ok(lowerBtn, '应有降档按钮')
    assert.equal(collectText(lowerBtn).join(''), '降为 medium 思考')
    lowerBtn.props.onClick()
    await flush()
    await flush()
    assert.ok(setup.calls.commands.some(c => c.sessionId === sessId && c.line === '/advisor session reasoningEffort medium'), '降档命令目标应为 medium')
    assert.ok(!setup.calls.commands.some(c => c.line === '/advisor session reasoningEffort low'), '绝不误降到模型不支持的 low')
  } finally {
    setup.close()
  }
})

test('DSH Go 面板 pickerStep 按会话隔离与订阅清理、readModelInfo 真实档位与文案对齐', async () => {
  const groups = [
    { id: 'p1', name: 'Provider 1', models: [{ id: 'm1', name: 'Model 1' }] },
    { id: 'p2', name: 'Provider 2', models: [{ id: 'm2', name: 'Model 2' }] },
  ]
  const infoCalls = []
  const host = createDshGoHost({
    readConfig: () => ({ provider: 'p1', model: 'm1' }),
    readSessionConfig: sessionId => ({
      enabled: false,
      provider: 'p1',
      model: 'm1',
      strategy: 'breakthrough',
      reasoningEffort: '',
      finalReview: false,
      hasSession: typeof sessionId === 'string' && sessionId !== '',
    }),
    readMainModel: () => undefined,
    readStats: () => ({}),
    readGlobalStats: () => ({}),
    buildStatsText: () => '',
    readCatalog: async () => ({ groups }),
    readModelInfo: async (provider, model) => {
      infoCalls.push(`${provider}/${model}`)
      return { reasoning: { efforts: ['medium', 'high'] } }
    },
  })
  const panels = new Map()
  const ctx = {
    dshGo: {
      panel(id, def) { panels.set(id, def) },
      refresh() {},
    },
    on() { return () => {} },
  }
  const dispose = host.register(ctx)
  try {
    await flush()
    const modelPanel = panels.get('advisor-model')
    const scopeA = { sessionId: 'session-A' }
    const scopeB = { sessionId: 'session-B' }

    modelPanel.actions['open-providers'](scopeA)
    const viewA = await modelPanel.view(scopeA)
    assert.equal(viewA.title, '选择服务', '会话 A 应进入选择服务页')

    const viewB = await modelPanel.view(scopeB)
    assert.equal(viewB.title, '顾问', '会话 B 不应串到会话 A 的服务页')
    const segB = viewB.children.find(c => c.type === 'segmented' && c.onChange === 'advisor-effort')
    assert.deepEqual(segB.options.map(o => o.value), ['__default__', 'medium', 'high'], 'readModelInfo 真实档位仅 medium/high')
    assert.deepEqual(segB.options.map(o => o.label), ['默认', 'medium', 'high'])
    assert.ok(infoCalls.includes('p1/m1'), 'home 视图应向 readModelInfo 查询当前模型')

    // 会话 A 再进到 models，会话 B 仍不受影响
    modelPanel.actions['open-models'](scopeA)
    assert.equal((await modelPanel.view(scopeA)).title, '选择模型')
    assert.equal((await modelPanel.view(scopeB)).title, '顾问')

    // 订阅断开清理对应会话的步骤键
    const unsubA = modelPanel.data(scopeA, () => {})
    modelPanel.actions['open-providers'](scopeA)
    assert.equal((await modelPanel.view(scopeA)).title, '选择服务')
    unsubA()
    assert.equal((await modelPanel.view(scopeA)).title, '顾问', '订阅断开后该会话步骤键被清理回 home')

    // 有界 Map：超过 128 项淘汰最旧键，不抛错且最新会话保留
    for (let i = 0; i < 135; i += 1) modelPanel.actions['open-providers']({ sessionId: `bulk-${i}` })
    assert.equal((await modelPanel.view({ sessionId: 'bulk-0' })).title, '顾问', '超出 128 项最旧键被淘汰')
    assert.equal((await modelPanel.view({ sessionId: 'bulk-134' })).title, '选择服务', '最新键仍保留')

    // views.js 优先级：modelInfo 优先于目录 reasoning，均缺失时回退全 7 档
    const groupsWithEfforts = [{ id: 'p1', name: 'P1', models: [{ id: 'm1', reasoning: { efforts: ['low', 'xhigh'] } }] }]
    const directInfo = advisorModelPickerView({ provider: 'p1', model: 'm1', reasoningEffort: '' }, groupsWithEfforts, { modelInfo: { reasoning: { efforts: ['medium', 'high'] } } })
    assert.deepEqual(directInfo.children.find(c => c.onChange === 'advisor-effort').options.map(o => o.value), ['__default__', 'medium', 'high'])
    const fallbackView = advisorModelPickerView({ provider: 'p1', model: 'm1', reasoningEffort: '' }, [{ id: 'p1', models: [{ id: 'm1' }] }])
    assert.deepEqual(fallbackView.children.find(c => c.onChange === 'advisor-effort').options.map(o => o.value), ['__default__', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])

    // 手机端 advisorPanelView 文案与桌面端大白话对齐
    const panelView = advisorPanelView({ enabled: false, strategy: 'minimax', provider: '', model: '' }, {}, {})
    const strategyOpts = panelView.children.find(c => c.id === 'advisor-strategy').options
    assert.deepEqual(strategyOpts.map(o => o.description), ['关键节点把关，均衡介入', '仅遇难题求助，不拖慢普通回复', '按步定时巡查，介入更频'])
    const finalReviewOpts = panelView.children.find(c => c.id === 'advisor-final-review').options
    assert.ok(finalReviewOpts[0].description.includes('20–60 秒') && finalReviewOpts[0].description.includes('无硬伤'))
  } finally {
    dispose()
  }
})

test('index.js 端到端：/stats readModelEfforts 走缓存 readModelInfo + 合法枚举白名单，适配器与目录/凭据更新清缓存', async () => {
  const { apply: applyPlugin } = await import('../index.js')
  let statsRoute
  let resolveCalls = 0
  const listeners = new Map()
  const llm = {
    listProviders: () => [{ id: 'p-text', name: 'P Text' }],
    async listModels() { return [{ id: 'm-a', name: 'Model A' }] },
    async resolveModelInfo(provider, model) {
      resolveCalls += 1
      return {
        provider,
        id: model,
        secretNote: 'SECRET_MUST_NOT_LEAK',
        reasoning: { efforts: ['medium', 'bogus-effort', 'high'] },
      }
    },
  }
  const ctx = {
    llm,
    get: () => undefined,
    inject(deps, cb) {
      if (deps.includes('webServer')) {
        cb({ webServer: { register(route) { if (route.path === STATS_ROUTE_PATH) statsRoute = route; return () => {} } } })
      }
    },
    userQuestions: { async ask() { throw new Error('no prompt expected') } },
    systemPrompt: { section() { return () => {} }, context() { return () => {} } },
    commands: { register() { return () => {} } },
    tools: { include() { return () => {} }, getAll() { return [] } },
    agents: { list: () => [], get: () => undefined },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {
        const list = listeners.get(event) || []
        const index = list.indexOf(fn)
        if (index >= 0) list.splice(index, 1)
      }
    },
    logger: { info() {}, warn() {}, error() {} },
  }
  const disposePlugin = applyPlugin(ctx, {
    enabled: false,
    provider: 'p-text',
    model: 'm-a',
    reasoningEffort: '',
    decisionLogEnabled: false,
    confirmBeforeSend: false,
  })
  try {
    assert.ok(statsRoute, '应通过 webServer 挂载 stats 路由')
    const invoke = async () => {
      let statusCode = 0
      let raw = ''
      await statsRoute.handler(
        { method: 'GET', url: `${STATS_ROUTE_PATH}?sessionId=s-e2e-eff`, headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' } },
        { writeHead(code) { statusCode = code }, end(chunk) { raw += chunk ?? '' }, writableEnded: false },
      )
      assert.equal(statusCode, 200)
      return raw
    }
    const raw1 = await invoke()
    assert.deepEqual(JSON.parse(raw1).modelEfforts, ['medium', 'high'])
    assert.ok(!raw1.includes('SECRET_MUST_NOT_LEAK') && !raw1.includes('bogus-effort'), '不透出元数据其他字段或非法档位')

    const raw2 = await invoke()
    assert.deepEqual(JSON.parse(raw2).modelEfforts, ['medium', 'high'])
    assert.equal(resolveCalls, 1, '第二次请求命中 provider/model 进程内缓存')

    for (const fn of listeners.get('llm/adapters-updated') || []) fn()
    await invoke()
    assert.equal(resolveCalls, 2, 'llm/adapters-updated 后缓存清空并重新解析')

    // DSH 0.4 新增的目录/记录型凭据更新事件也必须清缓存并触发重新解析。
    for (const [event, expected] of [['llm/models-updated', 3], ['credentials/record-updated', 4]]) {
      assert.equal((listeners.get(event) || []).length, 1, event + ' 应已注册监听')
      for (const fn of listeners.get(event) || []) fn()
      await invoke()
      assert.equal(resolveCalls, expected, event + ' 后缓存清空并重新解析')
    }
  } finally {
    disposePlugin()
  }
  for (const event of ['llm/models-updated', 'credentials/record-updated']) {
    assert.equal((listeners.get(event) || []).length, 0, event + ' 监听应在插件卸载后释放')
  }
})

test('同会话换模清除旧 modelEfforts 并立即重拉：模型 A → 模型 B 档位不串用', async () => {
  let resolveBStats
  const bStatsPromise = new Promise(resolve => { resolveBStats = resolve })
  let currentRouteForStats = 'A'
  let projectionState = {
    enabled: false,
    provider: 'p',
    model: 'm',
    reasoningEffort: '',
    strategy: 'breakthrough',
    finalReview: false,
  }
  const setup = createClientSetup({
    formSnapshot: { status: 'ready', writable: true, value: { ...BASE_FORM_VALUE, reasoningEffort: '' } },
    catalogGroups: [{ id: 'p', name: 'Provider P', models: [{ id: 'm', name: 'Model M', reasoning: false }, { id: 'm2', name: 'Model M2', reasoning: false }] }],
    statsPayload: () => (currentRouteForStats === 'A'
      ? { ok: true, session: { totalCalls: 0, activeRequests: [] }, global: { totalCalls: 0 }, modelEfforts: ['medium', 'high'] }
      : bStatsPromise),
    executeImpl: (_sessionId, line) => {
      if (line === '/advisor session model p/m2') {
        currentRouteForStats = 'B'
        projectionState = { ...projectionState, provider: 'p', model: 'm2' }
      }
    },
  })
  try {
    const props = {
      locked: false,
      sessionId: 'sess-switch-model',
      useSession: selector => selector({ subagent: null }),
      useProjection: key => (key === 'consultAdvisorSession' ? projectionState : null),
    }
    let tree = await setup.mountCapsule('capsule', props)
    clickTrigger(tree)
    tree = await settleCapsule(setup, props)
    tree = await settleCapsule(setup, props)
    assert.equal(setup.calls.stats.length, 1, '打开胶囊先拉到模型 A 的 stats')

    // 模型 A：目录未声明 reasoning，下拉展示 modelEfforts ['medium', 'high']
    fieldButton(tree, 'reasoningEffort').props.onClick()
    tree = await settleCapsule(setup, props)
    assert.deepEqual(findNodes(tree, n => n.props?.['data-effort'] !== undefined).map(n => n.props['data-effort']), ['default', 'medium', 'high'])
    actionButton(tree, 'back-home').props.onClick()
    tree = await settleCapsule(setup, props)

    // 切到模型 B（B 的 /stats 回包故意挂起，验证旧 A 档位已立即清掉并立刻发起新拉取）
    fieldButton(tree, 'model').props.onClick()
    tree = await settleCapsule(setup, props)
    const modelBItem = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-menuItem' && collectText(n).join('').includes('Model M2'))[0]
    assert.ok(modelBItem)
    modelBItem.props.onClick()
    tree = await settleCapsule(setup, props)

    assert.equal(setup.calls.stats.length, 2, '换模后立即重拉一次 /stats')
    assert.equal(fieldButton(tree, 'reasoningEffort').props.disabled, true, 'B 回包到达前模型 A 旧档位已清除，不误用 medium/high')

    resolveBStats({ ok: true, session: { totalCalls: 0, activeRequests: [] }, global: { totalCalls: 0 }, modelEfforts: ['low', 'xhigh'] })
    tree = await settleCapsule(setup, props)
    tree = await settleCapsule(setup, props)
    const effortRowB = fieldButton(tree, 'reasoningEffort')
    assert.equal(effortRowB.props.disabled, false, '拿到 B 的档位后下拉恢复可用')
    effortRowB.props.onClick()
    tree = await settleCapsule(setup, props)
    assert.deepEqual(findNodes(tree, n => n.props?.['data-effort'] !== undefined).map(n => n.props['data-effort']), ['default', 'low', 'xhigh'], '切模后只展示模型 B 的真实档位')
  } finally {
    resolveBStats({ ok: true, modelEfforts: null })
    setup.close()
  }
})
