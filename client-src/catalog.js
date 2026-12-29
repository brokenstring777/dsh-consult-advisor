// consult-advisor 前端常量、模型目录归一化与宿主端点请求（由 scripts/build-client.mjs 拼入 client.js）。

var NS = 'consult-advisor'
var PROBE_PATH = '/plugins/consult-advisor/test'
var STATS_PATH = '/plugins/consult-advisor/stats'
var REVIEW_ACTION_PATH = '/plugins/consult-advisor/review-action'

function normalizeKey(provider, model) {
  var p = typeof provider === 'string' ? provider.trim().toLowerCase() : ''
  var m = typeof model === 'string' ? model.trim() : ''
  return p !== '' && m !== '' ? p + '/' + m : ''
}

function resolveAdvisorRoute(value) {
  var p = value && typeof value.provider === 'string' ? value.provider.trim() : ''
  var m = value && typeof value.model === 'string' ? value.model.trim() : ''
  if (p !== '' && m !== '') return { provider: p, model: m }
  var rawRoute = value && typeof value.route === 'string' ? value.route.trim() : ''
  var slash = rawRoute.indexOf('/')
  if (slash > 0 && slash < rawRoute.length - 1) {
    return {
      provider: p || rawRoute.slice(0, slash).trim(),
      model: m || rawRoute.slice(slash + 1).trim(),
    }
  }
  return { provider: p, model: m }
}

function normalizeStringList(raw) {
  if (!Array.isArray(raw)) return []
  var out = []
  var seen = {}
  for (var i = 0; i < raw.length; i += 1) {
    if (typeof raw[i] !== 'string') continue
    var trimmed = raw[i].trim()
    var slash = trimmed.indexOf('/')
    if (slash <= 0 || slash === trimmed.length - 1) continue
    var key = normalizeKey(trimmed.slice(0, slash), trimmed.slice(slash + 1))
    if (key === '' || seen[key]) continue
    seen[key] = true
    out.push(key)
  }
  return out
}

function formatDurationMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '—'
  return ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : Math.round(ms) + 'ms'
}

function formatElapsedSec(ms) {
  var total = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0
  var minutes = Math.floor(total / 60)
  var seconds = total % 60
  if (minutes <= 0) return total + 's'
  return minutes + 'm ' + (seconds < 10 ? '0' : '') + seconds + 's'
}

/**
 * 把测活失败结果翻译成一句用户能看懂的话。
 * 胶囊与审阅行恢复动作共用同一份映射，避免两处文案漂移。
 * @param {object} t 当前语言的词典。
 * @param {unknown} res 测活结果。
 * @returns {string} 失败提示。
 */
function formatProbeFailureText(t, res) {
  var r = res !== null && typeof res === 'object' ? res : {}
  var status = typeof r.status === 'string' ? r.status : ''
  var reason = typeof r.reason === 'string' ? r.reason : ''
  var code = typeof r.code === 'string' ? r.code : ''
  var httpStatus = r.httpStatus
  if (code === 'AUX_DISABLED') return t.probeErrAuxDisabled
  if (reason === 'session_not_found') return t.probeErrSessionNotFound
  if (httpStatus === 429 || status === 'rate_limited' || reason === 'rate_limited' || reason === 'probe_daily_limit' || reason === 'probe_in_progress') {
    return Number.isInteger(r.retryAfterSeconds) && r.retryAfterSeconds > 0
      ? t.probeErrRateLimitedRetry.replace('{s}', String(r.retryAfterSeconds))
      : t.probeErrRateLimited
  }
  if (reason === 'untrusted_request') return t.probeErrUntrusted || t.probeErrAuth
  if (reason === 'route_not_allowed') return t.probeErrRouteNotAllowed || t.probeErrAuth
  if (httpStatus === 401 || httpStatus === 403) {
    return t.probeErrAuth
  }
  if (status === 'timeout' || reason === 'probe_timeout') return t.probeErrTimeout
  if (reason === 'empty_output_after_reasoning' || reason === 'empty_probe_output') return t.probeErrEmpty
  if (status === 'no_endpoint') return t.probeErrNoEndpoint
  var detail = [reason, code, httpStatus].filter(Boolean).join(' / ') || status || 'failed'
  return t.probeErrGeneric.replace('{detail}', detail)
}

