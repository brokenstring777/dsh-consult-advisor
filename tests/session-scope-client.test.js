import test from 'node:test'
import assert from 'node:assert/strict'

import { collectText, createCordisLikeCtx, createReactHarness, findNodes, flush, loadClientModule } from './client-harness.mjs'
import { SESSION_SCOPE_MIGRATION_MARKER, createSessionScopeProjectionDefinition, foldSessionScopeEvent } from '../src/session-scope.js'

function setupCapsuleTest({ globalValue, projection, catalogGroups, sessionId = 'sess-session-scope' }) {
  const harness = createReactHarness()
  const ctx = createCordisLikeCtx()
  const mod = loadClientModule(harness.react)
  const registrations = []
  const commandCalls = []
  const formMutates = []
  ctx.provide('locale', { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', writable: true, value: { ...globalValue } }),
      subscribe: () => () => {},
      async mutate(ops) { formMutates.push(ops); return true },
    }),
  })
  const groups = catalogGroups || [
    { id: 'antigravity', name: 'Antigravity', models: [
      { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
      { id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
    ] },
  ]
  const modelsNamespace = { async catalog() { return { ok: true, value: { groups } } } }
  const commandsNamespace = {
    async execute(sid, line, attachments) {
      commandCalls.push({ sessionId: sid, line, attachments })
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
  const capsuleReg = registrations.find(r => r.meta.name === 'conversation.input.right')
  assert.ok(capsuleReg)
  const props = {
    locked: false,
    sessionId,
    useSession: selector => selector({ subagent: null }),
    useProjection: key => key === 'consultAdvisorSession' ? props.projection : undefined,
  }
  props.projection = projection
  return { harness, ctx, capsuleReg, props, commandCalls, formMutates }
}

async function openPanel(env) {
  let tree = env.harness.render(env.capsuleReg.component, env.props)
  await flush()
  tree = env.harness.rerender()
  const trigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
  trigger.props.onClick()
  tree = env.harness.rerender()
  await flush()
  tree = env.harness.rerender()
  const pop = findNodes(tree, n => n.props?.['data-pane'] !== undefined && n.props?.className?.includes?.('ca-pop'))[0]
  return { tree, trigger, pop }
}

test('新对话预填回归：记住上次模型/思考深度/协作模式，默认关闭；点开关只发一条原子 session on，改选择只发本对话命令且不写全局表单', async () => {
  const env = setupCapsuleTest({
    globalValue: { enabled: true, provider: 'antigravity', model: 'gemini-4-hydrogen', strategy: 'proactive', reasoningEffort: 'high', confirmBeforeSend: false },
    projection: { enabled: null, strategy: null, provider: null, model: null, reasoningEffort: null, rev: 0 },
  })
  try {
    const { trigger, pop } = await openPanel(env)
    assert.equal(trigger.props['data-state'], 'off', '新对话默认关闭，不得因记住 enabled=true 而自动开启')
    assert.equal(trigger.props['data-dot-state'], 'off', '关闭态显示灰点')
    assert.equal(trigger.props['data-strategy'], 'proactive', '新对话预填上次协作模式 proactive')
    assert.equal(collectText(trigger).join('').trim(), '', '纯图标胶囊不得显示模型名或文字标签')
    assert.equal(findNodes(trigger, n => n.props?.className === 'ca-capsuleDot')[0]?.props['data-dot-state'], 'off')
    assert.match(trigger.props.title, /未开启/, 'tooltip 应包含关闭状态')
    assert.match(trigger.props.title, /Gemini 4 Hydrogen/, 'tooltip 应包含预填顾问模型')
    assert.match(trigger.props.title, /定时巡检/, 'tooltip 应包含协作模式')
    assert.match(trigger.props.title, /思考深度：high/i, 'tooltip 应包含思考深度')
    assert.equal(findNodes(pop, n => n.props?.['data-tab-panel']).length, 0, '无双页 Tab')
    assert.equal(findNodes(pop, n => n.props?.['data-action'] === 'toggle-global-more').length, 0, '无全局更多选项写入口')
    const popText = collectText(pop).join(' ')
    assert.ok(popText.includes('Gemini 4 Hydrogen'))
    assert.ok(popText.includes('巡检'))
    assert.ok(popText.includes('high'))
    assert.equal(findNodes(pop, n => n.props?.['data-hint'] === 'need-model').length, 0, '有预填模型时不提示先选模型')
    assert.ok(!popText.includes('全局默认'))
    assert.ok(!popText.includes('跟随全局'))
    assert.ok(!popText.includes('继承'))

    // 预填态点开关：只发一条原子 /advisor session on（由命令一次性锁定模型/思考深度/协作模式），绝不写全局表单。
    const toggle = findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'toggle-enabled')[0]
    assert.equal(toggle.props['aria-checked'], false)
    assert.equal(toggle.props.disabled, false, '有预填模型时开关立即可点')
    toggle.props.onClick()
    await flush()
    assert.deepEqual(env.commandCalls.map(c => c.line), ['/advisor session on'])
    assert.equal(env.formMutates.length, 0, '胶囊不得写全局表单')

    // 下钻选策略 → 只发 session strategy；打开选模型子页高亮预填模型；改选只发 session model。
    env.commandCalls.length = 0
    findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'pick-strategy')[0].props.onClick()
    let tree = env.harness.rerender()
    const strategyPop = findNodes(tree, n => n.props?.['data-pane'] === 'strategy')[0]
    assert.equal(findNodes(strategyPop, n => n.type === 'button' && n.props?.['data-strategy']).length, 3, '协作模式子页有 3 个策略选项')
    const activeStrategy = findNodes(strategyPop, n => n.type === 'button' && n.props?.['data-strategy'] === 'proactive')[0]
    assert.equal(activeStrategy.props['data-active'], 'true')
    const minimax = findNodes(strategyPop, n => n.type === 'button' && n.props?.['data-strategy'] === 'minimax')[0]
    minimax.props.onClick()
    await flush()
    assert.equal(env.commandCalls[0].line, '/advisor session strategy minimax')

    tree = env.harness.rerender()
    findNodes(tree, n => n.type === 'button' && n.props?.['data-action'] === 'pick-advisor')[0].props.onClick()
    tree = env.harness.rerender()
    await flush()
    tree = env.harness.rerender()
    const selected = findNodes(tree, n => n.props?.['data-selected'] === 'true')
    assert.equal(selected.length, 1, '选模型子页应高亮预填模型')
    assert.ok(collectText(selected[0]).join(' ').includes('Gemini 4 Hydrogen'))
    const neon = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-menuItem').find(n => collectText(n).join(' ').includes('Gemini 4 Neon'))
    assert.ok(neon)
    neon.props.onClick()
    await flush()
    assert.ok(env.commandCalls.some(c => c.line === '/advisor session model antigravity/gemini-4-neon'))
    assert.ok(env.commandCalls.every(c => !c.line.startsWith('/advisor on') && !c.line.startsWith('/advisor off')))
    assert.equal(env.formMutates.length, 0, '胶囊不得写全局表单')
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

test('单页已配置态：本对话模型/策略可见；全局关不拦截显示；开关只发 session off/on，不写全局', async () => {
  const env = setupCapsuleTest({
    globalValue: { enabled: false, provider: 'antigravity', model: 'gemini-4-hydrogen', strategy: 'proactive', reasoningEffort: '', confirmBeforeSend: true },
    projection: { enabled: true, strategy: 'minimax', provider: 'antigravity', model: 'gemini-4-neon', rev: 2 },
  })
  try {
    const { trigger, pop } = await openPanel(env)
    assert.equal(trigger.props['data-state'], 'on', '全局 enabled=false 不再作为硬刹车，本对话显式开启即为 on')
    assert.equal(trigger.props['data-dot-state'], 'on', '开启态显示绿点')
    assert.equal(trigger.props['data-strategy'], 'minimax')
    assert.equal(collectText(trigger).join('').trim(), '', '纯图标胶囊不得显示模型名或策略文字')
    assert.equal(findNodes(trigger, n => n.props?.className === 'ca-capsuleDot')[0]?.props['data-dot-state'], 'on')
    assert.match(trigger.props.title, /已开启/)
    assert.match(trigger.props.title, /Gemini 4 Neon/)
    assert.match(trigger.props.title, /节点把关/)
    assert.match(trigger.props.title, /思考深度：默认/)
    const popText = collectText(pop).join(' ')
    assert.ok(popText.includes('Gemini 4 Neon'))
    assert.ok(!popText.includes('全局总开关'))
    assert.ok(!popText.includes('全局默认'))
    assert.ok(!popText.includes('本对话 Tab'))

    const toggle = findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'toggle-enabled')[0]
    assert.equal(toggle.props['aria-checked'], true)
    toggle.props.onClick()
    await flush()
    assert.equal(env.commandCalls.at(-1).line, '/advisor session off')
    assert.equal(env.formMutates.length, 0)

    // 下钻切策略只发 session strategy；选模型页高亮本对话模型。
    findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'pick-strategy')[0].props.onClick()
    let tree = env.harness.rerender()
    const strategyPop = findNodes(tree, n => n.props?.['data-pane'] === 'strategy')[0]
    findNodes(strategyPop, n => n.type === 'button' && n.props?.['data-strategy'] === 'proactive')[0].props.onClick()
    await flush()
    assert.equal(env.commandCalls.at(-1).line, '/advisor session strategy proactive')
    tree = env.harness.rerender()
    findNodes(tree, n => n.type === 'button' && n.props?.['data-action'] === 'pick-advisor')[0].props.onClick()
    tree = env.harness.rerender()
    const selected = findNodes(tree, n => n.props?.className === 'ca-menuItem' && n.props?.['data-selected'] === 'true')
    assert.equal(selected.length, 1)
    assert.ok(collectText(selected[0]).join(' ').includes('Gemini 4 Neon'))
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

test('单页关闭态已选模型：点开关只发一条原子 /advisor session on；不出现 inherit/恢复默认按钮', async () => {
  const env = setupCapsuleTest({
    globalValue: { enabled: true, provider: 'antigravity', model: 'gemini-4-hydrogen', strategy: 'proactive', confirmBeforeSend: false },
    projection: { enabled: false, strategy: null, provider: 'antigravity', model: 'gemini-4-neon', rev: 2 },
  })
  try {
    const { trigger, pop } = await openPanel(env)
    assert.equal(trigger.props['data-state'], 'off')
    assert.equal(trigger.props['data-strategy'], 'proactive')
    assert.equal(findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'session-reset').length, 0)
    assert.equal(findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'inherit-enabled').length, 0)
    assert.equal(findNodes(pop, n => n.props?.['data-inherit-btn']).length, 0)
    assert.ok(!collectText(pop).join(' ').includes('inherit'))
    findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'toggle-enabled')[0].props.onClick()
    await flush()
    assert.deepEqual(env.commandCalls.map(c => c.line), ['/advisor session on'])
    assert.equal(env.formMutates.length, 0)
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

test('P1 胶囊迁移态：needsReenable 时不显示已开启，一次点击发送 session on，开启后提示消失', async () => {
  const definition = createSessionScopeProjectionDefinition()
  const initialState = {
    enabled: true, strategy: null, provider: 'antigravity', model: 'gemini-4-neon', rev: 2, pending: null, migrated: 0,
  }
  const initialProjection = definition.wire.viewSchema.parse(definition.wire.view(initialState))
  assert.equal(initialProjection.needsReenable, true, '旧会话发布给客户端的 wire 视图必须标记迁移态')
  const env = setupCapsuleTest({
    globalValue: { enabled: true, provider: 'antigravity', model: 'gemini-4-hydrogen', strategy: 'proactive', confirmBeforeSend: false },
    projection: initialProjection,
  })
  try {
    const { trigger, pop } = await openPanel(env)
    assert.equal(trigger.props['data-state'], 'off', '被迁移闸门关住的旧会话不得显示已开启')
    assert.equal(trigger.props['data-dot-state'], 'pending', '迁移待重开态显示黄点')
    assert.equal(findNodes(trigger, n => n.props?.className === 'ca-capsuleDot')[0]?.props['data-dot-state'], 'pending')
    assert.equal(collectText(trigger).join('').trim(), '', '纯图标胶囊不得显示文字')
    assert.match(trigger.props.title, /迁移待重开/)
    assert.match(trigger.props.title, /Gemini 4 Neon/)
    assert.match(trigger.props.title, /定时巡检/)
    assert.match(trigger.props.title, /思考深度：默认/)
    const toggle = findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'toggle-enabled')[0]
    assert.equal(toggle.props['aria-checked'], false, '开关必须显示为关')
    const hint = findNodes(pop, n => n.props?.['data-hint'] === 'migration-reenable')[0]
    assert.ok(hint, '应提示旧会话需在本对话重新开启一次')
    assert.match(collectText(hint).join(' '), /旧版升级|重新开启/)
    toggle.props.onClick()
    await flush()
    assert.equal(env.commandCalls.length, 1, '一次点击只发一条命令')
    assert.equal(env.commandCalls[0].line, '/advisor session on', '一次点击直接重新开启，而不是先 off')
    assert.equal(env.formMutates.length, 0)

    // 模拟宿主落盘 command/run + command/done（成功文本携带迁移标记），再经 wire schema 发布。
    const commandId = 'cmd-reenable-once'
    let nextState = foldSessionScopeEvent(initialState, {
      type: 'command/run',
      data: { commandId, name: 'advisor', args: ' session on', source: { kind: 'user' } },
    })
    nextState = foldSessionScopeEvent(nextState, {
      type: 'command/done',
      data: { commandId, kind: 'success', text: `Advisor enabled.\n\n${SESSION_SCOPE_MIGRATION_MARKER}` },
    })
    assert.equal(nextState.enabled, true)
    assert.equal(nextState.migrated, 3)
    const nextProjection = definition.wire.viewSchema.parse(definition.wire.view(nextState))
    assert.equal(nextProjection.enabled, true)
    assert.equal(nextProjection.needsReenable, false, '重新开启后的发布视图不得继续被判定为迁移态')
    env.props.projection = nextProjection
    await flush()
    let tree = env.harness.rerender()
    await flush()
    tree = env.harness.rerender()
    const nextTrigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    const nextPop = findNodes(tree, n => n.props?.['data-pane'] !== undefined && n.props?.className?.includes?.('ca-pop'))[0]
    assert.equal(nextTrigger.props['data-state'], 'on', '一次点击后胶囊应显示已开启')
    assert.equal(nextTrigger.props['data-dot-state'], 'on', '重新开启后恢复绿点')
    assert.equal(findNodes(nextTrigger, n => n.props?.className === 'ca-capsuleDot')[0]?.props['data-dot-state'], 'on')
    const nextToggle = findNodes(nextPop, n => n.type === 'button' && n.props?.['data-action'] === 'toggle-enabled')[0]
    assert.equal(nextToggle.props['aria-checked'], true, '开关应切到开')
    assert.equal(
      findNodes(nextPop, n => n.props?.['data-hint'] === 'migration-reenable').length,
      0,
      '开启成功后迁移提示必须消失',
    )
    assert.equal(env.commandCalls.length, 1, '整个过程只发一次命令')
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

const REASONING_GROUPS = [{
  id: 'remote', name: 'Remote',
  models: [{
    id: 'pinned-m', name: 'Pinned M',
    reasoning: {
      defaultEffort: 'high',
      efforts: [
        { id: 'off', name: 'Off' },
        { id: 'low', name: 'Low' },
        { id: 'medium', name: 'Medium' },
        { id: 'high', name: 'High' },
        { id: 'xhigh', name: 'Xhigh' },
        { id: 'max', name: 'Max' },
      ],
    },
  }],
}]

async function openEffortMenu(env) {
  let { tree, pop } = await openPanel(env)
  let button = findNodes(pop, n => n.props?.['data-action'] === 'pick-reasoning-effort')[0]
  assert.ok(button, '思考深度下拉按钮应存在')
  button.props.onClick()
  tree = env.harness.rerender()
  await flush()
  tree = env.harness.rerender()
  return { tree, button, menu: findNodes(tree, n => n.props?.['data-menu'] === 'thinking-depth')[0] }
}

test('思考深度下拉：模型档位来自目录、当前选中态唯一、点击只发本对话命令且不写全局', async () => {
  const env = setupCapsuleTest({
    globalValue: { reasoningEffort: 'low', confirmBeforeSend: false },
    projection: { enabled: true, strategy: 'breakthrough', provider: 'remote', model: 'pinned-m', reasoningEffort: 'high', rev: 3 },
    catalogGroups: REASONING_GROUPS,
  })
  try {
    const { tree, menu } = await openEffortMenu(env)
    assert.ok(menu, '点击思考深度行应下钻到思考深度子页')
    const popShell = findNodes(tree, n => n.props?.['data-pane'] === 'effort' && n.props?.className?.includes?.('ca-pop'))[0]
    assert.ok(popShell, '思考深度子页位于同一个弹窗内，不再使用嵌套浮层')
    const options = findNodes(menu, n => n.props?.role === 'menuitemradio')
    assert.deepEqual(
      options.map(o => collectText(o).join(' ').trim()),
      ['默认', 'Off', 'Low', 'Medium', 'High', 'Xhigh', 'Max'],
      '选项顺序：默认 + 宿主模型声明的全部档位',
    )
    const checked = options.filter(o => o.props['aria-checked'] === true)
    assert.equal(checked.length, 1, '只能有一个选中项')
    assert.equal(checked[0].props['data-effort'], 'high')
    assert.equal(checked[0].props['data-selected'], 'true')
    assert.equal(findNodes(checked[0], n => n.type === 'svg').length, 1, '选中项带勾选图标')
    assert.equal(findNodes(options.find(o => o.props['data-effort'] === 'low'), n => n.type === 'svg').length, 0, '未选中项不带勾')

    options.find(o => o.props['data-effort'] === 'low').props.onClick()
    await flush()
    assert.equal(env.commandCalls.length, 1)
    assert.equal(env.commandCalls[0].sessionId, 'sess-session-scope')
    assert.equal(env.commandCalls[0].line, '/advisor session reasoningEffort low', '只写会话级 reasoningEffort')
    assert.equal(env.formMutates.length, 0, '不得调用全局配置 mutate')
    let after = env.harness.rerender()
    await flush()
    after = env.harness.rerender()
    assert.equal(findNodes(after, n => n.props?.['data-menu'] === 'thinking-depth').length, 0, '选择后返回首页')
    assert.ok(findNodes(after, n => n.props?.['data-pane'] === 'home' && n.props?.className?.includes?.('ca-pop'))[0], '选择后回到单弹窗首页')
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

test('思考深度默认态与清除：无记住档位时显示默认，预填记住档位后点默认发 clear 命令；provider 大小写不同也能匹配', async () => {
  const defaultEnv = setupCapsuleTest({
    globalValue: { reasoningEffort: '', confirmBeforeSend: false },
    projection: { enabled: true, strategy: 'breakthrough', provider: 'Remote', model: 'pinned-m', reasoningEffort: null, rev: 2 },
    catalogGroups: REASONING_GROUPS,
  })
  try {
    let { pop } = await openPanel(defaultEnv)
    const homeButton = findNodes(pop, n => n.props?.['data-action'] === 'pick-reasoning-effort')[0]
    assert.ok(collectText(homeButton).join(' ').includes('默认'), '未记住且未设置会话覆盖时显示默认')
    assert.equal(findNodes(homeButton, n => n.props?.['data-effort-value'] === 'default').length, 1)
    homeButton.props.onClick()
    let tree = defaultEnv.harness.rerender()
    await flush()
    tree = defaultEnv.harness.rerender()
    const menu = findNodes(tree, n => n.props?.['data-menu'] === 'thinking-depth')[0]
    const options = findNodes(menu, n => n.props?.role === 'menuitemradio')
    assert.deepEqual(options.map(o => collectText(o).join(' ').trim()), ['默认', 'Off', 'Low', 'Medium', 'High', 'Xhigh', 'Max'])
    const checked = options.filter(o => o.props['aria-checked'] === true)
    assert.equal(checked.length, 1)
    assert.equal(checked[0].props['data-effort'], 'default')
    checked[0].props.onClick()
    await flush()
    assert.equal(defaultEnv.commandCalls.length, 0, '已是默认时点击默认不重复发命令')
    assert.equal(defaultEnv.formMutates.length, 0)
  } finally {
    defaultEnv.harness.unmount()
    defaultEnv.ctx.dispose()
  }

  const prefilledEnv = setupCapsuleTest({
    globalValue: { reasoningEffort: 'low', confirmBeforeSend: false },
    projection: { enabled: false, strategy: null, provider: 'Remote', model: 'pinned-m', reasoningEffort: null, rev: 1 },
    catalogGroups: REASONING_GROUPS,
  })
  try {
    const { menu } = await openEffortMenu(prefilledEnv)
    const options = findNodes(menu, n => n.props?.role === 'menuitemradio')
    const checked = options.filter(o => o.props['aria-checked'] === true)
    assert.equal(checked.length, 1)
    assert.equal(checked[0].props['data-effort'], 'low', '新对话应预填记住的思考深度 low')
    options.find(o => o.props['data-effort'] === 'default').props.onClick()
    await flush()
    assert.equal(prefilledEnv.commandCalls.length, 1)
    assert.equal(prefilledEnv.commandCalls[0].line, '/advisor session reasoningEffort clear', '在预填态切回默认应发 clear')
    assert.equal(prefilledEnv.formMutates.length, 0)
  } finally {
    prefilledEnv.harness.unmount()
    prefilledEnv.ctx.dispose()
  }

  const clearEnv = setupCapsuleTest({
    globalValue: { reasoningEffort: 'low', confirmBeforeSend: false },
    projection: { enabled: true, strategy: 'breakthrough', provider: 'remote', model: 'pinned-m', reasoningEffort: 'high', rev: 4 },
    catalogGroups: REASONING_GROUPS,
  })
  try {
    const { menu } = await openEffortMenu(clearEnv)
    const defaultOption = findNodes(menu, n => n.props?.role === 'menuitemradio' && n.props?.['data-effort'] === 'default')[0]
    defaultOption.props.onClick()
    await flush()
    assert.equal(clearEnv.commandCalls.length, 1)
    assert.equal(clearEnv.commandCalls[0].line, '/advisor session reasoningEffort clear', '默认项清除会话覆盖')
    assert.equal(clearEnv.formMutates.length, 0)
  } finally {
    clearEnv.harness.unmount()
    clearEnv.ctx.dispose()
  }
})

test('思考深度不可用态：模型未声明档位时下拉置灰且不打开空菜单', async () => {
  const env = setupCapsuleTest({
    globalValue: { reasoningEffort: '', confirmBeforeSend: false },
    projection: { enabled: true, strategy: 'breakthrough', provider: 'remote', model: 'pinned-m', reasoningEffort: null, rev: 2 },
    catalogGroups: [{ id: 'remote', name: 'Remote', models: [{ id: 'pinned-m', name: 'Pinned M', reasoning: { efforts: [] } }] }],
  })
  try {
    let { tree, pop } = await openPanel(env)
    const button = findNodes(pop, n => n.props?.['data-action'] === 'pick-reasoning-effort')[0]
    assert.equal(button.props.disabled, true)
    button.props.onClick()
    tree = env.harness.rerender()
    await flush()
    tree = env.harness.rerender()
    assert.equal(findNodes(tree, n => n.props?.['data-menu'] === 'thinking-depth').length, 0)
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

test('收尾复核本对话开关：不继承全局 finalReview=true，点击仅发 session finalReview on/off，不写全局表单', async () => {
  const offEnv = setupCapsuleTest({
    globalValue: { finalReview: true, confirmBeforeSend: false },
    projection: { enabled: true, strategy: 'breakthrough', provider: 'remote', model: 'pinned-m', reasoningEffort: null, finalReview: null, rev: 2 },
  })
  try {
    const { pop } = await openPanel(offEnv)
    const frToggle = findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'toggle-final-review')[0]
    assert.ok(frToggle, '胶囊内应包含收尾复核开关')
    assert.equal(frToggle.props['aria-checked'], false, '全局 finalReview=true 不得静默生效')
    assert.equal(frToggle.props.disabled, false)
    frToggle.props.onClick()
    await flush()
    assert.deepEqual(offEnv.commandCalls.map(c => c.line), ['/advisor session finalReview on'])
    assert.equal(offEnv.formMutates.length, 0)
  } finally {
    offEnv.harness.unmount()
    offEnv.ctx.dispose()
  }

  const onEnv = setupCapsuleTest({
    globalValue: { finalReview: false, confirmBeforeSend: false },
    projection: { enabled: true, strategy: 'breakthrough', provider: 'remote', model: 'pinned-m', reasoningEffort: null, finalReview: true, rev: 3 },
  })
  try {
    const { pop } = await openPanel(onEnv)
    const frToggle = findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'toggle-final-review')[0]
    assert.equal(frToggle.props['aria-checked'], true)
    frToggle.props.onClick()
    await flush()
    assert.deepEqual(onEnv.commandCalls.map(c => c.line), ['/advisor session finalReview off'])
    assert.equal(onEnv.formMutates.length, 0)
  } finally {
    onEnv.harness.unmount()
    onEnv.ctx.dispose()
  }
})

test('胶囊确认提示缺省口径：全局省略 confirmBeforeSend 且本对话已开启时不显示「外发前确认已开启」；显式 true 才显示', async () => {
  const omittedEnv = setupCapsuleTest({
    globalValue: { provider: 'antigravity', model: 'gemini-4-hydrogen' },
    projection: { enabled: true, strategy: 'breakthrough', provider: 'antigravity', model: 'gemini-4-hydrogen', reasoningEffort: null, finalReview: null, rev: 1 },
  })
  try {
    const { trigger, pop } = await openPanel(omittedEnv)
    assert.equal(trigger.props['data-state'], 'on')
    const popText = collectText(pop).join(' ')
    assert.ok(!popText.includes('外发前确认已开启'), `缺省 undefined 必须按默认 false 处理，不得显示开启提示：${popText}`)
  } finally {
    omittedEnv.harness.unmount()
    omittedEnv.ctx.dispose()
  }

  const explicitEnv = setupCapsuleTest({
    globalValue: { provider: 'antigravity', model: 'gemini-4-hydrogen', confirmBeforeSend: true },
    projection: { enabled: true, strategy: 'breakthrough', provider: 'antigravity', model: 'gemini-4-hydrogen', reasoningEffort: null, finalReview: null, rev: 1 },
  })
  try {
    const { pop } = await openPanel(explicitEnv)
    const popText = collectText(pop).join(' ')
    assert.ok(popText.includes('外发前确认已开启'), `显式 confirmBeforeSend=true 且本对话开启时应显示确认提示：${popText}`)
  } finally {
    explicitEnv.harness.unmount()
    explicitEnv.ctx.dispose()
  }
})
