/**
 * consult-advisor：DSH 的顾问模式插件（Host bundle + Web 卡片）。
 *
 * 对齐 MiniMax Code 顾问模式：
 *   - 设置里一个全局开关；
 *   - 输入框模型菜单里一行「顾问」，显示当前顾问模型并可一键开关；
 *   - `/advisor` 与设置页是**同一个全局开关**；
 *   - 打开后由**主模型自主决定**何时咨询，没有触发词；
 *   - 顾问只给书面建议，没有工具、没有读取权、没有授权权力。
 *
 * 三条入口写的是同一份配置：settings 表单写它、`/advisor` 写它、模型菜单那一行
 * 也写它。配置每次读都从 `rawConfig` 现算，所以改完立即生效，不需要重启宿主。
 */

import z from '@deepseek-ai/schemastery'

import {
  REASONING_EFFORT_LEVELS,
  STRATEGIES,
  isNativeTopLevel,
  isPilotPreset,
  isSameModel,
  matchesMainModel,
  normalizeConfig,
  resolvePresetId,
} from './src/config.js'
import { createAdvisorAsk } from './src/advisor-ask.js'
import { createAdvisorCommand } from './src/advisor-command.js'
import { createAdvisorState, createAuditState } from './src/advisor-state.js'
import {
  SESSION_SCOPE_PROJECTION_KEY,
  createSessionScopeProjectionDefinition,
  overrideFromProjectionState,
} from './src/session-scope.js'
import { armAudit, createAuditHook, createAuditObserver, createAuditPreStep } from './src/audit.js'
import { addBounded, setBounded } from './src/bounded-map.js'
import { applyDynamicChoiceFields, applyStaticChoiceFields, joinRoute, splitRoute } from './src/dsh-go/choice-fields.js'
import { buildStatsText, createDshGoHost } from './src/dsh-go/host.js'
import { readModelCatalog, readModelMetadata } from './src/dsh-go/model-catalog.js'
import { createFinalReviewHook } from './src/final-review.js'
import { createInsights } from './src/insights.js'
import { mainModelSection, stuckNudge } from './src/policy.js'
import { createProactivePreStep } from './src/proactive.js'
import { probeAdvisorRoute, registerProbeRoute, registerStatsRoute } from './src/probe.js'
import { createPromptLifecycle } from './src/prompt-lifecycle.js'
import { registerReviewActionRoute } from './src/review-action.js'
import { createRuntime } from './src/runtime.js'
import { createTool } from './src/tool.js'
import { mountToolVisibility, readAgentModelSelection } from './src/tool-visibility.js'

/** 插件名。 */
export const name = 'consult-advisor'

/**
 * 配置 schema（含兼容旧 profile 的隐藏活配置）。
 *
 * `.volatile()` 字段在这里是**引用**：宿主改设置时把新值写进引用，插件不需要重载。
 * `.hidden()` 字段已从 DSH Go 原生设置页隐藏，但仍保留字段定义、默认值与 volatile
 * 引用，供旧 profile 兼容读取、校验与同步；其余 20 个有效全局配置保持可见。
 * 日常开关、模型、策略、思考深度与收尾复核走当前对话的「顾问」胶囊。
 *
 * 每个字段都带一条 `description`：DSH 的原生配置表单（DSH Go 手机端）用它当字段
 * 标题与说明——取描述里开头那段中文（≤18 字）作标题、其余作说明，
 * 所以这里写「顾问服务：……」这类中文前缀，表单里就不会露出英文键名。
 * 描述用 `{ zh, en }` 双语，宿主按界面语言取。
 */