/**
 * 归一化预算上限：0 表示不限；非法值退回 0（不限）。
 * @param {unknown} raw 原始值。
 * @returns {number} 上限。
 */
function normalizeBudgetLimit(raw) {
  var n = typeof raw === 'string' ? Number(raw) : raw
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return 0
  return Math.floor(n)
}

function resolveFetchFn() {
  if (typeof fetch === 'function') return fetch
  if (typeof window !== 'undefined' && typeof window.fetch === 'function') return window.fetch.bind(window)
  return null
}

function resolveHttpOrigin() {
  if (typeof window !== 'undefined' && window.location && typeof window.location.origin === 'string' && window.location.origin !== 'null' && window.location.origin.indexOf('http') === 0) {
    return window.location.origin
  }
  return ''
}

/**
 * 只读拉取当前会话的轻量统计与在途进度。
 *
 * 仅使用 GET + no-store；不发送任何会话正文。404/401/403 或网络异常视为
 * 宿主未提供该只读端点（停止轮询），429 交由调用方退避重试。
 * @param {string} sessionId 当前会话 id。
 * @returns {Promise<{ok: boolean, session?: object|null, global?: object|null, audit?: object|null, modelEfforts?: string[]|null, unsupported?: boolean, rateLimited?: boolean}>} 结果。
 */
function fetchSessionStats(sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') {
    return Promise.resolve({ ok: false, unsupported: true })
  }
  var fetchFn = resolveFetchFn()
  if (!fetchFn) return Promise.resolve({ ok: false, unsupported: true })
  var url = resolveHttpOrigin() + STATS_PATH + '?sessionId=' + encodeURIComponent(sessionId)
  var request
  try {
    request = fetchFn(url, { method: 'GET', cache: 'no-store' })
  } catch (_error) {
    return Promise.resolve({ ok: false, unsupported: true })
  }
  return Promise.resolve(request).then(function (res) {
    if (!res) return { ok: false, unsupported: true }
    var status = typeof res.status === 'number' ? res.status : 0
    if (status === 429) return { ok: false, rateLimited: true }
    var ok = res.ok === true || (status >= 200 && status < 300)
    if (!ok) return { ok: false, unsupported: true }
    return Promise.resolve(res.json()).then(function (data) {
      if (data && data.ok === true) {
        return {
          ok: true,
          session: data.session === undefined || data.session === null ? null : data.session,
          global: data.global === undefined || data.global === null ? null : data.global,
          audit: data.audit && typeof data.audit === 'object' ? data.audit : null,
          modelEfforts: Array.isArray(data.modelEfforts) ? data.modelEfforts : null,
        }
      }
      return { ok: false, unsupported: true }
    }, function () {
      return { ok: false, unsupported: true }
    })
  }, function () {
    return { ok: false, unsupported: true }
  })
}

function postProbe(payload) {
  var fetchFn = resolveFetchFn()
  if (!fetchFn) {
    return Promise.resolve({ ok: false, status: 'no_endpoint', reason: 'no_fetch' })
  }
  var init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }
  return fetchFn(resolveHttpOrigin() + PROBE_PATH, init).then(function (res) {
    if (!res) return { ok: false, status: 'no_endpoint', reason: 'no_response' }
    if (res.status === 404) {
      return res.json().then(function (data) {
        if (data && typeof data === 'object' && !Array.isArray(data)
          && typeof data.status === 'string' && data.status !== '') {
          return { ok: false, status: data.status, reason: data.reason, httpStatus: 404 }
        }
        return { ok: false, status: 'no_endpoint', reason: 'not_found' }
      }, function () {
        return { ok: false, status: 'no_endpoint', reason: 'not_found' }
      })
    }
    var retryHeader = !res.ok && res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null
    var retrySec = retryHeader !== null && retryHeader !== undefined && retryHeader !== '' ? Math.ceil(Number(retryHeader)) : 0
    return res.json().then(function (data) {
      var retryExtra = Number.isInteger(retrySec) && retrySec > 0 ? { retryAfterSeconds: retrySec } : {}
      if (data && typeof data === 'object') {
        if (res.ok) return data
        var withMeta = typeof data.httpStatus === 'number' ? data : Object.assign({ httpStatus: res.status }, data)
        return typeof withMeta.retryAfterSeconds === 'number' ? withMeta : Object.assign({}, withMeta, retryExtra)
      }
      return { ok: false, status: 'unavailable', reason: 'invalid_response', httpStatus: res.status }
    }, function () {
      return { ok: res.ok, status: res.ok ? 'ok' : (res.status === 401 || res.status === 403 ? 'forbidden' : 'unavailable'), reason: 'invalid_json', httpStatus: res.status }
    })
  }, function () {
    return { ok: false, status: 'no_endpoint', reason: 'network_error' }
  })
}

