/**
 * 可用性修复回归：README/设置口径、首次启用、同模型警示、目录重试、
 * 外发确认范围、脱敏控件拆分、人话术语、预算/图片/高级预设。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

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

function baseServices(ctx, registrations, control) {
  ctx.provide('locale', { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', { get: () => control.form })
  ctx.provide('slots', {
    inject: (_name, cb) => cb(),
    register: (meta, component) => {
      registrations.push({ meta, component })
      return () => {}
    },
  })
}

async function mountSettings(initial, catalogImpl, locale = 'zh-CN') {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react, { fetch: statsFetch() })
  const ctx = createCordisLikeCtx()
  const registrations = []
  const control = createFormControl({ ...BASE_SETTINGS, ...initial })
  baseServices(ctx, registrations, control)
  ctx.provide('locale', { getSnapshot: () => ({ active: locale }), subscribe: () => () => {} })
  const modelsNamespace = { catalog: catalogImpl || (async () => ({ ok: true, value: { groups: CATALOG_GROUPS } })) }
  ctx.provide('remote', { models: modelsNamespace })
  ctx.provide('remote.models', modelsNamespace)
  mod.apply(ctx)
  const section = registrations.find(r => r.meta.name === 'settings.section')
  assert.ok(section, '应注册设置页')
  let tree = harness.render(section.component, {})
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

async function mountCapsule(initial, catalogImpl, options = {}) {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react, { fetch: statsFetch() })
  const ctx = createCordisLikeCtx()
  const registrations = []
  const control = createFormControl({ ...BASE_SETTINGS, ...initial })
  baseServices(ctx, registrations, control)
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
  assert.match(zh, /## 三条入口：全局默认与本对话覆盖/)
  assert.match(zh, /逐字段优先级为 \*\*本对话覆盖 > 全局默认\*\*/)
  assert.match(zh, /显式独立复核（`\/advisor audit`）与可行的多批工具计划始终强制确认/)
  assert.match(zh, /状态：0\.13\.0（当前版本/)
  assert.match(zh, /只声明在 `peerDependencies`[\s\S]*不在 `dependencies`[\s\S]*没有 `dependencies` 字段/)
  assert.match(zh, /\*\*卡住提醒\*\*[\s\S]*\*\*跟随（提醒后调用顾问）\*\*[\s\S]*\*\*误报\*\*[\s\S]*未跟随不等于误报/)
  assert.doesNotMatch(zh, /永远同步|同一份活配置|状态：0\.12\.1|这些都还没暴露/)
  assert.match(en, /same route as the main model is skipped and shows an immediate warning/i)
  assert.match(en, /Fresh installs use the patch default `confirmBeforeSend=false`/)
  assert.match(en, /Explicit audit and feasible multi-batch plans always require confirmation/)
  assert.doesNotMatch(roadmap, /三条入口（设置页 \/ 模型菜单 \/ `\/advisor`）写同一份活配置/)
  assert.match(roadmap, /当前 npm `latest` 为 `0\.13\.0`/)
  assert.doesNotMatch(design, /这些都还没暴露到设置页/)
  assert.match(design, /`auditPolicy`.*与 `auditFamilyPolicy`.*已在设置页默认折叠的「高级选项 → 独立复核」中提供/)
})

test('中英文文案词典键对齐且非空', () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react)
  const zh = Object.keys(mod.__text.zh).sort()
  const en = Object.keys(mod.__text.en).sort()
  assert.deepEqual(zh, en)
  assert.ok(zh.length >= 315)
  for (const key of zh) {
    assert.equal(typeof mod.__text.zh[key], 'string', `zh.${key}`)
    assert.equal(typeof mod.__text.en[key], 'string', `en.${key}`)
    assert.ok(mod.__text.zh[key].length > 0, `zh.${key} 不得为空`)
    assert.ok(mod.__text.en[key].length > 0, `en.${key} 不得为空`)
  }
})

