/**
 * DSH Go 宿主半侧：把插件的顾问能力接到 dsh-go 的原生插槽上。
 *
 * 关键约束（来自 dsh-go 的原生插件协议，`docs/plugins/`）：
 * - `ctx.dshGo` 只在**装了 dsh-go 桥接**的主机上存在（本机引擎自带，SSH / 中转远程主机一般没有）；
 * - 所以必须用 `ctx.inject(['dshGo'], …)` 挂载，**不能**把 `dshGo` 写进插件顶层 `inject`
 *   （否则没桥接的主机上整个插件起不来），也不能写 `['dshGo?']`（cordis 没有可选依赖语法，
 *   那个回调永远不执行）。
 * - 每个回调有 3 秒窗口；连续 5 次违规整个插件降级成网页版。所以回调里必须自己兜住异常。
 * - 面板 `emit` 的数据要**每次给全量**，限 4 Hz、限 32 KiB。
 *
 * 隐私边界：这里只推聚合数字，不推会话正文。
 */

import { joinRoute } from './choice-fields.js'
import { readModelCatalog } from './model-catalog.js'
import {
  advisorModelPickerData,
  advisorModelPickerView,
  advisorPanelData,
  advisorPanelView,
  resolveModelForProvider,
  shortModelName,
  shortProviderName,
} from './views.js'

const VALID_STRATEGIES = new Set(['minimax', 'breakthrough', 'proactive'])
const VALID_EFFORTS = new Set(['', 'minimal', 'low', 'medium', 'high', 'xhigh'])
const STRATEGY_NAMES = Object.freeze({
  minimax: '节点把关',
  breakthrough: '疑难会诊',
  proactive: '定时巡检',
})

/**
 * 注册 DSH Go 原生插槽。
 *
 * @param {object} deps 依赖。
 * @param {() => object} deps.readConfig 现读配置（返回归一化配置）。
 * @param {(sessionId: string|undefined) => object|undefined} deps.readStats 读会话统计快照。
 * @param {() => object} deps.readGlobalStats 读全局统计快照。
 * @param {(scope: object) => string} deps.buildStatsText 生成可复制的统计文本。
 * @param {(patch: object) => Promise<boolean>} deps.writeGlobal 写全局配置（volatile 字段）。
 * @param {() => Promise<Array<object>>} deps.readCatalog 读宿主模型目录。
 * @returns {{register: (ctx: object) => () => void, notifyConfigChanged: () => void}} 注册器与即时刷新通知器。
 */
/** 从 options / chips / list action 事件里兼容提取单个字符串值。 */
function pickScalar(event) {
  const val = event?.value
  if (typeof val === 'string') return val
  if (Array.isArray(val)) return typeof val[0] === 'string' ? val[0] : ''
  if (val && typeof val === 'object') {
    if (typeof val.value === 'string') return val.value
    if (Array.isArray(val.values)) return typeof val.values[0] === 'string' ? val.values[0] : ''
  }
  if (typeof event?.args?.value === 'string') return event.args.value
  return undefined
}

/** 从 toggle / button 事件里兼容提取布尔目标值。 */
function pickBool(event) {
  const val = event?.value
  if (typeof val === 'boolean') return val
  if (val && typeof val === 'object' && typeof val.value === 'boolean') return val.value
  return undefined
}