/**
 * 归一化单图体积上限（字节）。
 *
 * 非法值**回落到默认值**（1048576 = 1 MB），不是 0：宿主侧配置归一化用的也是
 * 「非法即回落默认」，两边口径必须一致，否则输入框会显示「没设上限」，
 * 而实际生效的是 1 MB。
 * @param {unknown} raw 原始值。
 * @returns {number} 上限字节数。
 */
function normalizeImageBytes(raw) {
  var n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n) || n <= 0) return 1048576
  return Math.floor(n)
}

/**
 * 上报一次审阅行动作（目前只有「忽略」）。
 *
 * 请求体只带**关联令牌**（决策 id）与元数据，**不带建议正文**：
 * 建议正文一个字节都不出浏览器，宿主也只写哈希与计数。
 * @param {{action: string, decisionId: string, sessionId?: string, route?: string}} payload 动作与关联信息。
 * @returns {Promise<{ok: boolean, status: string, reason?: string}>} 结果。
 */
function postReviewAction(payload) {
  var fetchFn = resolveFetchFn()
  if (!fetchFn) {
    return Promise.resolve({ ok: false, status: 'no_endpoint', reason: 'no_fetch' })
  }
  var init = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }
  return fetchFn(resolveHttpOrigin() + REVIEW_ACTION_PATH, init).then(function (res) {
    if (!res) return { ok: false, status: 'no_endpoint', reason: 'no_response' }
    if (res.status === 404) {
      // 404 语义分流：服务端对未知决策 id 返回结构化 JSON（status: 'not_found' / reason: 'unknown_decision_id'），
      // 须原样透传给调用方；只有空体 / 非 JSON / 无 status 字段（路由不存在）才判为 no_endpoint。
      return Promise.resolve(res.json()).then(function (data) {
        if (data && typeof data === 'object' && typeof data.status === 'string' && data.status !== '') {
          return { ok: false, status: data.status, reason: typeof data.reason === 'string' ? data.reason : undefined }
        }
        return { ok: false, status: 'no_endpoint', reason: 'not_found' }
      }, function () {
        return { ok: false, status: 'no_endpoint', reason: 'not_found' }
      })
    }
    return res.json().then(function (data) {
      if (data && typeof data === 'object') return data
      return { ok: false, status: 'unavailable', reason: 'invalid_response' }
    }, function () {
      return { ok: false, status: 'unavailable', reason: 'invalid_json' }
    })
  }, function () {
    return { ok: false, status: 'no_endpoint', reason: 'network_error' }
  })
}

/**
 * 找出承载模型目录方法的命名空间服务。
 *
 * 两种取法都试：`models` 命名空间既可能作为独立服务键（`ctx['remote.models']`）
 * 注入，也可能挂在 `remote` 聚合服务下（`ctx.remote.models`）。谁先带
 * `catalog` 方法就用谁。
 *
 * @param {object|undefined} remote `remote` 聚合服务。
 * @param {object|undefined} namespace 独立注入的命名空间服务。
 * @returns {object|undefined} 带 `catalog` 方法的命名空间，没有则 undefined。
 */
function safeReadProp(target, key) {
  if (target === null || target === undefined) return undefined
  try {
    return target[key]
  } catch (_error) {
    // Cordis 4.2 的 ctx/remote Proxy 在未声明对应子服务 inject 时读属性会同步抛错；
    // 这里吞掉越权探测异常，避免把 React 组件树炸成白屏。
    return undefined
  }
}

