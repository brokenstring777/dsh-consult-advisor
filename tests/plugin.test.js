import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Config, apply, inject, name } from '../index.js'
import { isPilotPreset, normalizeConfig, resolvePresetId } from '../src/config.js'
import { advisorBrevityHint, buildAdvisorPolicy } from '../src/policy.js'
import { mountToolVisibility } from '../src/tool-visibility.js'

/**
 * 造一个假宿主上下文：记录注册了什么，并支持可选的 settings / commands。
 * @param {{settings?: object, commands?: boolean}} [options] 开关。
 * @returns {object} 假上下文。
 */
function fakeCtx(options = {}) {
  const registered = {
    globalRegisterCalls: 0,
    included: [],
    includeDisposed: 0,
    sections: [],
    contexts: [],
    listeners: [],
    commands: [],
    effects: [],
  }
  const agentsMap = new Map()
  const services = {}
  if (options.commands !== false) {
    services.commands = {
      register(definition) {
        registered.commands.push(definition)
        return () => {}
      },
    }
  }
  if (options.settings !== undefined) services.settings = options.settings
  const emit = async (event, ...args) => {
    for (const item of [...registered.listeners]) {
      if (item.event === event) await item.listener(...args)
    }
  }
  const tools = {
    register() {
      registered.globalRegisterCalls += 1
      throw new Error('DSH 0.3 禁止向全局 ctx.tools.register 注册 consult_advisor')
    },
    include(registry) {
      registered.included.push(registry)
      let active = true
      return () => {
        if (!active) return
        active = false
        registered.includeDisposed += 1
        const idx = registered.included.indexOf(registry)
        if (idx >= 0) registered.included.splice(idx, 1)
      }
    },
    get(toolName, agent) {
      for (const reg of registered.included) {
        const hit = reg.get(toolName, agent)
        if (hit !== undefined) return hit
      }
      return undefined
    },
    getAll(agent) {
      return registered.included.flatMap(reg => [...reg.getAll(agent)])
    },
  }
  const agents = {
    list: () => [...agentsMap.values()],
    get: sessionId => agentsMap.get(sessionId),
    async add(agent) {
      const id = agent?.session?.id
      if (typeof id === 'string' && id !== '') agentsMap.set(id, agent)
      await emit('agent/created', { agent })
      return agent
    },
  }
  services.agents = agents
  return {
    registered,
    emit,
    agents,
    get: serviceName => services[serviceName],
    tools,
    commands: services.commands,
    systemPrompt: {
      section(section) {
        registered.sections.push(section)
        return () => {}
      },
      context(context) {
        registered.contexts.push(context)
        return () => {}
      },
    },
    on(event, listener) {
      const entry = { event, listener }
      registered.listeners.push(entry)
      return () => {
        const idx = registered.listeners.indexOf(entry)
        if (idx >= 0) registered.listeners.splice(idx, 1)
      }
    },
    logger: { info() {}, warn() {}, error() {} },
  }
}

function makeAgent({
  sessionId = 's1',
  agentPreset = 'pilot',
  origin,
  delegationDepth = 0,
  isSeeded = false,
  modelSelection,
} = {}) {
  let currentModel = modelSelection
  const header = { delegationDepth, isSeeded }
  if (agentPreset !== undefined) header.agentPreset = agentPreset
  if (origin !== undefined) header.origin = origin
  return {
    id: sessionId,
    session: { id: sessionId, header },
    model: {
      current: () => currentModel,
      set(next) {
        currentModel = next
      },
    },
  }
}

function renderSectionText(section, context = {}) {
  return typeof section.text === 'function' ? section.text(context) : section.text
}

const ENABLED = {
  enabled: true,
  pilotPreset: 'pilot',
  provider: 'antigravity',
  model: 'gemini-4-hydrogen-medium',
}

async function activateSession(ctx, agent, provider = ENABLED.provider, model = ENABLED.model) {
  const command = ctx.registered.commands[0]
  const pinned = await command.handler({ agent, rawInput: ` ${provider}/${model}` })
  assert.equal(pinned.kind, 'success')
  const enabled = await command.handler({ agent, rawInput: ' session on' })
  assert.equal(enabled.kind, 'success')
  await new Promise(resolve => setImmediate(resolve))
}

