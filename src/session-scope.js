/**
 * 会话级顾问作用域：启停 / 策略 / 顾问模型 pin / 思考深度的纯逻辑与只读会话投影。
 *
 * 只认显式 `/advisor session ...` 命令、`/advisor on|off`（仅本对话）、旧 `/advisor reset|default`
 * 与完整 `provider/model` 模型选择命令；不读取全局 enabled 或全局策略。
 * 状态由已提交且配对成功的 `command/run`（`source.kind === 'user'`）+ `command/done(kind === 'success')`
 * 派生，不新建旁路存储。
 */

import { REASONING_EFFORT_LEVELS, STRATEGIES } from './config.js'

export const SESSION_SCOPE_PROJECTION_KEY = 'consultAdvisorSession'
export const SESSION_SCOPE_VERSION = 3
/** 新版本一次性开启命令在 command/done 中留下的持久化迁移标记（HTML 注释，Markdown 渲染不可见）。 */
export const SESSION_SCOPE_MIGRATION_MARKER = '<!--consult-advisor:session-scope-v3-->'
/** 单条原子开启命令在成功文本末尾留下的会话快照前缀（HTML 注释，Markdown 渲染不可见）。 */
export const SESSION_SCOPE_SNAPSHOT_PREFIX = '<!--consult-advisor:session-snapshot:'
const SESSION_SCOPE_SNAPSHOT_SUFFIX = '-->'
const SESSION_SCOPE_SNAPSHOT_KEYS = Object.freeze(['provider', 'model', 'strategy', 'reasoningEffort'])
const SESSION_SCOPE_SNAPSHOT_VALUE = /^[^\s\u0000-\u001f\u007f]+$/u

const SCOPE_KEYS = Object.freeze(['enabled', 'strategy', 'provider', 'model', 'reasoningEffort', 'finalReview'])
const EMPTY_STATE = Object.freeze({ enabled: null, strategy: null, provider: null, model: null, reasoningEffort: null, finalReview: null, rev: 0, pending: null, migrated: 0 })

function normalizeSessionScopeSnapshot(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  for (const key of Object.keys(value)) {
    if (!SESSION_SCOPE_SNAPSHOT_KEYS.includes(key)) return undefined
  }
  if (!Object.hasOwn(value, 'provider') || !Object.hasOwn(value, 'model') || !Object.hasOwn(value, 'strategy')) return undefined
  for (const key of ['provider', 'model']) {
    if (typeof value[key] !== 'string' || value[key].length === 0 || value[key].length > 256 || !SESSION_SCOPE_SNAPSHOT_VALUE.test(value[key])) return undefined
  }
  if (!STRATEGIES.includes(value.strategy)) return undefined
  if (Object.hasOwn(value, 'reasoningEffort')
    && (typeof value.reasoningEffort !== 'string' || !REASONING_EFFORT_LEVELS.includes(value.reasoningEffort))) return undefined
  const snapshot = { provider: value.provider, model: value.model, strategy: value.strategy }
  if (Object.hasOwn(value, 'reasoningEffort')) snapshot.reasoningEffort = value.reasoningEffort
  return snapshot
}

/**
 * 把本次开启锁定的会话快照编码为不可见的 HTML 注释标记。
 * 只允许白名单字段；JSON 中尖括号与 & 转义，避免提前结束注释或引入 HTML。
 * @param {{provider: string, model: string, strategy: string, reasoningEffort?: string}} snapshot 会话快照。
 * @returns {string} 标记文本。
 */
export function buildSessionScopeSnapshotMarker(snapshot) {
  const normalized = normalizeSessionScopeSnapshot(snapshot)
  if (normalized === undefined) throw new TypeError('invalid advisor session scope snapshot')
  const payload = JSON.stringify(normalized)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
  return `${SESSION_SCOPE_SNAPSHOT_PREFIX}${payload}${SESSION_SCOPE_SNAPSHOT_SUFFIX}`
}

/**
 * 从命令成功文本里读取会话快照；无标记或字段非法时返回 undefined，绝不抛出。
 * @param {unknown} text 命令成功文本。
 * @returns {{provider: string, model: string, strategy: string, reasoningEffort?: string}|undefined} 快照。
 */
export function parseSessionScopeSnapshot(text) {
  if (typeof text !== 'string') return undefined
  const start = text.indexOf(SESSION_SCOPE_SNAPSHOT_PREFIX)
  if (start < 0) return undefined
  const from = start + SESSION_SCOPE_SNAPSHOT_PREFIX.length
  const end = text.indexOf(SESSION_SCOPE_SNAPSHOT_SUFFIX, from)
  if (end < 0) return undefined
  const payload = text.slice(from, end)
  if (payload === '' || payload.length > 1024 || /\s/.test(payload)) return undefined
  let raw
  try {
    raw = JSON.parse(payload)
  } catch {
    return undefined
  }
  return normalizeSessionScopeSnapshot(raw)
}

