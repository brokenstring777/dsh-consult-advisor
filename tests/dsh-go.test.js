import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  applyDynamicChoiceFields,
  applyStaticChoiceFields,
  buildChoiceField,
  formatRouteLabel,
  joinRoute,
  splitRoute,
} from '../src/dsh-go/choice-fields.js'
import { parseAdvisorCommand } from '../src/advisor-command.js'
import { CARD_MAX_BYTES, VIEW_KEY, jsonBytes, toolCard } from '../src/dsh-go/card.js'
import { buildStatsText, createDshGoHost } from '../src/dsh-go/host.js'
import {
  findCatalogLabel,
  flattenCatalogKeys,
  readModelCatalog,
  renderCatalogLines,
} from '../src/dsh-go/model-catalog.js'
import {
  SAME_MODEL_WARNING_TEXT,
  advisorCardView,
  advisorModelPickerData,
  advisorModelPickerView,
  advisorPanelData,
  advisorPanelView,
  resolveModelForProvider,
  shortModelName,
  shortProviderName,
} from '../src/dsh-go/views.js'

const CONFIG = { enabled: true, strategy: 'breakthrough', provider: 'qoder', model: 'mmodel_latest' }

test('工具卡：ok 时把建议正文与耗时渲染成视图', () => {
  const view = advisorCardView({}, {
    status: 'ok',
    verdict: 'issues_found',
    advice: '1. Requirements — the merge keeps order.\n2. Risks — check the null input.',
    route: 'qoder/mmodel_latest',
    durationMs: 12300,
    usage: { inputTokens: 22565, outputTokens: 2329 },
  })
  assert.equal(view.type, 'stack')
  assert.ok(view.title.includes('顾问复核'))
  assert.ok(view.title.includes('qoder/mmodel_latest'))
  const texts = view.children.filter(c => c.type === 'text').map(c => c.text)
  assert.ok(texts.some(t => t.includes('Requirements')))
  const row = view.children.find(c => c.type === 'row')
  assert.ok(row)
  const labels = row.children.map(c => c.label)
  assert.deepEqual(labels, ['耗时', '顾问 tokens'])
})

test('工具卡：区分输入与输出截断，旧记录仅提示原因未知', () => {
  const text = flags => advisorCardView({}, { status: 'ok', advice: '检查', ...flags })
    .children.map(child => child.text).join('\n')
  const combined = text({ payloadTruncated: true, truncated: true, inputTruncation: {
    causes: ['args_clip', 'budget_trim', 'unknown_cause'], argsClippedMessages: 2, omittedMessages: 3,
  } })
  assert.match(combined, /输入已截断.*工具参数.*2.*预算.*3/)
  assert.match(combined, /顾问输出在上限处被截断/)
  assert.doesNotMatch(combined, /unknown_cause/)
  assert.match(text({ partialReasons: ['input_truncated'] }), /输入已截断.*原因未知/)
  assert.doesNotMatch(text({ partial: true, partialReasons: ['max_tokens'] }), /输入已截断/)
})

test('工具卡：非 ok 状态给一句原因与底层错误码，AUX_DISABLED 给操作提示', () => {
  const view = advisorCardView({}, { status: 'turn_limit', reason: 'turn_limit', route: 'qoder/mmodel_latest' })
  const texts = view.children.map(c => c.text).join('\n')
  assert.ok(texts.includes('本轮'))
  assert.ok(!texts.includes('Requirements'))
  assert.ok(view.title.includes('本轮限额'))

  const auxView = advisorCardView({}, {
    status: 'unavailable',
    reason: 'provider_error',
    code: 'AUX_DISABLED',
    route: 'antigravity/gemini-4-hydrogen',
  })
  const auxTexts = auxView.children.map(c => c.text).join('\n')
  assert.ok(auxTexts.includes('provider_error (AUX_DISABLED)'))
  assert.ok(auxTexts.includes('allowAuxiliary'))
})

test('工具卡：未知状态不崩，退回通用标题', () => {
  const view = advisorCardView({}, { status: 'weird_status' })
  assert.equal(view.type, 'stack')
  assert.ok(view.children.length > 0)
})

test('工具卡：超长建议被裁剪且标注，但不误报模型上限截断', () => {
  const long = 'x'.repeat(5000)
  const view = advisorCardView({}, { status: 'ok', advice: long, route: 'qoder/mmodel_latest' })
  const texts = view.children.filter(c => c.type === 'text').map(c => c.text)
  assert.ok(texts[0].length < 5000)
  assert.ok(texts[0].includes('卡片里只显示开头'))
  assert.ok(!texts.some(t => t.includes('上限处被截断')), '仅卡片预览裁剪时不应误报顾问输出被截断')

  const modelTruncated = advisorCardView({}, { status: 'ok', advice: 'short', truncated: true, route: 'qoder/mmodel_latest' })
  assert.ok(modelTruncated.children.some(c => c.type === 'text' && c.text.includes('上限处被截断')))
})

test('工具卡：把标题与 Markdown 表格整理成紧凑文本并保留代码块', () => {
  const advice = [
    '### 2. 取舍与方案',
    '| 维度 | 结论 |',
    '|---|---|',
    '| Keystore | 保护密钥 |',
    '```js',
    '| keep | pipe |',
    '```',
  ].join('\n')
  const view = advisorCardView({}, { status: 'ok', advice, route: 'qoder/mmodel_latest' })
  const text = view.children.find(c => c.type === 'text').text
  assert.ok(text.includes('**2. 取舍与方案**'))
  assert.ok(!text.includes('###'))
  assert.ok(!text.includes('|---|'))
  assert.ok(text.includes('• Keystore：保护密钥'))
  assert.ok(text.includes('| keep | pipe |'))
})

test('toolCard：永不抛错，出错与超预算都返回空', () => {
  const throwing = toolCard(() => { throw new Error('boom') })
  assert.deepEqual(throwing({}, {}), {})
  const huge = toolCard(() => ({ type: 'stack', children: [{ type: 'text', text: 'y'.repeat(20000) }] }))
  assert.deepEqual(huge({}, {}), {})
  const ok = toolCard(() => ({ type: 'stack', title: 'x' }))
  assert.equal(ok({}, {})[VIEW_KEY].type, 'stack')
})

test('toolCard：非无损 JSON 被清洗后仍可用', () => {
  const card = toolCard(() => ({ type: 'stack', title: undefined, n: Number.NaN }))({}, {})
  assert.deepEqual(card[VIEW_KEY], { type: 'stack', n: null })
})

test('工具卡：JSON 字节数不超过 8 KiB 预算', () => {
  const card = toolCard(advisorCardView)({}, {
    status: 'ok',
    advice: '建议'.repeat(3000),
    route: 'qoder/mmodel_latest',
    durationMs: 1000,
  })
  assert.ok(jsonBytes(card) <= CARD_MAX_BYTES)
})

test('面板视图：只含聚合数字，不含会话正文', () => {
  const view = advisorPanelView(CONFIG, {
    totalCalls: 3, okCalls: 2, failedCalls: 1, proactiveCalls: 1,
    totalTokens: 22565, mainTotalTokens: 492000, mainCacheReadTokens: 12000,
    mainCredits: 42, totalDurationMs: 33000,
  }, { sessionCount: 2 })
  const kv = view.children.find(c => c.type === 'keyValue')
  assert.ok(kv)
  const flat = JSON.stringify(view)
  assert.ok(!flat.includes('Requirements'))
  assert.ok(flat.includes('qoder/mmodel_latest'))
  assert.ok(flat.includes('疑难会诊'))
  const effortOptions = view.children.find(c => c.type === 'options' && c.id === 'advisor-effort')
  assert.deepEqual(effortOptions.options.map(o => o.value), ['__default__', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
  assert.equal(effortOptions.options[0].label, '默认')
})

test('面板视图：预算上限配了才显示额度行，未配上限不占位', () => {
  const withoutLimit = advisorPanelView(CONFIG, {
    totalCalls: 1, budget: { limitSessionCalls: 0, limitDayCalls: 0, sessionCalls: 1, dayCalls: 0 },
  }, { sessionCount: 1 })
  const flatWithout = JSON.stringify(withoutLimit)
  assert.ok(!flatWithout.includes('本会话额度'))
  assert.ok(!flatWithout.includes('今日额度'))

  const withLimit = advisorPanelView(CONFIG, {
    totalCalls: 5,
    budget: {
      limitSessionCalls: 10, limitDayCalls: 20,
      sessionCalls: 5, dayCalls: 12,
      sessionTripped: false, dayTripped: false,
    },
  }, { sessionCount: 1 })
  const flatWith = JSON.stringify(withLimit)
  assert.ok(flatWith.includes('本会话额度'))
  assert.ok(flatWith.includes('今日额度'))
  assert.ok(!flatWith.includes('已达每日上限'))
})

test('面板视图：预算熔断时提示已停发', () => {
  const view = advisorPanelView(CONFIG, {
    totalCalls: 20,
    budget: {
      limitSessionCalls: 10, limitDayCalls: 0,
      sessionCalls: 20, dayCalls: 0,
      sessionTripped: true, dayTripped: false,
    },
  }, { sessionCount: 1 })
  const flat = JSON.stringify(view)
  assert.ok(flat.includes('已达会话上限'))
  assert.ok(flat.includes('已停发'))
})

test('面板数据：字段齐全且不含正文', () => {
  const data = advisorPanelData(CONFIG, { totalCalls: 3, totalTokens: 10 }, { sessionCount: 1 })
  assert.equal(data.enabled, true)
  assert.equal(data.strategy, 'breakthrough')
  assert.equal(data.route, 'qoder/mmodel_latest')
  assert.equal(data.totalCalls, 3)
  assert.equal(data.sessionCount, 1)
  assert.equal(typeof data.mainTokens, 'number')
})

test('面板数据：credits 不出现（宿主不暴露倍率，插件侧也未接线）', () => {
  const data = advisorPanelData(CONFIG, { totalCalls: 1, mainCredits: 42 }, { sessionCount: 1 })
  assert.equal(data.mainCredits, undefined)
  assert.equal('mainCredits' in data, false)
})

test('面板视图：缺数据的数字显示「—」而不是 0', () => {
  const view = advisorPanelView({ enabled: false, strategy: 'minimax', provider: '', model: '' }, undefined, undefined)
  const kv = view.children.find(c => c.type === 'keyValue')
  const flat = JSON.stringify(kv.items)
  assert.ok(flat.includes('—'))
  assert.ok(flat.includes('（未设置）'))
})

// ── 宿主模型目录 ──────────────────────────────────────────────────────────

function fakeLlm({ providers, models, failProviders = [] }) {
  return {
    listProviders: () => providers,
    async listModels(provider) {
      if (failProviders.includes(provider)) throw new Error(`no catalog for ${provider}`)
      return models[provider] ?? []
    },
  }
}

const CATALOG_PROVIDERS = [
  { id: 'qoder', name: 'Qoder' },
  { id: 'antigravity', name: 'Antigravity' },
]
const CATALOG_MODELS = {
  qoder: [
    { provider: 'qoder', id: 'mmodel_latest', name: 'MMODEL Latest' },
    { provider: 'qoder', id: 'qoder_pro', name: 'Qoder Pro' },
  ],
  antigravity: [
    { provider: 'antigravity', id: 'gemini-4-neon', name: 'Gemini 4 Neon' },
  ],
}

test('模型目录：一个 provider 读失败不影响其余', async () => {
  const ctx = { llm: fakeLlm({ providers: CATALOG_PROVIDERS, models: CATALOG_MODELS, failProviders: ['antigravity'] }) }
  const { groups, error } = await readModelCatalog(ctx)
  assert.equal(error, undefined)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].id, 'qoder')
  assert.equal(groups[0].models.length, 2)
  assert.equal(groups[1].id, 'antigravity')
  assert.equal(groups[1].models.length, 0)
})

