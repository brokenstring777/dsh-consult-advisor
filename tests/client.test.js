import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildClientSource } from '../scripts/build-client.mjs'
import { collectText, createCordisLikeCtx, createReactHarness, findNodes, flush, loadClientModule } from './client-harness.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CLIENT_PATH = path.resolve(HERE, '../client.js')

test('目录读取的四态可区分：有数据 / 真实空目录 / 服务未就绪 / 调用异常失败', async () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const load = mod.__catalog.loadCatalogFromRemote

  // 1) 有数据
  const withData = await load({
    models: {
      async catalog() {
        return { ok: true, value: { groups: [{ id: 'antigravity', name: 'Antigravity', models: [{ id: 'gemini-4-neon', name: 'Neon' }] }], failures: [] } }
      },
    },
  })
  assert.equal(withData.error, undefined, '有数据不应带错误标记')
  assert.equal(withData.groups.length, 1)

  // 2) 真实空目录（目录确实没有模型，且没有 provider 失败）
  const empty = await load({
    models: {
      async catalog() {
        return { ok: true, value: { groups: [], failures: [] } }
      },
    },
  })
  assert.equal(empty.error, undefined, '真实空目录不应报失败')
  assert.equal(empty.groups.length, 0)

  // 3) 服务未就绪：没有 models 命名空间（只有旧的 session 接口）
  const notReady = await load({ session: { async modelCatalog() { return { ok: true, value: { groups: [] } } } } })
  assert.equal(notReady.error, 'no_remote', '缺少 models 命名空间应判服务未就绪')
  assert.equal(notReady.groups.length, 0)

  // 4) 调用异常失败：宿主返回 ok:false
  const failed = await load({ models: { async catalog() { return { ok: false, error: { code: 'INTERNAL', message: 'boom' } } } } })
  assert.equal(failed.error, 'catalog_failed')

  // 5) 调用异常失败：调用抛错
  const threw = await load({ models: { async catalog() { throw new Error('boom') } } })
  assert.equal(threw.error, 'catalog_failed')

  // 6) 调用异常失败：载荷结构非法
  const malformed = await load({ models: { async catalog() { return { ok: true, value: { groups: 'not-an-array' } } } } })
  assert.equal(malformed.error, 'catalog_failed')

  // 7) 调用异常失败：所有 provider 都失败（空目录 + 有 failures）
  const allFailed = await load({
    models: {
      async catalog() {
        return { ok: true, value: { groups: [], failures: [{ id: 'antigravity', name: 'Antigravity', message: 'boom' }] } }
      },
    },
  })
  assert.equal(allFailed.error, 'catalog_failed', '全 provider 失败不应被当成空目录')

  // 8) 部分 provider 失败但仍有可用模型 → 仍是有数据
  const partly = await load({
    models: {
      async catalog() {
        return {
          ok: true,
          value: {
            groups: [{ id: 'antigravity', name: 'Antigravity', models: [{ id: 'gemini-4-neon', name: 'Neon' }] }],
            failures: [{ id: 'broken', name: 'Broken', message: 'boom' }],
          },
        }
      },
    },
  })
  assert.equal(partly.error, undefined, '个别 provider 失败不应报整体失败')
  assert.equal(partly.groups.length, 1)

  harness.unmount()
})

test('等待 models 命名空间期间卸载插件会清理等待计时器', async () => {
  const harness = createReactHarness()
  const scheduled = []
  const mod = loadClientModule(harness.react, {
    setTimeout(fn, delay) {
      const handle = { fn, delay, cleared: false, unref() {} }
      scheduled.push(handle)
      return handle
    },
    clearTimeout(handle) {
      if (handle) handle.cleared = true
    },
  })
  const ctx = createCordisLikeCtx()
  mod.apply(ctx)
  assert.equal(scheduled.length, 1, '未注入 models 命名空间时应注册等待计时器')
  assert.equal(scheduled[0].cleared, false)

  ctx.dispose()
  assert.equal(scheduled[0].cleared, true, '卸载插件时必须 clearTimeout 防止残留计时器')
  harness.unmount()
})