function freshState() {
  return { ...EMPTY_STATE }
}

/**
 * 解析完整路由 `provider/model`（允许 model 段含 `/`，但禁止任何空白字符与
 * 文档占位符里的尖括号 `<` `>`，避免把 `/advisor <provider>/<model>` 原样写入会话）。
 * @param {unknown} text 原始文本。
 * @returns {{provider: string, model: string}|undefined} 路由或 undefined。
 */
export function parseRouteText(text) {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (raw === '' || /[\s<>]/.test(raw)) return undefined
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
  if (verb === 'reset' || verb === 'default') return arg === '' ? { kind: 'reset' } : { kind: 'bad', error: `${verb} takes no extra argument` }
  if (verb === 'on' || verb === 'enable') return arg === '' ? { kind: 'enabled', value: true } : { kind: 'bad', error: 'on takes no extra argument' }
  if (verb === 'off' || verb === 'disable') return arg === '' ? { kind: 'enabled', value: false } : { kind: 'bad', error: 'off takes no extra argument' }
  if (verb === 'enabled') {
    const lowerArg = arg.toLowerCase()
    if (lowerArg === 'on' || lowerArg === 'enable' || lowerArg === 'true') return { kind: 'enabled', value: true }
    if (lowerArg === 'off' || lowerArg === 'disable' || lowerArg === 'false') return { kind: 'enabled', value: false }
    return { kind: 'bad', error: 'enabled must be on or off' }
  }
  if (verb === 'strategy') {
    if (!STRATEGIES.includes(arg)) return { kind: 'bad', error: `strategy must be one of ${STRATEGIES.join(', ')}` }
    return { kind: 'strategy', value: arg }
  }
  if (verb === 'model' || verb === 'route') {
    if (arg === 'clear') return { kind: 'model', value: undefined }
    const route = parseRouteText(arg)
    if (route === undefined) return { kind: 'bad', error: 'model must be provider/model, or clear' }
    return { kind: 'model', value: route }
  }
  if (verb === 'reasoningeffort' || verb === 'reasoning-effort' || verb === 'reasoning' || verb === 'effort' || verb === 'thinking' || verb === 'thinking-depth') {
    const value = arg.toLowerCase()
    if (value === '') return { kind: 'bad', error: `reasoningEffort must be one of ${REASONING_EFFORT_LEVELS.join(', ')}, or clear` }
    if (value === 'clear' || value === 'default' || value === 'inherit' || value === 'auto') return { kind: 'reasoningEffort', value: null }
    if (value === 'none') return { kind: 'reasoningEffort', value: 'off' }
    if (!REASONING_EFFORT_LEVELS.includes(value)) return { kind: 'bad', error: `reasoningEffort must be one of ${REASONING_EFFORT_LEVELS.join(', ')}, or clear` }
    return { kind: 'reasoningEffort', value }
  }
  if (verb === 'finalreview' || verb === 'final-review' || verb === 'final') {
    const value = arg.toLowerCase()
    if (value === 'on' || value === 'enable' || value === 'true') return { kind: 'finalReview', value: true }
    if (value === 'off' || value === 'disable' || value === 'false') return { kind: 'finalReview', value: false }
    if (value === 'clear' || value === 'default' || value === 'inherit' || value === 'reset') return { kind: 'finalReview', value: null }
    return { kind: 'bad', error: 'finalReview must be on, off, or clear' }
  }
  return { kind: 'bad', error: `unknown session option "${verb}"` }
}