function resolveCatalogNamespace(remote, namespace) {
  var candidates = []
  if (namespace !== null && namespace !== undefined) candidates.push(namespace)
  if (remote !== null && remote !== undefined) {
    var remoteModels = safeReadProp(remote, 'models')
    if (remoteModels !== undefined && remoteModels !== null) candidates.push(remoteModels)
  }
  for (var index = 0; index < candidates.length; index += 1) {
    var candidate = candidates[index]
    if (typeof safeReadProp(candidate, 'catalog') === 'function') return candidate
  }
  return undefined
}

/**
 * 读取宿主模型目录。
 *
 * DSH 0.3.0-rc.1 起，模型目录改由 `models` Remote 命名空间提供：
 * `remote.models.catalog()` 取代已从 session 命名空间移除的
 * `remote.session.modelCatalog()`。旧接口不存在时目录读取会**静默降级**
 * 为空目录（插件自带 guard，不崩），所以这里必须把四种状态分开：
 *
 * - **有数据**：`{ groups: 非空, error: undefined }`
 * - **真实空目录**：`{ groups: [], error: undefined }`——目录确实没有可用模型
 * - **服务未就绪**：`{ groups: [], error: 'no_remote' }`——`models` 命名空间
 *   还没挂上（或没有 `catalog` 方法），这是**可重试**的瞬态，不是失败
 * - **调用异常失败**：`{ groups: [], error: 'catalog_failed' }`——宿主返回
 *   `ok: false`、调用抛错、载荷结构非法，或所有 provider 都读取失败
 *
 * 0.3 的目录把「逐 provider 的读取失败」单列在 `failures` 里：
 * 全部 provider 都失败时**不是**空目录，而是读取失败；部分 provider 失败
 * 但仍有可用模型时**仍**按有数据处理（一个坏 provider 不该拖垮选择器）。
 *
 * @param {object} remote 客户端的 `remote` 聚合服务。
 * @param {object} [namespace] 独立注入的 `models` 命名空间服务。
 * @returns {Promise<{groups: object[], error: string|undefined}>} 目录与状态。
 */
function loadCatalogFromRemote(remote, namespace) {
  var source = resolveCatalogNamespace(remote, namespace)
  if (source === undefined) {
    return Promise.resolve({ groups: [], error: 'no_remote' })
  }
  var pending
  try {
    pending = source.catalog()
  } catch (_error) {
    return Promise.resolve({ groups: [], error: 'catalog_failed' })
  }
  return Promise.resolve(pending).then(function (response) {
    if (response !== undefined && response !== null && response.ok === false) {
      return { groups: [], error: 'catalog_failed' }
    }
    var value = response !== undefined && response !== null && response.ok === true ? response.value : response
    if (value === undefined || value === null || !Array.isArray(value.groups)) {
      return { groups: [], error: 'catalog_failed' }
    }
    var failures = Array.isArray(value.failures) ? value.failures : []
    if (value.groups.length === 0 && failures.length > 0) {
      return { groups: [], error: 'catalog_failed' }
    }
    return { groups: value.groups, error: undefined }
  }, function () {
    return { groups: [], error: 'catalog_failed' }
  })
}

function flattenCatalog(groups) {
  var models = []
  for (var index = 0; index < groups.length; index += 1) {
    var group = groups[index]
    if (group === null || typeof group !== 'object' || !Array.isArray(group.models)) continue
    for (var inner = 0; inner < group.models.length; inner += 1) {
      var entry = group.models[inner]
      if (entry === null || typeof entry !== 'object' || typeof entry.id !== 'string') continue
      models.push({
        provider: String(group.id),
        providerName: typeof group.name === 'string' ? group.name : String(group.id),
        id: entry.id,
        name: typeof entry.name === 'string' ? entry.name : entry.id,
        reasoning: entry.reasoning,
      })
    }
  }
  return models
}

function findModelLabel(models, provider, modelId) {
  for (var i = 0; i < models.length; i += 1) {
    if (models[i].provider.toLowerCase() === String(provider).toLowerCase() && models[i].id === modelId) {
      return { providerName: models[i].providerName, name: models[i].name }
    }
  }
  return { providerName: provider, name: modelId }
}

