/**
 * 系统提示词（`section('consult-advisor')` 与 `context('consult-advisor-stuck-nudge')`）
 * 独立生命周期管理器（AD-08）。
 *
 * 为什么拆分并加固：
 *   - DSH 0.3 下 `ctx.emit()` 会跑完所有监听器并把异常合包为 `AggregateError`；
 *   - 同名 `context()` 若在未注销或半挂载状态下重注册，会直接抛错冒泡进 `loader/volatile-update`；
 *   - 将两条句柄的注册与注销彻底解耦为独立变量（取消易失步的布尔标志），配合严格幂等判断、
 *     单侧注入失败时的反向清理与 `try/catch` 兜底，保证开关往返、热更新与部分失败场景均无
 *     重复提示、无半挂载残留、无未捕获异常。
 */

/**
 * 归一化宿主返回的清理句柄。
 * @param {unknown} handle 注册返回值。
 * @returns {(() => void)|undefined} 可调用清理函数。
 */
function normalizeDisposer(handle) {
  if (typeof handle === 'function') return handle
  if (handle !== null && typeof handle === 'object' && typeof handle.dispose === 'function') {
    return () => handle.dispose()
  }
  return undefined
}

/**
 * 创建提示词双句柄生命周期控制器。
 *
 * @param {object} options 配置项。
 * @param {object} options.ctx 宿主上下文（含 `systemPrompt` 与可选 `logger`）。
 * @param {() => boolean} options.isWanted 当前是否应启用提示词。
 * @param {() => object} options.buildSection 构造 `section('consult-advisor')` 定义。
 * @param {() => object} options.buildContext 构造 `context('consult-advisor-stuck-nudge')` 定义。
 * @returns {{
 *   sync: () => boolean,
 *   dispose: () => void,
 *   state: () => { disposed: boolean, sectionActive: boolean, contextActive: boolean },
 * }} 控制器。
 */
export function createPromptLifecycle({ ctx, isWanted, buildSection, buildContext }) {
  let disposed = false
  /** @type {(() => void)|undefined} */
  let sectionDisposer
  /** @type {(() => void)|undefined} */
  let contextDisposer

  const safeDispose = (fn, label) => {
    if (typeof fn !== 'function') return
    try {
      fn()
    } catch (error) {
      ctx?.logger?.warn?.('consult-advisor: 注销 %s 失败（已忽略）：%s', label, String(error))
    }
  }

  const disposeSection = () => {
    const fn = sectionDisposer
    sectionDisposer = undefined
    safeDispose(fn, 'systemPrompt.section(consult-advisor)')
  }

  const disposeContext = () => {
    const fn = contextDisposer
    contextDisposer = undefined
    safeDispose(fn, 'systemPrompt.context(consult-advisor-stuck-nudge)')
  }

  const rollbackAll = () => {
    disposeSection()
    disposeContext()
  }

  /**
   * 按当前开关状态同步两条提示词句柄（严格幂等，永不向外抛未捕获异常）。
   * @returns {boolean} 本次同步是否处于预期稳态（部分失败回滚或已卸载时返回 false）。
   */
  const sync = () => {
    if (disposed) return false

    let wanted = false
    try {
      wanted = isWanted() === true
    } catch (error) {
      ctx?.logger?.warn?.('consult-advisor: 判定提示词开关状态失败，按关闭处理：%s', String(error))
      wanted = false
    }

    if (!wanted) {
      disposeSection()
      disposeContext()
      return true
    }

    const systemPrompt = ctx?.systemPrompt
    const hasSectionApi = typeof systemPrompt?.section === 'function'
    const hasContextApi = typeof systemPrompt?.context === 'function'

    if (hasSectionApi && sectionDisposer === undefined) {
      try {
        const handle = normalizeDisposer(systemPrompt.section(buildSection()))
        if (handle === undefined) {
          throw new TypeError('systemPrompt.section() did not return a disposer')
        }
        sectionDisposer = handle
      } catch (error) {
        ctx?.logger?.warn?.('consult-advisor: 注册 systemPrompt.section(consult-advisor) 失败（已回滚）：%s', String(error))
        rollbackAll()
        return false
      }
    }

    if (hasContextApi && contextDisposer === undefined) {
      try {
        const handle = normalizeDisposer(systemPrompt.context(buildContext()))
        if (handle === undefined) {
          throw new TypeError('systemPrompt.context() did not return a disposer')
        }
        contextDisposer = handle
      } catch (error) {
        ctx?.logger?.warn?.('consult-advisor: 注册 systemPrompt.context(consult-advisor-stuck-nudge) 失败（已回滚）：%s', String(error))
        // 部分失败反向清理：撤掉已挂的 section，保证不留孤立句柄、不触发下次重复注册冲突。
        rollbackAll()
        return false
      }
    }

    return true
  }

  /** 卸载插件时幂等释放全部提示词句柄，后续再调 sync() 静默忽略。 */
  const dispose = () => {
    if (disposed) return
    disposed = true
    rollbackAll()
  }

  return {
    sync,
    dispose,
    state: () => ({
      disposed,
      sectionActive: sectionDisposer !== undefined,
      contextActive: contextDisposer !== undefined,
    }),
  }
}