test('首次启用：未选模型明示先选模型，开关不假装开启；静默外发说明在启用决策点', async () => {
  const s = await mountSettings({ enabled: false, confirmBeforeSend: false })
  try {
    const hero = findNodes(s.tree, n => n.props?.className === 'ca-heroCard')[0]
    const heroText = collectText(hero).join(' ')
    assert.match(heroText, /先选择顾问模型，再开启/)
    assert.match(heroText, /尚未选择顾问模型。请先点下方「选择模型」/)
    assert.match(heroText, /当前为静默外发/)
    assert.match(heroText, /显式独立复核与可行的多批计划仍强制确认/)
    const mode = findNodes(hero, n => n.props?.['data-enable-send-mode'] !== undefined)[0]
    assert.equal(mode.props['data-enable-send-mode'], 'silent')
    const toggle = findNodes(hero, n => n.type === 'button' && n.props?.role === 'switch')[0]
    assert.equal(toggle.props['aria-checked'], false)
    toggle.props.onClick()
    await settle(s)
    assert.equal(s.control.state.enabled, false, '未选模型时不能把开关写成开启')
    assert.equal(s.control.mutated.length, 0)
    assert.ok(findNodes(s.tree, n => n.props?.['data-picker'] === 'advisor').length === 1, '点击后应展开模型选择器')
  } finally {
    s.close()
  }

  const confirm = await mountSettings({ enabled: false, confirmBeforeSend: true })
  try {
    const notice = findNodes(confirm.tree, n => n.props?.['data-enable-send-mode'] !== undefined)[0]
    assert.equal(notice.props['data-enable-send-mode'], 'confirm')
    assert.match(collectText(notice).join(' '), /外发前确认已开启/)
    assert.match(collectText(notice).join(' '), /多批计划仍强制确认/)
  } finally {
    confirm.close()
  }
})

test('同模型路由：设置页对本对话主模型清单即时警示；胶囊按当前主模型 warn 且模型项标注', async () => {
  const s = await mountSettings({ enabled: true, provider: 'p', model: 'm', route: 'p/m', scope: 'selected', mainModels: ['p/m'] })
  try {
    const warn = findNodes(s.tree, n => n.props?.['data-same-model-warning'] === 'true')[0]
    assert.ok(warn, '顾问在指定主模型清单内时必须即时警示')
    assert.match(collectText(warn).join(' '), /当前顾问模型也在「仅指定主模型」清单中/)
    assert.match(collectText(warn).join(' '), /会自动跳过、不调用顾问/)
  } finally {
    s.close()
  }

  const different = await mountSettings({ enabled: true, provider: 'p', model: 'm', route: 'p/m', scope: 'selected', mainModels: ['q/n'] })
  try {
    assert.equal(findNodes(different.tree, n => n.props?.['data-same-model-warning'] === 'true').length, 0)
  } finally {
    different.close()
  }

  const capsule = await mountCapsule(
    { enabled: true, provider: 'p', model: 'm', route: 'p/m', confirmBeforeSend: true },
    null,
    { mainProjection: { next: { provider: 'p', model: 'm' }, lastUsed: { provider: 'q', model: 'n' } } },
  )
  try {
    findNodes(capsule.tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0].props.onClick()
    await settle(capsule)
    const warn = findNodes(capsule.tree, n => n.props?.['data-same-model-warning'] === 'true')[0]
    assert.ok(warn, '当前主模型与生效顾问路由相同时必须在默认打开的本对话页即时警示')
    assert.match(collectText(warn).join(' '), /同一路由（p\/m）/)
    assert.match(collectText(warn).join(' '), /自动跳过、不调用顾问/)
    // 决策 6A：外发提示与默认模型卡位于「全局默认」Tab。
    findNodes(capsule.tree, n => n.type === 'button' && n.props?.['data-capsule-tab'] === 'global')[0].props.onClick()
    capsule.tree = capsule.harness.rerender()
    const mode = findNodes(capsule.tree, n => n.props?.['data-capsule-send-mode'] !== undefined)[0]
    assert.equal(mode.props['data-capsule-send-mode'], 'confirm')
    assert.match(collectText(mode).join(' '), /多批计划仍强制确认/)
    findNodes(capsule.tree, n => n.type === 'button' && n.props?.['data-action'] === 'capsule-pick-model')[0].props.onClick()
    capsule.tree = capsule.harness.rerender()
    const warnItem = findNodes(capsule.tree, n => n.props?.className === 'ca-menuItem' && n.props?.['data-selected'] === 'true')[0]
    assert.ok(warnItem, '当前顾问模型应在列表中')
    assert.match(collectText(warnItem).join(' '), /与主模型相同，会被跳过/)
  } finally {
    capsule.close()
  }

  const distinct = await mountCapsule(
    { enabled: true, provider: 'p', model: 'm', route: 'p/m' },
    null,
    { mainProjection: { next: null, lastUsed: { provider: 'q', model: 'n' } } },
  )
  try {
    findNodes(distinct.tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0].props.onClick()
    await settle(distinct)
    assert.equal(findNodes(distinct.tree, n => n.props?.['data-same-model-warning'] === 'true').length, 0)
    assert.equal(findNodes(distinct.tree, n => n.props?.className === 'ca-menuWarnTag').length, 0)
  } finally {
    distinct.close()
  }
})