test('交付前审阅节点定义：仅独占认领自己的 <advisor-review> 消息，不误伤普通消息或巡检 notice', () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const rr = mod.__reviewRow
  assert.ok(rr)

  const def = rr.createAdvisorReviewDefinition()
  assert.equal(def.kind, 'advisor-review')
  assert.equal(def.target, 'chat')

  const finalReviewEvent = {
    seq: 12,
    time: 1700000000000,
    type: 'user/message',
    surfaceOp: 'append',
    data: {
      id: 'rev-1',
      role: 'user',
      source: {
        kind: 'plugin:consult-advisor',
        form: 'notice',
        summary: 'Advisor final review (route=antigravity/gemini-4-neon, outcome=advice)',
        decisionId: 'd-mfk3n2-1',
      },
      content: [{
        type: 'text',
        text: '<advisor-review>\nPreamble\n\n<advice>\nUse data from report.md.\nKeep reply to one sentence.\n</advice>\n</advisor-review>',
      }],
    },
  }

  assert.deepEqual(
    JSON.parse(JSON.stringify(def.match(finalReviewEvent))),
    { id: 'rev-1', role: 'start', exclusive: true },
  )

  // 绝不认领普通用户消息、巡检 notice、replace 事件或其他插件来源。
  assert.equal(def.match({
    ...finalReviewEvent,
    data: { ...finalReviewEvent.data, source: { kind: 'user' } },
  }), null)
  assert.equal(def.match({
    ...finalReviewEvent,
    surfaceOp: { op: 'replace', range: { fromSeq: 1, toSeq: 10 } },
  }), null)
  assert.equal(def.match({
    ...finalReviewEvent,
    data: {
      ...finalReviewEvent.data,
      content: [{ type: 'text', text: '[Advisor reviewed · proactive check (step 10)]\n\nCheck X' }],
    },
  }), null)
  assert.equal(def.match({
    ...finalReviewEvent,
    type: 'assistant/message',
  }), null)

  const loc = { kind: 'step', turn: { turn: 1 }, step: { step: 2 } }
  const state = def.start(null, { event: finalReviewEvent, role: 'start', location: loc })
  assert.equal(state.route, 'antigravity/gemini-4-neon')
  assert.equal(state.outcome, 'advice')
  assert.equal(state.advice, 'Use data from report.md.\nKeep reply to one sentence.')

  const node = def.buildViewNode({
    key: '14:advisor-reviewrev-1',
    id: 'rev-1',
    state,
    start: { event: finalReviewEvent, role: 'start', location: loc },
    matches: [{ event: finalReviewEvent, role: 'start', location: loc }],
  })
  assert.equal(node.kind, 'advisor-review')
  assert.equal(node.target, 'chat')
  assert.equal(node.anchorSeq, 12)
  assert.equal(node.visibility, 'visible')
  // 折叠行必须站在回合过程折叠区之外（groupTree 'turn'），
  // 否则会被宿主并进「已调用工具」那一组过程折叠，折叠状态下整行不可见。
  assert.equal(node.groupTree, 'turn')
  assert.equal(node.data.advice, 'Use data from report.md.\nKeep reply to one sentence.')
  // 关联令牌（决策 id）从 source 透传到节点数据：客户端「忽略」按钮靠它
  // 把用户的表态挂回**正确的**那条建议上。
  assert.equal(state.decisionId, 'd-mfk3n2-1')
  assert.equal(node.data.decisionId, 'd-mfk3n2-1')
})

