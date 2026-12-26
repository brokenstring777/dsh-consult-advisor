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
 * @returns {Promise<{ok: boolean, session?: object|null, global?: object|null, unsupported?: boolean, rateLimited?: boolean}>} 结果。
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
    if (res.status === 404) return { ok: false, status: 'no_endpoint', reason: 'not_found' }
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
    if (res.status === 404) return { ok: false, status: 'no_endpoint', reason: 'not_found' }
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

function effortsFor(models, provider, model, currentEffort, defaultLabel) {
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
  if (reasoning !== null && typeof reasoning === 'object' && Array.isArray(reasoning.efforts)) {
    for (var j = 0; j < reasoning.efforts.length; j += 1) {
      var level = reasoning.efforts[j]
      var rawId = typeof level === 'string' ? level.trim() : (level !== null && typeof level === 'object' && typeof level.id === 'string' ? level.id.trim() : '')
      var levelId = rawId.toLowerCase()
      if (levelId === '' || allowedLevels[levelId] !== true || seen[levelId]) continue
      seen[levelId] = true
      var levelName = level !== null && typeof level === 'object' && typeof level.name === 'string' && level.name !== '' ? level.name : levelId
      out.push({ id: levelId, name: levelName })
    }
  } else if (reasoning !== null && reasoning !== false) {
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
