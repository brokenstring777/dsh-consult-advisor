/**
 * 会话级顾问作用域：启停 / 策略 / 顾问模型 pin 的纯逻辑与只读会话投影。
 *
 * 只认显式 `/advisor session ...` 命令、旧 `/advisor reset|default` 与完整 `provider/model`
 * 模型选择命令；全局开关 `/advisor on|off` 与设置页仍走全局配置，且全局关闭时作为硬刹车阻断全部会话。
 * 状态由已提交且配对成功的 `command/run`（`source.kind === 'user'`）+ `command/done(kind === 'success')`
 * 派生，不新建旁路存储。
 */

import { STRATEGIES } from './config.js'

export const SESSION_SCOPE_PROJECTION_KEY = 'consultAdvisorSession'
export const SESSION_SCOPE_VERSION = 2

const SCOPE_KEYS = Object.freeze(['enabled', 'strategy', 'provider', 'model'])
const EMPTY_STATE = Object.freeze({ enabled: null, strategy: null, provider: null, model: null, rev: 0, pending: null })

function freshState() {
  return { ...EMPTY_STATE }
}

/**
 * 解析完整路由 `provider/model`（允许 model 段含 `/`，但禁止任何空白字符）。
 * @param {unknown} text 原始文本。
 * @returns {{provider: string, model: string}|undefined} 路由或 undefined。
 */
export function parseRouteText(text) {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (raw === '' || /\s/.test(raw)) return undefined
  const slash = raw.indexOf('/')
  if (slash <= 0 || slash === raw.length - 1) return undefined
  const provider = raw.slice(0, slash)
  const model = raw.slice(slash + 1)
  if (provider === '' || model === '') return undefined
  return { provider, model }
}

/**
 * 解析 `/advisor session ...` 的参数（不含命令名与 `session` 前缀）。
 * @param {string} text 命令参数原文。
 * @returns {object} `{kind, value?}`；不是 session 命名空间时返回 null。
 */
export function parseSessionScopeCommand(text) {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (raw === 'session' || raw === 'session status') return { kind: 'status' }
  if (!raw.startsWith('session ')) return null
  const parts = raw.slice('session '.length).trim().split(/\s+/)
  const verb = (parts[0] || '').toLowerCase()
  const arg = parts.slice(1).join(' ').trim()
  if (verb === 'status' || verb === 'show') return { kind: 'status' }
  if (verb === 'reset' || verb === 'default' || verb === 'inherit') {
    if (verb === 'inherit' && arg !== '') return { kind: 'bad', error: 'inherit takes no extra argument' }
    return { kind: 'reset' }
  }
  if (verb === 'on' || verb === 'enable') return arg === '' ? { kind: 'enabled', value: true } : { kind: 'bad', error: 'on takes no extra argument' }
  if (verb === 'off' || verb === 'disable') return arg === '' ? { kind: 'enabled', value: false } : { kind: 'bad', error: 'off takes no extra argument' }
  if (verb === 'enabled') {
    const lowerArg = arg.toLowerCase()
    if (lowerArg === 'inherit' || lowerArg === 'default' || lowerArg === 'clear') return { kind: 'enabled', value: undefined }
    if (lowerArg === 'on' || lowerArg === 'enable' || lowerArg === 'true') return { kind: 'enabled', value: true }
    if (lowerArg === 'off' || lowerArg === 'disable' || lowerArg === 'false') return { kind: 'enabled', value: false }
    return { kind: 'bad', error: 'enabled must be on, off, or inherit' }
  }
  if (verb === 'strategy') {
    if (arg === 'inherit' || arg === 'default') return { kind: 'strategy', value: undefined }
    if (!STRATEGIES.includes(arg)) return { kind: 'bad', error: `strategy must be one of ${STRATEGIES.join(', ')}, or inherit` }
    return { kind: 'strategy', value: arg }
  }
  if (verb === 'model' || verb === 'route') {
    if (arg === 'inherit' || arg === 'default' || arg === 'clear') return { kind: 'model', value: undefined }
    const route = parseRouteText(arg)
    if (route === undefined) return { kind: 'bad', error: 'model must be provider/model, or inherit' }
    return { kind: 'model', value: route }
  }
  return { kind: 'bad', error: `unknown session option "${verb}"` }
}

