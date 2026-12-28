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
 * - `toast` 硬上限 40 字符，单次 `effectsPerInvoke` 上限 4。
 *
 * 隐私边界：这里只推聚合数字，不推会话正文。
 */

import { REASONING_EFFORT_LEVELS, STRATEGIES, isSameModel } from '../config.js'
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

const VALID_EFFORTS = new Set(['', ...REASONING_EFFORT_LEVELS])
const DEFAULT_CATALOG_REFRESH_TIMEOUT_MS = 2500
const DEFAULT_MODEL_INFO_TIMEOUT_MS = 1200
const PICKER_STEP_MAX_SESSIONS = 128

const TOAST_NO_SESSION = '请在具体对话内打开顾问面板操作'
const TOAST_NEED_MODEL = '请先选择本对话顾问模型'
const TOAST_ENABLED = '已开启本对话顾问'
const TOAST_DISABLED = '已关闭本对话顾问'
const TOAST_STRATEGY_CHANGED = '已切换协作模式'
const TOAST_STRATEGY_INVALID = '无效的协作模式'
const TOAST_EFFORT_CHANGED = '已更新思考深度'
const TOAST_EFFORT_CLEARED = '已清除思考深度'
const TOAST_EFFORT_INVALID = '无效的思考深度'
const TOAST_FINAL_ON = '已开启收尾复核'
const TOAST_FINAL_OFF = '已关闭收尾复核'
const TOAST_MODEL_CHANGED = '已选择顾问模型'
const TOAST_PROVIDER_CHANGED = '已切换顾问服务'
const TOAST_PROVIDER_EMPTY = '该服务暂无可用模型'
const TOAST_PROVIDER_INVALID = '请选择顾问服务'
const TOAST_CATALOG_UNAVAILABLE = '模型目录暂不可用，请稍后重试'
const TOAST_MODEL_INVALID = '请选择顾问模型'
const TOAST_COPIED = '已复制统计'
const TOAST_PROBE_SENT = '已发起顾问测活'

/**
 * 注册 DSH Go 原生插槽。
 *
 * @param {object} deps 依赖。
 * @param {() => object} [deps.readConfig] 兼容旧调用：现读全局归一化配置（仅作无会话读取回退）。
 * @param {(sessionId: string|undefined) => object} [deps.readSessionConfig] 按对话读取真实生效配置；无 sessionId 时返回 hasSession:false 的只读视图。
 * @param {(sessionId: string) => {provider?: string, model?: string}|undefined} [deps.readMainModel] 读取该对话当前主模型。
 * @param {(sessionId: string|undefined) => object|undefined} deps.readStats 读会话统计快照。
 * @param {() => object} deps.readGlobalStats 读全局统计快照。
 * @param {(scope: object) => string} deps.buildStatsText 生成可复制的统计文本。
 * @param {() => Promise<Array<object>>} deps.readCatalog 读宿主模型目录。
 * @param {(provider: string, model: string) => Promise<object|undefined>} [deps.readModelInfo] 读单个模型精确元数据（含思考档位）。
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

/** 读取开关事件里的布尔值（DSH Go toggle 可能直接给 boolean，也可能给 on/off 字符串）。 */
function pickToggleValue(event) {
  const raw = pickScalar(event)
  if (typeof raw === 'string') {
    const lower = raw.toLowerCase()
    if (lower === 'on' || lower === 'enable' || lower === 'true') return true
    if (lower === 'off' || lower === 'disable' || lower === 'false') return false
  }
  const value = event?.value
  if (typeof value === 'boolean') return value
  if (value && typeof value === 'object' && typeof value.value === 'boolean') return value.value
  if (value && typeof value === 'object' && Array.isArray(value.values) && typeof value.values[0] === 'boolean') return value.values[0]
  if (typeof event?.args?.value === 'boolean') return event.args.value
  return undefined
}

