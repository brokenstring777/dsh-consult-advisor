import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Config, apply, inject, name } from '../index.js'
import { isPilotPreset, normalizeConfig } from '../src/config.js'
import { advisorBrevityHint, buildAdvisorPolicy } from '../src/policy.js'

/**
 * 造一个假宿主上下文：记录注册了什么，并支持可选的 settings / commands。
 * @param {{settings?: object, commands?: boolean}} [options] 开关。
 * @returns {object} 假上下文。
 */
function fakeCtx(options = {}) {
  const registered = { tools: [], sections: [], contexts: [], listeners: [], commands: [], effects: [] }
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
  return {
    registered,
    get: serviceName => services[serviceName],
    tools: {
      register(definition, opts) {
        registered.tools.push({ definition, options: opts })
        return () => {}
      },
    },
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
      registered.listeners.push({ event, listener })
      return () => {}
    },
    logger: { info() {}, warn() {}, error() {} },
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
  routeTransport: 'cli',
}

test('插件导出名字与依赖', () => {
  assert.equal(name, 'consult-advisor')
  assert.deepEqual([...inject], ['tools', 'llm', 'userQuestions', 'systemPrompt', 'commands'])
})

test('设置表单暴露活配置字段且不含运行限额', () => {
  const json = JSON.stringify(Config.toJSON())
  for (const field of ['enabled', 'provider', 'model', 'reasoningEffort', 'strategy', 'scope', 'mainModels', 'confirmBeforeSend']) {
    assert.ok(json.includes(`"${field}"`), `缺少字段 ${field}`)
  }
  // 运行限额不进表单：它们由 profile patch 调，不走 UI 保存路径。
  assert.ok(!json.includes('maxEvents'))
})

test('关闭时不注册提示词，工具仍注册但 when 拒绝', () => {
  const ctx = fakeCtx()
  apply(ctx, { enabled: false, provider: 'p', model: 'm' })
  assert.equal(ctx.registered.sections.length, 0, '关掉后提示词整段消失')
  assert.equal(ctx.registered.tools.length, 1, '工具要注册，开关一开立刻可用')
  const { options } = ctx.registered.tools[0]
  const agent = { session: { header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } } }
  assert.equal(options.when({ agent }), false, '关闭时不可见')
})

test('启用后注册工具、提示词与 /advisor 命令', () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  assert.equal(ctx.registered.tools.length, 1)
  assert.equal(ctx.registered.sections.length, 1)
  assert.equal(ctx.registered.sections[0].name, 'consult-advisor')
  assert.equal(ctx.registered.commands.length, 1)
  assert.equal(ctx.registered.commands[0].name, 'advisor')
})

test('工具可见性：preset、原生顶层、开关三者都要满足', () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  const { definition, options } = ctx.registered.tools[0]
  assert.equal(definition.name, 'consult_advisor')
  const pilot = { session: { header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } } }
  const other = { session: { header: { agentPreset: 'other' } } }
  const sub = { session: { header: { agentPreset: 'pilot', origin: 'subagent' } } }
  assert.equal(options.when({ agent: pilot }), true)
  assert.equal(options.when({ agent: other }), false)
  assert.equal(options.when({ agent: sub }), false)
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

test('提示词说明何时咨询，且没有触发词', () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  const text = renderSectionText(ctx.registered.sections[0])
  assert.ok(text.includes('Before acting'))
  assert.ok(text.includes('When stuck'))
  assert.ok(text.includes('Before changing approach'))
  assert.ok(text.includes('believe the task is done'))
  assert.ok(!text.includes('【请顾问】'))
  assert.ok(!text.includes('trigger marker'))
  assert.ok(!text.includes('MUST call the tool'))
})