test('模型目录：没有 llm 服务时返回空目录而不是抛错', async () => {
  const { groups, error } = await readModelCatalog({})
  assert.deepEqual(groups, [])
  assert.equal(error, 'no_llm_service')
})

test('模型目录：ctx.llm getter 抛错（inactive context）时降级而不是崩掉', async () => {
  const ctx = {
    get llm() {
      throw new Error('cannot get required service "llm" in inactive context')
    },
  }
  const { groups, error } = await readModelCatalog(ctx)
  assert.deepEqual(groups, [])
  assert.equal(error, 'llm_service_unavailable')
})

test('模型目录：压平清单与显示名', async () => {
  const { groups } = await readModelCatalog({ llm: fakeLlm({ providers: CATALOG_PROVIDERS, models: CATALOG_MODELS }) })
  assert.deepEqual(flattenCatalogKeys(groups), [
    'qoder/mmodel_latest',
    'qoder/qoder_pro',
    'antigravity/gemini-4-neon',
  ])
  assert.deepEqual(findCatalogLabel(groups, 'qoder', 'mmodel_latest'), {
    providerName: 'Qoder',
    name: 'MMODEL Latest',
  })
  assert.equal(findCatalogLabel(groups, 'qoder', 'nope'), undefined)
  const lines = renderCatalogLines(groups)
  assert.ok(lines.some(line => line.includes('Qoder (qoder)')))
  assert.ok(lines.some(line => line.includes('mmodel_latest')))
})

test('模型目录：空目录时给出可读的一行', () => {
  assert.deepEqual(renderCatalogLines([]), ['No advisor model catalog is available in this host.'])
})

// ── 模型选择面板 ──────────────────────────────────────────────────────────

const PICKER_CONFIG = { enabled: true, strategy: 'breakthrough', provider: 'qoder', model: 'mmodel_latest' }

