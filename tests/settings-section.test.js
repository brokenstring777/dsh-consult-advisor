import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import test from 'node:test'

import { apply } from '../index.js'
import {
  collectText,
  createCordisLikeCtx,
  createReactHarness,
  findNodes,
  flush,
  loadClientModule,
} from './client-harness.mjs'

function setupSettingsHost({ initialGlobal = {}, locale = 'zh-CN', mutateImpl } = {}) {
  const harness = createReactHarness()
  const styles = []
  const fetchCalls = []
  const commandCalls = []
  const mutatedOps = []
  const listeners = new Set()
  const document = {
    querySelector: () => null,
    createElement: () => ({ dataset: {} }),
    head: { appendChild: tag => { styles.push(tag) } },
  }
  const mod = loadClientModule(harness.react, {
    document,
    fetch: (...args) => {
      fetchCalls.push(args)
      throw new Error('设置页不得发起网络请求')
    },
  })
  const ctx = createCordisLikeCtx()
  let activeLocale = locale
  let formSnapshot = {
    status: 'ready',
    writable: true,
    value: { ...initialGlobal },
  }
  const notifyForm = () => {
    for (const fn of listeners) fn()
  }
  const form = {
    getSnapshot: () => formSnapshot,
    subscribe: fn => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    mutate: async ops => {
      mutatedOps.push(ops)
      if (mutateImpl) return mutateImpl(ops, next => { formSnapshot = next; notifyForm() })
      const nextValue = { ...formSnapshot.value }
      for (const op of ops) {
        if (op.op === 'set' && Array.isArray(op.path) && op.path.length === 1) {
          nextValue[op.path[0]] = op.value
        }
      }
      formSnapshot = { ...formSnapshot, value: nextValue }
      notifyForm()
      return true
    },
  }
  const registrations = []
  ctx.provide('locale', { getSnapshot: () => ({ active: activeLocale }), subscribe: () => () => {} })
  ctx.provide('configForms', { get: () => form })
  const modelsNamespace = { catalog: async () => ({ ok: true, value: { groups: [] } }) }
  const commandsNamespace = {
    execute: async (sessionId, line, attachments) => {
      commandCalls.push({ sessionId, line, attachments })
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
  const sectionReg = registrations.find(r => r.meta.name === 'settings.section' && r.meta.id === 'consult-advisor')
  const capsuleReg = registrations.find(r => r.meta.name === 'conversation.input.right' && r.meta.id === 'consult-advisor')
  return {
    harness,
    ctx,
    styles,
    fetchCalls,
    commandCalls,
    mutatedOps,
    registrations,
    sectionReg,
    capsuleReg,
    setLocale(next) { activeLocale = next },
    setSnapshot(next) { formSnapshot = next; notifyForm() },
    getValue() { return formSnapshot.value },
  }
}

function makeFakeHostCtx() {
  const listeners = []
  const included = []
  const registeredCommands = []
  const llmCalls = []
  const agentsMap = new Map()
  const emit = async (event, ...args) => {
    for (const item of [...listeners]) {
      if (item.event === event) await item.listener(...args)
    }
  }
  return {
    llmCalls,
    registeredCommands,
    included,
    emit,
    get(serviceName) {
      if (serviceName === 'agents') {
        return { list: () => [...agentsMap.values()], get: id => agentsMap.get(id) }
      }
      if (serviceName === 'commands') {
        return { register(def) { registeredCommands.push(def); return () => {} } }
      }
      return undefined
    },
    tools: {
      register() { throw new Error('forbidden global register') },
      include(reg) { included.push(reg); return () => {} },
      getAll(agent) { return included.flatMap(r => [...r.getAll(agent)]) },
    },
    commands: {
      register(def) { registeredCommands.push(def); return () => {} },
    },
    llm: {
      stream(...args) { llmCalls.push(args); throw new Error('未开启顾问时不得派发') },
      complete(...args) { llmCalls.push(args); throw new Error('未开启顾问时不得派发') },
    },
    userQuestions: {
      ask() { throw new Error('未开启顾问时不得弹确认卡') },
    },
    systemPrompt: {
      section() { return () => {} },
      context() { return () => {} },
    },
    on(event, listener) {
      const entry = { event, listener }
      listeners.push(entry)
      return () => {
        const idx = listeners.indexOf(entry)
        if (idx >= 0) listeners.splice(idx, 1)
      }
    },
    logger: { info() {}, warn() {}, error() {} },
    addAgent(agent) {
      agentsMap.set(agent.session.id, agent)
      return emit('agent/created', { agent })
    },
  }
}

test('设置入口可达：注册 settings.section「顾问」，仅含顶部说明与四项全局高级配置', () => {
  const env = setupSettingsHost({
    initialGlobal: {
      enabled: false,
      provider: 'antigravity',
      model: 'gemini-4-neon',
      strategy: 'proactive',
      reasoningEffort: 'high',
      finalReview: true,
    },
  })
  try {
    assert.ok(env.sectionReg, '必须注册 settings.section')
    assert.equal(env.sectionReg.meta.order, 30)
    assert.equal(env.sectionReg.meta.label(), '顾问')
    env.setLocale('en-US')
    assert.equal(env.sectionReg.meta.label(), 'Advisor')
    env.setLocale('zh-CN')
    assert.ok(env.capsuleReg, '顾问胶囊入口保持注册')

    const tree = env.harness.render(env.sectionReg.component, {})
    const intro = findNodes(tree, n => n.props?.['data-settings-intro'] === 'true')[0]
    assert.ok(intro, '顶部应有说明文案')
    assert.equal(
      collectText(intro).join(''),
      '日常开关、模型、思考深度、协作模式、收尾复核在输入框旁的顾问胶囊里设置。',
    )

    const settingRows = findNodes(tree, n => n.props?.['data-setting'] !== undefined)
    assert.deepEqual(
      settingRows.map(n => n.props['data-setting']),
      ['confirmBeforeSend', 'redactBeforeSend', 'privacyTier', 'decisionLogEnabled'],
      '页面必须且只能包含四项高级配置',
    )

    // 不恢复旧设置页控件、不加统计卡片。
    const text = collectText(tree).join(' ')
    assert.doesNotMatch(text, /本次运行统计|统计卡片|查看统计|刷新统计|测试应答|生效范围|预算上限|独立复核通道|凭据处理|外发图片|模型上下文窗口/)
    assert.equal(findNodes(tree, n => n.props?.['data-section'] === 'stats').length, 0)
    assert.equal(findNodes(tree, n => n.props?.['data-picker'] !== undefined).length, 0)
    assert.equal(findNodes(tree, n => n.props?.['data-action'] === 'toggle-enabled').length, 0)
    assert.equal(findNodes(tree, n => n.props?.['data-action'] === 'toggle-final-review').length, 0)

    // CSS 具备深浅色样式定义。
    assert.equal(env.styles.length, 1)
    const css = env.styles[0].textContent
    assert.match(css, /\.ca-settingsCard\{/)
    assert.match(css, /body\[data-ds-dark-theme\] \.ca-settingsCard\{/)
    assert.match(css, /\.ca-settingsSwitch\[aria-checked="true"\]/)
    assert.match(css, /body\[data-ds-dark-theme\] \.ca-settingsSwitch/)
    assert.match(css, /body\[data-ds-dark-theme\] \.ca-settingsSegBtn\[data-active="true"\]/)
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

test('四项高级配置读写正确：缺省值、非法 privacyTier fail-closed、仅写全局表单且不写本对话投影', async () => {
  const env = setupSettingsHost({ initialGlobal: {} })
  try {
    let tree = env.harness.render(env.sectionReg.component, {})
    const btnConfirm = () => findNodes(tree, n => n.props?.['data-action'] === 'toggle-confirm-before-send')[0]
    const btnRedact = () => findNodes(tree, n => n.props?.['data-action'] === 'toggle-redact-before-send')[0]
    const btnFull = () => findNodes(tree, n => n.props?.['data-privacy-tier'] === 'full')[0]
    const btnSummary = () => findNodes(tree, n => n.props?.['data-privacy-tier'] === 'summary')[0]
    const btnLog = () => findNodes(tree, n => n.props?.['data-action'] === 'toggle-decision-log')[0]

    // 缺省值与 src/config.js DEFAULTS 一致：confirmBeforeSend 新装默认 false（缺省/undefined 时前端也必须显示为关闭）。
    assert.equal(btnConfirm().props['aria-checked'], false)
    assert.equal(btnRedact().props['aria-checked'], true)
    assert.equal(btnFull().props['aria-pressed'], true)
    assert.equal(btnSummary().props['aria-pressed'], false)
    assert.equal(btnLog().props['aria-checked'], true)
    assert.equal(collectText(btnSummary()).join(''), '仅对话文字')
    assert.match(collectText(btnFull()).join(''), /full/)

    // 逐项切换写入全局表单。
    btnConfirm().props.onClick()
    await flush()
    tree = env.harness.rerender()
    assert.equal(env.getValue().confirmBeforeSend, true)
    assert.equal(btnConfirm().props['aria-checked'], true)

    btnRedact().props.onClick()
    await flush()
    tree = env.harness.rerender()
    assert.equal(env.getValue().redactBeforeSend, false)
    assert.equal(btnRedact().props['aria-checked'], false)

    // 重复点击当前已选中隐私档位不产生冗余写入。
    const mutateCountBeforeNoop = env.mutatedOps.length
    btnFull().props.onClick()
    await flush()
    assert.equal(env.mutatedOps.length, mutateCountBeforeNoop)

    btnSummary().props.onClick()
    await flush()
    tree = env.harness.rerender()
    assert.equal(env.getValue().privacyTier, 'summary')
    assert.equal(btnSummary().props['aria-pressed'], true)
    assert.equal(btnFull().props['aria-pressed'], false)

    btnLog().props.onClick()
    await flush()
    tree = env.harness.rerender()
    assert.equal(env.getValue().decisionLogEnabled, false)
    assert.equal(btnLog().props['aria-checked'], false)

    // 切回 full。
    btnFull().props.onClick()
    await flush()
    tree = env.harness.rerender()
    assert.equal(env.getValue().privacyTier, 'full')
    assert.equal(btnFull().props['aria-pressed'], true)

    assert.deepEqual(JSON.parse(JSON.stringify(env.mutatedOps)), [
      [{ op: 'set', path: ['confirmBeforeSend'], value: true }],
      [{ op: 'set', path: ['redactBeforeSend'], value: false }],
      [{ op: 'set', path: ['privacyTier'], value: 'summary' }],
      [{ op: 'set', path: ['decisionLogEnabled'], value: false }],
      [{ op: 'set', path: ['privacyTier'], value: 'full' }],
    ])
    assert.equal(env.commandCalls.length, 0, '改全局高级项不得发 /advisor session 命令写本对话投影')
    assert.equal(env.fetchCalls.length, 0, '改全局高级项不得发起任何网络请求')

    // 非法 privacyTier 与运行时 normalizeConfig 一致 fail-closed 显示 summary。
    env.setSnapshot({ status: 'ready', writable: true, value: { privacyTier: 'bogus' } })
    tree = env.harness.rerender()
    assert.equal(btnSummary().props['aria-pressed'], true)
    assert.equal(btnFull().props['aria-pressed'], false)
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

test('只读、unavailable、loading、保存失败态处理正确', async () => {
  const failEnv = setupSettingsHost({
    initialGlobal: { confirmBeforeSend: true },
    mutateImpl: async () => false,
  })
  try {
    let tree = failEnv.harness.render(failEnv.sectionReg.component, {})
    findNodes(tree, n => n.props?.['data-action'] === 'toggle-confirm-before-send')[0].props.onClick()
    await flush()
    tree = failEnv.harness.rerender()
    assert.equal(findNodes(tree, n => n.props?.['data-settings-error'] === 'true').length, 1, 'mutate 返回 false 应显示保存失败')

    // 同步抛错也兜住，不炸组件。
    failEnv.setSnapshot({ status: 'unavailable', writable: true, value: {} })
    tree = failEnv.harness.rerender()
    assert.equal(findNodes(tree, n => n.props?.['data-settings-status'] === 'unavailable').length, 1)
    assert.ok(findNodes(tree, n => n.props?.['data-action'] === 'toggle-confirm-before-send')[0].props.disabled)
    const countBefore = failEnv.mutatedOps.length
    findNodes(tree, n => n.props?.['data-action'] === 'toggle-confirm-before-send')[0].props.onClick()
    await flush()
    assert.equal(failEnv.mutatedOps.length, countBefore)

    failEnv.setSnapshot({ status: 'ready', writable: false, value: {} })
    tree = failEnv.harness.rerender()
    assert.ok(findNodes(tree, n => n.props?.['data-action'] === 'toggle-redact-before-send')[0].props.disabled)
    assert.ok(findNodes(tree, n => n.props?.['data-privacy-tier'] === 'summary')[0].props.disabled)
  } finally {
    failEnv.harness.unmount()
    failEnv.ctx.dispose()
  }

  const throwEnv = setupSettingsHost({
    initialGlobal: { decisionLogEnabled: true },
    mutateImpl: () => { throw new Error('boom') },
  })
  try {
    let tree = throwEnv.harness.render(throwEnv.sectionReg.component, {})
    findNodes(tree, n => n.props?.['data-action'] === 'toggle-decision-log')[0].props.onClick()
    await flush()
    tree = throwEnv.harness.rerender()
    assert.equal(findNodes(tree, n => n.props?.['data-settings-error'] === 'true').length, 1, 'mutate 同步抛错也应显示失败提示')
  } finally {
    throwEnv.harness.unmount()
    throwEnv.ctx.dispose()
  }
})

test('未开启顾问时改高级项零派发，且保留新对话预填默认关与 finalReview 仅认本对话开关', async () => {
  // 1) 客户端侧：改四项高级配置后新对话胶囊仍默认关闭并预填上次选择，全局 finalReview=true 不静默生效。
  const clientEnv = setupSettingsHost({
    initialGlobal: {
      enabled: true,
      provider: 'antigravity',
      model: 'gemini-4-neon',
      strategy: 'proactive',
      reasoningEffort: 'high',
      finalReview: true,
      confirmBeforeSend: true,
      redactBeforeSend: true,
      privacyTier: 'full',
      decisionLogEnabled: true,
    },
  })
  try {
    let settingsTree = clientEnv.harness.render(clientEnv.sectionReg.component, {})
    findNodes(settingsTree, n => n.props?.['data-action'] === 'toggle-confirm-before-send')[0].props.onClick()
    await flush()
    settingsTree = clientEnv.harness.rerender()
    findNodes(settingsTree, n => n.props?.['data-action'] === 'toggle-redact-before-send')[0].props.onClick()
    await flush()
    settingsTree = clientEnv.harness.rerender()
    findNodes(settingsTree, n => n.props?.['data-privacy-tier'] === 'summary')[0].props.onClick()
    await flush()
    settingsTree = clientEnv.harness.rerender()
    findNodes(settingsTree, n => n.props?.['data-action'] === 'toggle-decision-log')[0].props.onClick()
    await flush()
    assert.equal(clientEnv.fetchCalls.length, 0)
    assert.equal(clientEnv.commandCalls.length, 0)
    clientEnv.harness.unmount()

    let capsuleTree = clientEnv.harness.render(clientEnv.capsuleReg.component, {
      locked: false,
      sessionId: 'sess-new',
      useSession: sel => sel({ subagent: null }),
      useProjection: key => key === 'consultAdvisorSession'
        ? { enabled: null, strategy: null, provider: null, model: null, reasoningEffort: null, finalReview: null, rev: 0 }
        : undefined,
    })
    await flush()
    capsuleTree = clientEnv.harness.rerender()
    const trigger = findNodes(capsuleTree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    assert.equal(trigger.props['data-state'], 'off', '新对话仍默认关闭')
    assert.equal(trigger.props['data-strategy'], 'proactive', '仍预填上次协作模式')
    trigger.props.onClick()
    capsuleTree = clientEnv.harness.rerender()
    const frToggle = findNodes(capsuleTree, n => n.type === 'button' && n.props?.['data-action'] === 'toggle-final-review')[0]
    assert.equal(frToggle.props['aria-checked'], false, '全局 finalReview=true 不得静默生效')
    assert.equal(clientEnv.commandCalls.length, 0)
    assert.equal(clientEnv.fetchCalls.length, 1, '打开胶囊仅允许只读拉取一次会话统计')
    assert.match(String(clientEnv.fetchCalls[0][0]), /\/plugins\/consult-advisor\/stats\?sessionId=sess-new$/)
  } finally {
    clientEnv.harness.unmount()
    clientEnv.ctx.dispose()
  }

  // 2) 运行时侧：未开启顾问的会话下修改四项全局高级配置，触发步骤/收尾事件仍零派发且工具不可见。
  const hostCtx = makeFakeHostCtx()
  const rawConfig = {
    enabled: false,
    pilotPreset: 'pilot',
    provider: 'antigravity',
    model: 'gemini-4-neon',
    finalReview: true,
    confirmBeforeSend: true,
    redactBeforeSend: true,
    privacyTier: 'full',
    decisionLogEnabled: true,
  }
  const volatileConfig = Object.fromEntries(
    Object.keys(rawConfig).map(key => [key, { get: () => rawConfig[key] }]),
  )
  apply(hostCtx, volatileConfig)
  const agent = {
    id: 's-adv-off',
    session: { id: 's-adv-off', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } },
    model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat' }), set() {} },
  }
  await hostCtx.addAgent(agent)

  rawConfig.confirmBeforeSend = false
  rawConfig.redactBeforeSend = false
  rawConfig.privacyTier = 'summary'
  rawConfig.decisionLogEnabled = false
  await hostCtx.emit('agent/turn/closing', { agent, turn: 1 })
  await hostCtx.emit('agent/step/completed', { agent, turn: 1, step: 1 })
  await flush()

  assert.deepEqual(hostCtx.tools.getAll(agent), [], '未开启顾问时改高级项不得暴露 consult_advisor 工具')
  assert.equal(hostCtx.llmCalls.length, 0, '未开启顾问时改高级项必须零派发')

  const cmd = hostCtx.registeredCommands[0]
  const status = await cmd.handler({ agent, rawInput: 'status' })
  assert.equal(status.kind, 'success')
  assert.match(status.text, /finalReview=off/, '全局 finalReview=true 不得静默生效')
})