test('插件导出名字与依赖', () => {
  assert.equal(name, 'consult-advisor')
  assert.deepEqual([...inject], ['tools', 'llm', 'userQuestions', 'systemPrompt', 'commands', 'agents'])
})

test('设置表单暴露活配置字段且不含运行限额', () => {
  const json = JSON.stringify(Config.toJSON())
  for (const field of ['enabled', 'provider', 'model', 'reasoningEffort', 'strategy', 'scope', 'mainModels', 'confirmBeforeSend']) {
    assert.ok(json.includes(`"${field}"`), `缺少字段 ${field}`)
  }
  // 运行限额不进表单：它们由 profile patch 调，不走 UI 保存路径。
  assert.ok(!json.includes('maxEvents'))
})

test('未配置/关闭会话时注册只读句柄但提示词为空、局部工具对 agent 零暴露', async () => {
  const ctx = fakeCtx()
  apply(ctx, { enabled: false, provider: 'p', model: 'm' })
  assert.equal(ctx.registered.sections.length, 1, '全局配置不再作为硬刹车：句柄注册，按会话门控内容')
  assert.equal(ctx.registered.globalRegisterCalls, 0, '禁止向全局 ctx.tools.register 重复注册')
  assert.equal(ctx.registered.included.length, 1, '局部 registry 应通过 ctx.tools.include 挂载')
  const agent = await ctx.agents.add(makeAgent({ sessionId: 's-off', agentPreset: 'pilot' }))
  assert.deepEqual(ctx.tools.getAll(agent), [], '关闭时对 agent 不可见')
  assert.equal(renderSectionText(ctx.registered.sections[0], { agent }), '', '未启用会话不注入提示词正文')
})

test('启用后通过 include 挂载局部工具注册表、提示词与 /advisor 命令', () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  assert.equal(ctx.registered.globalRegisterCalls, 0)
  assert.equal(ctx.registered.included.length, 1)
  assert.equal(ctx.tools.getAll().length, 1)
  assert.equal(ctx.tools.getAll()[0].name, 'consult_advisor')
  assert.equal(ctx.registered.sections.length, 1)
  assert.equal(ctx.registered.sections[0].name, 'consult-advisor')
  assert.equal(ctx.registered.commands.length, 1)
  assert.equal(ctx.registered.commands[0].name, 'advisor')
})

test('工具可见性：preset、原生顶层、开关三者都要满足', async () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  const pilot = await ctx.agents.add(makeAgent({ sessionId: 's-pilot', agentPreset: 'pilot' }))
  const other = await ctx.agents.add(makeAgent({ sessionId: 's-other', agentPreset: 'other' }))
  const sub = await ctx.agents.add(makeAgent({ sessionId: 's-sub', agentPreset: 'pilot', origin: 'subagent' }))
  await activateSession(ctx, pilot)
  assert.deepEqual(ctx.tools.getAll(pilot).map(t => t.name), ['consult_advisor'])
  assert.deepEqual(ctx.tools.getAll(other), [])
  assert.deepEqual(ctx.tools.getAll(sub), [])
})

test('pilotPreset 为空串表示不按 preset 筛选', () => {
  const { config } = normalizeConfig({ enabled: true, provider: 'p', model: 'm', pilotPreset: '' })
  assert.equal(isPilotPreset('standard', config), true)
  assert.equal(isPilotPreset(undefined, config), true)
})

test('pilotPreset 非空时只匹配该 preset', () => {
  const { config } = normalizeConfig({ enabled: true, provider: 'p', model: 'm', pilotPreset: 'standard' })
  assert.equal(isPilotPreset('standard', config), true)
  assert.equal(isPilotPreset('other', config), false)
  assert.equal(isPilotPreset(undefined, config), false)
})

