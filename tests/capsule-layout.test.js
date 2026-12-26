/**
 * 胶囊单页美化守卫（仅呈现层）：
 * 1) 控件顺序：启用开关 → 顾问模型 → 协作模式；
 * 2) 未选模型时开关置灰禁用；选好模型后可用；
 * 3) 顶部提示与三档模式说明各一句，已删除长段文案；
 * 4) 样式覆盖加大的内边距、标签对齐、深浅主题与窄屏。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { collectText, createCordisLikeCtx, createReactHarness, findNodes, flush, loadClientModule } from './client-harness.mjs'

function setupCapsule(projection) {
  const harness = createReactHarness()
  const ctx = createCordisLikeCtx()
  const mod = loadClientModule(harness.react)
  const registrations = []
  const commandCalls = []
  ctx.provide('locale', { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', writable: true, value: { reasoningEffort: 'high', confirmBeforeSend: false } }),
      subscribe: () => () => {},
      async mutate() { throw new Error('胶囊不得写全局表单') },
    }),
  })
  const groups = [{ id: 'antigravity', name: 'Antigravity', models: [{ id: 'gemini-4-neon', name: 'Gemini 4 Neon' }] }]
  const modelsNamespace = { async catalog() { return { ok: true, value: { groups } } } }
  const commandsNamespace = {
    async execute(sid, line) {
      commandCalls.push({ sessionId: sid, line })
      return { ok: true, value: {} }
    },
  }
  ctx.provide('remote', { models: modelsNamespace, commands: commandsNamespace })
  ctx.provide('remote.models', modelsNamespace)
  ctx.provide('remote.commands', commandsNamespace)
  ctx.provide('slots', { inject: (_name, fn) => fn(), register: (meta, component) => { registrations.push({ meta, component }); return () => {} } })
  mod.apply(ctx)
  const capsuleReg = registrations.find(r => r.meta.name === 'conversation.input.right')
  assert.ok(capsuleReg)
  const props = {
    locked: false,
    sessionId: 'sess-capsule-layout',
    useSession: selector => selector({ subagent: null }),
    useProjection: key => key === 'consultAdvisorSession' ? projection : undefined,
  }
  return { harness, ctx, capsuleReg, props, commandCalls }
}

async function openPanel(env) {
  env.harness.render(env.capsuleReg.component, env.props)
  await flush()
  let tree = env.harness.rerender()
  const trigger = findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
  trigger.props.onClick()
  tree = env.harness.rerender()
  await flush()
  tree = env.harness.rerender()
  const pop = findNodes(tree, n => n.props?.['data-pane'] !== undefined && n.props?.className?.includes?.('ca-pop'))[0]
  return { trigger, pop }
}

test('单页顺序与禁用态：启用开关 → 顾问模型 → 思考深度 → 协作模式；未选模型开关置灰禁用，提示一行', async () => {
  const env = setupCapsule({ enabled: null, strategy: null, provider: null, model: null, rev: 0 })
  try {
    const { pop } = await openPanel(env)
    const fields = findNodes(pop, n => typeof n.props?.['data-field'] === 'string').map(n => n.props['data-field'])
    assert.deepEqual(fields, ['enable', 'model', 'reasoningEffort', 'strategy', 'finalReview'], '控件顺序必须是启用开关、顾问模型、思考深度、协作模式、收尾复核')
    const toggle = findNodes(pop, n => n.props?.['data-action'] === 'toggle-enabled')[0]
    assert.equal(toggle.props.disabled, true, '未选模型时开关置灰禁用')
    assert.equal(toggle.props['aria-checked'], false)
    const pick = findNodes(pop, n => n.props?.['data-action'] === 'pick-advisor')[0]
    assert.equal(pick.props.disabled, false)
    assert.ok(collectText(pick).join(' ').includes('未选择模型'))
    const effortPick = findNodes(pop, n => n.props?.['data-action'] === 'pick-reasoning-effort')[0]
    assert.ok(effortPick, '模型下必须有思考深度下拉')
    assert.equal(effortPick.props.disabled, true, '未选模型时思考深度下拉置灰')
    assert.ok(collectText(effortPick).join(' ').includes('默认'))

    const text = collectText(pop).join(' ')
    assert.ok(text.includes('先选择顾问模型；选择模型后开启'), '顶部提示缩成一行且保留先选模型的指引')
    assert.equal(findNodes(pop, n => n.props?.['data-enabled-summary'] !== undefined).length, 0, '不再显示底部重复摘要')

    // 点开协作模式子页：三档模式各带一句说明。
    findNodes(pop, n => n.props?.['data-action'] === 'pick-strategy')[0].props.onClick()
    const tree = env.harness.rerender()
    const strategyPop = findNodes(tree, n => n.props?.['data-pane'] === 'strategy')[0]
    assert.ok(strategyPop, '协作模式应下钻到子页')
    const stText = collectText(strategyPop).join(' ')
    for (const phrase of ['仅遇难题求助，不拖慢普通回复', '关键节点把关，均衡介入', '按步定时巡查，介入更频']) assert.ok(stText.includes(phrase), `缺少一句说明：${phrase}`)
    for (const stale of ['尚未在本对话配置顾问模型', '常规直出任务尽量少打扰', '对齐 MiniMax Code', '每隔固定步数自动请顾问']) {
      assert.ok(!stText.includes(stale), `不应再出现旧长文案：${stale}`)
    }
    const descs = findNodes(strategyPop, n => n.props?.className === 'ca-menuOptionDesc').map(n => collectText(n).join(''))
    assert.deepEqual(descs, ['仅遇难题求助，不拖慢普通回复', '关键节点把关，均衡介入', '按步定时巡查，介入更频'], '三档模式各带一句说明')
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

test('已选模型：开关可点，不再禁用；主页紧凑展示当前值，协作模式子页高亮选中项', async () => {
  const env = setupCapsule({ enabled: false, strategy: 'minimax', provider: 'antigravity', model: 'gemini-4-neon', rev: 2 })
  try {
    const { pop } = await openPanel(env)
    const toggle = findNodes(pop, n => n.props?.['data-action'] === 'toggle-enabled')[0]
    assert.equal(toggle.props.disabled, false, '选好模型后开关可用')
    assert.equal(toggle.props['aria-checked'], false)
    const text = collectText(pop).join(' ')
    assert.ok(text.includes('Gemini 4 Neon'))
    assert.ok(text.includes('把关'))
    assert.ok(!text.includes('先选择顾问模型'), '已选模型时不显示先选模型提示')
    findNodes(pop, n => n.props?.['data-action'] === 'pick-strategy')[0].props.onClick()
    const tree = env.harness.rerender()
    const strategyPop = findNodes(tree, n => n.props?.['data-pane'] === 'strategy')[0]
    const active = findNodes(strategyPop, n => n.type === 'button' && n.props?.['data-strategy'] === 'minimax')[0]
    assert.equal(active.props['data-active'], 'true')
    assert.ok(collectText(active).join(' ').includes('关键节点把关，均衡介入'))
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})