function applyPatch(state, patch) {
  let changed = false
  const next = { ...viewOfSessionScopeState(state), pending: null }
  for (const key of SCOPE_KEYS) {
    if (!Object.hasOwn(patch, key)) continue
    const value = patch[key] === undefined ? null : patch[key]
    if (next[key] !== value) {
      next[key] = value
      changed = true
    }
  }
  if (changed) {
    next.rev = (Number.isSafeInteger(state.rev) ? state.rev : 0) + 1
  }
  return next
}

function patchOfParsed(parsed) {
  if (parsed.kind === 'enabled') return { enabled: parsed.value }
  if (parsed.kind === 'strategy') return { strategy: parsed.value }
  if (parsed.kind === 'model') return parsed.value === undefined
    ? { provider: null, model: null }
    : { provider: parsed.value.provider, model: parsed.value.model }
  if (parsed.kind === 'reset') return { enabled: null, strategy: null, provider: null, model: null }
  return undefined
}

function normalizePatchForState(patch) {
  const out = {}
  for (const key of SCOPE_KEYS) {
    if (!Object.hasOwn(patch, key)) continue
    out[key] = patch[key] === undefined ? null : patch[key]
  }
  return out
}

/**
 * 把一个会话命令事件（`command/run` + `command/done` 配对）折叠进会话状态。无关事件必须返回同一引用。
 *
 * 对齐宿主 `dsh-plan-mode` 投影约定：
 * 1. `command/run` 必须具备 `source.kind === 'user'` 与非空 `commandId`，仅暂存进 `pending`；
 * 2. 匹配到同 `commandId` 的 `command/done` 时，仅 `kind === 'success'` 才提交覆盖，否则丢弃 `pending`；
 * 3. 旧 `/advisor reset` / `/advisor default` 与 `/advisor session reset` 等价清零全部覆盖，防止回灌复活。
 *
 * @param {object} state 当前投影状态。
 * @param {object} event 已提交会话事件。
 * @returns {object} 新状态或原状态。
 */
export function foldSessionScopeEvent(state, event) {
  const current = state && typeof state === 'object' ? state : freshState()
  if (event?.type === 'command/run') {
    const data = event.data
    if (data?.name !== 'advisor' || typeof data.args !== 'string') return current
    if (data?.source?.kind !== 'user') return current
    const commandId = typeof data?.commandId === 'string' && data.commandId !== '' ? data.commandId : ''
    if (commandId === '') return current
    const raw = data.args.trim()
    if (raw === '') return current
    let parsed = parseSessionScopeCommand(raw)
    if (parsed === null) {
      const lower = raw.toLowerCase()
      if (lower === 'reset' || lower === 'default') {
        parsed = { kind: 'reset' }
      } else {
        const route = parseRouteText(raw)
        if (route === undefined) return current
        parsed = { kind: 'model', value: route, enable: true }
      }
    }
    let patch = patchOfParsed(parsed)
    if (patch === undefined) return current
    if (parsed.enable === true) patch = { ...patch, enabled: true }
    return {
      ...viewOfSessionScopeState(current),
      pending: { commandId, patch: normalizePatchForState(patch) },
    }
  }
  if (event?.type === 'command/done') {
    const pending = current.pending
    if (pending === null || pending === undefined || typeof pending !== 'object') return current
    if (event.data?.commandId !== pending.commandId) return current
    if (event.data?.kind !== 'success') {
      return { ...viewOfSessionScopeState(current), pending: null }
    }
    return applyPatch(current, pending.patch ?? {})
  }
  return current
}

/**
 * 只读 wire 视图：保留空值（null 表示继承全局）与版本号，不暴露内部 `pending`。
 * 首次构造后若后续事件无关，宿主会复用同一引用。
 */
