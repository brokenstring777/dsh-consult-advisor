/**
 * 把 provider / model 字段改成「运行时 union」，让 DSH Go 的原生配置表单
 * 把它们画成**真正的下拉选择器**。
 *
 * 为什么需要这一层（已核实的 dsh-go 行为）：
 * - dsh-go 的原生插件配置页渲染的是插件 `Config` 的 schema。
 * - `app/lib/state/engine_settings/schema_fields.dart` 的 `kindOf()`：字段是
 *   `union` 且全部成员都是 `const` 时 → `enumValues` 非空 → `FieldKind.choice`
 *   → 画成选择器；是 `string` → `FieldKind.text` → 只能手填。
 * - `packages/dsh_client/lib/src/engine_settings_api.dart` 的 `enumValues`：
 *   union 成员全是 const 时返回它们的值，否则返回 null。
 *
 * 所以「读取目前支持的模型」在这条链路上唯一的表达方式就是 **union-of-consts**。
 * （dsh-media 的 `profile: z.union(PROFILES)`、`responseFormat:
 * z.union(['', 'url', 'b64_json'])` 就是同一个机制。）
 *
 * 三个必须守住的不变量：
 * 1. **当前值必须在 union 里**。宿主用同一份 schema 校验 profile 配置
 *    （`fiber.resolveConfig`），模型下线后若当前值不在 union 里，
 *    宿主会拒绝加载插件（配置变非法值）。因此 union = 目录里的值 ∪ 当前值。
 * 2. **空串必须是一个合法成员**。这些字段的默认值就是空串（「未设置」），
 *    不在 union 里的话插件加载时校验就过不去。
 * 3. **不能把目录塞进静态 schema**。目录是运行时才知道的，静态 union 会在
 *    模型变化后过期；这里改为在插件 `apply()` 时按 `ctx.llm` 的实时目录重建。
 *
 * 宿主每次 `settings.describe()` 都会重新 `schema.toJSON()`，而 dsh-go bridge
 * 读 schema 也走同一条路（`graphOf(schema)` → `schema.toJSON()`），所以重建后
 * 下一次读到的就是新的 union。
 */

/**
 * 造一个 union-of-consts 字段。
 *
 * 选项的显示名来自**每个 const 节点自己的 `description`**（DSH Go 的
 * `app/lib/state/engine_settings/schema_fields.dart` 的 `_optionLabel`：
 * 先看 const 的 description，再退回 App 的 `commonValueLabels`，最后才显示原值）。
 * `commonValueLabels` 只认识 auto/enabled/low/medium/high 等少数几个值，
 * `minimax` / `breakthrough` / `minimal` / `xhigh` 都不在里面——所以每个成员
 * 都必须自带双语 description，否则下拉里就是英文原值。
 *
 * @param {object} z schemastery 的 `z`。
 * @param {Array<string|{value: string, zh: string, en: string}>} values 候选值。
 * @param {string} current 当前配置值（一定要包含在候选里）。
 * @param {string} fallback 默认值。
 * @param {{description?: object, allowEmpty?: boolean, emptyLabel?: {zh: string, en: string}}} [meta] 字段元信息。
 * @returns {object} schemastery 字段 schema。
 */
export function buildChoiceField(z, values, current, fallback, meta = {}) {
  const allowEmpty = meta.allowEmpty !== false
  const emptyLabel = meta.emptyLabel && typeof meta.emptyLabel === 'object' ? meta.emptyLabel : undefined
  /** @type {Map<string, {zh: string, en: string}>} */
  const labels = new Map()
  /** @type {string[]} */
  const plain = []
  for (const entry of values) {
    if (entry === null || entry === undefined) continue
    if (typeof entry === 'string') {
      plain.push(entry)
      continue
    }
    if (typeof entry !== 'object') continue
    const value = typeof entry.value === 'string' ? entry.value : ''
    if (value === '') continue
    plain.push(value)
    labels.set(value, { zh: entry.zh ?? entry.value, en: entry.en ?? entry.value })
  }

  const unique = []
  const seen = new Set()
  // 顺序：空串（「未设置」）永远第一，其余按当前值 → fallback → 目录顺序。
  // 空串排在中间会让下拉看起来像乱序（App 把空串显示成「未设置」）。
  const ordered = allowEmpty ? ['', current, fallback, ...plain] : [current, fallback, ...plain]
  for (const value of ordered) {
    if (typeof value !== 'string') continue
    if (value === '' && !allowEmpty) continue
    if (seen.has(value)) continue
    seen.add(value)
    unique.push(value)
  }
  if (unique.length === 0) unique.push(fallback)

  let field = z.union(unique.map(value => {
    const member = z.const(value)
    if (value === '' && emptyLabel !== undefined) {
      return member.description({ zh: emptyLabel.zh ?? '', en: emptyLabel.en ?? '' })
    }
    const label = labels.get(value)
    // 空串默认是「未设置」，App 自己会翻译（commonNotSet），不用我们给标签。
    if (label === undefined) return member
    return member.description({ zh: label.zh, en: label.en })
  }))
  field = field.default(fallback)
  field = field.volatile()
  const { allowEmpty: _ignored, emptyLabel: _ignoredEmptyLabel, ...rest } = meta
  for (const [key, value] of Object.entries(rest)) {
    field = typeof field[key] === 'function' ? field[key](value) : field
  }
  return field
}

