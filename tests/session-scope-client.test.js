import test from 'node:test'
import assert from 'node:assert/strict'

import { collectText, createCordisLikeCtx, createReactHarness, findNodes, flush, loadClientModule } from './client-harness.mjs'

function setupCapsuleTest({ globalValue, projection, catalogGroups, providePluginNav = false, sessionId = 'sess-session-scope' }) {
  const harness = createReactHarness()
  const ctx = createCordisLikeCtx()
  const mod = loadClientModule(harness.react)
  const registrations = []
  const commandCalls = []
  const formMutates = []
  const openedBundles = []
  ctx.provide('locale', { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({
        status: 'ready', writable: true,
        value: { ...globalValue },
      }),
      subscribe: () => () => {},
      async mutate(ops) { formMutates.push(ops); return true },
    }),
  })
  const groups = catalogGroups || [
    {
      id: 'antigravity',
      name: 'Antigravity',
      models: [
        { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
        { id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
      ],
    },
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
  if (providePluginNav) {
    ctx.provide('pluginNavigation', {
      openBundle(pkgName) { openedBundles.push(pkgName) },
    })
  }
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
    useProjection: key => key === 'consultAdvisorSession' ? projection : undefined,
  }
  return { harness, ctx, capsuleReg, props, commandCalls, formMutates, openedBundles }
}

test('方案 B 态 1（全跟随全局）：默认落本对话 Tab、零跟随全局刷屏、单开关暂停与低频项折叠', async () => {
  const env = setupCapsuleTest({
    globalValue: { enabled: true, provider: 'antigravity', model: 'gemini-4-hydrogen', strategy: 'breakthrough', reasoningEffort: '', confirmBeforeSend: false },
    projection: { enabled: null, strategy: null, provider: null, model: null, rev: 0 },
  })
  try {
    let tree = env.harness.render(env.capsuleReg.component, env.props)
    await flush()
    tree = env.harness.rerender()
    const trigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    assert.equal(trigger.props['data-state'], 'on')
    assert.ok(collectText(trigger).join(' ').includes('顾问'))
    assert.ok(collectText(trigger).join(' ').includes('Gemini 4 Hydrogen'))
    assert.equal(findNodes(trigger, n => n.props?.['data-session-override-dot'] === 'true').length, 0, '全默认时不显示覆盖圆点')

    trigger.props.onClick()
    tree = env.harness.rerender()
    await flush()
    tree = env.harness.rerender()

    const pop = findNodes(tree, n => n.props?.['data-advisor-popover'] === 'true')[0]
    assert.equal(findNodes(pop, n => n.props?.['data-tab-panel'] === 'session').length, 1, '决策 2B：全局已开且有模型时默认落本对话 Tab')
    assert.equal(findNodes(pop, n => n.props?.['data-tab-panel'] === 'global').length, 0, '同屏绝不混排全局设置')
    assert.equal(findNodes(pop, n => n.props?.['data-capsule-send-mode'] !== undefined).length, 0, '决策 6A：外发提示不在本对话首屏')
    assert.equal(findNodes(pop, n => n.props?.['data-session-custom-body'] === 'true').length, 0, '无策略/模型覆盖时折叠区默认收起')
    assert.equal(findNodes(pop, n => n.props?.['data-action'] === 'session-reset').length, 0, '无覆盖时不显示全部恢复默认按钮')
    const popText = collectText(pop).join(' ')
    assert.ok(popText.includes('当前生效 · 使用全局默认'))
    assert.ok(!popText.includes('跟随全局'), '首屏不再出现跟随全局刷屏')

    // 点本对话启用开关 -> 只关本对话，不写全局表单。
    const sessionSwitch = findNodes(pop, n => n.type === 'button' && n.props?.['data-session-enable-switch'] === 'true')[0]
    assert.equal(sessionSwitch.props['aria-checked'], true)
    sessionSwitch.props.onClick()
    await flush()
    assert.equal(env.commandCalls.length, 1)
    assert.equal(env.commandCalls[0].line, '/advisor session off')
    assert.equal(env.formMutates.length, 0)
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

test('方案 B 态 2（本对话覆盖）：暂停态保留「顾问」名且单开关发 enabled inherit；模型/策略覆盖显圆点、跨层提醒与选模高亮', async () => {
  // 2a: 全局开 + 本对话关 + 已固定策略与模型
  const pausedEnv = setupCapsuleTest({
    globalValue: { enabled: true, provider: 'antigravity', model: 'gemini-4-hydrogen', strategy: 'breakthrough', reasoningEffort: '', confirmBeforeSend: true },
    projection: { enabled: false, strategy: 'minimax', provider: 'antigravity', model: 'gemini-4-neon', rev: 2 },
    providePluginNav: true,
  })
  try {
    let tree = pausedEnv.harness.render(pausedEnv.capsuleReg.component, pausedEnv.props)
    await flush()
    tree = pausedEnv.harness.rerender()
    const trigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    assert.equal(trigger.props['data-state'], 'off', '全局开但本对话关时胶囊显关态')
    const triggerText = collectText(trigger).join(' ')
    assert.ok(triggerText.includes('顾问'), '决策 3A：收起态必须保留「顾问」名，不再替换为仅本对话')
    assert.ok(triggerText.includes('本对话已关'), '决策 3A：收起态标明本对话已关')
    assert.equal(findNodes(trigger, n => n.props?.['data-session-override-dot'] === 'true').length, 0, '暂停态不显示激活圆点')

    trigger.props.onClick()
    tree = pausedEnv.harness.rerender()
    await flush()
    tree = pausedEnv.harness.rerender()
    let pop = findNodes(tree, n => n.props?.['data-advisor-popover'] === 'true')[0]
    assert.equal(findNodes(pop, n => n.props?.['data-effective-status'] === 'session-off').length, 1)
    assert.equal(findNodes(pop, n => n.props?.['data-session-override-count'] === '3').length, 1)
    assert.equal(findNodes(pop, n => n.props?.['data-session-custom-body'] === 'true').length, 1, '有策略/模型覆盖时自动展开自定义区')

    // 决策 4A：重新打开本对话开关，发送 /advisor session enabled inherit（不误清策略和模型）。
    const sessionSwitch = findNodes(pop, n => n.type === 'button' && n.props?.['data-session-enable-switch'] === 'true')[0]
    assert.equal(sessionSwitch.props['aria-checked'], false)
    sessionSwitch.props.onClick()
    await flush()
    assert.equal(pausedEnv.commandCalls[0].line, '/advisor session enabled inherit')
    assert.equal(pausedEnv.formMutates.length, 0)

    // 切入本对话选模型子页：高亮的必须是本对话已固定的 Gemini 4 Neon，而不是全局的 Gemini 4 Hydrogen。
    findNodes(pop, n => n.type === 'button' && n.props?.['data-session-model'] === 'pick')[0].props.onClick()
    tree = pausedEnv.harness.rerender()
    const selectedItems = findNodes(tree, n => n.props?.className === 'ca-menuItem' && n.props?.['data-selected'] === 'true')
    assert.equal(selectedItems.length, 1)
    assert.ok(collectText(selectedItems[0]).join(' ').includes('Gemini 4 Neon'), 'session-model 子页必须高亮本对话固定模型而非全局模型')
    findNodes(tree, n => n.type === 'button' && n.props?.['data-action'] === 'capsule-back')[0].props.onClick()
    tree = pausedEnv.harness.rerender()

    // 切到「全局默认」Tab：检查 6A 安全提示、跨层覆盖提醒、5A 更多全局选项默认折叠与完整设置跳转。
    findNodes(tree, n => n.type === 'button' && n.props?.['data-capsule-tab'] === 'global')[0].props.onClick()
    tree = pausedEnv.harness.rerender()
    pop = findNodes(tree, n => n.props?.['data-advisor-popover'] === 'true')[0]
    assert.equal(findNodes(pop, n => n.props?.['data-tab-panel'] === 'global').length, 1)
    assert.equal(findNodes(pop, n => n.props?.['data-global-status'] === 'on').length, 1)
    assert.equal(findNodes(pop, n => n.props?.['data-capsule-send-mode'] === 'confirm').length, 1, '决策 6A：外发提示位于全局页')
    const modelCrossHint = findNodes(pop, n => n.props?.['data-cross-scope-override'] === 'model')[0]
    const strategyCrossHint = findNodes(pop, n => n.props?.['data-cross-scope-override'] === 'strategy')[0]
    assert.ok(modelCrossHint && collectText(modelCrossHint).join(' ').includes('Gemini 4 Neon'))
    assert.ok(strategyCrossHint && collectText(strategyCrossHint).join(' ').includes('节点把关'))
    assert.equal(findNodes(pop, n => n.props?.['data-global-more-body'] === 'true').length, 0, '决策 5A：更多全局选项默认折叠')

    // 展开更多全局选项并点击打开完整设置。
    findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'toggle-global-more')[0].props.onClick()
    tree = pausedEnv.harness.rerender()
    const fullSettingsBtn = findNodes(tree, n => n.type === 'button' && n.props?.['data-action'] === 'open-full-settings')[0]
    assert.ok(fullSettingsBtn)
    fullSettingsBtn.props.onClick()
    assert.deepEqual(pausedEnv.openedBundles, ['dsh-consult-advisor'])
  } finally {
    pausedEnv.harness.unmount()
    pausedEnv.ctx.dispose()
  }

  // 2b: 全局开 + 本对话开 + 本对话改策略：收起态显小圆点
  const activeDotEnv = setupCapsuleTest({
    globalValue: { enabled: true, provider: 'antigravity', model: 'gemini-4-hydrogen', strategy: 'minimax', reasoningEffort: '' },
    projection: { enabled: null, strategy: 'proactive', provider: null, model: null, rev: 1 },
  })
  try {
    let tree = activeDotEnv.harness.render(activeDotEnv.capsuleReg.component, activeDotEnv.props)
    await flush()
    tree = activeDotEnv.harness.rerender()
    const trigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    assert.equal(trigger.props['data-state'], 'on')
    assert.ok(collectText(trigger).join(' ').includes('顾问'))
    assert.equal(findNodes(trigger, n => n.props?.['data-session-override-dot'] === 'true').length, 1, '决策 3A：本对话开且有策略/模型覆盖时收起态显圆点')
  } finally {
    activeDotEnv.harness.unmount()
    activeDotEnv.ctx.dispose()
  }
})

test('方案 B 态 3（全局硬刹车）：全局关闭时打开自动落全局默认，切到本对话显硬刹车锁止卡与留存覆盖', async () => {
  const env = setupCapsuleTest({
    globalValue: { enabled: false, provider: 'antigravity', model: 'gemini-4-hydrogen', strategy: 'minimax', reasoningEffort: '' },
    projection: { enabled: true, strategy: 'breakthrough', provider: 'antigravity', model: 'gemini-4-neon', rev: 1 },
  })
  try {
    let tree = env.harness.render(env.capsuleReg.component, env.props)
    await flush()
    tree = env.harness.rerender()
    const trigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    assert.equal(trigger.props['data-state'], 'off', '全局关闭作为硬刹车时，胶囊不得显示开启')

    trigger.props.onClick()
    tree = env.harness.rerender()
    await flush()
    tree = env.harness.rerender()
    let pop = findNodes(tree, n => n.props?.['data-advisor-popover'] === 'true')[0]
    assert.equal(findNodes(pop, n => n.props?.['data-effective-status'] === 'global-off').length, 1)
    assert.equal(findNodes(pop, n => n.props?.['data-tab-panel'] === 'global').length, 1, '决策 2B：全局关闭时默认落全局默认 Tab')

    // 切到本对话 Tab：看到硬刹车锁止卡、禁用本对话开关与留存覆盖清除按钮。
    findNodes(pop, n => n.type === 'button' && n.props?.['data-capsule-tab'] === 'session')[0].props.onClick()
    tree = env.harness.rerender()
    pop = findNodes(tree, n => n.props?.['data-advisor-popover'] === 'true')[0]
    const brake = findNodes(pop, n => n.props?.['data-global-hard-brake'] === 'true')[0]
    assert.ok(brake)
    assert.ok(collectText(brake).join(' ').includes('全局总开关已关闭'))
    assert.ok(collectText(brake).join(' ').includes('不会向顾问外发'))
    const disabledSwitch = findNodes(pop, n => n.type === 'button' && n.props?.['data-session-enable-switch'] === 'true')[0]
    assert.equal(disabledSwitch.props.disabled, true, '全局关闭时本对话开关不可操作')
    const retained = findNodes(pop, n => n.props?.['data-retained-overrides'] === 'true')[0]
    assert.ok(retained && collectText(retained).join(' ').includes('Gemini 4 Neon'))

    // 点硬刹车卡里的 CTA 切回全局默认。
    findNodes(brake, n => n.type === 'button' && n.props?.['data-action'] === 'goto-global-tab')[0].props.onClick()
    tree = env.harness.rerender()
    assert.equal(findNodes(tree, n => n.props?.['data-tab-panel'] === 'global').length, 1)
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})