test('提示词说明何时咨询，且没有触发词', async () => {
  const ctx = fakeCtx()
  apply(ctx, { ...ENABLED, strategy: 'breakthrough' })
  const agent = makeAgent({ sessionId: 's-prompt', agentPreset: 'pilot', modelSelection: { provider: 'deepseek', model: 'deepseek-flash' } })
  await activateSession(ctx, agent)
  const text = renderSectionText(ctx.registered.sections[0], { agent })
  assert.ok(text.includes('For a hard problem or repeated failures'))
  assert.ok(text.includes('Consider `plan` or `decide`'))
  assert.ok(text.includes('Skip consultation for routine work'))
  assert.ok(!text.includes('【请顾问】'))
  assert.ok(!text.includes('trigger marker'))
  assert.ok(!text.includes('MUST call the tool'))
})

test('工具参数 schema 是可直接投影的 JSON Schema', () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  const definition = ctx.tools.getAll()[0]
  assert.equal(definition.parameters.type, 'object')
  assert.deepEqual(definition.parameters.properties.phase.enum, ['plan', 'stuck', 'pivot', 'final', 'solve', 'decide'])
  assert.equal(definition.parameters.required, undefined)
  assert.equal(definition.output.schema.type, 'object')
  assert.deepEqual(definition.output.schema.additionalProperties, false)
})

test('volatile 引用配置也能读（设置页写进来的形态）', () => {
  const ref = value => ({ get: () => value })
  const { config, ok } = normalizeConfig({
    enabled: ref(true),
    provider: ref('antigravity'),
    model: ref('gemini-4-hydrogen-medium'),
    pilotPreset: ref('standard'),
    confirmBeforeSend: ref(false),
    strategy: ref('breakthrough'),
    scope: ref('selected'),
    mainModels: ref(['deepseek/deepseek-flash']),
  })
  assert.equal(ok, true)
  assert.equal(config.enabled, true)
  assert.equal(config.provider, 'antigravity')
  assert.equal(config.confirmBeforeSend, false)
  assert.equal(config.strategy, 'breakthrough')
  assert.equal(config.scope, 'selected')
  assert.deepEqual(config.mainModels, ['deepseek/deepseek-flash'])
})

test('全局 enabled 不再拦截：/advisor off 立即关闭本对话且工具不可见', async () => {
  const enabled = { value: true }
  const ctx = fakeCtx()
  // volatile 引用的真实形态：宿主把新值写进引用并触发 loader/volatile-update。
  apply(ctx, {
    enabled: { get: () => enabled.value },
    pilotPreset: 'pilot',
    provider: 'antigravity',
    model: 'gemini-4-hydrogen-medium',
  })
  const agent = await ctx.agents.add(makeAgent({ sessionId: 's1', agentPreset: 'pilot' }))
  await activateSession(ctx, agent)
  assert.deepEqual(ctx.tools.getAll(agent).map(t => t.name), ['consult_advisor'])
  assert.equal(ctx.registered.sections.length, 1, '开启时提示词在')
  enabled.value = false
  await ctx.emit('loader/volatile-update', [['enabled']])
  assert.deepEqual(ctx.tools.getAll(agent).map(t => t.name), ['consult_advisor'], '改全局 enabled 不影响本对话')
  const off = await ctx.registered.commands[0].handler({ agent, rawInput: ' off' })
  assert.equal(off.kind, 'success')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(ctx.tools.getAll(agent), [], '本对话 off 后立刻隐藏')
})

test('commands 是硬依赖：声明在 inject 里，不再靠探测', () => {
  assert.ok([...inject].includes('commands'))
})

test('/advisor off 只写本对话，不写全局 settings', async () => {
  const writes = []
  const ctx = fakeCtx({
    settings: {
      async update(ns, patch) {
        writes.push([ns, patch])
      },
    },
  })
  apply(ctx, ENABLED)
  const command = ctx.registered.commands[0]
  const result = await command.handler({ agent: { session: { id: 's1' } }, rawInput: ' off' })
  assert.equal(result.kind, 'success')
  assert.deepEqual(writes, [], '/advisor off 不写全局配置')
})

