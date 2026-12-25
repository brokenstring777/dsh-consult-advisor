/**
 * 宿主模型目录读取（引擎侧）。
 *
 * 桌面端的模型选择器读的是 `remote.models.catalog()`（浏览器侧通道；
 * DSH 0.3.0-rc.1 起，模型目录由 `models` Remote 命名空间提供，旧的
 * `remote.session.modelCatalog()` 已从 session 命名空间移除）；
 * 手机端 dsh-go 的原生表单只能画 schema 里声明的控件，拿不到浏览器通道，
 * 所以这里在**引擎侧**读同一份目录：宿主 `ctx.llm` 暴露了
 * `listProviders()`（同步）与 `listModels(provider)`（异步）。
 *
 * 与宿主 `dsh-acp/src/model-control.ts` 同一套取法：逐个 provider 试，
 * 一个 provider 目录读失败不影响其余（宿主自己也这么做）。
 */

/** 一个模型在目录里的最小形状。 */
export const CATALOG_MODEL = Object.freeze({
  provider: '',
  providerName: '',
  id: '',
  name: '',
  description: undefined,
})

const MODEL_CAP_KEYS = Object.freeze([
  'contextWindow',
  'maxContextTokens',
  'contextLength',
  'context_length',
  'max_context_tokens',
  'inputTokenLimit',
  'maxInputTokens',
  'maxOutputTokens',
  'max_output_tokens',
  'outputTokenLimit',
  'defaultMaxTokens',
  'maxTokens',
])

export function extractModelCapabilities(model) {
  const cap = {}
  if (model === null || typeof model !== 'object') return cap
  const rawModalities = Array.isArray(model.inputModalities)
    ? model.inputModalities
    : (Array.isArray(model.capabilities?.inputModalities) ? model.capabilities.inputModalities : undefined)
  if (rawModalities !== undefined) {
    cap.inputModalities = Object.freeze(
      rawModalities
        .filter(item => typeof item === 'string')
        .map(item => item.trim().toLowerCase())
        .filter(Boolean),
    )
  }
  if (model.supportsThinking === false) cap.supportsThinking = false
  if (model.reasoning === false) cap.reasoning = false
  for (const key of MODEL_CAP_KEYS) {
    const val = model[key]
    if (typeof val === 'number' && Number.isSafeInteger(val) && val > 0) cap[key] = val
  }
  const nestedWindow = model.context?.contextWindow
  if (typeof nestedWindow === 'number' && Number.isSafeInteger(nestedWindow) && nestedWindow > 0) {
    cap.context = Object.freeze({ contextWindow: nestedWindow })
    if (cap.contextWindow === undefined) cap.contextWindow = nestedWindow
  }
  if (model.supportsThinking === true) cap.supportsThinking = true
  if (model.reasoning !== false && model.reasoning !== null && typeof model.reasoning === 'object') {
    const efforts = Array.isArray(model.reasoning.efforts)
      ? Object.freeze(
        model.reasoning.efforts
          .map(entry => (typeof entry === 'string' ? entry.trim() : (typeof entry?.id === 'string' ? entry.id.trim() : '')))
          .filter(Boolean),
      )
      : Object.freeze([])
    const defaultEffort = typeof model.reasoning.defaultEffort === 'string'
      ? model.reasoning.defaultEffort.trim()
      : ''
    if (efforts.length > 0 || defaultEffort !== '') {
      cap.reasoning = Object.freeze({
        efforts,
        ...(defaultEffort === '' ? {} : { defaultEffort }),
      })
    }
  }
  return cap
}

/**
 * 读取单个 provider 的模型列表。
 *
 * @param {object} ctx 宿主上下文（用到 ctx.llm）。
 * @param {string} providerId 提供方 id。
 * @param {string} [providerName] 提供方显示名。
 * @returns {Promise<Array<object>>} 归一化后的模型列表。
 */
export async function readProviderModels(ctx, providerId, providerName = providerId) {
  const llm = ctx?.llm
  if (llm === undefined || llm === null || typeof llm.listModels !== 'function') return []
  if (typeof providerId !== 'string' || providerId === '') return []
  const name = typeof providerName === 'string' && providerName.length > 0 ? providerName : providerId
  try {
    const listed = await llm.listModels(providerId)
    if (!Array.isArray(listed)) return []
    return Object.freeze(
      listed
        .filter(model => model !== null && typeof model === 'object' && typeof model.id === 'string' && model.id.length > 0)
        .map(model => {
          const cap = extractModelCapabilities(model)
          return Object.freeze({
            provider: providerId,
            providerName: name,
            id: model.id,
            name: typeof model.name === 'string' && model.name.length > 0 ? model.name : model.id,
            ...(typeof model.description === 'string' ? { description: model.description } : {}),
            ...cap,
          })
        }),
    )
  } catch (error) {
    // 一个 provider 的目录读不到就留空组，不让整份目录失败；只记录稳定元数据，不含错误正文。
    ctx?.logger?.warn?.('consult-advisor: provider model catalog read failed (%s): %s', providerId, error?.name ?? 'error')
    return Object.freeze([])
  }
}

