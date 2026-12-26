/**
 * B1（桌面胶囊与 DSH Go 一键连通测活）+ B3（O1/O8 审阅反馈细节微调）+ 轮转日志读取回归。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  collectText,
  createCordisLikeCtx,
  createReactHarness,
  findNodes,
  flush,
  loadClientModule,
} from './client-harness.mjs'
import { advisorCardView, advisorModelPickerView, advisorPanelView } from '../src/dsh-go/views.js'
import { buildStatsText, createDshGoHost } from '../src/dsh-go/host.js'
import { OUTPUT_SCHEMA, buildResult, renderResult } from '../src/result.js'
import { buildFinalReviewMessage } from '../src/final-review.js'
import { readObservationRecords, summarizeStuckNudgeV2 } from '../scripts/observe-nudges.mjs'

const CATALOG_GROUPS = [
  { id: 'p', name: 'Provider P', models: [{ id: 'm', name: 'Model M' }, { id: 'm2', name: 'Model M2' }] },
  { id: 'q', name: 'Provider Q', models: [{ id: 'n', name: 'Model N' }] },
]

function makeDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function jsonResponse(data, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: key => headers[String(key).toLowerCase()] ?? null },
    async json() { return data },
  }
}

function setupCapsule(options = {}) {
  const harness = createReactHarness()
  const ctx = createCordisLikeCtx()
  const registrations = []
  const calls = { fetch: [], mutate: [], execute: [] }
  const customFetch = options.fetchImpl
  const fetchImpl = async (url, init) => {
    if (String(url).includes('/stats')) {
      return jsonResponse({ ok: true, global: { totalCalls: 0 } })
    }
    calls.fetch.push({ url, body: init && typeof init.body === 'string' ? JSON.parse(init.body) : null })
    if (customFetch) return customFetch(url, init)
    return jsonResponse({ ok: true, status: 'ok', route: 'p/m', durationMs: 320, replyPreview: 'OK' })
  }
  const mod = loadClientModule(harness.react, { fetch: fetchImpl })
  const state = { ...{ enabled: false, provider: '', model: '', reasoningEffort: '', strategy: 'breakthrough', confirmBeforeSend: false }, ...(options.value || {}) }
  const projectionBox = { value: options.projection ?? { enabled: false, provider: 'p', model: 'm', reasoningEffort: 'high', strategy: 'breakthrough' } }
  ctx.provide('locale', { getSnapshot: () => ({ active: options.locale || 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', writable: options.writable !== false, value: { ...state } }),
      subscribe: () => () => {},
      async mutate(ops) {
        calls.mutate.push(ops)
        return true
      },
    }),
  })
  const modelsNamespace = { catalog: async () => ({ ok: true, value: { groups: CATALOG_GROUPS } }) }
  const commandsNamespace = {
    async execute(sessionId, line) {
      calls.execute.push({ sessionId, line })
      return { ok: true, value: {} }
    },
  }
  ctx.provide('remote', { models: modelsNamespace, commands: commandsNamespace })
  ctx.provide('remote.models', modelsNamespace)
  ctx.provide('remote.commands', commandsNamespace)
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => {
      registrations.push({ meta, component })
      return () => {}
    },
  })
  mod.apply(ctx)
  const capsule = registrations.find(r => r.meta.name === 'conversation.input.right')
  assert.ok(capsule, '胶囊组件应已注册')
  const props = {
    locked: options.locked === true,
    sessionId: options.sessionId !== undefined ? options.sessionId : 'sess-probe',
    useSession: selector => selector({ subagent: null }),
    useProjection: key => {
      if (key === 'consultAdvisorSession') return projectionBox.value
      if (key === 'modelSelection') return null
      return null
    },
  }
  const getPop = async (openTrigger = true) => {
    let tree = harness.render(capsule.component, props)
    await flush()
    tree = harness.rerender()
    if (openTrigger) {
      const trigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
      trigger.props.onClick()
      tree = harness.rerender()
      await flush()
      tree = harness.rerender()
    }
    const pop = findNodes(tree, n => n.props?.className?.includes?.('ca-pop') && n.props?.['data-pane'] !== undefined)[0]
    return { tree, pop }
  }
  return {
    harness,
    ctx,
    calls,
    projectionBox,
    props,
    capsule,
    getPop,
    rerender: async () => {
      let tree = harness.rerender()
      await flush()
      tree = harness.rerender()
      return findNodes(tree, n => n.props?.className?.includes?.('ca-pop') && n.props?.['data-pane'] !== undefined)[0]
    },
    close: () => {
      harness.unmount()
      ctx.dispose()
    },
  }
}

function probeButton(pop) {
  return findNodes(pop, n => n.props?.['data-action'] === 'test-advisor')[0]
}

function probeStatusNode(pop) {
  return findNodes(pop, n => n.props?.['data-probe-status'] !== undefined)[0]
}

test('B1 桌面胶囊：未选模型禁用；选好模型即便关闭态也可测活，不写全局表单、不开对话顾问', async () => {
  const noModel = setupCapsule({ projection: { enabled: false, provider: '', model: '', reasoningEffort: '', strategy: 'breakthrough' } })
  try {
    const { pop } = await noModel.getPop()
    const btn = probeButton(pop)
    assert.ok(btn, '主屏应有测试连通按钮')
    assert.equal(btn.type, 'button')
    assert.equal(btn.props.className, 'ca-popCell')
    assert.equal(btn.props['data-field'], undefined, '测活按钮不得带 data-field')
    assert.equal(btn.props.disabled, true, '未选模型时测活按钮禁用')
    assert.deepEqual(
      findNodes(pop, n => typeof n.props?.['data-field'] === 'string').map(n => n.props['data-field']),
      ['enable', 'model', 'reasoningEffort', 'strategy', 'finalReview'],
    )
  } finally {
    noModel.close()
  }

  const env = setupCapsule()
  try {
    const { pop } = await env.getPop()
    const btn = probeButton(pop)
    assert.equal(btn.props.disabled, false, '顾问关闭但已选模型时测活按钮可点击')
    assert.ok(collectText(btn).join('').includes('测试连通'))
    assert.ok(collectText(btn).join('').includes('检测'))

    btn.props.onClick()
    let tree = env.harness.rerender()
    let nextPop = findNodes(tree, n => n.props?.className?.includes?.('ca-pop') && n.props?.['data-pane'] !== undefined)[0]
    assert.ok(collectText(probeButton(nextPop)).join('').includes('测试中…'), '测活中应显示测试中…')
    assert.equal(probeButton(nextPop).props.disabled, true, '测活中按钮禁用防重入')

    nextPop = await env.rerender()
    const statusNode = probeStatusNode(nextPop)
    assert.ok(statusNode, '成功后渲染原位状态行')
    assert.equal(statusNode.props['data-probe-status'], 'ok')
    assert.equal(collectText(statusNode).join(''), '已连通 · 320ms')
    assert.ok(collectText(probeButton(nextPop)).join('').includes('320ms'), '按钮右侧显示上次成功耗时')

    assert.equal(env.calls.fetch.length, 1)
    assert.deepEqual(env.calls.fetch[0].body, {
      sessionId: 'sess-probe',
      provider: 'p',
      model: 'm',
      reasoningEffort: 'high',
    })
    assert.equal(env.calls.mutate.length, 0, '测活绝不写全局表单')
    assert.equal(env.calls.execute.length, 0, '测活不发送 /advisor session 命令、不改写 enabled')
  } finally {
    env.close()
  }
})

test('B1 桌面胶囊失败原因映射：AUX_DISABLED / 429 / 401 / 403 / timeout / empty / no_endpoint / 兜底', async () => {
  const cases = [
    [{ ok: false, status: 'unavailable', code: 'AUX_DISABLED', reason: 'aux_disabled' }, 'allowAuxiliary'],
    [{ ok: false, status: 'rate_limited', reason: 'rate_limited', httpStatus: 429, retryAfterSeconds: 30 }, '30 秒'],
    [{ ok: false, status: 'rate_limited', reason: 'probe_daily_limit', httpStatus: 429, retryAfterSeconds: 60 }, '60 秒'],
    [{ ok: false, status: 'rate_limited', reason: 'probe_in_progress' }, '触发限流，请稍后再试'],
    [{ ok: false, status: 'forbidden', reason: 'route_not_allowed', httpStatus: 403 }, '测活路由与当前对话配置不一致（route_not_allowed）'],
    [{ ok: false, status: 'unavailable', httpStatus: 401, reason: 'unauthorized' }, '鉴权失败或当前路由受限'],
    [{ ok: false, status: 'forbidden', reason: 'untrusted_request', httpStatus: 403 }, '本地请求来源校验未通过（untrusted_request）'],
    [{ ok: false, status: 'forbidden', reason: 'untrusted_request' }, '本地请求来源校验未通过（untrusted_request）'],
    [{ ok: false, status: 'timeout', reason: 'probe_timeout' }, '测活响应超时'],
    [{ ok: false, status: 'invalid_output', reason: 'empty_output_after_reasoning' }, '返回空正文'],
    [{ ok: false, status: 'invalid_output', reason: 'empty_probe_output' }, '返回空正文'],
    [{ ok: false, status: 'no_endpoint', reason: 'not_found' }, '/advisor test'],
    [{ ok: false, status: 'unavailable', reason: 'weird_reason', code: 'E_UP', httpStatus: 502 }, '测活失败：weird_reason / E_UP / 502'],
  ]
  for (const [payload, expected] of cases) {
    const env = setupCapsule({ fetchImpl: async () => jsonResponse(payload, 200) })
    try {
      const { pop } = await env.getPop()
      probeButton(pop).props.onClick()
      const nextPop = await env.rerender()
      const node = probeStatusNode(nextPop)
      assert.ok(node, `失败应有状态行：${JSON.stringify(payload)}`)
      assert.equal(node.props['data-probe-status'], 'error')
      assert.ok(collectText(node).join('').includes(expected), `期望包含「${expected}」，实际：${collectText(node).join('')}`)
    } finally {
      env.close()
    }
  }

  // 真实 429 HTTP + Retry-After 头（body 无 retryAfterSeconds）也要能提示等待秒数
  const retryEnv = setupCapsule({
    fetchImpl: async () => jsonResponse({ ok: false, status: 'rate_limited', reason: 'rate_limited' }, 429, { 'retry-after': '15' }),
  })
  try {
    const { pop } = await retryEnv.getPop()
    probeButton(pop).props.onClick()
    const nextPop = await retryEnv.rerender()
    assert.ok(collectText(probeStatusNode(nextPop)).join('').includes('15 秒'), '应从 Retry-After 头读到 15 秒')
  } finally {
    retryEnv.close()
  }

  // 英文文案抽查 + 404 no_endpoint
  const enEnv = setupCapsule({
    locale: 'en-US',
    fetchImpl: async () => jsonResponse({ error: 'nf' }, 404),
  })
  try {
    const { pop } = await enEnv.getPop()
    assert.ok(collectText(probeButton(pop)).join('').includes('Test connection'))
    probeButton(pop).props.onClick()
    const nextPop = await enEnv.rerender()
    assert.ok(collectText(probeStatusNode(nextPop)).join('').includes('/advisor test'))
  } finally {
    enEnv.close()
  }
})

test('B1 桌面胶囊竞态防护：切换模型/思考深度清空旧状态，过期回包与卸载后回包不覆盖', async () => {
  const d1 = makeDeferred()
  const d2 = makeDeferred()
  const d3 = makeDeferred()
  let callIdx = 0
  const deferreds = [d1, d2, d3]
  const env = setupCapsule({
    fetchImpl: () => deferreds[callIdx++].promise,
  })
  try {
    const { pop } = await env.getPop()
    probeButton(pop).props.onClick()
    let nextPop = await env.rerender()
    assert.equal(probeButton(nextPop).props['aria-busy'], 'true')

    // 切换模型：立即清空回 idle，且旧请求回包不落地
    env.projectionBox.value = { ...env.projectionBox.value, model: 'm2' }
    nextPop = await env.rerender()
    assert.equal(probeStatusNode(nextPop), undefined, '切换模型后旧测活状态应清空')
    assert.ok(collectText(probeButton(nextPop)).join('').includes('检测'))
    d1.resolve(jsonResponse({ ok: true, status: 'ok', durationMs: 999 }))
    nextPop = await env.rerender()
    assert.equal(probeStatusNode(nextPop), undefined, '旧模型的迟到成功回包不得覆盖')

    // 再测一次 m2，随后改思考深度，过期失败回包同样不落地
    probeButton(nextPop).props.onClick()
    nextPop = await env.rerender()
    assert.equal(probeButton(nextPop).props['aria-busy'], 'true')
    env.projectionBox.value = { ...env.projectionBox.value, reasoningEffort: 'low' }
    nextPop = await env.rerender()
    assert.equal(probeStatusNode(nextPop), undefined)
    d2.resolve(jsonResponse({ ok: false, status: 'timeout', reason: 'probe_timeout' }))
    nextPop = await env.rerender()
    assert.equal(probeStatusNode(nextPop), undefined, '改思考深度后旧超时回包不得覆盖')

    // 卸载后迟到回包被静默忽略
    probeButton(nextPop).props.onClick()
    await env.rerender()
    env.close()
    d3.resolve(jsonResponse({ ok: true, status: 'ok', durationMs: 50 }))
    await flush()
  } finally {
    env.close()
  }
})

function setupDshGoHost(overrides = {}) {
  const panels = new Map()
  const session = overrides.session || { enabled: false, strategy: 'breakthrough', provider: 'qoder', model: 'mmodel_latest', reasoningEffort: 'high', hasSession: true }
  const host = createDshGoHost({
    readConfig: () => session,
    readSessionConfig: sessionId => (sessionId === 'sess' ? { ...session } : { ...session, enabled: false, provider: '', model: '', hasSession: false }),
    readMainModel: () => undefined,
    readStats: () => ({ totalCalls: 0 }),
    readGlobalStats: () => ({ sessionCount: 0 }),
    buildStatsText,
    readCatalog: async () => ({ groups: [] }),
  })
  const dispose = host.register({ dshGo: { panel: (id, def) => panels.set(id, def), refresh: () => {} }, on: () => () => {} })
  return { panels, dispose }
}

test('B1 桌面胶囊关闭弹窗复位 loading：重开面板不卡在测试中，在途回包被丢弃且可重新测活', async () => {
  const pending = makeDeferred()
  let callIdx = 0
  const env = setupCapsule({
    fetchImpl: () => {
      callIdx += 1
      if (callIdx === 1) return pending.promise
      return Promise.resolve(jsonResponse({ ok: true, status: 'ok', durationMs: 210 }))
    },
  })
  try {
    const { tree } = await env.getPop()
    const trigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    let pop = findNodes(tree, n => n.props?.className?.includes?.('ca-pop') && n.props?.['data-pane'] !== undefined)[0]

    probeButton(pop).props.onClick()
    let rerendered = env.harness.rerender()
    pop = findNodes(rerendered, n => n.props?.className?.includes?.('ca-pop') && n.props?.['data-pane'] !== undefined)[0]
    assert.equal(probeButton(pop).props['aria-busy'], 'true')
    assert.equal(probeButton(pop).props.disabled, true)

    // 请求未返回时关闭弹窗 -> 释放迟到回包 -> 再次打开弹窗
    trigger.props.onClick()
    rerendered = env.harness.rerender()
    assert.equal(findNodes(rerendered, n => n.props?.className?.includes?.('ca-pop') && n.props?.['data-pane'] !== undefined).length, 0, '弹窗已关闭')

    pending.resolve(jsonResponse({ ok: true, status: 'ok', durationMs: 888 }))
    await flush()
    rerendered = env.harness.rerender()

    findNodes(rerendered, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0].props.onClick()
    rerendered = env.harness.rerender()
    await flush()
    rerendered = env.harness.rerender()
    pop = findNodes(rerendered, n => n.props?.className?.includes?.('ca-pop') && n.props?.['data-pane'] !== undefined)[0]
    assert.ok(pop, '弹窗已重新打开')

    const reopenedBtn = probeButton(pop)
    assert.equal(reopenedBtn.props.disabled, false)
    assert.equal(reopenedBtn.props['aria-busy'], 'false')
    assert.ok(collectText(reopenedBtn).join('').includes('检测'))
    assert.ok(!collectText(reopenedBtn).join('').includes('测试中…'))
    assert.equal(probeStatusNode(pop), undefined, '关闭前的迟到结果不得残留展示')

    // 再次测活可正常完成
    reopenedBtn.props.onClick()
    rerendered = await env.rerender()
    const okNode = probeStatusNode(rerendered)
    assert.ok(okNode, '重开后再次测活应成功')
    assert.equal(okNode.props['data-probe-status'], 'ok')
    assert.equal(collectText(okNode).join(''), '已连通 · 210ms')
    assert.equal(env.calls.fetch.length, 2)
  } finally {
    env.close()
  }
})

test('B1 DSH Go 面板视图：测试连通位置正确且保持既有 children 顺序', async () => {
  const groups = [{ id: 'qoder', name: 'Qoder', models: [{ id: 'mmodel_latest', name: 'MMODEL Latest' }] }]
  const view = advisorModelPickerView({ enabled: true, strategy: 'breakthrough', provider: 'qoder', model: 'mmodel_latest', reasoningEffort: 'high' }, groups)
  assert.equal(view.children[0].children.filter(c => c.type === 'toggle').length, 2)
  assert.equal(view.children[1].type, 'stack')
  assert.equal(view.children[2].type, 'segmented')
  assert.equal(view.children[2].onChange, 'advisor-strategy')
  assert.equal(view.children[3].type, 'segmented')
  assert.equal(view.children[3].onChange, 'advisor-effort')
  assert.deepEqual(view.children[4], { type: 'actions', items: [{ label: '测试连通', action: 'test-advisor' }] })
  assert.equal(view.children[view.children.length - 1].type, 'text')
  for (const cfg of [{ enabled: true, provider: 'qoder', model: 'x', strategy: 'breakthrough', sameModelAsMain: true }, { enabled: false, provider: '', model: '', strategy: 'minimax' }]) {
    const v = advisorModelPickerView(cfg, groups)
    const effIdx = v.children.findIndex(c => c.type === 'segmented' && c.onChange === 'advisor-effort')
    assert.deepEqual(v.children[effIdx + 1], { type: 'actions', items: [{ label: '测试连通', action: 'test-advisor' }] })
    assert.equal(v.children[v.children.length - 1].type, 'text')
  }

  const statsView = advisorPanelView({ enabled: false, strategy: 'minimax', provider: '', model: '' }, {}, {})
  const actionsNode = statsView.children.find(c => c.type === 'actions')
  assert.deepEqual(actionsNode.items.map(i => [i.label, i.action]), [
    ['开启顾问', 'toggle-enabled'],
    ['选择顾问模型', 'open-model-picker'],
    ['复制统计', 'copy-stats'],
    ['测试连通', 'test-advisor'],
  ])
})

test('B1 DSH Go 测活动作：0ms 同步返回 /advisor test + 短 toast；无会话/无模型分别降级；不依赖 probeAdvisorRoute', () => {
  const h = setupDshGoHost()
  try {
    for (const panelId of ['advisor-stats', 'advisor-model']) {
      const action = h.panels.get(panelId).actions['test-advisor']
      assert.equal(typeof action, 'function', `${panelId} 应注册 test-advisor`)
      const t0 = Date.now()
      const res = action({ sessionId: 'sess' }, {})
      const elapsed = Date.now() - t0
      assert.ok(!(res instanceof Promise), `${panelId} 测活回调必须同步返回，不得为 Promise`)
      assert.ok(elapsed < 100, `测活回调必须 0ms 级同步返回，实际 ${elapsed}ms`)
      assert.deepEqual(res, [
        { type: 'command', name: 'advisor', args: 'test' },
        { type: 'toast', text: '已发起顾问测活' },
      ])
      assert.ok(res[1].text.length <= 40)

      const noSession = action(undefined, {})
      assert.deepEqual(noSession, [{ type: 'toast', text: '请在具体对话内打开顾问面板操作' }])
    }

    const noModelHost = setupDshGoHost({ session: { enabled: false, strategy: 'minimax', provider: '', model: '', hasSession: true } })
    try {
      for (const panelId of ['advisor-stats', 'advisor-model']) {
        const res = noModelHost.panels.get(panelId).actions['test-advisor']({ sessionId: 'sess' }, {})
        assert.deepEqual(res, [{ type: 'toast', text: '请先选择本对话顾问模型' }])
      }
    } finally {
      noModelHost.dispose()
    }
  } finally {
    h.dispose()
  }
  const hostSource = fs.readFileSync(new URL('../src/dsh-go/host.js', import.meta.url), 'utf8')
  assert.ok(!hostSource.includes('probeAdvisorRoute'), 'DSH Go host.js 严禁引入 probeAdvisorRoute')
})

test('B3 O1：buildResult 与 OUTPUT_SCHEMA 放行正整数 nitFilteredCount，advisorCardView 克制展示', () => {
  assert.deepEqual(OUTPUT_SCHEMA.properties.nitFilteredCount, { type: 'number' })
  assert.deepEqual(OUTPUT_SCHEMA.required, ['status'])

  const ok = buildResult('ok', { verdict: 'issues_found', advice: '[blocker] Fix crash', nitFilteredCount: 3 })
  assert.equal(ok.nitFilteredCount, 3)
  for (const key of Object.keys(ok)) assert.ok(Object.hasOwn(OUTPUT_SCHEMA.properties, key), `schema 未声明 ${key}`)
  for (const bad of [0, -1, 1.5, NaN, undefined, '2']) {
    assert.equal(buildResult('ok', { verdict: 'on_track', advice: 'ok', nitFilteredCount: bad }).nitFilteredCount, undefined)
  }
  assert.equal(buildResult('timeout', { nitFilteredCount: 2 }).nitFilteredCount, undefined)

  const baseContract = renderResult(buildResult('ok', { verdict: 'on_track', advice: '', finalOutcome: 'no_concerns' }))
  const nitContract = renderResult(buildResult('ok', { verdict: 'on_track', advice: '', finalOutcome: 'no_concerns', nitFilteredCount: 2 }))
  assert.deepEqual(nitContract, baseContract, 'renderResult 契约文本不因 nitFilteredCount 改变')

  const withAdvice = advisorCardView({ phase: 'solve' }, buildResult('ok', { verdict: 'issues_found', advice: '[blocker] Fix crash', nitFilteredCount: 2 }))
  const mutedWithAdvice = withAdvice.children.filter(n => n.type === 'text' && n.tone === 'muted').map(n => n.text).join(' ')
  assert.ok(mutedWithAdvice.includes('已过滤 2 条低严重度建议（[nit]）。'), mutedWithAdvice)
  assert.ok(JSON.stringify(withAdvice).includes('Fix crash'), '建议正文保留')

  const silentOnlyNit = advisorCardView({ phase: 'solve', protocol: 'final' }, buildResult('ok', { verdict: 'on_track', advice: '', finalOutcome: 'no_concerns', nitFilteredCount: 4 }))
  assert.ok(JSON.stringify(silentOnlyNit).includes('顾问仅提出 4 条低严重度建议（[nit]），已静默过滤。'))

  const silentNoNit = advisorCardView({ phase: 'solve', protocol: 'final' }, buildResult('ok', { verdict: 'on_track', advice: '', finalOutcome: 'no_concerns' }))
  const silentNoNitText = JSON.stringify(silentNoNit)
  assert.ok(silentNoNitText.includes('顾问在本次审阅范围内未提出问题。'))
  assert.ok(!silentNoNitText.includes('低严重度建议'), '无过滤条数时保持原文案')
})

function setupReviewRow(locale = 'zh-CN') {
  const harness = createReactHarness()
  const ctx = createCordisLikeCtx()
  const registrations = []
  let definition = null
  const mod = loadClientModule(harness.react)
  ctx.provide('locale', { getSnapshot: () => ({ active: locale }), subscribe: () => () => {} })
  ctx.provide('uiConversation', { events: { register: def => { definition = def; return () => {} } } })
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => {
      registrations.push({ meta, component })
      return () => {}
    },
  })
  mod.apply(ctx)
  const rowReg = registrations.find(r => r.meta.name === 'conversation.chat.node' && r.meta.key === 'advisor-review')
  assert.ok(definition && rowReg)
  const renderFromSource = source => {
    const msg = buildFinalReviewMessage({ advice: 'Fix the boundary check', route: 'p/m', decisionId: 'd-100', ...source })
    const event = {
      type: 'user/message',
      surfaceOp: 'append',
      seq: 42,
      time: 1700000000000,
      data: { ...msg, id: 'msg-42' },
    }
    const match = definition.match(event)
    assert.ok(match, '应匹配顾问审阅消息')
    const state = definition.start(null, { ...match, event })
    const node = definition.buildViewNode({ key: 'row-42', id: state.id, state })
    return { state, tree: harness.render(rowReg.component, { node, sessionId: 'sess-r' }) }
  }
  return { renderFromSource, close: () => { harness.unmount(); ctx.dispose() } }
}

test('B3 O8：buildFinalReviewMessage 透传 droppedNit / reviewScope 且不污染 summary，折叠行按需渲染徽标', () => {
  const plain = buildFinalReviewMessage({ advice: 'Fix it', route: 'p/m', decisionId: 'd-1' })
  assert.equal(plain.source.droppedNit, undefined)
  assert.equal(plain.source.reviewScope, undefined)

  const msg = buildFinalReviewMessage({ advice: 'Fix it', route: 'p/m', decisionId: 'd-1', droppedNit: 4, reviewScope: 'text_only' })
  assert.equal(msg.source.droppedNit, 4)
  assert.equal(msg.source.reviewScope, 'text_only')
  assert.equal(msg.source.summary, plain.source.summary, 'summary 摘要格式保持不变')
  assert.ok(msg.source.summary.length <= 120)
  assert.ok(!/nit|text_only/.test(msg.source.summary))

  for (const bad of [0, -3, 1.2]) {
    assert.equal(buildFinalReviewMessage({ advice: 'x', route: 'p/m', droppedNit: bad }).source.droppedNit, undefined)
  }
  assert.equal(buildFinalReviewMessage({ advice: 'x', route: 'p/m', reviewScope: 'other' }).source.reviewScope, undefined)

  for (const [locale, expectedScope, expectedNit] of [
    ['zh-CN', '纯文本复核', '已滤 4 条 nit'],
    ['en-US', 'Text-only review', '4 nit filtered'],
  ]) {
    const env = setupReviewRow(locale)
    try {
      const full = env.renderFromSource({ droppedNit: 4, reviewScope: 'text_only' })
      assert.equal(full.state.droppedNit, 4)
      assert.equal(full.state.reviewScope, 'text_only')
      const scopeBadge = findNodes(full.tree, n => n.props?.['data-advisor-review-scope'] === 'text_only')[0]
      const nitBadge = findNodes(full.tree, n => n.props?.['data-advisor-dropped-nit'] !== undefined)[0]
      assert.ok(scopeBadge && nitBadge)
      assert.equal(collectText(scopeBadge).join(''), expectedScope)
      assert.equal(collectText(nitBadge).join(''), expectedNit)
      assert.equal(nitBadge.props['data-advisor-dropped-nit'], '4')

      // 仅纯文本或仅 nit 时各渲染一个徽标
      const onlyScope = env.renderFromSource({ reviewScope: 'text_only' }).tree
      assert.equal(findNodes(onlyScope, n => n.props?.['data-advisor-review-scope']).length, 1)
      assert.equal(findNodes(onlyScope, n => n.props?.['data-advisor-dropped-nit']).length, 0)
      const onlyNit = env.renderFromSource({ droppedNit: 2 }).tree
      assert.equal(findNodes(onlyNit, n => n.props?.['data-advisor-review-scope']).length, 0)
      assert.equal(findNodes(onlyNit, n => n.props?.['data-advisor-dropped-nit']).length, 1)

      // 历史无字段消息：零徽标
      const legacy = env.renderFromSource({})
      assert.equal(legacy.state.droppedNit, 0)
      assert.equal(legacy.state.reviewScope, '')
      assert.equal(findNodes(legacy.tree, n => n.props?.className === 'ca-reviewTag').length, 0)

      // 非法值归一后同样零徽标
      const dirty = env.renderFromSource({ droppedNit: -1, reviewScope: 'bogus' })
      assert.equal(dirty.state.droppedNit, 0)
      assert.equal(dirty.state.reviewScope, '')
      assert.equal(findNodes(dirty.tree, n => n.props?.className === 'ca-reviewTag').length, 0)
    } finally {
      env.close()
    }
  }
})

test('observe-nudges：readObservationRecords 合并轮转分片（含 stuck-event v2），兼容单文件与缺失文件', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-observe-rot-'))
  try {
    const base = path.join(dir, 'decisions.jsonl')
    const t = Date.parse('2026-12-20T10:00:00Z')
    const mkTurn = (n, sessionId, ts) => JSON.stringify({ ts, kind: 'turn', sessionId, turn: n, nudgeInjected: 1, nudgeFollowed: n % 2 })
    const mkStuck = (id, ts) => JSON.stringify({
      ts,
      kind: 'stuck-event',
      mechanismVersion: 'stuck-nudge-v2',
      sessionHash: 'abcdef1234567890',
      eventId: id,
      type: 'A',
      independentSample: true,
      advisorDispatched: id % 2 === 1,
    })
    fs.writeFileSync(`${base}.2`, [mkTurn(1, 's-oldest', t), mkStuck(1, t + 1)].join('\n') + '\n')
    fs.writeFileSync(`${base}.1`, [mkTurn(2, 's-mid', t + 10), mkStuck(2, t + 11)].join('\n') + '\n')
    fs.writeFileSync(base, [mkTurn(3, 's-new', t + 20), mkStuck(3, t + 21), 'broken json line'].join('\n') + '\n')

    const merged = readObservationRecords(base)
    assert.equal(merged.length, 6, '应合并 .2 + .1 + 当前文件并跳过坏行')
    assert.deepEqual(merged.filter(r => r.kind === 'turn').map(r => r.sessionId), ['s-oldest', 's-mid', 's-new'])
    assert.equal(merged.filter(r => r.kind === 'stuck-event').length, 3)
    const v2 = summarizeStuckNudgeV2(merged)
    assert.equal(v2.events, 3)
    assert.equal(v2.independentSamples, 3)

    // 单文件自定义 --log：只读该文件
    const custom = path.join(dir, 'custom.jsonl')
    fs.writeFileSync(custom, mkTurn(9, 's-only', t + 100) + '\n')
    const single = readObservationRecords(custom)
    assert.equal(single.length, 1)
    assert.equal(single[0].sessionId, 's-only')

    // 只有轮转分片而主文件不存在：仍读到分片；全不存在返回 []
    const shardOnly = path.join(dir, 'shard-only.jsonl')
    fs.writeFileSync(`${shardOnly}.1`, mkTurn(7, 's-shard', t + 50) + '\n')
    assert.equal(readObservationRecords(shardOnly).length, 1)
    assert.deepEqual(readObservationRecords(path.join(dir, 'missing.jsonl')), [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