test('/advisor on 未选模型时只提示先选模型，不写全局且不报写失败', async () => {
  const ctx = fakeCtx({ settings: { async update() { throw new Error('read only') } } })
  apply(ctx, { ...ENABLED, provider: '', model: '' })
  const command = ctx.registered.commands[0]
  const result = await command.handler({ agent: { session: { id: 's1' } }, rawInput: ' on' })
  assert.equal(result.kind, 'error')
  assert.match(result.text, /未选择顾问模型，无法开启/)
})

test('提示词排在系统尾部以保护前缀缓存，并包含三项行为微调与安全策略预设', async () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  const agent = makeAgent({ sessionId: 's-prompt-order', agentPreset: 'pilot' })
  await activateSession(ctx, agent)
  await ctx.registered.commands[0].handler({ agent, rawInput: ' session strategy minimax' })
  const section = ctx.registered.sections[0]
  const text = renderSectionText(section, { agent })
  assert.ok(section.order >= 10300, '应排在部署后缀之后，开关时不击穿前缀缓存')
  assert.ok(text.includes('Simply reading files'))
  assert.ok(text.includes('passing your own checks'))
  assert.ok(text.includes('reconcile'))
  assert.ok(buildAdvisorPolicy('security').includes('Trust boundaries'))
  assert.ok(advisorBrevityHint(768).includes('under 246 words'))
})

test('按主模型生效（scope=selected）与防自问自答（主模型=顾问模型）动态生效', async () => {
  const ctx = fakeCtx()
  apply(ctx, {
    ...ENABLED,
    scope: 'selected',
    mainModels: ['deepseek/deepseek-flash', 'antigravity/gemini-4-neon'],
  })
  const section = ctx.registered.sections[0]
  const agent = await ctx.agents.add(makeAgent({
    sessionId: 's1',
    agentPreset: 'pilot',
    modelSelection: { provider: 'deepseek', model: 'deepseek-flash' },
  }))
  await activateSession(ctx, agent)

  // 命中主模型列表 → 可见且注入提示词
  assert.deepEqual(ctx.tools.getAll(agent).map(t => t.name), ['consult_advisor'])
  assert.ok(renderSectionText(section, { agent, modelSelection: { provider: 'deepseek', model: 'deepseek-flash' } }).includes('consult_advisor'))

  // 未命中主模型列表 → 换模事件后隐藏工具且提示词为空
  agent.model.set({ provider: 'openai', model: 'gpt-5' })
  await ctx.emit('session/event', agent.session, { type: 'model/selection' })
  assert.deepEqual(ctx.tools.getAll(agent), [])
  assert.equal(renderSectionText(section, { agent, modelSelection: { provider: 'openai', model: 'gpt-5' } }), '')

  // 主模型 == 顾问模型 → 防自问跳过；换到同供应商其他模型后恢复可见
  const ctxAll = fakeCtx()
  apply(ctxAll, { ...ENABLED, scope: 'all' })
  const sectionAll = ctxAll.registered.sections[0]
  const agentAll = await ctxAll.agents.add(makeAgent({
    sessionId: 's2',
    agentPreset: 'pilot',
    modelSelection: { provider: 'antigravity', model: 'gemini-4-hydrogen-medium' },
  }))
  await activateSession(ctxAll, agentAll)
  assert.deepEqual(ctxAll.tools.getAll(agentAll), [])
  assert.equal(renderSectionText(sectionAll, { agent: agentAll, modelSelection: { provider: 'antigravity', model: 'gemini-4-hydrogen-medium' } }), '')
  agentAll.model.set({ provider: 'antigravity', model: 'gemini-4-neon' })
  await ctxAll.emit('session/event', agentAll.session, { type: 'model/selection' })
  assert.deepEqual(ctxAll.tools.getAll(agentAll).map(t => t.name), ['consult_advisor'])
})