/**
 * 合并精确解析结果与目录条目：以精确解析为先，缺失的能力字段由目录条目补齐。
 * @param {object} primary 精确解析元数据（已通过 provider/id 校验）。
 * @param {object|undefined} fallback 目录列表对应条目。
 * @returns {object} 冻结后的合并元数据。
 */
export function mergeModelMetadata(primary, fallback) {
  if (!fallback || typeof fallback !== 'object') return primary
  const merged = { ...fallback, ...primary }
  if (primary.context === undefined && fallback.context !== undefined) {
    merged.context = fallback.context
  }
  if (primary.inputModalities === undefined && fallback.inputModalities !== undefined) {
    merged.inputModalities = fallback.inputModalities
  }
  if (primary.reasoning === undefined && fallback.reasoning !== undefined) {
    merged.reasoning = fallback.reasoning
  }
  if (primary.supportsThinking === undefined && fallback.supportsThinking === true) {
    merged.supportsThinking = true
  }
  return Object.freeze(merged)
}

/**
 * 解析单条精确路由的模型容量与思考元数据。
 *
 * DSH 宿主的 `listModels()` 仅返回展示字段，真实的 `context.contextWindow`、
 * `defaultMaxTokens` 与 `reasoning` 由 `ctx.llm.resolveModelInfo(provider, model)` 提供；
 * 解析结果必须与请求的 `(providerId, modelId)` 一致（不匹配则拒绝），缺失字段与
 * `readProviderModels()` 合并，不支持或失败时平滑回退到目录列表。
 * @param {object} ctx 宿主上下文。
 * @param {string} providerId 提供方 id。
 * @param {string} modelId 模型 id。
 * @param {AbortSignal} [signal] 可选取消信号。
 * @returns {Promise<object|undefined>} 归一化模型元数据。
 */
export async function readModelMetadata(ctx, providerId, modelId, signal) {
  if (typeof providerId !== 'string' || providerId === '' || typeof modelId !== 'string' || modelId === '') {
    return undefined
  }
  let resolvedMeta
  const llm = ctx?.llm
  if (llm !== undefined && llm !== null) {
    const resolver = typeof llm.resolveModelInfo === 'function'
      ? llm.resolveModelInfo.bind(llm)
      : (typeof llm.resolveModel === 'function' ? llm.resolveModel.bind(llm) : undefined)
    if (resolver !== undefined) {
      try {
        const resolved = await resolver(providerId, modelId, signal)
        if (resolved !== null && typeof resolved === 'object') {
          const providerMatches = resolved.provider === undefined || resolved.provider === providerId
          const idMatches = resolved.id === undefined || resolved.id === modelId
          // 显式返回的 provider/id 与请求不符时必须拒绝，避免借错模型窗口组包。
          const hasIdentity = typeof resolved.provider === 'string' || typeof resolved.id === 'string'
          const validIdentity = providerMatches && idMatches && (hasIdentity || Object.keys(extractModelCapabilities(resolved)).length > 0)
          if (validIdentity) {
            const cap = extractModelCapabilities(resolved)
            resolvedMeta = Object.freeze({
              provider: providerId,
              id: modelId,
              name: typeof resolved.name === 'string' && resolved.name.length > 0 ? resolved.name : modelId,
              ...cap,
            })
          }
        }
      } catch {
        // 精确解析失败时回退到目录列表，不阻断后续外发与旧宿主兼容路径。
      }
    }
  }
  const needsMerge = resolvedMeta === undefined
    || resolvedMeta.contextWindow === undefined
    || (resolvedMeta.maxOutputTokens === undefined && resolvedMeta.max_output_tokens === undefined && resolvedMeta.outputTokenLimit === undefined)
    || (resolvedMeta.reasoning === undefined && resolvedMeta.supportsThinking !== true)
  if (!needsMerge) return resolvedMeta
  const models = await readProviderModels(ctx, providerId)
  const listed = models.find(model => model.id === modelId)
  return resolvedMeta === undefined ? listed : mergeModelMetadata(resolvedMeta, listed)
}

/**
 * 读宿主当前的 provider / model 目录。
 *
 * @param {object} ctx 宿主上下文（用到 ctx.llm）。
 * @returns {Promise<{groups: Array<{id: string, name: string, models: Array<object>}>, error?: string}>} 目录。
 */
