/**
 * DSH 0.3 工具可见性管理：局部 `AgentToolRegistry` + `ctx.tools.include(registry)`。
 *
 * 设计对齐 `@deepseek-ai/dsh-tools@0.3.0-rc.1`（`AgentToolRegistry`）与
 * `@deepseek-ai/dsh-tool-web@0.3.0-rc.1`（`src/readiness.ts`）：
 *   1. 不再向全局 `ctx.tools.register(def, { when })` 注册；工具只注册在局部
 *      `AgentToolRegistry` 上，并通过 `ctx.tools.include(registry)` 暴露给宿主，
 *      且保存并在卸载时精确调用 `include()` 返回的 disposer。
 *   2. 覆盖全部刷新触发源：加载时遍历 `ctx.agents.list()`、`agent/created`、
 *      `session/event`（`model/selection` / `request/header` / `agent-preset/selected`，
 *      同时比较 `provider` 与 `model` 以覆盖同供应商 A→B→A 换模），以及外部调用
 *      `refreshAll()` / `refreshSession(sessionId)`（配置、开关、策略、范围、会话覆盖变更）。
 *   3. 并发防竞态与卸载守卫：每个 `agent` 的最新检查持有独立 token，新检查立即作废
 *      旧异步结果；`closed` 置位后静默丢弃迟到回调并抑制日志。
 *   4. 离线/无宿主包兼容：优先加载 `@deepseek-ai/dsh-tools/pipeline` 的 `AgentToolRegistry`，
 *      离线单测或未提供该子路径时回落到同契约的 `FallbackAgentToolRegistry`，并支持
 *      `createRegistry` 显式注入。
 */

/** @type {(new () => { register: Function, get: Function, getAll: Function, set: Function }) | undefined} */
let HostAgentToolRegistry
try {
  const mod = await import('@deepseek-ai/dsh-tools/pipeline')
  if (typeof mod?.AgentToolRegistry === 'function') {
    HostAgentToolRegistry = mod.AgentToolRegistry
  }
} catch {
  // 离线单测或未提供 @deepseek-ai/dsh-tools/pipeline 的环境回落到本地同契约实现。
  HostAgentToolRegistry = undefined
}

/**
 * 与 `@deepseek-ai/dsh-tools@0.3.0-rc.1` `AgentToolRegistry` 同契约的轻量本地实现。
 *
 * `ctx.tools.include()` 只消费 `Pick<ToolRegistry, 'get' | 'getAll'>`；
 * 本类保持完全一致的 `register / get / getAll / set` 语义（含未知工具名抛错与替换语义），
 * 供干净离线单测或无 `@deepseek-ai/dsh-tools/pipeline` 时使用。
 */
export class FallbackAgentToolRegistry {
  /** @type {Map<string, object>} */
  #tools = new Map()
  /** @type {WeakMap<object, ReadonlySet<string>>} */
  #added = new WeakMap()