test('模型选择面板：主屏含双开关、单列服务/模型入口与直接平铺的 segmented 协作模式/思考深度', () => {
  const groups = [
    { id: 'qoder', name: 'Qoder (CLI)', models: [{ provider: 'qoder', id: 'mmodel_latest', name: 'MMODEL Latest' }] },
    { id: 'antigravity', name: 'Antigravity (agy CLI)', models: [{ provider: 'antigravity', id: 'gemini-4-neon', name: 'Gemini 4 Neon' }] },
    { id: 'openai-empty', name: 'OpenAI (Sign in with ChatGPT)', models: [] },
  ]
  assert.equal(shortProviderName(groups[1]), 'Antigravity')
  assert.equal(shortProviderName(groups[2]), 'OpenAI')
  assert.equal(shortModelName({ id: 'kimi-k3.1-pro', name: 'Kimi K3.1 Pro' }), 'Kimi K3.1 Pro')

  const view = advisorModelPickerView(PICKER_CONFIG, groups)
  assert.equal(view.v, 2)
  assert.equal(view.children[0].style?.dividers, undefined, '开关卡片不再使用硬分割线')
  const toggles = view.children[0].children.filter(c => c.type === 'toggle')
  assert.deepEqual(toggles.map(c => [c.label, c.onChange]), [
    ['顾问开关', 'toggle-enabled'],
    ['收尾复核', 'toggle-final-review'],
  ])
  const entryList = view.children[1].children[0]
  assert.equal(entryList.type, 'list')
  assert.deepEqual(entryList.items.map(item => [item.title, item.subtitle, item.trailing, item.action]), [
    ['选择服务', 'Qoder', undefined, 'open-providers'],
    ['选择模型', 'MMODEL Latest', undefined, 'open-models'],
  ])
  const strategySeg = view.children[2]
  assert.equal(strategySeg.type, 'segmented')
  assert.equal(strategySeg.label, '协作模式')
  assert.equal(strategySeg.bind, 'data.strategy')
  assert.equal(strategySeg.value, 'breakthrough')
  assert.equal(strategySeg.onChange, 'advisor-strategy')
  assert.deepEqual(strategySeg.options, [
    { label: '疑难会诊', value: 'breakthrough' },
    { label: '节点把关', value: 'minimax' },
    { label: '定时巡检', value: 'proactive' },
  ])
  const effortSeg = view.children[3]
  assert.equal(effortSeg.type, 'segmented')
  assert.equal(effortSeg.label, '思考深度')
  assert.equal(effortSeg.onChange, 'advisor-effort')
  assert.deepEqual(effortSeg.options.map(o => o.value), ['__default__', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
  assert.equal(effortSeg.options[0].label, '默认')
  const flat = JSON.stringify(view)
  assert.ok(!flat.includes('本次运行会话数'))
  assert.ok(flat.includes('advisor-strategy'))
  assert.ok(flat.includes('网页版'))
})

test('模型选择面板：策略缺省或非白名单值归一为 breakthrough，思考深度按模型声明子集渲染', () => {
  const groups = [
    {
      id: 'qoder',
      name: 'Qoder',
      models: [
        {
          id: 'mmodel_latest',
          name: 'MMODEL Latest',
          reasoning: { efforts: ['low', { id: 'high' }, 'max', 'bogus', { id: 'high' }, { name: 'no-id' }, null] },
        },
        { id: 'plain', name: 'Plain' },
        { id: 'empty_efforts', name: 'Empty Efforts', reasoning: { efforts: [] } },
      ],
    },
  ]
  const declared = advisorModelPickerView({ ...PICKER_CONFIG, reasoningEffort: 'low' }, groups)
  const declaredEffort = declared.children.find(c => c.type === 'segmented' && c.onChange === 'advisor-effort')
  assert.deepEqual(declaredEffort.options.map(o => o.value), ['__default__', 'low', 'high', 'max'])
  assert.equal(declaredEffort.value, 'low')

  // 当前生效档位不在模型声明子集里：追加到末尾，避免高亮丢失。
  const outside = advisorModelPickerView({ ...PICKER_CONFIG, reasoningEffort: 'xhigh' }, groups)
  const outsideEffort = outside.children.find(c => c.type === 'segmented' && c.onChange === 'advisor-effort')
  assert.deepEqual(outsideEffort.options.map(o => o.value), ['__default__', 'low', 'high', 'max', 'xhigh'])
  assert.equal(outsideEffort.value, 'xhigh')

  // 模型未声明 efforts 或声明为空数组：回退全部档位。
  for (const model of ['plain', 'empty_efforts']) {
    const fallback = advisorModelPickerView({ ...PICKER_CONFIG, model }, groups)
    const fallbackEffort = fallback.children.find(c => c.type === 'segmented' && c.onChange === 'advisor-effort')
    assert.deepEqual(fallbackEffort.options.map(o => o.value), ['__default__', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
  }

  // 缺省 / 非白名单 strategy 归一到 breakthrough，保证 bind: data.strategy 命中选项。
  for (const strategy of [undefined, '', 'unknown', 'minimax']) {
    const expected = strategy === 'minimax' ? 'minimax' : 'breakthrough'
    const view = advisorModelPickerView({ ...PICKER_CONFIG, strategy }, groups)
    const seg = view.children.find(c => c.type === 'segmented' && c.onChange === 'advisor-strategy')
    assert.equal(seg.value, expected)
    assert.ok(seg.options.some(o => o.value === seg.value))
    assert.equal(advisorModelPickerData({ ...PICKER_CONFIG, strategy }).strategy, expected)
  }
})

test('模型选择面板：下级目录单列展示服务（保留 0 模型服务）与当前服务模型', () => {
  const groups = [
    { id: 'qoder', name: 'Qoder (CLI)', models: [{ provider: 'qoder', id: 'mmodel_latest', name: 'MMODEL Latest' }] },
    { id: 'antigravity', name: 'Antigravity (agy CLI)', models: [{ provider: 'antigravity', id: 'gemini-4-neon', name: 'Gemini 4 Neon' }] },
    { id: 'openai-empty', name: 'OpenAI (Sign in with ChatGPT)', models: [] },
  ]
  const providersView = advisorModelPickerView(PICKER_CONFIG, groups, { step: 'providers' })
  assert.equal(providersView.v, 2)
  const providerList = providersView.children.find(c => c.type === 'stack')?.children?.[0]
  assert.equal(providerList.type, 'list')
  assert.equal(providerList.items.length, 3, '不自动过滤 0 模型的空服务')
  assert.deepEqual(providerList.items.map(i => [i.title, i.trailing, i.action.args.value]), [
    ['Qoder', '当前 · 1 个', 'qoder'],
    ['Antigravity', '1 个', 'antigravity'],
    ['OpenAI', '0 个', 'openai-empty'],
  ])

  const modelsView = advisorModelPickerView(PICKER_CONFIG, groups, { step: 'models' })
  const modelList = modelsView.children.find(c => c.type === 'stack')?.children?.[0]
  assert.equal(modelList.type, 'list')
  assert.equal(modelList.items.length, 1)
  assert.equal(modelList.items[0].title, 'MMODEL Latest')
  assert.equal(modelList.items[0].action.id, 'advisor-model')
  assert.equal(modelList.items[0].action.args.value, 'mmodel_latest')

  const emptyModelsView = advisorModelPickerView({ ...PICKER_CONFIG, provider: 'openai-empty', model: '' }, groups, { step: 'models' })
  assert.ok(emptyModelsView.children.some(c => c.type === 'emptyState'))
})

test('模型选择面板：provider 未选时，主屏「选择模型」行也跳去选择服务', () => {
  const groups = [
    { id: 'qoder', name: 'Qoder', models: [{ provider: 'qoder', id: 'mmodel_latest', name: 'MMODEL Latest' }] },
  ]
  const view = advisorModelPickerView({ ...PICKER_CONFIG, provider: '', model: '' }, groups)
  const entryList = view.children[1].children[0]
  assert.equal(entryList.items[0].action, 'open-providers')
  assert.equal(entryList.items[1].action, 'open-providers')
})

test('模型选择面板：没有目录时给可读的提示', () => {
  const view = advisorModelPickerView(PICKER_CONFIG, [])
  assert.ok(JSON.stringify(view).includes('模型目录'))
})

test('模型选择面板：数据包含双开关、思考深度与当前路由', () => {
  assert.deepEqual(advisorModelPickerData(PICKER_CONFIG), {
    enabled: true,
    finalReview: false,
    reasoningEffort: '__default__',
    strategy: 'breakthrough',
    provider: 'qoder',
    model: 'mmodel_latest',
    sameModelAsMain: false,
    hasSession: true,
  })
  assert.equal(advisorModelPickerData({ ...PICKER_CONFIG, finalReview: true }).finalReview, true)
  assert.equal(advisorModelPickerData({ ...PICKER_CONFIG, strategy: undefined }).strategy, 'breakthrough')
  assert.equal(advisorModelPickerData({ ...PICKER_CONFIG, strategy: 'bogus' }).strategy, 'breakthrough')
  assert.equal(advisorModelPickerData({ ...PICKER_CONFIG, strategy: 'proactive' }).strategy, 'proactive')
})

test('换 provider 时 model 必须跟着校正', () => {
  const groups = [
    { id: 'qoder', name: 'Qoder', models: [{ id: 'mmodel_latest' }, { id: 'qoder_pro' }] },
    { id: 'antigravity', name: 'Antigravity', models: [{ id: 'gemini-4-neon' }] },
  ]
  // 同 provider 且 model 仍在目录里 → 保持。
  assert.equal(resolveModelForProvider(groups, 'qoder', 'qoder_pro'), 'qoder_pro')
  // 换 provider → 旧 model 不属于新 provider，退回新 provider 的第一个。
  assert.equal(resolveModelForProvider(groups, 'antigravity', 'qoder_pro'), 'gemini-4-neon')
  // 新 provider 没有模型 → 清空，不留下悬空 model。
  assert.equal(resolveModelForProvider(groups, 'empty', 'qoder_pro'), '')
  assert.equal(resolveModelForProvider(groups, 'qoder', 'unknown'), 'mmodel_latest')
})

const SCHEMASTERY = await import('@deepseek-ai/schemastery')
const Z = SCHEMASTERY.default?.z ?? SCHEMASTERY.z ?? SCHEMASTERY.default

const CHOICE_GROUPS = [
  { id: 'qoder', name: 'Qoder', models: [{ id: 'mmodel_latest' }, { id: 'qoder_pro' }] },
  { id: 'antigravity', name: 'Antigravity', models: [{ id: 'gemini-4-neon' }] },
]

function routeSchema() {
  return Z.object({
    route: Z.string().default('').volatile(),
    provider: Z.string().default('').volatile().hidden(),
    model: Z.string().default('').volatile().hidden(),
  })
}

// volatile 字段在 schema 输出里是引用对象（{ get }），值要从 get() 读。
function valueOf(field) {
  if (field !== null && typeof field === 'object' && typeof field.get === 'function') return field.get()
  return field
}

function serializedField(graph, key) {
  const root = graph.refs[graph.uid]
  return graph.refs[root.dict[key]]
}

function unionValuesOf(graph, key) {
  return serializedField(graph, key).list.map(id => graph.refs[id].value)
}

test('union 字段：当前配置值必须仍然合法（模型下线也不会让插件加载失败）', () => {
  const schema = routeSchema()
  applyDynamicChoiceFields(Z, schema, { provider: 'qoder', model: 'mmodel_latest' }, CHOICE_GROUPS)
  const out = schema({ route: 'qoder/mmodel_latest', provider: 'qoder', model: 'mmodel_latest' })
  assert.equal(valueOf(out.route), 'qoder/mmodel_latest')
  assert.equal(valueOf(out.provider), 'qoder')
  assert.equal(valueOf(out.model), 'mmodel_latest')
})

test('union 字段：空串（未设置）是合法成员', () => {
  const schema = routeSchema()
  applyDynamicChoiceFields(Z, schema, { provider: '', model: '' }, CHOICE_GROUPS)
  const out = schema({})
  assert.equal(valueOf(out.route), '')
  assert.equal(valueOf(out.provider), '')
  assert.equal(valueOf(out.model), '')
})

test('union 字段：宿主没有模型目录时，当前值依然合法', () => {
  const schema = routeSchema()
  applyDynamicChoiceFields(Z, schema, { provider: 'qoder', model: 'mmodel_latest' }, [])
  const out = schema({ route: 'qoder/mmodel_latest', provider: 'qoder', model: 'mmodel_latest' })
  assert.equal(valueOf(out.route), 'qoder/mmodel_latest')
  assert.equal(valueOf(out.provider), 'qoder')
  assert.equal(valueOf(out.model), 'mmodel_latest')
})

test('union 字段：模型已下线（当前值不在目录里）也仍然合法', () => {
  const schema = routeSchema()
  applyDynamicChoiceFields(Z, schema, { provider: 'qoder', model: 'retired_model' }, CHOICE_GROUPS)
  const out = schema({ route: 'qoder/retired_model', provider: 'qoder', model: 'retired_model' })
  assert.equal(valueOf(out.route), 'qoder/retired_model')
  assert.equal(valueOf(out.model), 'retired_model')
})

test('union 字段：序列化后 route 是 union + const 成员，App 侧才能画成单选择器', () => {
  const schema = routeSchema()
  applyDynamicChoiceFields(Z, schema, { provider: 'qoder', model: 'mmodel_latest' }, CHOICE_GROUPS)
  const graph = schema.toJSON()
  const routeId = graph.refs[graph.uid].dict.route
  const routeNode = graph.refs[routeId]
  assert.equal(routeNode.type, 'union', 'route 该是 union')
  const values = routeNode.list.map(id => graph.refs[id].value)
  assert.deepEqual(values, ['', 'qoder/mmodel_latest', 'qoder/qoder_pro', 'antigravity/gemini-4-neon'])
})

test('静态枚举字段：strategy / scope / reasoningEffort 是 union', () => {
  const schema = Z.object({
    strategy: Z.string().default('minimax').volatile(),
    scope: Z.string().default('all').volatile(),
    reasoningEffort: Z.string().default('').volatile(),
  })
  applyStaticChoiceFields(Z, schema)
  assert.equal(valueOf(schema({ strategy: 'breakthrough' }).strategy), 'breakthrough')
  assert.equal(valueOf(schema({ scope: 'selected' }).scope), 'selected')
  assert.equal(valueOf(schema({ reasoningEffort: '' }).reasoningEffort), '')
  const graph = schema.toJSON()
  const unions = Object.values(graph.refs).filter(node => node.type === 'union')
  assert.ok(unions.length >= 3, '三个枚举字段都该是 union')
  const valuesFor = key => {
    const fieldId = graph.refs[graph.uid].dict[key]
    return graph.refs[fieldId].list.map(id => graph.refs[id].value)
  }
  assert.deepEqual(valuesFor('strategy'), ['minimax', 'breakthrough', 'proactive'])
  assert.deepEqual(valuesFor('scope'), ['all', 'selected'])
  assert.ok(valuesFor('reasoningEffort').includes(''), '推理强度留空有含义，需保留空串默认值')
  const effortField = graph.refs[graph.refs[graph.uid].dict.reasoningEffort]
  const effortEmpty = effortField.list.map(id => graph.refs[id]).find(node => node.value === '')
  assert.equal(effortEmpty.meta.description.zh, '默认')
  assert.equal(effortEmpty.meta.description.en, 'Default')
})

test('Config：静态导出中 8 个旧字段 hidden，其余 20 个有效全局配置均未 hidden', async () => {
  const { Config } = await import('../index.js')
  const graph = Config.toJSON()
  const root = graph.refs[graph.uid]
  const hidden = [
    'enabled',
    'route',
    'provider',
    'model',
    'strategy',
    'finalReview',
    'finalReviewInterimMode',
    'finalReviewProactiveFallback',
  ]
  const visible = [
    'reasoningEffort',
    'reviewEverySteps',
    'scope',
    'mainModels',
    'decisionLogEnabled',
    'privacyTier',
    'confirmBeforeSend',
    'outboundImagesEnabled',
    'maxOutboundImages',
    'maxOutboundImageBytes',
    'redactBeforeSend',
    'secretPolicy',
    'contextStrategy',
    'modelContextWindow',
    'auditPolicy',
    'auditFamilyPolicy',
    'budgetMaxCallsPerSession',
    'budgetMaxCallsPerDay',
    'budgetMaxTokensPerSession',
    'budgetMaxTokensPerDay',
  ]
  assert.deepEqual(Object.keys(root.dict).sort(), [...hidden, ...visible].sort(), '字段集合变化时须同步核对隐藏清单')
  assert.equal(hidden.length, 8)
  assert.equal(visible.length, 20)
  for (const key of hidden) {
    const field = serializedField(graph, key)
    assert.equal(field.meta.hidden, true, `${key} 应在 DSH Go 原生设置页隐藏`)
    assert.equal(field.meta.volatile, true, `${key} 仍须保留 volatile 兼容读取`)
  }
  for (const key of visible) {
    const field = serializedField(graph, key)
    assert.notEqual(field.meta?.hidden, true, `${key} 不应被隐藏`)
    assert.equal(field.meta.volatile, true, `${key} 应保持可见的活配置`)
  }
})

test('运行时重建：route 有目录、空目录及空目录旧值分支均保持 hidden 与原校验', () => {
  const makeSchema = () => Z.object({
    route: Z.string().default('').volatile().hidden(),
    provider: Z.string().default('').volatile().hidden(),
    model: Z.string().default('').volatile().hidden(),
  })

  // 有模型目录：重建为 union-of-consts，仍隐藏；当前旧值合法，非法值仍被 union 拒绝。
  const catalogSchema = makeSchema()
  applyDynamicChoiceFields(Z, catalogSchema, { provider: 'qoder', model: 'mmodel_latest' }, CHOICE_GROUPS)
  let graph = catalogSchema.toJSON()
  assert.equal(serializedField(graph, 'route').type, 'union')
  assert.equal(serializedField(graph, 'route').meta.hidden, true, '有目录时 route 重建后仍应隐藏')
  assert.deepEqual(unionValuesOf(graph, 'route'), ['', 'qoder/mmodel_latest', 'qoder/qoder_pro', 'antigravity/gemini-4-neon'])
  assert.equal(valueOf(catalogSchema({ route: 'qoder/qoder_pro' }).route), 'qoder/qoder_pro')
  assert.throws(() => catalogSchema({ route: 'qoder/not-in-catalog' }), /expected/)

  // 空目录且当前无旧值：走 string 分支，仍显式链式调用 .hidden()。
  const emptySchema = makeSchema()
  applyDynamicChoiceFields(Z, emptySchema, { provider: '', model: '' }, [])
  graph = emptySchema.toJSON()
  assert.equal(serializedField(graph, 'route').type, 'string')
  assert.equal(serializedField(graph, 'route').meta.hidden, true, '空目录 string 分支重建后仍应隐藏')
  assert.equal(valueOf(emptySchema({}).route), '')

  // 空目录但旧 profile 仍有当前路由：走 union 分支，旧值继续合法且不被隐藏。
  const retiredSchema = makeSchema()
  applyDynamicChoiceFields(Z, retiredSchema, { provider: 'qoder', model: 'retired_model' }, [])
  graph = retiredSchema.toJSON()
  assert.equal(serializedField(graph, 'route').type, 'union')
  assert.equal(serializedField(graph, 'route').meta.hidden, true, '空目录旧值分支重建后仍应隐藏')
  assert.deepEqual(unionValuesOf(graph, 'route'), ['', 'qoder/retired_model'])
  assert.equal(valueOf(retiredSchema({ route: 'qoder/retired_model' }).route), 'qoder/retired_model')
})

test('静态重建：strategy 保持 hidden，scope / reasoningEffort 可见且旧值校验不变', () => {
  const schema = Z.object({
    strategy: Z.string().default('minimax').volatile().hidden(),
    scope: Z.string().default('all').volatile(),
    reasoningEffort: Z.string().default('').volatile(),
  })
  applyStaticChoiceFields(Z, schema, { strategy: 'proactive', scope: 'selected', reasoningEffort: 'xhigh' })
  const graph = schema.toJSON()
  assert.equal(serializedField(graph, 'strategy').meta.hidden, true, 'strategy 重建为 union 后仍应隐藏')
  assert.notEqual(serializedField(graph, 'scope').meta?.hidden, true, 'scope 必须保持可见')
  assert.notEqual(serializedField(graph, 'reasoningEffort').meta?.hidden, true, 'reasoningEffort 必须保持可见')
  assert.deepEqual(unionValuesOf(graph, 'strategy'), ['proactive', 'minimax', 'breakthrough'])
  assert.deepEqual(unionValuesOf(graph, 'scope'), ['selected', 'all'], '当前值优先，其次才是默认值')
  assert.deepEqual(unionValuesOf(graph, 'reasoningEffort'), ['', 'xhigh', 'minimal', 'low', 'medium', 'high'])

  const oldProfile = schema({ strategy: 'breakthrough', scope: 'selected', reasoningEffort: 'xhigh' })
  assert.equal(valueOf(oldProfile.strategy), 'breakthrough')
  assert.equal(valueOf(oldProfile.scope), 'selected')
  assert.equal(valueOf(oldProfile.reasoningEffort), 'xhigh')
  assert.throws(() => schema({ strategy: 'legacy-unknown' }), /expected/)
  assert.throws(() => schema({ scope: 'typo' }), /expected/)
  assert.throws(() => schema({ reasoningEffort: 'ultra' }), /expected/)
})

test('组合路由工具：joinRoute / splitRoute / formatRouteLabel 避免 DSH Go 18 字截断陷阱', () => {
  assert.equal(joinRoute('qoder', 'mmodel_latest'), 'qoder/mmodel_latest')
  assert.equal(joinRoute('', 'mmodel_latest'), '')
  assert.deepEqual(splitRoute('openrouter/org/model-v1'), { provider: 'openrouter', model: 'org/model-v1' })
  assert.deepEqual(splitRoute(''), { provider: '', model: '' })

  assert.equal(formatRouteLabel('国模', 'GLM-5.3'), '国模/GLM-5.3')
  assert.equal(formatRouteLabel('Claude（原生）', 'Claude Opus 5'), 'Claude 原生/Opus 5')
  assert.equal(formatRouteLabel('Antigravity', 'Gemini 4 Neon'), undefined, '不把英文 provider 名生硬截断成 Anti/')
  assert.equal(formatRouteLabel('VeryLongProvider', 'DeepSeek-V4.1-Flash-LongName'), undefined)
})

test('apply：原生设置页单字段 route 切换与 provider/model 双向同步，零重扫零冲突', async () => {
  const { apply, Config } = await import('../index.js')
  const listeners = new Map()
  const raw = {
    enabled: { get: () => true },
    route: { get: () => '' },
    provider: { get: () => 'antigravity' },
    model: { get: () => 'gemini-4-neon' },
    reasoningEffort: { get: () => 'high' },
    strategy: { get: () => 'breakthrough' },
    reviewEverySteps: { get: () => 10 },
    scope: { get: () => 'all' },
    mainModels: { get: () => [] },
  }
  let state = { route: '', provider: 'antigravity', model: 'gemini-4-neon' }
  const setVal = (key, val) => {
    state[key] = val
    raw[key] = { get: () => val }
  }
  const calls = []
  let inVolatile = false
  let syncReentrancy = false

  const emitVolatile = paths => {
    inVolatile = true
    try {
      for (const fn of listeners.get('loader/volatile-update') ?? []) fn(paths)
    } finally {
      inVolatile = false
    }
  }

  const settings = {
    invalidate() {},
    async update(ns, patch) {
      if (ns !== 'consult-advisor') throw new Error(`No configurable plugin entry "${ns}"`)
      if (inVolatile) syncReentrancy = true
      calls.push({ kind: 'update', ns, patch })
      for (const [k, v] of Object.entries(patch)) setVal(k, v)
      emitVolatile(Object.keys(patch).map(k => [k]))
    },
    async mutate(ns, ops) {
      if (ns !== 'consult-advisor') throw new Error(`No configurable plugin entry "${ns}"`)
      if (inVolatile) syncReentrancy = true
      calls.push({ kind: 'mutate', ns, ops })
      for (const op of ops) {
        if (op.op === 'unset' && op.path.length === 1) setVal(op.path[0], '')
        if (op.op === 'set' && op.path.length === 1) setVal(op.path[0], op.value)
      }
      emitVolatile(ops.map(op => op.path))
    },
  }

  let listModelsCalls = 0
  const llm = fakeLlm({ providers: CATALOG_PROVIDERS, models: CATALOG_MODELS })
  const countedLlm = {
    listProviders: llm.listProviders,
    async listModels(provider) {
      listModelsCalls += 1
      return llm.listModels(provider)
    },
  }

  const ctx = {
    llm: countedLlm,
    loader: { locate: () => 'include:consult-advisor' },
    fiber: { entry: { id: 'include:consult-advisor', options: { id: 'consult-advisor' } } },
    tools: { include: () => () => {} },
    userQuestions: {},
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    commands: { register: () => () => {} },
    get: name => (name === 'settings' ? settings : undefined),
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
  }

  const dispose = apply(ctx, raw)
  try {
    await new Promise(r => setTimeout(r, 20))
    const callsAfterBoot = listModelsCalls
    const g0 = Config.toJSON()
    const rootDict = g0.refs[g0.uid].dict
    assert.equal(g0.refs[rootDict.enabled].meta.hidden, true, 'enabled 在 DSH Go 表单中应隐藏')
    assert.equal(g0.refs[rootDict.route].meta.hidden, true, 'route 经运行时重建后仍应隐藏')
    assert.equal(g0.refs[rootDict.provider].meta.hidden, true, 'provider 在 DSH Go 表单中应隐藏')
    assert.equal(g0.refs[rootDict.model].meta.hidden, true, 'model 在 DSH Go 表单中应隐藏')
    assert.equal(g0.refs[rootDict.strategy].meta.hidden, true, 'strategy 经运行时重建后仍应隐藏')
    assert.equal(g0.refs[rootDict.finalReview].meta.hidden, true, 'finalReview 在 DSH Go 表单中应隐藏')
    assert.notEqual(g0.refs[rootDict.scope].meta?.hidden, true, 'scope 应保持可见')
    assert.notEqual(g0.refs[rootDict.reasoningEffort].meta?.hidden, true, 'reasoningEffort 应保持可见')
    const routeValues = g0.refs[rootDict.route].list.map(id => g0.refs[id].value)
    assert.deepEqual(routeValues, ['', 'antigravity/gemini-4-neon', 'qoder/mmodel_latest', 'qoder/qoder_pro'])
    assert.equal(state.route, 'antigravity/gemini-4-neon', '启动时已有 provider/model 应同步补齐 route')

    // 1. 模拟用户在 DSH Go 原生页直接点选 route -> qoder/mmodel_latest。
    setVal('route', 'qoder/mmodel_latest')
    emitVolatile([['route']])
    await new Promise(r => setTimeout(r, 20))

    assert.equal(syncReentrancy, false, '不能在 volatile-update 持锁期间同步调用 settings')
    assert.equal(listModelsCalls, callsAfterBoot, '切换 route 不应重扫任何 listModels')
    assert.equal(state.provider, 'qoder')
    assert.equal(state.model, 'mmodel_latest')

    // 2. 模拟从网页端或面板改写 provider/model -> antigravity/gemini-4-neon。
    setVal('provider', 'antigravity')
    setVal('model', 'gemini-4-neon')
    emitVolatile([['provider'], ['model']])
    await new Promise(r => setTimeout(r, 20))

    assert.equal(state.route, 'antigravity/gemini-4-neon', '外部改 provider/model 应反向同步 route')

    // 3. 模拟用户在 DSH Go 把 route 清空成未设置。
    setVal('route', '')
    emitVolatile([['route']])
    await new Promise(r => setTimeout(r, 20))

    assert.equal(state.provider, '')
    assert.equal(state.model, '')
    assert.ok(calls.some(c => c.kind === 'mutate' && c.ops.some(o => o.op === 'unset' && o.path[0] === 'provider')))
  } finally {
    dispose()
  }
})

test('apply：后续注册的 LLM 适配器与凭据就绪后自动刷新 route 目录，且自身 settings 事件不循环', async () => {
  const { apply, Config } = await import('../index.js')
  const listeners = new Map()
  const injectWaiters = new Map()
  const raw = {
    enabled: { get: () => true },
    route: { get: () => '' },
    provider: { get: () => '' },
    model: { get: () => '' },
    reasoningEffort: { get: () => '' },
    strategy: { get: () => 'minimax' },
    reviewEverySteps: { get: () => 10 },
    scope: { get: () => 'all' },
    mainModels: { get: () => [] },
  }

  let providers = [{ id: 'antigravity', name: 'Antigravity' }]
  let credentialsReady = false
  let listModelsCalls = 0
  let invalidateCount = 0

  const emit = (event, ...args) => {
    for (const fn of listeners.get(event) ?? []) fn(...args)
  }

  const settings = {
    invalidate() {
      invalidateCount += 1
      emit('settings/document-updated', 'consult-advisor', invalidateCount)
    },
  }

  const ctx = {
    llm: {
      listProviders: () => providers,
      async listModels(provider) {
        listModelsCalls += 1
        if (provider === 'antigravity') return [{ id: 'gemini-4-neon', name: 'Gemini 4 Neon' }]
        if (provider === 'custom-sssai') {
          return credentialsReady ? [{ id: 'glm-5.3', name: 'GLM-5.3' }] : []
        }
        if (provider === 'deepseek-official') {
          return [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }]
        }
        return []
      },
    },
    tools: { include: () => () => {} },
    userQuestions: {},
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    commands: { register: () => () => {} },
    get: name => (name === 'settings' ? settings : undefined),
    inject(deps, fn) {
      const key = Array.isArray(deps) ? deps.join(',') : String(deps)
      if (!injectWaiters.has(key)) injectWaiters.set(key, [])
      injectWaiters.get(key).push(fn)
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
  }

  const routeValuesOf = () => {
    const g = Config.toJSON()
    const routeNode = g.refs[g.refs[g.uid].dict.route]
    return routeNode.list.map(id => g.refs[id].value)
  }

  const dispose = apply(ctx, raw)
  try {
    await new Promise(r => setTimeout(r, 20))
    assert.deepEqual(routeValuesOf(), ['', 'antigravity/gemini-4-neon'])
    const callsAfterBoot = listModelsCalls

    // 自身 settings/document-updated 不应再次触发重读。
    await new Promise(r => setTimeout(r, 120))
    assert.equal(listModelsCalls, callsAfterBoot, '自身 settings/document-updated 不应触发自激重读')

    // 后续 llm-pi-ai 与 deepseek 注册适配器并发出 llm/adapters-updated（此时凭据尚未就绪）。
    providers = [
      { id: 'antigravity', name: 'Antigravity' },
      { id: 'custom-sssai', name: '国模' },
      { id: 'deepseek-official', name: 'DeepSeek' },
    ]
    emit('llm/adapters-updated')
    await new Promise(r => setTimeout(r, 100))
    assert.deepEqual(routeValuesOf(), ['', 'antigravity/gemini-4-neon', 'deepseek-official/deepseek-chat'])

    // 凭据服务就绪（或凭据更新）后，custom-sssai 露出模型并刷新到 route 下拉。
    credentialsReady = true
    for (const fn of injectWaiters.get('credentials') ?? []) fn(ctx)
    await new Promise(r => setTimeout(r, 80))
    assert.deepEqual(routeValuesOf(), [
      '',
      'antigravity/gemini-4-neon',
      'custom-sssai/glm-5.3',
      'deepseek-official/deepseek-chat',
    ])
  } finally {
    dispose()
  }
})

test('buildChoiceField：候选去重且保序，空串是合法成员', () => {
  const field = buildChoiceField(Z, ['b', 'a', 'b'], 'current', '')
  const graph = field.toJSON()
  const unionNode = Object.values(graph.refs).find(node => node.type === 'union')
  const values = unionNode.list.map(id => graph.refs[id].value)
  assert.deepEqual(values, ['', 'current', 'b', 'a'])
})

test('选项标签：每个 const 成员自带双语 description（App 靠它显示中文）', () => {
  // App 的 `commonValueLabels` 只认识 low/medium/high 等少数值，
  // minimax / breakthrough / minimal / xhigh 都不在里面 → 必须自己给标签。
  const field = buildChoiceField(Z, [
    { value: 'minimax', zh: '节点把关', en: 'Checkpoint review' },
    { value: 'breakthrough', zh: '疑难会诊', en: 'Hard-case consultation' },
  ], '', 'minimax')
  const graph = field.toJSON()
  const unionNode = Object.values(graph.refs).find(node => node.type === 'union')
  const members = unionNode.list.map(id => graph.refs[id])
  const byValue = new Map(members.map(node => [node.value, node]))
  assert.equal(byValue.get('minimax').meta.description.zh, '节点把关')
  assert.equal(byValue.get('minimax').meta.description.en, 'Checkpoint review')
  assert.equal(byValue.get('breakthrough').meta.description.zh, '疑难会诊')
  // 空串没有标签：App 自己会显示「未设置」。
  assert.equal(byValue.get('').meta.description, undefined)
})

test('选项顺序：空串（「未设置」）排第一，当前值次之', () => {
  const field = buildChoiceField(Z, ['b', 'a'], 'b', 'minimax')
  const graph = field.toJSON()
  const unionNode = Object.values(graph.refs).find(node => node.type === 'union')
  const values = unionNode.list.map(id => graph.refs[id].value)
  assert.equal(values[0], '', '空串必须是第一个')
  assert.deepEqual(values, ['', 'b', 'minimax', 'a'])
})

test('apply：loader.locate 返回 include:consult-advisor 时仍按 consult-advisor 写入，且启动能从 route 回填 provider/model', async () => {
  const { apply } = await import('../index.js')
  const listeners = new Map()
  let state = { route: 'qoder/qoder_pro', provider: '', model: '' }
  const raw = {
    enabled: { get: () => true },
    route: { get: () => state.route },
    provider: { get: () => state.provider },
    model: { get: () => state.model },
    reasoningEffort: { get: () => 'high' },
    strategy: { get: () => 'minimax' },
    reviewEverySteps: { get: () => 10 },
    scope: { get: () => 'all' },
    mainModels: { get: () => [] },
  }

  let settingsReady = false
  const mutatedNamespaces = []
  const settings = {
    invalidate() {},
    async mutate(ns, ops) {
      mutatedNamespaces.push(ns)
      if (ns !== 'consult-advisor') throw new Error(`No configurable plugin entry "${ns}"`)
      for (const op of ops) {
        if (op.op === 'set' && op.path.length === 1) state[op.path[0]] = op.value
        if (op.op === 'unset' && op.path.length === 1) state[op.path[0]] = ''
      }
      for (const fn of listeners.get('loader/volatile-update') ?? []) fn(ops.map(op => op.path))
    },
  }

  const injectWaiters = new Map()
  const ctx = {
    llm: fakeLlm({ providers: CATALOG_PROVIDERS, models: CATALOG_MODELS }),
    // 只有 loader.locate 返回带前缀 id，且无 fiber.entry，验证剥前缀回退。
    loader: { locate: () => 'include:consult-advisor' },
    tools: { include: () => () => {} },
    userQuestions: {},
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    commands: { register: () => () => {} },
    get: name => (name === 'settings' && settingsReady ? settings : undefined),
    inject(deps, fn) {
      const key = Array.isArray(deps) ? deps.join(',') : String(deps)
      if (!injectWaiters.has(key)) injectWaiters.set(key, [])
      injectWaiters.get(key).push(fn)
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
  }

  const dispose = apply(ctx, raw)
  try {
    await new Promise(r => setTimeout(r, 20))
    // settings 尚未挂载时无法写回；挂载后应按 'consult-advisor' 成功回填 provider/model。
    assert.equal(state.provider, '')
    settingsReady = true
    for (const fn of injectWaiters.get('settings') ?? []) fn(ctx)
    await new Promise(r => setTimeout(r, 30))

    assert.deepEqual(mutatedNamespaces, ['consult-advisor'])
    assert.equal(state.provider, 'qoder')
    assert.equal(state.model, 'qoder_pro')
  } finally {
    dispose()
  }
})

test('apply：raw provider/model 为空时在 DSH Go 选 route 必须真正回写 provider/model', async () => {
  const { apply } = await import('../index.js')
  const listeners = new Map()
  let state = { enabled: true, finalReview: true, route: '', provider: '', model: '', reasoningEffort: '', strategy: 'minimax' }
  const raw = {
    enabled: { get: () => state.enabled },
    finalReview: { get: () => state.finalReview },
    route: { get: () => state.route },
    provider: { get: () => state.provider },
    model: { get: () => state.model },
    reasoningEffort: { get: () => state.reasoningEffort },
    strategy: { get: () => state.strategy },
    reviewEverySteps: { get: () => 10 },
    scope: { get: () => 'all' },
    mainModels: { get: () => [] },
  }

  const stripRegistrations = []
  const refreshedPanels = []
  const panels = new Map()
  const dshGo = {
    strip(id) {
      stripRegistrations.push(id)
    },
    panel(id, def) {
      panels.set(id, def)
    },
    refresh(id) {
      refreshedPanels.push(id)
    },
  }

  const mutateCalls = []
  const settings = {
    invalidate() {},
    async mutate(ns, ops) {
      mutateCalls.push({ ns, ops })
      if (ns !== 'consult-advisor') throw new Error(`No configurable plugin entry "${ns}"`)
      for (const op of ops) {
        if (op.op === 'set' && op.path.length === 1) state[op.path[0]] = op.value
        if (op.op === 'unset' && op.path.length === 1) state[op.path[0]] = ''
      }
      for (const fn of listeners.get('loader/volatile-update') ?? []) fn(ops.map(op => op.path))
    },
  }

  const ctx = {
    llm: fakeLlm({ providers: CATALOG_PROVIDERS, models: CATALOG_MODELS }),
    loader: { locate: () => 'include:consult-advisor' },
    fiber: { entry: { id: 'include:consult-advisor', options: { id: 'consult-advisor' } } },
    tools: { include: () => () => {} },
    userQuestions: {},
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    commands: { register: () => () => {} },
    get: name => (name === 'settings' ? settings : undefined),
    inject(deps, fn) {
      if (Array.isArray(deps) && deps.includes('dshGo')) fn({ ...ctx, dshGo })
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
  }

  const dispose = apply(ctx, raw)
  try {
    await new Promise(r => setTimeout(r, 20))
    assert.deepEqual(stripRegistrations, [], '插件不再注册 composer.strip：输入框只保留下面那个「顾问」胶囊')
    assert.ok(panels.has('advisor-stats'))
    assert.ok(panels.has('advisor-model'))

    // 模拟用户在 DSH Go 原生设置页从空值首次选择 route -> qoder/qoder_pro。
    state.route = 'qoder/qoder_pro'
    for (const fn of listeners.get('loader/volatile-update') ?? []) fn([['route']])
    await new Promise(r => setTimeout(r, 30))

    assert.equal(state.provider, 'qoder', '必须真正把 provider 落盘写入，不能被 normalizeConfig 派生值掩盖')
    assert.equal(state.model, 'qoder_pro', '必须真正把 model 落盘写入')
    assert.ok(mutateCalls.length >= 1)

    // 有 sessionId 时，面板动作直接在当前对话执行 /advisor 命令，绝不写全局配置。
    const statsPanel = panels.get('advisor-stats')
    const modelPanel = panels.get('advisor-model')
    const assertSessionCommand = async (label, panel, action, event, expectedArgs) => {
      const writesBefore = mutateCalls.length
      const stateBefore = { ...state }
      const res = await panel.actions[action]({ sessionId: 's1' }, event)
      assert.equal(mutateCalls.length, writesBefore, `${label} 不得触发任何全局写入`)
      assert.deepEqual(state, stateBefore, `${label} 不得修改全局配置`)
      assert.ok(Array.isArray(res) && res.length <= 4, `${label} 效果数组不得超过 4 项`)
      assert.deepEqual(res[0], { type: 'command', name: 'advisor', args: expectedArgs }, `${label} 命令映射不正确`)
      assert.ok(res.some(effect => effect.type === 'refresh'), `${label} 必须刷新当前面板`)
      for (const effect of res) {
        if (effect.type === 'toast') assert.ok(effect.text.length <= 40, `${label} toast 超过 40 字符: ${effect.text}`)
      }
      return res
    }

    await assertSessionCommand('stats/advisor-strategy', statsPanel, 'advisor-strategy', { value: { value: 'breakthrough' } }, 'session strategy breakthrough')
    await assertSessionCommand('stats/toggle-enabled', statsPanel, 'toggle-enabled', undefined, 'session on')
    await assertSessionCommand('model/toggle-enabled', modelPanel, 'toggle-enabled', { value: false }, 'session off')
    await assertSessionCommand('model/toggle-final-review', modelPanel, 'toggle-final-review', { value: false }, 'session finalReview off')
    await assertSessionCommand('model/advisor-strategy', modelPanel, 'advisor-strategy', { value: { value: 'minimax' } }, 'session strategy minimax')
    await assertSessionCommand('stats/advisor-final-review', statsPanel, 'advisor-final-review', { value: { value: 'off' } }, 'session finalReview off')

    // 推理强度改为会话级命令，不再写全局配置。
    const mutateBeforeEffort = mutateCalls.length
    const efRes = await statsPanel.actions['advisor-effort']({ sessionId: 's1' }, { value: { value: 'high' } })
    assert.equal(mutateCalls.length, mutateBeforeEffort)
    assert.equal(state.reasoningEffort, '')
    assert.deepEqual(efRes[0], { type: 'command', name: 'advisor', args: 'session reasoningEffort high' })
    assert.ok(Array.isArray(efRes) && efRes.some(e => e.type === 'refresh'))
    const efReset = await statsPanel.actions['advisor-effort']({ sessionId: 's1' }, { value: { value: '__default__' } })
    assert.equal(state.reasoningEffort, '')
    assert.deepEqual(efReset[0], { type: 'command', name: 'advisor', args: 'session reasoningEffort clear' })
    assert.ok(refreshedPanels.includes('advisor-stats'))

    await assertSessionCommand('model/advisor-provider', modelPanel, 'advisor-provider', { args: { value: 'antigravity' } }, 'session model antigravity/gemini-4-neon')
    await assertSessionCommand('model/advisor-model', modelPanel, 'advisor-model', { args: { value: 'mmodel_latest' } }, 'session model qoder/mmodel_latest')

    // 无 sessionId 时所有会话级动作只返回短 toast，不写全局。
    for (const [panel, action, event] of [
      [statsPanel, 'toggle-enabled', undefined],
      [statsPanel, 'advisor-strategy', { value: { value: 'proactive' } }],
      [statsPanel, 'advisor-effort', { value: { value: 'high' } }],
      [statsPanel, 'advisor-final-review', { value: { value: 'on' } }],
      [modelPanel, 'toggle-enabled', { value: true }],
      [modelPanel, 'toggle-final-review', { value: true }],
      [modelPanel, 'advisor-strategy', { value: { value: 'minimax' } }],
      [modelPanel, 'advisor-effort', { value: { value: 'high' } }],
      [modelPanel, 'advisor-provider', { args: { value: 'antigravity' } }],
      [modelPanel, 'advisor-model', { args: { value: 'gemini-4-neon' } }],
    ]) {
      const writesBefore = mutateCalls.length
      const stateBefore = { ...state }
      const res = await panel.actions[action](undefined, event)
      assert.equal(mutateCalls.length, writesBefore, `${action} 无 sessionId 不得写全局`)
      assert.deepEqual(state, stateBefore)
      assert.ok(Array.isArray(res) && res.length === 1 && res[0].type === 'toast')
      assert.ok(res[0].text.length <= 40)
      assert.match(res[0].text, /具体对话/)
    }

    // 与命令解析器联动核对：toast 中广播的每条命令均须能被 parseAdvisorCommand 正确解析。
    const commandCases = [
      ['on', { action: 'on' }],
      ['off', { action: 'off' }],
      ['session strategy minimax', { action: 'session', session: { kind: 'strategy', value: 'minimax' } }],
      ['session strategy breakthrough', { action: 'session', session: { kind: 'strategy', value: 'breakthrough' } }],
      ['session strategy proactive', { action: 'session', session: { kind: 'strategy', value: 'proactive' } }],
      ['session finalReview on', { action: 'session', session: { kind: 'finalReview', value: true } }],
      ['session finalReview off', { action: 'session', session: { kind: 'finalReview', value: false } }],
      ['models', { action: 'models' }],
      ['antigravity/gemini-4-neon', { action: 'set', provider: 'antigravity', model: 'gemini-4-neon' }],
    ]
    for (const [args, expected] of commandCases) {
      assert.deepEqual(parseAdvisorCommand(args), expected, `/advisor ${args} 解析结果不一致`)
    }

    // package.json 清单里的输入框胶囊直接打开全屏 page 形态的 advisor-model 而不是统计面板。
    const { readFileSync } = await import('node:fs')
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
    assert.equal(pkg.dshGo.contributes['composer.actions'][0].effect.page, 'panel:advisor-model')
    const modelPanelMeta = pkg.dshGo.contributes.panels.find(p => p.id === 'advisor-model')
    assert.equal(modelPanelMeta?.presentation, 'page')
  } finally {
    dispose()
  }
})

test('DSH Go 视图文案：统计页脚说明手机端可直接控制当前对话，超 50 项截断提示引导 /advisor 命令', () => {
  const statsView = advisorPanelView(CONFIG, { totalCalls: 0 }, { sessionCount: 0 })
  const footer = statsView.children[statsView.children.length - 1]
  assert.equal(footer.type, 'text')
  assert.ok(!footer.text.includes('所有修改直接写入全局配置'))
  assert.ok(footer.text.includes('/advisor'))
  assert.ok(footer.text.includes('均按当前对话生效'))
  assert.ok(!footer.text.includes('推理强度写入全局配置'))
  assert.ok(footer.text.includes('统计仅含聚合数字'))

  const manyProviders = Array.from({ length: 52 }, (_, i) => ({
    id: `p${i}`,
    name: `Provider ${i}`,
    models: [{ id: `m${i}`, name: `Model ${i}` }],
  }))
  const providersView = advisorModelPickerView(CONFIG, manyProviders, { step: 'providers' })
  const providersFlat = JSON.stringify(providersView)
  assert.ok(providersFlat.includes('/advisor <provider>/<model>'))
  assert.ok(!providersFlat.includes('官方网页版'))

  const manyModels = [{
    id: 'qoder',
    name: 'Qoder',
    models: Array.from({ length: 52 }, (_, i) => ({ id: `m${i}`, name: `Model ${i}` })),
  }]
  const modelsView = advisorModelPickerView(CONFIG, manyModels, { step: 'models' })
  const modelsFlat = JSON.stringify(modelsView)
  assert.ok(modelsFlat.includes('/advisor <provider>/<model>'))
  assert.ok(!modelsFlat.includes('官方网页版'))
})

function findViewNodes(node, predicate, out = []) {
  if (node === null || typeof node !== 'object') return out
  if (predicate(node)) out.push(node)
  if (Array.isArray(node)) {
    for (const item of node) findViewNodes(item, predicate, out)
  } else {
    for (const value of Object.values(node)) findViewNodes(value, predicate, out)
  }
  return out
}

const DSH_GO_CATALOG = [
  { id: 'qoder', name: 'Qoder', models: [{ id: 'mmodel_latest', name: 'MMODEL Latest' }] },
  { id: 'alt', name: 'Alt', models: [{ id: 'alt-m', name: 'Alt M' }] },
  { id: 'empty', name: 'Empty', models: [] },
]

const DSH_GO_SESSION = {
  enabled: true,
  provider: 'qoder',
  model: 'mmodel_latest',
  strategy: 'breakthrough',
  reasoningEffort: 'high',
  finalReview: true,
}

function makeDshGoHostHarness({ session = DSH_GO_SESSION, main = { provider: 'other', model: 'main' }, catalog = DSH_GO_CATALOG } = {}) {
  const panels = new Map()
  const refreshes = []
  const writeCalls = []
  const globalOld = {
    enabled: true,
    provider: 'global-old',
    model: 'old-m',
    strategy: 'minimax',
    reasoningEffort: 'low',
    finalReview: true,
  }
  const dshGo = {
    panel(id, def) { panels.set(id, def) },
    refresh(id) { refreshes.push(id) },
  }
  const ctx = { dshGo, on: () => () => {} }
  const host = createDshGoHost({
    readConfig: () => ({ ...globalOld }),
    readSessionConfig: sessionId => sessionId === 'sess'
      ? { ...session, hasSession: true }
      : { ...globalOld, enabled: false, finalReview: false, hasSession: false },
    readMainModel: sessionId => sessionId === 'sess' ? main : undefined,
    readStats: () => ({ totalCalls: 0 }),
    readGlobalStats: () => ({ sessionCount: 0 }),
    buildStatsText,
    readCatalog: async () => ({ groups: catalog }),
    writeGlobal: async patch => {
      writeCalls.push(patch)
      return true
    },
  })
  const dispose = host.register(ctx)
  return { panels, refreshes, writeCalls, host, dispose }
}

test('DSH Go 读取会话态：双面板 view/data 使用当前对话配置，不串读全局旧态', async () => {
  const h = makeDshGoHostHarness()
  try {
    const statsPanel = h.panels.get('advisor-stats')
    const modelPanel = h.panels.get('advisor-model')
    const statsView = await statsPanel.view({ sessionId: 'sess' })
    const statsFlat = JSON.stringify(statsView)
    assert.ok(statsFlat.includes('qoder/mmodel_latest'))
    assert.ok(!statsFlat.includes('global-old/old-m'), '不得把全局旧路由显示成当前对话路由')
    assert.ok(statsFlat.includes('疑难会诊'))
    assert.ok(statsFlat.includes('high'))
    const finalReviewOption = findViewNodes(statsView, n => n.type === 'options' && n.id === 'advisor-final-review')[0]
    assert.equal(finalReviewOption.selected, 'on')

    const statsData = []
    statsPanel.data({ sessionId: 'sess' }, data => statsData.push(data))
    assert.equal(statsData[0].enabled, true)
    assert.equal(statsData[0].provider, 'qoder')
    assert.equal(statsData[0].model, 'mmodel_latest')
    assert.equal(statsData[0].strategy, 'breakthrough')
    assert.equal(statsData[0].reasoningEffort, 'high')
    assert.equal(statsData[0].finalReview, true)
    assert.equal(statsData[0].sameModelAsMain, false)
    assert.equal(statsData[0].hasSession, true)

    const modelView = await modelPanel.view({ sessionId: 'sess' })
    const modelFlat = JSON.stringify(modelView)
    assert.ok(modelFlat.includes('MMODEL Latest'))
    assert.ok(!modelFlat.includes('global-old'))
    const frToggle = findViewNodes(modelView, n => n.type === 'toggle' && n.bind === 'data.finalReview')[0]
    assert.equal(frToggle.value, true)
    const enabledToggle = findViewNodes(modelView, n => n.type === 'toggle' && n.bind === 'data.enabled')[0]
    assert.equal(enabledToggle.value, true)
    const modelData = []
    const cleanup = modelPanel.data({ sessionId: 'sess' }, data => modelData.push(data))
    assert.equal(modelData[0].enabled, true)
    assert.equal(modelData[0].provider, 'qoder')
    assert.equal(modelData[0].model, 'mmodel_latest')
    assert.equal(modelData[0].strategy, 'breakthrough')
    assert.equal(modelData[0].reasoningEffort, 'high')
    assert.equal(modelData[0].finalReview, true)
    assert.equal(modelData[0].sameModelAsMain, false)
    assert.equal(modelData[0].hasSession, true)
    cleanup?.()

    const noSessionStats = await statsPanel.view(undefined)
    assert.ok(JSON.stringify(noSessionStats).includes('顾问开关'))
    const noSessionData = []
    statsPanel.data(undefined, data => noSessionData.push(data))
    assert.equal(noSessionData[0].enabled, false, '无 sessionId 不得把旧全局 enabled 伪装成已开启')
    assert.equal(noSessionData[0].finalReview, false)
    assert.equal(noSessionData[0].sameModelAsMain, false)
    assert.equal(noSessionData[0].hasSession, false)

    h.host.notifyConfigChanged()
    assert.ok(h.refreshes.includes('advisor-stats'))
    assert.ok(h.refreshes.includes('advisor-model'))
  } finally {
    h.dispose()
  }
})

test('DSH Go 同模型冲突：开启时双面板显示醒目 warn 提示；异构模型不显示', async () => {
  const same = makeDshGoHostHarness({ main: { provider: 'qoder', model: 'mmodel_latest' } })
  try {
    const statsPanel = same.panels.get('advisor-stats')
    const modelPanel = same.panels.get('advisor-model')
    const statsView = await statsPanel.view({ sessionId: 'sess' })
    const modelView = await modelPanel.view({ sessionId: 'sess' })
    for (const view of [statsView, modelView]) {
      const warnings = findViewNodes(view, n => n.type === 'text' && n.tone === 'warn' && n.text === SAME_MODEL_WARNING_TEXT)
      assert.equal(warnings.length, 1, '两个面板都必须有同模型 warn 提示行')
    }
    const statsData = []
    statsPanel.data({ sessionId: 'sess' }, data => statsData.push(data))
    const modelData = []
    const cleanup = modelPanel.data({ sessionId: 'sess' }, data => modelData.push(data))
    assert.equal(statsData[0].sameModelAsMain, true)
    assert.equal(modelData[0].sameModelAsMain, true)
    cleanup?.()
  } finally {
    same.dispose()
  }

  const hetero = makeDshGoHostHarness({ main: { provider: 'other', model: 'main' } })
  try {
    const statsView = await hetero.panels.get('advisor-stats').view({ sessionId: 'sess' })
    const modelView = await hetero.panels.get('advisor-model').view({ sessionId: 'sess' })
    assert.ok(!JSON.stringify(statsView).includes(SAME_MODEL_WARNING_TEXT))
    assert.ok(!JSON.stringify(modelView).includes(SAME_MODEL_WARNING_TEXT))
  } finally {
    hetero.dispose()
  }
})

test('DSH Go 面板动作：有 sessionId 时双面板映射为会话级 /advisor 命令，不写全局且协议限额合规', async () => {
  const h = makeDshGoHostHarness()
  try {
    await h.panels.get('advisor-model').view({ sessionId: 'sess' })
    const cases = [
      ['advisor-stats', 'toggle-enabled', undefined, 'session off'],
      ['advisor-model', 'toggle-enabled', undefined, 'session off'],
      ['advisor-stats', 'advisor-strategy', { value: { value: 'proactive' } }, 'session strategy proactive'],
      ['advisor-model', 'advisor-strategy', { value: { value: 'minimax' } }, 'session strategy minimax'],
      ['advisor-model', 'advisor-strategy', { value: { value: 'proactive' } }, 'session strategy proactive'],
      ['advisor-model', 'advisor-strategy', { value: { value: 'breakthrough' } }, 'session strategy breakthrough'],
      ['advisor-stats', 'advisor-final-review', { value: { value: 'off' } }, 'session finalReview off'],
      ['advisor-model', 'toggle-final-review', { value: false }, 'session finalReview off'],
      ['advisor-stats', 'advisor-effort', { value: { value: 'low' } }, 'session reasoningEffort low'],
      ['advisor-stats', 'advisor-effort', { value: { value: '__default__' } }, 'session reasoningEffort clear'],
      ['advisor-stats', 'advisor-effort', { value: { value: 'off' } }, 'session reasoningEffort off'],
      ['advisor-stats', 'advisor-effort', { value: { value: 'max' } }, 'session reasoningEffort max'],
      ['advisor-model', 'advisor-effort', { value: { value: 'xhigh' } }, 'session reasoningEffort xhigh'],
      ['advisor-model', 'advisor-effort', { value: { value: 'off' } }, 'session reasoningEffort off'],
      ['advisor-model', 'advisor-effort', { value: { value: 'max' } }, 'session reasoningEffort max'],
      ['advisor-model', 'advisor-provider', { args: { value: 'alt' } }, 'session model alt/alt-m'],
      ['advisor-model', 'advisor-model', { args: { value: 'mmodel_latest' } }, 'session model qoder/mmodel_latest'],
    ]
    for (const [panelId, action, event, expectedArgs] of cases) {
      const before = h.writeCalls.length
      const res = await h.panels.get(panelId).actions[action]({ sessionId: 'sess' }, event)
      assert.equal(h.writeCalls.length, before, `${panelId}/${action} 不得写全局配置`)
      assert.ok(Array.isArray(res) && res.length <= 4, `${panelId}/${action} effects 不得超过 4`)
      assert.deepEqual(res[0], { type: 'command', name: 'advisor', args: expectedArgs })
      assert.ok(res.some(effect => effect.type === 'refresh'))
      assert.ok(res.some(effect => effect.type === 'refresh' && typeof effect.id === 'string'))
      const toasts = res.filter(effect => effect.type === 'toast')
      assert.equal(toasts.length, 1)
      assert.ok(toasts[0].text.length <= 40, `toast 超过 40 字符: ${toasts[0].text}`)
    }
  } finally {
    h.dispose()
  }
})

test('DSH Go 开启与空目录边界：未开有模型发单条 session on，未选模型只提示，0 模型服务只提示', async () => {
  const off = makeDshGoHostHarness({ session: { ...DSH_GO_SESSION, enabled: false } })
  try {
    await off.panels.get('advisor-model').view({ sessionId: 'sess' })
    for (const panelId of ['advisor-stats', 'advisor-model']) {
      const res = await off.panels.get(panelId).actions['toggle-enabled']({ sessionId: 'sess' })
      assert.deepEqual(res[0], { type: 'command', name: 'advisor', args: 'session on' })
      assert.ok(res.length <= 4)
    }
    const noModels = await off.panels.get('advisor-model').actions['advisor-provider']({ sessionId: 'sess' }, { args: { value: 'empty' } })
    assert.ok(Array.isArray(noModels) && noModels.length === 1 && noModels[0].type === 'toast')
    assert.ok(noModels[0].text.length <= 40)
    assert.match(noModels[0].text, /暂无可用模型/)
    assert.equal(off.writeCalls.length, 0)
  } finally {
    off.dispose()
  }

  const noModel = makeDshGoHostHarness({ session: { ...DSH_GO_SESSION, enabled: false, provider: '', model: '' } })
  try {
    for (const panelId of ['advisor-stats', 'advisor-model']) {
      const res = await noModel.panels.get(panelId).actions['toggle-enabled']({ sessionId: 'sess' })
      assert.ok(Array.isArray(res) && res.length === 1 && res[0].type === 'toast')
      assert.equal(res[0].text, '请先选择本对话顾问模型')
      assert.ok(res[0].text.length <= 40)
    }
    assert.equal(noModel.writeCalls.length, 0)
  } finally {
    noModel.dispose()
  }
})

test('DSH Go 无 sessionId 安全降级：所有会话级动作只返回短 toast，不写全局也不发命令', async () => {
  const h = makeDshGoHostHarness()
  try {
    await h.panels.get('advisor-model').view({ sessionId: 'sess' })
    const cases = [
      ['advisor-stats', 'toggle-enabled', undefined],
      ['advisor-stats', 'advisor-strategy', { value: { value: 'proactive' } }],
      ['advisor-model', 'advisor-strategy', { value: { value: 'minimax' } }],
      ['advisor-stats', 'advisor-effort', { value: { value: 'high' } }],
      ['advisor-stats', 'advisor-final-review', { value: { value: 'on' } }],
      ['advisor-model', 'toggle-enabled', { value: true }],
      ['advisor-model', 'toggle-final-review', { value: true }],
      ['advisor-model', 'advisor-effort', { value: { value: 'high' } }],
      ['advisor-model', 'advisor-effort', { value: { value: 'off' } }],
      ['advisor-model', 'advisor-effort', { value: { value: 'max' } }],
      ['advisor-model', 'advisor-provider', { args: { value: 'alt' } }],
      ['advisor-model', 'advisor-model', { args: { value: 'mmodel_latest' } }],
    ]
    for (const [panelId, action, event] of cases) {
      const res = await h.panels.get(panelId).actions[action](undefined, event)
      assert.ok(Array.isArray(res) && res.length === 1 && res[0].type === 'toast', `${panelId}/${action} 应降级为单条 toast`)
      assert.ok(res[0].text.length <= 40)
      assert.equal(res[0].text, '请在具体对话内打开顾问面板操作')
      assert.equal(res.some(effect => effect.type === 'command'), false, `${panelId}/${action} 不得发命令`)
    }
    assert.equal(h.writeCalls.length, 0)
  } finally {
    h.dispose()
  }
})

test('DSH Go toggle-enabled：双面板均尊重目标布尔值，不把 false 反向发成 session on', async () => {
  for (const enabled of [false, true]) {
    const h = makeDshGoHostHarness({ session: { ...DSH_GO_SESSION, enabled } })
    try {
      for (const panelId of ['advisor-stats', 'advisor-model']) {
        const cases = [
          [{ value: false }, 'session off'],
          [{ value: true }, 'session on'],
          [undefined, enabled ? 'session off' : 'session on'],
        ]
        for (const [event, expectedArgs] of cases) {
          const res = await h.panels.get(panelId).actions['toggle-enabled']({ sessionId: 'sess' }, event)
          assert.deepEqual(res[0], { type: 'command', name: 'advisor', args: expectedArgs },
            `enabled=${enabled} ${panelId} event=${JSON.stringify(event)} 应发 ${expectedArgs}`)
          assert.ok(Array.isArray(res) && res.length <= 4)
          const toast = res.find(effect => effect.type === 'toast')
          assert.ok(toast && toast.text.length <= 40)
        }
      }
      assert.equal(h.writeCalls.length, 0)
    } finally {
      h.dispose()
    }
  }
})

test('DSH Go 协议文案：host.js 中所有 toast 常量长度严格 ≤ 40 字符', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('../src/dsh-go/host.js', import.meta.url), 'utf8')
  const texts = [...source.matchAll(/const TOAST_[A-Z_]+ = '([^']+)'/g)].map(match => match[1])
  assert.ok(texts.length >= 10)
  for (const text of texts) {
    assert.ok(text.length <= 40, `toast 超过 40 字符（${text.length}）: ${text}`)
  }
})