export const Config = z.object({
  /** 旧全局开关：已从 DSH Go 原生设置页隐藏，仅保留旧 profile 兼容读取，不再控制本对话启停。 */
  enabled: z.boolean().default(false).volatile().hidden()
    .description({ zh: '启用（已隐藏）：旧全局开关，仅保留旧 profile 兼容读取；本对话启停以顾问胶囊为准。', en: 'Enable (hidden): legacy global switch kept only for old profile compatibility; use the advisor capsule for per-conversation control.' }),
  /** 组合顾问路由（`"provider/model"`）；已从 DSH Go 原生设置页隐藏，保留旧 profile 兼容读取，并继续与 provider/model 双向同步。 */
  route: z.string().default('').volatile().hidden()
    .description({ zh: '顾问模型：从这个宿主当前支持的模型里选。', en: 'Advisor model: pick one from the models this host supports.' }),
  /** 顾问路由的 provider（在 DSH Go 原生表单隐藏，由 `route` 联动写回，供网页端 / 命令 / 运行时读取）。 */
  provider: z.string().default('').volatile().hidden()
    .description({ zh: '顾问服务：提供方路由名；手机端在「选择顾问模型」面板里点选。', en: 'Advisor service: the provider route; pick it in the "Choose advisor model" panel.' }),
  /** 顾问路由的 model（在 DSH Go 原生表单隐藏，由 `route` 联动写回，供网页端 / 命令 / 运行时读取）。 */
  model: z.string().default('').volatile().hidden()
    .description({ zh: '顾问模型 ID：模型 id；手机端在「选择顾问模型」面板里点选。', en: 'Advisor model id; pick it in the "Choose advisor model" panel.' }),
  /** 顾问自己的推理强度；空串表示用适配器默认。 */
  reasoningEffort: z.string().default('').volatile()
    .description({ zh: '推理强度：顾问自己的思考深度；留空用适配器默认。', en: "Reasoning effort: the advisor's own thinking depth; empty uses the adapter default." }),
  /** 协作模式：旧全局字段，已从 DSH Go 原生设置页隐藏，仅保留旧 profile 兼容读取与静态 union 校验。 */
  strategy: z.string().default('minimax').volatile().hidden()
    .description({ zh: '协作模式：节点把关 / 疑难会诊 / 定时巡检。', en: 'Strategy: checkpoint review / hard-case consultation / periodic patrol.' }),
  /** 定时巡检间隔步数（对齐 MiniMax Code v3.1.22 reviewEverySteps，默认 10 步）。 */
  reviewEverySteps: z.number().default(10).volatile()
    .description({ zh: '巡检步数：定时巡检每隔多少步请顾问看一次。', en: 'Review every steps: how often the periodic patrol asks the advisor.' }),
  /** 生效范围：all（所有主模型）或 selected（仅指定主模型）。 */
  scope: z.string().default('all').volatile()
    .description({ zh: '生效范围：全部主模型，或仅限指定的主模型。', en: 'Scope: all main models, or only the listed ones.' }),
  /** 收尾复核：旧全局字段，已从 DSH Go 原生设置页隐藏，仅保留旧 profile 兼容读取；本对话开关在顾问胶囊中设置。 */
  finalReview: z.boolean().default(true).volatile().hidden()
    .description({ zh: '收尾复核：回合收尾时由运行时请顾问复核一次（初答可能已显示），有建议就让主模型补充或改写回复。', en: 'Turn-end review: the runtime asks the advisor once at turn end (initial reply may already be visible), and the main model follows up or rewrites its reply if there is advice.' }),
  /** 「中途汇报」回合（只读巡检 / 异步等待）是否要审：跳过，还是改用阶段巡检口径。 */
  finalReviewInterimMode: z.string().default('skip').volatile().hidden()
    .description({ zh: '中途汇报审阅：只查状态、等后台这类回合跳过收尾审阅（可选改为按阶段巡检口径审）。', en: 'Interim turns: skip the final review for progress-only turns, or review them with the interim rubric.' }),
  /** proactive 模式下回合没走到巡检步数就收尾时，是否补一次收尾审阅。 */
  finalReviewProactiveFallback: z.boolean().default(true).volatile().hidden()
    .description({ zh: '早停兜底：定时巡检模式下回合提前收尾时补审一次，避免短回合一次都碰不到顾问。', en: 'Early-stop fallback: review once when a periodic-patrol turn closes before reaching the patrol interval.' }),
  /** 仅指定主模型时的白名单（每项形如 "provider/model"）。 */
  mainModels: z.array(z.string()).default([]).volatile()
    .description({ zh: '指定主模型：生效范围选「仅指定」时生效的主模型清单。', en: 'Main models: which main models are in scope when the scope is "selected".' }),
  /** 决策日志：把每次顾问介入的元数据落盘（不含正文），便于跨会话汇总效果。 */
  decisionLogEnabled: z.boolean().default(true).volatile()
    .description({ zh: '决策日志：把每次顾问介入的元数据写到本地文件，不记正文。', en: 'Decision log: write each advisor call metadata to a local file; no text is stored.' }),
  /** 隐私档位：`full` 转发窗口内对话；`summary` 只转发用户与助手的文字轮次（工具结果、工具参数、运行时通知与图片一律不出本机）。 */
  privacyTier: z.string().default('full').volatile()
    .description({ zh: '隐私档位：发送窗口内对话与工具输出，或只发送对话文字（工具结果与图片不出本机）。', en: 'Privacy tier: send bounded conversation with tool outputs, or text-only summary without tool results.' }),
  /** 发送前是否弹出确认预览卡；新装默认关闭（静默脱敏外发），显式开启后常规外发逐次确认；仅 /advisor audit 始终强制确认。 */
  confirmBeforeSend: z.boolean().default(false).volatile()
    .description({ zh: '外发前确认：新装默认关闭（常规单包静默脱敏外发）；开启后常规外发先弹预览确认卡；独立复核（/advisor audit）始终强制确认。', en: 'Confirm before sending: off by default on fresh installs (ordinary single-payload sends go out silently after redaction); when on, regular sends show a preview card first; explicit audit (/advisor audit) always requires confirmation.' }),
  /** 图片外发总闸门：关掉就完全不外发图片。 */
  outboundImagesEnabled: z.boolean().default(true).volatile()
    .description({ zh: '外发图片：关掉就完全不把图片发给顾问。', en: 'Send images: turn off to never send images to the advisor.' }),
  /** 一次外发最多带几张图片（0 = 不限）。 */
  maxOutboundImages: z.number().default(4).volatile()
    .description({ zh: '图片张数上限：一次外发最多带几张图，0 表示不限。', en: 'Image count cap: how many images one request may carry (0 = no limit).' }),
  /** 单张图片的编码字节上限（超过的图片直接不带）。 */
  maxOutboundImageBytes: z.number().default(1048576).volatile()
    .description({ zh: '单图体积上限：超过这个字节数的图片不外发（默认 1 MB）。', en: 'Per-image size cap: images larger than this are not sent (default 1 MB).' }),
  /** 外发前是否对完整对话做机器标识脱敏（路径/邮箱/长数字）。 */
  redactBeforeSend: z.boolean().default(true).volatile()
    .description({ zh: '脱敏：外发前把路径、邮箱等机器标识打码。', en: 'Redaction: mask paths, emails and other machine identifiers before sending.' }),
  /** 正文命中高置信凭据时的动作：mask 原地打码；block 整包拦截。 */
  secretPolicy: z.string().default('mask').volatile()
    .description({ zh: '凭据处理：命中密钥时打码继续，或整包拦截不发。', en: 'Secret handling: mask and continue, or block the whole request.' }),
  /** 上下文覆盖策略：economy 经济 / smart 智能 / complete 完整。 */
  contextStrategy: z.string().default('smart').volatile()
    .description({ zh: '上下文策略：经济 / 智能 / 完整三档，决定证据覆盖的积极程度。', en: 'Context strategy: economy / smart / complete evidence coverage.' }),
  /** 显式声明顾问模型上下文窗口；0 表示读宿主元数据。 */
  modelContextWindow: z.number().default(0).volatile()
    .description({ zh: '模型窗口：手工声明上下文窗口 Token，0 表示自动读取。', en: 'Model context window: explicit token window; 0 reads host metadata.' }),
  /** 独立复核开关口径：explicit 只认 /advisor audit；off 关闭。 */
  auditPolicy: z.string().default('explicit').volatile()
    .description({ zh: '独立复核：explicit 只认 /advisor audit 标记；off 关闭整条通道。', en: 'Audit policy: explicit only via /advisor audit; off disables the channel.' }),
  /** 独立复核谱系口径。 */
  auditFamilyPolicy: z.string().default('prefer_different').volatile()
    .description({ zh: '复核谱系：prefer_different 尽量不同模型；require_verified_different 无法核实则不发。', en: 'Audit lineage: prefer a different model, or require verified different lineage.' }),
  /** 会话内顾问调用次数上限；0 = 不限。 */
  budgetMaxCallsPerSession: z.number().default(0).volatile()
    .description({ zh: '会话上限：单个会话内最多请顾问几次，0 表示不限。', en: 'Session cap: how many advisor calls one session may make; 0 means unlimited.' }),
  /** 每日顾问调用次数上限；0 = 不限（跨会话、跨重启累计）。 */
  budgetMaxCallsPerDay: z.number().default(0).volatile()
    .description({ zh: '每日上限：一天内最多请顾问几次，0 表示不限。', en: 'Daily cap: how many advisor calls one day may make; 0 means unlimited.' }),
  /** 单个会话 Token 上限；0 = 不限。 */
  budgetMaxTokensPerSession: z.number().default(0).volatile()
    .description({ zh: '会话 Token 上限：单个会话累计使用多少 Token 后停发，0 表示不限。', en: 'Session token cap: accumulated advisor tokens per session; 0 means unlimited.' }),
  /** 每日 Token 上限；0 = 不限。 */
  budgetMaxTokensPerDay: z.number().default(0).volatile()
    .description({ zh: '每日 Token 上限：一天内累计使用多少 Token 后停发，0 表示不限。', en: 'Daily token cap: accumulated advisor tokens per day; 0 means unlimited.' }),
})