export function createDshGoHost(deps) {
  const { readConfig, readSessionConfig, readMainModel, readStats, readGlobalStats, buildStatsText, readCatalog, readModelInfo } = deps
  const modelDataPushers = new Set()
  // 选模型面板导航步骤按会话隔离：避免手机端多会话互相串页。
  const pickerStepBySession = new Map()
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

  /** async 桥接回调专用：同步抛错或 Promise reject 都降级为可用视图/短 toast，绝不泄漏 rejection。 */
  const guardAsync = (label, fn, makeFallback) => {
    const runFallback = () => {
      try {
        return makeFallback()
      } catch (fallbackError) {
        // eslint-disable-next-line no-console
        console.warn(`[consult-advisor] dsh-go ${label} fallback failed:`, fallbackError?.name ?? 'error')
        return undefined
      }
    }
    let pending
    try {
      pending = fn()
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn(`[consult-advisor] dsh-go ${label} failed:`, error?.name ?? 'error')
      return Promise.resolve(runFallback())
    }
    return Promise.resolve(pending).catch(error => {
      // eslint-disable-next-line no-console
      console.warn(`[consult-advisor] dsh-go ${label} failed:`, error?.name ?? 'error')
      return runFallback()
    })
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

  /** 当前面板作用域是否绑定到具体对话。 */
  const sessionIdOf = scope => (typeof scope?.sessionId === 'string' && scope.sessionId !== '' ? scope.sessionId : '')

  const pickerScopeKey = scope => sessionIdOf(scope) || '__global__'
  const getPickerStep = scope => pickerStepBySession.get(pickerScopeKey(scope)) || 'home'
  const setPickerStep = (scope, step) => {
    const key = pickerScopeKey(scope)
    if (pickerStepBySession.has(key)) pickerStepBySession.delete(key)
    pickerStepBySession.set(key, step)
    while (pickerStepBySession.size > PICKER_STEP_MAX_SESSIONS) {
      const oldest = pickerStepBySession.keys().next().value
      pickerStepBySession.delete(oldest)
    }
  }

  /** 带短超时读取模型精确元数据（远低于桥接 3s 硬超时，超时/失败静默回退目录声明）。 */
  const readModelInfoForPicker = async (provider, model) => {
    if (typeof readModelInfo !== 'function') return undefined
    let timer = null
    try {
      const timeout = new Promise(resolve => {
        timer = setTimeout(() => resolve(undefined), DEFAULT_MODEL_INFO_TIMEOUT_MS)
        if (timer && typeof timer.unref === 'function') timer.unref()
      })
      const info = await Promise.race([Promise.resolve().then(() => readModelInfo(provider, model)), timeout])
      return info !== null && typeof info === 'object' ? info : undefined
    } catch {
      return undefined
    } finally {
      if (timer !== null) clearTimeout(timer)
    }
  }

  /**
   * 按面板作用域读取真实生效态；无 sessionId 时只返回安全的只读视图。
   * @param {object|undefined} scope 面板作用域。
   * @returns {object} 带 hasSession / sameModelAsMain 的配置视图。
   */
  const readSessionState = scope => {
    const sessionId = sessionIdOf(scope)
    let base
    try {
      if (typeof readSessionConfig === 'function') base = readSessionConfig(sessionId === '' ? undefined : sessionId)
      else if (typeof readConfig === 'function') base = readConfig()
    } catch {
      base = undefined
    }
    const config = base !== null && typeof base === 'object' ? { ...base } : {}
    const hasSession = sessionId !== '' && config.hasSession !== false
    if (!hasSession) {
      config.enabled = false
      config.finalReview = false
      config.sameModelAsMain = false
      config.hasSession = false
      return config
    }
    config.hasSession = true
    config.enabled = config.enabled === true
    config.finalReview = config.finalReview === true
    let main
    if (typeof readMainModel === 'function') {
      try {
        main = readMainModel(sessionId)
      } catch {
        main = undefined
      }
    }
    config.sameModelAsMain = isSameModel(main, config)
    return config
  }

  const toastOnly = text => [{ type: 'toast', text }]

  /** 会话级命令效果：command + 当前面板 refresh + 关联面板 refresh + 短 toast，共 4 项。 */
  const commandEffects = (args, toast, panelId) => {
    const related = panelId === 'advisor-stats' ? 'advisor-model' : 'advisor-stats'
    return [
      { type: 'command', name: 'advisor', args },
      { type: 'refresh' },
      { type: 'refresh', id: related },
      { type: 'toast', text: toast },
    ]
  }

  const sessionAction = (scope, handler) => {
    const config = readSessionState(scope)
    if (!config.hasSession) return toastOnly(TOAST_NO_SESSION)
    return handler(config)
  }

  const toggleEnabled = (scope, event, panelId) => sessionAction(scope, config => {
    const requested = pickToggleValue(event)
    const next = typeof requested === 'boolean' ? requested : config.enabled !== true
    if (next === false) return commandEffects('session off', TOAST_DISABLED, panelId)
    if (typeof config.provider !== 'string' || config.provider === '' || typeof config.model !== 'string' || config.model === '') {
      return toastOnly(TOAST_NEED_MODEL)
    }
    return commandEffects('session on', TOAST_ENABLED, panelId)
  })

  const setStrategy = (scope, event, panelId) => sessionAction(scope, () => {
    const value = pickScalar(event)
    if (!STRATEGIES.includes(value)) return toastOnly(TOAST_STRATEGY_INVALID)
    return commandEffects(`session strategy ${value}`, TOAST_STRATEGY_CHANGED, panelId)
  })

  const setReasoningEffort = (scope, event, panelId) => sessionAction(scope, () => {
    const raw = pickScalar(event)
    if (typeof raw !== 'string') return toastOnly(TOAST_EFFORT_INVALID)
    const next = raw === '__default__' || raw === '' || raw === 'default' || raw === 'clear' ? 'clear' : raw
    const level = next === 'clear' ? '' : next
    if (!VALID_EFFORTS.has(level)) return toastOnly(TOAST_EFFORT_INVALID)
    return commandEffects(
      `session reasoningEffort ${next}`,
      next === 'clear' ? TOAST_EFFORT_CLEARED : TOAST_EFFORT_CHANGED,
      panelId,
    )
  })

  const setFinalReview = (scope, event, panelId) => sessionAction(scope, config => {
    const requested = pickToggleValue(event)
    const next = typeof requested === 'boolean' ? requested : config.finalReview !== true
    return commandEffects(
      `session finalReview ${next ? 'on' : 'off'}`,
      next ? TOAST_FINAL_ON : TOAST_FINAL_OFF,
      panelId,
    )
  })

  // 0ms 同步派发 /advisor test：绝不 await 上游网络测活（桥接回调有 3 秒硬超时）。
  const testAdvisor = (scope, _panelId) => sessionAction(scope, config => {
    if (typeof config.provider !== 'string' || config.provider === '' || typeof config.model !== 'string' || config.model === '') {
      return toastOnly(TOAST_NEED_MODEL)
    }
    return [
      { type: 'command', name: 'advisor', args: 'test' },
      { type: 'toast', text: TOAST_PROBE_SENT },
    ]
  })

  const register = function register(ctx) {
    const dshGo = ctx.dshGo
    if (dshGo === undefined || dshGo === null) return () => {}
    activeDshGo = dshGo

    // 模型目录：宿主 ctx.llm 当前支持的 provider/model。
    let catalogSnapshot = []
    let catalogLoaded = false
    let catalogInflight = null
    const catalogTimeoutMs = Number.isFinite(deps.catalogRefreshTimeoutMs) && deps.catalogRefreshTimeoutMs > 0
      ? deps.catalogRefreshTimeoutMs
      : DEFAULT_CATALOG_REFRESH_TIMEOUT_MS
    const refreshCatalog = () => {
      if (catalogInflight !== null) return catalogInflight
      catalogInflight = (async () => {
        let timer = null
        try {
          if (typeof readCatalog !== 'function') return
          const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('catalog_refresh_timeout')), catalogTimeoutMs)
          })
          const result = await Promise.race([Promise.resolve().then(() => readCatalog()), timeout])
          if (Array.isArray(result?.groups) && (result?.error === undefined || catalogSnapshot.length === 0)) {
            catalogSnapshot = result.groups
          }
          if (result?.error !== undefined) {
            // eslint-disable-next-line no-console
            console.warn('[consult-advisor] dsh-go model catalog read returned error:', String(result.error))
          }
        } catch (error) {
          // 超时或抛错保留上一份目录快照，绝不用空目录覆盖已可用目录。
          // eslint-disable-next-line no-console
          console.warn('[consult-advisor] dsh-go model catalog read failed:', error?.name ?? 'error')
        } finally {
          if (timer !== null) clearTimeout(timer)
          catalogLoaded = true
          catalogInflight = null
        }
      })()
      return catalogInflight
    }
    void refreshCatalog()
    const disposeCatalogEvents = [
      ctx.on?.('llm/adapters-updated', () => {
        void refreshCatalog().then(() => notifyConfigChanged())
      }),
      ctx.on?.('credentials/reference-updated', () => {
        void refreshCatalog().then(() => notifyConfigChanged())
      }),
      ctx.on?.('llm/models-updated', () => {
        void refreshCatalog().then(() => notifyConfigChanged())
      }),
      ctx.on?.('credentials/record-updated', () => {
        void refreshCatalog().then(() => notifyConfigChanged())
      }),
    ]

    // 面板：顾问控制与统计（开/关、协作模式、推理强度、跳转选模型 + 聚合统计）。
    if (typeof dshGo.panel === 'function') {
      guard('panel', () => {
        dshGo.panel('advisor-stats', {
          view: scope => {
            const config = readSessionState(scope)
            const stats = readStats(scope?.sessionId)
            const global = readGlobalStats()
            return advisorPanelView(config, stats, global)
          },
          data: (scope, emit) => {
            const config = readSessionState(scope)
            const stats = readStats(scope?.sessionId)
            const global = readGlobalStats()
            try {
              emit(advisorPanelData(config, stats, global))
            } catch (error) {
              console.warn('[consult-advisor] dsh-go panel emit failed:', error)
            }
          },
          actions: {
            'toggle-enabled': (scope, event) => toggleEnabled(scope, event, 'advisor-stats'),
            'advisor-strategy': (scope, event) => setStrategy(scope, event, 'advisor-stats'),
            'advisor-effort': (scope, event) => setReasoningEffort(scope, event, 'advisor-stats'),
            'advisor-final-review': (scope, event) => setFinalReview(scope, event, 'advisor-stats'),
            'open-model-picker': () => ({ open: 'panel:advisor-model' }),
            'test-advisor': (scope, event) => testAdvisor(scope, 'advisor-stats'),
            'copy-stats': scope => {
              const config = readSessionState(scope)
              const stats = readStats(scope?.sessionId)
              const global = readGlobalStats()
              const text = buildStatsText({ config, stats, global })
              return { copy: text, toast: TOAST_COPIED }
            },
          },
        })
      })
    }

    // 面板：顾问模型选择器（主屏 + 下级服务/模型目录钻取）。
    if (typeof dshGo.panel === 'function') {
      guard('panel:model-picker', () => {
        dshGo.panel('advisor-model', {
          view: scope => guardAsync('panel:model-picker view', async () => {
            if (!catalogLoaded) await refreshCatalog()
            const step = getPickerStep(scope)
            const config = readSessionState(scope)
            const modelInfo = step === 'home' && config.provider !== '' && config.model !== ''
              ? await readModelInfoForPicker(config.provider, config.model)
              : undefined
            return advisorModelPickerView(config, catalogSnapshot, { step, ...(modelInfo !== undefined ? { modelInfo } : {}) })
          }, () => {
            try {
              return advisorModelPickerView(readSessionState(scope), catalogSnapshot, { step: getPickerStep(scope) })
            } catch {
              return { type: 'stack', v: 2, accent: 'app', title: '顾问', style: { gap: 'S' }, children: [{ type: 'text', text: TOAST_CATALOG_UNAVAILABLE }] }
            }
          }),
          data: (scope, emit) => {
            const push = () => {
              try {
                emit(advisorModelPickerData(readSessionState(scope)))
              } catch (error) {
                console.warn('[consult-advisor] dsh-go model panel emit failed:', error)
              }
            }
            modelDataPushers.add(push)
            push()
            return () => {
              modelDataPushers.delete(push)
              pickerStepBySession.delete(pickerScopeKey(scope))
            }
          },
          actions: {
            'go-home': scope => {
              setPickerStep(scope, 'home')
              return { type: 'refresh' }
            },
            'open-providers': scope => {
              setPickerStep(scope, 'providers')
              return { type: 'refresh' }
            },
            'open-models': scope => {
              const config = readSessionState(scope)
              setPickerStep(scope, config.provider === '' ? 'providers' : 'models')
              return { type: 'refresh' }
            },
            'toggle-enabled': (scope, event) => toggleEnabled(scope, event, 'advisor-model'),
            'toggle-final-review': (scope, event) => setFinalReview(scope, event, 'advisor-model'),
            'advisor-strategy': (scope, event) => setStrategy(scope, event, 'advisor-model'),
            'advisor-effort': (scope, event) => setReasoningEffort(scope, event, 'advisor-model'),
            'test-advisor': (scope, event) => testAdvisor(scope, 'advisor-model'),
            'advisor-provider': (scope, event) => guardAsync('action:advisor-provider', async () => {
              if (!catalogLoaded) await refreshCatalog()
              return sessionAction(scope, config => {
                const providerId = pickScalar(event)
                if (typeof providerId !== 'string' || providerId === '' || /\s/.test(providerId)) return toastOnly(TOAST_PROVIDER_INVALID)
                const modelId = resolveModelForProvider(catalogSnapshot, providerId, config.model)
                if (modelId === '') return toastOnly(TOAST_PROVIDER_EMPTY)
                if (/\s/.test(modelId)) return toastOnly(TOAST_PROVIDER_EMPTY)
                setPickerStep(scope, 'models')
                return commandEffects(`session model ${providerId}/${modelId}`, TOAST_PROVIDER_CHANGED, 'advisor-model')
              })
            }, () => toastOnly(TOAST_CATALOG_UNAVAILABLE)),
            'advisor-model': (scope, event) => sessionAction(scope, config => {
              const modelId = pickScalar(event)
              const providerId = config.provider
              if (typeof providerId !== 'string' || providerId === '' || /\s/.test(providerId)) return toastOnly(TOAST_MODEL_INVALID)
              if (typeof modelId !== 'string' || modelId === '' || /\s/.test(modelId)) return toastOnly(TOAST_MODEL_INVALID)
              setPickerStep(scope, 'home')
              return commandEffects(`session model ${providerId}/${modelId}`, TOAST_MODEL_CHANGED, 'advisor-model')
            }),
          },
        })
      })
    }

    // 插件卸载时清掉所有事件监听。
    return () => {
      if (activeDshGo === dshGo) activeDshGo = null
      modelDataPushers.clear()
      pickerStepBySession.clear()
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