  /**
   * 在本局部注册表注册工具，返回幂等反注册函数。
   * @param {object} tool 工具定义（含 `name`）。
   * @returns {() => void} 幂等 disposer。
   */
  register(tool) {
    const name = tool?.name
    if (typeof name !== 'string' || name === '') {
      throw new TypeError('tool must have a non-empty string name')
    }
    if (this.#tools.has(name)) {
      throw new Error(`tool "${name}" is already registered in an Agent tool registry`)
    }
    this.#tools.set(name, tool)
    let active = true
    return () => {
      if (!active) return
      active = false
      if (this.#tools.get(name) === tool) this.#tools.delete(name)
    }
  }

  /**
   * 按名称与作用域查询工具。
   * @param {string} name 工具名。
   * @param {object|undefined} [scope] Agent 作用域；省略时返回未限域视图。
   * @returns {object|undefined} 工具定义。
   */
  get(name, scope) {
    if (scope !== undefined && this.#added.get(scope)?.has(name) !== true) return undefined
    return this.#tools.get(name)
  }

  /**
   * 列出当前作用域可见的全部工具。
   * @param {object|undefined} [scope] Agent 作用域；省略时返回全部已注册工具。
   * @returns {readonly object[]} 工具定义数组。
   */
  getAll(scope) {
    const all = [...this.#tools.values()]
    if (scope === undefined) return all
    const names = this.#added.get(scope)
    return names === undefined ? [] : all.filter(tool => names.has(tool.name))
  }

  /**
   * 替换指定 Agent 可见的工具名集合（覆盖写语义）。
   * @param {object} agent 目标 Agent。
   * @param {readonly string[]} names 已注册的工具名列表；空数组表示隐藏全部工具。
   */
  set(agent, names) {
    const registered = new Set(this.#tools.keys())
    const unknown = names.filter(name => !registered.has(name))
    if (unknown.length > 0) {
      throw new Error(
        `cannot add unregistered tool${unknown.length > 1 ? 's' : ''} ${unknown.map(name => `"${name}"`).join(', ')} to an Agent`,
      )
    }
    this.#added.set(agent, new Set(names))
  }
}

/**
 * 创建局部 `AgentToolRegistry`（优先宿主 `@deepseek-ai/dsh-tools/pipeline`，否则回落本地实现）。
 * @returns {{ register: Function, get: Function, getAll: Function, set: Function }} 注册表实例。
 */
export function createAgentToolRegistry() {
  return HostAgentToolRegistry !== undefined
    ? new HostAgentToolRegistry()
    : new FallbackAgentToolRegistry()
}

/** 当前是否已解析到宿主 `@deepseek-ai/dsh-tools/pipeline` 的 `AgentToolRegistry`。 */
export function hasHostAgentToolRegistry() {
  return HostAgentToolRegistry !== undefined
}

/**
 * 安全读取 Agent 当前绑定的主模型选择（`agent.model.current()`）。
 * @param {object|undefined} agent 宿主 Agent。
 * @returns {{provider?: string, model?: string}|undefined} 模型选择快照。
 */
export function readAgentModelSelection(agent) {
  try {
    const current = typeof agent?.model?.current === 'function' ? agent.model.current() : undefined
    if (current !== null && typeof current === 'object') {
      return {
        provider: typeof current.provider === 'string' ? current.provider : undefined,
        model: typeof current.model === 'string' ? current.model : undefined,
      }
    }
  } catch {
    // 已销毁或精简桩对象上读取异常时按无选择处理。
  }
  return undefined
}

/**
 * 安全解析宿主 `agents` 服务。
 * @param {object} ctx 宿主上下文。
 * @returns {{list?: () => Iterable<object>, get?: (sessionId: string) => object|undefined}|undefined} agents 服务。
 */
function resolveAgentsService(ctx) {
  try {
    if (ctx?.agents !== undefined) return ctx.agents
  } catch {
    // 未注入时容错回退。
  }
  try {
    return typeof ctx?.get === 'function' ? ctx.get('agents') : undefined
  } catch {
    return undefined
  }
}

/**
 * 挂载基于局部 `AgentToolRegistry` 的工具可见性控制器。
 *
 * @param {object} options 配置项。
 * @param {object} options.ctx 宿主上下文（需 `ctx.tools.include`，可选 `ctx.agents` 与 `ctx.on`）。
 * @param {object} options.tool 工具定义（必须包含 `name`）。
 * @param {(agent: object, modelSelection: {provider?: string, model?: string}|undefined) => (boolean | Promise<boolean>)} options.isEligible 资格判定函数（支持同步布尔值或异步 Promise）。
 * @param {() => object} [options.createRegistry] 可选注入点，用于自定义或测试 `AgentToolRegistry` 实例。
 * @returns {{
 *   registry: object,
 *   check: (agent: object) => Promise<void>,
 *   refreshAgent: (agent: object) => void,
 *   refreshSession: (sessionId: string|undefined) => void,
 *   refreshAll: () => void,
 *   dispose: () => void,
 * }} 控制器句柄。
 */
export function mountToolVisibility({ ctx, tool, isEligible, createRegistry = createAgentToolRegistry }) {
  const registry = createRegistry()
  const disposeRegistration = registry.register(tool)

  let disposeInclude = () => {}
  if (typeof ctx?.tools?.include === 'function') {
    try {
      const handle = ctx.tools.include(registry)
      if (typeof handle === 'function') disposeInclude = handle
    } catch (error) {
      disposeRegistration()
      throw error
    }
  } else {
    // 严格遵守 DSH 0.3 范式：禁止回退到全局 ctx.tools.register 造成双注册或无 when 泄漏。
    ctx?.logger?.warn?.(
      'consult-advisor: ctx.tools.include 不可用，工具 %s 未挂载到宿主注册表',
      tool.name,
    )
  }

  let closed = false
  /**
   * 每个 Agent 最近一次检查的令牌：
   * - 按对象身份防并发竞态（新检查立即作废旧异步结果）；
   * - 同时记录 `(provider, model)`，用于 `session/event` 覆盖同供应商 A→B→A 换模判定。
   * @type {WeakMap<object, { provider: string|undefined, model: string|undefined }>}
   */
  const checks = new WeakMap()
  /** 已告警过的失败路由键（成功一次后重新武装，避免日志刷屏）。 */
  const failing = new Set()

  const report = (level, message, error) => {
    if (!closed) ctx?.logger?.[level]?.(`${message}: %o`, error)
  }

  const applyResult = (agent, token, available) => {
    if (!closed && checks.get(agent) === token) {
      try {
        registry.set(agent, available === true ? [tool.name] : [])
      } catch (error) {
        report('error', `consult-advisor: 写入 ${tool.name} 对会话 ${agent?.session?.id ?? agent?.id ?? 'unknown'} 的可见性失败`, error)
      }
    }
  }

  const routeKeyOf = selection => `${selection?.provider ?? ''}/${selection?.model ?? ''}`

  /**
   * 评估并同步单个 Agent 的工具可见性。
   * - 同步 `isEligible`：立即同步写入 `registry.set`，消除下一步前的微任务窗口；
   * - 异步 `isEligible`：等待 settle 后受 `closed` 与 `checks.get(agent) === token` 双重守卫保护。
   * @param {object|undefined} agent 目标 Agent。
   * @returns {Promise<void>} 检查完成 Promise。
   */
  const check = agent => {
    if (closed || agent === undefined || agent === null) return Promise.resolve()
    const selection = readAgentModelSelection(agent)
    const token = { provider: selection?.provider, model: selection?.model }
    checks.set(agent, token)
    const failKey = routeKeyOf(selection)

    let outcome
    try {
      outcome = isEligible(agent, selection)
    } catch (error) {
      if (!failing.has(failKey)) {
        failing.add(failKey)
        report('warn', `consult-advisor: 无法判定 ${tool.name} 对会话 ${agent?.session?.id ?? agent?.id ?? 'unknown'} 的可见性，已按安全优先隐藏`, error)
      }
      applyResult(agent, token, false)
      return Promise.resolve()
    }

    if (outcome !== null && (typeof outcome === 'object' || typeof outcome === 'function') && typeof outcome.then === 'function') {
      return Promise.resolve(outcome).then(
        available => {
          failing.delete(failKey)
          applyResult(agent, token, available === true)
        },
        error => {
          if (!failing.has(failKey)) {
            failing.add(failKey)
            report('warn', `consult-advisor: 异步判定 ${tool.name} 对会话 ${agent?.session?.id ?? agent?.id ?? 'unknown'} 的可见性失败，已按安全优先隐藏`, error)
          }
          applyResult(agent, token, false)
        },
      )
    }

    failing.delete(failKey)
    applyResult(agent, token, outcome === true)
    return Promise.resolve()
  }

  const checkInBackground = agent => {
    if (closed || agent === undefined || agent === null) return
    check(agent).catch(error => {
      report('error', `consult-advisor: 更新 ${tool.name} 对会话 ${agent?.session?.id ?? agent?.id ?? 'unknown'} 的可见性失败`, error)
    })
  }

  const refreshAll = () => {
    if (closed) return
    const agents = resolveAgentsService(ctx)
    if (typeof agents?.list !== 'function') return
    let listed
    try {
      listed = agents.list()
    } catch (error) {
      report('error', `consult-advisor: 枚举活动会话以刷新 ${tool.name} 可见性失败`, error)
      return
    }
    if (!listed || typeof listed[Symbol.iterator] !== 'function') return
    for (const agent of listed) {
      try {
        checkInBackground(agent)
      } catch (error) {
        report('error', `consult-advisor: 刷新 ${tool.name} 对会话 ${agent?.session?.id ?? agent?.id ?? 'unknown'} 的可见性异常`, error)
      }
    }
  }

  const refreshSession = sessionId => {
    if (closed || typeof sessionId !== 'string' || sessionId === '') return
    const agents = resolveAgentsService(ctx)
    const agent = typeof agents?.get === 'function' ? agents.get(sessionId) : undefined
    if (agent !== undefined) checkInBackground(agent)
  }

  const disposeAgentCreated = ctx?.on?.('agent/created', async payload => {
    if (closed) return
    const agent = payload?.agent
    if (agent !== undefined) await check(agent)
    return undefined
  })

  const disposeSessionEvent = ctx?.on?.('session/event', (session, event) => {
    if (closed) return
    const type = event?.type
    if (type !== 'model/selection' && type !== 'request/header' && type !== 'agent-preset/selected') return
    const sessionId = session?.id
    if (typeof sessionId !== 'string' || sessionId === '') return
    const agents = resolveAgentsService(ctx)
    const agent = typeof agents?.get === 'function' ? agents.get(sessionId) : undefined
    if (agent === undefined) return
    if (type !== 'agent-preset/selected') {
      const prev = checks.get(agent)
      const current = readAgentModelSelection(agent)
      // 同时比较 provider 与 model：同供应商 A→B→A 换模必须重查，仅当两者皆未变且曾检查过时短路。
      if (prev !== undefined && prev.provider === current?.provider && prev.model === current?.model) {
        return
      }
    }
    checkInBackground(agent)
  })

  // 插件加载时立即对所有已存在 Agent 补齐可见性状态。
  refreshAll()

  const dispose = () => {
    if (closed) return
    closed = true
    const safeDispose = (label, fn) => {
      if (typeof fn !== 'function') return
      try {
        fn()
      } catch (error) {
        ctx?.logger?.warn?.('consult-advisor: 卸载工具可见性 %s 失败（已隔离继续）：%s', label, String(error))
      }
    }
    safeDispose('agent/created', disposeAgentCreated)
    safeDispose('session/event', disposeSessionEvent)
    safeDispose('tools.include', disposeInclude)
    safeDispose('registry.register', disposeRegistration)
  }

  return {
    registry,
    check,
    refreshAgent: checkInBackground,
    refreshSession,
    refreshAll,
    dispose,
  }
}