/**
 * 把 provider / model 拼成组合路由键（`"provider/model"`）。
 * @param {string} provider 提供方 id。
 * @param {string} model 模型 id。
 * @returns {string} 组合键；不完整时返回空串。
 */
export function joinRoute(provider, model) {
  const p = typeof provider === 'string' ? provider.trim() : ''
  const m = typeof model === 'string' ? model.trim() : ''
  return p !== '' && m !== '' ? `${p}/${m}` : ''
}

/**
 * 拆解组合路由键（`"provider/model"`）。
 * @param {string} route 组合路由键。
 * @returns {{provider: string, model: string}} 提供方与模型 id。
 */
export function splitRoute(route) {
  if (typeof route !== 'string') return { provider: '', model: '' }
  const trimmed = route.trim()
  const slash = trimmed.indexOf('/')
  if (slash <= 0 || slash === trimmed.length - 1) return { provider: '', model: '' }
  return { provider: trimmed.slice(0, slash), model: trimmed.slice(slash + 1) }
}

/**
 * 生成不超过 DSH Go 18 字符标题上限的选项标签。
 *
 * DSH Go `_optionLabel` 超过 18 个字符时会走 `leadingPhrase`（遇到 `（`/`(`/`：`
 * 会截断成前缀）或退回原始 value。这里先去掉会触发截断的中文/英文括号与冒号；
 * 若仍超过 18 字符则返回 `undefined`，让 DSH Go 完整显示原始 `provider/model`。
 *
 * @param {string} providerName 提供方显示名。
 * @param {string} modelName 模型显示名。
 * @returns {string|undefined} 标签文本；超长时返回 undefined。
 */