export function viewOfSessionScopeState(state) {
  return {
    enabled: typeof state?.enabled === 'boolean' ? state.enabled : null,
    strategy: STRATEGIES.includes(state?.strategy) ? state.strategy : null,
    provider: typeof state?.provider === 'string' && state.provider !== '' ? state.provider : null,
    model: typeof state?.model === 'string' && state.model !== '' ? state.model : null,
    rev: Number.isSafeInteger(state?.rev) && state.rev >= 0 ? state.rev : 0,
  }
}

function validateScopeFields(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('consult-advisor session scope must be an object')
  }
  if (value.enabled !== null && value.enabled !== undefined && typeof value.enabled !== 'boolean') {
    throw new TypeError('invalid session enabled')
  }
  if (value.strategy !== null && value.strategy !== undefined && !STRATEGIES.includes(value.strategy)) {
    throw new TypeError('invalid session strategy')
  }
  for (const key of ['provider', 'model']) {
    if (value[key] !== null && value[key] !== undefined && (typeof value[key] !== 'string' || value[key] === '')) {
      throw new TypeError(`invalid session ${key}`)
    }
  }
}

function parsePending(pending) {
  if (pending === null || pending === undefined) return null
  if (typeof pending !== 'object' || Array.isArray(pending)) {
    throw new TypeError('invalid session scope pending')
  }
  if (typeof pending.commandId !== 'string' || pending.commandId === '') {
    throw new TypeError('invalid session scope pending commandId')
  }
  if (pending.patch === null || typeof pending.patch !== 'object' || Array.isArray(pending.patch)) {
    throw new TypeError('invalid session scope pending patch')
  }
  for (const key of Object.keys(pending.patch)) {
    if (!SCOPE_KEYS.includes(key)) throw new TypeError(`invalid session scope pending patch key ${key}`)
  }
  validateScopeFields(pending.patch)
  return { commandId: pending.commandId, patch: normalizePatchForState(pending.patch) }
}

/**
 * 投影的极简 schema：宿主当前只用 `.parse` 校验持久化缓存与 wire 视图。
 * 不新增 zod 运行时依赖；strict 地拒绝非对象或非法字段。
 */
function makeViewSchema() {
  return {
    parse(value) {
      validateScopeFields(value)
      if (value.rev !== undefined && (!Number.isSafeInteger(value.rev) || value.rev < 0)) {
        throw new TypeError('invalid session scope revision')
      }
      return viewOfSessionScopeState(value)
    },
    safeParse(value) {
      try { return { success: true, data: this.parse(value) } } catch (error) { return { success: false, error } }
    },
  }
}

function makeStateSchema() {
  const viewSchema = makeViewSchema()
  return {
    parse(value) {
      const base = viewSchema.parse(value)
      const pending = parsePending(value.pending)
      return { ...base, pending }
    },
    safeParse(value) {
      try { return { success: true, data: this.parse(value) } } catch (error) { return { success: false, error } }
    },
  }
}

/** 交给宿主 `ctx.sessionProjections.register` 的定义。 */
export function createSessionScopeProjectionDefinition() {
  const stateSchema = makeStateSchema()
  const viewSchema = makeViewSchema()
  return {
    key: SESSION_SCOPE_PROJECTION_KEY,
    stateSchema,
    init: () => freshState(),
    apply: foldSessionScopeEvent,
    wire: { viewSchema, view: viewOfSessionScopeState },
    stateVersion: SESSION_SCOPE_VERSION,
  }
}

/** 投影状态 → 运行时覆盖对象（空字段省略）。 */
export function overrideFromProjectionState(state) {
  const view = viewOfSessionScopeState(state)
  const override = {}
  if (view.enabled !== null) override.enabled = view.enabled
  if (view.strategy !== null) override.strategy = view.strategy
  if (view.provider !== null && view.model !== null) {
    override.provider = view.provider
    override.model = view.model
  }
  return override
}