function effortsFor(models, provider, model, currentEffort, defaultLabel, fallbackEfforts) {
  var selectedItem = null
  var wantProvider = String(provider).toLowerCase()
  for (var i = 0; i < models.length; i += 1) {
    if (models[i].provider.toLowerCase() === wantProvider && models[i].id === model) {
      selectedItem = models[i]
      break
    }
  }
  var out = [{ id: '', name: defaultLabel }]
  var seen = { '': true }
  var reasoning = selectedItem !== null ? selectedItem.reasoning : undefined
  // 与后端 src/config.js 的 REASONING_EFFORT_LEVELS 保持一致：未知档位后端必定拒收，不渲染成可点按钮。
  var allowedLevels = { off: true, minimal: true, low: true, medium: true, high: true, xhigh: true, max: true }
  var addedLevels = false
  var hasEffortsArray = reasoning !== null && typeof reasoning === 'object' && Array.isArray(reasoning.efforts)
  if (hasEffortsArray) {
    for (var j = 0; j < reasoning.efforts.length; j += 1) {
      var level = reasoning.efforts[j]
      var rawId = typeof level === 'string' ? level.trim() : (level !== null && typeof level === 'object' && typeof level.id === 'string' ? level.id.trim() : '')
      var levelId = rawId.toLowerCase()
      if (levelId === '' || allowedLevels[levelId] !== true || seen[levelId]) continue
      seen[levelId] = true
      var levelName = level !== null && typeof level === 'object' && typeof level.name === 'string' && level.name !== '' ? level.name : levelId
      out.push({ id: levelId, name: levelName })
      addedLevels = true
    }
  }
  // 目录未声明 reasoning.efforts 时回退到 /stats 透出的当前模型真实档位（resolveModelInfo）。
  if (!addedLevels && Array.isArray(fallbackEfforts)) {
    for (var f = 0; f < fallbackEfforts.length; f += 1) {
      var fallbackId = typeof fallbackEfforts[f] === 'string' ? fallbackEfforts[f].trim().toLowerCase() : ''
      if (fallbackId === '' || allowedLevels[fallbackId] !== true || seen[fallbackId]) continue
      seen[fallbackId] = true
      out.push({ id: fallbackId, name: fallbackId })
      addedLevels = true
    }
  }
  if (!addedLevels && !hasEffortsArray && reasoning !== null && reasoning !== false) {
    var fallback = ['low', 'medium', 'high', 'xhigh']
    for (var k = 0; k < fallback.length; k += 1) {
      if (!seen[fallback[k]]) {
        seen[fallback[k]] = true
        out.push({ id: fallback[k], name: fallback[k] })
      }
    }
  }
  var currentId = typeof currentEffort === 'string' ? currentEffort.trim().toLowerCase() : ''
  if (currentId !== '' && allowedLevels[currentId] === true && !seen[currentId]) {
    out.push({ id: currentId, name: currentId })
  }
  return out
}

// 推理强度合法档位（从高到低）。与 src/config.js 的 REASONING_EFFORT_LEVELS 保持同一口径。
var REASONING_EFFORT_DESCENT_LADDER = ['max', 'xhigh', 'high', 'medium', 'low', 'minimal', 'off']
// 模型未声明具体档位时的默认降档阶梯。
var REASONING_EFFORT_DEFAULT_LADDER = ['max', 'xhigh', 'high', 'medium', 'low']

// `/advisor ask` 草稿允许写入 `--effort` 的合法枚举值（与后端 REASONING_EFFORT_LEVELS 同口径）。
var ASK_DRAFT_EFFORT_LEVELS = { off: true, minimal: true, low: true, medium: true, high: true, xhigh: true, max: true }

/**
 * 构造 `/advisor ask` 命令草稿（只用于填入输入框或复制，绝不自动提交）。
 * @param {unknown} provider 临时顾问 provider。
 * @param {unknown} model 临时顾问 model。
 * @param {unknown} effort 思考深度；仅合法枚举值会写入 `--effort`。
 * @returns {string} 命令草稿；provider 或 model 任一为空时返回空串。
 */