test('选模失败给出下一步并可重试：设置页从失败恢复，空目录给出配置说明', async () => {
  let calls = 0
  const s = await mountSettings({ enabled: false }, async () => {
    calls += 1
    if (calls === 1) return { ok: false, error: { code: 'INTERNAL', message: 'boom' } }
    return { ok: true, value: { groups: CATALOG_GROUPS } }
  })
  try {
    findNodes(s.tree, n => n.type === 'button' && n.props?.['data-action'] === 'pick-advisor')[0].props.onClick()
    s.tree = s.harness.rerender()
    let text = collectText(s.tree).join(' ')
    assert.match(text, /读取模型目录失败。/)
    assert.match(text, /下一步：检查模型提供方的配置与连接后重试/)
    const retry = findNodes(s.tree, n => n.type === 'button' && n.props?.['data-action'] === 'catalog-retry')[0]
    assert.ok(retry, '读取失败必须给出可点击的重试')
    assert.equal(collectText(retry).join(' '), '重新加载模型目录')
    retry.props.onClick()
    await settle(s, 3)
    assert.ok(calls >= 2, '重试必须重新调用既有目录读取')
    text = collectText(s.tree).join(' ')
    assert.match(text, /Model OK/, '重试成功后应显示可用模型')
    assert.doesNotMatch(text, /读取模型目录失败。/)
  } finally {
    s.close()
  }

  const empty = await mountSettings({ enabled: false }, async () => ({ ok: true, value: { groups: [] } }))
  try {
    findNodes(empty.tree, n => n.type === 'button' && n.props?.['data-action'] === 'pick-advisor')[0].props.onClick()
    empty.tree = empty.harness.rerender()
    const text = collectText(empty.tree).join(' ')
    assert.match(text, /没有可用的模型目录。/)
    assert.match(text, /下一步：请先在宿主或对应模型插件中配置并启用至少一个模型提供方，然后重试。/)
    assert.ok(findNodes(empty.tree, n => n.props?.['data-action'] === 'catalog-retry').length >= 1)
  } finally {
    empty.close()
  }
})

test('胶囊首次启用提示、静默外发提示与目录重试串联生效', async () => {
  let calls = 0
  const c = await mountCapsule({ enabled: false, provider: '', model: '', confirmBeforeSend: false }, async () => {
    calls += 1
    if (calls <= 2) return { ok: false, error: { code: 'INTERNAL', message: 'boom' } }
    return { ok: true, value: { groups: CATALOG_GROUPS } }
  })
  try {
    findNodes(c.tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0].props.onClick()
    await settle(c, 3)
    const mode = findNodes(c.tree, n => n.props?.['data-capsule-send-mode'] !== undefined)[0]
    assert.equal(mode.props['data-capsule-send-mode'], 'silent')
    assert.match(collectText(mode).join(' '), /当前为静默外发/)
    assert.match(collectText(mode).join(' '), /多批计划仍强制确认/)
    const headerSwitch = findNodes(c.tree, n => n.type === 'button' && n.props?.role === 'switch' && n.props?.['aria-label'] === '开启顾问')[0]
    assert.ok(headerSwitch)
    headerSwitch.props.onClick()
    c.tree = c.harness.rerender()
    assert.equal(c.control.state.enabled, false, '未选模型时点击开启只能进入选模，不得写 enabled')
    const hint = findNodes(c.tree, n => n.props?.['data-need-model-hint'] === 'true')[0]
    assert.ok(hint, '进入选模时必须明示先选模型')
    assert.match(collectText(hint).join(' '), /请先选择一个顾问模型；选好后会自动开启顾问/)
    let text = collectText(c.tree).join(' ')
    assert.match(text, /读取模型目录失败。/)
    const retry = findNodes(c.tree, n => n.type === 'button' && n.props?.['data-action'] === 'catalog-retry')[0]
    assert.ok(retry)
    retry.props.onClick()
    await settle(c, 4)
    assert.ok(calls >= 3, '胶囊重试必须重新读取目录')
    text = collectText(c.tree).join(' ')
    assert.match(text, /Model OK/)
    assert.doesNotMatch(text, /读取模型目录失败。/)
  } finally {
    c.close()
  }
})