test('难题突破模式：提示词切到全场景文案，且连续工具失败 2 次后通过 PromptContext 动态提醒', async () => {
  const ctx = fakeCtx()
  apply(ctx, { ...ENABLED, strategy: 'breakthrough' })
  const session = { id: 's-brk', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
  const agent = { session }
  await activateSession(ctx, agent)
  const text = renderSectionText(ctx.registered.sections[0], { agent, modelSelection: { provider: 'deepseek', model: 'deepseek-flash' } })
  assert.ok(text.includes('academic writing'))
  assert.ok(text.includes('slides/PPT'))

  const nudgeCtx = ctx.registered.contexts.find(c => c.name === 'consult-advisor-stuck-nudge')
  assert.ok(nudgeCtx, '应注册连续失败动态提醒 PromptContext')
  assert.equal(nudgeCtx.text({ agent, modelSelection: { provider: 'deepseek', model: 'deepseek-flash' } }), '')

  const onEvent = ctx.registered.listeners.find(l => l.event === 'session/event').listener
  onEvent(session, { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'c1' }, isError: true } } })
  assert.equal(nudgeCtx.text({ agent, modelSelection: { provider: 'deepseek', model: 'deepseek-flash' } }), '')
  onEvent(session, { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'c2' }, isError: true } } })
  assert.ok(nudgeCtx.text({ agent, modelSelection: { provider: 'deepseek', model: 'deepseek-flash' } }).includes('failed in a row'))

  const render = () => nudgeCtx.text({ agent, modelSelection: { provider: 'deepseek', model: 'deepseek-flash' } })
  assert.equal(render(), '', '同一故障重复渲染时不重发')
  // 成功一次后清零，同类新故障可再次提醒。
  onEvent(session, { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'c3' }, isError: false } } })
  assert.equal(render(), '')
  for (const callId of ['c4', 'c5']) {
    onEvent(session, { type: 'tool/result', data: { message: { source: { kind: 'tool', callId }, isError: true } } })
  }
  assert.match(render(), /failed in a row/)
})

test('安全回归 #24：锁文件完整性、package.json 描述与发布/兼容工作流供应链门禁', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
  const lock = JSON.parse(readFileSync(resolve(root, 'package-lock.json'), 'utf8'))
  assert.match(pkg.description, /bounded conversation context/i)
  assert.doesNotMatch(pkg.description, /whole conversation/i)

  const missing = Object.entries(lock.packages ?? {})
    .filter(([key]) => key !== '')
    .filter(([, meta]) => !meta || typeof meta.resolved !== 'string' || meta.resolved === '' || typeof meta.integrity !== 'string' || meta.integrity === '')
    .map(([key]) => key)
  assert.deepEqual(missing, [], `package-lock.json 存在缺失 resolved/integrity 的条目: ${missing.join(', ')}`)

  const ciYml = readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8')
  const publishYml = readFileSync(resolve(root, '.github/workflows/publish.yml'), 'utf8')
  const compatYml = readFileSync(resolve(root, '.github/workflows/compat-check.yml'), 'utf8')
  const marketYml = readFileSync(resolve(root, '.github/workflows/market-sync.yml'), 'utf8')

  assert.match(ciYml, /package-lock\.json.*resolved.*integrity/is)
  assert.match(publishYml, /osv-scanner-action/)
  assert.match(publishYml, /needs:\s*\[pack,\s*secrets,\s*dependencies\]/)
  assert.doesNotMatch(publishYml, /secrets\.NPM_TOKEN/)
  assert.match(compatYml, /persist-credentials:\s*false/)
  assert.match(compatYml, /npm ci --ignore-scripts/)
  assert.doesNotMatch(compatYml, /npm install\b/)
  assert.match(marketYml, /persist-credentials:\s*false/)
  assert.match(marketYml, /npm ci --ignore-scripts/)
  assert.doesNotMatch(marketYml, /npm install\b/)
})

