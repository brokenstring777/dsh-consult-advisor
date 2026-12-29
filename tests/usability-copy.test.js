/**
 * 可用性修复回归：README/设置口径、首次启用、同模型警示、目录重试、
 * 外发确认范围、脱敏控件拆分、人话术语、预算/图片/高级预设。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import {
  collectText,
  createCordisLikeCtx,
  createReactHarness,
  findNodes,
  flush,
  loadClientModule,
} from './client-harness.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')

const BASE_SETTINGS = {
  enabled: false,
  provider: '',
  model: '',
  route: '',
  reasoningEffort: '',
  strategy: 'minimax',
  reviewEverySteps: 10,
  scope: 'all',
  mainModels: [],
  finalReview: true,
  decisionLogEnabled: true,
  confirmBeforeSend: false,
  redactBeforeSend: true,
  secretPolicy: 'mask',
  outboundImagesEnabled: true,
  maxOutboundImages: 4,
  maxOutboundImageBytes: 1048576,
  privacyTier: 'full',
}

const CATALOG_GROUPS = [
  { id: 'p', name: 'Provider P', models: [{ id: 'm', name: 'Model M' }, { id: 'model-ok', name: 'Model OK' }] },
  { id: 'q', name: 'Provider Q', models: [{ id: 'n', name: 'Model N' }] },
]

function statsFetch() {
  return async () => ({
    ok: true,
    status: 200,
    async json() {
      return {
        ok: true,
        global: {
          totalCalls: 0,
          okCalls: 0,
          failedCalls: 0,
          proactiveCalls: 0,
          totalDurationMs: 0,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          hasUsage: false,
          lastRoute: '',
          lastStatus: '',
          sessionCount: 0,
          recentTurns: { windowSize: 20, turns: 0, nudgeInjected: 0, nudgeFollowed: 0, nudgeSucceeded: 0, calls: 0 },
          auditRegistration: { active: 0, pending: 0, armed: 0, inFlight: 0, delivered: 0, closed: 0, sessions: 0 },
        },
      }
    },
  })
}

function createFormControl(initial) {
  const state = { ...initial }
  const listeners = new Set()
  const mutated = []
  return {
    state,
    mutated,
    form: {
      getSnapshot: () => ({ status: 'ready', writable: true, value: { ...state } }),
      subscribe: fn => {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
      async mutate(ops) {
        mutated.push(JSON.parse(JSON.stringify(ops)))
        for (const op of ops) {
          if (op.op === 'set' && Array.isArray(op.path) && op.path.length === 1) state[op.path[0]] = op.value
        }
        for (const fn of listeners) fn()
        return true
      },
    },
  }
}

function baseServices(ctx, registrations, control, locale = 'zh-CN') {
  ctx.provide('locale', { getSnapshot: () => ({ active: locale }), subscribe: () => () => {} })
  ctx.provide('configForms', { get: () => control.form })
  ctx.provide('slots', {
    inject: (_name, cb) => cb(),
    register: (meta, component) => {
      registrations.push({ meta, component })
      return () => {}
    },
  })
}

async function mountCapsule(initial, catalogImpl, options = {}) {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react, { fetch: options.fetch ?? statsFetch() })
  const ctx = createCordisLikeCtx()
  const registrations = []
  const control = createFormControl({ ...BASE_SETTINGS, ...initial })
  baseServices(ctx, registrations, control, options.locale || 'zh-CN')
  const modelsNamespace = { catalog: catalogImpl || (async () => ({ ok: true, value: { groups: CATALOG_GROUPS } })) }
  ctx.provide('remote', { models: modelsNamespace })
  ctx.provide('remote.models', modelsNamespace)
  mod.apply(ctx)
  const capsule = registrations.find(r => r.meta.name === 'conversation.input.right')
  assert.ok(capsule, '应注册输入栏胶囊')
  const props = {
    locked: false,
    sessionId: 'sess-usability',
    useSession: selector => selector({ subagent: null }),
    useProjection: key => {
      if (key === 'modelSelection') return options.mainProjection || null
      if (key === 'consultAdvisorSession') return options.sessionProjection || null
      return null
    },
  }
  let tree = harness.render(capsule.component, props)
  await flush()
  tree = harness.rerender()
  await flush()
  tree = harness.rerender()
  return {
    harness,
    ctx,
    control,
    registrations,
    get tree() { return tree },
    set tree(next) { tree = next },
    close() {
      harness.unmount()
      ctx.dispose()
    },
  }
}

async function settle(surface, times = 2) {
  for (let i = 0; i < times; i += 1) {
    await flush()
    surface.tree = surface.harness.rerender()
  }
  return surface.tree
}

test('可用性文档：README 口径统一、版本更新、依赖事实修正，链接文档不留旧冲突', () => {
  const zh = fs.readFileSync(path.join(ROOT, 'README.zh.md'), 'utf8')
  const en = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')
  const roadmap = fs.readFileSync(path.join(ROOT, 'docs/ROADMAP.zh.md'), 'utf8')
  const design = fs.readFileSync(path.join(ROOT, 'docs/DESIGN.zh.md'), 'utf8')
  assert.match(zh, /## 三条入口：本对话自决（无全局默认顾问）/)
  assert.match(zh, /每个新对话默认关闭、不自动开启，仅记住上次模型\/策略\/思考深度作新对话预填；在本对话开启时单条原子锁定模型\/策略\/思考深度，重启后不漂移/)
  assert.match(zh, /两个面板都按当前对话读取真实生效态，并直接下发会话级 `\/advisor` 命令控制顾问开关、模型、协作模式、思考深度与收尾复核/)
  assert.match(zh, /共 8 个旧全局键已在 DSH Go 原生表单隐藏/)
  assert.match(zh, /O1 会诊静默门与严重度过滤/)
  assert.match(zh, /O8 纯文本长答终审/)
  assert.doesNotMatch(zh, /Reasoning effort` 仍是全局非触发配置|点击只提示到桌面端|选模型动作不再写全局配置/)
  assert.doesNotMatch(zh, /\| `auditDepth` \/ `auditTemplate` \/ `auditTimeoutMs`/)
  assert.match(zh, /旧键 `auditDepth` \/ `auditTemplate` 已移除并静默忽略/)
  assert.match(zh, /选择模型只保存本对话配置，不自动开启/)
  assert.match(zh, /界面与文档不宣称“无上限”/)
  assert.match(zh, /`confirmBeforeSend` 代码默认与安装补丁均为 `false`/)
  assert.match(zh, /显式独立复核（`\/advisor audit`）无论开关如何始终强制确认/)
  assert.match(zh, /多批分段审阅已移除/)
  assert.doesNotMatch(zh, /可行的多批工具计划|与多批计划仍强制确认|多批计划强制确认/)
  assert.match(zh, /状态：0\.15\.6（/)
  assert.match(zh, /只声明在 `peerDependencies`[\s\S]*不在 `dependencies`[\s\S]*没有 `dependencies` 字段/)
  assert.match(zh, /\*\*卡住提醒\*\*[\s\S]*\*\*跟随（提醒后调用顾问）\*\*[\s\S]*\*\*误报\*\*[\s\S]*未跟随不等于误报/)
  assert.doesNotMatch(zh, /永远同步|同一份活配置|状态：0\.12\.1|这些都还没暴露/)
  assert.match(en, /same route as the main model is skipped and shows an immediate warning/i)
  assert.match(en, /`confirmBeforeSend` defaults to `false` in both code and the install patch/)
  assert.match(en, /Explicit audit \(`\/advisor audit`\) always requires confirmation regardless of the switch/)
  assert.match(en, /Multi-batch chunked review has been removed/)
  assert.doesNotMatch(en, /feasible multi-batch plans always require confirmation|multi-batch plan always requires/)
  assert.doesNotMatch(roadmap, /三条入口（设置页 \/ 模型菜单 \/ `\/advisor`）写同一份活配置/)
  assert.match(roadmap, /当前 npm `latest` 为 `0\.15\.6`/)
  assert.doesNotMatch(design, /这些都还没暴露到设置页/)
  assert.match(design, /删除了全局硬刹车/)
  assert.match(zh, /finalReview.*本对话开关.*默认关闭/s)
  assert.match(zh, /fallbackRoute.*已删除/s)
  assert.match(zh, /设置页.*四项全局高级配置/)
})

test('中英文文案词典键对齐且非空', () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const zh = Object.keys(mod.__text.zh).sort()
  const en = Object.keys(mod.__text.en).sort()
  assert.deepEqual(zh, en)
  assert.ok(zh.length >= 90, `精简后的有效词条应保持在实际使用规模（当前 ${zh.length}）`)
  for (const key of zh) {
    assert.equal(typeof mod.__text.zh[key], 'string', `zh.${key}`)
    assert.equal(typeof mod.__text.en[key], 'string', `en.${key}`)
    assert.ok(mod.__text.zh[key].length > 0, `zh.${key} 不得为空`)
    assert.ok(mod.__text.en[key].length > 0, `en.${key} 不得为空`)
  }
})

test('i18n 双向守卫：i18n.js 每个键都被引用，且所有前端引用都在 zh/en 词典中', () => {
  const i18nPath = path.join(ROOT, 'client-src/i18n.js')
  const i18nSource = fs.readFileSync(i18nPath, 'utf8')
  const zhStart = i18nSource.indexOf('zh: {')
  const enStart = i18nSource.indexOf('  en: {')
  assert.ok(zhStart >= 0 && enStart > zhStart, '应能定位 zh/en 词典块')
  const keysOf = block => [...block.matchAll(/^    ([A-Za-z0-9_]+):/gm)].map(match => match[1])
  const zhKeys = keysOf(i18nSource.slice(zhStart, enStart))
  const enKeys = keysOf(i18nSource.slice(enStart))
  assert.ok(zhKeys.length >= 90, '应能解析出精简后的 zh 词条键')
  assert.deepEqual(enKeys, zhKeys, '中英文词典键必须 1:1 对齐')
  const sourceDir = path.join(ROOT, 'client-src')
  const sources = fs.readdirSync(sourceDir)
    .filter(name => name.endsWith('.js') && name !== 'i18n.js')
    .map(name => fs.readFileSync(path.join(sourceDir, name), 'utf8'))
  assert.ok(sources.length >= 7, '应读取到全部其余 client-src 模块')
  const referenced = new Set()
  for (const source of sources) {
    for (const match of source.matchAll(/\b(?:t|lang)\s*\??\.\s*([A-Za-z_][A-Za-z0-9_]*)/g)) referenced.add(match[1])
    for (const match of source.matchAll(/\b(?:t|lang)\s*\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\]/g)) referenced.add(match[1])
    for (const match of source.matchAll(/\bTEXT\s*\[[^\]]*\]\s*\.\s*([A-Za-z_][A-Za-z0-9_]*)/g)) referenced.add(match[1])
  }
  // 正向：词典里的每个键都必须被前端实际引用，防止死词条再次堆积。
  const dead = zhKeys.filter(key => !referenced.has(key))
  assert.deepEqual(dead, [], `以下词条已无前端引用，应删除或接入界面：${dead.join(', ')}`)
  // 反向：前端引用的每个键都必须同时存在于 zh 与 en，防止再误删在用词条。
  const missingZh = [...referenced].filter(key => !zhKeys.includes(key))
  const missingEn = [...referenced].filter(key => !enKeys.includes(key))
  assert.deepEqual(missingZh, [], `以下前端引用缺少 zh 词条：${missingZh.join(', ')}`)
  assert.deepEqual(missingEn, [], `以下前端引用缺少 en 词条：${missingEn.join(', ')}`)
  assert.ok(referenced.has('capsuleLabel'), '反向扫描必须识别跨行 TEXT[...].capsuleLabel 引用')
})

test('顾问设置页仅恢复四项高级配置，胶囊保持独立无跳设置页按钮', async () => {
  const s = await mountCapsule({ enabled: true, provider: 'p', model: 'm', strategy: 'proactive', finalReview: true, fallbackRoute: 'p/m' })
  try {
    const section = s.registrations.find(r => r.meta.name === 'settings.section' && r.meta.id === 'consult-advisor')
    assert.ok(section, 'settings.section 应已重新注册')
    assert.equal(section.meta.label(), '顾问')
    assert.equal(s.registrations.filter(r => r.meta.name === 'settings.section').length, 1)
    const inputRight = s.registrations.find(r => r.meta.name === 'conversation.input.right' && r.meta.id === 'consult-advisor')
    assert.ok(inputRight, 'conversation.input.right 应已注册')
    assert.equal(typeof inputRight.meta.label, 'function')
    assert.equal(inputRight.meta.label(), '顾问', '输入框胶囊插槽标签不得为 undefined')
    const trigger = findNodes(s.tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    trigger.props.onClick()
    s.tree = s.harness.rerender()
    const pop = findNodes(s.tree, n => n.props?.['data-pane'] !== undefined && n.props?.className?.includes?.('ca-pop'))[0]
    assert.ok(pop, '胶囊单页仍可用')
    assert.equal(findNodes(pop, n => n.props?.['data-action'] === 'open-settings').length, 0, '胶囊不再提供跳转设置页按钮')
    assert.equal(findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'pick-advisor').length, 1, '保留选模型')
    assert.equal(findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'toggle-enabled').length, 1, '保留开关')
    assert.equal(findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'pick-strategy').length, 1, '保留协作模式入口')
    findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'pick-strategy')[0].props.onClick()
    s.tree = s.harness.rerender()
    const strategyPop = findNodes(s.tree, n => n.props?.['data-pane'] === 'strategy')[0]
    assert.equal(findNodes(strategyPop, n => n.type === 'button' && n.props?.['data-strategy']).length, 3, '协作模式子页保留三策略')
  } finally { s.close() }
})

test('胶囊单页默认态：预填记住的模型/策略但默认关闭（不继承 enabled），无全局 Tab/inherit', async () => {
  const s = await mountCapsule(
    { enabled: true, provider: 'p', model: 'm', strategy: 'proactive', reasoningEffort: 'high', finalReview: true, fallbackRoute: 'p/m' },
    null,
    { sessionProjection: { enabled: null, strategy: null, provider: null, model: null, reasoningEffort: null, rev: 0 } },
  )
  try {
    const trigger = findNodes(s.tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    assert.equal(trigger.props['data-state'], 'off', '记住只做预填，绝不自动开启')
    assert.equal(trigger.props['data-dot-state'], 'off', '关闭态为灰点')
    assert.equal(trigger.props['data-strategy'], 'proactive', '新对话预填上次协作模式')
    assert.equal(collectText(trigger).join('').trim(), '', '纯图标胶囊不显示模型名或文字')
    assert.match(trigger.props.title, /Model M/, 'tooltip 含预填顾问模型')
    assert.match(trigger.props.title, /定时巡检/, 'tooltip 含协作模式')
    assert.match(trigger.props.title, /思考深度：(high|High)/, 'tooltip 含思考深度')
    trigger.props.onClick()
    s.tree = s.harness.rerender()
    const pop = findNodes(s.tree, n => n.props?.['data-pane'] !== undefined && n.props?.className?.includes?.('ca-pop'))[0]
    const text = collectText(pop).join(' ')
    assert.match(text, /Model M/)
    assert.match(text, /High|high/)
    assert.match(text, /巡检/)
    assert.ok(!text.includes('全局'))
    assert.ok(!text.includes('inherit'))
    assert.equal(findNodes(pop, n => n.props?.['data-tab-panel']).length, 0)
    assert.equal(findNodes(pop, n => n.type === 'button' && n.props?.['data-action'] === 'pick-strategy').length, 1)
    assert.equal(findNodes(pop, n => n.props?.['data-hint'] === 'need-model').length, 0, '已预填模型时不提示先选模型')
  } finally { s.close() }
})

test('胶囊单页已配置态：异构模型开启为 on 绿点；开关/策略文案无全局继承误导', async () => {
  const s = await mountCapsule(
    { enabled: false, provider: 'p', model: 'm', strategy: 'proactive' },
    null,
    {
      mainProjection: { next: { provider: 'q', model: 'n' } },
      sessionProjection: { enabled: true, strategy: 'minimax', provider: 'p', model: 'm', rev: 2 },
    },
  )
  try {
    const trigger = findNodes(s.tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    assert.equal(trigger.props['data-state'], 'on', '全局 enabled=false 不拦截本对话显式开启，异构模型为正常 on')
    assert.equal(trigger.props['data-dot-state'], 'on', '异构模型开启态为绿点')
    assert.equal(trigger.props['data-same-model'], 'false', '异构模型不得误标同模型')
    assert.equal(trigger.props['data-strategy'], 'minimax')
    assert.equal(collectText(trigger).join('').trim(), '', '纯图标胶囊不显示文字')
    assert.match(trigger.props.title, /Model M/)
    assert.match(trigger.props.title, /已开启/)
    assert.match(trigger.props.title, /节点把关/)
    assert.match(trigger.props.title, /思考深度：默认/)
    trigger.props.onClick()
    s.tree = s.harness.rerender()
    const pop = findNodes(s.tree, n => n.props?.['data-pane'] !== undefined && n.props?.className?.includes?.('ca-pop'))[0]
    assert.equal(findNodes(pop, n => n.props?.['data-same-model-warning'] === 'true').length, 0, '异构模型不显示同模型警示')
    const text = collectText(pop).join(' ')
    assert.ok(!text.includes('全局'))
    assert.ok(!text.includes('继承'))
  } finally { s.close() }
})

test('胶囊单页已配置态：同主模型开启时外层 warn 告警 + 弹窗即时警示（中英文）', async () => {
  const s = await mountCapsule(
    { enabled: false, provider: 'p', model: 'm', strategy: 'proactive' },
    null,
    {
      mainProjection: { next: { provider: 'p', model: 'm' } },
      sessionProjection: { enabled: true, strategy: 'minimax', provider: 'p', model: 'm', rev: 2 },
    },
  )
  try {
    const trigger = findNodes(s.tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    assert.equal(trigger.props['data-state'], 'warn', '同主模型开启时外层切到告警态')
    assert.equal(trigger.props['data-dot-state'], 'warn', '同主模型开启时外层圆点切到告警色')
    assert.equal(trigger.props['data-same-model'], 'true', '同主模型必须标记 data-same-model=true')
    assert.equal(trigger.props['data-strategy'], 'minimax')
    assert.equal(collectText(trigger).join('').trim(), '', '纯图标胶囊不显示文字')
    assert.match(trigger.props.title, /与主模型相同，已跳过，请更换顾问模型/)
    assert.match(trigger.props['aria-label'], /与主模型相同，已跳过，请更换顾问模型/)
    assert.match(trigger.props.title, /Model M/)
    assert.match(trigger.props.title, /节点把关/)
    assert.match(trigger.props.title, /思考深度：默认/)
    trigger.props.onClick()
    s.tree = s.harness.rerender()
    const pop = findNodes(s.tree, n => n.props?.['data-pane'] !== undefined && n.props?.className?.includes?.('ca-pop'))[0]
    const warn = findNodes(pop, n => n.props?.['data-same-model-warning'] === 'true')[0]
    assert.ok(warn, '与主模型同路由时显示即时警示')
    assert.match(collectText(warn).join(' '), /同一路由|自动跳过/)
    const text = collectText(pop).join(' ')
    assert.ok(!text.includes('全局'))
    assert.ok(!text.includes('继承'))
  } finally { s.close() }
})

test('胶囊同主模型英文提示：外层 title / aria-label 与外层状态同步告警', async () => {
  const s = await mountCapsule(
    { enabled: false, provider: 'p', model: 'm', strategy: 'proactive' },
    null,
    {
      locale: 'en-US',
      mainProjection: { next: { provider: 'p', model: 'm' } },
      sessionProjection: { enabled: true, strategy: 'minimax', provider: 'p', model: 'm', rev: 2 },
    },
  )
  try {
    const trigger = findNodes(s.tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
    assert.equal(trigger.props['data-state'], 'warn')
    assert.equal(trigger.props['data-dot-state'], 'warn')
    assert.match(trigger.props.title, /Same as main model — skipped; choose another advisor model/)
    assert.match(trigger.props['aria-label'], /Same as main model — skipped; choose another advisor model/)
  } finally { s.close() }
})


function loadCatalogFunctions(fetchImpl, tDict) {
  const file = path.resolve(HERE, '..', 'client-src', 'catalog.js')
  const code = fs.readFileSync(file, 'utf8')
  const context = vm.createContext({
    fetch: fetchImpl,
    window: { location: { origin: 'http://localhost:8080' } },
    t: tDict,
    console,
  })
  return vm.runInContext(code + '\n;({ postProbe, formatProbeFailureText })', context)
}

test('P2-6：postProbe 404 透传 session_not_found 结构化字段并渲染对应文案；空体/非 JSON 回落 no_endpoint', async () => {
  const zhT = {
    probeErrNoEndpoint: '当前环境未挂载测活接口，可在对话运行 /advisor test',
    probeErrSessionNotFound: '当前会话不存在或已关闭，请刷新后重试',
  }
  const enT = {
    probeErrNoEndpoint: 'Probe endpoint unavailable here; run /advisor test in chat',
    probeErrSessionNotFound: 'This chat session was not found or has closed. Refresh and try again.',
  }

  // 1) 直接单测 postProbe 返回对象与 formatProbeFailureText 映射。
  const json404 = payload => ({
    status: 404,
    ok: false,
    json: async () => payload,
  })
  const emptyBody404 = () => ({
    status: 404,
    ok: false,
    json: async () => { throw new SyntaxError('Unexpected end of JSON input') },
  })

  const sessionMissingFetch = async () => json404({ ok: false, status: 'not_found', reason: 'session_not_found' })
  const zhFns = loadCatalogFunctions(sessionMissingFetch, zhT)
  const zhDirect = JSON.parse(JSON.stringify(await zhFns.postProbe('sess-1', {})))
  assert.deepEqual(zhDirect, { ok: false, status: 'not_found', reason: 'session_not_found', httpStatus: 404 })
  assert.equal(zhFns.formatProbeFailureText(zhT, zhDirect), zhT.probeErrSessionNotFound)
  assert.notEqual(zhFns.formatProbeFailureText(zhT, zhDirect), zhT.probeErrNoEndpoint)

  const enFns = loadCatalogFunctions(sessionMissingFetch, enT)
  const enDirect = JSON.parse(JSON.stringify(await enFns.postProbe('sess-1', {})))
  assert.deepEqual(enDirect, { ok: false, status: 'not_found', reason: 'session_not_found', httpStatus: 404 })
  assert.equal(enFns.formatProbeFailureText(enT, enDirect), enT.probeErrSessionNotFound)

  const fallbackBodies = [
    { body: undefined, empty: true },
    { body: 'not json text', nonJson: true },
    { body: null },
    { body: ['array'] },
    { body: {} },
    { body: { ok: false } },
    { body: { ok: false, status: '' } },
    { body: { ok: false, status: 404 } },
  ]
  for (const item of fallbackBodies) {
    const fetchImpl = async () => {
      if (item.empty) return emptyBody404()
      if (item.nonJson) return { status: 404, ok: false, json: async () => item.body }
      return json404(item.body)
    }
    const fns = loadCatalogFunctions(fetchImpl, zhT)
    const res = JSON.parse(JSON.stringify(await fns.postProbe('sess-1', {})))
    assert.deepEqual(res, { ok: false, status: 'no_endpoint', reason: 'not_found' }, '输入 ' + JSON.stringify(item) + ' 应回落 no_endpoint')
    assert.equal(fns.formatProbeFailureText(zhT, res), zhT.probeErrNoEndpoint)
  }

  // 2) 端到端 UI 守卫：点击桌面胶囊「测活」按钮，验证 client.js 内 zh / en i18n 与渲染。
  const projection = { enabled: true, provider: 'p', model: 'm', reasoningEffort: 'high', strategy: 'breakthrough', rev: 1 }
  for (const [locale, fetchImpl, expectedText, forbiddenText] of [
    [
      'zh-CN',
      async () => json404({ ok: false, status: 'not_found', reason: 'session_not_found' }),
      '当前会话不存在或已关闭，请刷新后重试',
      '当前环境未挂载测活接口，可在对话运行 /advisor test',
    ],
    [
      'en-US',
      async () => json404({ ok: false, status: 'not_found', reason: 'session_not_found' }),
      'This chat session was not found or has closed. Refresh and try again.',
      'Probe endpoint unavailable here; run /advisor test in chat',
    ],
    [
      'zh-CN',
      async () => emptyBody404(),
      '当前环境未挂载测活接口，可在对话运行 /advisor test',
      '当前会话不存在或已关闭，请刷新后重试',
    ],
  ]) {
    const uiFetch = async (url, init) => {
      if (String(url).includes('/stats')) return statsFetch()(url, init)
      return fetchImpl(url, init)
    }
    const surface = await mountCapsule({}, null, { fetch: uiFetch, locale, sessionProjection: projection })
    try {
      const trigger = findNodes(surface.tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
      assert.ok(trigger, '胶囊触发器存在')
      trigger.props.onClick()
      await settle(surface, 3)
      const probeButton = findNodes(surface.tree, n => n.type === 'button' && n.props?.['data-action'] === 'test-advisor')[0]
      assert.ok(probeButton, '测活按钮存在')
      probeButton.props.onClick()
      await settle(surface, 8)
      const statusNode = findNodes(surface.tree, n => n.props?.['data-probe-status'] !== undefined)[0]
      assert.ok(statusNode, '测活失败必须渲染状态行')
      assert.equal(statusNode.props['data-probe-status'], 'error')
      const rendered = collectText(statusNode).join('')
      assert.equal(rendered, expectedText, locale + ' 测活文案不匹配，实际：' + rendered)
      assert.ok(!rendered.includes(forbiddenText))
    } finally {
      surface.close()
    }
  }
})