test('脱敏与凭据策略拆成独立控件；图片开关有明确状态；预算与高级预设语义清楚', async () => {
  const s = await mountSettings({ enabled: true, provider: 'p', model: 'm', route: 'p/m', confirmBeforeSend: true })
  try {
    const redaction = findNodes(s.tree, n => n.props?.['data-setting-group'] === 'redaction')[0]
    const secrets = findNodes(s.tree, n => n.props?.['data-setting-group'] === 'secret-policy')[0]
    assert.ok(redaction && secrets && redaction !== secrets, '两项设置必须是独立分组')
    assert.equal(findNodes(redaction, n => n.props?.['data-secret-policy'] !== undefined).length, 0, '脱敏开关组内不得混入凭据策略')
    assert.equal(findNodes(secrets, n => n.props?.['data-redact'] !== undefined).length, 0, '凭据策略组内不得混入脱敏开关')
    const redactSwitch = findNodes(redaction, n => n.props?.['data-redact'] === 'true')[0]
    assert.equal(redactSwitch.type, 'button')
    assert.equal(redactSwitch.props.role, 'switch')
    assert.equal(redactSwitch.props['aria-checked'], true)
    assert.equal(findNodes(secrets, n => n.props?.['data-secret-policy'] !== undefined).length, 2)
    redactSwitch.props.onClick()
    await settle(s)
    assert.equal(s.control.state.redactBeforeSend, false)
    assert.equal(s.control.state.secretPolicy, 'mask', '关闭脱敏不应改变凭据策略')
    const block = findNodes(s.tree, n => n.props?.['data-secret-policy'] === 'block')[0]
    block.props.onClick()
    await settle(s)
    assert.equal(s.control.state.secretPolicy, 'block')
    assert.equal(s.control.state.redactBeforeSend, false, '选择凭据策略不应改变脱敏开关')

    let imageSwitch = findNodes(s.tree, n => n.props?.['data-outbound-images'] === 'true')[0]
    assert.equal(imageSwitch.type, 'button')
    assert.equal(imageSwitch.props.role, 'switch')
    assert.equal(imageSwitch.props['aria-checked'], true)
    assert.match(collectText(findNodes(s.tree, n => n.props?.['data-outbound-images-state'] === 'true')[0]).join(' '), /允许外发/)
    imageSwitch.props.onClick()
    await settle(s)
    assert.equal(s.control.state.outboundImagesEnabled, false)
    imageSwitch = findNodes(s.tree, n => n.props?.['data-outbound-images'] === 'true')[0]
    assert.equal(imageSwitch.props['aria-checked'], false)
    assert.match(collectText(findNodes(s.tree, n => n.props?.['data-outbound-images-state'] === 'true')[0]).join(' '), /禁止外发/)

    const allText = collectText(s.tree).join(' ')
    assert.match(allText, /留空或 0 表示不限/)
    assert.match(allText, /额度只在单个 DSH 进程内协调，多个窗口或客户端不共享/)
    assert.match(allText, /改动写入全局默认，本对话已单独覆盖的字段仍以本对话为准/)
    const imageLimits = findNodes(s.tree, n => n.props?.['data-setting-group'] === 'image-limits')[0]
    assert.ok(imageLimits)
    const limitsText = collectText(imageLimits).join(' ')
    assert.match(limitsText, /每次最多几张/)
    assert.match(limitsText, /单张图片最大体积/)
    assert.match(limitsText, /下面两项分别限制每次最多发送几张图片、单张图片最大多大/)
    const countGroup = findNodes(imageLimits, n => n.props?.['data-image-count-preset-group'] === 'true')[0]
    const bytesGroup = findNodes(imageLimits, n => n.props?.['data-image-bytes-preset-group'] === 'true')[0]
    assert.ok(countGroup && bytesGroup && countGroup !== bytesGroup, '张数与单图体积必须是两组独立预设')
    assert.deepEqual(findNodes(countGroup, n => n.props?.['data-image-count-preset'] !== undefined).map(n => n.props['data-image-count-preset']), ['0', '2', '4', '8'])
    assert.match(collectText(countGroup).join(' '), /不限 2 张 4 张 8 张/)
    assert.deepEqual(findNodes(bytesGroup, n => n.props?.['data-image-bytes-preset'] !== undefined).map(n => n.props['data-image-bytes-preset']), ['262144', '1048576', '4194304'])
    assert.match(collectText(bytesGroup).join(' '), /256 KB 1 MB 4 MB/)
  } finally {
    s.close()
  }
})