function buildAdvisorAskDraft(provider, model, effort) {
  var p = typeof provider === 'string' ? provider.trim() : ''
  var m = typeof model === 'string' ? model.trim() : ''
  if (p === '' || m === '') return ''
  var rawEffort = typeof effort === 'string' ? effort.trim().toLowerCase() : ''
  var level = rawEffort !== '' && ASK_DRAFT_EFFORT_LEVELS[rawEffort] === true ? rawEffort : ''
  return '/advisor ask ' + p + '/' + m + (level !== '' ? ' --effort ' + level : '') + ' '
}

/**
 * 归一化模型声明的推理强度列表：去空白、转小写、过滤非法档位并去重。
 * @param {unknown} declaredEfforts 模型声明的档位（字符串或 `{ id }` 对象）。
 * @returns {string[]} 合法档位 id 数组。
 */
function normalizeDeclaredReasoningEfforts(declaredEfforts) {
  if (!Array.isArray(declaredEfforts)) return []
  var out = []
  for (var i = 0; i < declaredEfforts.length; i += 1) {
    var raw = declaredEfforts[i]
    var text = typeof raw === 'string'
      ? raw
      : (raw !== null && typeof raw === 'object' && typeof raw.id === 'string' ? raw.id : '')
    var id = text.trim().toLowerCase()
    if (id === '' || REASONING_EFFORT_DESCENT_LADDER.indexOf(id) === -1) continue
    if (out.indexOf(id) !== -1) continue
    out.push(id)
  }
  return out
}

/**
 * 取某个模型在当前目录条目里声明的合法推理强度 id。
 * 仅认模型显式声明的列表（`reasoning.efforts`）；没有声明就返回空数组，
 * 由 `nextLowerReasoningEffort` 决定默认降档策略。
 * @param {object[]} models 扁平化后的模型目录。
 * @param {string} provider 提供方 id。
 * @param {string} model 模型 id。
 * @returns {string[]} 合法档位 id 数组。
 */
function declaredReasoningEffortsFor(models, provider, model) {
  var wantProvider = String(provider).toLowerCase()
  var selectedItem = null
  for (var i = 0; i < models.length; i += 1) {
    if (models[i].provider.toLowerCase() === wantProvider && models[i].id === model) {
      selectedItem = models[i]
      break
    }
  }
  var reasoning = selectedItem !== null ? selectedItem.reasoning : undefined
  if (reasoning === null || typeof reasoning !== 'object' || !Array.isArray(reasoning.efforts)) return []
  return normalizeDeclaredReasoningEfforts(reasoning.efforts)
}

/**
 * 计算「再降一档」推理强度的目标档位。
 *
 * - 当前为空（默认档）：优先 `low`，其次 `medium`，否则空串；
 * - 当前非空：在目标列表里找严格低于当前档位的最近一档；
 * - 模型未声明具体列表时回退默认阶梯，且 `max` / `xhigh` 直接步降到 `high`。
 *
 * @param {unknown} currentEffort 当前推理强度（空串表示默认档）。
 * @param {unknown} declaredEfforts 模型声明的档位列表。
 * @returns {string} 目标档位 id；无可降档位时为空串。
 */
function nextLowerReasoningEffort(currentEffort, declaredEfforts) {
  var declared = normalizeDeclaredReasoningEfforts(declaredEfforts)
  var hasDeclared = declared.length > 0
  var target = hasDeclared ? declared : REASONING_EFFORT_DEFAULT_LADDER
  var current = typeof currentEffort === 'string' ? currentEffort.trim().toLowerCase() : ''
  if (current === '') {
    if (target.indexOf('low') !== -1) return 'low'
    if (target.indexOf('medium') !== -1) return 'medium'
    return ''
  }
  var currentIndex = REASONING_EFFORT_DESCENT_LADDER.indexOf(current)
  if (currentIndex === -1) return ''
  if (!hasDeclared && (current === 'max' || current === 'xhigh')) return 'high'
  var best = ''
  var bestIndex = REASONING_EFFORT_DESCENT_LADDER.length + 1
  for (var i = 0; i < target.length; i += 1) {
    var index = REASONING_EFFORT_DESCENT_LADDER.indexOf(target[i])
    if (index > currentIndex && index < bestIndex) {
      best = target[i]
      bestIndex = index
    }
  }
  return best
}