test('Cordis 0.4.1+ serial/bail 防护：agent/turn-stopping（audit 先于 finalReview）返回值恒不截断、边界恒为 undefined 且 disposer 不变', async () => {
  const ctx = fakeCtx()
  const dispose = apply(ctx, { ...ENABLED, finalReview: true })
  const entries = ctx.registered.listeners.filter(item => item.event === 'agent/turn-stopping')
  assert.equal(entries.length, 2, 'audit 与 finalReview 两个 turn-stopping 监听均应注册')
  const listeners = entries.map(item => item.listener)

  // 模拟 Cordis serial：遇到非 null/undefined（含 false）即 bail，不再执行后续监听器。
  const serialDispatch = async (payload) => {
    const results = []
    for (const fn of listeners) {
      const value = await fn(payload)
      results.push(value)
      if (value !== null && value !== undefined) return { bailed: true, results }
    }
    return { bailed: false, results }
  }

  // 1) 内部早退：空 payload / agent 无 session
  const earlyEmpty = await serialDispatch({})
  assert.equal(earlyEmpty.bailed, false)
  assert.deepEqual(earlyEmpty.results, [undefined, undefined])
  const earlyNoSession = await serialDispatch({ agent: { id: 'no-session' }, turn: 1 })
  assert.equal(earlyNoSession.bailed, false)
  assert.deepEqual(earlyNoSession.results, [undefined, undefined])

  // 2) 未触发（会话未开启 / 非试点 preset）：两个监听器仍各执行一次，返回 undefined
  const agent = makeAgent({ sessionId: 's-hardening-off', agentPreset: 'other' })
  let agentReads = 0
  const offPayload = { turn: 1, signal: new AbortController().signal }
  Object.defineProperty(offPayload, 'agent', {
    get() { agentReads += 1; return agent },
  })
  const offResult = await serialDispatch(offPayload)
  assert.equal(offResult.bailed, false)
  assert.deepEqual(offResult.results, [undefined, undefined])
  assert.equal(agentReads, 2, '前一个监听器不得截断后一个监听器')

  // 3) 正常触发（会话已开启，audit 认领后 finalReview 让位）：验证 audit 在前、finalReview 在后且均不 bail
  agent.session.header.agentPreset = 'pilot'
  await activateSession(ctx, agent)
  agentReads = 0
  const activePayload = { turn: 2, signal: new AbortController().signal }
  Object.defineProperty(activePayload, 'agent', {
    get() { agentReads += 1; return agent },
  })
  const activeResult = await serialDispatch(activePayload)
  assert.equal(activeResult.bailed, false)
  assert.deepEqual(activeResult.results, [undefined, undefined])
  assert.equal(agentReads, 2, 'audit 认领后 finalReview 仍须被 serial 调用并按 auditBlocks 自行让位')

  // 4) 异常边界：内部读取 session 抛错时不返回 false（抛出原异常或兜底 resolve undefined）
  const boomAgent = Object.defineProperty({}, 'session', {
    get() { throw new Error('injected session read failure') },
  })
  for (const fn of listeners) {
    let resolved = false
    let value
    try {
      value = await fn({ agent: boomAgent, turn: 3 })
      resolved = true
    } catch (error) {
      assert.match(String(error?.message), /injected session read failure/)
    }
    if (resolved) assert.equal(value, undefined)
  }

  // 5) disposer 清理语义：apply 返回的 disposer 精确注销这两个监听
  dispose()
  assert.equal(ctx.registered.listeners.filter(item => item.event === 'agent/turn-stopping').length, 0)
})