test('设置页选模型：全局关闭且已有模型时更换不写 enabled，未选模型首次选择仍自动启用', async () => {
  const s = await mountSettings({ enabled: false, provider: 'p', model: 'm', route: 'p/m', reasoningEffort: '' })
  try {
    // 全局关闭且已有模型：更换为 Model OK，只更新 provider/model/route。
    findNodes(s.tree, n => n.type === 'button' && n.props?.['data-action'] === 'pick-advisor')[0].props.onClick()
    await settle(s)
    let picker = findNodes(s.tree, n => n.props?.['data-picker'] === 'advisor')[0]
    assert.ok(picker, '点击更换模型应展开设置页顾问模型选择器')
    const nextItem = findNodes(picker, n => n.type === 'button' && n.props?.className === 'ca-menuItem')
      .find(b => collectText(b).join(' ').includes('Model OK'))
    assert.ok(nextItem, '应列出同一提供方下的 Model OK')
    nextItem.props.onClick()
    await settle(s)
    assert.equal(s.control.state.provider, 'p')
    assert.equal(s.control.state.model, 'model-ok')
    assert.equal(s.control.state.route, 'p/model-ok')
    assert.equal(s.control.state.enabled, false, '全局关闭且已有模型时更换模型不得顺带开启全局')
    assert.equal(s.control.mutated.length, 1)
    assert.deepEqual(s.control.mutated[0].map(op => op.path[0]), ['provider', 'model', 'route'], '更换已有模型不得写 enabled')

    // 通过设置页「清除模型」回到未选模型状态。
    const clearBtn = findNodes(s.tree, n => n.type === 'button' && n.props?.['data-action'] === 'clear-advisor')[0]
    assert.ok(clearBtn, '已有模型时应显示清除模型按钮')
    clearBtn.props.onClick()
    await settle(s)
    assert.equal(s.control.state.provider, '')
    assert.equal(s.control.state.model, '')
    assert.equal(s.control.state.enabled, false)
    s.control.mutated.length = 0

    // 未选模型时点击「选择模型」：首次选模型仍自动启用。
    const pickBtn = findNodes(s.tree, n => n.type === 'button' && n.props?.['data-action'] === 'pick-advisor')[0]
    assert.ok(pickBtn)
    pickBtn.props.onClick()
    await settle(s)
    picker = findNodes(s.tree, n => n.props?.['data-picker'] === 'advisor')[0]
    assert.ok(picker, '点击选择模型应展开设置页模型选择器')
    const firstItem = findNodes(picker, n => n.type === 'button' && n.props?.className === 'ca-menuItem')
      .find(b => collectText(b).join(' ').includes('Model M'))
    assert.ok(firstItem, '应列出 Model M')
    firstItem.props.onClick()
    await settle(s)
    assert.equal(s.control.state.provider, 'p')
    assert.equal(s.control.state.model, 'm')
    assert.equal(s.control.state.route, 'p/m')
    assert.equal(s.control.state.enabled, true, '未选模型时首次选择模型应自动启用全局')
    assert.equal(s.control.mutated.length, 1)
    assert.ok(s.control.mutated[0].some(op => op.op === 'set' && op.path[0] === 'enabled' && op.value === true), '首次选模型应写入 enabled=true')
  } finally {
    s.close()
  }
})