test('交付前审阅行两个动作：忽略回传关联令牌（不含正文），引用到输入框不自动发送', async () => {
  const harness = createReactHarness()
  const posted = []
  const mod = loadClientModule(harness.react, {
    fetch: (url, init) => {
      posted.push({ url: String(url), body: init?.body })
      return Promise.resolve({
        status: 200,
        json: () => Promise.resolve({ ok: true, status: 'ok', id: 'i-1' }),
      })
    },
  })
  const ctx = createCordisLikeCtx()
  const registrations = []

  ctx.provide('locale', {
    getSnapshot: () => ({ active: 'zh-CN' }),
    subscribe: () => () => {},
  })
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })
  ctx.provide('uiConversation', { events: { register: () => () => {} } })

  mod.apply(ctx)
  const nodeReg = registrations.find(r => r.meta.name === 'conversation.chat.node' && r.meta.key === 'advisor-review')
  assert.ok(nodeReg, '应注册 advisor-review 节点渲染器')

  const advice = '请按 report.md 里的数值重写，并压成一句话。'
  const reviewNode = {
    key: 'node-rev-1',
    kind: 'advisor-review',
    anchorSeq: 12,
    data: {
      id: 'rev-1',
      seq: 12,
      time: 1700000000000,
      route: 'antigravity/gemini-4-neon',
      outcome: 'advice',
      summary: 'Advisor final review (route=antigravity/gemini-4-neon, outcome=advice)',
      advice,
      decisionId: 'd-mfk3n2-1',
    },
  }

  const quoted = []
  const submitted = []
  const inputActions = {
    insertQuote: (text) => { quoted.push(text); return true },
    submit: () => { submitted.push('submit'); return true },
  }

  // 1) 展开后出现两个动作按钮。
  let tree = harness.render(nodeReg.component, { node: reviewNode, inputActions, sessionId: 'sess-1' })
  findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-reviewRowBtn')[0].props.onClick()
  tree = harness.rerender()
  const actions = findNodes(tree, n => n.props?.['data-advisor-review-action'] !== undefined)
  assert.equal(actions.length, 2, '应有「忽略」与「引用到输入框」两个动作')
  assert.ok(actions.some(n => n.props['data-advisor-review-action'] === 'ignore'))
  assert.ok(actions.some(n => n.props['data-advisor-review-action'] === 'quote'))

  // 2) 「引用到输入框」把建议正文插进输入框，且**不自动发送**。
  actions.find(n => n.props['data-advisor-review-action'] === 'quote').props.onClick()
  assert.deepEqual(quoted, [advice], '建议正文应原样进输入框')
  assert.deepEqual(submitted, [], '引用到输入框不得自动发送')

  // 3) 「忽略」只回传关联令牌（决策 id），请求体不含建议正文。
  actions.find(n => n.props['data-advisor-review-action'] === 'ignore').props.onClick()
  await flush()
  await flush()
  assert.equal(posted.length, 1, '应向宿主发一次审阅动作请求')
  assert.ok(posted[0].url.endsWith('/plugins/consult-advisor/review-action'))
  const payload = JSON.parse(posted[0].body)
  assert.equal(payload.action, 'ignore')
  assert.equal(payload.decisionId, 'd-mfk3n2-1')
  assert.equal(payload.sessionId, 'sess-1')
  assert.ok(!posted[0].body.includes('report.md'), '请求体不得含建议正文')

  harness.unmount()
  ctx.dispose()
})

test('交付前审阅行：没有决策 id 时不显示「忽略」，不让用户点注定挂不上的动作', () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const ctx = createCordisLikeCtx()
  const registrations = []

  ctx.provide('locale', {
    getSnapshot: () => ({ active: 'zh-CN' }),
    subscribe: () => () => {},
  })
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })
  ctx.provide('uiConversation', { events: { register: () => () => {} } })

  mod.apply(ctx)
  const nodeReg = registrations.find(r => r.meta.name === 'conversation.chat.node' && r.meta.key === 'advisor-review')
  assert.ok(nodeReg)

  const reviewNode = {
    key: 'node-rev-1',
    kind: 'advisor-review',
    anchorSeq: 12,
    data: {
      id: 'rev-1',
      seq: 12,
      time: 1700000000000,
      route: 'antigravity/gemini-4-neon',
      outcome: 'advice',
      summary: 'Advisor final review (route=antigravity/gemini-4-neon, outcome=advice)',
      advice: '请按 report.md 里的数值重写。',
      decisionId: '',
    },
  }

  const inputActions = { insertQuote: () => true }
  let tree = harness.render(nodeReg.component, { node: reviewNode, inputActions, sessionId: 'sess-1' })
  findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-reviewRowBtn')[0].props.onClick()
  tree = harness.rerender()
  const actions = findNodes(tree, n => n.props?.['data-advisor-review-action'] !== undefined)
  assert.equal(actions.length, 1)
  assert.equal(actions[0].props['data-advisor-review-action'], 'quote')

  harness.unmount()
  ctx.dispose()
})