test('Cordis serial/bail 防护：tool-visibility 的 agent/created 监听器在早退/不可见/异常/dispose 边界恒返回 undefined', async () => {
  const cases = [
    { name: 'isEligible=false', isEligible: () => false },
    { name: 'isEligible=true', isEligible: () => true },
    { name: 'isEligible 同步抛错', isEligible: () => { throw new Error('sync eligibility failure') } },
    { name: 'isEligible 异步 reject', isEligible: async () => { throw new Error('async eligibility failure') } },
  ]
  for (const item of cases) {
    const listeners = new Map()
    const disposed = []
    const ctx = {
      tools: { include: () => () => {} },
      agents: { list: () => [] },
      on(event, fn) {
        listeners.set(event, fn)
        return () => { disposed.push(event) }
      },
      logger: { warn() {}, error() {} },
    }
    const controller = mountToolVisibility({
      ctx,
      tool: { name: 'consult_advisor' },
      isEligible: item.isEligible,
    })
    const onCreated = listeners.get('agent/created')
    assert.equal(typeof onCreated, 'function', item.name)
    const agent = makeAgent({ sessionId: 's-created' })
    assert.equal(await onCreated({ agent }), undefined, `${item.name}：正常触发返回 undefined`)
    assert.equal(await onCreated({}), undefined, `${item.name}：无 agent 早退返回 undefined`)
    assert.equal(await onCreated(undefined), undefined, `${item.name}：空 payload 早退返回 undefined`)
    controller.dispose()
    assert.ok(disposed.includes('agent/created'), 'dispose 应调用 agent/created 的 disposer')
    assert.equal(await onCreated({ agent }), undefined, `${item.name}：dispose 后 closed 早退返回 undefined`)
  }
})

test("pilotPreset 'cordis' 兼容 DSH 0.4.1 presetForSession 规范化为 'standard'，其余 preset 仍精确匹配", () => {
  const makeCtxWithPreset = recorded => ({
    get: name => (name === 'agentPresets' ? { presetForSession: () => recorded } : undefined),
  })
  const ctx = makeCtxWithPreset('standard')
  const cordisHeaderAgent = makeAgent({ sessionId: 's-cordis', agentPreset: 'cordis' })
  const standardHeaderAgent = makeAgent({ sessionId: 's-std', agentPreset: 'standard' })
  const cordisCfg = normalizeConfig({ enabled: true, provider: 'p', model: 'm', pilotPreset: 'cordis' }).config

  // presetForSession 规范化为 'standard'，会话头原始记录为 'cordis' → 命中
  assert.equal(resolvePresetId(ctx, cordisHeaderAgent), 'standard')
  assert.equal(isPilotPreset(resolvePresetId(ctx, cordisHeaderAgent), cordisCfg, cordisHeaderAgent), true)
  // 会话头原始记录为 'standard' → 不视为 'cordis' 别名命中
  assert.equal(resolvePresetId(ctx, standardHeaderAgent), 'standard')
  assert.equal(isPilotPreset(resolvePresetId(ctx, standardHeaderAgent), cordisCfg, standardHeaderAgent), false)
  // 未传 agent（无会话头佐证）时不放宽
  assert.equal(isPilotPreset('standard', cordisCfg), false)
  // 0.3 / 未规范化路径：presetForSession 直接返回 'cordis' 仍精确命中
  assert.equal(isPilotPreset(resolvePresetId(makeCtxWithPreset('cordis'), cordisHeaderAgent), cordisCfg, cordisHeaderAgent), true)

  // pilotPreset 'other' 对投影 'standard'（即使会话头为 'cordis'）仍返回 false
  const otherCfg = normalizeConfig({ enabled: true, provider: 'p', model: 'm', pilotPreset: 'other' }).config
  assert.equal(isPilotPreset(resolvePresetId(ctx, cordisHeaderAgent), otherCfg, cordisHeaderAgent), false)
  assert.equal(isPilotPreset('standard', otherCfg, cordisHeaderAgent), false)
  assert.equal(isPilotPreset('cordis', otherCfg, cordisHeaderAgent), false)
  assert.equal(isPilotPreset('other', otherCfg, cordisHeaderAgent), true)

  // 其他显式 pilotPreset 的精确匹配语义完全不变
  for (const preset of ['standard', 'ptc', 'minimal', 'chat']) {
    const { config } = normalizeConfig({ enabled: true, provider: 'p', model: 'm', pilotPreset: preset })
    assert.equal(isPilotPreset('standard', config, cordisHeaderAgent), preset === 'standard', `pilotPreset=${preset}`)
  }
  const emptyCfg = normalizeConfig({ enabled: true, provider: 'p', model: 'm', pilotPreset: '' }).config
  assert.equal(isPilotPreset(undefined, emptyCfg, standardHeaderAgent), true)
})