test('工具参数 schema 是可直接投影的 JSON Schema', () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  const { definition } = ctx.registered.tools[0]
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

test('设置页关掉开关后，下一步就不可见（不必重载插件）', () => {
  const enabled = { value: true }
  const agent = { session: { id: 's1', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } } }
  const ctx = fakeCtx()
  // volatile 引用的真实形态：宿主把新值写进引用，插件读的时候才取。
  apply(ctx, {
    enabled: { get: () => enabled.value },
    pilotPreset: 'pilot',
    provider: 'antigravity',
    model: 'gemini-4-hydrogen-medium',
    routeTransport: 'cli',
  })
  const when = ctx.registered.tools[0].options.when
  assert.equal(when({ agent }), true)
  assert.equal(ctx.registered.sections.length, 1, '开启时提示词在')
  enabled.value = false
  assert.equal(when({ agent }), false, '关掉后立刻拒绝')
})

test('commands 是硬依赖：声明在 inject 里，不再靠探测', () => {
  assert.ok([...inject].includes('commands'))
})

test('/advisor 的全局开关写进 settings', async () => {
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
  assert.deepEqual(writes, [['consult-advisor', { enabled: false }]])
})

test('设置写失败时 /advisor 报错', async () => {
  const ctx = fakeCtx({ settings: { async update() { throw new Error('read only') } } })
  apply(ctx, ENABLED)
  const command = ctx.registered.commands[0]
  const result = await command.handler({ agent: { session: { id: 's1' } }, rawInput: ' off' })
  assert.equal(result.kind, 'error')
})

test('提示词排在系统尾部以保护前缀缓存，并包含三项行为微调与安全策略预设', () => {
  const ctx = fakeCtx()
  apply(ctx, ENABLED)
  const section = ctx.registered.sections[0]
  const text = renderSectionText(section)
  assert.ok(section.order >= 10300, '应排在部署后缀之后，开关时不击穿前缀缓存')
  assert.ok(text.includes('Simply reading files'))
  assert.ok(text.includes('passing your own checks'))
  assert.ok(text.includes('reconcile'))
  assert.ok(buildAdvisorPolicy('security').includes('Trust boundaries'))
  assert.ok(advisorBrevityHint(768).includes('under 246 words'))
})

test('按主模型生效（scope=selected）与防自问自答（主模型=顾问模型）动态生效', () => {
  const ctx = fakeCtx()
  apply(ctx, {
    ...ENABLED,
    scope: 'selected',
    mainModels: ['deepseek/deepseek-flash', 'antigravity/gemini-4-neon'],
  })
  const when = ctx.registered.tools[0].options.when
  const section = ctx.registered.sections[0]
  const agent = { session: { id: 's1', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } } }

  // 命中主模型列表 → 可见且注入提示词
  assert.equal(when({ agent, modelSelection: { provider: 'deepseek', model: 'deepseek-flash' } }), true)
  assert.ok(renderSectionText(section, { agent, modelSelection: { provider: 'deepseek', model: 'deepseek-flash' } }).includes('consult_advisor'))

  // 未命中主模型列表 → 隐藏工具且提示词为空
  assert.equal(when({ agent, modelSelection: { provider: 'openai', model: 'gpt-5' } }), false)
  assert.equal(renderSectionText(section, { agent, modelSelection: { provider: 'openai', model: 'gpt-5' } }), '')

  // 主模型 == 顾问模型 → 防自问跳过
  const ctxAll = fakeCtx()
  apply(ctxAll, { ...ENABLED, scope: 'all' })
  const whenAll = ctxAll.registered.tools[0].options.when
  const sectionAll = ctxAll.registered.sections[0]
  assert.equal(whenAll({ agent, modelSelection: { provider: 'antigravity', model: 'gemini-4-hydrogen-medium' } }), false)
  assert.equal(renderSectionText(sectionAll, { agent, modelSelection: { provider: 'antigravity', model: 'gemini-4-hydrogen-medium' } }), '')
  assert.equal(whenAll({ agent, modelSelection: { provider: 'antigravity', model: 'gemini-4-neon' } }), true)
})

test('难题突破模式：提示词切到全场景文案，且连续工具失败 2 次后通过 PromptContext 动态提醒', () => {
  const ctx = fakeCtx()
  apply(ctx, { ...ENABLED, strategy: 'breakthrough' })
  const session = { id: 's-brk', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
  const agent = { session }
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