test('交付前审阅 UI：注册 AdvisorReviewRow 与 turnTail 修订尾注，可展开查看建议', async () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const ctx = createCordisLikeCtx()
  const registeredDefs = []
  const registrations = []

  ctx.provide('locale', {
    getSnapshot: () => ({ active: 'zh-CN' }),
    subscribe: () => () => {},
  })
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })
  ctx.provide('uiConversation', {
    events: {
      register: def => { registeredDefs.push(def); return () => {} },
    },
  })

  mod.apply(ctx)

  assert.equal(registeredDefs.length, 1)
  assert.equal(registeredDefs[0].kind, 'advisor-review')
  const nodeReg = registrations.find(r => r.meta.name === 'conversation.chat.node' && r.meta.key === 'advisor-review')
  const tailReg = registrations.find(r => r.meta.name === 'conversation.chat.turnTail' && r.meta.id === 'consult-advisor')
  assert.ok(nodeReg, '应注册 advisor-review 节点渲染器')
  assert.ok(tailReg, '应注册 consult-advisor turnTail 条目')

  const reviewNode = {
    key: 'node-rev-1',
    kind: 'advisor-review',
    anchorSeq: 12,
    data: {
      id: 'rev-1',
      seq: 12,
      time: 1700000000000,
      route: 'antigravity/gemini-4-neon',
      outcome: 'advice',
      summary: 'Advisor final review (route=antigravity/gemini-4-neon, outcome=advice)',
      advice: '请按 report.md 里的数值重写，并压成一句话。',
    },
  }

  // 1) 渲染折叠审阅行并点击展开建议正文。
  let tree = harness.render(nodeReg.component, { node: reviewNode })
  const rowTextCollapsed = collectText(tree).join(' ')
  assert.ok(rowTextCollapsed.includes('顾问审阅建议'))
  assert.ok(rowTextCollapsed.includes('antigravity/gemini-4-neon'))
  assert.equal(findNodes(tree, n => n.props?.['data-advisor-review-body'] === 'true').length, 0)

  findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-reviewRowBtn')[0].props.onClick()
  tree = harness.rerender()
  const body = findNodes(tree, n => n.props?.['data-advisor-review-body'] === 'true')[0]
  assert.ok(body)
  assert.ok(collectText(body).join(' ').includes('请按 report.md 里的数值重写'))
  harness.unmount()

  // 2) 渲染 turnTail：本轮审阅后已有助手回复时只说「已附意见 · 主模型已回应」，
  //    绝不因为「之后有回复」就断言「已按顾问意见修订」；无审阅轮次返回 null。
  const fakeSnapshot = {
    locations: {
      getTurn: turn => (turn === 1 ? ['node-draft', 'node-rev-1', 'node-rewrite'] : ['node-other']),
    },
    nodes: new Map([
      ['node-draft', { key: 'node-draft', kind: 'assistant-step', anchorSeq: 10, data: { blocks: [{ kind: 'text', text: 'Draft' }] } }],
      ['node-rev-1', reviewNode],
      ['node-rewrite', { key: 'node-rewrite', kind: 'assistant-step', anchorSeq: 14, data: { blocks: [{ kind: 'text', text: 'Revised.' }] } }],
      ['node-other', { key: 'node-other', kind: 'assistant-step', anchorSeq: 20, data: { blocks: [{ kind: 'text', text: 'Plain turn' }] } }],
    ]),
  }
  const useChat = selector => selector(fakeSnapshot)

  const emptyTail = harness.render(tailReg.component, { turn: { turn: 2 }, seq: 20, openFile: () => {}, useChat })
  assert.equal(emptyTail, null, '没有审阅意见的回合不应渲染尾注')
  harness.unmount()

  let tailTree = harness.render(tailReg.component, { turn: { turn: 1 }, seq: 14, openFile: () => {}, useChat })
  assert.ok(tailTree)
  const tailText = collectText(tailTree).join(' ')
  assert.ok(tailText.includes('已附顾问审阅意见'))
  assert.ok(tailText.includes('主模型已回应'))
  assert.ok(!tailText.includes('已按顾问意见修订'), '尾注不得凭「之后有回复」断言按顾问意见修订')
  assert.ok(tailText.includes('antigravity/gemini-4-neon'))
  assert.equal(findNodes(tailTree, n => n.props?.['data-advisor-revision-body'] === 'true').length, 0)

  findNodes(tailTree, n => n.type === 'button' && n.props?.className === 'ca-revisionToggle')[0].props.onClick()
  tailTree = harness.rerender()
  const tailBody = findNodes(tailTree, n => n.props?.['data-advisor-revision-body'] === 'true')[0]
  assert.ok(tailBody)
  assert.ok(collectText(tailBody).join(' ').includes('请按 report.md 里的数值重写'))

  harness.unmount()
  ctx.dispose()
})