export async function readModelCatalog(ctx) {
  // ctx.llm 是宿主 getter：在 inactive context（插件加载后、定时器回调里）读取会抛
  // "cannot get required service \"llm\" in inactive context"，整轮刷新直接崩掉宿主。
  // 这里把读取失败降级成空目录 + error 标记，让调用方保留上一份目录继续跑。
  let llm
  try {
    llm = ctx?.llm
  } catch {
    return { groups: [], error: 'llm_service_unavailable' }
  }
  if (llm === undefined || llm === null) return { groups: [], error: 'no_llm_service' }
  if (typeof llm.listProviders !== 'function') return { groups: [], error: 'no_list_providers' }
  if (typeof llm.listModels !== 'function') return { groups: [], error: 'no_list_models' }

  let providers
  try {
    providers = llm.listProviders()
  } catch (error) {
    return { groups: [], error: 'list_providers_failed' }
  }
  if (!Array.isArray(providers)) return { groups: [], error: 'list_providers_failed' }

  const entries = []
  for (const provider of providers) {
    if (provider === null || typeof provider !== 'object') continue
    const id = typeof provider.id === 'string' ? provider.id : ''
    if (id === '') continue
    const name = typeof provider.name === 'string' && provider.name.length > 0 ? provider.name : id
    entries.push({ id, name })
  }
  const groups = await Promise.all(
    entries.map(async ({ id, name }) => Object.freeze({
      id,
      name,
      models: await readProviderModels(ctx, id, name),
    })),
  )
  return { groups: Object.freeze(groups) }
}

/**
 * 把目录压成 `provider/model` 的字符串清单（命令与提示用）。
 * @param {Array<object>} groups 目录分组。
 * @returns {string[]} 清单。
 */
export function flattenCatalogKeys(groups) {
  const keys = []
  if (!Array.isArray(groups)) return keys
  for (const group of groups) {
    if (group === null || typeof group !== 'object' || !Array.isArray(group.models)) continue
    for (const model of group.models) {
      if (model === null || typeof model !== 'object') continue
      const provider = typeof model.provider === 'string' ? model.provider : group.id
      const id = typeof model.id === 'string' ? model.id : ''
      if (provider === '' || id === '') continue
      keys.push(`${provider}/${id}`)
    }
  }
  return keys
}

/**
 * 找目录里某个路由的显示名。
 * @param {Array<object>} groups 目录分组。
 * @param {string} provider provider id。
 * @param {string} model model id。
 * @returns {{providerName: string, name: string}|undefined} 显示名。
 */
export function findCatalogLabel(groups, provider, model) {
  const entry = findCatalogModel(groups, provider, model)
  if (!entry) return undefined
  return { providerName: entry.providerName, name: entry.name }
}

/**
 * 找目录里某个路由的完整模型条目（含可选容量元数据）。
 * @param {Array<object>} groups 目录分组。
 * @param {string} provider provider id。
 * @param {string} model model id。
 * @returns {object|undefined} 模型条目。
 */
export function findCatalogModel(groups, provider, model) {
  if (!Array.isArray(groups)) return undefined
  for (const group of groups) {
    if (group === null || typeof group !== 'object' || !Array.isArray(group.models)) continue
    if (group.id !== provider) continue
    for (const entry of group.models) {
      if (entry !== null && typeof entry === 'object' && entry.id === model) {
        return { ...entry, providerName: group.name }
      }
    }
  }
  return undefined
}

/**
 * 把目录渲染成命令输出：每个 provider 一行，其下每个模型一行。
 * @param {Array<object>} groups 目录分组。
 * @param {number} [maxModelsPerProvider] 每个 provider 最多列几个模型。
 * @returns {string[]} 文本行。
 */
export function renderCatalogLines(groups, maxModelsPerProvider = 12) {
  const lines = []
  if (!Array.isArray(groups) || groups.length === 0) return ['No advisor model catalog is available in this host.']
  for (const group of groups) {
    if (group === null || typeof group !== 'object') continue
    const id = typeof group.id === 'string' ? group.id : ''
    const name = typeof group.name === 'string' && group.name.length > 0 ? group.name : id
    if (id === '') continue
    lines.push(`${name} (${id})`)
    const models = Array.isArray(group.models) ? group.models : []
    if (models.length === 0) {
      lines.push('  (no models advertised)')
      continue
    }
    for (const model of models.slice(0, maxModelsPerProvider)) {
      const modelId = typeof model?.id === 'string' ? model.id : ''
      const modelName = typeof model?.name === 'string' && model.name.length > 0 ? model.name : modelId
      lines.push(`  ${modelId}${modelName && modelName !== modelId ? ` — ${modelName}` : ''}`)
    }
    if (models.length > maxModelsPerProvider) {
      lines.push(`  … and ${models.length - maxModelsPerProvider} more`)
    }
  }
  return lines
}