function applyPatch(state, patch) {
  let changed = false
  const next = { ...scopeFields(state), pending: null, migrated: state && state.migrated === 3 ? 3 : 0 }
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
  if (parsed.kind === 'reasoningEffort') return { reasoningEffort: parsed.value }
  if (parsed.kind === 'finalReview') return { finalReview: parsed.value }
  if (parsed.kind === 'reset') return { enabled: null, strategy: null, provider: null, model: null, reasoningEffort: null, finalReview: null }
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
      } else if (lower === 'on' || lower === 'enable' || lower === 'true') {
        parsed = { kind: 'enabled', value: true }
      } else if (lower === 'off' || lower === 'disable' || lower === 'false' || lower === 'none') {
        parsed = { kind: 'enabled', value: false }
      } else {
        const route = parseRouteText(raw)
        if (route === undefined) return current
        // 记住模型不等于开启：旧 `/advisor <provider>/<model>` 只固定模型，不隐式开启本对话。
        parsed = { kind: 'model', value: route }
      }
    }
    let patch = patchOfParsed(parsed)
    if (patch === undefined) return current
    return {
      ...scopeFields(current),
      pending: { commandId, patch: normalizePatchForState(patch) },
      migrated: current && current.migrated === 3 ? 3 : 0,
    }
  }
  if (event?.type === 'command/done') {
    const pending = current.pending
    if (pending === null || pending === undefined || typeof pending !== 'object') return current
    if (event.data?.commandId !== pending.commandId) return current
    if (event.data?.kind !== 'success') {
      return { ...scopeFields(current), pending: null, migrated: current && current.migrated === 3 ? 3 : 0 }
    }
    const patch = { ...(pending.patch ?? {}) }
    if (patch.enabled === true && typeof event.data?.text === 'string') {
      const snapshot = parseSessionScopeSnapshot(event.data.text)
      if (snapshot !== undefined) {
        patch.provider = snapshot.provider
        patch.model = snapshot.model
        patch.strategy = snapshot.strategy
        patch.reasoningEffort = Object.hasOwn(snapshot, 'reasoningEffort') ? snapshot.reasoningEffort : null
      }
    }
    const next = applyPatch(current, patch)
    if (typeof event.data?.text === 'string' && event.data.text.includes(SESSION_SCOPE_MIGRATION_MARKER)) {
      next.migrated = 3
    }
    return next
  }
  return current
}

/** 投影内部纯字段（不含 pending / migrated / 派生 UI 标志）。 */
function scopeFields(state) {
  return {
    enabled: typeof state?.enabled === 'boolean' ? state.enabled : null,
    strategy: STRATEGIES.includes(state?.strategy) ? state.strategy : null,
    provider: typeof state?.provider === 'string' && state.provider !== '' ? state.provider : null,
    model: typeof state?.model === 'string' && state.model !== '' ? state.model : null,
    reasoningEffort: REASONING_EFFORT_LEVELS.includes(state?.reasoningEffort) ? state.reasoningEffort : null,
    finalReview: typeof state?.finalReview === 'boolean' ? state.finalReview : null,
    rev: Number.isSafeInteger(state?.rev) && state.rev >= 0 ? state.rev : 0,
  }
}

/**
 * 只读 wire 视图：保留空值（null 表示继承全局）与版本号，不暴露内部 `pending` / `migrated`。
 * legacy 会话在升级后首次 hydrate 会被迁移闸门关住；wire 用 `needsReenable` 明示，
 * 让胶囊与 /advisor 状态一致显示为关闭，并在一次点击后重新开启。
 */
export function viewOfSessionScopeState(state) {
  const base = scopeFields(state)
  return {
    ...base,
    needsReenable: base.enabled === true && state?.migrated !== 3,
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
  if (value.reasoningEffort !== null && value.reasoningEffort !== undefined && !REASONING_EFFORT_LEVELS.includes(value.reasoningEffort)) {
    throw new TypeError('invalid session reasoningEffort')
  }
  if (value.finalReview !== null && value.finalReview !== undefined && typeof value.finalReview !== 'boolean') {
    throw new TypeError('invalid session finalReview')
  }
}

/** 校验并规范化投影的公共字段；不派生 needsReenable，供内部态与 wire 态各自处理。 */
function parseScopeFields(value) {
  validateScopeFields(value)
  if (value.rev !== undefined && (!Number.isSafeInteger(value.rev) || value.rev < 0)) {
    throw new TypeError('invalid session scope revision')
  }
  return scopeFields(value)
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
      const base = parseScopeFields(value)
      if (value.needsReenable !== undefined && typeof value.needsReenable !== 'boolean') {
        throw new TypeError('invalid session needsReenable')
      }
      // wire 视图本身已带派生标志，必须原样保留；缺省时才按内部态规则派生。
      const needsReenable = typeof value.needsReenable === 'boolean'
        ? value.needsReenable
        : base.enabled === true && value.migrated !== 3
      return { ...base, needsReenable }
    },
    safeParse(value) {
      try { return { success: true, data: this.parse(value) } } catch (error) { return { success: false, error } }
    },
  }
}

function makeStateSchema() {
  return {
    parse(value) {
      const base = parseScopeFields(value)
      const pending = parsePending(value.pending)
      return { ...base, pending, migrated: value.migrated === 3 ? 3 : 0 }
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
  if (view.reasoningEffort !== null) override.reasoningEffort = view.reasoningEffort
  if (view.finalReview !== null) override.finalReview = view.finalReview
  return override
}