export function formatRouteLabel(providerName, modelName) {
  const clean = text => String(text ?? '')
    .replace(/[（(：:；;。\n]/g, ' ')
    .replace(/[）)]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const p = clean(providerName)
  const m = clean(modelName)
  if (p === '' || m === '') return undefined
  const runesOf = text => [...text].length

  const direct = `${p}/${m}`
  if (runesOf(direct) <= 18) return direct

  // 去掉模型名里与提供方首词重复的前缀（如 `Claude原生协议` + `Claude Opus 5`）。
  const pHead = p.split(/\s+/)[0] ?? ''
  let dedupM = m
  if (pHead.length >= 2 && m.toLowerCase().startsWith(pHead.toLowerCase())) {
    const rest = m.slice(pHead.length).trim()
    if (rest.length > 0) dedupM = rest
  }
  const compactP = p.replace(/\s+/g, '')
  for (const cand of [`${p}/${dedupM}`, `${compactP}/${dedupM}`]) {
    if (runesOf(cand) <= 18) return cand
  }
  return undefined
}

/**
 * 按宿主当前的模型目录，重建 `route` 的 schema，并保持 `provider` / `model` 隐藏。
 *
 * `route` 已对 DSH Go 原生设置页隐藏，仅保留旧 profile 兼容读取与校验；
 * 两个重建分支都必须显式链式调用 `.hidden()`，避免运行时覆盖静态 Config 的隐藏标记。
 * 原有 union-of-consts、当前值成员与 `provider` / `model` 同步逻辑保持不变。
 *
 * @param {object} z schemastery 的 `z`。
 * @param {object} config 插件的 Config schema（就地改它的 dict）。
 * @param {{route?: string, provider: string, model: string}} current 当前配置值。
 * @param {Array<object>} groups 宿主模型目录分组。
 * @returns {{providerCount: number, modelCount: number}} 候选数量。
 */
export function applyDynamicChoiceFields(z, config, current, groups) {
  // 注意：schemastery 的 schema 是**可调用的函数**（`typeof schema === 'function'`），
  // 不能用 `typeof config !== 'object'` 判空，否则会被当成非法对象提前返回。
  if (config === undefined || config === null) {
    return { providerCount: 0, modelCount: 0 }
  }
  const list = Array.isArray(groups) ? groups : []
  const currentRoute = joinRoute(current?.provider, current?.model) ||
    (typeof current?.route === 'string' ? current.route.trim() : '')

  let providerCount = 0
  const routeValues = []
  for (const group of list) {
    if (group === null || typeof group !== 'object') continue
    const providerId = typeof group.id === 'string' ? group.id : ''
    if (providerId === '') continue
    providerCount += 1
    const providerName = typeof group.name === 'string' && group.name.length > 0 ? group.name : providerId
    const models = Array.isArray(group.models) ? group.models : []
    for (const model of models) {
      const modelId = typeof model?.id === 'string' ? model.id : ''
      if (modelId === '') continue
      const modelName = typeof model?.name === 'string' && model.name.length > 0 ? model.name : modelId
      const value = `${providerId}/${modelId}`
      const label = formatRouteLabel(providerName, modelName)
      routeValues.push(label === undefined ? value : { value, zh: label, en: label })
    }
  }

  if (config.dict !== undefined) {
    if (routeValues.length > 0 || currentRoute !== '') {
      config.dict.route = buildChoiceField(z, routeValues, currentRoute, '', {
        description: {
          zh: '顾问模型：从这个宿主当前支持的模型里选。',
          en: 'Advisor model: pick one from the models this host supports.',
        },
      }).hidden()
    } else {
      config.dict.route = z.string().default('').volatile().hidden().description({
        zh: '顾问模型：从这个宿主当前支持的模型里选。',
        en: 'Advisor model: pick one from the models this host supports.',
      })
    }
  }

  return { providerCount, modelCount: routeValues.length }
}

/**
 * 静态闭合枚举字段：取值集合固定，不随运行时变化。
 *
 * `strategy` / `scope` / `reasoningEffort` 用 union-of-consts 保留枚举校验与旧值兼容。
 * `strategy` 已对 DSH Go 原生设置页隐藏，重建时必须显式链式调用 `.hidden()`，
 * 仅保留旧 profile 兼容读取与校验；`scope` 与 `reasoningEffort` 保持可见。
 *
 * @param {object} z schemastery 的 `z`。
 * @param {object} config 插件的 Config schema（就地改它的 dict）。
 * @returns {void}
 */
export function applyStaticChoiceFields(z, config, current = {}) {
  // schemastery 的 schema 是函数，见 applyDynamicChoiceFields 的说明。
  if (config === undefined || config === null) return
  if (config.dict === undefined) return

  const currentStrategy = typeof current?.strategy === 'string' ? current.strategy : ''
  const currentScope = typeof current?.scope === 'string' ? current.scope : ''
  const currentEffort = typeof current?.reasoningEffort === 'string' ? current.reasoningEffort : ''

  config.dict.strategy = buildChoiceField(z, [
    { value: 'minimax', zh: '节点把关', en: 'Checkpoint review' },
    { value: 'breakthrough', zh: '疑难会诊', en: 'Hard-case consultation' },
    { value: 'proactive', zh: '定时巡检', en: 'Periodic patrol' },
  ], currentStrategy, 'minimax', {
    allowEmpty: false,
    description: {
      zh: '协作模式：节点把关 / 疑难会诊 / 定时巡检。',
      en: 'Strategy: checkpoint review / hard-case consultation / periodic patrol.',
    },
  }).hidden()
  config.dict.scope = buildChoiceField(z, [
    { value: 'all', zh: '全部主模型', en: 'All main models' },
    { value: 'selected', zh: '仅指定主模型', en: 'Selected only' },
  ], currentScope, 'all', {
    allowEmpty: false,
    description: {
      zh: '生效范围：全部主模型，或仅限指定的主模型。',
      en: 'Scope: all main models, or only the listed ones.',
    },
  })
  // 推理强度按用户口径保持英文（这些是上游 API 的固定档位名）。
  // 必须显式给英文 description：否则 App 的 commonValueLabels 会把
  // low / medium / high 翻成中文，与其他档位（minimal / xhigh）混排。
  config.dict.reasoningEffort = buildChoiceField(z, [
    { value: 'minimal', zh: 'minimal', en: 'minimal' },
    { value: 'low', zh: 'low', en: 'low' },
    { value: 'medium', zh: 'medium', en: 'medium' },
    { value: 'high', zh: 'high', en: 'high' },
    { value: 'xhigh', zh: 'xhigh', en: 'xhigh' },
  ], currentEffort, '', {
    emptyLabel: { zh: '默认', en: 'Default' },
    description: {
      zh: '推理强度：顾问自己的思考深度；留空用适配器默认。',
      en: "Reasoning effort: the advisor's own thinking depth; empty uses the adapter default.",
    },
  })
}