test('客户端审阅行与尾注：区分独立复核意见与处置回执、回执行不显动作按钮、英文失败原因用英文冒号', () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const ctx = createCordisLikeCtx()
  const registrations = []
  let activeLocale = 'zh-CN'
  ctx.provide('locale', {
    getSnapshot: () => ({ active: activeLocale }),
    subscribe: () => () => {},
  })
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })
  const registeredDefs = []
  ctx.provide('uiConversation', {
    events: {
      register: def => { registeredDefs.push(def); return () => {} },
    },
  })
  mod.apply(ctx)

  const nodeReg = registrations.find(r => r.meta.name === 'conversation.chat.node' && r.meta.key === 'advisor-review')
  const tailReg = registrations.find(r => r.meta.name === 'conversation.chat.turnTail' && r.meta.id === 'consult-advisor')
  assert.ok(nodeReg && tailReg && registeredDefs.length === 1)

  // 验证事件解析器对 audit 与 disposition 的结构化结局识别。
  const parsedDisp = registeredDefs[0].start({}, {
    event: {
      type: 'user/message',
      seq: 16,
      time: 1700000000000,
      surfaceOp: 'append',
      data: {
        id: 'disp-1',
        source: {
          kind: 'plugin:consult-advisor',
          outcome: 'disposition',
          unresolved: 1,
          summary: 'Advisor independent audit (outcome=disposition, unresolved=1, route=custom-gpt/gpt-6.2-sol)',
        },
        content: [{ type: 'text', text: '<advisor-review>\n<advice>\n- R1 accept\n- R2 not addressed\n</advice>\n</advisor-review>' }],
      },
    },
  })
  assert.equal(parsedDisp.outcome, 'disposition')
  assert.equal(parsedDisp.unresolved, 1)

  const auditNode = {
    key: 'node-audit-1',
    kind: 'advisor-review',
    anchorSeq: 12,
    data: {
      id: 'audit-1',
      seq: 12,
      route: 'custom-gpt/gpt-6.2-sol',
      outcome: 'audit',
      unresolved: 2,
      decisionId: 'd-audit-1',
      summary: 'Advisor independent audit (outcome=audit, stage=blind, unresolved=2, route=custom-gpt/gpt-6.2-sol)',
      advice: 'Independent audit: 2 item(s) to compare',
    },
  }
  const dispNode = {
    key: 'node-disp-1',
    kind: 'advisor-review',
    anchorSeq: 16,
    data: {
      id: 'disp-1',
      seq: 16,
      route: 'custom-gpt/gpt-6.2-sol',
      outcome: 'disposition',
      unresolved: 1,
      decisionId: '',
      summary: 'Advisor independent audit (outcome=disposition, unresolved=1, route=custom-gpt/gpt-6.2-sol)',
      advice: '- R1 accept\n- R2 not addressed\nUnresolved: 1 of 2.',
    },
  }

  // 1) 独立复核意见行：标题带「谱系未核实」并带「未决 2 项」。
  let tree = harness.render(nodeReg.component, { node: auditNode })
  const auditText = collectText(tree).join(' ')
  assert.ok(auditText.includes('独立复核意见（谱系未核实）'))
  assert.ok(auditText.includes('未决 2 项'))
  harness.unmount()

  // 2) 处置回执行：标题带「谱系未核实」，展开后不渲染引用/忽略按钮；
  // 且全部已回应但存在 maintain/defer 分歧时，折叠层必须显式标出分歧未决数，不只显示「已逐项回应」。
  tree = harness.render(nodeReg.component, { node: dispNode })
  const dispText = collectText(tree).join(' ')
  assert.ok(dispText.includes('独立复核处置回执（谱系未核实）'))
  assert.ok(dispText.includes('未决 1 项'))
  findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-reviewRowBtn')[0].props.onClick()
  tree = harness.rerender()
  assert.equal(findNodes(tree, n => n.props?.['data-advisor-review-actions'] === 'true').length, 0,
    '处置回执行不得渲染引用/忽略动作栏')
  harness.unmount()

  const disagreedDispNode = {
    key: 'node-disp-disagreed',
    kind: 'advisor-review',
    anchorSeq: 18,
    data: {
      id: 'disp-disagreed',
      seq: 18,
      route: 'custom-gpt/gpt-6.2-sol',
      outcome: 'disposition',
      unresolved: 0,
      disagreed: 2,
      decisionId: '',
      summary: 'Advisor independent audit (outcome=disposition, unresolved=0, disagreed=2, route=custom-gpt/gpt-6.2-sol)',
      advice: '- R1 maintain\n- R2 defer\nOpen disagreements (maintain/defer): 2 of 2.\nUnresolved: 0 of 2.',
    },
  }
  tree = harness.render(nodeReg.component, { node: disagreedDispNode })
  const disagreedText = collectText(tree).join(' ')
  assert.ok(disagreedText.includes('已逐项回应'), `应标明已逐项回应，实际：${disagreedText}`)
  assert.ok(disagreedText.includes('分歧未决 2 项'), `maintain/defer 时折叠层必须显示未决分歧数，实际：${disagreedText}`)
  assert.ok(!disagreedText.includes('全部已回应'), '不得沿用易误导的「全部已回应」旧文案')
  harness.unmount()

  // 3) 尾注：意见行 → 主模型回应 → 回执行，尾注应显「独立复核回执 · 未决 1 项 · 主模型已回应」。
  const snapshot = {
    locations: { getTurn: () => ['node-draft', 'node-audit-1', 'node-reply', 'node-disp-1'] },
    nodes: new Map([
      ['node-draft', { key: 'node-draft', kind: 'assistant-step', anchorSeq: 10, data: { blocks: [{ kind: 'text', text: 'Draft' }] } }],
      ['node-audit-1', auditNode],
      ['node-reply', { key: 'node-reply', kind: 'assistant-step', anchorSeq: 14, data: { blocks: [{ kind: 'text', text: '[audit-disposition] R1 accept' }] } }],
      ['node-disp-1', dispNode],
    ]),
  }
  const tailTree = harness.render(tailReg.component, { turn: { turn: 1 }, seq: 16, useChat: sel => sel(snapshot) })
  assert.equal(tailTree.props['data-outcome'], 'disposition')
  assert.equal(tailTree.props['data-responded'], 'true', '跳过回执行后应正确判定主模型已回应')
  const tailText = collectText(tailTree).join(' ')
  assert.ok(tailText.includes('独立复核回执'))
  assert.ok(tailText.includes('未决 1 项'))
  assert.ok(tailText.includes('主模型已回应'))
  harness.unmount()

  // 4) 英文界面：失败原因使用英文冒号 ': ' 而非中文全角冒号。
  activeLocale = 'en-US'
  const failedNode = {
    key: 'node-fail-1',
    kind: 'advisor-review',
    anchorSeq: 20,
    data: { id: 'fail-1', seq: 20, route: 'p/m', outcome: 'failed', failureKind: 'timeout', advice: 'timed out' },
  }
  const enTree = harness.render(nodeReg.component, { node: failedNode })
  const enText = collectText(enTree).join(' ')
  assert.ok(enText.includes('Reason: Timed out'), `英文界面应使用英文冒号并显示人话标签，实际：${enText}`)
  assert.ok(!enText.includes('Reason：'), '英文界面不得出现中文全角冒号')
  const enKindNode = findNodes(enTree, n => n.props?.['data-advisor-review-failure-kind'] !== undefined)[0]
  assert.ok(enKindNode, '英文界面失败类别节点应存在')
  assert.equal(enKindNode.props['data-advisor-review-failure-kind'], 'timeout', '英文界面 data 属性仍保留原始机器码')
  assert.equal(enKindNode.props.title, 'timeout', '英文界面 title 仍保留原始机器码')

  harness.unmount()
  ctx.dispose()
})
