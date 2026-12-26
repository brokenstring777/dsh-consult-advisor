/**
 * 体验优化第 3 项回归：
 * 1) 统计端点只透传独立复核纯元数据白名单（无 reason / 正文）；
 * 2) buildAdvisorAskDraft 纯函数与 effort 枚举过滤；
 * 3) 胶囊独立复核入口 / audit 子页（策略隐藏、禁用态、标记与取消）；
 * 4) 胶囊临时会诊入口（inputActions → clipboard → 手动命令条三级降级，绝不自动发送）；
 * 5) 三档协作模式大白话说明（中英文）、finalReviewHint 耗时预期与 data-field 顺序。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  collectText,
  createCordisLikeCtx,
  createReactHarness,
  findNodes,
  flush,
  loadClientModule,
} from './client-harness.mjs'
import { STATS_ROUTE_PATH, registerStatsRoute } from '../src/probe.js'

function makeResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body },
  }
}

function makeStatsRoute(options = {}) {
  let registered
  const ctx = {
    inject(deps, cb) {
      if (deps.includes('webServer')) {
        cb({
          webServer: {
            register(route) {
              registered = route
              return () => {}
            },
          },
        })
      }
    },
  }
  const runtime = options.runtime || {
    globalStats: () => ({ totalCalls: 0 }),
    statsOf: () => ({ totalCalls: 1 }),
  }
  const dispose = registerStatsRoute(ctx, runtime, options.routeOptions || {})
  assert.ok(registered, '应注册 stats 路由')
  return { route: registered, dispose }
}

async function invokeStats(route, path) {
  let statusCode = 0
  let raw = ''
  const req = {
    method: 'GET',
    url: path,
    headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' },
  }
  const res = {
    writableEnded: false,
    writeHead(code) { statusCode = code },
    end(chunk) {
      raw += chunk ?? ''
      this.writableEnded = true
    },
  }
  await route.handler(req, res)
  return { statusCode, body: JSON.parse(raw), raw }
}

function makeCapsuleEnv(options = {}) {
  const harness = createReactHarness()
  const calls = { commands: [], stats: [], mutate: [] }
  const auditBox = {
    value: options.audit === undefined ? { state: 'none', template: 'general' } : options.audit,
  }
  const settings = {
    auditPolicy: 'explicit',
    provider: 'p',
    model: 'm',
    reasoningEffort: 'high',
    confirmBeforeSend: false,
    ...(options.settings || {}),
  }
  const form = {
    getSnapshot: () => ({ status: 'ready', writable: true, value: { ...settings } }),
    subscribe: () => () => {},
    async mutate(ops) {
      calls.mutate.push(ops)
      return true
    },
  }
  const fetchImpl = async (url, init) => {
    const href = String(url)
    calls.stats.push({ url: href, init })
    if (href.includes('/plugins/consult-advisor/stats')) {
      const body = { ok: true, global: null, session: { totalCalls: 0, activeRequests: [] } }
      if (auditBox.value !== undefined) body.audit = auditBox.value
      return makeResponse(200, body)
    }
    return makeResponse(404, { ok: false, status: 'no_endpoint' })
  }
  const globals = { fetch: fetchImpl }
  if (options.navigator !== undefined) globals.navigator = options.navigator
  const mod = loadClientModule(harness.react, globals)
  const ctx = createCordisLikeCtx()
  const registrations = []
  ctx.provide('locale', { getSnapshot: () => ({ active: options.locale || 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', { get: () => form })
  const groups = [{ id: 'p', name: 'Provider P', models: [{ id: 'm', name: 'Model M' }] }]
  const modelsNamespace = { async catalog() { return { ok: true, value: { groups } } } }
  const commandsNamespace = {
    async execute(sessionId, line) {
      calls.commands.push({ sessionId, line })
      if (typeof options.onCommand === 'function') options.onCommand(line, auditBox)
      return { ok: true, value: {} }
    },
  }
  ctx.provide('remote', { models: modelsNamespace, commands: commandsNamespace })
  ctx.provide('remote.models', modelsNamespace)
  ctx.provide('remote.commands', commandsNamespace)
  ctx.provide('slots', {
    inject: (_name, cb) => cb(),
    register: (meta, component) => {
      registrations.push({ meta, component })
      return () => {}
    },
  })
  mod.apply(ctx)
  const capsule = registrations.find(entry => entry.meta.name === 'conversation.input.right')
  assert.ok(capsule, '应注册输入栏胶囊')
  const projection = options.sessionProjection !== undefined ? options.sessionProjection : null
  const props = {
    locked: false,
    sessionId: options.sessionId || 'sess-shortcuts',
    useSession: selector => selector({ subagent: null }),
    useProjection: key => {
      if (key === 'consultAdvisorSession') return projection
      if (key === 'modelSelection') return options.mainProjection || null
      return null
    },
    ...(options.inputActions !== undefined ? { inputActions: options.inputActions } : {}),
  }
  let tree = harness.render(capsule.component, props)
  const settle = async (times = 2) => {
    for (let i = 0; i < times; i += 1) {
      await flush()
      tree = harness.rerender()
    }
    return tree
  }
  const getPop = () => findNodes(
    tree,
    node => node.props?.['data-pane'] !== undefined && node.props?.className?.includes?.('ca-pop'),
  )[0]
  return {
    harness,
    ctx,
    capsule,
    props,
    mod,
    calls,
    auditBox,
    settings,
    get tree() { return tree },
    settle,
    getPop,
    async open() {
      await settle(2)
      const trigger = findNodes(tree, node => node.type === 'button' && node.props?.className === 'ca-capsule')[0]
      assert.ok(trigger, '应渲染胶囊触发器')
      trigger.props.onClick()
      tree = harness.rerender()
      await settle(2)
      const pop = getPop()
      assert.ok(pop, '应打开弹层')
      return pop
    },
    async after(fn) {
      fn()
      tree = harness.rerender()
      return settle(2)
    },
    close() {
      harness.unmount()
      ctx.dispose()
    },
  }
}

const byAction = (root, action) => findNodes(root, node => node.props?.['data-action'] === action)[0]
const auditTemplates = root => findNodes(root, node => node.props?.['data-audit-template'] !== undefined)
const byAttr = (root, attr) => findNodes(root, node => node.props?.[attr] !== undefined)

test('stats 端点只透传 audit 纯元数据白名单，不含 reason 或任何正文', async () => {
  const { route, dispose } = makeStatsRoute({
    routeOptions: {
      readAuditStatus: () => ({
        state: 'pending',
        template: 'security',
        expiresAt: 1_700_000_000_000,
        reason: 'SECRET_REASON_TEXT',
        terminalReason: 'SECRET_TERMINAL_REASON',
        advice: 'SECRET_ADVICE_BODY',
        messageId: 'SECRET_MESSAGE_ID',
      }),
    },
  })
  try {
    const res = await invokeStats(route, `${STATS_ROUTE_PATH}?sessionId=s1`)
    assert.equal(res.statusCode, 200)
    assert.equal(res.body.ok, true)
    assert.deepEqual(res.body.global, { totalCalls: 0 })
    assert.deepEqual(res.body.session, { totalCalls: 1 })
    assert.deepEqual(res.body.audit, {
      state: 'pending',
      template: 'security',
      expiresAt: 1_700_000_000_000,
    })
    assert.deepEqual(Object.keys(res.body.audit).sort(), ['expiresAt', 'state', 'template'])
    assert.ok(!('reason' in res.body.audit))
    assert.ok(!res.raw.includes('SECRET_REASON_TEXT'))
    assert.ok(!res.raw.includes('SECRET_ADVICE_BODY'))
    assert.ok(!res.raw.includes('SECRET_TERMINAL_REASON'))
    assert.ok(!res.raw.includes('SECRET_MESSAGE_ID'))
  } finally {
    dispose()
  }
})

test('stats 端点：expiresAt 非正数时省略；state=none 且无 session 时省略 audit；非法状态不输出', async () => {
  let status = { state: 'none', template: 'general', expiresAt: 0, reason: 'SECRET_REASON_TEXT' }
  const first = makeStatsRoute({ routeOptions: { readAuditStatus: () => status } })
  try {
    const withSession = await invokeStats(first.route, `${STATS_ROUTE_PATH}?sessionId=s1`)
    assert.deepEqual(withSession.body.audit, { state: 'none', template: 'general' })
    assert.ok(!('expiresAt' in withSession.body.audit))
    assert.ok(!withSession.raw.includes('SECRET_REASON_TEXT'))
  } finally {
    first.dispose()
  }

  const noSession = makeStatsRoute({
    runtime: { globalStats: () => ({ totalCalls: 0 }), statsOf: () => undefined },
    routeOptions: { readAuditStatus: () => ({ state: 'none', template: 'general', expiresAt: 0 }) },
  })
  try {
    const res = await invokeStats(noSession.route, `${STATS_ROUTE_PATH}?sessionId=s1`)
    assert.ok(!('session' in res.body))
    assert.ok(!('audit' in res.body))
  } finally {
    noSession.dispose()
  }

  const invalid = makeStatsRoute({
    routeOptions: { readAuditStatus: () => ({ state: 'NOT_A_STATE', template: 'security', reason: 'SECRET' }) },
  })
  try {
    const res = await invokeStats(invalid.route, `${STATS_ROUTE_PATH}?sessionId=s1`)
    assert.ok(!('audit' in res.body))
    assert.ok(!res.raw.includes('SECRET'))
  } finally {
    invalid.dispose()
  }
})

test('buildAdvisorAskDraft：无模型返回空串，带/不带合法 effort 正确，非法 effort 被过滤', () => {
  const mod = loadClientModule(createReactHarness().react)
  const build = mod.__catalog.buildAdvisorAskDraft
  assert.equal(typeof build, 'function')
  assert.equal(build('', 'm', 'high'), '')
  assert.equal(build('p', '', 'high'), '')
  assert.equal(build('', '', ''), '')
  assert.equal(build(null, 'm', 'high'), '')
  assert.equal(build('p', 'm'), '/advisor ask p/m ')
  assert.equal(build('p', 'm', ''), '/advisor ask p/m ')
  assert.equal(build('p', 'm', 'high'), '/advisor ask p/m --effort high ')
  assert.equal(build(' p ', ' m ', ' HIGH '), '/advisor ask p/m --effort high ')
  assert.equal(build('p', 'm', 'ultra'), '/advisor ask p/m ')
  assert.equal(build('p', 'm', 'none'), '/advisor ask p/m ')
  for (const level of ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']) {
    assert.equal(build('p', 'm', level), `/advisor ask p/m --effort ${level} `)
  }
})

test('fetchSessionStats 原样透传 audit 对象，缺失时为 null', async () => {
  const audit = { state: 'pending', template: 'security', expiresAt: 123 }
  let body = { ok: true, session: { totalCalls: 1 }, global: null, audit }
  const mod = loadClientModule(createReactHarness().react, {
    fetch: async () => makeResponse(200, body),
  })
  const api = mod.__liveStats
  const withAudit = await api.fetchSessionStats('s1')
  assert.deepEqual(withAudit.audit, audit)
  body = { ok: true }
  const withoutAudit = await api.fetchSessionStats('s1')
  assert.equal(withoutAudit.audit, null)
})

test('胶囊：auditPolicy=off 时隐藏独立复核入口', async () => {
  const env = makeCapsuleEnv({
    settings: { auditPolicy: 'off' },
    sessionProjection: { enabled: true, provider: 'p', model: 'm', rev: 1 },
  })
  try {
    const pop = await env.open()
    assert.equal(findNodes(pop, node => node.props?.['data-action'] === 'pick-audit').length, 0)
  } finally {
    env.close()
  }
})

test('胶囊 audit 子页：未开启顾问时模板按钮置灰禁用且不发命令', async () => {
  const env = makeCapsuleEnv({ sessionProjection: null })
  try {
    let pop = await env.open()
    const row = byAction(pop, 'pick-audit')
    assert.ok(row, '关闭顾问但政策未关时应显示独立复核入口')
    assert.ok(collectText(row).join(' ').includes('未标记'))
    await env.after(() => row.props.onClick())
    pop = env.getPop()
    assert.equal(pop.props['data-pane'], 'audit')
    assert.ok(collectText(pop).join(' ').includes('需先选好模型并开启本对话顾问'))
    const templates = auditTemplates(pop)
    assert.deepEqual(templates.map(node => node.props['data-audit-template']), ['general', 'security', 'architecture', 'release'])
    for (const node of templates) assert.equal(node.props.disabled, true, `${node.props['data-audit-template']} 应置灰禁用`)
    templates[0].props.onClick()
    await env.settle(2)
    assert.equal(env.calls.commands.length, 0, '禁用态不得发送命令')
  } finally {
    env.close()
  }
})

test('胶囊 audit 子页：点击 security 发送命令并标记，取消发送 off 回到未标记', async () => {
  const env = makeCapsuleEnv({
    sessionProjection: { enabled: true, provider: 'p', model: 'm', reasoningEffort: 'high', strategy: 'minimax', rev: 2 },
    onCommand(line, box) {
      if (line === '/advisor audit security') box.value = { state: 'pending', template: 'security' }
      if (line === '/advisor audit off') box.value = { state: 'none', template: 'general' }
    },
  })
  try {
    let pop = await env.open()
    let row = byAction(pop, 'pick-audit')
    assert.ok(row, '应显示独立复核入口')
    assert.ok(collectText(row).join(' ').includes('未标记'))
    await env.after(() => row.props.onClick())
    pop = env.getPop()
    assert.equal(pop.props['data-pane'], 'audit')
    assert.ok(collectText(pop).join(' ').includes('仅作用于下一条消息收尾，发送前强制确认预览'))
    let templates = auditTemplates(pop)
    assert.deepEqual(templates.map(node => node.props['data-audit-template']), ['general', 'security', 'architecture', 'release'])
    for (const node of templates) assert.equal(node.props.disabled, false)
    const security = templates.find(node => node.props['data-audit-template'] === 'security')
    assert.ok(collectText(security).join(' ').includes('安全'))
    const statsBefore = env.calls.stats.length
    await env.after(() => security.props.onClick())
    pop = env.getPop()
    assert.deepEqual(env.calls.commands.map(call => call.line), ['/advisor audit security'])
    assert.equal(env.calls.commands[0].sessionId, 'sess-shortcuts')
    const notice = byAttr(pop, 'data-audit-notice').find(node => node.props['data-audit-notice'] === 'true')
    assert.ok(notice, '成功应在行内展示提示')
    assert.ok(collectText(notice).join('').includes('已标记独立复核 · 安全'))
    templates = auditTemplates(pop)
    const selected = templates.find(node => node.props['data-audit-template'] === 'security')
    assert.equal(selected.props['data-selected'], 'true')
    assert.equal(selected.props['aria-checked'], true)
    for (const other of templates.filter(node => node.props['data-audit-template'] !== 'security')) {
      assert.equal(other.props['data-selected'], 'false')
    }
    assert.ok(env.calls.stats.length > statsBefore, '命令成功后应触发一次静默统计刷新')
    const cancel = byAction(pop, 'cancel-audit')
    assert.ok(cancel, 'pending 时展示取消按钮')
    assert.equal(cancel.props.disabled, false)
    await env.after(() => byAction(env.getPop(), 'back-home').props.onClick())
    pop = env.getPop()
    row = byAction(pop, 'pick-audit')
    assert.ok(collectText(row).join(' ').includes('已标记 · 安全'))
    await env.after(() => row.props.onClick())
    pop = env.getPop()
    const cancelBtn = byAction(pop, 'cancel-audit')
    assert.ok(cancelBtn)
    await env.after(() => cancelBtn.props.onClick())
    pop = env.getPop()
    assert.deepEqual(env.calls.commands.map(call => call.line), ['/advisor audit security', '/advisor audit off'])
    assert.equal(byAction(pop, 'cancel-audit'), undefined, '取消后不再展示取消按钮')
    for (const node of auditTemplates(pop)) assert.equal(node.props['data-selected'], 'false')
    const cancelNotice = findNodes(pop, node => node.props?.['data-audit-notice'] === 'true')[0]
    assert.ok(cancelNotice)
    assert.ok(collectText(cancelNotice).join('').includes('已取消独立复核标记'))
    await env.after(() => byAction(env.getPop(), 'back-home').props.onClick())
    pop = env.getPop()
    row = byAction(pop, 'pick-audit')
    assert.ok(collectText(row).join(' ').includes('未标记'))
  } finally {
    env.close()
  }
})

test('胶囊 audit 子页：armed / in_flight / delivered 态禁用模板与取消按钮且不发命令', async () => {
  for (const state of ['armed', 'in_flight', 'delivered']) {
    const env = makeCapsuleEnv({
      sessionProjection: { enabled: true, provider: 'p', model: 'm', reasoningEffort: 'high', strategy: 'minimax', rev: 2 },
      audit: { state, template: 'security' },
    })
    try {
      let pop = await env.open()
      const row = byAction(pop, 'pick-audit')
      assert.ok(collectText(row).join(' ').includes(state === 'delivered' ? '待主模型回应' : '本轮执行中'))
      await env.after(() => row.props.onClick())
      pop = env.getPop()
      assert.ok(collectText(pop).join(' ').includes('当前轮已进入复核或待回应'))
      const templates = auditTemplates(pop)
      assert.equal(templates.length, 4)
      for (const node of templates) assert.equal(node.props.disabled, true, `${state}: 模板应禁用`)
      const cancel = byAction(pop, 'cancel-audit')
      assert.ok(cancel, `${state}: 应展示置灰的取消按钮`)
      assert.equal(cancel.props.disabled, true, `${state}: 取消按钮应禁用`)
      templates[0].props.onClick()
      cancel.props.onClick()
      await env.settle(2)
      assert.equal(env.calls.commands.length, 0, `${state}: 禁用态不得发送命令`)
    } finally {
      env.close()
    }
  }
})

test('胶囊 ask 入口：关闭顾问但有记住模型时仍可点击；优先 insertText 且绝不 submit', async () => {
  const inputCalls = { captureInsertion: [], insertText: [], setDraft: [], insertQuote: [], submit: [] }
  const span = { draftRev: 7, start: 0, end: 0 }
  const inputActions = {
    captureInsertion() { inputCalls.captureInsertion.push('capture'); return span },
    insertText(text, tokenSpan) { inputCalls.insertText.push([text, tokenSpan]); return tokenSpan === span },
    setDraft(text) { inputCalls.setDraft.push(text); return true },
    insertQuote(text) { inputCalls.insertQuote.push(text); return true },
    submit(...args) { inputCalls.submit.push(args); return true },
  }
  const env = makeCapsuleEnv({ sessionProjection: null, inputActions })
  try {
    let pop = await env.open()
    const ask = byAction(pop, 'copy-ask-command')
    assert.ok(ask, '应显示临时问一次入口')
    assert.equal(ask.props.disabled, false, '关闭顾问但有记住模型时应可点击')
    await env.after(() => ask.props.onClick())
    pop = env.getPop()
    assert.equal(inputCalls.captureInsertion.length, 1, '应先 captureInsertion() 取 TokenSpan')
    assert.deepEqual(inputCalls.insertText, [['/advisor ask p/m --effort high ', span]])
    assert.deepEqual(inputCalls.setDraft, [])
    assert.deepEqual(inputCalls.insertQuote, [])
    assert.equal(inputCalls.submit.length, 0, '绝不触发 submit')
    assert.equal(env.calls.commands.length, 0, '绝不自动发送命令/消息')
    assert.equal(env.calls.mutate.length, 0)
    const notice = findNodes(pop, node => node.props?.['data-ask-notice'] === 'true')[0]
    assert.ok(notice, '插入成功应在行内提示')
    assert.ok(collectText(notice).join('').includes('已填入输入框，补充问题后发送'))
    assert.equal(findNodes(pop, node => node.props?.['data-advisor-ask-draft'] !== undefined).length, 0)
  } finally {
    env.close()
  }
})

test('胶囊 ask 入口：真实 insertText(text, span) 返回 false 时直接降级 clipboard，不调用 setDraft / insertQuote', async () => {
  const calls = { insertText: [], setDraft: [], insertQuote: [], copied: [] }
  const span = { draftRev: 3, start: 2, end: 2 }
  const env = makeCapsuleEnv({
    sessionProjection: null,
    navigator: { clipboard: { async writeText(text) { calls.copied.push(text); return true } } },
    inputActions: {
      captureInsertion() { return span },
      insertText(text, tokenSpan) { calls.insertText.push([text, tokenSpan]); return false },
      setDraft(text) { calls.setDraft.push(text); return true },
      insertQuote(text) { calls.insertQuote.push(text); return true },
      submit() { throw new Error('不得调用 submit') },
    },
  })
  try {
    const pop = await env.open()
    await env.after(() => byAction(pop, 'copy-ask-command').props.onClick())
    assert.deepEqual(calls.insertText, [['/advisor ask p/m --effort high ', span]])
    assert.deepEqual(calls.setDraft, [], 'insertText 返回 false 时不得改走 setDraft')
    assert.deepEqual(calls.insertQuote, [], '绝不调用 insertQuote')
    assert.deepEqual(calls.copied, ['/advisor ask p/m --effort high '])
  } finally {
    env.close()
  }
})

test('胶囊 ask 入口：无 insertText 时走真实 setDraft(text)，返回 undefined 也视为写入成功', async () => {
  const calls = { setDraft: [], insertQuote: [], submit: [] }
  const env = makeCapsuleEnv({
    sessionProjection: null,
    inputActions: {
      setDraft(text) { calls.setDraft.push(text) },
      insertQuote(text) { calls.insertQuote.push(text); return true },
      submit(...args) { calls.submit.push(args); return true },
    },
  })
  try {
    let pop = await env.open()
    await env.after(() => byAction(pop, 'copy-ask-command').props.onClick())
    pop = env.getPop()
    assert.deepEqual(calls.setDraft, ['/advisor ask p/m --effort high '])
    assert.deepEqual(calls.insertQuote, [])
    assert.equal(calls.submit.length, 0)
    const notice = findNodes(pop, node => node.props?.['data-ask-notice'] === 'true')[0]
    assert.ok(notice)
    assert.ok(collectText(notice).join('').includes('已填入输入框，补充问题后发送'))
  } finally {
    env.close()
  }
})

test('胶囊 ask 入口：无 inputActions 时降级 clipboard.writeText', async () => {
  const copied = []
  const env = makeCapsuleEnv({
    sessionProjection: null,
    navigator: { clipboard: { async writeText(text) { copied.push(text); return true } } },
  })
  try {
    let pop = await env.open()
    const ask = byAction(pop, 'copy-ask-command')
    await env.after(() => ask.props.onClick())
    pop = env.getPop()
    assert.deepEqual(copied, ['/advisor ask p/m --effort high '])
    const notice = findNodes(pop, node => node.props?.['data-ask-notice'] === 'true')[0]
    assert.ok(notice)
    assert.ok(collectText(notice).join('').includes('已复制命令，粘贴到输入框补充问题'))
    assert.equal(findNodes(pop, node => node.props?.['data-advisor-ask-draft'] !== undefined).length, 0)
  } finally {
    env.close()
  }
})

test('胶囊 ask 入口：两者皆无时展示可选择只读命令条，含完整命令', async () => {
  const env = makeCapsuleEnv({ sessionProjection: null, navigator: null })
  try {
    let pop = await env.open()
    assert.equal(findNodes(pop, node => node.props?.['data-advisor-ask-draft'] !== undefined).length, 0)
    await env.after(() => byAction(env.getPop(), 'copy-ask-command').props.onClick())
    pop = env.getPop()
    const bar = findNodes(pop, node => node.props?.['data-advisor-ask-draft'] === 'true')[0]
    assert.ok(bar, '应展示手动复制命令条')
    assert.equal(collectText(bar).join(''), '/advisor ask p/m --effort high ')
    assert.equal(bar.props.className, 'ca-askDraft')
    assert.equal(bar.props['aria-readonly'], 'true')
    assert.ok(collectText(pop).join(' ').includes('请手动复制下面的命令'))
  } finally {
    env.close()
  }
})

test('胶囊 ask 入口：clipboard 失败时回退手动命令条；未选模型时置灰并提示先选模型', async () => {
  const env = makeCapsuleEnv({
    sessionProjection: null,
    navigator: { clipboard: { async writeText() { throw new Error('denied') } } },
  })
  try {
    let pop = await env.open()
    await env.after(() => byAction(env.getPop(), 'copy-ask-command').props.onClick())
    pop = env.getPop()
    const bar = findNodes(pop, node => node.props?.['data-advisor-ask-draft'] === 'true')[0]
    assert.ok(bar, 'clipboard 拒绝后应回退只读命令条')
    assert.equal(collectText(bar).join(''), '/advisor ask p/m --effort high ')
  } finally {
    env.close()
  }

  const noModel = makeCapsuleEnv({
    settings: { provider: '', model: '', reasoningEffort: '' },
    sessionProjection: null,
  })
  try {
    const pop = await noModel.open()
    const ask = byAction(pop, 'copy-ask-command')
    assert.ok(ask)
    assert.equal(ask.props.disabled, true, '未选模型时应置灰')
    assert.ok(collectText(ask).join(' ').includes('先选好顾问模型'))
  } finally {
    noModel.close()
  }
})

test('胶囊 ask 提示态在关闭弹窗后复位', async () => {
  const env = makeCapsuleEnv({
    sessionProjection: null,
    inputActions: {
      captureInsertion: () => ({ draftRev: 1 }),
      insertText: () => true,
    },
  })
  try {
    let pop = await env.open()
    await env.after(() => byAction(env.getPop(), 'copy-ask-command').props.onClick())
    pop = env.getPop()
    assert.ok(findNodes(pop, node => node.props?.['data-ask-notice'] === 'true').length === 1)
    const trigger = findNodes(env.tree, node => node.type === 'button' && node.props?.className === 'ca-capsule')[0]
    trigger.props.onClick()
    env.harness.rerender()
    await env.settle(1)
    const reopenedTrigger = findNodes(env.tree, node => node.type === 'button' && node.props?.className === 'ca-capsule')[0]
    reopenedTrigger.props.onClick()
    env.harness.rerender()
    await env.settle(2)
    pop = env.getPop()
    assert.equal(findNodes(pop, node => node.props?.['data-ask-notice'] === 'true').length, 0, '关闭再打开后提示应复位')
    assert.equal(findNodes(pop, node => node.props?.['data-advisor-ask-draft'] !== undefined).length, 0)
  } finally {
    env.close()
  }
})

test('协作模式大白话说明（中英文）、finalReviewHint 点出 20–60 秒等待且无硬伤静默，data-field 5 项顺序不变', async () => {
  const mod = loadClientModule(createReactHarness().react)
  const zh = mod.__text.zh
  const en = mod.__text.en
  assert.equal(zh.strategyBreakthroughHint, '仅遇难题求助，不拖慢普通回复')
  assert.equal(zh.strategyMinimaxHint, '关键节点把关，均衡介入')
  assert.equal(zh.strategyProactiveHint, '按步定时巡查，介入更频')
  assert.equal(en.strategyBreakthroughHint, 'Only when stuck; no delay on normal replies')
  assert.equal(en.strategyMinimaxHint, 'Checks key milestones with balanced pacing')
  assert.equal(en.strategyProactiveHint, 'Patrols on step intervals; more frequent')
  assert.match(zh.finalReviewHint, /20–60 秒/)
  assert.match(zh.finalReviewHint, /无硬伤时静默/)
  assert.match(en.finalReviewHint, /20–60s/)
  assert.match(en.finalReviewHint, /silent/i)

  const hazyOld = ['尚未在本对话配置顾问模型', '常规直出任务尽量少打扰', '对齐 MiniMax Code', '每隔固定步数自动请顾问']
  for (const stale of hazyOld) {
    assert.ok(!zh.strategyBreakthroughHint.includes(stale))
    assert.ok(!zh.strategyMinimaxHint.includes(stale))
    assert.ok(!zh.strategyProactiveHint.includes(stale))
  }

  const zhEnv = makeCapsuleEnv({
    sessionProjection: { enabled: false, provider: 'p', model: 'm', rev: 1 },
  })
  try {
    let pop = await zhEnv.open()
    assert.deepEqual(
      findNodes(pop, node => typeof node.props?.['data-field'] === 'string').map(node => node.props['data-field']),
      ['enable', 'model', 'reasoningEffort', 'strategy', 'finalReview'],
    )
    assert.equal(byAction(pop, 'pick-audit').props['data-field'], undefined, '独立复核入口只用 data-action')
    assert.equal(byAction(pop, 'copy-ask-command').props['data-field'], undefined, '临时问一次入口只用 data-action')
    await zhEnv.after(() => byAction(zhEnv.getPop(), 'pick-strategy').props.onClick())
    pop = zhEnv.getPop()
    assert.deepEqual(
      findNodes(pop, node => node.props?.className === 'ca-menuOptionDesc').map(node => collectText(node).join('')),
      ['仅遇难题求助，不拖慢普通回复', '关键节点把关，均衡介入', '按步定时巡查，介入更频'],
    )
  } finally {
    zhEnv.close()
  }

  const enEnv = makeCapsuleEnv({
    locale: 'en-US',
    sessionProjection: { enabled: false, provider: 'p', model: 'm', rev: 1 },
  })
  try {
    let pop = await enEnv.open()
    assert.deepEqual(
      findNodes(pop, node => typeof node.props?.['data-field'] === 'string').map(node => node.props['data-field']),
      ['enable', 'model', 'reasoningEffort', 'strategy', 'finalReview'],
    )
    await enEnv.after(() => byAction(enEnv.getPop(), 'pick-strategy').props.onClick())
    pop = enEnv.getPop()
    assert.deepEqual(
      findNodes(pop, node => node.props?.className === 'ca-menuOptionDesc').map(node => collectText(node).join('')),
      ['Only when stuck; no delay on normal replies', 'Checks key milestones with balanced pacing', 'Patrols on step intervals; more frequent'],
    )
  } finally {
    enEnv.close()
  }
})
