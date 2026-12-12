/**
 * 三通道共用的取消与版本守卫。
 *
 * 为什么需要它
 * ------------
 * 顾问的介入要跨过好几道异步边界：读会话快照、逐次确认、派发、读完整个流、
 * 写覆盖、提交消息。任何一步之间用户都可能**发了新消息**、**切了档**、
 * **改了路由或隐私档位**，或者宿主已经进入下一轮。此时旧建议一旦送出去，
 * 主模型读到的就是「针对上一个任务的意见」，而它正在回答新问题。
 *
 * 所以三条通道（工具 / 巡检 / 收尾审阅）共用同一份守卫，并且都从
 * **读快照之前**开始持有：
 *
 *   - 取消：宿主的 `agent/inbox/inserted` 广播（`runtime.beginInboxWatch`）与
 *     调用方自己的信号、阶段超时合成一个信号，一路传到派发；
 *   - 版本：轮号 + 人工输入代次 + 策略 epoch（`runtime.versionOf`）；
 *   - 实际设置：派发口径指纹 + 顾问路由（`src/dispatch.js`）。
 *
 * 三个复核点缺一不可：**派发前**（`prepareDispatch` 的 `versionCheck`）、
 * **写覆盖前**、**提交消息前**。只有最后一点能挡住「返回后、注入前」这段窗口——
 * 那正是旧建议最容易溜进新任务的地方。
 *
 * 返回值约定：`check()` 返回 `undefined` 表示放行；否则返回
 * `{ status, reason }`，`status` 取工具结果契约里的 `cancelled` / `timeout` / `stale`
 * （见 `src/result.js`），调用方据此**零送达**并照常记资源。
 */

import { isPhaseTimeout, makePhaseSignal } from './runtime.js'
import { scopeFingerprint } from './dispatch.js'

/**
 * 把一次路由读数压成可比较的字符串。
 * @param {{enabled?: boolean, provider?: string, model?: string}|undefined} route 路由。
 * @returns {string} 指纹。
 */
function routeKey(route) {
  if (route === null || route === undefined || typeof route !== 'object') return 'none'
  return `${route.enabled === true ? 'on' : 'off'}:${route.provider ?? ''}/${route.model ?? ''}`
}

/**
 * 开一份取消与版本守卫。
 *
 * @param {{
 *   runtime: object,
 *   agent: object,
 *   session: object,
 *   readConfig: () => object,
 *   readRoute?: (config: object) => {enabled?: boolean, provider?: string, model?: string},
 *   signals?: readonly (AbortSignal|undefined)[],
 *   timeoutMs?: number,
 *   phase?: string,
 * }} options 依赖集合。
 * @returns {{
 *   signal: AbortSignal,
 *   version: {turn: number|undefined, humanGeneration: number, strategyEpoch: number},
 *   check: () => {status: string, reason: string}|undefined,
 *   dispose: () => void,
 * }} 守卫句柄。
 */
export function beginTurnGuard(options) {
  const { runtime, agent, session, readConfig, readRoute, signals = [], timeoutMs, phase = 'dispatch' } = options
  const inbox = runtime.beginInboxWatch(agent)
  const base = [...signals.filter(source => source !== undefined && source !== null), inbox.signal]
  const deadline = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? makePhaseSignal(base, timeoutMs, phase)
    : undefined
  const signal = deadline?.signal ?? (base.length === 1 ? base[0] : AbortSignal.any(base))

  const version = runtime.versionOf?.(session) ?? { turn: undefined, humanGeneration: 0, strategyEpoch: 0 }
  const scope = scopeFingerprint(readConfig?.() ?? {})
  const route = readRoute === undefined ? undefined : routeKey(readRoute(readConfig?.() ?? {}))

  /**
   * 复核取消、任务版本与实际设置；任一项变了就作废这次介入。
   * @returns {{status: string, reason: string}|undefined} 作废原因；undefined 表示放行。
   */
  const check = () => {
    if (inbox.signal.aborted) return { status: 'cancelled', reason: 'new_human_input' }
    for (const source of signals) {
      if (source === undefined || source === null || !source.aborted) continue
      return {
        status: isPhaseTimeout(source.reason) ? 'timeout' : 'cancelled',
        reason: isPhaseTimeout(source.reason) ? `${phase}_timeout` : 'host_cancelled',
      }
    }
    if (deadline !== undefined && deadline.signal.aborted) {
      return { status: 'timeout', reason: `${phase}_timeout` }
    }
    const live = runtime.versionOf?.(session) ?? version
    if (live.turn !== version.turn) return { status: 'stale', reason: 'turn_changed' }
    if (live.humanGeneration !== version.humanGeneration) return { status: 'stale', reason: 'human_input_changed' }
    if (live.strategyEpoch !== version.strategyEpoch) return { status: 'stale', reason: 'strategy_changed' }
    const config = readConfig?.() ?? {}
    if (scopeFingerprint(config) !== scope) return { status: 'stale', reason: 'dispatch_scope_changed' }
    if (readRoute !== undefined && routeKey(readRoute(config)) !== route) {
      return { status: 'stale', reason: 'advisor_route_changed' }
    }
    return undefined
  }

  return {
    signal,
    version,
    check,
    dispose() {
      deadline?.dispose()
      inbox.dispose()
    },
  }
}