/**
 * 需要的宿主服务。
 *
 * `commands` 是硬依赖：MiniMax 的 `/advisor` 是三条入口之一，缺了它就不算对齐。
 * dsh-base 一直挂着 `commands`，所以这里写进 inject 是安全的；早先靠
 * `typeof ctx.commands?.register` 探测的写法在 cordis 下会直接抛
 * "cannot get property commands without inject"，被 catch 吞掉后命令静默消失。
 * `agents` 是 0.3 局部 `AgentToolRegistry` 刷新所需：插件加载时遍历已存在 Agent、
 * `session/event` 查当前会话对应的 Agent，缺了它会在 Cordis 严格模式下抛未注入错误。
 */
export const inject = ['tools', 'llm', 'userQuestions', 'systemPrompt', 'commands', 'agents']

/** 配置命名空间（等于 profile patch 里这一行的 id）。 */
export const CONFIG_NAMESPACE = 'consult-advisor'

/**
 * 激活插件。
 * @param {object} ctx 宿主上下文。
 * @param {object} rawConfig 插件行配置（含 volatile 引用字段）。
 * @returns {() => void} 清理函数。
 */
export function apply(ctx, rawConfig) {
  // 观测层（决策日志 + 采纳推断 + 预算闸门）在运行时创建：它要读易失配置，
  // 而配置随时可能被用户在设置页改掉。
  const insights = createInsights({
    readConfig: () => current().config,
    sessionUsage: sessionId => runtime.sessionUsageOf?.(sessionId) ?? { totalCalls: 0, totalTokens: 0 },
  })
  const runtime = createRuntime({ insights })
  // 会话级作用域：enabled/strategy/provider/model 稀疏覆盖；缺省字段继承全局。
  const advisorState = createAdvisorState()
  let sessionProjectionHandle = null
  let notifyDshGoChanged = () => {}
  // 迁移期间采用 fail-closed：每次 hydrate 都检查。只要投影给出 enabled=true 却缺少新版持久化
  // 迁移标记，且本进程未显式开启过该对话，就一律拦截，避免首次 hydrate 恰好是关闭态时旧
  // enabled=true 在后续折叠中被静默放行。只有本对话显式 enabled:true 重新开启才解除。
  const explicitlyEnabledSessions = new Set()
  // 命令处理器同步写入覆盖时，本次 command/done 尚未提交，会话投影仍是旧状态。
  // 这段时间里禁止 hydrate 用旧投影回写内存，否则会吞掉刚写入的 enabled/strategy/route
  // 或把 reset 掉的旧覆盖复活；提交后的 session/event 会正常回灌并校正。
  const commandWriteInFlight = new Set()
  const hydrateSessionFromProjection = (session, { notify = true } = {}) => {
    if (sessionProjectionHandle === null || !session || typeof session !== 'object') return
    const sessionId = session.id
    if (typeof sessionId !== 'string' || sessionId === '') return
    if (commandWriteInFlight.has(sessionId)) return
    try {
      const state = sessionProjectionHandle.stateOf(session)
      if (state !== undefined) {
        const restored = overrideFromProjectionState(state)
        const policyMigrated = state?.migrated === 3
        if (restored.enabled === true && !policyMigrated && !explicitlyEnabledSessions.has(sessionId)) {
          delete restored.enabled
        }
        const beforeRev = advisorState.revisionOf(sessionId)
        advisorState.replace(sessionId, restored)
        if (notify && advisorState.revisionOf(sessionId) !== beforeRev) notifyDshGoChanged()
      }
    } catch {
      // 投影不可读时保持内存覆盖；旧宿主或不支持投影的会话仍可本次运行使用。
    }
  }
  // 独立复核（audit）的一次性标记状态：命令只登记，通道在回合收尾时消费。
  const auditState = createAuditState()
  // 会话事件观察器：认领人工请求、收集主模型的逐项回执、回合结束收口。
  const observeAudit = createAuditObserver({ auditState, insights })

  const initialNorm = normalizeConfig(rawConfig)
  // 把 route / strategy / scope / reasoningEffort 改成 union-of-consts，
  // 让 DSH Go 的原生配置表单把它们画成真正的选择器。
  // 目录是运行时才知道的，所以这里就地重建 Config 的字段；
  // 宿主每次 settings.describe() 都重新 schema.toJSON()，重建后立即生效。
  applyStaticChoiceFields(z, Config, initialNorm.config)

  let disposed = false
  let catalogGroups = []
  let lastCatalogSignature = ''
  let lastRoute = initialNorm.config.route
  let lastProvider = initialNorm.config.provider
  let lastModel = initialNorm.config.model
  let pendingRouteOverride = null
  let pendingModelSync = null
  let refreshTimer = null
  let refreshEpoch = 0
  let syncChain = Promise.resolve()
  void (async () => {
    try {
      const projections = typeof ctx.get === 'function' ? ctx.get('sessionProjections') : undefined
      if (!projections || typeof projections.register !== 'function') return
      const handle = await projections.register(createSessionScopeProjectionDefinition())
      if (disposed) {
        await handle?.dispose?.()
        return
      }
      sessionProjectionHandle = handle
    } catch (error) {
      ctx.logger?.warn?.('consult-advisor: session projection unavailable; session overrides stay memory-only for this run: %s', String(error))
    }
  })()

  /**
   * 现读配置：volatile 字段是引用，改设置后下一次读就是新值。
   * 当 `route` 刚改完、异步写回 `provider/model` 尚未落盘时，先用 `pendingRouteOverride`。
   * @returns {{ok: boolean, config: object, problems: string[]}} 归一化结果。
   */
  const current = () => {
    const res = normalizeConfig(rawConfig)
    if (pendingRouteOverride === null) return res
    const merged = {
      ...res.config,
      provider: pendingRouteOverride.provider,
      model: pendingRouteOverride.model,
    }
    const problems = [...res.problems]
    return { ok: problems.length === 0, config: merged, problems }
  }

  /**
   * 某会话的有效配置：
   * - enabled 只看本对话开关；全局 enabled 不再是硬刹车，也不自动开启新对话；
   * - provider/model、strategy 与 reasoningEffort 优先认本对话选择，未设置时预填上次记住的选择（全局配置）；
   * - 记住只做预填：未在本对话开启时 live() 仍为 false，零派发；
   * - finalReview 只看本对话开关，全局旧值不随会话开启静默生效；
   * - 其余非触发类配置（隐私/预算等）继续读全局。
   */
  const effectiveConfig = sessionId => {
    const base = current().config
    const override = advisorState.get(sessionId)
    const hasEnabled = typeof override.enabled === 'boolean'
    const hasFinalReview = typeof override.finalReview === 'boolean'
    const hasStrategy = typeof override.strategy === 'string' && STRATEGIES.includes(override.strategy)
    const hasReasoningEffort = typeof override.reasoningEffort === 'string' && override.reasoningEffort !== ''
    const hasSessionRoute = typeof override.provider === 'string' && override.provider !== ''
      && typeof override.model === 'string' && override.model !== ''
    const baseStrategy = STRATEGIES.includes(base.strategy) ? base.strategy : 'breakthrough'
    const provider = hasSessionRoute ? override.provider : (typeof base.provider === 'string' ? base.provider : '')
    const model = hasSessionRoute ? override.model : (typeof base.model === 'string' ? base.model : '')
    const enabled = override.enabled === true
    const finalReview = hasFinalReview ? override.finalReview : false
    const enabledReason = enabled
      ? (provider !== '' && model !== '' ? 'enabled' : 'model_unconfigured')
      : (override.enabled === false ? 'session_off' : 'session_not_enabled')
    const strategy = hasStrategy ? override.strategy : baseStrategy
    return {
      ...base,
      enabled,
      enabledReason,
      strategy,
      finalReview,
      // proactive 显式模式恢复短回合收尾补审兜底；breakthrough/minimax 绝不因全局旧值静默触发收尾复核。
      finalReviewProactiveFallback: strategy === 'proactive' ? base.finalReviewProactiveFallback === true : false,
      provider,
      model,
      route: provider !== '' && model !== '' ? `${provider}/${model}` : '',
      reasoningEffort: hasReasoningEffort ? override.reasoningEffort : base.reasoningEffort,
      ...(hasEnabled || hasFinalReview || hasStrategy || hasSessionRoute || hasReasoningEffort ? {
        sessionScopeOrigin: 'session',
        sessionScopeRevision: advisorState.revisionOf(sessionId),
      } : {}),
    }
  }

  const invalidateSettings = () => {
    try {
      const settings = typeof ctx.get === 'function' ? ctx.get('settings') : undefined
      settings?.invalidate?.()
    } catch {
      // settings 服务未就绪时忽略。
    }
  }

  /**
   * 当前生效的顾问路由：会话覆盖优先，否则用全局配置。
   * @param {string|undefined} sessionId 会话 id。
   * @returns {{enabled: boolean, provider: string, model: string}} 路由。
   */
  const routeOf = sessionId => {
    const config = effectiveConfig(sessionId)
    return {
      enabled: config.enabled,
      enabledReason: config.enabledReason,
      provider: config.provider,
      model: config.model,
    }
  }

  /**
   * 提示词句柄注册只要求全局配置本身有效；启用、模型、策略与触发均由每个会话的 activeForStep 判定，
   * 不再读取全局 enabled 作为硬刹车。
   */
  const globalReady = () => {
    const result = current()
    const config = result.config
    return result.ok
  }

  /**
   * 当前是否应该对外提供顾问：开着、路由齐全、配置没毛病。
   * @param {string|undefined} sessionId 会话 id。
   * @returns {boolean} 是否可用。
   */
  const live = sessionId => {
    if (!current().ok) return false
    const config = effectiveConfig(sessionId)
    if (config.enabled === true && (config.provider === '' || config.model === '')) return false
    const route = routeOf(sessionId)
    return route.enabled && route.provider !== '' && route.model !== ''
  }

  // 新的人工输入会让在途咨询作废（只中止咨询，不动宿主队列）。
  const disposeInbox = ctx.on('agent/inbox/inserted', payload => {
    if (payload?.message?.source?.kind !== 'user') return
    runtime.cancelAgent(payload.agent)
  })

  const disposeEvents = ctx.on('session/event', (session, event) => {
    hydrateSessionFromProjection(session)
    // 独立复核的标记与回执观察不受「原生顶层」限制：标记登记在哪个会话，
    // 那个会话就必须能消费它，否则标记会一直挂着直到过期、用户什么反馈都收不到。
    observeAudit(session, event)
    if (isNativeTopLevel({ session })) {
      const config = effectiveConfig(session?.id)
      runtime.syncStrategy?.(session, config.strategy)
      runtime.recordSessionEvent(session, event, config.maxEvents)
      // 采纳推断：看主模型在这条建议之后做了什么。
      insights.observeEvent(session, event)
      if (event?.type === 'turn/end') {
        insights.settleTurn(session)
        const skipReason = !live(session?.id) ? 'advisor_off' : undefined
        runtime.flushTurnSummary?.(session, { strategy: config.strategy, skipReason, sessionScope: config.sessionScopeOrigin === 'session' })
      }
    }
  })

  /**
   * 判断当前步骤（agent + modelSelection）是否应向主模型开放顾问。
   * 综合校验：开关/路由有效、原生顶层会话、pilotPreset 命中、主模型生效范围命中、非主=顾问自问。
   * @param {object|undefined} agent 宿主 agent。
   * @param {{provider?: string, model?: string}|undefined} modelSelection 当前主模型选择。
   * @returns {boolean} 是否开放。
   */
  const activeForStep = (agent, modelSelection) => {
    const sessionId = agent?.session?.id
    hydrateSessionFromProjection(agent?.session)
    if (!live(sessionId)) return false
    const config = effectiveConfig(sessionId)
    if (agent !== undefined) {
      if (!isPilotPreset(resolvePresetId(ctx, agent), config, agent) || !isNativeTopLevel(agent)) return false
    }
    const sessionOverride = advisorState.get(sessionId)
    if (!matchesMainModel(modelSelection, config, sessionOverride)) return false
    if (isSameModel(modelSelection, routeOf(sessionId))) return false
    return true
  }

  // DSH 0.3 工具可见性范式：只注册到局部 AgentToolRegistry 再通过 ctx.tools.include(registry) 暴露，
  // 禁止同时向全局 ctx.tools.register 注册同名工具。
  // 工具只对原生顶层会话可见，并且要求当前确实打开、路由齐全、命中主模型生效范围且非自问自答；
  // 定时巡检（proactive）模式下不向主模型暴露工具（对齐 MiniMax v3.1.22），改由运行时在 agent/pre-step 自动巡检。
  const toolVisibility = mountToolVisibility({
    ctx,
    tool: createTool(ctx, sessionId => effectiveConfig(sessionId), runtime, undefined, advisorState, live),
    isEligible: (agent, modelSelection) => {
      if (effectiveConfig(agent?.session?.id).strategy === 'proactive') return false
      return activeForStep(agent, modelSelection)
    },
  })

  // 定时巡检（proactive）：在 agent/pre-step 按步数间隔自动调用顾问并注入审阅建议。
  // 独立复核的 pre-step 只记下认领到的人工消息 id（不消费标记），串在巡检之前。
  const auditPreStep = createAuditPreStep({ auditState })
  const proactivePreStep = createProactivePreStep({
    ctx,
    readConfig: sessionId => effectiveConfig(sessionId),
    routeOf,
    activeForStep,
    runtime,
  })
  const disposeProactive = ctx.on('agent/pre-step', (payload, next) => (
    auditPreStep(payload, () => proactivePreStep(payload, next))
  ))

  // 独立复核（audit）：**必须先于**普通终审注册——它在同步段 claim 本轮，
  // 普通终审据此让位（见 createFinalReviewHook 的 auditBlocks）。
  // 当 auditState.claim 自身抛错（认领结果未知）时，用插件级兜底集合锁死本轮与本次 payload。
  let uncertainAuditPayloads = new WeakSet()
  const uncertainAuditTurns = new Map()
  const markUncertainAudit = (sessionId, turn, payload) => {
    if (payload !== null && typeof payload === 'object') uncertainAuditPayloads.add(payload)
    if (typeof sessionId === 'string' && sessionId !== '' && turn !== undefined && turn !== null) {
      setBounded(uncertainAuditTurns, sessionId, String(turn), 500)
    }
  }
  const isUncertainAudit = (sessionId, turn, payload) => {
    if (payload !== null && typeof payload === 'object' && uncertainAuditPayloads.has(payload)) return true
    if (typeof sessionId === 'string' && sessionId !== '' && turn !== undefined && turn !== null) {
      return uncertainAuditTurns.get(sessionId) === String(turn)
    }
    return false
  }

  // Cordis 0.4.1+ serial/bail 会把 false 当作终止值：边界统一丢弃返回值，恒返回 undefined。
  const auditHook = createAuditHook({
    ctx,
    readConfig: sessionId => effectiveConfig(sessionId),
    routeOf,
    runtime,
    auditState,
    advisorState,
    onClaimUncertain: markUncertainAudit,
  })
  const disposeAudit = ctx.on('agent/turn-stopping', async (...args) => {
    await auditHook(...args)
  })

  // 交付前收尾审阅（上游 0.8.5 final review）：回合收尾时由宿主确定性地请顾问复核一次，
  // 有建议则把建议交回主模型重写回复。它与「主模型自己调工具」互补：模型不主动问时，
  // 这条路径保证顾问仍然看过。
  const finalReviewHook = createFinalReviewHook({
    ctx,
    readConfig: sessionId => effectiveConfig(sessionId),
    routeOf,
    runtime,
    advisorState,
    auditBlocks: (sessionId, turn, payload) => (
      isUncertainAudit(sessionId, turn, payload) || auditState.blocksOrdinaryReview(sessionId, turn, payload)
    ),
  })
  const disposeFinalReview = ctx.on('agent/turn-stopping', async (...args) => {
    await finalReviewHook(...args)
  })

  // 提示词跟着开关走：section 与 context 两条句柄各自独立管理生命周期，
  // 幂等防重注册、单侧注入抛错自动反向清理并兜底吞错（AD-08）。
  const promptLifecycle = createPromptLifecycle({
    ctx,
    isWanted: globalReady,
    buildSection: () => ({
      // 放到所有内建与部署后缀（DEPLOYMENT_PERSONA_SUFFIX=10200）之后，
      // 这样开关 `/advisor` 只会改动系统提示尾部，不击穿前缀缓存。
      name: 'consult-advisor',
      order: 10300,
      text: context => {
        if (!activeForStep(context?.agent, context?.modelSelection)) return ''
        const config = effectiveConfig(context?.agent?.session?.id)
        return mainModelSection(config.strategy, config.reviewEverySteps, config.privacyTier)
      },
    }),
    buildContext: () => ({
      name: 'consult-advisor-stuck-nudge',
      order: 10300,
      interpolate: false,
      text: context => {
        const config = effectiveConfig(context?.agent?.session?.id)
        if (config.strategy !== 'breakthrough') return ''
        if (!activeForStep(context?.agent, context?.modelSelection)) return ''
        const session = context?.agent?.session
        runtime.syncStrategy?.(session, config.strategy)
        const sessionId = session?.id
        if (typeof sessionId === 'string') {
          const turn = runtime.observeTurn(session).turn
          const turnKey = `${sessionId}#${turn ?? 'live'}`
          const configuredMax = config.maxConsultationsPerTurn ?? 4
          const baseLimit = Math.min(configuredMax, config.breakthroughMaxPerTurn ?? 2)
          const maxInTurn = baseLimit
          const maxAttempts = maxInTurn + 2
          if (runtime.successCountOf(turnKey) >= maxInTurn || runtime.requestCountOf(turnKey) >= maxAttempts) return ''
        }
        const stuck = runtime.stuckStateOf(session, config)
        if (!stuck) return ''
        const text = stuckNudge(stuck)
        if (text === '') return ''
        const recorded = runtime.noteStuckNudgeInjected?.(session, stuck)
        return recorded === false ? '' : text
      },
    }),
  })
  const syncPrompt = () => promptLifecycle.sync()
  syncPrompt()

  // 宿主模型目录（ctx.llm.listProviders / listModels）：命令与 dsh-go 面板共用。
  const readCatalog = () => readModelCatalog(ctx)
  // resolveModelInfo 结果轻量缓存：按 provider/model 索引，适配器或凭据变动时清空。
  const modelInfoCache = new Map()
  const MODEL_INFO_CACHE_MAX = 256
  const readModelInfoCached = async (provider, model) => {
    if (typeof provider !== 'string' || provider === '' || typeof model !== 'string' || model === '') return undefined
    const key = `${provider}/${model}`
    if (modelInfoCache.has(key)) return modelInfoCache.get(key)
    let cached
    if (Array.isArray(catalogGroups)) {
      const group = catalogGroups.find(item => item?.id === provider)
      if (group && Array.isArray(group.models)) {
        cached = group.models.find(item => item?.id === model || item?.model === model)
      }
    }
    let info
    let resolved
    try {
      resolved = await readModelMetadata(ctx, provider, model)
      info = resolved ?? cached
    } catch {
      info = cached
    }
    // 只缓存精确解析成功的结果，避免把回退的目录残缺条目写死；上限 256 项，超出淘汰最旧键。
    if (resolved !== undefined) {
      modelInfoCache.delete(key)
      modelInfoCache.set(key, resolved)
      while (modelInfoCache.size > MODEL_INFO_CACHE_MAX) {
        const oldestKey = modelInfoCache.keys().next().value
        modelInfoCache.delete(oldestKey)
      }
    }
    return info
  }

  const resolveEntryId = () => {
    // 1. 优先沿 fiber 链取 entry.options.id：dsh-settings 的 settings.mutate()
    //    按 row.options.id（如 'consult-advisor'）查找，不认带树前缀的 'include:consult-advisor'。
    let fiber = ctx.fiber
    for (let depth = 0; depth < 8 && fiber !== undefined && fiber !== null; depth += 1) {
      const optId = fiber.entry?.options?.id
      if (typeof optId === 'string' && optId.length > 0) return optId
      const next = fiber.parent?.fiber
      if (next === fiber) break
      fiber = next
    }
    // 2. 回退到 loader.locate()：它返回带树前缀的 entry.id（如 'include:consult-advisor'），剥去前缀。
    try {
      const located = typeof ctx.loader?.locate === 'function' ? ctx.loader.locate(ctx.fiber) : undefined
      if (typeof located === 'string' && located.length > 0) {
        const colon = located.lastIndexOf(':')
        return colon >= 0 && colon < located.length - 1 ? located.slice(colon + 1) : located
      }
    } catch {
      // 忽略未注入 loader 的测试上下文。
    }
    return CONFIG_NAMESPACE
  }

  const writeGlobal = async patch => {
    const settings = typeof ctx.get === 'function' ? ctx.get('settings') : undefined
    const entryId = resolveEntryId()
    if (typeof settings?.mutate === 'function') {
      const ops = Object.entries(patch).map(([key, value]) => (
        value === '' ? { op: 'unset', path: [key] } : { op: 'set', path: [key], value }
      ))
      try {
        await settings.mutate(entryId, ops)
        syncPrompt()
        toolVisibility.refreshAll()
        return true
      } catch (error) {
        ctx.logger?.warn?.('consult-advisor: 写设置失败：%s', String(error))
        return false
      }
    }
    if (typeof settings?.update !== 'function') return false
    try {
      await settings.update(entryId, patch)
      syncPrompt()
      toolVisibility.refreshAll()
      return true
    } catch (error) {
      ctx.logger?.warn?.('consult-advisor: 写设置失败：%s', String(error))
      return false
    }
  }

  // `/advisor`：与设置页同一个全局开关（对齐 MiniMax），另支持会话级换模型、`/advisor test` 测活与 `/advisor ask` 单次临时路由会诊。
  const askOnce = createAdvisorAsk({
    ctx,
    readConfig: sessionId => effectiveConfig(sessionId),
    readConfigProblems: () => current().problems,
    runtime,
  })
  const disposeCommand = ctx.commands.register(
    createAdvisorCommand({
      readConfig: () => current().config,
      readSession: sessionId => advisorState.get(sessionId),
      readStats: sessionId => runtime.statsOf(sessionId),
      readRuntimeStatus: sessionId => runtime.sessionStatusOf?.(sessionId),
      readRecentTurnStats: () => insights.recentTurnStats?.(),
      readAuditStatus: sessionId => auditState.statusOf?.(sessionId),
      writeSession: (sessionId, patch) => {
        // 只有本对话在升级后的显式重新开启（enabled:true，由 /advisor on 或胶囊触发，
        // 响应带持久化迁移标记）才受信任；/advisor none|off 关闭会撤销本进程信任，
        // 旧投影的 enabled=true 仍会在每次 hydrate 被拦截。
        if (patch?.enabled === true) addBounded(explicitlyEnabledSessions, sessionId, 500)
        else if (Object.hasOwn(patch ?? {}, 'enabled')) explicitlyEnabledSessions.delete(sessionId)
        commandWriteInFlight.add(sessionId)
        try {
          const next = advisorState.set(sessionId, patch)
          syncPrompt()
          toolVisibility.refreshSession(sessionId)
          notifyDshGoChanged()
          return next
        } finally {
          commandWriteInFlight.delete(sessionId)
        }
      },
      resetSession: sessionId => {
        explicitlyEnabledSessions.delete(sessionId)
        commandWriteInFlight.add(sessionId)
        try {
          const next = advisorState.reset(sessionId)
          syncPrompt()
          toolVisibility.refreshSession(sessionId)
          notifyDshGoChanged()
          return next
        } finally {
          commandWriteInFlight.delete(sessionId)
        }
      },
      readCatalog,
      readModelInfo: readModelInfoCached,
      probeRoute: params => {
        const config = current().config
        return probeAdvisorRoute(ctx, {
          provider: params.provider,
          model: params.model,
          reasoningEffort: params.reasoningEffort,
          configuredReasoningEffort: typeof params?.reasoningEffort === 'string' && params.reasoningEffort !== ''
            ? params.reasoningEffort
            : config.reasoningEffort,
        })
      },
      writeGlobal,
      rememberSelection: async (patch, sessionId) => {
        if (!patch || typeof patch !== 'object') return false
        const allowed = {}
        for (const key of ['provider', 'model', 'route', 'reasoningEffort', 'strategy']) {
          if (Object.hasOwn(patch, key)) allowed[key] = patch[key]
        }
        if (Object.keys(allowed).length === 0) return false
        const hasSid = typeof sessionId === 'string' && sessionId !== ''
        if (hasSid) commandWriteInFlight.add(sessionId)
        try {
          return await writeGlobal(allowed)
        } finally {
          if (hasSid) commandWriteInFlight.delete(sessionId)
        }
      },
      armAudit: input => armAudit({
        config: input.config,
        route: input.route,
        auditState,
        sessionId: input.sessionId,
        mode: input.mode,
        template: input.template,
      }),
      askOnce,
    }),
  )

  // 设置页「测试应答」按钮与「本次运行统计」走的宿主 HTTP 端点（仅在有 webServer 时挂载）。
  const disposeProbeRoute = registerProbeRoute(ctx, () => current().config, {
    budgetCheck: () => runtime.budgetCheck?.(''),
    readSessionConfig: sessionId => {
      try {
        const agent = ctx.agents.get(sessionId)
        if (!agent || !agent.session) return undefined
        hydrateSessionFromProjection(agent.session)
        return effectiveConfig(sessionId)
      } catch {
        return undefined
      }
    },
  })
  const disposeStatsRoute = registerStatsRoute(ctx, runtime, {
    auditSummary: () => auditState.registrationSummary?.(),
    readAuditStatus: sessionId => auditState.statusOf?.(sessionId),
    readModelEfforts: async sessionId => {
      if (typeof sessionId !== 'string' || sessionId === '') return undefined
      try {
        const agent = ctx.agents?.get?.(sessionId)
        if (agent?.session) hydrateSessionFromProjection(agent.session, { notify: false })
      } catch {
        // 读不到 agent 时沿用内存中的会话覆盖。
      }
      const route = routeOf(sessionId)
      if (!route || route.provider === '' || route.model === '') return undefined
      const info = await readModelInfoCached(route.provider, route.model)
      const rawEfforts = info?.reasoning?.efforts
      if (!Array.isArray(rawEfforts)) return undefined
      const efforts = []
      for (const item of rawEfforts) {
        const level = typeof item === 'string' ? item.trim() : (item && typeof item.id === 'string' ? item.id.trim() : '')
        if (level !== '' && REASONING_EFFORT_LEVELS.includes(level) && !efforts.includes(level)) efforts.push(level)
      }
      return efforts.length > 0 ? efforts : undefined
    },
  })
  // 审阅行的「忽略」动作：把用户的表态写回决策日志（仅在有 webServer 时挂载）。
  const disposeReviewActionRoute = registerReviewActionRoute(ctx, { insights })

  // DSH Go 原生插槽（状态条 + 输入框胶囊 + 顾问控制/统计面板 + 顾问模型选择面板）。
  // 必须用 ctx.inject(['dshGo'], …)：dshGo 只在装了 dsh-go 桥接的主机上存在，
  // 写进插件顶层 inject 会让没桥接的主机上整个插件起不来。
  const readSessionConfig = sessionId => {
    if (typeof sessionId === 'string' && sessionId !== '') {
      try {
        const agent = ctx.agents?.get?.(sessionId)
        if (agent?.session) hydrateSessionFromProjection(agent.session, { notify: false })
      } catch {
        // 读不到 agent 时仍返回内存中的当前对话覆盖，避免面板状态整块消失。
      }
      return { ...effectiveConfig(sessionId), hasSession: true }
    }
    return { ...effectiveConfig(undefined), enabled: false, finalReview: false, hasSession: false }
  }
  const readMainModel = sessionId => {
    if (typeof sessionId !== 'string' || sessionId === '') return undefined
    try {
      const agent = ctx.agents?.get?.(sessionId)
      return readAgentModelSelection(agent)
    } catch {
      return undefined
    }
  }
  const dshGoHost = createDshGoHost({
    readConfig: () => current().config,
    readSessionConfig,
    readMainModel,
    readStats: sessionId => runtime.statsOf(sessionId),
    readGlobalStats: () => runtime.globalStats(),
    buildStatsText,
    readCatalog,
    readModelInfo: readModelInfoCached,
  })
  const disposeInjectHandle = handle => {
    if (typeof handle === 'function') handle()
    else if (typeof handle?.dispose === 'function') handle.dispose()
  }
  let disposeDshGo = () => {}
  let disposeDshGoInject
  if (typeof ctx.inject === 'function') {
    disposeDshGoInject = ctx.inject(['dshGo'], scope => {
      if (disposed) return
      disposeDshGo()
      disposeDshGo = dshGoHost.register(scope) ?? (() => {})
    })
  }

  notifyDshGoChanged = () => {
    try {
      dshGoHost.notifyConfigChanged?.()
    } catch {
      // 忽略通知异常，避免影响主配置流程。
    }
  }

  // 延迟到外层 configEditor.edit() 释放文件锁后再同步 route ↔ provider/model，避免同锁重入。
  const schedulePatchSync = patch => {
    if (pendingModelSync !== null) clearTimeout(pendingModelSync)
    pendingModelSync = setTimeout(() => {
      pendingModelSync = null
      if (disposed) return
      syncChain = syncChain.then(async () => {
        if (disposed) return
        const ok = await writeGlobal(patch)
        if (disposed) return
        if (ok) pendingRouteOverride = null
        syncPrompt()
        toolVisibility.refreshAll()
        notifyDshGoChanged()
      }, () => {})
    }, 0)
  }

  const catalogSignatureOf = (groups, routeValue) => JSON.stringify([
    routeValue,
    groups.map(group => [
      group?.id ?? '',
      group?.name ?? '',
      Array.isArray(group?.models) ? group.models.map(m => [m?.id ?? '', m?.name ?? '']) : [],
    ]),
  ])

  const readRawScalar = key => {
    const entry = rawConfig?.[key]
    const raw = entry !== null && typeof entry === 'object' && typeof entry.get === 'function' ? entry.get() : entry
    return typeof raw === 'string' ? raw.trim() : ''
  }

  const syncRouteFromPairIfNeeded = config => {
    const rawProvider = readRawScalar('provider')
    const rawModel = readRawScalar('model')
    const rawRoute = readRawScalar('route')
    if (rawProvider === '' && rawModel === '' && rawRoute !== '') {
      const parsed = splitRoute(rawRoute)
      if (parsed.provider !== '' && parsed.model !== '') {
        lastRoute = rawRoute
        lastProvider = parsed.provider
        lastModel = parsed.model
        schedulePatchSync({ provider: parsed.provider, model: parsed.model })
        return
      }
    }
    const expectedRoute = joinRoute(config.provider, config.model)
    if (config.route !== expectedRoute && (lastRoute === expectedRoute || lastRoute === '')) {
      lastRoute = expectedRoute
      schedulePatchSync({ route: expectedRoute })
    }
  }

  const refreshChoiceFields = async () => {
    const epoch = ++refreshEpoch
    let catalog
    try {
      catalog = await readModelCatalog(ctx)
    } catch (error) {
      // 读目录失败（典型如 inactive context 里拿不到 llm 服务）只降级，绝不把宿主带崩。
      ctx.logger?.warn?.('consult-advisor: 读取模型目录失败，沿用上一份目录：%s', String(error?.message || error))
      return
    }
    if (disposed || epoch !== refreshEpoch) return
    // 目录暂不可用时保留上一份，别把模型选择项清空。
    if (catalog?.error) {
      if (catalog.error !== 'no_llm_service' && catalog.error !== 'llm_service_unavailable') {
        ctx.logger?.warn?.('consult-advisor: 模型目录暂不可用（%s），沿用上一份目录', catalog.error)
      }
      return
    }
    catalogGroups = Array.isArray(catalog?.groups) ? catalog.groups : []
    const config = current().config
    const currentRoute = joinRoute(config.provider, config.model) || config.route
    const nextSignature = catalogSignatureOf(catalogGroups, currentRoute)
    if (nextSignature !== lastCatalogSignature) {
      lastCatalogSignature = nextSignature
      applyDynamicChoiceFields(z, Config, {
        route: config.route,
        provider: config.provider,
        model: config.model,
      }, catalogGroups)
      invalidateSettings()
    }
    syncRouteFromPairIfNeeded(config)
  }

  const scheduleCatalogRefresh = (delayMs = 50) => {
    if (disposed) return
    if (refreshTimer !== null) clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
      refreshTimer = null
      if (!disposed) void refreshChoiceFields().catch(() => {})
    }, delayMs)
  }

  // 启动先读一次，再持续跟随宿主适配器、凭据与外部模型配置变化重读：
  // 宿主里其余 LLM 插件（如 llm-pi-ai / llm-deepseek / codex / qoder 等）
  // 往往在 consult-advisor 之后注册，或等凭据服务就绪后才暴露模型目录。
  void refreshChoiceFields().catch(() => {})
  const disposeAdaptersUpdated = ctx.on?.('llm/adapters-updated', () => {
    modelInfoCache.clear()
    scheduleCatalogRefresh(50)
  })
  const disposeCredentialsUpdated = ctx.on?.('credentials/reference-updated', () => {
    modelInfoCache.clear()
    scheduleCatalogRefresh(50)
  })
  const disposeModelsUpdated = ctx.on?.('llm/models-updated', () => {
    modelInfoCache.clear()
    scheduleCatalogRefresh(50)
  })
  const disposeCredentialsRecordUpdated = ctx.on?.('credentials/record-updated', () => {
    modelInfoCache.clear()
    scheduleCatalogRefresh(50)
  })
  const disposeConfigReload = ctx.on?.('app-boot/config-reload', () => {
    syncPrompt()
    toolVisibility.refreshAll()
    scheduleCatalogRefresh(50)
  })
  const disposeSettingsDocUpdated = ctx.on?.('settings/document-updated', ns => {
    // 跳过自身命名空间，避免 invalidateSettings() 形成自激循环。
    if (typeof ns === 'string' && ns === resolveEntryId()) return
    scheduleCatalogRefresh(80)
  })
  let disposeCredentialsInject
  let disposeSettingsInject
  if (typeof ctx.inject === 'function') {
    disposeCredentialsInject = ctx.inject(['credentials'], () => {
      if (disposed) return
      scheduleCatalogRefresh(20)
    })
    disposeSettingsInject = ctx.inject(['settings'], () => {
      if (disposed) return
      invalidateSettings()
      if (pendingRouteOverride !== null) {
        schedulePatchSync({ provider: pendingRouteOverride.provider, model: pendingRouteOverride.model })
      } else {
        syncRouteFromPairIfNeeded(current().config)
      }
    })
  }

  // 配置改动后同步提示词、工具可见性与组合路由：设置页保存会触发 loader/volatile-update，
  // 须立即刷新所有已存在 Agent 在局部 AgentToolRegistry 中的可见性集合。
  const disposeVolatile = ctx.on?.('loader/volatile-update', paths => {
    // 必须直接读 rawConfig 原始标量，不能拿 normalizeConfig 派生后的 provider/model 来比：
    // normalizeConfig 在 provider/model 为空时会自动从 route 派生，会导致误判「已同步」而跳过回写。
    const rawRoute = readRawScalar('route')
    const rawProvider = readRawScalar('provider')
    const rawModel = readRawScalar('model')
    const touched = Array.isArray(paths)
      ? new Set(paths.map(p => (Array.isArray(p) && typeof p[0] === 'string' ? p[0] : '')).filter(Boolean))
      : undefined
    const routeTouched = touched ? touched.has('route') && !touched.has('provider') && !touched.has('model') : false
    const pairTouched = touched ? (touched.has('provider') || touched.has('model')) : false
    const routeChanged = rawRoute !== lastRoute
    const pairChanged = rawProvider !== lastProvider || rawModel !== lastModel

    if (routeTouched || (!pairTouched && routeChanged && !pairChanged)) {
      const parsed = splitRoute(rawRoute)
      lastRoute = rawRoute
      lastProvider = parsed.provider
      lastModel = parsed.model
      const needsPairSync = parsed.provider !== rawProvider || parsed.model !== rawModel
      pendingRouteOverride = needsPairSync ? parsed : null
      applyDynamicChoiceFields(z, Config, {
        route: rawRoute,
        provider: parsed.provider,
        model: parsed.model,
      }, catalogGroups)
      lastCatalogSignature = catalogSignatureOf(catalogGroups, rawRoute)
      if (needsPairSync) {
        schedulePatchSync({ provider: parsed.provider, model: parsed.model })
      }
    } else if (pairTouched || pairChanged) {
      const expectedRoute = joinRoute(rawProvider, rawModel)
      lastProvider = rawProvider
      lastModel = rawModel
      lastRoute = expectedRoute
      pendingRouteOverride = null
      applyDynamicChoiceFields(z, Config, {
        route: expectedRoute,
        provider: rawProvider,
        model: rawModel,
      }, catalogGroups)
      lastCatalogSignature = catalogSignatureOf(catalogGroups, expectedRoute)
      if (rawRoute !== expectedRoute) {
        schedulePatchSync({ route: expectedRoute })
      }
    }

    const next = current()
    if (next.problems.length > 0) {
      ctx.logger?.warn?.('consult-advisor: 配置有问题，顾问保持不可用：%s', next.problems.join('；'))
    }
    syncPrompt()
    toolVisibility.refreshAll()
    notifyDshGoChanged()
  })

  const initial = current()
  ctx.logger?.info?.(
    'consult-advisor: 已加载，全局开关 %s，顾问路由 %s/%s，试点 preset %s',
    initial.config.enabled ? 'on' : 'off',
    initial.config.provider || '(未设置)',
    initial.config.model || '(未设置)',
    initial.config.pilotPreset || '(不限)',
  )

  return () => {
    disposed = true
    modelInfoCache.clear()
    if (pendingModelSync !== null) {
      clearTimeout(pendingModelSync)
      pendingModelSync = null
    }
    if (refreshTimer !== null) {
      clearTimeout(refreshTimer)
      refreshTimer = null
    }
    const safeDispose = (label, fn) => {
      if (typeof fn !== 'function') return
      try {
        fn()
      } catch (error) {
        ctx.logger?.warn?.('consult-advisor: 卸载清理 %s 失败（已隔离继续）：%s', label, String(error))
      }
    }
    safeDispose('toolVisibility', () => toolVisibility.dispose())
    safeDispose('proactive', disposeProactive)
    safeDispose('audit', disposeAudit)
    safeDispose('finalReview', disposeFinalReview)
    safeDispose('command', disposeCommand)
    safeDispose('promptLifecycle', () => promptLifecycle.dispose())
    explicitlyEnabledSessions.clear()
    uncertainAuditTurns.clear()
    uncertainAuditPayloads = new WeakSet()
    safeDispose('probeRoute', disposeProbeRoute)
    safeDispose('statsRoute', disposeStatsRoute)
    safeDispose('reviewActionRoute', disposeReviewActionRoute)
    safeDispose('dshGoInject', () => disposeInjectHandle(disposeDshGoInject))
    safeDispose('credentialsInject', () => disposeInjectHandle(disposeCredentialsInject))
    safeDispose('settingsInject', () => disposeInjectHandle(disposeSettingsInject))
    safeDispose('dshGo', disposeDshGo)
    safeDispose('adaptersUpdated', disposeAdaptersUpdated)
    safeDispose('credentialsUpdated', disposeCredentialsUpdated)
    safeDispose('modelsUpdated', disposeModelsUpdated)
    safeDispose('credentialsRecordUpdated', disposeCredentialsRecordUpdated)
    safeDispose('configReload', disposeConfigReload)
    safeDispose('settingsDocUpdated', disposeSettingsDocUpdated)
    safeDispose('volatile', disposeVolatile)
    safeDispose('inbox', disposeInbox)
    safeDispose('events', disposeEvents)
    safeDispose('auditState', () => auditState.dispose())
    safeDispose('sessionProjection', () => {
      const handle = sessionProjectionHandle
      sessionProjectionHandle = null
      if (handle && typeof handle.dispose === 'function') void handle.dispose()
    })
    safeDispose('advisorState', () => advisorState.dispose())
    safeDispose('runtime', () => runtime.dispose())
  }
}