export function createDshGoHost(deps) {
  const { readConfig, readStats, readGlobalStats, buildStatsText, writeGlobal, readCatalog } = deps
  const modelDataPushers = new Set()
  let activeDshGo = null

  /**
   * 安全地跑一个桥接回调：出错、超时、返回不合格都自己兜住。
   * @param {string} label 回调名（用于日志）。
   * @param {() => unknown} fn 回调体。
   * @returns {unknown} 回调结果；出错时返回 undefined。
   */
  const guard = (label, fn) => {
    try {
      return fn()
    } catch (error) {
      // 桥接对连续违规有降级策略，这里把异常吃掉，只记一次日志。
      // eslint-disable-next-line no-console
      console.warn(`[consult-advisor] dsh-go ${label} failed:`, error)
      return undefined
    }
  }

  /** 配置或目录变动后，通知已打开的面板刷新并推送绑定数据。 */
  const notifyConfigChanged = () => {
    for (const push of modelDataPushers) {
      try {
        push()
      } catch {
        // 单个订阅器异常不影响其余订阅。
      }
    }
    try {
      activeDshGo?.refresh?.('advisor-stats')
      activeDshGo?.refresh?.('advisor-model')
    } catch {
      // 桥接未就绪或已释放时忽略。
    }
  }

  /** 切换全局开关（未选模型时交由各面板决定提示或跳转）。 */
  const toggleEnabled = async (emptyResult, extraRefreshId, requested) => {
    const config = readConfig()
    const nextEnabled = typeof requested === 'boolean' ? requested : !config.enabled
    if (nextEnabled && (config.provider === '' || config.model === '')) {
      notifyConfigChanged()
      return emptyResult
    }
    const ok = await writeGlobal({ enabled: nextEnabled })
    notifyConfigChanged()
    const effects = [{ type: 'refresh' }]
    if (typeof extraRefreshId === 'string' && extraRefreshId !== '') {
      effects.push({ type: 'refresh', id: extraRefreshId })
    }
    effects.push({
      type: 'toast',
      text: ok ? (nextEnabled ? '已开启顾问' : '已关闭顾问') : '保存失败，请重试',
    })
    return effects
  }

  /** 切换思考深度并同步刷新双面板。 */
  const setReasoningEffort = async (event, extraRefreshId) => {
    const raw = pickScalar(event)
    if (typeof raw !== 'string') return undefined
    const next = raw === '__default__' || raw === '' ? '' : raw
    if (!VALID_EFFORTS.has(next)) return undefined
    const ok = await writeGlobal({ reasoningEffort: next })
    notifyConfigChanged()
    const effects = [{ type: 'refresh' }]
    if (typeof extraRefreshId === 'string' && extraRefreshId !== '') {
      effects.push({ type: 'refresh', id: extraRefreshId })
    }
    effects.push({
      type: 'toast',
      text: ok ? `思考深度：${next || '默认'}` : '保存失败，请重试',
    })
    return effects
  }

  /** 切换收尾复核开关并同步刷新双面板。 */
  const setFinalReview = async (nextFinalReview, extraRefreshId) => {
    const ok = await writeGlobal({ finalReview: nextFinalReview })
    notifyConfigChanged()
    const effects = [{ type: 'refresh' }]
    if (typeof extraRefreshId === 'string' && extraRefreshId !== '') {
      effects.push({ type: 'refresh', id: extraRefreshId })
    }
    effects.push({
      type: 'toast',
      text: ok ? `收尾复核：${nextFinalReview ? '开启' : '关闭'}` : '保存失败，请重试',
    })
    return effects
  }

  const register = function register(ctx) {
    const dshGo = ctx.dshGo
    if (dshGo === undefined || dshGo === null) return () => {}
    activeDshGo = dshGo

    // 模型目录：宿主 ctx.llm 当前支持的 provider/model。
    let catalogSnapshot = []
    let catalogLoaded = false
    const refreshCatalog = async () => {
      if (typeof readCatalog !== 'function') return
      try {
        const result = await readCatalog()
        catalogSnapshot = Array.isArray(result?.groups) ? result.groups : []
        catalogLoaded = true
      } catch (error) {
        console.warn('[consult-advisor] dsh-go model catalog read failed:', error)
      }
    }
    void refreshCatalog()
    const disposeCatalogEvents = [
      ctx.on?.('llm/adapters-updated', () => {
        void refreshCatalog().then(() => notifyConfigChanged())
      }),
      ctx.on?.('credentials/reference-updated', () => {
        void refreshCatalog().then(() => notifyConfigChanged())
      }),
    ]

    // 面板：顾问控制与统计（开/关、协作模式、推理强度、跳转选模型 + 聚合统计）。
    if (typeof dshGo.panel === 'function') {
      guard('panel', () => {
        dshGo.panel('advisor-stats', {
          view: scope => {
            const config = readConfig()
            const stats = readStats(scope?.sessionId)
            const global = readGlobalStats()
            return advisorPanelView(config, stats, global)
          },
          data: (scope, emit) => {
            const config = readConfig()
            const stats = readStats(scope?.sessionId)
            const global = readGlobalStats()
            try {
              emit(advisorPanelData(config, stats, global))
            } catch (error) {
              console.warn('[consult-advisor] dsh-go panel emit failed:', error)
            }
          },
          actions: {
            'toggle-enabled': () => toggleEnabled(
              [{ type: 'open', page: 'panel:advisor-model' }, { type: 'toast', text: '请先选择顾问模型' }],
              'advisor-model',
            ),
            'advisor-strategy': async (_scope, event) => {
              const value = event?.value?.value
              if (typeof value !== 'string' || !VALID_STRATEGIES.has(value)) return undefined
              const ok = await writeGlobal({ strategy: value })
              notifyConfigChanged()
              return [
                { type: 'refresh' },
                { type: 'toast', text: ok ? `协作模式：${STRATEGY_NAMES[value] ?? value}` : '保存失败，请重试' },
              ]
            },
            'advisor-effort': (_scope, event) => setReasoningEffort(event, 'advisor-model'),
            'advisor-final-review': (_scope, event) => {
              const value = event?.value?.value
              if (value !== 'on' && value !== 'off') return undefined
              return setFinalReview(value === 'on', 'advisor-model')
            },
            'open-model-picker': () => ({ open: 'panel:advisor-model' }),
            'copy-stats': scope => {
              const config = readConfig()
              const stats = readStats(scope?.sessionId)
              const global = readGlobalStats()
              const text = buildStatsText({ config, stats, global })
              return { copy: text, toast: '已复制统计' }
            },
          },
        })
      })
    }

    // 面板：顾问模型选择器（主屏 + 下级服务/模型目录钻取）。
    if (typeof dshGo.panel === 'function') {
      guard('panel:model-picker', () => {
        let pickerStep = 'home'
        dshGo.panel('advisor-model', {
          view: async () => {
            if (!catalogLoaded || catalogSnapshot.length === 0) await refreshCatalog()
            return advisorModelPickerView(readConfig(), catalogSnapshot, { step: pickerStep })
          },
          data: (_scope, emit) => {
            const push = () => {
              try {
                emit(advisorModelPickerData(readConfig()))
              } catch (error) {
                console.warn('[consult-advisor] dsh-go model panel emit failed:', error)
              }
            }
            modelDataPushers.add(push)
            push()
            return () => {
              modelDataPushers.delete(push)
              if (modelDataPushers.size === 0) pickerStep = 'home'
            }
          },
          actions: {
            'go-home': () => {
              pickerStep = 'home'
              return { type: 'refresh' }
            },
            'open-providers': () => {
              pickerStep = 'providers'
              return { type: 'refresh' }
            },
            'open-models': () => {
              const config = readConfig()
              pickerStep = config.provider === '' ? 'providers' : 'models'
              return { type: 'refresh' }
            },
            'toggle-enabled': (_scope, event) => {
              const requested = pickBool(event)
              const config = readConfig()
              const willEnable = typeof requested === 'boolean' ? requested : !config.enabled
              if (willEnable && (config.provider === '' || config.model === '')) {
                pickerStep = config.provider === '' ? 'providers' : 'models'
              }
              return toggleEnabled(
                [{ type: 'refresh' }, { type: 'toast', text: '请先选择顾问模型' }],
                'advisor-stats',
                requested,
              )
            },
            'toggle-final-review': (_scope, event) => {
              const next = pickBool(event) ?? (readConfig().finalReview === false)
              return setFinalReview(next, 'advisor-stats')
            },
            'advisor-effort': (_scope, event) => setReasoningEffort(event, 'advisor-stats'),
            'advisor-provider': async (_scope, event) => {
              const value = pickScalar(event)
              if (typeof value !== 'string' || value === '') return undefined
              if (!catalogLoaded || catalogSnapshot.length === 0) await refreshCatalog()
              const config = readConfig()
              // 换 provider 必须同时把 model 校正到该 provider 的目录里，
              // 否则会留下不属于这个 provider 的 model，路由表认不出来。
              const model = resolveModelForProvider(catalogSnapshot, value, config.model)
              const ok = await writeGlobal({ provider: value, model, route: joinRoute(value, model) })
              pickerStep = 'models'
              notifyConfigChanged()
              const group = catalogSnapshot.find(entry => entry?.id === value)
              const label = shortProviderName(group, value)
              return [
                { type: 'refresh' },
                { type: 'refresh', id: 'advisor-stats' },
                { type: 'toast', text: ok ? `顾问服务：${label}` : '保存失败，请重试' },
              ]
            },
            'advisor-model': async (_scope, event) => {
              const value = pickScalar(event)
              if (typeof value !== 'string' || value === '' || value === '__more__') return undefined
              if (!catalogLoaded || catalogSnapshot.length === 0) await refreshCatalog()
              const config = readConfig()
              const route = joinRoute(config.provider, value)
              const ok = await writeGlobal({
                provider: config.provider,
                model: value,
                route,
                enabled: true,
              })
              pickerStep = 'home'
              notifyConfigChanged()
              const group = catalogSnapshot.find(entry => entry?.id === config.provider)
              const modelObj = Array.isArray(group?.models)
                ? group.models.find(item => item?.id === value)
                : undefined
              const label = shortModelName(modelObj, value)
              return [
                { type: 'refresh' },
                { type: 'refresh', id: 'advisor-stats' },
                { type: 'toast', text: ok ? `顾问模型：${label}` : '保存失败，请重试' },
              ]
            },
          },
        })
      })
    }

    // 插件卸载时清掉所有事件监听。
    return () => {
      if (activeDshGo === dshGo) activeDshGo = null
      modelDataPushers.clear()
      for (const dispose of disposeCatalogEvents) dispose?.()
    }
  }

  return { register, notifyConfigChanged }
}

/**
 * 生成可复制的统计文本（面板的「复制统计」动作）。
 * @param {{config: object, stats: object|undefined, global: object|undefined}} input 输入。
 * @returns {string} 文本。
 */
export function buildStatsText({ config, stats, global }) {
  const s = stats ?? {}
  const g = global ?? {}
  const lines = [
    `顾问：${config.enabled ? '开' : '关'} · ${config.strategy} · ${config.provider}/${config.model}`,
    `本会话调用 ${s.totalCalls ?? 0}（成功 ${s.okCalls ?? 0} / 失败 ${s.failedCalls ?? 0}，巡检 ${s.proactiveCalls ?? 0}）`,
    `顾问 tokens ${s.totalTokens ?? 0}；主模型 tokens ${s.mainTotalTokens ?? 0}；缓存读取 ${s.mainCacheReadTokens ?? 0}`,
    `本次运行覆盖会话数 ${g.sessionCount ?? 0}`,
  ]
  return lines.join('\n')
}
