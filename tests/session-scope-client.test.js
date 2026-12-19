import test from 'node:test'
import assert from 'node:assert/strict'

import { collectText, createCordisLikeCtx, createReactHarness, findNodes, flush, loadClientModule } from './client-harness.mjs'

test('胶囊本对话区：显示有效覆盖、通过标准命令写入，不改全局表单', async () => {
  const harness = createReactHarness()
  const ctx = createCordisLikeCtx()
  try {
  const mod = loadClientModule(harness.react)
  const registrations = []
  const commandCalls = []
  const formMutates = []
  ctx.provide('locale', { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({
        status: 'ready', writable: true,
        value: { enabled: true, provider: 'antigravity', model: 'gemini-4-hydrogen', strategy: 'breakthrough', reasoningEffort: '' },
      }),
      subscribe: () => () => {},
      async mutate(ops) { formMutates.push(ops); return true },
    }),
  })
  const modelsNamespace = {
    async catalog() {
      return { ok: true, value: { groups: [{ id: 'antigravity', name: 'Antigravity', models: [{ id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }] }] } }
    },
  }
  const commandsNamespace = {
    async execute(sessionId, line, attachments) {
      commandCalls.push({ sessionId, line, attachments })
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
  const projection = { enabled: false, strategy: 'minimax', provider: 'antigravity', model: 'gemini-4-hydrogen', rev: 2 }
  const props = {
    locked: false,
    sessionId: 'sess-session-scope',
    useSession: selector => selector({ subagent: null }),
    useProjection: key => key === 'consultAdvisorSession' ? projection : undefined,
  }
  let tree = harness.render(capsuleReg.component, props)
  await flush()
  tree = harness.rerender()
  const trigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
  assert.ok(trigger)
  assert.equal(trigger.props['data-state'], 'off', '全局开但本会话关时，胶囊必须一眼显示当前对话关闭')
  assert.equal(trigger.props['data-session-override'], 'true')
  assert.ok(collectText(trigger).includes('仅本对话'))

  trigger.props.onClick()
  tree = harness.rerender()
  await flush()
  tree = harness.rerender()
  const pop = findNodes(tree, n => n.props?.['data-advisor-popover'] === 'true')[0]
  assert.ok(pop)
  const headerBadge = findNodes(pop, n => n.props?.['data-global-status'] === 'on')[0]
  assert.ok(headerBadge, '顶部徽标应标明全局状态')
  assert.equal(collectText(headerBadge).join(''), '全局：已开启', '全局开且本对话关时，顶部徽标必须反映全局而非本对话')
  const headerSwitch = findNodes(pop, n => n.type === 'button' && n.props?.role === 'switch')[0]
  assert.equal(headerSwitch.props['aria-checked'], true, '本对话关不改变全局开关的显示')
  assert.equal(headerSwitch.props['data-on'], 'true')
  const sessionBar = findNodes(pop, n => n.props?.['data-session-scope'] === 'true')[0]
  assert.ok(sessionBar, '胶囊应显示本对话作用域区')
  const effectiveLine = findNodes(sessionBar, n => n.props?.['data-session-effective'] === 'true')[0]
  assert.ok(collectText(effectiveLine).join(' ').includes('本对话：关'))
  const sessionStrategyButtons = findNodes(sessionBar, n => n.type === 'button' && n.props?.['data-session-strategy'] !== undefined)
  assert.deepEqual(sessionStrategyButtons.map(b => collectText(b).join('')), ['节点把关', '疑难会诊', '定时巡检', '跟随全局'],
    '本对话策略与全局协作模式统一使用完整名称')
  const sessionStrategyGroup = findNodes(sessionBar, n => n.props?.role === 'group' && n.props?.['aria-label'] === '本对话策略')[0]
  assert.match(sessionStrategyGroup.props.className, /\bca-popSegFour\b/, '四个策略选项应等宽排成一行，不再让跟随全局单独占行')
  const globalStrategyButtons = findNodes(pop, n => n.type === 'button' && n.props?.['data-menu-strategy'] !== undefined)
  assert.deepEqual(globalStrategyButtons.map(b => collectText(b).join('')), ['节点把关', '疑难会诊', '定时巡检'])
  const onBtn = findNodes(sessionBar, n => n.type === 'button' && n.props?.['data-session-enabled'] === 'on')[0]
  assert.ok(onBtn)
  onBtn.props.onClick()
  await flush()
  tree = harness.rerender()
  assert.equal(commandCalls.length, 1)
  assert.equal(commandCalls[0].sessionId, 'sess-session-scope')
  assert.equal(commandCalls[0].line, '/advisor session on')
  assert.equal(commandCalls[0].attachments.length, 0)
  assert.equal(formMutates.length, 0, '会话级操作绝不能写全局配置')
  } finally {
    harness.unmount()
    ctx.dispose()
  }
})

test('胶囊全局硬刹车：全局关闭时即使本对话投影为开，胶囊与摘要也明确显示关闭', async () => {
  const harness = createReactHarness()
  const ctx = createCordisLikeCtx()
  try {
    const mod = loadClientModule(harness.react)
    const registrations = []
    ctx.provide('locale', { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} })
    ctx.provide('configForms', {
      get: () => ({
        getSnapshot: () => ({
          status: 'ready', writable: true,
          value: { enabled: false, provider: 'antigravity', model: 'gemini-4-hydrogen', strategy: 'minimax', reasoningEffort: '' },
        }),
        subscribe: () => () => {},
        async mutate() { return true },
      }),
    })
    const modelsNamespace = {
      async catalog() {
        return { ok: true, value: { groups: [{ id: 'antigravity', name: 'Antigravity', models: [{ id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }] }] } }
      },
    }
    const commandsNamespace = { async execute() { return { ok: true, value: {} } } }
    ctx.provide('remote', { models: modelsNamespace, commands: commandsNamespace })
    ctx.provide('remote.models', modelsNamespace)
    ctx.provide('remote.commands', commandsNamespace)
    ctx.provide('slots', {
      inject: (_name, fn) => fn(),
      register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
    })
    mod.apply(ctx)
    const capsuleReg = registrations.find(r => r.meta.name === 'conversation.input.right')
    const projection = { enabled: true, strategy: 'breakthrough', provider: 'antigravity', model: 'gemini-4-hydrogen', rev: 1 }
    const props = {
      locked: false,
      sessionId: 'sess-hard-brake',
      useSession: selector => selector({ subagent: null }),
      useProjection: key => key === 'consultAdvisorSession' ? projection : undefined,
    }
    let tree = harness.render(capsuleReg.component, props)
    await flush()
    tree = harness.rerender()
    const trigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    assert.equal(trigger.props['data-state'], 'off', '全局关闭作为硬刹车时，胶囊不得显示开启')

    trigger.props.onClick()
    tree = harness.rerender()
    await flush()
    tree = harness.rerender()
    const pop = findNodes(tree, n => n.props?.['data-advisor-popover'] === 'true')[0]
    const effectiveLine = findNodes(pop, n => n.props?.['data-session-effective'] === 'true')[0]
    assert.ok(collectText(effectiveLine).join(' ').includes('受全局总开关暂停'))
  } finally {
    harness.unmount()
    ctx.dispose()
  }
})
