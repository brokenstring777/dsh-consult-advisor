// GENERATED FILE — DO NOT EDIT DIRECTLY.
// Edit modules in client-src/ and run `npm run build:client`.
//
// consult-advisor 的浏览器半边：设置页「顾问」小节 + 对话框底部「顾问」胶囊与悬浮控制面板。
// 零外部打包依赖，手写 lazy-CJS bundle（window.__ModuleLoader__.load），只 require('react')。
window.__ModuleLoader__.load({
  id: 'dsh-consult-advisor',
  factory(require) {
    var module = { exports: {} }
    var exports = module.exports

    // ---- client-src/i18n.js ----
    // consult-advisor 前端文案字典与语言解析（由 scripts/build-client.mjs 拼入 client.js）。

    var TEXT = {
      zh: {
        nav: '顾问',
        title: '顾问',
        description: '把两个不同的模型组成「主力 + 顾问」搭档。支持节点把关、疑难会诊与定时巡检三种模式；顾问只给建议，不改文件、不跑命令。',
        enabled: '启用顾问',
        enabledHint: '关闭后暂停顾问，上次选择的顾问模型与推理强度会自动保留，重新打开即恢复。',
        enabledHintNeedModel: '尚未选择顾问模型。请先点下方「选择模型」；选好后会自动开启顾问。',
        model: '顾问模型',
        modelHint: '不设默认模型，请选择与主模型不同的模型；同一路由会自动跳过、不调用顾问。选择会被记住。',
        pickModel: '选择模型',
        changeModel: '更换模型',
        collapsePicker: '收起列表',
        lastRemembered: '已关闭（记住上次：',
        lastRememberedEnd: '）',
        effort: '推理强度',
        effortHint: '仅作用于顾问模型；留空表示用该适配器的默认档位。',
        effortDefault: '默认',
        clearModel: '清除',
        testBtn: '测试应答',
        testingBtn: '测试中…',
        testHint: '发一条极短探活请求，确认该顾问路由当前能正常应答。',
        testOk: '应答正常',
        testFail: '应答失败',
        testNoEndpoint: '当前前端无法直连测试接口，可在对话中运行 /advisor test 测活。',
        strategy: '协作模式',
        strategyMinimax: '节点把关',
        strategyMinimaxShort: '把关',
        strategyMinimaxHint: '对齐 MiniMax Code 经典节奏：动手前、卡住、换方向、交付前四个节点介入，顾问输出约 300 词精炼三段复核。',
        strategyBreakthrough: '疑难会诊',
        strategyBreakthroughShort: '会诊',
        strategyBreakthroughHint: '常规直出任务尽量少打扰，遇到难题、关键决策、证据冲突或连续失败时请顾问会诊；适用编程、论文、PPT、方案取舍等常见多步任务，允许给出推导、结构与关键改法。',
        strategyProactive: '定时巡检',
        strategyProactiveShort: '巡检',
        strategyProactiveHint: '对齐 MiniMax Code v3.1.22 主动巡检模式：不交由主模型自主调用，由运行时每隔固定步数自动请顾问审阅进展并注入建议。',
        reviewEverySteps: '巡检间隔',
        reviewEveryStepsHint: '每隔多少步自动请顾问巡检一次（默认 10 步，可填 1–100）。',
        finalReview: '收尾复核',
        finalReviewHint: '回合收尾时由运行时请顾问复核一次（初答可能已显示）；有建议就让主模型补充或改写回复。顾问判断无必改硬伤时保持沉默。',
        finalReviewOn: '已开启',
        finalReviewOff: '已关闭',
        triggersTitle: '当前生效的触发方式',
        triggersStrategy: '策略',
        triggersFinalReview: '收尾复核',
        triggersProactive: '定时巡检',
        triggersProactiveOn: '开启',
        triggersProactiveOff: '关闭（仅策略为定时巡检时启用）',
        triggersStuckNudge: '卡住提醒（反复出错时提示主模型）',
        triggersOn: '已启用',
        triggersOff: '未启用',
        triggerNoFallbackWarn: '当前为「疑难会诊 + 收尾复核关闭」：主模型不调用 consult_advisor 时没有任何自动兜底（提醒本身不会外发）。如需兜底，请开启收尾复核或改用定时巡检。',
        recentTurnsTitle: '最近 {n} 个回合的卡住提醒',
        recentTurnsEmpty: '近 N 回合暂无记录（决策日志关闭或尚无已完成回合），提醒计数为 0。',
        recentTurnsLine: '提醒注入 {injected} 次 · 提醒后调用顾问 {followed} 次 · 成功取得建议 {succeeded} 次 · 顾问调用共 {calls} 次',
        recentTurnsTerms: '卡住提醒：疑难会诊时，连续工具失败或自测失败达到阈值后给主模型的提示，提醒本身不外发。跟随：提醒后主模型在本回合调用了顾问，不代表采纳建议。误报：提醒其实没有必要，需人工判断；现有日志不自动统计误报。',
        recentTurnsLoading: '正在读取近 20 回合的提醒计数…',
        recentTurnsUnavailable: '近 20 回合的提醒计数暂不可用（可点击下方刷新重试）',
        routeConflictWarn: '配置冲突：route「{route}」与 provider/model 不一致，route 已被忽略；实际生效路由为 {effective}。请移除旧 route 字段或与 provider/model 对齐。',
        effectiveRouteLabel: '实际生效路由：{route}',
        auditEntryLabel: '显式独立复核',
        auditEntryAvailable: '可用',
        auditEntryUnavailable: '不可用',
        auditEntryBlocked: '受限（谱系无法核实，不外发）',
        auditEntryUsage: '用法：/advisor audit 作用于下一条消息',
        auditEntryReasonAdvisorOff: '顾问总开关已关闭',
        auditEntryReasonPolicyOff: '独立复核通道已关闭',
        auditEntryReasonNoRoute: '未配置顾问路由',
        auditEntryRegNone: '当前无登记',
        auditEntryRegActive: '已登记 {active} 条（待用 {pending} · 待收尾 {armed} · 复核中 {inFlight} · 待回应 {delivered}）',
        auditEntryRegLoading: '读取中…',
        auditEntryRegUnavailable: '不可用（统计接口未返回）',
        auditEntryLine: '显式独立复核：{state}{reason} · 通道：{policy} · 路由：{route} · 模型谱系：{lineage} · {usage} · 登记状态：{registration}',
        reviewRowTitle: '顾问审阅建议',
        reviewRowPartialTitle: '顾问审阅建议（审阅不完整）',
        reviewRowFailedTitle: '顾问本轮未给出意见',
        reviewRowAuditTitle: '独立复核意见（谱系未核实）',
        reviewRowDispositionTitle: '独立复核处置回执（谱系未核实）',
        reviewRowUnresolved: '未决 {n} 项',
        reviewRowDisagreed: '分歧未决 {n} 项',
        reviewRowAllResolved: '已逐项回应',
        reviewRowFailureKind: '原因',
        reviewRowFailureSep: '：',
        reviewActionIgnore: '忽略',
        reviewActionQuote: '引用到输入框',
        reviewActionIgnored: '已忽略',
        reviewActionIgnoredUnlogged: '已忽略（未写入决策日志）',
        reviewActionQuoted: '已引用到输入框',
        reviewActionPending: '处理中…',
        reviewActionFailed: '操作失败',
        reviewTailReceived: '已附顾问审阅意见',
        reviewTailPartial: '已附顾问意见（审阅不完整）',
        reviewTailFailed: '顾问本轮未给出意见',
        reviewTailAudit: '已附独立复核意见（谱系未核实）',
        reviewTailDisposition: '独立复核回执（谱系未核实）',
        reviewTailResponded: '主模型已回应',
        reviewTailFailuresCount: '本轮另有 {n} 次未完成',
        reviewTailShow: '查看建议',
        reviewTailShowReason: '查看原因',
        reviewTailHide: '收起',
        stepsUnit: '步',
        scope: '生效范围',
        scopeAll: '所有主模型',
        scopeAllHint: '当前任意主模型均可触发顾问（主模型与顾问完全相同时自动跳过，避免自问自答）。',
        scopeSelected: '仅指定主模型',
        scopeSelectedHint: '只在你勾选的主模型上自动启用（例如 Flash / 轻量模型或指定主力）；未勾选模型零干扰，需要时仍可用 /advisor 临时接管。',
        mainModelsManage: '勾选适用主模型',
        mainModelsClose: '完成勾选',
        mainModelsEmpty: '尚未勾选任何主模型，请点击上方按钮勾选。',
        mainModelsSearch: '搜索主模型…',
        mainModelsRemove: '移除',
        statsTitle: '本次运行统计',
        statsHint: '仅统计本次宿主运行期间的调用元数据（次数、耗时与 Token），不含任何对话正文。',
        statsLoadBtn: '查看统计',
        statsRefreshBtn: '刷新统计',
        statsLoading: '读取统计中…',
        statsEmpty: '本次宿主运行期间尚未发起顾问调用。',
        statsUnavailable: '当前环境无法读取统计接口，可在对话中运行 /advisor status 查看本会话统计。',
        statsCalls: '调用次数',
        statsAvgLatency: '平均耗时',
        statsTokens: '累计 Token',
        statsMainTokens: '主模型 Token',
        statsLast: '最近状态',
        statsOkLabel: '成功',
        statsFailLabel: '失败',
        statsProactiveLabel: '巡检',
        statsSessionsLabel: '会话',
        statsFinalReview: '收尾复核',
        statsFinalAdviceLabel: '有建议',
        statsFinalSilentLabel: '无需改',
        statsBudgetStopped: '已达预算上限，顾问已暂停外发',
        statsActivityTitle: '在途活动',
        statsActivityActive: '活跃',
        statsActivityQuiet: '安静（仍在途）',
        statsActivityThinking: '推理中',
        statsActivityOutput: '输出中',
        statsActivityConnecting: '连接中',
        statsActivityClosing: '收尾中',
        statsActivityTimeoutActive: '超时前仍有活动',
        statsActivityTimeoutUnobserved: '超时前未观察到活动',
        statsBudgetDay: '每日上限',
        statsBudgetSession: '会话上限',
        statsUnknownUsageLabel: '次用量未知',
        allProviders: '全部',
        searchPlaceholder: '搜索顾问模型…',
        searchEmpty: '没有匹配的模型。',
        notice: '开启后，顾问会看到当前对话（含工具调用参数、工具结果与窗口内图片）并独立计费。对话含敏感信息时，先确认顾问模型的提供方。',
        unavailable: '设置暂不可写。',
        loading: '读取中…',
        menuLabel: '顾问',
        menuPanelTitle: '顾问设置',
        menuBack: '返回',
        menuOff: '未开启',
        menuOn: '已开启',
        globalOn: '全局：已开启',
        globalOff: '全局：未开启',
        globalNoModel: '全局：已开启 · 未选模型',
        menuNone: '未选择模型',
        menuOffItem: '关闭顾问',
        menuOnItem: '开启顾问',
        menuPick: '选择顾问模型',
        menuEmpty: '没有可用的模型目录。',
        menuFailed: '读取模型目录失败。',
        menuNotReady: '模型目录服务尚未就绪。',
        catalogEmptyHint: '下一步：请先在宿主或对应模型插件中配置并启用至少一个模型提供方，然后重试。',
        catalogFailedHint: '下一步：检查模型提供方的配置与连接后重试；也可在对话中运行 /advisor models 查看宿主当前目录。',
        catalogNotReadyHint: '下一步：请稍候重试；若持续出现，请检查当前 DSH 版本及模型目录服务是否可用。',
        catalogRetry: '重新加载模型目录',
        menuNotice: '开启后每次咨询将把对话上下文（含工具参数、工具结果与图片）发给所选顾问模型。',
        searchClear: '清空搜索',
        capsuleLabel: '顾问',
        sessionScopeTitle: '本对话',
        sessionInheritGlobal: '跟随全局',
        sessionOverridden: '仅本对话',
        sessionSummaryOn: '本对话：开',
        sessionSummaryOff: '本对话：关',
        sessionSummaryBlockedGlobal: '本对话：关（受全局总开关暂停）',
        sessionEnableLabel: '本对话启停',
        sessionOn: '本对话开',
        sessionOff: '本对话关',
        sessionInherit: '跟随全局',
        sessionStrategyLabel: '本对话策略',
        sessionModelLabel: '本对话顾问模型',
        sessionPickModel: '固定模型…',
        sessionInheritModel: '恢复全局模型',
        sessionReset: '全部恢复跟随全局',
        sessionUnavailable: '当前未识别到会话，无法设置本对话覆盖。',
        capsuleGlobalHint: '以下为全局默认；本对话的覆盖见上方「本对话」，已覆盖的字段不会被这里的改动改变。',
        capsuleSessionPausedShort: '本对话已关',
        capsuleStatusOn: '已开启',
        capsuleStatusSessionOff: '本对话已关',
        capsuleStatusGlobalOff: '全局已关闭',
        capsuleStatusNoModel: '未选模型',
        capsuleTabSession: '本对话',
        capsuleTabGlobal: '全局默认',
        sessionEffectiveAllDefault: '当前生效 · 使用全局默认',
        sessionEffectiveCustomCount: '当前生效 · {n} 项仅本对话',
        sessionEffectivePausedTitle: '已暂停 · 仅本对话',
        sessionEnableToggleLabel: '本对话启用',
        sessionPausedOnlyHint: '仅暂停本对话，其他对话不受影响',
        sessionCustomizeToggle: '单独调整本对话策略或模型',
        sessionSourceDefaultTag: '默认',
        sessionSourceLocalTag: '仅本对话',
        sessionResetItem: '恢复默认',
        sessionResetAll: '全部恢复默认',
        sessionHardBrakeTitle: '全局总开关已关闭',
        sessionHardBrakeBody: '所有对话（含本对话）均不会向顾问外发。',
        sessionHardBrakeCta: '去「全局默认」开启 →',
        sessionRetainedOverrides: '已保留本对话自定义（全局开启后生效）：{summary}',
        sessionClearRetained: '清除自定义',
        sessionNoChatHint: '当前未识别到对话，请切换到「全局默认」调整。',
        sessionGoGlobalBtn: '去「全局默认」→',
        globalScopeIntro: '修改此处将作为默认，作用于所有未单独设置的对话。',
        globalSwitchLabel: '全局总开关',
        globalModelLabel: '默认顾问模型',
        globalStrategyLabel: '默认协作模式',
        globalCrossScopeModelHint: '本对话已单独设为「{value}」，修改此处不会影响本对话。',
        globalCrossScopeStrategyHint: '本对话已单独设为「{value}」，修改此处不会影响本对话。',
        globalMoreToggle: '更多全局选项',
        globalMoreSummary: '推理强度 · 生效范围 · 收尾复核',
        globalOpenFullSettings: '打开完整设置（隐私、脱敏、预算）↗',
        globalFullSettingsFallback: '隐私、脱敏与预算请在左侧「设置 → 顾问」中调整。',
        globalPickModelTitle: '选择默认顾问模型',
        sessionPickModelTitle: '选择本对话顾问模型',
        capsuleOverrideDotAria: '本对话有自定义覆盖',
        sessionRetainedEnabledOn: '启停=开',
        sessionRetainedEnabledOff: '启停=关',
        sessionRetainedStrategy: '策略={value}',
        sessionRetainedModel: '模型={value}',
        capsuleAriaOn: '顾问已开启，点击打开设置面板',
        capsuleAriaOff: '顾问未开启，点击打开设置面板',
        capsuleAriaNoModel: '顾问已开启但未选择模型，点击选择模型',
        capsuleModelPlaceholder: '尚未选择顾问模型',
        capsuleChange: '更换',
        capsulePick: '选择模型',
        capsuleTestShort: '测活',
        capsuleTestingShort: '测试中…',
        capsuleAllModels: '全部主模型',
        capsuleSelectedPrefix: '仅指定 ',
        capsuleSelectedSuffix: ' 个',
        capsuleManageMain: '勾选主模型',
        capsuleMainModelsTitle: '适用主模型',
        capsuleStatsPrefix: '本会话 ',
        capsuleStatsGlobalPrefix: '全局 ',
        capsuleStatsCalls: ' 次',
        capsuleStatsEmpty: '本会话尚无顾问调用',
        capsuleBudgetStopped: '已达预算上限',
        capsuleClose: '关闭面板',
        heroReadyPrefix: '顾问已就绪 · ',
        heroPausedPrefix: '已暂停（记住上次：',
        heroPausedSuffix: '）',
        heroNoModel: '已开启 · 请先选择顾问模型',
        heroOff: '未开启 · 可随时点右侧开关启用',
        heroNeedModel: '先选择顾问模型，再开启',
        strategyMinimaxBrief: '关键节点主动复核',
        strategyBreakthroughBrief: '遇难题或卡壳时会诊',
        strategyProactiveBrief: '每隔固定步数自动巡检',
        auxDisabledHint: '该顾问模型的路由关闭了辅助调用（allowAuxiliary）。请到对应模型插件的配置中放行，或改选其他顾问模型。',
        capsuleNeedModelHint: '请先选择一个顾问模型；选好后会自动开启顾问。',
        sameModelWarn: '当前顾问与主模型使用同一路由（{route}），该对话会自动跳过、不调用顾问。请为顾问改选其他模型。',
        sameModelListWarn: '当前顾问模型也在「仅指定主模型」清单中：这些对话会自动跳过、不调用顾问。请更换顾问模型或调整清单。',
        sameModelOptionTag: '与主模型相同，会被跳过',
        enableSilentNotice: '当前为静默外发：常规工具、定时巡检与收尾复核会直接发送对话，不再逐次确认；显式独立复核与可行的多批计划仍强制确认。',
        enableConfirmNotice: '外发前确认已开启：每次常规外发都会先展示预览卡；显式独立复核与可行的多批计划仍强制确认。',
        capsuleSilentNotice: '当前为静默外发：常规请求不再逐次确认；独立复核与可行多批计划仍强制确认。',
        capsuleConfirmNotice: '当前为外发前确认：常规请求先展示预览卡；独立复核与可行多批计划仍强制确认。',
        budget: '预算上限',
        budgetHint: '限制顾问调用次数：会话内与每日各一个上限，留空或 0 表示不限。额度只在单个 DSH 进程内协调，多个窗口或客户端不共享；越线后停发并在状态面板提示。',
        budgetSession: '会话内次数',
        budgetDay: '每日次数',
        budgetTokens: 'Token 预算',
        budgetTokensSession: '会话内 Token',
        budgetTokensDay: '每日 Token',
        budgetTokensHint: '按顾问累计 Token 设上限，留空或 0 表示不限；同样只在单个 DSH 进程内协调。普通用户通常只需设置调用次数。',
        advancedTitle: '高级选项（通常无需修改）',
        advancedHint: '独立复核、备用路由、上下文覆盖、图片上限与 Token 预算。默认值适合多数使用；改动写入全局默认，本对话已单独覆盖的字段仍以本对话为准。',
        contextStrategy: '上下文覆盖策略',
        contextStrategyHint: '智能档按模型窗口自适应；经济档收紧证据；完整档更积极保留长证据。',
        contextStrategyEconomy: '经济',
        contextStrategySmart: '智能',
        contextStrategyComplete: '完整',
        modelContextWindow: '模型上下文窗口',
        modelContextWindowHint: '手工声明顾问模型的窗口（Token）；0 表示自动读取宿主目录。',
        fallbackRoute: '备用路由',
        fallbackRouteHint: '主路由限流或出错时换这条模型重试一次，格式 provider/model；留空不降级。',
        fallbackRoutePlaceholder: '例如 provider/model',
        auditPolicyLabel: '独立复核通道',
        auditPolicyHint: '只认 /advisor audit 对下一条消息的显式标记；可关闭整条通道。',
        auditPolicyExplicit: '仅显式标记',
        auditPolicyOff: '关闭',
        auditFamilyPolicyLabel: '复核模型谱系',
        auditFamilyPolicyHint: '尽量选不同模型；要求核实不同谱系时，无法核实就不外发。',
        auditFamilyPrefer: '尽量不同',
        auditFamilyVerified: '必须核实不同',
        advancedImagesTitle: '图片数量与单图体积',
        advancedImagesHint: '下面两项分别限制每次最多发送几张图片、单张图片最大多大；仅在「外发图片」开启时生效。',
        imageCountUnit: '张',
        budgetUnit: '次',
        budgetUnlimited: '不限',
        decisionLog: '决策日志',
        decisionLogHint: '把每次顾问介入的元数据写到本地文件（只记次数、耗时、Token 与建议哈希，不记正文），便于事后统计效果。',
        privacyTier: '隐私档位',
        privacyTierHint: '完整档把窗口内对话（含工具结果、工具参数与部分运行时通知）发给顾问；摘要档只发用户与助手的文字轮次，中间产物不出本机。',
        privacyTierFull: '完整',
        privacyTierSummary: '摘要',
        privacyTierFullBrief: '窗口内对话与工具输出',
        privacyTierSummaryBrief: '只发对话文字',
        privacyTierSummaryWarn: '摘要档下顾问看不到工具结果、工具参数与图片，收尾复核可能漏判或误打回；只在你确认对话文字已足够说明问题时使用。',
        confirmBeforeSend: '外发前确认',
        confirmBeforeSendHint: '开启时每次常规外发都会先展示预览卡；关闭后普通单包外发静默进行（新装默认关闭，可随时在这里改）。无论此开关如何，显式独立复核与可行的多批工具计划仍强制确认；脱敏与凭据策略保持生效。',
        confirmBeforeSendOn: '已开启逐次确认',
        confirmBeforeSendOff: '静默外发中',
        silentSendStatus: '静默外发已开启：常规工具、定时巡检与收尾复核会直接发送对话，不再逐次确认；配置备用路由时也会整包重试。仍强制确认：显式独立复核（/advisor audit），以及可行的多批工具计划（整份计划确认一次）。',
        outboundImagesMutedHint: '摘要档不外发图片，这里的设置暂不生效。',
        redaction: '脱敏与凭据',
        redactionHint: '这是两项独立设置：先决定是否给机器标识打码，再决定发现高置信凭据时怎么处理。',
        redactBeforeSend: '外发前脱敏',
        redactBeforeSendHint: '把路径、邮箱、长数字等机器标识在发送前打码。',
        secretPolicy: '凭据处理',
        secretPolicyHint: '发现高置信凭据时：打码后继续发送，或整包拦截、不外发。',
        secretPolicyMask: '打码继续',
        secretPolicyBlock: '整包拦截',
        outboundImages: '外发图片',
        outboundImagesHint: '开启后可在限额内随对话发送图片；关闭后图片一律不外发（正文里的图片占位保留）。',
        outboundImagesEnabled: '允许外发图片',
        outboundImagesEnabledHint: '关掉后图片一律不外发（正文里的图片占位仍在）。',
        outboundImagesOn: '允许外发',
        outboundImagesOff: '禁止外发',
        maxOutboundImages: '每次最多几张',
        maxOutboundImagesHint: '一次外发最多带几张图片，0 表示不限。',
        maxOutboundImageBytes: '单张图片最大体积',
        maxOutboundImageBytesHint: '超过这个字节数的图片不外发（默认 1 MB）。',
        bytesUnit: '字节',
        statsTokensValue: '输入 / 输出',
        statsTotal: '合计 {total}',
        statsUsageIn: '输入 {n}',
        statsUsageOut: '输出 {n}',
        statsUsageCache: '缓存命中 {n}',
        statsStatusOk: '正常',
        statsStatusFailed: '失败',
        statsStatusUnavailable: '暂不可用',
        statsStatusInvalidOutput: '顾问输出无法解析',
        statsStatusBlocked: '内容被拦截',
        statsStatusTimeout: '超时',
        statsStatusCancelled: '已取消',
        statsStatusTruncated: '输出被截断',
        statsStatusNotApplicable: '不适用',
        statsStatusHandoffFailed: '交回主模型失败',
        statsStatusStale: '已过期',
        statsStatusProviderError: '模型服务出错',
        statsStatusSuperseded: '已被新请求取代',
        statsVerdictIssues: '发现需处理的问题',
        statsVerdictAdvice: '有建议',
        statsVerdictPartial: '审阅不完整',
        statsVerdictNoConcerns: '无需修改',
        statsVerdictInsufficient: '证据不足',
        statsVerdictGated: '仅低优先级建议',
        channelTool: '工具复核',
        channelProactive: '定时巡检',
        channelFinalReview: '收尾复核',
        channelAudit: '独立复核',
        save: '保存',
        saving: '保存中…',
        saved: '已保存',
        failed: '保存失败，请重试。',
      },
      en: {
        nav: 'Advisor',
        title: 'Advisor',
        description: 'Pair a main model with a different advisor model — lightweight + strong or cross-vendor dual strong models. The advisor only advises; it never edits files or runs commands.',
        enabled: 'Enable advisor',
        enabledHint: 'Turning this off pauses consultations while remembering your last advisor model and effort.',
        enabledHintNeedModel: 'No advisor model selected yet. Pick one below first; choosing a model turns the advisor on.',
        model: 'Advisor model',
        modelHint: 'No built-in default. Choose a model different from the main model; the same route is skipped without consulting the advisor. Your choice is remembered.',
        pickModel: 'Pick model',
        changeModel: 'Change',
        collapsePicker: 'Close',
        lastRemembered: 'Off (last: ',
        lastRememberedEnd: ')',
        effort: 'Reasoning effort',
        effortHint: 'Applies only to the advisor model. Empty uses the adapter default.',
        effortDefault: 'Default',
        clearModel: 'Clear',
        testBtn: 'Test response',
        testingBtn: 'Testing…',
        testHint: 'Send a tiny connectivity probe to verify this advisor model responds.',
        testOk: 'OK',
        testFail: 'Failed',
        testNoEndpoint: 'Probe endpoint unavailable here; run /advisor test in a chat.',
        strategy: 'Collaboration mode',
        strategyMinimax: 'Checkpoint Review',
        strategyMinimaxShort: 'Review',
        strategyMinimaxHint: 'Classic MiniMax Code rhythm: consults before acting, when stuck, before pivoting, and at wrap-up with concise ~300-word 3-part reviews.',
        strategyBreakthrough: 'Hard-Case Consult',
        strategyBreakthroughShort: 'Consult',
        strategyBreakthroughHint: 'Quiet on routine work; steps in for hard problems, critical trade-offs, conflicting evidence, or repeated failures across coding, writing, slides, and study.',
        strategyProactive: 'Periodic Patrol',
        strategyProactiveShort: 'Patrol',
        strategyProactiveHint: 'Matches MiniMax Code v3.1.22 proactive mode: the runtime automatically triggers an advisor review every N steps and injects advice into the conversation.',
        reviewEverySteps: 'Review interval',
        reviewEveryStepsHint: 'Run an automatic advisor review every N steps (default 10, range 1–100).',
        finalReview: 'Turn-end review',
        finalReviewHint: 'At turn end (initial reply may already be visible) the runtime asks the advisor once; if there is advice the main model follows up or rewrites its reply. The advisor stays silent when there is nothing to fix.',
        finalReviewOn: 'On',
        finalReviewOff: 'Off',
        triggersTitle: 'Currently active triggers',
        triggersStrategy: 'Strategy',
        triggersFinalReview: 'Turn-end review',
        triggersProactive: 'Proactive patrol',
        triggersProactiveOn: 'On',
        triggersProactiveOff: 'Off (only active when strategy is proactive)',
        triggersStuckNudge: 'Stuck reminder (prompts the main model after repeated failures)',
        triggersOn: 'On',
        triggersOff: 'Off',
        triggerNoFallbackWarn: 'Breakthrough + turn-end review OFF: there is NO automatic fallback if the main model does not call consult_advisor (the reminder itself sends nothing). Turn on turn-end review or switch to proactive patrol for a fallback.',
        recentTurnsTitle: 'Stuck reminders in the last {n} turns',
        recentTurnsEmpty: 'No records in the recent window (decision log off or no completed turns yet); reminder counts are 0.',
        recentTurnsLine: 'Reminder injections {injected} · advisor called after reminder {followed} · advice received {succeeded} · all advisor calls {calls}',
        recentTurnsTerms: 'Stuck reminder: in Hard-Case Consult, a prompt injected into the main model after consecutive tool or self-test failures reach the threshold; the reminder itself sends nothing. Followed: the main model called the advisor later in the same turn; this does not mean it adopted the advice. False positive: human judgment that the reminder was unnecessary; existing logs do not count these automatically.',
        recentTurnsLoading: 'Loading reminder counts for the last 20 turns…',
        recentTurnsUnavailable: 'Reminder counts for the last 20 turns are unavailable (refresh below to retry)',
        routeConflictWarn: 'Config conflict: route "{route}" disagrees with provider/model, so route is ignored; the effective route is {effective}. Remove the stale route field or align it with provider/model.',
        effectiveRouteLabel: 'Effective route: {route}',
        auditEntryLabel: 'Explicit independent audit',
        auditEntryAvailable: 'available',
        auditEntryUnavailable: 'unavailable',
        auditEntryBlocked: 'blocked (lineage cannot be verified; nothing is sent)',
        auditEntryUsage: 'usage: /advisor audit applies to the next message',
        auditEntryReasonAdvisorOff: 'advisor master switch is off',
        auditEntryReasonPolicyOff: 'independent audit channel is off',
        auditEntryReasonNoRoute: 'no advisor route configured',
        auditEntryRegNone: 'no current registration',
        auditEntryRegActive: '{active} registered (waiting {pending} · awaiting turn end {armed} · reviewing {inFlight} · delivered awaiting response {delivered})',
        auditEntryRegLoading: 'loading…',
        auditEntryRegUnavailable: 'unavailable (stats endpoint did not return it)',
        auditEntryLine: 'Explicit independent audit: {state}{reason} · channel: {policy} · route: {route} · model lineage: {lineage} · {usage} · registration: {registration}',
        reviewRowTitle: 'Advisor review',
        reviewRowPartialTitle: 'Advisor review (incomplete)',
        reviewRowFailedTitle: 'Advisor gave no advice this turn',
        reviewRowAuditTitle: 'Independent audit (lineage unverified)',
        reviewRowDispositionTitle: 'Audit disposition (lineage unverified)',
        reviewRowUnresolved: '{n} unresolved',
        reviewRowDisagreed: '{n} open disagreement(s)',
        reviewRowAllResolved: 'all items responded',
        reviewRowFailureKind: 'Reason',
        reviewRowFailureSep: ': ',
        reviewActionIgnore: 'Ignore',
        reviewActionQuote: 'Quote to input',
        reviewActionIgnored: 'Ignored',
        reviewActionIgnoredUnlogged: 'Ignored (not written to the decision log)',
        reviewActionQuoted: 'Quoted to input',
        reviewActionPending: 'Working…',
        reviewActionFailed: 'Action failed',
        reviewTailReceived: 'Advisor review attached',
        reviewTailPartial: 'Advisor advice attached (incomplete review)',
        reviewTailFailed: 'Advisor gave no advice this turn',
        reviewTailAudit: 'Independent audit attached (lineage unverified)',
        reviewTailDisposition: 'Audit disposition (lineage unverified)',
        reviewTailResponded: 'main model responded',
        reviewTailFailuresCount: '{n} more incomplete this turn',
        reviewTailShow: 'View advice',
        reviewTailShowReason: 'View reason',
        reviewTailHide: 'Hide',
        stepsUnit: 'steps',
        scope: 'Active main models',
        scopeAll: 'All main models',
        scopeAllHint: 'Available for any main model (automatically skipped when main and advisor are the exact same model).',
        scopeSelected: 'Selected main models only',
        scopeSelectedHint: 'Auto-enabled only on the main models you check below; other models stay untouched unless you run /advisor in a session.',
        mainModelsManage: 'Choose main models',
        mainModelsClose: 'Done',
        mainModelsEmpty: 'No main models selected yet.',
        mainModelsSearch: 'Search main models…',
        mainModelsRemove: 'Remove',
        statsTitle: 'Runtime stats',
        statsHint: 'Metadata-only counters for this host session (calls, latency, tokens); never stores message text.',
        statsLoadBtn: 'Load stats',
        statsRefreshBtn: 'Refresh',
        statsLoading: 'Loading stats…',
        statsEmpty: 'No advisor consultations recorded in this host run yet.',
        statsUnavailable: 'Stats endpoint unavailable here; run /advisor status in a chat to view session stats.',
        statsCalls: 'Calls',
        statsAvgLatency: 'Avg latency',
        statsTokens: 'Tokens',
        statsMainTokens: 'Main-model tokens',
        statsLast: 'Last call',
        statsOkLabel: 'ok',
        statsFailLabel: 'failed',
        statsProactiveLabel: 'patrol',
        statsSessionsLabel: 'sessions',
        statsFinalReview: 'Turn-end review',
        statsFinalAdviceLabel: 'advice',
        statsFinalSilentLabel: 'silent',
        statsBudgetStopped: 'Budget cap reached — advisor paused',
        statsActivityTitle: 'In-flight activity',
        statsActivityActive: 'Active',
        statsActivityQuiet: 'Quiet (still in flight)',
        statsActivityThinking: 'Thinking',
        statsActivityOutput: 'Output',
        statsActivityConnecting: 'Connecting',
        statsActivityClosing: 'Closing',
        statsActivityTimeoutActive: 'Activity before timeout',
        statsActivityTimeoutUnobserved: 'No observed activity before timeout',
        statsBudgetDay: 'daily cap',
        statsBudgetSession: 'session cap',
        statsUnknownUsageLabel: 'unknown usage',
        allProviders: 'All',
        searchPlaceholder: 'Search advisor models…',
        searchEmpty: 'No matching models.',
        notice: 'While enabled, consultations send conversation context (including tool arguments, tool results, and images) to the chosen advisor model.',
        unavailable: 'Settings are read-only here.',
        loading: 'Loading…',
        menuLabel: 'Advisor',
        menuPanelTitle: 'Advisor settings',
        menuBack: 'Back',
        menuOff: 'Off',
        menuOn: 'On',
        globalOn: 'Global: on',
        globalOff: 'Global: off',
        globalNoModel: 'Global: on · no model',
        menuNone: 'No model',
        menuOffItem: 'Turn the advisor off',
        menuOnItem: 'Turn the advisor on',
        menuPick: 'Select advisor model',
        menuEmpty: 'No model catalog is available.',
        menuFailed: 'Could not read the model catalog.',
        menuNotReady: 'Model catalog service is not ready yet.',
        catalogEmptyHint: 'Next: configure and enable at least one model provider in DSH or its model plugin, then retry.',
        catalogFailedHint: 'Next: check the model provider configuration and connection, then retry; you can also run /advisor models in chat to inspect the host catalog.',
        catalogNotReadyHint: 'Next: wait a moment and retry; if this persists, check the DSH version and whether the model catalog service is available.',
        catalogRetry: 'Reload model catalog',
        menuNotice: 'While on, consultations send conversation context (tool arguments, tool results, and images included) to the chosen model.',
        searchClear: 'Clear search',
        capsuleLabel: 'Advisor',
        sessionScopeTitle: 'This chat',
        sessionInheritGlobal: 'Following global',
        sessionOverridden: 'This chat only',
        sessionSummaryOn: 'This chat: on',
        sessionSummaryOff: 'This chat: off',
        sessionSummaryBlockedGlobal: 'This chat: off (paused by global switch)',
        sessionEnableLabel: 'Advisor in this chat',
        sessionOn: 'On here',
        sessionOff: 'Off here',
        sessionInherit: 'Follow global',
        sessionStrategyLabel: 'Strategy for this chat',
        sessionModelLabel: 'Advisor model for this chat',
        sessionPickModel: 'Pin model…',
        sessionInheritModel: 'Use global model',
        sessionReset: 'Reset all to global',
        sessionUnavailable: 'No current session is available for per-chat overrides.',
        capsuleGlobalHint: 'Below are the global defaults. Per-chat overrides live under "This chat" above; changing a global default does not change a field already overridden here.',
        capsuleSessionPausedShort: 'off here',
        capsuleStatusOn: 'On',
        capsuleStatusSessionOff: 'Off here',
        capsuleStatusGlobalOff: 'Global off',
        capsuleStatusNoModel: 'No model',
        capsuleTabSession: 'This chat',
        capsuleTabGlobal: 'Global defaults',
        sessionEffectiveAllDefault: 'Active · Using global defaults',
        sessionEffectiveCustomCount: 'Active · {n} custom here',
        sessionEffectivePausedTitle: 'Paused · This chat only',
        sessionEnableToggleLabel: 'Enable in this chat',
        sessionPausedOnlyHint: 'Paused for this chat only; other chats stay on',
        sessionCustomizeToggle: 'Customize strategy or model for this chat',
        sessionSourceDefaultTag: 'Default',
        sessionSourceLocalTag: 'Here',
        sessionResetItem: 'Reset',
        sessionResetAll: 'Reset all to defaults',
        sessionHardBrakeTitle: 'Global switch is off',
        sessionHardBrakeBody: 'No chat (including this one) will send anything to the advisor.',
        sessionHardBrakeCta: 'Open Global defaults →',
        sessionRetainedOverrides: 'Saved chat overrides (active when global is on): {summary}',
        sessionClearRetained: 'Clear overrides',
        sessionNoChatHint: 'No active chat detected; edit under Global defaults.',
        sessionGoGlobalBtn: 'Go to Global defaults →',
        globalScopeIntro: 'Applies by default to all chats without overrides.',
        globalSwitchLabel: 'Global switch',
        globalModelLabel: 'Default advisor model',
        globalStrategyLabel: 'Default collaboration mode',
        globalCrossScopeModelHint: 'This chat uses "{value}"; changing this will not affect it.',
        globalCrossScopeStrategyHint: 'This chat uses "{value}"; changing this will not affect it.',
        globalMoreToggle: 'More global options',
        globalMoreSummary: 'Effort · Scope · Turn-end review',
        globalOpenFullSettings: 'Open full settings (privacy, redaction, budget) ↗',
        globalFullSettingsFallback: 'Adjust privacy, redaction, and budgets in Settings → Advisor.',
        globalPickModelTitle: 'Select default advisor model',
        sessionPickModelTitle: 'Select advisor model for this chat',
        capsuleOverrideDotAria: 'Custom overrides active in this chat',
        sessionRetainedEnabledOn: 'switch=on',
        sessionRetainedEnabledOff: 'switch=off',
        sessionRetainedStrategy: 'mode={value}',
        sessionRetainedModel: 'model={value}',
        capsuleAriaOn: 'Advisor is on, click to open controls',
        capsuleAriaOff: 'Advisor is off, click to open controls',
        capsuleAriaNoModel: 'Advisor is on with no model selected, click to pick a model',
        capsuleModelPlaceholder: 'No advisor model selected',
        capsuleChange: 'Change',
        capsulePick: 'Pick model',
        capsuleTestShort: 'Test',
        capsuleTestingShort: 'Testing…',
        capsuleAllModels: 'All main models',
        capsuleSelectedPrefix: 'Selected (',
        capsuleSelectedSuffix: ')',
        capsuleManageMain: 'Pick main',
        capsuleMainModelsTitle: 'Target main models',
        capsuleStatsPrefix: 'This chat ',
        capsuleStatsGlobalPrefix: 'All chats ',
        capsuleStatsCalls: ' calls',
        capsuleStatsEmpty: 'No calls in this chat yet',
        capsuleBudgetStopped: 'Budget cap reached',
        capsuleClose: 'Close panel',
        heroReadyPrefix: 'Advisor ready · ',
        heroPausedPrefix: 'Paused (last: ',
        heroPausedSuffix: ')',
        heroNoModel: 'Enabled · pick an advisor model',
        heroOff: 'Off · toggle on anytime',
        heroNeedModel: 'Choose an advisor model first',
        strategyMinimaxBrief: 'Reviews at key checkpoints',
        strategyBreakthroughBrief: 'Consults on hard problems',
        strategyProactiveBrief: 'Auto-reviews every N steps',
        auxDisabledHint: 'This advisor route has auxiliary calls disabled (allowAuxiliary). Enable it in that model plugin configuration, or choose another advisor model.',
        capsuleNeedModelHint: 'Pick an advisor model first; choosing one turns the advisor on.',
        sameModelWarn: 'The advisor and main model use the same route ({route}). This chat skips consultation automatically; choose a different advisor model.',
        sameModelListWarn: 'The advisor model is also in the "selected main models" list: those chats skip consultation automatically. Choose another advisor model or adjust the list.',
        sameModelOptionTag: 'Same as main — skipped',
        enableSilentNotice: 'Silent send is currently active: regular tool, patrol, and turn-end reviews send context directly without per-send confirmation. Explicit audit and feasible multi-batch plans still require confirmation.',
        enableConfirmNotice: 'Confirm before sending is on: every regular outbound request shows a preview first. Explicit audit and feasible multi-batch plans still require confirmation.',
        capsuleSilentNotice: 'Silent send is on: regular requests skip per-send confirmation; explicit audit and feasible multi-batch plans still confirm.',
        capsuleConfirmNotice: 'Confirm before sending is on: regular requests show a preview first; explicit audit and feasible multi-batch plans still confirm.',
        budget: 'Budget caps',
        budgetHint: 'Cap advisor calls with one limit per session and one per day; blank or 0 means unlimited. Limits are coordinated inside one DSH process only and are not shared across windows or clients. Once a cap is hit the advisor stops and the status panel says so.',
        budgetSession: 'Per session',
        budgetDay: 'Per day',
        budgetTokens: 'Token budget',
        budgetTokensSession: 'Session tokens',
        budgetTokensDay: 'Daily tokens',
        budgetTokensHint: 'Cap accumulated advisor tokens; blank or 0 means unlimited. Limits are coordinated inside one DSH process only. Most people only need call counts.',
        advancedTitle: 'Advanced (usually unchanged)',
        advancedHint: 'Explicit audit, fallback route, context coverage, image caps and token budgets. Defaults suit most uses. Changes update global defaults; a field overridden for this chat still uses the chat value.',
        contextStrategy: 'Context coverage',
        contextStrategyHint: 'Smart adapts to the model window; Economy trims evidence; Complete keeps long evidence more aggressively.',
        contextStrategyEconomy: 'Economy',
        contextStrategySmart: 'Smart',
        contextStrategyComplete: 'Complete',
        modelContextWindow: 'Model context window',
        modelContextWindowHint: 'Manually declare the advisor token window; 0 reads host metadata.',
        fallbackRoute: 'Fallback route',
        fallbackRouteHint: 'Retry once on this provider/model when the primary is rate-limited or fails; leave empty to disable.',
        fallbackRoutePlaceholder: 'e.g. provider/model',
        auditPolicyLabel: 'Independent audit',
        auditPolicyHint: 'Explicit /advisor audit marks only; off disables the whole channel.',
        auditPolicyExplicit: 'Explicit marks only',
        auditPolicyOff: 'Off',
        auditFamilyPolicyLabel: 'Audit lineage',
        auditFamilyPolicyHint: 'Prefer a different model; require verified different lineage or refuse to send.',
        auditFamilyPrefer: 'Prefer different',
        auditFamilyVerified: 'Require verified different',
        advancedImagesTitle: 'Image count and size',
        advancedImagesHint: 'These two limits control how many images one request may send and how large each image may be. They apply only while Images is on.',
        imageCountUnit: 'images',
        budgetUnit: 'calls',
        budgetUnlimited: 'unlimited',
        decisionLog: 'Decision log',
        decisionLogHint: 'Write each advisor call metadata to a local file (counts, latency, tokens and an advice hash — never the text) so you can review the effect afterwards.',
        privacyTier: 'Privacy tier',
        privacyTierHint: 'The full tier sends bounded conversation context (including tool results, tool arguments, and selected runtime notices); the summary tier sends only the user and assistant turns, so intermediate artifacts never leave this machine.',
        privacyTierFull: 'Full',
        privacyTierSummary: 'Summary',
        privacyTierFullBrief: 'Bounded conversation & tools',
        privacyTierSummaryBrief: 'Conversation text only',
        privacyTierSummaryWarn: 'In the summary tier the advisor cannot see tool results, tool arguments or images, so the turn-end review may miss real problems or push back on the wrong ones. Use it only when the conversation text already says enough.',
        confirmBeforeSend: 'Confirm before sending',
        confirmBeforeSendHint: 'When on, every regular outbound request shows a preview card first; when off, ordinary single-payload sends are silent (fresh installs default off; change it here anytime). Either way, explicit audit and feasible multi-batch tool plans still require confirmation; redaction and secret policies remain active.',
        confirmBeforeSendOn: 'Confirm each send',
        confirmBeforeSendOff: 'Silent send',
        silentSendStatus: 'Silent send is active: regular tool, patrol, and turn-end reviews send context directly without per-send confirmation; a configured fallback route also retries the whole pack. Confirmation is still mandatory for explicit audit (/advisor audit) and feasible multi-batch tool plans (one whole-plan confirmation).',
        outboundImagesMutedHint: 'The summary tier never sends images, so these settings do not apply.',
        redaction: 'Redaction and secrets',
        redactionHint: 'These are two independent settings: first choose whether to mask machine identifiers, then choose what happens when high-confidence credentials are detected.',
        redactBeforeSend: 'Redact before sending',
        redactBeforeSendHint: 'Mask paths, emails and long numbers before sending.',
        secretPolicy: 'Secret handling',
        secretPolicyHint: 'When high-confidence credentials are detected: mask them and continue, or block the whole request.',
        secretPolicyMask: 'Mask and continue',
        secretPolicyBlock: 'Block everything',
        outboundImages: 'Images',
        outboundImagesHint: 'When on, images may be sent within the caps; when off, no images are sent (image placeholders remain in the text).',
        outboundImagesEnabled: 'Allow sending images',
        outboundImagesEnabledHint: 'When off, images are never sent (their placeholders stay in the text).',
        outboundImagesOn: 'Allowed',
        outboundImagesOff: 'Blocked',
        maxOutboundImages: 'Max images per request',
        maxOutboundImagesHint: 'How many images one request may carry; 0 means no limit.',
        maxOutboundImageBytes: 'Max size per image',
        maxOutboundImageBytesHint: 'Images larger than this are not sent (default 1 MB).',
        bytesUnit: 'bytes',
        statsTokensValue: 'Input / Output',
        statsTotal: 'Total {total}',
        statsUsageIn: 'input {n}',
        statsUsageOut: 'output {n}',
        statsUsageCache: 'cache hits {n}',
        statsStatusOk: 'OK',
        statsStatusFailed: 'Failed',
        statsStatusUnavailable: 'Unavailable',
        statsStatusInvalidOutput: 'Unreadable advisor output',
        statsStatusBlocked: 'Content blocked',
        statsStatusTimeout: 'Timed out',
        statsStatusCancelled: 'Cancelled',
        statsStatusTruncated: 'Output truncated',
        statsStatusNotApplicable: 'Not applicable',
        statsStatusHandoffFailed: 'Handoff to main model failed',
        statsStatusStale: 'Stale',
        statsStatusProviderError: 'Model service error',
        statsStatusSuperseded: 'Superseded by a newer request',
        statsVerdictIssues: 'Issues requiring action',
        statsVerdictAdvice: 'Advice provided',
        statsVerdictPartial: 'Incomplete review',
        statsVerdictNoConcerns: 'No changes needed',
        statsVerdictInsufficient: 'Insufficient evidence',
        statsVerdictGated: 'Low-priority suggestions only',
        channelTool: 'Tool review',
        channelProactive: 'Periodic patrol',
        channelFinalReview: 'Turn-end review',
        channelAudit: 'Independent audit',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved',
        failed: 'Could not save. Try again.',
      },
    }

    function pickLang(tag) {
      var value = typeof tag === 'string' ? tag.toLowerCase() : ''
      return value.indexOf('zh') === 0 ? 'zh' : 'en'
    }

    // ---- client-src/styles.js ----
    // consult-advisor 前端样式与横向滚动辅助（由 scripts/build-client.mjs 拼入 client.js）。

    var CSS = [
      '@keyframes ca-pop-in{from{opacity:0;transform:translateY(4px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}',
      // ---- 设置页基础排版与控件（对齐 DSH 原生设置设计令牌） ----
      '.ca-card{display:flex;flex-direction:column;gap:16px;padding:4px 0 12px}',
      '.ca-row{display:flex;justify-content:space-between;align-items:center;gap:24px}',
      '.ca-heroCard{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 14px;border-radius:var(--dsw-radius-md,12px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24));background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2,rgba(127,127,127,.04)))}',
      '.ca-heroCard[data-state="on"]{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c78ff) 28%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-tertiary,rgba(76,120,255,.1)) 48%,var(--dsw-alias-settings-card-fill,transparent))}',
      '.ca-heroCard[data-state="warn"]{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 35%,transparent)}',
      '.ca-heroLeft{display:flex;align-items:flex-start;gap:10px;min-width:0;flex:1}',
      '.ca-statusDot{flex:none;width:8px;height:8px;border-radius:50%;margin-top:6px;background:var(--dsw-alias-state-idle-primary,#888)}',
      '.ca-statusDot[data-state="on"]{background:var(--dsw-alias-state-success-primary,#10b981);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-success-primary,#10b981) 20%,transparent)}',
      '.ca-statusDot[data-state="warn"]{background:var(--dsw-alias-state-warn-primary,#f59e0b);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 20%,transparent)}',
      '.ca-section{display:flex;flex-direction:column;gap:10px;padding-top:14px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.2))}',
      '.ca-title{font-size:14px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary,inherit)}',
      '.ca-advanced>summary{cursor:pointer;list-style-position:inside}',
      '.ca-advanced[open]>summary{margin-bottom:4px}',
      '.ca-sessionScope{padding:8px;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.06))}',
      '.ca-capsuleOverrideDot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-hint{color:var(--dsw-alias-label-secondary,#777);margin-top:3px;font-size:12px;line-height:18px;max-width:600px}',
      '.ca-enableNotice{margin-top:6px;padding:6px 8px;border-radius:var(--dsw-radius-sm,8px);font-size:11.5px;line-height:17px;color:var(--dsw-alias-label-secondary,#555);background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.06))}',
      '.ca-enableNoticeWarn{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e));background:rgba(245,158,11,.1);border:.5px solid rgba(245,158,11,.28)}',
      '.ca-warnBanner{padding:7px 10px;border-radius:var(--dsw-radius-sm,8px);font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e));background:rgba(245,158,11,.1);border:.5px solid rgba(245,158,11,.28)}',
      '.ca-settingBlock{display:flex;flex-direction:column;gap:8px}',
      '.ca-settingSubgroup{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px;padding:10px 12px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.03))}',
      '.ca-inlineSwitch{display:inline-flex;align-items:center;gap:8px;flex:none}',
      '.ca-switchState{font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-state-business-primary,#4c78ff);white-space:nowrap}',
      '.ca-switchState[data-on="false"]{color:var(--dsw-alias-label-tertiary,#777)}',
      '.ca-presetRows{display:flex;flex-direction:column;gap:10px}',
      '.ca-presetRow{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px}',
      '.ca-presetLabel{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#555);font-weight:500}',
      '.ca-catalogHelp{padding:0 10px 4px;max-width:none}',
      '.ca-catalogRetry{margin:4px 10px 8px;align-self:flex-start}',
      '.ca-capsuleNotice{margin:4px 2px 2px;padding:6px 8px;font-size:11.5px;line-height:17px}',
      '.ca-capsuleSendMode{margin:4px 2px 2px;font-size:11.5px;line-height:17px}',
      '.ca-notice{color:var(--dsw-alias-label-tertiary,#888);font-size:12px;line-height:18px;border-top:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.25));padding-top:12px}',
      '.ca-switch{position:relative;display:inline-flex;flex:none;width:36px;height:20px;border-radius:999px;border:0;padding:0;cursor:pointer;background:var(--dsw-alias-border-l3,rgba(127,127,127,.35));transition:background .15s}',
      '.ca-switch[data-on="true"]{background:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:2px}',
      '.ca-switch:disabled{opacity:.5;cursor:default}',
      '.ca-knob{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.18);transition:transform .15s}',
      '.ca-switch[data-on="true"] .ca-knob{transform:translateX(16px)}',
      '.ca-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.35));background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:16px;font-weight:500;padding:5px 11px;border-radius:var(--dsw-radius-sm,8px);cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s}',
      '.ca-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}',
      '.ca-btn:disabled{opacity:.45;cursor:default}',
      '.ca-btnPrimary{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c78ff) 45%,transparent);background:var(--dsw-alias-state-business-tertiary,rgba(76,120,255,.1));color:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-btnPrimary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-tertiary,rgba(76,120,255,.12)),var(--dsw-alias-state-business-primary,#4c78ff) 8%)}',
      '.ca-btnRow{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
      '.ca-modelSummary{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border-radius:var(--dsw-radius-md,10px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.26));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.04))}',
      '.ca-modelSummaryMain{min-width:0;flex:1 1 200px;display:flex;flex-direction:column;gap:2px}',
      '.ca-modelSummaryName{font-size:13px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-primary,inherit);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-modelSummarySub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#777);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-modeGrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}',
      '@media (max-width:640px){.ca-modeGrid{grid-template-columns:1fr}}',
      '.ca-modeCard{display:flex;flex-direction:column;align-items:flex-start;gap:3px;padding:9px 11px;border-radius:var(--dsw-radius-md,10px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;text-align:left;cursor:pointer;transition:background .12s,border-color .12s}',
      '.ca-modeCard:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}',
      '.ca-modeCard[data-active="true"]{background:var(--dsw-alias-state-business-tertiary,rgba(76,120,255,.1));border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c78ff) 55%,transparent)}',
      '.ca-modeCard:disabled{opacity:.45;cursor:default}',
      '.ca-modeTitle{font-size:13px;line-height:18px;font-weight:600;color:inherit}',
      '.ca-modeCard[data-active="true"] .ca-modeTitle{color:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-modeDesc{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary,#777)}',
      '.ca-segGroup{display:inline-flex;flex-wrap:wrap;gap:4px;padding:3px;border-radius:var(--dsw-radius-sm,8px);background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08))}',
      '.ca-segBtn{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#777);font:inherit;font-size:12px;line-height:18px;padding:4px 11px;border-radius:var(--dsw-radius-xs,6px);cursor:pointer;white-space:nowrap;transition:background .12s,color .12s}',
      '.ca-segBtn:hover:not(:disabled){color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
      '.ca-segBtn[data-active="true"]{background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-state-business-primary,#4c78ff);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08)}',
      '.ca-segBtn:disabled{opacity:.45;cursor:default}',
      '.ca-stepsRow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:8px 10px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.03))}',
      '.ca-stepsInputWrap{display:inline-flex;align-items:center;gap:6px}',
      '.ca-stepsInput{width:56px;font:inherit;font-size:12px;line-height:18px;padding:3px 6px;border-radius:var(--dsw-radius-xs,5px);border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.4));background:transparent;color:inherit;text-align:center;font-variant-numeric:tabular-nums}',
      '.ca-probeResult{font-size:12px;line-height:18px;padding:7px 10px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid transparent;word-break:break-word}',
      '.ca-probeOk{color:var(--dsw-alias-state-success-primary,#0a7);background:rgba(16,185,129,.09);border-color:rgba(16,185,129,.25)}',
      '.ca-probeFail{color:var(--dsw-alias-state-error-primary,#c33);background:rgba(239,68,68,.09);border-color:rgba(239,68,68,.25)}',
      '.ca-probePending{color:var(--dsw-alias-label-secondary,#777);background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.07))}',
      '.ca-statsGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}',
      '.ca-statTile{display:flex;flex-direction:column;gap:2px;padding:9px 11px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.03))}',
      '.ca-statLabel{font-size:11px;line-height:15px;color:var(--dsw-alias-label-secondary,#777)}',
      '.ca-statValue{font-size:13px;line-height:18px;font-weight:600;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-statSub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#888);font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}',
      '.ca-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:999px;font-size:12px;line-height:16px;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.12));border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.24))}',
      '.ca-chipRemove{border:0;background:transparent;color:inherit;cursor:pointer;font-size:13px;line-height:1;padding:0 2px;opacity:.7}',
      '.ca-chipRemove:hover{opacity:1}',
      '.ca-inlinePicker{display:flex;flex-direction:column;border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.3));border-radius:var(--dsw-radius-md,10px);overflow:hidden;max-height:300px;background:var(--dsw-alias-bg-layer-1,rgba(127,127,127,.02))}',
      '.ca-error{color:var(--dsw-alias-state-error-primary,#c33);font-size:12px}',

      // ---- 对话框底部工具栏胶囊（对齐 dsh-image-gen：conversation.input.right） ----
      '.ca-capsuleWrap{position:relative;display:inline-flex;align-items:center;height:28px;min-width:0;max-width:100%}',
      '.ca-capsule{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 9px 0 8px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:14px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-secondary,#4b5563);font:inherit;font-size:13px;line-height:20px;cursor:pointer;transition:border-color .15s,background .15s,color .15s;-webkit-user-select:none;user-select:none}',
      '.ca-capsule:hover:not(:disabled){border-color:var(--dsw-alias-label-dimmed,#9ca3af);color:var(--dsw-alias-label-primary,#111827)}',
      '.ca-capsule:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:1px}',
      '.ca-capsule:disabled{opacity:.5;cursor:not-allowed}',
      '.ca-capsule[aria-expanded="true"]{border-color:var(--dsw-alias-state-business-primary,#4c78ff);color:var(--dsw-alias-label-primary,#111827)}',
      '.ca-capsule[data-state="on"]{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c78ff) 38%,var(--dsw-alias-border-l2,#e5e7eb));color:var(--dsw-alias-label-primary,#111827)}',
      '.ca-capsule[data-state="on"]:hover:not(:disabled),.ca-capsule[data-state="on"][aria-expanded="true"]{border-color:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-capsule[data-state="warn"]{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#f59e0b) 55%,var(--dsw-alias-border-l2,#e5e7eb));color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#d97706))}',
      '.ca-capsuleIcon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:13px;height:13px;color:var(--dsw-alias-label-tertiary,#6b7280);transition:color .15s}',
      '.ca-capsule[data-state="on"] .ca-capsuleIcon,.ca-capsule[aria-expanded="true"] .ca-capsuleIcon{color:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-capsule[data-state="warn"] .ca-capsuleIcon{color:var(--dsw-alias-state-warn-primary,#f59e0b)}',
      '.ca-capsuleProvider{display:inline-flex;align-items:center;gap:4px;max-width:150px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-capsuleLabel{flex:none;white-space:nowrap}',
      '.ca-capsuleModel{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:12px}',
      '.ca-capsuleCaret{flex:none;display:inline-flex;align-items:center;justify-content:center;transition:transform .15s}',
      '.ca-capsuleCaretOpen{transform:rotate(180deg)}',
      '@container (max-width:700px){.ca-capsuleCaret{display:none}.ca-capsule{padding:0 7px 0 6px}}',
      '@container (max-width:520px){.ca-capsuleModel{display:none}}',

      // ---- 胶囊弹出菜单（对齐 dsh-image-gen .dsh-ig-pill-menu） ----
      '.ca-popover{position:fixed;z-index:1000;min-width:276px;width:min(336px,calc(100vw - 24px));max-height:min(450px,calc(100vh - 48px));display:flex;flex-direction:column;padding:6px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);border-radius:12px;background:var(--dsw-alias-bg-layer-3,#fff);box-shadow:0 12px 32px rgba(0,0,0,.16),0 2px 8px rgba(0,0,0,.08);color:var(--dsw-alias-label-primary,#111827);overflow:hidden;animation:ca-pop-in .14s ease-out;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2,rgba(127,127,127,.3));--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2,rgba(127,127,127,.5))}',
      '.ca-popHeader{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 6px 6px;border-bottom:.5px solid var(--dsw-alias-border-l2,#e5e7eb)}',
      '.ca-popHeaderLeft{display:flex;align-items:center;gap:6px;min-width:0;flex:1}',
      '.ca-popBackBtn{display:inline-flex;align-items:center;gap:4px;border:0;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12.5px;font-weight:600;padding:3px 6px 3px 2px;border-radius:8px;cursor:pointer}',
      '.ca-popBackBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1))}',
      '.ca-popTitle{font-size:11px;line-height:16px;font-weight:600;color:var(--dsw-alias-label-tertiary,#6b7280);white-space:nowrap}',
      '.ca-popBadge{font-size:11px;line-height:16px;padding:1px 7px;border-radius:999px;font-weight:500;white-space:nowrap;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.1));color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.ca-popBadge[data-state="on"]{background:rgba(76,120,255,.1);color:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-popBadge[data-state="warn"]{background:var(--dsw-alias-state-warn-tertiary,rgba(245,158,11,.14));color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#d97706))}',
      '.ca-popHeaderRight{flex:none;display:inline-flex;align-items:center;gap:6px}',
      '.ca-popTabs{flex:none;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;margin:6px 4px 2px;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.09))}',
      '.ca-popTab{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:12px;line-height:18px;font-weight:500;padding:4px 8px;border-radius:6px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background .12s,color .12s}',
      '.ca-popTab:hover{color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
      '.ca-popTab[data-active="true"]{background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-state-business-primary,#4c78ff);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08)}',
      '.ca-popTabCount{display:inline-flex;align-items:center;justify-content:center;min-width:15px;height:15px;padding:0 4px;border-radius:999px;font-size:10.5px;line-height:15px;font-weight:600;background:rgba(76,120,255,.14);color:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-summaryCard{display:flex;flex-direction:column;gap:4px;margin:2px 2px 0;padding:8px 10px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.22));background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.05))}',
      '.ca-summaryCard[data-paused="true"]{border-color:var(--dsw-alias-border-l2,rgba(127,127,127,.26));opacity:.92}',
      '.ca-summaryHead{display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#6b7280);font-weight:600}',
      '.ca-summaryBody{display:flex;flex-wrap:wrap;align-items:center;gap:5px;font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-primary,inherit);font-weight:500}',
      '.ca-summarySep{color:var(--dsw-alias-label-tertiary,#9ca3af)}',
      '.ca-inlineTag{display:inline-flex;align-items:center;padding:0 5px;border-radius:999px;font-size:10.5px;line-height:15px;font-weight:500;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.12));color:var(--dsw-alias-label-secondary,#6b7280);white-space:nowrap}',
      '.ca-inlineTag[data-local="true"]{background:rgba(76,120,255,.12);color:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-toggleRow{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 6px 4px}',
      '.ca-toggleRowMain{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}',
      '.ca-toggleRowTitle{font-size:12.5px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-primary,inherit)}',
      '.ca-toggleRowSub{font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#6b7280)}',
      '.ca-foldBtn{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;padding:6px 6px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:17px;font-weight:500;text-align:left;cursor:pointer;transition:background .12s}',
      '.ca-foldBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
      '.ca-foldBtnLeft{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}',
      '.ca-foldSub{font-size:11px;line-height:15px;font-weight:400;color:var(--dsw-alias-label-tertiary,#6b7280)}',
      '.ca-foldArrow{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7280);transition:transform .12s}',
      '.ca-foldArrow[data-open="true"]{transform:rotate(90deg)}',
      '.ca-foldBody{display:flex;flex-direction:column;gap:8px;padding:4px 6px 4px}',
      '.ca-brakeCard{display:flex;flex-direction:column;gap:6px;margin:2px;padding:10px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid rgba(245,158,11,.32);background:rgba(245,158,11,.08)}',
      '.ca-brakeTitle{font-size:12.5px;line-height:18px;font-weight:600;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e))}',
      '.ca-brakeBody{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.ca-crossScopeHint{margin-top:3px;padding:5px 8px;border-radius:6px;font-size:11px;line-height:16px;color:var(--dsw-alias-state-business-primary,#4c78ff);background:rgba(76,120,255,.08)}',
      '.ca-fullWidthBtn{width:100%;justify-content:center;padding:5px 10px}',
      '.ca-popBody{flex:1 1 auto;min-height:0;overflow-y:auto;padding:4px 0 2px;display:flex;flex-direction:column;gap:4px}',
      '.ca-pillOptionRow{display:flex;align-items:center;gap:4px;border-radius:8px}',
      '.ca-pillOption{display:flex;flex:1;min-width:0;align-items:center;gap:9px;padding:7px 8px;border:0;border-radius:8px;background:none;font:inherit;color:inherit;text-align:left;cursor:pointer;transition:background .12s}',
      '.ca-pillOption:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#f3f4f6)}',
      '.ca-pillOption:disabled{opacity:.6;cursor:default}',
      '.ca-pillOption:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:-2px}',
      '.ca-pillOptionActive{background:rgba(76,120,255,.1)}',
      '.ca-pillDot{flex:none;width:7px;height:7px;border-radius:50%}',
      '.ca-pillDotOk{background:#22c55e}',
      '.ca-pillDotMissing{background:#9ca3af}',
      '.ca-pillDotWarn{background:#f59e0b}',
      '.ca-pillDotNeutral{background:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-pillOptionText{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
      '.ca-pillOptionName{font-size:12.5px;font-weight:500;color:var(--dsw-alias-label-primary,#111827);line-height:1.2;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-pillOptionSub{font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7280);line-height:1.2;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-popModelActions{flex:none;display:inline-flex;align-items:center;gap:4px;padding-right:4px}',
      '.ca-popMiniBtn{border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:transparent;color:var(--dsw-alias-label-secondary,#4b5563);font:inherit;font-size:11px;line-height:16px;font-weight:500;padding:2px 8px;border-radius:999px;cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s,color .12s}',
      '.ca-popMiniBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,#f3f4f6);color:var(--dsw-alias-label-primary,#111827)}',
      '.ca-popMiniBtn:disabled{opacity:.45;cursor:default}',
      '.ca-popMiniBtnPrimary{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c78ff) 45%,transparent);background:rgba(76,120,255,.1);color:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-popSection{display:flex;flex-direction:column;gap:5px;padding:6px 6px 4px;border-top:.5px solid var(--dsw-alias-border-l2,#e5e7eb)}',
      '.ca-popSectionHead{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#6b7280);font-weight:600}',
      '.ca-popSeg{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08))}',
      '.ca-popSeg.ca-popSegFour{grid-template-columns:repeat(4,minmax(0,1fr))}',
      '.ca-popSegTwo{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:3px;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08))}',
      '.ca-popSegBtn{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:12px;line-height:18px;font-weight:500;padding:4px 6px;border-radius:6px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center;transition:background .12s,color .12s}',
      '.ca-popSegBtn:hover:not(:disabled){color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
      '.ca-popSegBtn[data-active="true"]{background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-state-business-primary,#4c78ff);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08)}',
      '.ca-popSegBtn:disabled{opacity:.45;cursor:default}',
      '.ca-popFooter{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px 2px;border-top:.5px solid var(--dsw-alias-border-l2,#e5e7eb);font-size:11px;line-height:15px;color:var(--dsw-alias-label-tertiary,#6b7280);font-variant-numeric:tabular-nums}',
      '.ca-popPickerWrap{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden}',

      // ---- 共用模型浏览器列表样式 ----
      '.ca-menuSticky{flex:0 0 auto;display:flex;flex-direction:column;gap:6px;padding:6px 4px;border-bottom:.5px solid var(--dsw-alias-border-l2,#e5e7eb)}',
      '.ca-menuList{flex:1 1 auto;min-height:48px;overflow-y:auto;padding:4px 0 2px}',
      '.ca-menuSearchWrap{position:relative;display:flex;align-items:center}',
      '.ca-menuSearch{width:100%;box-sizing:border-box;font:inherit;font-size:12px;line-height:18px;padding:5px 28px 5px 9px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.05));color:inherit;outline:none}',
      '.ca-menuSearch:focus{border-color:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-menuSearchClear{position:absolute;right:5px;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-secondary,#777);cursor:pointer;font-size:13px;line-height:1}',
      '.ca-menuSearchClear:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14))}',
      '.ca-menuEffortBar{flex:1;min-width:0;display:flex;flex-wrap:nowrap;align-items:center;gap:4px;overflow-x:auto;overflow-y:hidden;padding:2px 0;--dsh-scrollbar-width:4px}',
      '.ca-menuEffortLabel{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7280);margin-right:2px;white-space:nowrap;font-weight:600}',
      '.ca-menuEffortPill{flex:none;white-space:nowrap;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:transparent;color:inherit;font:inherit;font-size:11px;line-height:16px;padding:2px 8px;border-radius:999px;cursor:pointer}',
      '.ca-menuEffortPill:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}',
      '.ca-menuEffortPill[data-selected="true"]{background:rgba(76,120,255,.1);color:var(--dsw-alias-state-business-primary,#4c78ff);font-weight:600;border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c78ff) 45%,transparent)}',
      '.ca-menuEffortPill:disabled{opacity:.45;cursor:default}',
      '.ca-hStrip{display:flex;align-items:center;gap:2px;min-width:0}',
      '.ca-scrollBtn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:22px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-secondary,#777);cursor:pointer;font-size:13px;line-height:1;padding:0}',
      '.ca-scrollBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.14));color:inherit}',
      '.ca-menuTabs{flex:1;min-width:0;display:flex;flex-wrap:nowrap;align-items:center;gap:4px;overflow-x:auto;overflow-y:hidden;padding:2px 0;--dsh-scrollbar-width:4px}',
      '.ca-menuTab{flex:none;white-space:nowrap;border:0;background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:11px;line-height:16px;padding:3px 9px;border-radius:6px;cursor:pointer}',
      '.ca-menuTab:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.16));color:inherit}',
      '.ca-menuTab[data-active="true"]{background:var(--dsw-alias-state-business-primary,#4c78ff);color:#fff;font-weight:600}',
      '.ca-menuGroupLabel{font-size:11px;line-height:16px;font-weight:600;color:var(--dsw-alias-label-tertiary,#6b7280);padding:6px 8px 2px}',
      '.ca-menuItem{display:flex;width:100%;align-items:center;gap:9px;border:0;border-radius:8px;background:none;color:inherit;font:inherit;font-size:12.5px;line-height:18px;padding:7px 8px;cursor:pointer;text-align:left}',
      '.ca-menuItem:hover{background:var(--dsw-alias-interactive-bg-hover,#f3f4f6)}',
      '.ca-menuItem[data-selected="true"]{background:rgba(76,120,255,.1);color:var(--dsw-alias-label-primary,inherit);font-weight:500}',
      '.ca-menuItemProvider{flex:none;color:var(--dsw-alias-label-tertiary,#999);font-size:12px}',
      '.ca-menuItemName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-menuWarnTag{flex:none;font-size:10.5px;line-height:16px;padding:1px 6px;border-radius:999px;white-space:nowrap;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e));background:rgba(245,158,11,.12)}',
      '.ca-menuCheck{flex:none;display:inline-flex;align-items:center;color:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-menuNotice{flex:none;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:11px;line-height:15px;padding:4px 6px}',
      '.ca-reviewRow{min-width:0;margin:2px 0}',
      '.ca-reviewRowFailed .ca-reviewTitle{color:var(--dsw-alias-state-danger,#b42318)}',
      '.ca-reviewRowFailed .ca-reviewIcon{color:var(--dsw-alias-state-danger,#b42318)}',
      '.ca-reviewRowPartial .ca-reviewTitle{color:var(--dsw-alias-state-warning,#9a6700)}',
      '.ca-reviewFailureKind{flex:none;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:12px}',
      '.ca-reviewRowBtn{display:flex;align-items:center;width:100%;min-width:0;gap:6px;padding:0;border:0;background:none;color:var(--dsw-alias-label-secondary,#4b5563);font:inherit;font-size:var(--dsh-content-font-size-secondary,13px);line-height:calc(24px + var(--dsh-content-font-delta,0px));text-align:left;cursor:pointer}',
      '.ca-reviewRowBtn:hover{color:var(--dsw-alias-label-primary,inherit)}',
      '.ca-reviewIcon{flex:none;color:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-reviewTitle{flex:none;font-weight:500}',
      '.ca-reviewSep{flex:none;width:2px;height:2px;margin:0 2px;border-radius:1px;background:var(--dsw-alias-label-caption,#9ca3af)}',
      '.ca-reviewRoute{flex:none;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:12px}',
      '.ca-reviewPreview{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:12.5px}',
      '.ca-reviewChevron{flex:none;color:var(--dsw-alias-label-secondary,#6b7280);transition:transform .12s ease}',
      '.ca-reviewBody{box-sizing:border-box;width:calc(100% - 20px);max-height:200px;margin:4px 0 6px 20px;padding:10px 12px;overflow:auto;border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-markdown-code-block,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary,#374151);font-size:12.5px;line-height:18px;white-space:pre-wrap;word-break:break-word}',
      '.ca-reviewActions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:0 0 2px 20px}',
      '.ca-reviewActionBtn{padding:1px 8px;border:1px solid var(--dsw-alias-line-secondary,rgba(127,127,127,.24));border-radius:999px;background:none;color:var(--dsw-alias-label-secondary,#4b5563);font:inherit;font-size:11.5px;line-height:18px;cursor:pointer}',
      '.ca-reviewActionBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary,inherit)}',
      '.ca-reviewActionNotice{color:var(--dsw-alias-label-tertiary,#6b7280);font-size:11.5px;line-height:18px}',
      '.ca-revisionTail{display:flex;flex-direction:column;gap:6px;padding:7px 10px;border:1px solid var(--dsw-alias-line-secondary,rgba(127,127,127,.18));border-radius:var(--dsw-radius-md,10px);background:var(--dsw-alias-bg-secondary,rgba(127,127,127,.04));font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#4b5563)}',
      '.ca-revisionHeader{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}',
      '.ca-revisionLabel{font-weight:500;color:var(--dsw-alias-label-primary,inherit)}',
      '.ca-revisionTailFailed .ca-revisionLabel{color:var(--dsw-alias-state-danger,#b42318)}',
      '.ca-revisionResponded{color:var(--dsw-alias-label-tertiary,#6b7280)}',
      '.ca-revisionFailures{color:var(--dsw-alias-state-warning,#9a6700);font-variant-numeric:tabular-nums}',
      '.ca-revisionRoute{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#6b7280)}',
      '.ca-revisionCount{color:var(--dsw-alias-label-tertiary,#6b7280);font-variant-numeric:tabular-nums}',
      '.ca-revisionToggle{margin-left:auto;padding:1px 8px;border:1px solid var(--dsw-alias-line-secondary,rgba(127,127,127,.24));border-radius:999px;background:none;color:var(--dsw-alias-label-secondary,#4b5563);font:inherit;font-size:11.5px;line-height:18px;cursor:pointer}',
      '.ca-revisionToggle:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary,inherit)}',
      '.ca-revisionBody{padding:8px 10px;border-radius:8px;background:var(--dsw-alias-markdown-code-block,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary,#374151);font-size:12.5px;line-height:18px;white-space:pre-wrap;word-break:break-word;max-height:220px;overflow:auto}',
      '.ca-activityPanel,.ca-activitySection{display:flex;flex-direction:column;gap:4px;padding:6px 8px;border:1px solid var(--dsw-alias-line-secondary,rgba(127,127,127,.18));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-secondary,rgba(127,127,127,.04));font-size:11.5px;line-height:16px}',
      '.ca-activityRow{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}',
      '.ca-activityPhase,.ca-activityState{display:inline-flex;align-items:center;padding:0 6px;border-radius:999px;font-size:11px;font-weight:500;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12));color:var(--dsw-alias-label-primary,inherit)}',
      '.ca-activityRow[data-activity="quiet"] .ca-activityState{color:var(--dsw-alias-state-warning,#9a6700)}',
      '.ca-activityMeta{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary,#4b5563);font-variant-numeric:tabular-nums}',
      '.ca-activityTimeout{color:var(--dsw-alias-state-danger,#b42318);font-size:11px}',
    ].join('')

    function ensureCss() {
      if (typeof document === 'undefined') return
      var id = 'dsh-consult-advisor/ui.css'
      if (document.querySelector('style[data-plugin-css=' + JSON.stringify(id) + ']') !== null) return
      var tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-consult-advisor'
      tag.dataset.pluginCss = id
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    function attachHScroll(el) {
      if (el === null || el === undefined || typeof el.addEventListener !== 'function') return
      if (el.__caHScrollAttached) return
      el.__caHScrollAttached = true

      el.addEventListener('wheel', function (event) {
        if (el.scrollWidth <= el.clientWidth) return
        var delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
        if (delta === 0) return
        el.scrollLeft += delta
        event.preventDefault()
        event.stopPropagation()
      }, { passive: false })

      var moved = false
      el.addEventListener('mousedown', function (event) {
        if (event.button !== 0 || el.scrollWidth <= el.clientWidth) return
        var startX = event.clientX
        var startLeft = el.scrollLeft
        moved = false
        var onMove = function (moveEvent) {
          var dx = moveEvent.clientX - startX
          if (Math.abs(dx) > 4) moved = true
          if (moved) el.scrollLeft = startLeft - dx
        }
        var onUp = function () {
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('mousemove', onMove)
            window.removeEventListener('mouseup', onUp)
          }
          setTimeout(function () { moved = false }, 0)
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('mousemove', onMove)
          window.addEventListener('mouseup', onUp)
        }
      })

      el.addEventListener('click', function (event) {
        if (!moved) return
        moved = false
        event.preventDefault()
        event.stopPropagation()
      }, true)
    }

    function stepScroll(event, delta) {
      var btn = event.currentTarget
      var strip = btn && btn.parentElement ? btn.parentElement.querySelector('.ca-menuEffortBar, .ca-menuTabs') : null
      if (strip) strip.scrollLeft += delta
    }

    // ---- client-src/catalog.js ----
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
        return res.json().then(function (data) {
          if (data && typeof data === 'object') return data
          return { ok: res.ok, status: res.ok ? 'ok' : 'unavailable', reason: 'invalid_response' }
        }, function () {
          return { ok: res.ok, status: res.ok ? 'ok' : 'unavailable', reason: 'invalid_json' }
        })
      }, function () {
        return { ok: false, status: 'no_endpoint', reason: 'network_error' }
      })
    }

    function fetchStats(sessionId) {
      var fetchFn = resolveFetchFn()
      if (!fetchFn) {
        return Promise.resolve({ ok: false, status: 'no_endpoint', reason: 'no_fetch' })
      }
      var query = typeof sessionId === 'string' && sessionId !== ''
        ? ('?sessionId=' + encodeURIComponent(sessionId))
        : ''
      return fetchFn(resolveHttpOrigin() + STATS_PATH + query, { method: 'GET' }).then(function (res) {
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
      for (var i = 0; i < models.length; i += 1) {
        if (models[i].provider === provider && models[i].id === model) {
          selectedItem = models[i]
          break
        }
      }
      var out = [{ id: '', name: defaultLabel }]
      var seen = { '': true }
      var reasoning = selectedItem !== null ? selectedItem.reasoning : undefined
      if (reasoning !== null && typeof reasoning === 'object' && Array.isArray(reasoning.efforts)) {
        for (var j = 0; j < reasoning.efforts.length; j += 1) {
          var level = reasoning.efforts[j]
          if (level === null || typeof level !== 'object' || typeof level.id !== 'string') continue
          if (seen[level.id]) continue
          seen[level.id] = true
          out.push({ id: level.id, name: typeof level.name === 'string' && level.name !== '' ? level.name : level.id })
        }
      } else if (reasoning !== null) {
        var fallback = ['low', 'medium', 'high', 'xhigh']
        for (var k = 0; k < fallback.length; k += 1) {
          if (!seen[fallback[k]]) {
            seen[fallback[k]] = true
            out.push({ id: fallback[k], name: fallback[k] })
          }
        }
      }
      if (typeof currentEffort === 'string' && currentEffort !== '' && !seen[currentEffort]) {
        out.push({ id: currentEffort, name: currentEffort })
      }
      return out
    }

    // ---- client-src/browser.js ----
    // consult-advisor 共享模型浏览器与推理强度条（由 scripts/build-client.mjs 拼入 client.js）。

    function createCatalogBrowserHelpers(h) {
      /**
       * 共用模型浏览器（支持厂商横向 Tab、实时搜索、单选或多选）。
       */
      function renderCatalogBrowser(opts) {
        var t = opts.t
        var models = opts.models
        var catalog = opts.catalog
        var remoteReady = opts.remoteReady
        var query = opts.query
        var setQuery = opts.setQuery
        var selectedTab = opts.selectedTab
        var setSelectedTab = opts.setSelectedTab
        var defaultProvider = opts.defaultProvider || ''
        var searchPlaceholder = opts.searchPlaceholder || t.searchPlaceholder
        var alwaysShowSearch = opts.alwaysShowSearch === true
        var extraSticky = opts.extraSticky || []
        var isSelected = opts.isSelected
        var onSelect = opts.onSelect
        var onEscapeClose = opts.onEscapeClose
        var onRetry = opts.onRetry
        var warnModelKey = typeof opts.warnModelKey === 'string' ? opts.warnModelKey : ''

        var sticky = []
        if (alwaysShowSearch || models.length > 4) {
          sticky.push(h('div', { key: '__search_wrap__', className: 'ca-menuSearchWrap' },
            h('input', {
              key: '__search__',
              type: 'text',
              className: 'ca-menuSearch',
              placeholder: searchPlaceholder,
              'aria-label': searchPlaceholder,
              value: query,
              onChange: function (event) { setQuery(event.target.value) },
              onKeyDown: function (event) {
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Tab') {
                  event.stopPropagation()
                } else if (event.key === 'Escape') {
                  event.stopPropagation()
                  if (query !== '') setQuery('')
                  else if (typeof onEscapeClose === 'function') onEscapeClose()
                }
              },
            }),
            query !== ''
              ? h('button', {
                key: '__clear__',
                type: 'button',
                className: 'ca-menuSearchClear',
                'aria-label': t.searchClear,
                onClick: function () { setQuery('') },
              }, '×')
              : null))
        }

        for (var es = 0; es < extraSticky.length; es += 1) sticky.push(extraSticky[es])

        var grouped = {}
        var groupOrder = []
        for (var i = 0; i < models.length; i += 1) {
          var rawItem = models[i]
          if (!Object.prototype.hasOwnProperty.call(grouped, rawItem.provider)) {
            grouped[rawItem.provider] = { name: rawItem.providerName, items: [] }
            groupOrder.push(rawItem.provider)
          }
          grouped[rawItem.provider].items.push(rawItem)
        }

        var activeTab = selectedTab
        if (activeTab === null || (activeTab !== '__all__' && !Object.prototype.hasOwnProperty.call(grouped, activeTab))) {
          activeTab = defaultProvider !== '' && Object.prototype.hasOwnProperty.call(grouped, defaultProvider)
            ? defaultProvider
            : (groupOrder.length > 0 ? groupOrder[0] : '__all__')
        }

        if (groupOrder.length > 1) {
          sticky.push(h('div', { key: '__tabs_wrap__', className: 'ca-hStrip' },
            h('button', {
              key: '__tabs_prev__',
              type: 'button',
              className: 'ca-scrollBtn',
              'aria-label': 'Scroll left',
              onClick: function (event) { stepScroll(event, -120) },
            }, '‹'),
            h('div', {
              key: '__tabs__',
              className: 'ca-menuTabs',
              role: 'tablist',
              'aria-label': t.menuPick,
              ref: attachHScroll,
            },
            groupOrder.map(function (gid) {
              var active = query.trim() === '' && activeTab === gid
              return h('button', {
                key: gid,
                type: 'button',
                role: 'tab',
                'aria-selected': active,
                className: 'ca-menuTab',
                'data-active': active ? 'true' : 'false',
                ref: active ? function (el) {
                  if (el && el.dataset && !el.dataset.caScrolled && typeof el.scrollIntoView === 'function') {
                    el.dataset.caScrolled = '1'
                    el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                  }
                } : undefined,
                onClick: function (targetId) {
                  return function () {
                    setQuery('')
                    setSelectedTab(targetId)
                  }
                }(gid),
              }, grouped[gid].name)
            }).concat([
              h('button', {
                key: '__all__',
                type: 'button',
                role: 'tab',
                'aria-selected': query.trim() === '' && activeTab === '__all__',
                className: 'ca-menuTab',
                'data-active': query.trim() === '' && activeTab === '__all__' ? 'true' : 'false',
                onClick: function () {
                  setQuery('')
                  setSelectedTab('__all__')
                },
              }, t.allProviders),
            ])),
            h('button', {
              key: '__tabs_next__',
              type: 'button',
              className: 'ca-scrollBtn',
              'aria-label': 'Scroll right',
              onClick: function (event) { stepScroll(event, 120) },
            }, '›')))
        }

        var listItems = []
        function pushCatalogStatus(key, message, hint) {
          listItems.push(h('div', { key: '__status_' + key, className: 'ca-menuItemProvider ca-catalogStatus', style: { padding: '6px 10px' } }, message))
          if (hint !== '') listItems.push(h('div', { key: '__hint_' + key, className: 'ca-hint ca-catalogHelp' }, hint))
          if (typeof onRetry === 'function') {
            listItems.push(h('button', {
              key: '__retry_' + key,
              type: 'button',
              className: 'ca-btn ca-btnPrimary ca-catalogRetry',
              'data-action': 'catalog-retry',
              onClick: onRetry,
            }, t.catalogRetry))
          }
        }
        if (catalog.status === 'loading' || (!remoteReady && catalog.status === 'idle')) {
          listItems.push(h('div', { key: '__loading__', className: 'ca-menuItemProvider', style: { padding: '6px 10px' } }, t.loading))
        } else if (catalog.status === 'error' && catalog.error === 'no_remote') {
          pushCatalogStatus('not_ready', t.menuNotReady || t.menuEmpty, t.catalogNotReadyHint || '')
        } else if (catalog.status === 'error') {
          pushCatalogStatus('failed', t.menuFailed, t.catalogFailedHint || '')
        } else if (catalog.status === 'ready' && models.length === 0) {
          pushCatalogStatus('empty', t.menuEmpty, t.catalogEmptyHint || '')
        } else {
          var needle = query.trim().toLowerCase()
          var visibleGroups = needle !== '' || activeTab === '__all__'
            ? groupOrder
            : (Object.prototype.hasOwnProperty.call(grouped, activeTab) ? [activeTab] : groupOrder)
          var showGroupHeader = visibleGroups.length > 1
          var renderedCount = 0
          for (var g = 0; g < visibleGroups.length; g += 1) {
            var gid = visibleGroups[g]
            var bucket = grouped[gid]
            var filtered = []
            for (var idx = 0; idx < bucket.items.length; idx += 1) {
              var candidate = bucket.items[idx]
              if (needle !== '') {
                var haystack = (candidate.name + ' ' + candidate.id + ' ' + candidate.providerName + ' ' + candidate.provider).toLowerCase()
                if (haystack.indexOf(needle) === -1) continue
              }
              filtered.push(candidate)
            }
            if (filtered.length === 0) continue
            if (showGroupHeader) {
              listItems.push(h('div', { key: '__grp_' + gid, className: 'ca-menuGroupLabel' }, bucket.name))
            }
            for (var fi = 0; fi < filtered.length; fi += 1) {
              var entry = filtered[fi]
              var selected = isSelected(entry)
              var warnSame = warnModelKey !== '' && normalizeKey(entry.provider, entry.id) === warnModelKey
              renderedCount += 1
              listItems.push(h('button', {
                key: entry.provider + '/' + entry.id,
                type: 'button',
                className: 'ca-menuItem',
                'data-selected': selected ? 'true' : 'false',
                onClick: function (target) { return function () { onSelect(target) } }(entry),
              },
              h('span', { className: 'ca-menuItemName' }, entry.name),
              warnSame ? h('span', { className: 'ca-menuWarnTag' }, t.sameModelOptionTag) : null,
              selected
                ? h('span', { className: 'ca-menuCheck', 'aria-hidden': 'true' },
                  h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' },
                    h('path', { d: 'M2.5 8.5l3.5 3.5 7-8' })))
                : null))
            }
          }
          if (renderedCount === 0 && models.length > 0) {
            listItems.push(h('div', { key: '__search_empty__', className: 'ca-menuItemProvider', style: { padding: '6px 10px' } }, t.searchEmpty))
          }
        }

        return { sticky: sticky, listItems: listItems }
      }

      function renderEffortStrip(t, effortChoices, effort, disabled, onPick) {
        return h('div', { key: '__effort_wrap__', className: 'ca-hStrip' },
          h('span', { key: '__label__', className: 'ca-menuEffortLabel' }, t.effort + ':'),
          h('button', {
            key: '__effort_prev__',
            type: 'button',
            className: 'ca-scrollBtn',
            'aria-label': 'Scroll left',
            onClick: function (event) { stepScroll(event, -100) },
          }, '‹'),
          h('div', {
            key: '__effort__',
            className: 'ca-menuEffortBar',
            role: 'group',
            'aria-label': t.effort,
            ref: attachHScroll,
          },
          effortChoices.map(function (level) {
            var active = effort === level.id
            return h('button', {
              key: level.id || '__default__',
              type: 'button',
              className: 'ca-menuEffortPill',
              'data-selected': active ? 'true' : 'false',
              disabled: disabled,
              onClick: function () { onPick(level.id) },
            }, level.name)
          })),
          h('button', {
            key: '__effort_next__',
            type: 'button',
            className: 'ca-scrollBtn',
            'aria-label': 'Scroll right',
            onClick: function (event) { stepScroll(event, 100) },
          }, '›'))
      }

      return {
        renderCatalogBrowser: renderCatalogBrowser,
        renderEffortStrip: renderEffortStrip,
      }
    }

    // ---- client-src/settings-section.js ----
    // consult-advisor 设置页「顾问」小节（由 scripts/build-client.mjs 拼入 client.js）。

    function explainStatStatus(t, value) {
      var labels = {
        ok: t.statsStatusOk,
        failed: t.statsStatusFailed,
        unavailable: t.statsStatusUnavailable,
        invalid_output: t.statsStatusInvalidOutput,
        blocked_content: t.statsStatusBlocked,
        timeout: t.statsStatusTimeout,
        cancelled: t.statsStatusCancelled,
        truncated: t.statsStatusTruncated,
        not_applicable: t.statsStatusNotApplicable,
        handoff_failed: t.statsStatusHandoffFailed,
        stale: t.statsStatusStale,
        provider_error: t.statsStatusProviderError,
        superseded: t.statsStatusSuperseded,
      }
      return labels[value] || value || '—'
    }

    function explainStatVerdict(t, value) {
      var labels = {
        issues_found: t.statsVerdictIssues,
        advice: t.statsVerdictAdvice,
        partial: t.statsVerdictPartial,
        no_concerns: t.statsVerdictNoConcerns,
        insufficient_evidence: t.statsVerdictInsufficient,
        gated: t.statsVerdictGated,
      }
      return labels[value] || value || ''
    }

    function explainStatChannel(t, value) {
      var labels = {
        tool: t.channelTool,
        proactive: t.channelProactive,
        finalReview: t.channelFinalReview,
        audit: t.channelAudit,
      }
      return labels[value] || value || ''
    }

    function createAdvisorSection(deps) {
      var h = deps.h
      var useState = deps.useState
      var useEffect = deps.useEffect
      var useLang = deps.useLang
      var useForm = deps.useForm
      var useRemoteReady = deps.useRemoteReady
      var getForm = deps.getForm
      var loadCatalog = deps.loadCatalog
      var valueOf = deps.valueOf
      var mutateOps = deps.mutateOps
      var renderCatalogBrowser = deps.renderCatalogBrowser
      var renderEffortStrip = deps.renderEffortStrip
      var fetchStats = deps.fetchStats

      function renderStatsBody(t, statsState) {
        if (statsState.status === 'idle') return null
        if (statsState.status === 'loading') {
          return h('div', { className: 'ca-probeResult ca-probePending', role: 'status', 'data-stats-status': 'loading' }, t.statsLoading)
        }
        if (statsState.status === 'unavailable') {
          return h('div', { className: 'ca-probeResult ca-probePending', role: 'status', 'data-stats-status': 'unavailable' }, t.statsUnavailable)
        }
        var g = statsState.data
        var activities = g && Array.isArray(g.activeRequests) ? g.activeRequests : []
        var activityRows = activities.map(function (item) {
          var activityLabel = item.activity === 'quiet' ? t.statsActivityQuiet : t.statsActivityActive
          var phaseLabel = item.phase === 'thinking' ? t.statsActivityThinking
            : item.phase === 'output' ? t.statsActivityOutput
              : item.phase === 'closing' ? t.statsActivityClosing : t.statsActivityConnecting
          var timeoutLabel = item.timeoutClass === 'timed_out_active' ? t.statsActivityTimeoutActive
            : item.timeoutClass === 'timed_out_unobserved' ? t.statsActivityTimeoutUnobserved : ''
          return h('div', { className: 'ca-activityRow', key: item.requestId, 'data-activity': item.activity || 'active' },
            h('span', { className: 'ca-activityPhase' }, phaseLabel),
            h('span', { className: 'ca-activityState' }, activityLabel),
            h('span', { className: 'ca-activityMeta' }, explainStatChannel(t, item.channel) + ' · ' + item.route + ' · ' + formatDurationMs(item.elapsedMs || 0)),
            timeoutLabel ? h('span', { className: 'ca-activityTimeout' }, timeoutLabel) : null)
        })
        var budgetExceeded = Boolean(g && g.budget && g.budget.exceeded === true)
        var budgetScope = budgetExceeded
          ? (g.budget.dayTripped || g.budget.scope === 'day' ? t.statsBudgetDay : t.statsBudgetSession)
          : ''
        var budgetBanner = budgetExceeded
          ? h('div', {
            className: 'ca-probeResult ca-probeFail',
            role: 'status',
            'data-budget-exceeded': 'true',
          }, t.statsBudgetStopped + (budgetScope !== '' ? ' · ' + budgetScope : ''))
          : null
        var activityPanel = activities.length > 0
          ? h('div', { className: 'ca-activityPanel', 'data-activity-count': String(activities.length) },
            h('div', { className: 'ca-popSectionHead' }, t.statsActivityTitle),
            activityRows)
          : null
        if (!g || typeof g.totalCalls !== 'number' || g.totalCalls <= 0) {
          return h('div', { 'data-stats-status': 'empty' },
            budgetBanner,
            activityPanel,
            h('div', { className: 'ca-hint', role: 'status' }, t.statsEmpty))
        }
        var avgMs = g.totalCalls > 0 ? (g.totalDurationMs / g.totalCalls) : 0
        var callSubParts = [
          (g.okCalls || 0) + ' ' + t.statsOkLabel,
          (g.failedCalls || 0) + ' ' + t.statsFailLabel,
        ]
        if (g.proactiveCalls > 0) callSubParts.push(g.proactiveCalls + ' ' + t.statsProactiveLabel)
        if (g.sessionCount > 0) callSubParts.push(g.sessionCount + ' ' + t.statsSessionsLabel)
        var tokenValue = g.hasUsage ? (String(g.inputTokens || 0) + ' / ' + String(g.outputTokens || 0)) : '—'
        var tokenSubParts = []
        if (g.hasUsage) tokenSubParts.push(t.statsTokensValue)
        if (g.hasUsage && typeof g.totalTokens === 'number') tokenSubParts.push(t.statsTotal.replace('{total}', String(g.totalTokens)))
        if (typeof g.usageUnknownCalls === 'number' && g.usageUnknownCalls > 0) {
          tokenSubParts.push(String(g.usageUnknownCalls) + ' ' + t.statsUnknownUsageLabel)
        }
        var tokenSub = tokenSubParts.join(' · ')
        var lastParts = [g.lastStatus ? explainStatStatus(t, g.lastStatus) : '—']
        if (g.lastVerdict) lastParts.push(explainStatVerdict(t, g.lastVerdict))
        var lastSubParts = []
        if (g.lastRoute) lastSubParts.push(g.lastRoute)
        if (typeof g.lastDurationMs === 'number') lastSubParts.push(formatDurationMs(g.lastDurationMs))

        // 主模型侧（按 token 计费）与顾问侧（订阅配额）单位不同，分开显示。
        var mainValue = g.hasMainUsage ? String(g.mainTotalTokens || 0) : '—'
        var mainSubParts = []
        if (g.hasMainUsage) {
          mainSubParts.push(t.statsUsageIn.replace('{n}', String(g.mainBilledInputTokens || 0)))
          mainSubParts.push(t.statsUsageOut.replace('{n}', String(g.mainOutputTokens || 0)))
          if ((g.mainCacheReadTokens || 0) > 0) mainSubParts.push(t.statsUsageCache.replace('{n}', String(g.mainCacheReadTokens)))
        }

        var finalCalls = g.finalReviewCalls || 0
        var finalSubParts = []
        if (finalCalls > 0) {
          finalSubParts.push((g.finalReviewAdvices || 0) + ' ' + t.statsFinalAdviceLabel)
          if ((g.finalReviewNoConcerns || 0) > 0) finalSubParts.push(g.finalReviewNoConcerns + ' ' + t.statsFinalSilentLabel)
        }

        return h('div', { 'data-stats-status': 'ready' },
          budgetBanner,
          activityPanel,
          h('div', { className: 'ca-statsGrid' },
            h('div', { className: 'ca-statTile' },
              h('div', { className: 'ca-statLabel' }, t.statsCalls),
              h('div', { className: 'ca-statValue' }, String(g.totalCalls)),
              h('div', { className: 'ca-statSub' }, callSubParts.join(' · '))),
            h('div', { className: 'ca-statTile' },
              h('div', { className: 'ca-statLabel' }, t.statsAvgLatency),
              h('div', { className: 'ca-statValue' }, formatDurationMs(avgMs)),
              h('div', { className: 'ca-statSub' }, formatDurationMs(g.totalDurationMs || 0))),
            h('div', { className: 'ca-statTile' },
              h('div', { className: 'ca-statLabel' }, t.statsTokens),
              h('div', { className: 'ca-statValue' }, tokenValue),
              tokenSub ? h('div', { className: 'ca-statSub' }, tokenSub) : null),
            h('div', { className: 'ca-statTile' },
              h('div', { className: 'ca-statLabel' }, t.statsMainTokens),
              h('div', { className: 'ca-statValue' }, mainValue),
              mainSubParts.length > 0 ? h('div', { className: 'ca-statSub' }, mainSubParts.join(' · ')) : null),
            h('div', { className: 'ca-statTile' },
              h('div', { className: 'ca-statLabel' }, t.statsFinalReview),
              h('div', { className: 'ca-statValue' }, String(finalCalls)),
              finalSubParts.length > 0 ? h('div', { className: 'ca-statSub' }, finalSubParts.join(' · ')) : null),
            h('div', { className: 'ca-statTile' },
              h('div', { className: 'ca-statLabel' }, t.statsLast),
              h('div', { className: 'ca-statValue' }, lastParts.join(' · ')),
              lastSubParts.length > 0 ? h('div', { className: 'ca-statSub' }, lastSubParts.join(' · ')) : null)))
      }

      return function AdvisorSection() {
        var t = useLang()
        var snapshot = useForm()
        var remoteReady = useRemoteReady()
        var value = valueOf(snapshot)
        var writable = snapshot === undefined || snapshot === null || snapshot.writable !== false
        var form = getForm()
        var enabled = value.enabled === true
        var resolvedRoute = resolveAdvisorRoute(value)
        var provider = resolvedRoute.provider
        var model = resolvedRoute.model
        var rawRouteField = typeof value.route === 'string' ? value.route.trim() : ''
        var routeConflict = false
        if (rawRouteField !== '' && provider !== '' && model !== '') {
          var conflictSlash = rawRouteField.indexOf('/')
          var conflictProvider = conflictSlash > 0 ? rawRouteField.slice(0, conflictSlash).trim() : ''
          var conflictModel = conflictSlash > 0 && conflictSlash < rawRouteField.length - 1 ? rawRouteField.slice(conflictSlash + 1).trim() : ''
          routeConflict = conflictProvider !== provider || conflictModel !== model
        }
        var effort = typeof value.reasoningEffort === 'string' ? value.reasoningEffort : ''
        var strategy = value.strategy === 'breakthrough' || value.strategy === 'proactive' ? value.strategy : 'minimax'
        var reviewEverySteps = typeof value.reviewEverySteps === 'number' && Number.isFinite(value.reviewEverySteps) && value.reviewEverySteps >= 1
          ? Math.min(100, Math.round(value.reviewEverySteps))
          : 10
        var scopeMode = value.scope === 'selected' ? 'selected' : 'all'
        var finalReview = value.finalReview !== false
        var mainModels = normalizeStringList(value.mainModels)
        var decisionLogEnabled = value.decisionLogEnabled !== false
        var budgetSession = normalizeBudgetLimit(value.budgetMaxCallsPerSession)
        var budgetDay = normalizeBudgetLimit(value.budgetMaxCallsPerDay)
        var budgetTokensSession = normalizeBudgetLimit(value.budgetMaxTokensPerSession)
        var budgetTokensDay = normalizeBudgetLimit(value.budgetMaxTokensPerDay)
        var fallbackRoute = typeof value.fallbackRoute === 'string' ? value.fallbackRoute.trim() : ''
        var modelContextWindow = normalizeBudgetLimit(value.modelContextWindow)
        var contextStrategy = value.contextStrategy === 'economy' || value.contextStrategy === 'complete' ? value.contextStrategy : 'smart'
        // 隐私档位：'full' 完整转发；'summary' 只发对话文字（工具结果与图片都不出本机）。
        var privacyTier = value.privacyTier === 'summary' ? 'summary' : 'full'
        var confirmBeforeSend = value.confirmBeforeSend !== false
        var redactBeforeSend = value.redactBeforeSend !== false
        var secretPolicy = value.secretPolicy === 'block' ? 'block' : 'mask'
        var outboundImagesEnabled = value.outboundImagesEnabled !== false
        var maxOutboundImages = normalizeBudgetLimit(value.maxOutboundImages)
        var maxOutboundImageBytes = normalizeImageBytes(value.maxOutboundImageBytes)
        // 摘要档根本不外发图片（图片挂在用户/助手消息上），所以这里的三个控件无效。
        var imagesMoot = privacyTier === 'summary'
        var catalogState = useState({ status: 'loading', groups: [], error: undefined })
        var catalog = catalogState[0]
        var setCatalog = catalogState[1]
        var catalogReloadState = useState(0)
        var catalogReloadKey = catalogReloadState[0]
        var setCatalogReloadKey = catalogReloadState[1]
        var busyState = useState(false)
        var busy = busyState[0]
        var setBusy = busyState[1]
        var failState = useState(false)
        var failed = failState[0]
        var setFailed = failState[1]

        // 顾问模型选择器展开/搜索/Tab 状态
        var pickerOpenState = useState(false)
        var pickerOpen = pickerOpenState[0]
        var setPickerOpen = pickerOpenState[1]
        var queryState = useState('')
        var query = queryState[0]
        var setQuery = queryState[1]
        var tabState = useState(null)
        var selectedTab = tabState[0]
        var setSelectedTab = tabState[1]

        // 主模型多选器展开/搜索/Tab 状态
        var mainPickerOpenState = useState(false)
        var mainPickerOpen = mainPickerOpenState[0]
        var setMainPickerOpen = mainPickerOpenState[1]
        var mainQueryState = useState('')
        var mainQuery = mainQueryState[0]
        var setMainQuery = mainQueryState[1]
        var mainTabState = useState(null)
        var mainSelectedTab = mainTabState[0]
        var setMainSelectedTab = mainTabState[1]

        // 测活状态
        var probeState = useState({ status: 'idle', message: '', code: '' })
        var probe = probeState[0]
        var setProbe = probeState[1]

        // 本次运行统计状态（按需加载/刷新，避免额外后台请求）
        var statsStateHook = useState({ status: 'idle', data: null })
        var statsState = statsStateHook[0]
        var setStatsState = statsStateHook[1]

        // 显式独立复核（audit）只读可见性：只读表单/统计快照，不登记、不改变登记逻辑。
        var auditPolicy = value.auditPolicy === 'off' ? 'off' : 'explicit'
        var auditFamilyPolicy = value.auditFamilyPolicy === 'require_verified_different' ? 'require_verified_different' : 'prefer_different'
        var auditPolicyDisplay = auditPolicy === 'off' ? t.auditPolicyOff : t.auditPolicyExplicit
        var auditFamilyDisplay = auditFamilyPolicy === 'require_verified_different' ? t.auditFamilyVerified : t.auditFamilyPrefer
        var auditRouteValue = (provider !== '' && model !== '') ? (provider + '/' + model) : t.auditEntryReasonNoRoute
        var auditEntryState = t.auditEntryAvailable
        var auditEntryReason = ''
        if (!enabled) {
          auditEntryState = t.auditEntryUnavailable
          auditEntryReason = t.auditEntryReasonAdvisorOff
        } else if (auditPolicy === 'off') {
          auditEntryState = t.auditEntryUnavailable
          auditEntryReason = t.auditEntryReasonPolicyOff
        } else if (provider === '' || model === '') {
          auditEntryState = t.auditEntryUnavailable
          auditEntryReason = t.auditEntryReasonNoRoute
        } else if (auditFamilyPolicy === 'require_verified_different') {
          auditEntryState = t.auditEntryBlocked
        }
        var auditEntryRegistration = t.auditEntryRegLoading
        if (statsState.status === 'ready' && statsState.data && typeof statsState.data === 'object') {
          var auditReg = statsState.data.auditRegistration
          if (auditReg && typeof auditReg === 'object' && typeof auditReg.active === 'number') {
            auditEntryRegistration = auditReg.active > 0
              ? t.auditEntryRegActive
                .replace('{active}', String(auditReg.active || 0))
                .replace('{pending}', String(auditReg.pending || 0))
                .replace('{armed}', String(auditReg.armed || 0))
                .replace('{inFlight}', String(auditReg.inFlight || 0))
                .replace('{delivered}', String(auditReg.delivered || 0))
              : t.auditEntryRegNone
          } else {
            auditEntryRegistration = t.auditEntryRegUnavailable
          }
        } else if (statsState.status === 'unavailable') {
          auditEntryRegistration = t.auditEntryRegUnavailable
        }
        var auditEntryLine = t.auditEntryLine
          .replace('{state}', auditEntryState)
          .replace('{reason}', auditEntryReason !== '' ? '（' + auditEntryReason + '）' : '')
          .replace('{policy}', auditPolicyDisplay)
          .replace('{route}', auditRouteValue)
          .replace('{lineage}', auditFamilyDisplay)
          .replace('{usage}', t.auditEntryUsage)
          .replace('{registration}', auditEntryRegistration)

        useEffect(function () {
          if (!remoteReady || statsState.status !== 'ready' || !statsState.data || !Array.isArray(statsState.data.activeRequests) || statsState.data.activeRequests.length === 0) return
          var live = true
          if (typeof setInterval !== 'function') return
          var timer = setInterval(function () {
            fetchStats().then(function (result) {
              if (!live || !result || result.ok !== true || !result.global || typeof result.global !== 'object') return
              setStatsState({ status: 'ready', data: result.global })
            }).catch(function () {
              // 轮询瞬态失败静默忽略，不产生未捕获 Promise 拒绝。
            })
          }, 1000)
          return function () { live = false; if (typeof clearInterval === 'function') clearInterval(timer) }
        }, [remoteReady, statsState.status, statsState.data && statsState.data.activeRequests ? statsState.data.activeRequests.length : 0])

        // 触发可见性：打开设置页即自动读取一次近 N 回合提醒计数（不轮询；主动请求仅在活跃时进行）。
        useEffect(function () {
          if (!remoteReady || statsState.status !== 'idle') return
          var live = true
          setStatsState({ status: 'loading', data: null })
          fetchStats().then(function (result) {
            if (!live) return
            if (result && result.ok === true && result.global && typeof result.global === 'object') {
              setStatsState({ status: 'ready', data: result.global })
              return
            }
            setStatsState({ status: 'unavailable', data: null })
          }).catch(function () {
            if (!live) return
            setStatsState({ status: 'unavailable', data: null })
          })
          return function () { live = false }
        }, [remoteReady])

        var retryCatalog = function () {
          setCatalog(function (prev) {
            return { status: 'loading', groups: prev && Array.isArray(prev.groups) ? prev.groups : [], error: undefined }
          })
          setCatalogReloadKey(catalogReloadKey + 1)
        }

        useEffect(function () {
          if (!remoteReady) return
          var live = true
          setCatalog(function (prev) {
            return prev.status === 'ready' && prev.groups.length > 0
              ? prev
              : { status: 'loading', groups: prev.groups, error: undefined }
          })
          loadCatalog().then(function (next) {
            if (!live) return
            setCatalog({
              status: next.error !== undefined ? 'error' : 'ready',
              groups: next.groups,
              error: next.error,
            })
          })
          return function () { live = false }
        }, [remoteReady, catalogReloadKey])

        var models = flattenCatalog(catalog.groups)
        var hasModel = provider !== '' && model !== ''
        var labelInfo = hasModel ? findModelLabel(models, provider, model) : { providerName: '', name: '' }
        var currentDisplay = hasModel ? (labelInfo.providerName + ' · ' + labelInfo.name) : t.menuNone
        var effortChoices = effortsFor(models, provider, model, effort, t.effortDefault)

        var unavailable = snapshot !== undefined && snapshot !== null && snapshot.status === 'unavailable'
        var disabled = !writable || unavailable || busy || snapshot === undefined || snapshot === null || snapshot.status === 'loading'

        var runOps = function (ops) {
          setFailed(false)
          setBusy(true)
          return mutateOps(form, ops).then(function (ok) {
            setBusy(false)
            if (!ok) setFailed(true)
            return ok
          })
        }

        var onToggle = function () {
          // 关闭时保留上次选择的模型；首次未选模型时点开，顺手展开模型选择器。
          if (!enabled && !hasModel) {
            setPickerOpen(true)
            return
          }
          runOps([{ op: 'set', path: ['enabled'], value: !enabled }])
        }

        var onSelectAdvisorModel = function (entry) {
          var ops = [
            { op: 'set', path: ['provider'], value: entry.provider },
            { op: 'set', path: ['model'], value: entry.id },
            { op: 'set', path: ['route'], value: entry.provider + '/' + entry.id },
          ]
          // 仅保留「未选模型时首次选模型自动启用」；全局已关闭且已有模型时，更换模型不得顺带重开全局。
          if (enabled || !hasModel) ops.push({ op: 'set', path: ['enabled'], value: true })
          if (effort !== '' && entry.reasoning !== null && typeof entry.reasoning === 'object' && Array.isArray(entry.reasoning.efforts)) {
            var supported = entry.reasoning.efforts.some(function (lvl) { return lvl && lvl.id === effort })
            if (!supported) ops.push({ op: 'set', path: ['reasoningEffort'], value: '' })
          }
          setProbe({ status: 'idle', message: '', code: '' })
          setPickerOpen(false)
          setQuery('')
          runOps(ops)
        }

        var onClearModel = function () {
          setProbe({ status: 'idle', message: '', code: '' })
          runOps([
            { op: 'set', path: ['provider'], value: '' },
            { op: 'set', path: ['model'], value: '' },
            { op: 'set', path: ['route'], value: '' },
            { op: 'set', path: ['reasoningEffort'], value: '' },
            { op: 'set', path: ['enabled'], value: false },
          ])
        }

        var onPickEffort = function (nextEffort) {
          setProbe({ status: 'idle', message: '', code: '' })
          runOps([{ op: 'set', path: ['reasoningEffort'], value: nextEffort }])
        }

        var onTestAdvisor = function () {
          if (!hasModel || probe.status === 'pending') return
          setProbe({ status: 'pending', message: t.testingBtn, code: '' })
          postProbe({
            provider: provider,
            model: model,
            reasoningEffort: effort,
          }).then(function (result) {
            if (result && result.ok === true) {
              var sec = typeof result.durationMs === 'number'
                ? (result.durationMs >= 1000 ? (result.durationMs / 1000).toFixed(1) + 's' : result.durationMs + 'ms')
                : ''
              var parts = [t.testOk]
              if (sec !== '') parts.push(sec)
              if (result.replyPreview) parts.push('"' + result.replyPreview + '"')
              setProbe({ status: 'ok', message: parts.join(' · '), code: '' })
              return
            }
            if (result && result.status === 'no_endpoint') {
              setProbe({ status: 'fail', message: t.testNoEndpoint, code: 'no_endpoint' })
              return
            }
            var errCode = result && typeof result.code === 'string' ? result.code : ''
            var detail = [result && result.reason, errCode, result && result.httpStatus].filter(Boolean).join(' / ')
            var errSec = result && typeof result.durationMs === 'number' && result.durationMs > 0
              ? ' · ' + result.durationMs + 'ms'
              : ''
            setProbe({ status: 'fail', message: t.testFail + errSec + (detail ? ' · ' + detail : ''), code: errCode })
          })
        }

        var onRefreshStats = function () {
          if (statsState.status === 'loading') return
          setStatsState({ status: 'loading', data: statsState.data })
          fetchStats().then(function (result) {
            if (result && result.ok === true && result.global && typeof result.global === 'object') {
              setStatsState({ status: 'ready', data: result.global })
              return
            }
            setStatsState({ status: 'unavailable', data: null })
          }).catch(function () {
            setStatsState({ status: 'unavailable', data: null })
          })
        }

        var onPickStrategy = function (nextStrategy) {
          if (nextStrategy === strategy) return
          runOps([{ op: 'set', path: ['strategy'], value: nextStrategy }])
        }

        var onPickSteps = function (rawSteps) {
          var n = Math.round(Number(rawSteps))
          if (!Number.isFinite(n) || n < 1) return
          var clamped = Math.max(1, Math.min(100, n))
          if (clamped === reviewEverySteps) return
          runOps([{ op: 'set', path: ['reviewEverySteps'], value: clamped }])
        }

        var onPickScope = function (nextScope) {
          if (nextScope === scopeMode) return
          if (nextScope === 'selected' && mainModels.length === 0) setMainPickerOpen(true)
          runOps([{ op: 'set', path: ['scope'], value: nextScope }])
        }

        var onToggleFinalReview = function () {
          runOps([{ op: 'set', path: ['finalReview'], value: !finalReview }])
        }

        var onToggleDecisionLog = function () {
          runOps([{ op: 'set', path: ['decisionLogEnabled'], value: !decisionLogEnabled }])
        }

        var onPickPrivacyTier = function (nextTier) {
          if (nextTier !== 'full' && nextTier !== 'summary') return
          if (nextTier === privacyTier) return
          runOps([{ op: 'set', path: ['privacyTier'], value: nextTier }])
        }

        var onToggleConfirmBeforeSend = function () {
          runOps([{ op: 'set', path: ['confirmBeforeSend'], value: !confirmBeforeSend }])
        }

        var onToggleRedact = function () {
          runOps([{ op: 'set', path: ['redactBeforeSend'], value: !redactBeforeSend }])
        }

        var onPickSecretPolicy = function (nextPolicy) {
          if (nextPolicy !== 'mask' && nextPolicy !== 'block') return
          if (nextPolicy === secretPolicy) return
          runOps([{ op: 'set', path: ['secretPolicy'], value: nextPolicy }])
        }

        var onToggleOutboundImages = function () {
          runOps([{ op: 'set', path: ['outboundImagesEnabled'], value: !outboundImagesEnabled }])
        }

        var onPickMaxImages = function (raw) {
          var n = Math.round(Number(raw))
          if (!Number.isFinite(n) || n < 0) return
          if (n === maxOutboundImages) return
          runOps([{ op: 'set', path: ['maxOutboundImages'], value: n }])
        }

        var onPickMaxImageBytes = function (raw) {
          var n = Math.round(Number(raw))
          if (!Number.isFinite(n) || n <= 0) return
          if (n === maxOutboundImageBytes) return
          runOps([{ op: 'set', path: ['maxOutboundImageBytes'], value: n }])
        }

        var onPickBudget = function (path, raw) {
          var n = Math.round(Number(raw))
          if (!Number.isFinite(n) || n < 0) n = 0
          var current = path === 'budgetMaxCallsPerSession' ? budgetSession
            : path === 'budgetMaxCallsPerDay' ? budgetDay
              : path === 'budgetMaxTokensPerSession' ? budgetTokensSession : budgetTokensDay
          if (n === current) return
          runOps([{ op: 'set', path: [path], value: n }])
        }

        var onPickContextStrategy = function (nextStrategy) {
          if (nextStrategy !== 'economy' && nextStrategy !== 'smart' && nextStrategy !== 'complete') return
          if (nextStrategy === contextStrategy) return
          runOps([{ op: 'set', path: ['contextStrategy'], value: nextStrategy }])
        }

        var onPickModelContextWindow = function (raw) {
          var n = Math.round(Number(raw))
          if (!Number.isFinite(n) || n < 0) n = 0
          if (n === modelContextWindow) return
          runOps([{ op: 'set', path: ['modelContextWindow'], value: n }])
        }

        var onPickFallbackRoute = function (raw) {
          var next = typeof raw === 'string' ? raw.trim() : ''
          if (next === fallbackRoute) return
          runOps([{ op: 'set', path: ['fallbackRoute'], value: next }])
        }

        var onPickAuditPolicy = function (nextPolicy) {
          if (nextPolicy !== 'explicit' && nextPolicy !== 'off') return
          if (nextPolicy === auditPolicy) return
          runOps([{ op: 'set', path: ['auditPolicy'], value: nextPolicy }])
        }

        var onPickAuditFamilyPolicy = function (nextPolicy) {
          if (nextPolicy !== 'prefer_different' && nextPolicy !== 'require_verified_different') return
          if (nextPolicy === auditFamilyPolicy) return
          runOps([{ op: 'set', path: ['auditFamilyPolicy'], value: nextPolicy }])
        }

        var onToggleMainModel = function (entry) {
          var key = normalizeKey(entry.provider, entry.id)
          if (key === '') return
          var exists = mainModels.indexOf(key) !== -1
          var nextList = exists
            ? mainModels.filter(function (item) { return item !== key })
            : mainModels.concat([key])
          runOps([{ op: 'set', path: ['mainModels'], value: nextList }])
        }

        var onRemoveMainModel = function (key) {
          var nextList = mainModels.filter(function (item) { return item !== key })
          runOps([{ op: 'set', path: ['mainModels'], value: nextList }])
        }

        var advisorPickerNode = null
        if (pickerOpen) {
          var built = renderCatalogBrowser({
            t: t,
            models: models,
            catalog: catalog,
            remoteReady: remoteReady,
            query: query,
            setQuery: setQuery,
            selectedTab: selectedTab,
            setSelectedTab: setSelectedTab,
            defaultProvider: provider,
            searchPlaceholder: t.searchPlaceholder,
            alwaysShowSearch: true,
            isSelected: function (entry) { return entry.provider === provider && entry.id === model },
            onSelect: onSelectAdvisorModel,
            onEscapeClose: function () { setPickerOpen(false) },
            onRetry: retryCatalog,
          })
          advisorPickerNode = h('div', { className: 'ca-inlinePicker', 'data-picker': 'advisor' },
            built.sticky.length > 0 ? h('div', { className: 'ca-menuSticky' }, built.sticky) : null,
            h('div', { className: 'ca-menuList' }, built.listItems))
        }

        var mainPickerNode = null
        if (scopeMode === 'selected' && mainPickerOpen) {
          var mainBuilt = renderCatalogBrowser({
            t: t,
            models: models,
            catalog: catalog,
            remoteReady: remoteReady,
            query: mainQuery,
            setQuery: setMainQuery,
            selectedTab: mainSelectedTab,
            setSelectedTab: setMainSelectedTab,
            defaultProvider: '',
            searchPlaceholder: t.mainModelsSearch,
            alwaysShowSearch: true,
            isSelected: function (entry) { return mainModels.indexOf(normalizeKey(entry.provider, entry.id)) !== -1 },
            onSelect: onToggleMainModel,
            onEscapeClose: function () { setMainPickerOpen(false) },
            onRetry: retryCatalog,
          })
          mainPickerNode = h('div', { className: 'ca-inlinePicker', 'data-picker': 'main-models' },
            mainBuilt.sticky.length > 0 ? h('div', { className: 'ca-menuSticky' }, mainBuilt.sticky) : null,
            h('div', { className: 'ca-menuList' }, mainBuilt.listItems))
        }

        var summaryTitle = !enabled && hasModel
          ? t.lastRemembered + currentDisplay + t.lastRememberedEnd
          : currentDisplay
        var summarySub = hasModel ? (provider + '/' + model) : t.modelHint

        var needsModelFirst = !enabled && !hasModel
        var heroState = needsModelFirst ? 'warn' : (!enabled ? 'off' : (hasModel ? 'on' : 'warn'))
        var heroTitle = enabled
          ? (hasModel ? (t.heroReadyPrefix + currentDisplay) : t.heroNoModel)
          : (hasModel ? (t.heroPausedPrefix + currentDisplay + t.heroPausedSuffix) : t.heroNeedModel)
        var heroHint = unavailable ? t.unavailable : (needsModelFirst ? t.enabledHintNeedModel : t.enabledHint)
        var sameAsAllowedMain = hasModel && scopeMode === 'selected'
          && mainModels.indexOf(normalizeKey(provider, model)) !== -1

        var probeNode = null
        if (probe.status !== 'idle') {
          var probeClass = probe.status === 'ok'
            ? 'ca-probeResult ca-probeOk'
            : (probe.status === 'fail' ? 'ca-probeResult ca-probeFail' : 'ca-probeResult ca-probePending')
          probeNode = h('div', { className: probeClass, role: 'status', 'data-probe-status': probe.status },
            probe.message,
            probe.code === 'AUX_DISABLED'
              ? h('div', { style: { marginTop: '4px', opacity: 0.9 } }, t.auxDisabledHint)
              : null)
        }

        var triggerSection = h('div', { className: 'ca-section', 'data-section': 'triggers' },
          h('div', { className: 'ca-title' }, t.triggersTitle),
          h('div', { className: 'ca-hint', 'data-trigger-combo': strategy + ':finalReview=' + (finalReview ? 'on' : 'off') },
            t.triggersStrategy + '：' + (strategy === 'breakthrough' ? t.strategyBreakthrough : (strategy === 'proactive' ? t.strategyProactive : t.strategyMinimax))
            + ' · ' + t.triggersFinalReview + '：' + (finalReview ? t.finalReviewOn : t.finalReviewOff)
            + ' · ' + t.triggersProactive + '：' + (strategy === 'proactive' ? t.triggersProactiveOn : t.triggersProactiveOff)
            + ' · ' + t.triggersStuckNudge + '：' + (strategy === 'breakthrough' ? t.triggersOn : t.triggersOff)),
          strategy === 'breakthrough' && !finalReview
            ? h('div', { className: 'ca-error', 'data-trigger-warning': 'no-fallback' }, t.triggerNoFallbackWarn)
            : null,
          routeConflict
            ? h('div', { className: 'ca-error', 'data-route-conflict': 'true' },
              t.routeConflictWarn.replace('{route}', rawRouteField).replace('{effective}', provider + '/' + model))
            : (hasModel ? h('div', { className: 'ca-hint', 'data-effective-route': 'true' }, t.effectiveRouteLabel.replace('{route}', provider + '/' + model)) : null),
          h('div', { className: 'ca-hint', 'data-audit-entry': 'true', 'data-audit-available': auditEntryState === t.auditEntryAvailable ? 'true' : 'false' }, auditEntryLine),
          h('div', { className: 'ca-hint', 'data-recent-turns': 'true' }, (function () {
            if (statsState.status === 'loading' || statsState.status === 'idle') return t.recentTurnsLoading
            var recent = statsState.status === 'ready' && statsState.data && typeof statsState.data === 'object' ? statsState.data.recentTurns : null
            if (!recent || typeof recent !== 'object') return t.recentTurnsUnavailable
            var windowN = typeof recent.windowSize === 'number' ? recent.windowSize : 20
            if (!(recent.turns > 0)) return t.recentTurnsEmpty
            return t.recentTurnsTitle.replace('{n}', String(windowN)) + '：'
              + t.recentTurnsLine
                .replace('{injected}', String(recent.nudgeInjected || 0))
                .replace('{followed}', String(recent.nudgeFollowed || 0))
                .replace('{succeeded}', String(recent.nudgeSucceeded || 0))
                .replace('{calls}', String(recent.calls || 0))
          })()),
          h('div', { className: 'ca-hint', 'data-recent-turns-terms': 'true' }, t.recentTurnsTerms))
        return h('div', { className: 'ca-card' },
          // 1. 状态总览卡 + 全局开关
          h('div', { className: 'ca-heroCard', 'data-state': heroState },
            h('div', { className: 'ca-heroLeft' },
              h('span', { className: 'ca-statusDot', 'data-state': heroState, 'aria-hidden': 'true' }),
              h('div', null,
                h('div', { className: 'ca-title' }, heroTitle),
                h('div', { className: 'ca-hint' }, heroHint),
                unavailable ? null : h('div', {
                  className: 'ca-enableNotice' + (confirmBeforeSend ? '' : ' ca-enableNoticeWarn'),
                  role: 'status',
                  'data-enable-send-mode': confirmBeforeSend ? 'confirm' : 'silent',
                }, confirmBeforeSend ? t.enableConfirmNotice : t.enableSilentNotice))),
            h('button', {
              type: 'button',
              className: 'ca-switch',
              role: 'switch',
              'aria-checked': enabled,
              'data-on': enabled ? 'true' : 'false',
              'aria-label': t.enabled,
              disabled: disabled,
              onClick: onToggle,
            }, h('span', { className: 'ca-knob' }))),

          // 2. 顾问模型 + 测活 + 推理强度
          h('div', { className: 'ca-section' },
            h('div', null,
              h('div', { className: 'ca-title' }, t.model),
              h('div', { className: 'ca-hint' }, t.modelHint)),
            h('div', { className: 'ca-modelSummary' },
              h('div', { className: 'ca-modelSummaryMain' },
                h('div', { className: 'ca-modelSummaryName' }, summaryTitle),
                h('div', { className: 'ca-modelSummarySub' }, summarySub)),
              h('div', { className: 'ca-btnRow' },
                h('button', {
                  type: 'button',
                  className: 'ca-btn ca-btnPrimary',
                  'data-action': 'pick-advisor',
                  disabled: disabled,
                  onClick: function () { setPickerOpen(!pickerOpen) },
                }, pickerOpen ? t.collapsePicker : (hasModel ? t.changeModel : t.pickModel)),
                h('button', {
                  type: 'button',
                  className: 'ca-btn',
                  'data-action': 'test-advisor',
                  disabled: !hasModel || probe.status === 'pending',
                  onClick: onTestAdvisor,
                }, probe.status === 'pending' ? t.testingBtn : t.testBtn),
                hasModel
                  ? h('button', {
                    type: 'button',
                    className: 'ca-btn',
                    'data-action': 'clear-advisor',
                    disabled: disabled,
                    onClick: onClearModel,
                  }, t.clearModel)
                  : null)),
            probeNode,
            sameAsAllowedMain
              ? h('div', { className: 'ca-warnBanner', role: 'alert', 'data-same-model-warning': 'true' }, t.sameModelListWarn)
              : null,
            hasModel && effortChoices.length > 1
              ? renderEffortStrip(t, effortChoices, effort, disabled || !enabled, onPickEffort)
              : null,
            advisorPickerNode),

          // 3. 协作模式三档切换（节点把关 / 疑难会诊 / 定时巡检）
          h('div', { className: 'ca-section' },
            h('div', null,
              h('div', { className: 'ca-title' }, t.strategy),
              h('div', { className: 'ca-hint' },
                strategy === 'proactive'
                  ? t.strategyProactiveHint
                  : (strategy === 'breakthrough' ? t.strategyBreakthroughHint : t.strategyMinimaxHint))),
            h('div', { className: 'ca-modeGrid', role: 'group', 'aria-label': t.strategy },
              h('button', {
                type: 'button',
                className: 'ca-modeCard',
                'data-strategy': 'minimax',
                'data-active': strategy === 'minimax' ? 'true' : 'false',
                disabled: disabled,
                onClick: function () { onPickStrategy('minimax') },
              },
              h('span', { className: 'ca-modeTitle' }, t.strategyMinimax),
              h('span', { className: 'ca-modeDesc' }, t.strategyMinimaxBrief)),
              h('button', {
                type: 'button',
                className: 'ca-modeCard',
                'data-strategy': 'breakthrough',
                'data-active': strategy === 'breakthrough' ? 'true' : 'false',
                disabled: disabled,
                onClick: function () { onPickStrategy('breakthrough') },
              },
              h('span', { className: 'ca-modeTitle' }, t.strategyBreakthrough),
              h('span', { className: 'ca-modeDesc' }, t.strategyBreakthroughBrief)),
              h('button', {
                type: 'button',
                className: 'ca-modeCard',
                'data-strategy': 'proactive',
                'data-active': strategy === 'proactive' ? 'true' : 'false',
                disabled: disabled,
                onClick: function () { onPickStrategy('proactive') },
              },
              h('span', { className: 'ca-modeTitle' }, t.strategyProactive),
              h('span', { className: 'ca-modeDesc' }, t.strategyProactiveBrief))),
            strategy === 'proactive'
              ? h('div', { className: 'ca-stepsRow', 'data-proactive-steps': 'true' },
                h('div', null,
                  h('div', { className: 'ca-title', style: { fontSize: '13px' } }, t.reviewEverySteps),
                  h('div', { className: 'ca-hint', style: { marginTop: '2px' } }, t.reviewEveryStepsHint)),
                h('div', { className: 'ca-btnRow' },
                  [5, 10, 15, 20].map(function (preset) {
                    return h('button', {
                      key: String(preset),
                      type: 'button',
                      className: 'ca-menuEffortPill',
                      'data-step-preset': String(preset),
                      'data-selected': reviewEverySteps === preset ? 'true' : 'false',
                      disabled: disabled,
                      onClick: function () { onPickSteps(preset) },
                    }, preset + ' ' + t.stepsUnit)
                  }),
                  h('span', { className: 'ca-stepsInputWrap' },
                    h('input', {
                      type: 'number',
                      min: 1,
                      max: 100,
                      className: 'ca-stepsInput',
                      'aria-label': t.reviewEverySteps,
                      value: reviewEverySteps,
                      disabled: disabled,
                      onChange: function (event) { onPickSteps(event.target.value) },
                    }),
                    h('span', { className: 'ca-hint', style: { marginTop: 0 } }, t.stepsUnit))))
              : null),

          // 3.5 交付前收尾审阅开关（上游 0.8.5 final review）
          h('div', { className: 'ca-section' },
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.finalReview),
                h('div', { className: 'ca-hint' }, t.finalReviewHint)),
              h('button', {
                type: 'button',
                className: 'ca-switch',
                role: 'switch',
                'aria-checked': finalReview,
                'data-on': finalReview ? 'true' : 'false',
                'data-final-review': finalReview ? 'true' : 'false',
                'aria-label': t.finalReview,
                disabled: disabled || !enabled,
                onClick: onToggleFinalReview,
              }, h('span', { className: 'ca-knob' })))),

          // 3.5.1 生效触发组合、路由冲突与近 N 回合提醒计数
          triggerSection,

          h('div', { className: 'ca-section', 'data-section': 'budget' },
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.budget),
                h('div', { className: 'ca-hint' }, t.budgetHint)),
              h('div', { className: 'ca-segGroup', role: 'group', 'aria-label': t.budget },
                h('span', { className: 'ca-hint', style: { marginTop: '0', marginRight: '4px' } }, t.budgetSession),
                h('input', {
                  type: 'number',
                  min: 0,
                  className: 'ca-stepsInput',
                  'aria-label': t.budgetSession,
                  'data-budget-field': 'session',
                  value: budgetSession === 0 ? '' : String(budgetSession),
                  placeholder: t.budgetUnlimited,
                  disabled: disabled,
                  onChange: function (event) { onPickBudget('budgetMaxCallsPerSession', event.target.value) },
                }),
                h('span', { className: 'ca-hint', style: { marginTop: '0', marginRight: '4px' } }, t.budgetDay),
                h('input', {
                  type: 'number',
                  min: 0,
                  className: 'ca-stepsInput',
                  'aria-label': t.budgetDay,
                  'data-budget-field': 'day',
                  value: budgetDay === 0 ? '' : String(budgetDay),
                  placeholder: t.budgetUnlimited,
                  disabled: disabled,
                  onChange: function (event) { onPickBudget('budgetMaxCallsPerDay', event.target.value) },
                }))),
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.decisionLog),
                h('div', { className: 'ca-hint' }, t.decisionLogHint)),
              h('button', {
                type: 'button',
                className: 'ca-switch',
                role: 'switch',
                'aria-checked': decisionLogEnabled,
                'data-on': decisionLogEnabled ? 'true' : 'false',
                'data-decision-log': decisionLogEnabled ? 'true' : 'false',
                'aria-label': t.decisionLog,
                disabled: disabled,
                onClick: onToggleDecisionLog,
              }, h('span', { className: 'ca-knob' })))),

          // 3.7 隐私：档位 / 脱敏与凭据 / 图片外发三道闸门
          h('div', { className: 'ca-section', 'data-section': 'privacy' },
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.privacyTier),
                h('div', { className: 'ca-hint' }, t.privacyTierHint)),
              h('div', { className: 'ca-segGroup', role: 'group', 'aria-label': t.privacyTier },
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-privacy-tier': 'full',
                  'data-active': privacyTier === 'full' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickPrivacyTier('full') },
                }, t.privacyTierFull),
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-privacy-tier': 'summary',
                  'data-active': privacyTier === 'summary' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickPrivacyTier('summary') },
                }, t.privacyTierSummary))),
            privacyTier === 'summary'
              ? h('div', { className: 'ca-hint', 'data-privacy-warning': 'true' }, t.privacyTierSummaryWarn)
              : null,
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.confirmBeforeSend),
                h('div', { className: 'ca-hint' }, t.confirmBeforeSendHint)),
              h('button', {
                type: 'button',
                className: 'ca-switch',
                role: 'switch',
                'aria-checked': confirmBeforeSend,
                'data-on': confirmBeforeSend ? 'true' : 'false',
                'data-confirm-before-send': confirmBeforeSend ? 'true' : 'false',
                'aria-label': t.confirmBeforeSend,
                disabled: disabled,
                onClick: onToggleConfirmBeforeSend,
              }, h('span', { className: 'ca-knob' }))),
            !confirmBeforeSend
              ? h('div', { className: 'ca-warnBanner', role: 'status', 'data-silent-send-status': 'true' }, t.silentSendStatus)
              : null,
            h('div', { className: 'ca-settingBlock', 'data-setting-group': 'redaction-secret-policy' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.redaction),
                h('div', { className: 'ca-hint' }, t.redactionHint)),
              h('div', { className: 'ca-settingSubgroup', 'data-setting-group': 'redaction' },
                h('div', null,
                  h('div', { className: 'ca-title', style: { fontSize: '13px' } }, t.redactBeforeSend),
                  h('div', { className: 'ca-hint' }, t.redactBeforeSendHint)),
                h('button', {
                  type: 'button',
                  className: 'ca-switch',
                  role: 'switch',
                  'aria-checked': redactBeforeSend,
                  'aria-label': t.redactBeforeSend,
                  'data-on': redactBeforeSend ? 'true' : 'false',
                  'data-redact': 'true',
                  disabled: disabled,
                  onClick: onToggleRedact,
                }, h('span', { className: 'ca-knob' }))),
              h('div', { className: 'ca-settingSubgroup', 'data-setting-group': 'secret-policy' },
                h('div', null,
                  h('div', { className: 'ca-title', style: { fontSize: '13px' } }, t.secretPolicy),
                  h('div', { className: 'ca-hint' }, t.secretPolicyHint)),
                h('div', { className: 'ca-segGroup', role: 'group', 'aria-label': t.secretPolicy },
                  h('button', {
                    type: 'button',
                    className: 'ca-segBtn',
                    'data-secret-policy': 'mask',
                    'data-active': secretPolicy === 'mask' ? 'true' : 'false',
                    disabled: disabled,
                    onClick: function () { onPickSecretPolicy('mask') },
                  }, t.secretPolicyMask),
                  h('button', {
                    type: 'button',
                    className: 'ca-segBtn',
                    'data-secret-policy': 'block',
                    'data-active': secretPolicy === 'block' ? 'true' : 'false',
                    disabled: disabled,
                    onClick: function () { onPickSecretPolicy('block') },
                  }, t.secretPolicyBlock)))),
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.outboundImages),
                h('div', { className: 'ca-hint' }, t.outboundImagesHint),
                imagesMoot ? h('div', { className: 'ca-hint', 'data-images-muted': 'true' }, t.outboundImagesMutedHint) : null),
              h('div', { className: 'ca-inlineSwitch' },
                h('span', {
                  className: 'ca-switchState',
                  'data-on': outboundImagesEnabled ? 'true' : 'false',
                  'data-outbound-images-state': 'true',
                }, outboundImagesEnabled ? t.outboundImagesOn : t.outboundImagesOff),
                h('button', {
                  type: 'button',
                  className: 'ca-switch',
                  role: 'switch',
                  'aria-checked': outboundImagesEnabled,
                  'aria-label': t.outboundImagesEnabled,
                  'data-on': outboundImagesEnabled ? 'true' : 'false',
                  'data-outbound-images': 'true',
                  disabled: disabled,
                  onClick: onToggleOutboundImages,
                }, h('span', { className: 'ca-knob' }))))),

          // 4. 生效范围 + 指定主模型多选
          h('div', { className: 'ca-section' },
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.scope),
                h('div', { className: 'ca-hint' }, scopeMode === 'selected' ? t.scopeSelectedHint : t.scopeAllHint)),
              h('div', { className: 'ca-segGroup', role: 'group', 'aria-label': t.scope },
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-scope': 'all',
                  'data-active': scopeMode === 'all' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickScope('all') },
                }, t.scopeAll),
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-scope': 'selected',
                  'data-active': scopeMode === 'selected' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickScope('selected') },
                }, t.scopeSelected))),
            scopeMode === 'selected'
              ? h('div', { className: 'ca-btnRow' },
                h('button', {
                  type: 'button',
                  className: 'ca-btn',
                  'data-action': 'manage-main-models',
                  disabled: disabled,
                  onClick: function () { setMainPickerOpen(!mainPickerOpen) },
                }, mainPickerOpen ? t.mainModelsClose : t.mainModelsManage))
              : null,
            scopeMode === 'selected'
              ? (mainModels.length > 0
                ? h('div', { className: 'ca-chips' }, mainModels.map(function (key) {
                  var slash = key.indexOf('/')
                  var mp = key.slice(0, slash)
                  var mm = key.slice(slash + 1)
                  var info = findModelLabel(models, mp, mm)
                  return h('span', { key: key, className: 'ca-chip', 'data-main-model': key },
                    h('span', null, info.providerName + ' · ' + info.name),
                    h('button', {
                      type: 'button',
                      className: 'ca-chipRemove',
                      'aria-label': t.mainModelsRemove + ' ' + info.name,
                      disabled: disabled,
                      onClick: function () { onRemoveMainModel(key) },
                    }, '×'))
                }))
                : h('div', { className: 'ca-hint' }, t.mainModelsEmpty))
              : null,
            mainPickerNode),

          // 4.5 高级选项：不打扰默认界面；内部/弃用键不再出现在任何公开表单。
          h('details', { className: 'ca-section ca-advanced', 'data-section': 'advanced' },
            h('summary', { className: 'ca-title' }, t.advancedTitle),
            h('div', { className: 'ca-hint' }, t.advancedHint),
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title', style: { fontSize: '13px' } }, t.contextStrategy),
                h('div', { className: 'ca-hint' }, t.contextStrategyHint)),
              h('div', { className: 'ca-segGroup', role: 'group', 'aria-label': t.contextStrategy },
                ['economy', 'smart', 'complete'].map(function (mode) {
                  return h('button', {
                    key: mode,
                    type: 'button',
                    className: 'ca-segBtn',
                    'data-context-strategy': mode,
                    'data-active': contextStrategy === mode ? 'true' : 'false',
                    disabled: disabled,
                    onClick: function () { onPickContextStrategy(mode) },
                  }, mode === 'economy' ? t.contextStrategyEconomy : (mode === 'complete' ? t.contextStrategyComplete : t.contextStrategySmart))
                }))),
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title', style: { fontSize: '13px' } }, t.modelContextWindow),
                h('div', { className: 'ca-hint' }, t.modelContextWindowHint)),
              h('input', {
                type: 'number',
                min: 0,
                className: 'ca-stepsInput',
                'aria-label': t.modelContextWindow,
                'data-advanced-field': 'modelContextWindow',
                value: modelContextWindow === 0 ? '' : String(modelContextWindow),
                placeholder: '0',
                disabled: disabled,
                onChange: function (event) { onPickModelContextWindow(event.target.value) },
              })),
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title', style: { fontSize: '13px' } }, t.fallbackRoute),
                h('div', { className: 'ca-hint' }, t.fallbackRouteHint)),
              h('input', {
                type: 'text',
                className: 'ca-stepsInput',
                'aria-label': t.fallbackRoute,
                'data-advanced-field': 'fallbackRoute',
                value: fallbackRoute,
                placeholder: t.fallbackRoutePlaceholder,
                disabled: disabled,
                onChange: function (event) { onPickFallbackRoute(event.target.value) },
              })),
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title', style: { fontSize: '13px' } }, t.budgetTokens),
                h('div', { className: 'ca-hint' }, t.budgetTokensHint)),
              h('div', { className: 'ca-segGroup', role: 'group', 'aria-label': t.budgetTokens },
                h('span', { className: 'ca-hint', style: { marginTop: '0', marginRight: '4px' } }, t.budgetTokensSession),
                h('input', {
                  type: 'number',
                  min: 0,
                  className: 'ca-stepsInput',
                  'aria-label': t.budgetTokensSession,
                  'data-budget-field': 'token-session',
                  value: budgetTokensSession === 0 ? '' : String(budgetTokensSession),
                  placeholder: t.budgetUnlimited,
                  disabled: disabled,
                  onChange: function (event) { onPickBudget('budgetMaxTokensPerSession', event.target.value) },
                }),
                h('span', { className: 'ca-hint', style: { marginTop: '0', marginRight: '4px' } }, t.budgetTokensDay),
                h('input', {
                  type: 'number',
                  min: 0,
                  className: 'ca-stepsInput',
                  'aria-label': t.budgetTokensDay,
                  'data-budget-field': 'token-day',
                  value: budgetTokensDay === 0 ? '' : String(budgetTokensDay),
                  placeholder: t.budgetUnlimited,
                  disabled: disabled,
                  onChange: function (event) { onPickBudget('budgetMaxTokensPerDay', event.target.value) },
                }))),
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title', style: { fontSize: '13px' } }, t.auditPolicyLabel),
                h('div', { className: 'ca-hint' }, t.auditPolicyHint)),
              h('div', { className: 'ca-segGroup', role: 'group', 'aria-label': t.auditPolicyLabel },
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-audit-policy': 'explicit',
                  'data-active': auditPolicy === 'explicit' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickAuditPolicy('explicit') },
                }, t.auditPolicyExplicit),
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-audit-policy': 'off',
                  'data-active': auditPolicy === 'off' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickAuditPolicy('off') },
                }, t.auditPolicyOff))),
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title', style: { fontSize: '13px' } }, t.auditFamilyPolicyLabel),
                h('div', { className: 'ca-hint' }, t.auditFamilyPolicyHint)),
              h('div', { className: 'ca-segGroup', role: 'group', 'aria-label': t.auditFamilyPolicyLabel },
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-audit-family': 'prefer_different',
                  'data-active': auditFamilyPolicy === 'prefer_different' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickAuditFamilyPolicy('prefer_different') },
                }, t.auditFamilyPrefer),
                h('button', {
                  type: 'button',
                  className: 'ca-segBtn',
                  'data-audit-family': 'require_verified_different',
                  'data-active': auditFamilyPolicy === 'require_verified_different' ? 'true' : 'false',
                  disabled: disabled,
                  onClick: function () { onPickAuditFamilyPolicy('require_verified_different') },
                }, t.auditFamilyVerified))),
            h('div', { className: 'ca-presetRows', 'data-setting-group': 'image-limits' },
              h('div', null,
                h('div', { className: 'ca-title', style: { fontSize: '13px' } }, t.advancedImagesTitle),
                h('div', { className: 'ca-hint' }, t.advancedImagesHint),
                imagesMoot ? h('div', { className: 'ca-hint', 'data-images-muted': 'true' }, t.outboundImagesMutedHint) : null),
              h('div', { className: 'ca-presetRow' },
                h('span', { className: 'ca-presetLabel' }, t.maxOutboundImages),
                h('div', {
                  className: 'ca-segGroup',
                  role: 'group',
                  'aria-label': t.maxOutboundImages,
                  'data-image-count-preset-group': 'true',
                },
                  [0, 2, 4, 8].map(function (preset) {
                    return h('button', {
                      key: 'images-' + String(preset),
                      type: 'button',
                      className: 'ca-menuEffortPill',
                      'data-image-count-preset': String(preset),
                      'data-selected': maxOutboundImages === preset ? 'true' : 'false',
                      disabled: disabled || imagesMoot,
                      onClick: function () { onPickMaxImages(preset) },
                    }, preset === 0 ? t.budgetUnlimited : preset + ' ' + t.imageCountUnit)
                  }))),
              h('div', { className: 'ca-presetRow' },
                h('span', { className: 'ca-presetLabel' }, t.maxOutboundImageBytes),
                h('div', {
                  className: 'ca-segGroup',
                  role: 'group',
                  'aria-label': t.maxOutboundImageBytes,
                  'data-image-bytes-preset-group': 'true',
                }, [262144, 1048576, 4194304].map(function (preset) {
                  return h('button', {
                    key: 'bytes-' + String(preset),
                    type: 'button',
                    className: 'ca-menuEffortPill',
                    'data-image-bytes-preset': String(preset),
                    'data-selected': maxOutboundImageBytes === preset ? 'true' : 'false',
                    disabled: disabled || imagesMoot,
                    onClick: function () { onPickMaxImageBytes(preset) },
                  }, preset === 262144 ? '256 KB' : preset === 1048576 ? '1 MB' : '4 MB')
                }))))),

          // 5. 本次运行轻量统计（按需拉取，纯元数据）
          h('div', { className: 'ca-section', 'data-section': 'stats' },
            h('div', { className: 'ca-row' },
              h('div', null,
                h('div', { className: 'ca-title' }, t.statsTitle),
                h('div', { className: 'ca-hint' }, t.statsHint)),
              h('button', {
                type: 'button',
                className: 'ca-btn',
                'data-action': 'refresh-stats',
                disabled: statsState.status === 'loading',
                onClick: onRefreshStats,
              }, statsState.status === 'loading'
                ? t.statsLoading
                : (statsState.status === 'idle' ? t.statsLoadBtn : t.statsRefreshBtn))),
            renderStatsBody(t, statsState)),

          failed ? h('div', { className: 'ca-error' }, t.failed) : null,
          h('div', { className: 'ca-notice' }, t.notice))
      }
    }

    // ---- client-src/composer-capsule.js ----
    // consult-advisor 输入框工具栏胶囊与悬浮控制面板（由 scripts/build-client.mjs 拼入 client.js）。

    function createAdvisorCapsule(deps) {
      var h = deps.h
      var useState = deps.useState
      var useEffect = deps.useEffect
      var useLayoutEffect = deps.useLayoutEffect
      var useRef = deps.useRef
      var useLang = deps.useLang
      var useForm = deps.useForm
      var useRemoteReady = deps.useRemoteReady
      var getForm = deps.getForm
      var loadCatalog = deps.loadCatalog
      var fetchStats = deps.fetchStats
      var valueOf = deps.valueOf
      var mutateOps = deps.mutateOps
      var write = deps.write
      var createPortal = deps.createPortal
      var renderCatalogBrowser = deps.renderCatalogBrowser
      var renderEffortStrip = deps.renderEffortStrip
      var executeAdvisorCommand = deps.executeAdvisorCommand
      var canOpenFullSettings = deps.canOpenFullSettings
      var openFullSettings = deps.openFullSettings

      function renderBotIcon() {
        return h('svg', {
          viewBox: '0 0 16 16',
          width: 13,
          height: 13,
          fill: 'none',
          'aria-hidden': 'true',
        },
        h('rect', { x: 2.5, y: 4.5, width: 11, height: 8.5, rx: 2.5, stroke: 'currentColor', strokeWidth: 1.5 }),
        h('path', { d: 'M8 2v2.5M6 8.5h.01M10 8.5h.01M6.2 10.7h3.6', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }))
      }

      function renderCaretIcon() {
        return h('svg', {
          viewBox: '0 0 16 16',
          width: 10,
          height: 10,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 2,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M4 10l4-4 4 4' }))
      }

      return function AdvisorCapsule(props) {
        var isSubagent = false
        var sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
        if (props !== undefined && props !== null && typeof props.useSession === 'function') {
          try {
            isSubagent = props.useSession(function (s) {
              return s !== null && s !== undefined && s.subagent !== null && s.subagent !== undefined
            }) === true
          } catch (_error) {}
        }
        var sessionProjection = null
        if (props !== undefined && props !== null && typeof props.useProjection === 'function') {
          try {
            var projected = props.useProjection('consultAdvisorSession')
            if (projected && typeof projected === 'object') sessionProjection = projected
          } catch (_error) {}
        }
        var mainModelProjection = null
        if (props !== undefined && props !== null && typeof props.useProjection === 'function') {
          try {
            var projectedMain = props.useProjection('modelSelection')
            if (projectedMain && typeof projectedMain === 'object') mainModelProjection = projectedMain
          } catch (_error) {}
        }

        var t = useLang()
        var snapshot = useForm()
        var remoteReady = useRemoteReady()
        var value = valueOf(snapshot)
        var form = getForm()
        var writable = snapshot === undefined || snapshot === null || snapshot.writable !== false
        var unavailable = snapshot !== undefined && snapshot !== null && snapshot.status === 'unavailable'
        var locked = (props !== undefined && props !== null && props.locked === true) || !writable || unavailable

        var globalEnabled = value.enabled === true
        var sessionEnabledValue = sessionProjection && typeof sessionProjection.enabled === 'boolean' ? sessionProjection.enabled : undefined
        var sessionBlockedByGlobal = !globalEnabled && sessionEnabledValue === true
        var effectiveEnabled = globalEnabled && sessionEnabledValue !== false
        var enabled = globalEnabled
        var resolvedRoute = resolveAdvisorRoute(value)
        var globalProvider = resolvedRoute.provider
        var globalModel = resolvedRoute.model
        var sessionRoutePinned = sessionProjection !== null
          && typeof sessionProjection.provider === 'string' && sessionProjection.provider !== ''
          && typeof sessionProjection.model === 'string' && sessionProjection.model !== ''
        var effectiveProvider = sessionRoutePinned ? sessionProjection.provider : globalProvider
        var effectiveModel = sessionRoutePinned ? sessionProjection.model : globalModel
        var provider = globalProvider
        var model = globalModel
        var effort = typeof value.reasoningEffort === 'string' ? value.reasoningEffort : ''
        var globalStrategy = value.strategy === 'breakthrough' || value.strategy === 'proactive' ? value.strategy : 'minimax'
        var sessionStrategyValue = sessionProjection && (sessionProjection.strategy === 'minimax' || sessionProjection.strategy === 'breakthrough' || sessionProjection.strategy === 'proactive')
          ? sessionProjection.strategy
          : undefined
        var effectiveStrategy = sessionStrategyValue !== undefined ? sessionStrategyValue : globalStrategy
        var strategy = globalStrategy
        var reviewEverySteps = typeof value.reviewEverySteps === 'number' && Number.isFinite(value.reviewEverySteps) && value.reviewEverySteps >= 1
          ? Math.min(100, Math.round(value.reviewEverySteps))
          : 10
        var scopeMode = value.scope === 'selected' ? 'selected' : 'all'
        var mainModels = normalizeStringList(value.mainModels)
        // 交付前收尾审阅开关（与设置页同一个 finalReview 字段，默认开启）。
        var finalReview = value.finalReview !== false
        var confirmBeforeSend = value.confirmBeforeSend !== false

        var openState = useState(false)
        var open = openState[0]
        var setOpen = openState[1]
        var paneState = useState('home')
        var pane = paneState[0]
        var setPane = paneState[1]
        var scopeTabState = useState('session')
        var scopeTab = scopeTabState[0]
        var setScopeTab = scopeTabState[1]
        var sessionCustomOpenState = useState(false)
        var sessionCustomOpen = sessionCustomOpenState[0]
        var setSessionCustomOpen = sessionCustomOpenState[1]
        var globalMoreOpenState = useState(false)
        var globalMoreOpen = globalMoreOpenState[0]
        var setGlobalMoreOpen = globalMoreOpenState[1]
        var queryState = useState('')
        var query = queryState[0]
        var setQuery = queryState[1]
        var tabState = useState(null)
        var selectedTab = tabState[0]
        var setSelectedTab = tabState[1]
        var catalogState = useState({ status: 'idle', groups: [], error: undefined })
        var catalog = catalogState[0]
        var setCatalog = catalogState[1]
        var catalogRetryState = useState(0)
        var catalogRetryKey = catalogRetryState[0]
        var setCatalogRetryKey = catalogRetryState[1]
        var probeState = useState({ status: 'idle', message: '', code: '' })
        var probe = probeState[0]
        var setProbe = probeState[1]
        var statsStateHook = useState({ status: 'idle', data: null })
        var statsState = statsStateHook[0]
        var setStatsState = statsStateHook[1]
        var failState = useState(false)
        var failed = failState[0]
        var setFailed = failState[1]
        var sessionBusyState = useState(false)
        var sessionBusy = sessionBusyState[0]
        var setSessionBusy = sessionBusyState[1]
        var sessionPaused = sessionEnabledValue === false
        var sessionHasCustomStrategy = sessionStrategyValue !== undefined
        var sessionHasCustomModel = sessionRoutePinned
        var sessionOverrideCount = (sessionEnabledValue !== undefined ? 1 : 0)
          + (sessionHasCustomStrategy ? 1 : 0)
          + (sessionHasCustomModel ? 1 : 0)
        var sessionOverrideActive = sessionOverrideCount > 0
        var sessionActiveOverrideDot = effectiveEnabled && (sessionHasCustomStrategy || sessionHasCustomModel)
        var sessionControlsDisabled = locked || sessionId === '' || typeof executeAdvisorCommand !== 'function' || sessionBusy
        var posState = useState(null)
        var popPos = posState[0]
        var setPopPos = posState[1]

        var wrapRef = useRef(null)
        var triggerRef = useRef(null)
        var popRef = useRef(null)

        useEffect(function () {
          if (!remoteReady) return
          if (catalog.status === 'ready' && catalog.groups.length > 0) return
          if (!open && catalog.status === 'error') return
          var live = true
          setCatalog(function (prev) {
            return { status: 'loading', groups: prev.groups, error: undefined }
          })
          loadCatalog().then(function (next) {
            if (!live) return
            setCatalog({
              status: next.error !== undefined ? 'error' : 'ready',
              groups: next.groups,
              error: next.error,
            })
          })
          return function () { live = false }
        }, [remoteReady, open, catalogRetryKey])

        var retryCatalog = function () {
          setCatalog(function (prev) {
            return { status: 'loading', groups: prev && Array.isArray(prev.groups) ? prev.groups : [], error: undefined }
          })
          setCatalogRetryKey(catalogRetryKey + 1)
        }

        useEffect(function () {
          if (!open || typeof fetchStats !== 'function') return
          var live = true
          var timer = null
          var inFlight = false
          var hasSuccess = false
          var refresh = function () {
            if (!live || inFlight) return
            inFlight = true
            fetchStats(sessionId).then(function (result) {
              if (!live) return
              if (result && result.ok === true) {
                var hasSession = Boolean(result.session && typeof result.session === 'object')
                var target = hasSession ? result.session : result.global
                if (target && typeof target === 'object') {
                  hasSuccess = true
                  setStatsState({ status: 'ready', data: target, scope: hasSession ? 'session' : 'global' })
                }
              } else if (!hasSuccess) {
                setStatsState({ status: 'unavailable', data: null })
              }
            }).catch(function () {
              if (live && !hasSuccess) setStatsState({ status: 'unavailable', data: null })
            }).then(function () {
              inFlight = false
              if (live && typeof setTimeout === 'function') timer = setTimeout(refresh, 1000)
            })
          }
          refresh()
          return function () {
            live = false
            if (timer !== null && typeof clearTimeout === 'function') clearTimeout(timer)
          }
        }, [open, sessionId])

        useEffect(function () {
          if (!open || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return
          var onMouseDown = function (event) {
            var target = event.target
            if (wrapRef.current && typeof wrapRef.current.contains === 'function' && wrapRef.current.contains(target)) return
            if (popRef.current && typeof popRef.current.contains === 'function' && popRef.current.contains(target)) return
            setOpen(false)
            setPane('home')
            setQuery('')
          }
          var onKeyDown = function (event) {
            if (event.key !== 'Escape') return
            if (pane !== 'home') {
              if (query !== '') setQuery('')
              else {
                setPane('home')
                setSelectedTab(null)
              }
              return
            }
            setOpen(false)
            if (triggerRef.current && typeof triggerRef.current.focus === 'function') {
              triggerRef.current.focus()
            }
          }
          document.addEventListener('mousedown', onMouseDown, true)
          document.addEventListener('keydown', onKeyDown, true)
          return function () {
            document.removeEventListener('mousedown', onMouseDown, true)
            document.removeEventListener('keydown', onKeyDown, true)
          }
        }, [open, pane, query])

        useLayoutEffect(function () {
          if (!open) {
            setPopPos(null)
            return
          }
          if (typeof window === 'undefined' || !triggerRef.current || typeof triggerRef.current.getBoundingClientRect !== 'function') return
          var place = function () {
            if (!triggerRef.current || typeof triggerRef.current.getBoundingClientRect !== 'function') return
            var rect = triggerRef.current.getBoundingClientRect()
            var margin = 12
            var pw = popRef.current && typeof popRef.current.offsetWidth === 'number' && popRef.current.offsetWidth > 0
              ? popRef.current.offsetWidth
              : 320
            var ph = popRef.current && typeof popRef.current.offsetHeight === 'number' && popRef.current.offsetHeight > 0
              ? popRef.current.offsetHeight
              : 300
            var x = rect.left
            var y = rect.top - 6 - ph
            if (y < margin && rect.bottom + 6 + ph <= window.innerHeight - margin) {
              y = rect.bottom + 6
            }
            x = Math.min(Math.max(x, margin), Math.max(margin, window.innerWidth - pw - margin))
            y = Math.min(Math.max(y, margin), Math.max(margin, window.innerHeight - ph - margin))
            setPopPos({ left: Math.round(x), top: Math.round(y) })
          }
          var onScroll = function (event) {
            var target = event && event.target
            if (popRef.current && typeof popRef.current.contains === 'function' && target && popRef.current.contains(target)) return
            if (triggerRef.current && typeof triggerRef.current.getBoundingClientRect === 'function') {
              var rect = triggerRef.current.getBoundingClientRect()
              if (rect.bottom < 0 || rect.top > window.innerHeight) {
                setOpen(false)
                return
              }
            }
            place()
          }
          place()
          if (typeof window.addEventListener === 'function') {
            window.addEventListener('scroll', onScroll, true)
            window.addEventListener('resize', place)
          }
          var ro = typeof ResizeObserver === 'function' && popRef.current ? new ResizeObserver(place) : null
          if (ro && popRef.current) ro.observe(popRef.current)
          return function () {
            if (ro) ro.disconnect()
            if (typeof window.removeEventListener === 'function') {
              window.removeEventListener('scroll', onScroll, true)
              window.removeEventListener('resize', place)
            }
          }
        }, [open, pane, scopeTab, sessionCustomOpen, globalMoreOpen, sessionOverrideCount, catalog.status, strategy, probe.status, scopeMode, provider, model])

        if (isSubagent) return null

        var models = flattenCatalog(catalog.groups)
        var hasModel = provider !== '' && model !== ''
        var labelInfo = hasModel ? findModelLabel(models, provider, model) : { providerName: '', name: '' }
        var displayName = labelInfo.name
        var hasEffectiveModel = effectiveProvider !== '' && effectiveModel !== ''
        var effectiveLabelInfo = hasEffectiveModel ? findModelLabel(models, effectiveProvider, effectiveModel) : { providerName: '', name: '' }
        var effectiveDisplayName = effectiveLabelInfo.name
        var effortChoices = effortsFor(models, provider, model, effort, t.effortDefault)
        var currentMain = mainModelProjection
          ? (mainModelProjection.next && typeof mainModelProjection.next === 'object' ? mainModelProjection.next : mainModelProjection.lastUsed)
          : null
        var mainRouteKey = currentMain && typeof currentMain.provider === 'string' && typeof currentMain.model === 'string'
          ? normalizeKey(currentMain.provider, currentMain.model)
          : ''
        var effectiveRouteKey = hasEffectiveModel ? normalizeKey(effectiveProvider, effectiveModel) : ''
        var globalRouteKey = hasModel ? normalizeKey(provider, model) : ''
        var sameModelAsMain = mainRouteKey !== '' && effectiveRouteKey !== '' && mainRouteKey === effectiveRouteKey
        var globalSameModelAsMain = mainRouteKey !== '' && globalRouteKey !== '' && mainRouteKey === globalRouteKey
        var sameModelWarnNode = sameModelAsMain
          ? h('div', { className: 'ca-warnBanner ca-capsuleNotice', role: 'alert', 'data-same-model-warning': 'true' },
            t.sameModelWarn.replace('{route}', effectiveProvider + '/' + effectiveModel))
          : null
        var globalSameModelWarnNode = globalSameModelAsMain
          ? h('div', { className: 'ca-warnBanner ca-capsuleNotice', role: 'alert', 'data-same-model-warning': 'true' },
            t.sameModelWarn.replace('{route}', provider + '/' + model))
          : null

        var globalCapsuleState = !enabled ? 'off' : (hasModel ? 'on' : 'warn')
        var capsuleState = !effectiveEnabled ? 'off' : (hasEffectiveModel ? 'on' : 'warn')
        var strategyLabel = effectiveStrategy === 'proactive'
          ? t.strategyProactive
          : (effectiveStrategy === 'breakthrough' ? t.strategyBreakthrough : t.strategyMinimax)

        var capsuleAria = !effectiveEnabled
          ? (globalEnabled && sessionPaused ? t.capsuleLabel + '：' + t.capsuleStatusSessionOff : t.capsuleAriaOff)
          : (hasEffectiveModel ? t.capsuleAriaOn : t.capsuleAriaNoModel)
        var capsuleTitle = !effectiveEnabled
          ? (globalEnabled && sessionPaused
            ? t.nav + ': ' + t.capsuleStatusSessionOff
            : (hasEffectiveModel ? t.nav + ': ' + t.capsuleStatusGlobalOff + ' (' + effectiveDisplayName + ')' : t.nav + ': ' + t.capsuleStatusGlobalOff))
          : (hasEffectiveModel ? t.nav + ': ' + effectiveLabelInfo.providerName + ' · ' + effectiveDisplayName + ' · ' + strategyLabel : t.nav + ': ' + t.menuNone)
        if (sessionActiveOverrideDot) {
          capsuleAria = t.sessionOverridden + ' · ' + capsuleAria
          capsuleTitle = t.sessionOverridden + ' · ' + capsuleTitle
        }

        var runMutate = function (ops) {
          setFailed(false)
          return mutateOps(form, ops).then(function (ok) {
            if (!ok) setFailed(true)
            return ok
          })
        }

        var runSessionCommand = function (line) {
          if (sessionControlsDisabled) return
          setFailed(false)
          setSessionBusy(true)
          executeAdvisorCommand(sessionId, line).then(function (result) {
            setSessionBusy(false)
            if (!result || result.ok !== true) setFailed(true)
          }).catch(function () {
            setSessionBusy(false)
            setFailed(true)
          })
        }

        var toggle = function () {
          if (locked) return
          if (!enabled && !hasModel) {
            setPane('model')
            setQuery('')
            setSelectedTab(null)
            return
          }
          runMutate([{ op: 'set', path: ['enabled'], value: !enabled }])
        }

        var chooseAdvisorModel = function (entry) {
          if (locked) return
          if (pane === 'session-model') {
            setProbe({ status: 'idle', message: '', code: '' })
            setQuery('')
            setSelectedTab(null)
            setScopeTab('session')
            setSessionCustomOpen(true)
            setPane('home')
            runSessionCommand('/advisor session model ' + entry.provider + '/' + entry.id)
            return
          }
          var ops = [
            { op: 'set', path: ['provider'], value: entry.provider },
            { op: 'set', path: ['model'], value: entry.id },
            { op: 'set', path: ['route'], value: entry.provider + '/' + entry.id },
          ]
          // 仅保留「未选模型时首次选模型自动启用」；全局已关闭且已有模型时，更换模型不得顺带重开全局。
          if (enabled || !hasModel) ops.push({ op: 'set', path: ['enabled'], value: true })
          if (effort !== '' && entry.reasoning !== null && typeof entry.reasoning === 'object' && Array.isArray(entry.reasoning.efforts)) {
            var supported = entry.reasoning.efforts.some(function (lvl) { return lvl && lvl.id === effort })
            if (!supported) ops.push({ op: 'set', path: ['reasoningEffort'], value: '' })
          }
          setProbe({ status: 'idle', message: '', code: '' })
          setQuery('')
          setSelectedTab(null)
          setScopeTab('global')
          setPane('home')
          runMutate(ops)
        }

        var chooseEffort = function (nextEffort) {
          if (locked || !enabled) return
          var ops = [{ op: 'set', path: ['reasoningEffort'], value: nextEffort }]
          setProbe({ status: 'idle', message: '', code: '' })
          runMutate(ops)
        }

        var chooseStrategy = function (nextStrategy) {
          if (locked || nextStrategy === strategy) return
          runMutate([{ op: 'set', path: ['strategy'], value: nextStrategy }])
        }

        var chooseSteps = function (preset) {
          if (locked || preset === reviewEverySteps) return
          runMutate([{ op: 'set', path: ['reviewEverySteps'], value: preset }])
        }

        var chooseScope = function (nextScope) {
          if (locked) return
          if (nextScope === 'selected' && mainModels.length === 0) {
            setQuery('')
            setSelectedTab(null)
            setPane('main-models')
          }
          if (nextScope !== scopeMode) {
            runMutate([{ op: 'set', path: ['scope'], value: nextScope }])
          }
        }

        var toggleFinalReview = function () {
          if (locked) return
          runMutate([{ op: 'set', path: ['finalReview'], value: !finalReview }])
        }

        var toggleMainModel = function (entry) {
          if (locked) return
          var key = normalizeKey(entry.provider, entry.id)
          if (key === '') return
          var exists = mainModels.indexOf(key) !== -1
          var nextList = exists
            ? mainModels.filter(function (item) { return item !== key })
            : mainModels.concat([key])
          runMutate([{ op: 'set', path: ['mainModels'], value: nextList }])
        }

        var runProbe = function () {
          if (!hasModel || probe.status === 'pending') return
          setProbe({ status: 'pending', message: t.capsuleTestingShort, code: '' })
          postProbe({
            provider: provider,
            model: model,
            reasoningEffort: effort,
          }).then(function (result) {
            if (result && result.ok === true) {
              var dur = typeof result.durationMs === 'number' ? formatDurationMs(result.durationMs) : ''
              var parts = [t.testOk]
              if (dur !== '') parts.push(dur)
              if (result.replyPreview) parts.push('"' + result.replyPreview + '"')
              setProbe({ status: 'ok', message: parts.join(' · '), code: '' })
              return
            }
            if (result && result.status === 'no_endpoint') {
              setProbe({ status: 'fail', message: t.testNoEndpoint, code: 'no_endpoint' })
              return
            }
            var errCode = result && typeof result.code === 'string' ? result.code : ''
            var detail = [result && result.reason, errCode, result && result.httpStatus].filter(Boolean).join(' / ')
            var errDur = result && typeof result.durationMs === 'number' && result.durationMs > 0
              ? ' · ' + formatDurationMs(result.durationMs)
              : ''
            setProbe({ status: 'fail', message: t.testFail + errDur + (detail ? ' · ' + detail : ''), code: errCode })
          })
        }

        var toggleOpen = function () {
          if (props && props.locked === true) return
          var next = !open
          setOpen(next)
          if (next) {
            setPane('home')
            // 决策 2B：平时默认落「本对话」；全局未开启或未选模型时自动落「全局默认」便于首次启用。
            setScopeTab(!enabled || !hasModel ? 'global' : 'session')
            setSessionCustomOpen(sessionHasCustomStrategy || sessionHasCustomModel)
            setGlobalMoreOpen(false)
            setQuery('')
            setSelectedTab(null)
          }
        }

        var toggleSessionEnabled = function () {
          if (sessionControlsDisabled || !enabled) return
          if (sessionPaused) {
            // 决策 4A：单字段清除 enabled 覆盖，恢复继承全局，不误清已固定的策略或模型。
            runSessionCommand('/advisor session enabled inherit')
          } else {
            runSessionCommand('/advisor session off')
          }
        }

        var chooseSessionStrategy = function (nextStrategy) {
          if (sessionControlsDisabled || !enabled) return
          if (sessionHasCustomStrategy && nextStrategy === sessionStrategyValue) return
          if (!sessionHasCustomStrategy && nextStrategy === globalStrategy) return
          runSessionCommand('/advisor session strategy ' + nextStrategy)
        }

        var popoverNode = null
        if (open) {
          var headerLeft
          var headerRight
          var tabsNode = null
          var bodyNode

          if (pane === 'model' || pane === 'session-model' || pane === 'main-models') {
            var subTitle = pane === 'model'
              ? t.globalPickModelTitle
              : (pane === 'session-model' ? t.sessionPickModelTitle : t.capsuleMainModelsTitle)
            headerLeft = h('button', {
              type: 'button',
              className: 'ca-popBackBtn',
              'data-action': 'capsule-back',
              onClick: function () {
                setQuery('')
                setSelectedTab(null)
                setScopeTab(pane === 'session-model' ? 'session' : 'global')
                setPane('home')
              },
            },
            h('span', { 'aria-hidden': 'true' }, '‹'),
            h('span', null, subTitle))

            headerRight = pane === 'model'
              ? h('button', {
                type: 'button',
                className: 'ca-switch',
                role: 'switch',
                'aria-checked': enabled,
                'aria-label': enabled ? t.menuOffItem : t.menuOnItem,
                'data-on': enabled ? 'true' : 'false',
                'data-global-switch': 'true',
                disabled: locked,
                onClick: toggle,
              }, h('span', { className: 'ca-knob' }))
              : pane === 'session-model'
                ? h('span', { className: 'ca-inlineTag', 'data-local': 'true' }, t.sessionSourceLocalTag)
                : h('span', { className: 'ca-popBadge', 'data-state': mainModels.length > 0 ? 'on' : 'off' },
                  t.capsuleSelectedPrefix + mainModels.length + t.capsuleSelectedSuffix)

            var pickerProvider = pane === 'session-model' ? effectiveProvider : provider
            var pickerModel = pane === 'session-model' ? effectiveModel : model
            var built = renderCatalogBrowser({
              t: t,
              models: models,
              catalog: catalog,
              remoteReady: remoteReady,
              query: query,
              setQuery: setQuery,
              selectedTab: selectedTab,
              setSelectedTab: setSelectedTab,
              defaultProvider: pane === 'model' || pane === 'session-model' ? pickerProvider : '',
              searchPlaceholder: pane === 'model' || pane === 'session-model' ? t.searchPlaceholder : t.mainModelsSearch,
              alwaysShowSearch: true,
              warnModelKey: pane === 'model' || pane === 'session-model' ? mainRouteKey : '',
              onRetry: retryCatalog,
              isSelected: pane === 'model' || pane === 'session-model'
                ? function (entry) { return entry.provider === pickerProvider && entry.id === pickerModel }
                : function (entry) { return mainModels.indexOf(normalizeKey(entry.provider, entry.id)) !== -1 },
              onSelect: pane === 'model' || pane === 'session-model' ? chooseAdvisorModel : toggleMainModel,
              onEscapeClose: function () {
                setQuery('')
                setSelectedTab(null)
                setScopeTab(pane === 'session-model' ? 'session' : 'global')
                setPane('home')
              },
            })

            bodyNode = h('div', { className: 'ca-popPickerWrap', 'data-pane': pane },
              pane === 'model' && !hasModel
                ? h('div', { className: 'ca-enableNotice', role: 'status', 'data-need-model-hint': 'true' }, t.capsuleNeedModelHint)
                : null,
              pane === 'model' ? globalSameModelWarnNode : (pane === 'session-model' ? sameModelWarnNode : null),
              built.sticky.length > 0 ? h('div', { className: 'ca-menuSticky' }, built.sticky) : null,
              h('div', { className: 'ca-menuList' }, built.listItems))
          } else {
            // 方案 B：顶栏只汇报当前对话的真实生效态，绝不把全局开关与本对话状态混在同一行。
            var effectiveStatusKey = !enabled
              ? 'global-off'
              : (!hasEffectiveModel ? 'no-model' : (sessionPaused ? 'session-off' : 'on'))
            var effectiveStatusText = effectiveStatusKey === 'global-off'
              ? t.capsuleStatusGlobalOff
              : (effectiveStatusKey === 'no-model'
                ? t.capsuleStatusNoModel
                : (effectiveStatusKey === 'session-off' ? t.capsuleStatusSessionOff : t.capsuleStatusOn))
            var effectiveStatusVisual = effectiveStatusKey === 'on'
              ? 'on'
              : (effectiveStatusKey === 'no-model' ? 'warn' : 'off')

            headerLeft = h('div', { className: 'ca-popHeaderLeft' },
              h('span', { className: 'ca-capsuleIcon' }, renderBotIcon()),
              h('span', { className: 'ca-popTitle' }, t.capsuleLabel))

            headerRight = h('div', { className: 'ca-popHeaderRight' },
              h('span', {
                className: 'ca-popBadge',
                'data-state': effectiveStatusVisual,
                'data-effective-status': effectiveStatusKey,
              }, effectiveStatusText))

            tabsNode = h('div', {
              className: 'ca-popTabs',
              role: 'tablist',
              'aria-label': t.menuPanelTitle,
              'data-capsule-tabs': 'true',
            },
            h('button', {
              type: 'button',
              role: 'tab',
              'aria-selected': scopeTab === 'session',
              className: 'ca-popTab',
              'data-capsule-tab': 'session',
              'data-active': scopeTab === 'session' ? 'true' : 'false',
              onClick: function () { setScopeTab('session') },
            },
            h('span', null, t.capsuleTabSession),
            sessionOverrideCount > 0
              ? h('span', { className: 'ca-popTabCount', 'data-session-override-count': String(sessionOverrideCount) }, String(sessionOverrideCount))
              : null),
            h('button', {
              type: 'button',
              role: 'tab',
              'aria-selected': scopeTab === 'global',
              className: 'ca-popTab',
              'data-capsule-tab': 'global',
              'data-active': scopeTab === 'global' ? 'true' : 'false',
              onClick: function () { setScopeTab('global') },
            }, h('span', null, t.capsuleTabGlobal)))

            if (scopeTab === 'session') {
              var sessionBodyChildren = []
              if (!sessionId) {
                sessionBodyChildren.push(
                  h('div', { className: 'ca-summaryCard', 'data-session-scope': 'true', 'data-session-override': 'false' },
                    h('div', { className: 'ca-hint', style: { marginTop: 0 } }, t.sessionNoChatHint),
                    h('button', {
                      type: 'button',
                      className: 'ca-btn ca-btnPrimary ca-fullWidthBtn',
                      'data-action': 'goto-global-tab',
                      onClick: function () { setScopeTab('global') },
                    }, t.sessionGoGlobalBtn)))
              } else if (!enabled) {
                // 态 3：全局已关闭（硬刹车），本对话不会外发，引导切到「全局默认」开启。
                var retainedParts = []
                if (sessionEnabledValue === true) retainedParts.push(t.sessionRetainedEnabledOn)
                else if (sessionEnabledValue === false) retainedParts.push(t.sessionRetainedEnabledOff)
                if (sessionHasCustomStrategy) retainedParts.push(t.sessionRetainedStrategy.replace('{value}', strategyLabel))
                if (sessionHasCustomModel) {
                  retainedParts.push(t.sessionRetainedModel.replace('{value}', effectiveDisplayName || (effectiveProvider + '/' + effectiveModel)))
                }
                sessionBodyChildren.push(
                  h('div', {
                    className: 'ca-brakeCard',
                    'data-session-scope': 'true',
                    'data-session-override': sessionOverrideActive ? 'true' : 'false',
                    'data-global-hard-brake': 'true',
                    'data-session-effective': 'true',
                  },
                  h('div', { className: 'ca-brakeTitle' }, t.sessionHardBrakeTitle),
                  h('div', { className: 'ca-brakeBody' }, t.sessionHardBrakeBody),
                  h('button', {
                    type: 'button',
                    className: 'ca-btn ca-btnPrimary ca-fullWidthBtn',
                    'data-action': 'goto-global-tab',
                    onClick: function () { setScopeTab('global') },
                  }, t.sessionHardBrakeCta)),
                  h('div', { className: 'ca-toggleRow' },
                    h('div', { className: 'ca-toggleRowMain' },
                      h('span', { className: 'ca-toggleRowTitle' }, t.sessionEnableToggleLabel)),
                    h('button', {
                      type: 'button',
                      className: 'ca-switch',
                      role: 'switch',
                      'aria-checked': false,
                      'aria-label': t.sessionEnableToggleLabel,
                      'data-on': 'false',
                      'data-session-enable-switch': 'true',
                      disabled: true,
                    }, h('span', { className: 'ca-knob' }))),
                  sessionOverrideActive
                    ? h('div', { className: 'ca-popSection', 'data-retained-overrides': 'true' },
                      h('div', { className: 'ca-hint', style: { marginTop: 0 } },
                        t.sessionRetainedOverrides.replace('{summary}', retainedParts.join(' · '))),
                      h('button', {
                        type: 'button',
                        className: 'ca-popMiniBtn ca-fullWidthBtn',
                        'data-action': 'session-reset',
                        disabled: sessionControlsDisabled,
                        onClick: function () { runSessionCommand('/advisor session reset') },
                      }, t.sessionClearRetained))
                    : null)
              } else {
                // 态 1 & 态 2：全局开启时的本对话精简视图。
                var summaryHeadText = sessionPaused
                  ? t.sessionEffectivePausedTitle
                  : (sessionOverrideCount > 0
                    ? t.sessionEffectiveCustomCount.replace('{n}', String(sessionOverrideCount))
                    : t.sessionEffectiveAllDefault)
                var sessionModelTitle = hasEffectiveModel
                  ? (effectiveLabelInfo.providerName + ' · ' + effectiveDisplayName)
                  : t.capsuleModelPlaceholder
                var sessionModelSub = hasEffectiveModel
                  ? (effectiveProvider + '/' + effectiveModel)
                  : t.menuNone

                sessionBodyChildren.push(
                  h('div', {
                    className: 'ca-summaryCard',
                    'data-session-scope': 'true',
                    'data-session-override': sessionOverrideActive ? 'true' : 'false',
                    'data-session-effective': 'true',
                    'data-paused': sessionPaused ? 'true' : 'false',
                  },
                  h('div', { className: 'ca-summaryHead' }, h('span', null, summaryHeadText)),
                  h('div', { className: 'ca-summaryBody' },
                    h('span', null, strategyLabel),
                    sessionHasCustomStrategy
                      ? h('span', { className: 'ca-inlineTag', 'data-local': 'true' }, t.sessionSourceLocalTag)
                      : null,
                    h('span', { className: 'ca-summarySep', 'aria-hidden': 'true' }, '·'),
                    h('span', null, hasEffectiveModel ? effectiveDisplayName : t.menuNone),
                    sessionHasCustomModel
                      ? h('span', { className: 'ca-inlineTag', 'data-local': 'true' }, t.sessionSourceLocalTag)
                      : null)),
                  effectiveEnabled ? sameModelWarnNode : null,
                  h('div', { className: 'ca-toggleRow' },
                    h('div', { className: 'ca-toggleRowMain' },
                      h('span', { className: 'ca-toggleRowTitle' }, t.sessionEnableToggleLabel),
                      sessionPaused
                        ? h('span', { className: 'ca-toggleRowSub' }, t.sessionPausedOnlyHint)
                        : null),
                    sessionPaused
                      ? h('button', {
                        type: 'button',
                        className: 'ca-popMiniBtn',
                        'data-action': 'session-reset-enabled',
                        disabled: sessionControlsDisabled,
                        onClick: function () { runSessionCommand('/advisor session enabled inherit') },
                      }, t.sessionResetItem)
                      : null,
                    h('button', {
                      type: 'button',
                      className: 'ca-switch',
                      role: 'switch',
                      'aria-checked': !sessionPaused,
                      'aria-label': t.sessionEnableToggleLabel,
                      'data-on': !sessionPaused ? 'true' : 'false',
                      'data-session-enable-switch': 'true',
                      disabled: sessionControlsDisabled,
                      onClick: toggleSessionEnabled,
                    }, h('span', { className: 'ca-knob' }))),
                  h('div', { className: 'ca-popSection' },
                    h('button', {
                      type: 'button',
                      className: 'ca-foldBtn',
                      'data-action': 'toggle-session-custom',
                      'aria-expanded': sessionCustomOpen,
                      onClick: function () { setSessionCustomOpen(!sessionCustomOpen) },
                    },
                    h('span', { className: 'ca-foldBtnLeft' }, h('span', null, t.sessionCustomizeToggle)),
                    h('span', { className: 'ca-foldArrow', 'data-open': sessionCustomOpen ? 'true' : 'false', 'aria-hidden': 'true' }, '▸')),
                    sessionCustomOpen
                      ? h('div', { className: 'ca-foldBody', 'data-session-custom-body': 'true' },
                        h('div', { 'data-session-strategy-section': 'true' },
                          h('div', { className: 'ca-popSectionHead', style: { marginBottom: '4px' } },
                            h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '5px' } },
                              h('span', null, t.strategy),
                              h('span', { className: 'ca-inlineTag', 'data-local': sessionHasCustomStrategy ? 'true' : 'false' },
                                sessionHasCustomStrategy ? t.sessionSourceLocalTag : t.sessionSourceDefaultTag)),
                            sessionHasCustomStrategy
                              ? h('button', {
                                type: 'button',
                                className: 'ca-popMiniBtn',
                                'data-session-strategy': 'inherit',
                                disabled: sessionControlsDisabled,
                                onClick: function () { runSessionCommand('/advisor session strategy inherit') },
                              }, t.sessionResetItem)
                              : null),
                          h('div', { className: 'ca-popSeg', role: 'group', 'aria-label': t.sessionStrategyLabel },
                            h('button', {
                              type: 'button', className: 'ca-popSegBtn',
                              'data-session-strategy': 'minimax',
                              'data-active': effectiveStrategy === 'minimax' ? 'true' : 'false',
                              disabled: sessionControlsDisabled,
                              onClick: function () { chooseSessionStrategy('minimax') },
                            }, t.strategyMinimax),
                            h('button', {
                              type: 'button', className: 'ca-popSegBtn',
                              'data-session-strategy': 'breakthrough',
                              'data-active': effectiveStrategy === 'breakthrough' ? 'true' : 'false',
                              disabled: sessionControlsDisabled,
                              onClick: function () { chooseSessionStrategy('breakthrough') },
                            }, t.strategyBreakthrough),
                            h('button', {
                              type: 'button', className: 'ca-popSegBtn',
                              'data-session-strategy': 'proactive',
                              'data-active': effectiveStrategy === 'proactive' ? 'true' : 'false',
                              disabled: sessionControlsDisabled,
                              onClick: function () { chooseSessionStrategy('proactive') },
                            }, t.strategyProactive))),
                        h('div', { 'data-session-model-section': 'true' },
                          h('div', { className: 'ca-popSectionHead', style: { marginBottom: '4px' } },
                            h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '5px' } },
                              h('span', null, t.model),
                              h('span', { className: 'ca-inlineTag', 'data-local': sessionHasCustomModel ? 'true' : 'false' },
                                sessionHasCustomModel ? t.sessionSourceLocalTag : t.sessionSourceDefaultTag)),
                            sessionHasCustomModel
                              ? h('button', {
                                type: 'button',
                                className: 'ca-popMiniBtn',
                                'data-session-model': 'inherit',
                                disabled: sessionControlsDisabled,
                                onClick: function () { runSessionCommand('/advisor session model inherit') },
                              }, t.sessionResetItem)
                              : null),
                          h('div', { className: 'ca-pillOptionRow' },
                            h('button', {
                              type: 'button',
                              className: 'ca-pillOption' + (sessionHasCustomModel ? ' ca-pillOptionActive' : ''),
                              'data-session-model': 'pick',
                              disabled: sessionControlsDisabled,
                              onClick: function () { setQuery(''); setSelectedTab(null); setPane('session-model') },
                            },
                            h('span', { className: 'ca-pillOptionText' },
                              h('span', { className: 'ca-pillOptionName' }, sessionModelTitle),
                              h('span', { className: 'ca-pillOptionSub' }, sessionModelSub))),
                            h('div', { className: 'ca-popModelActions' },
                              h('button', {
                                type: 'button',
                                className: 'ca-popMiniBtn',
                                'data-session-model': 'pick-btn',
                                disabled: sessionControlsDisabled,
                                onClick: function () { setQuery(''); setSelectedTab(null); setPane('session-model') },
                              }, t.capsuleChange)))))
                      : null),
                  sessionOverrideActive
                    ? h('div', { className: 'ca-popSection' },
                      h('button', {
                        type: 'button',
                        className: 'ca-popMiniBtn ca-fullWidthBtn',
                        'data-action': 'session-reset',
                        disabled: sessionControlsDisabled,
                        onClick: function () { runSessionCommand('/advisor session reset') },
                      }, t.sessionResetAll))
                    : null)
              }

              bodyNode = h('div', {
                className: 'ca-popBody',
                'data-pane': 'home',
                'data-tab-panel': 'session',
              },
              sessionBodyChildren,
              unavailable ? h('div', { className: 'ca-menuNotice' }, t.unavailable) : null,
              failed ? h('div', { className: 'ca-error' }, t.failed) : null)
            } else {
              // Tab 2：「全局默认」页（1A 高频全局 + 6A 安全提示 + 跨层覆盖提醒 + 5A 低频折叠）。
              var globalStatusText = !enabled ? t.globalOff : (hasModel ? t.globalOn : t.globalNoModel)
              var modelTitle = hasModel ? (labelInfo.providerName + ' · ' + labelInfo.name) : t.capsuleModelPlaceholder
              var modelSub = hasModel ? (provider + '/' + model) : t.menuNotice

              var probeNode = null
              if (probe.status !== 'idle') {
                var probeCls = probe.status === 'ok'
                  ? 'ca-probeResult ca-probeOk'
                  : (probe.status === 'fail' ? 'ca-probeResult ca-probeFail' : 'ca-probeResult ca-probePending')
                probeNode = h('div', { className: probeCls, role: 'status', 'data-probe-status': probe.status },
                  probe.message,
                  probe.code === 'AUX_DISABLED'
                    ? h('div', { style: { marginTop: '3px', opacity: 0.9 } }, t.auxDisabledHint)
                    : null)
              }

              var dotCls = globalCapsuleState === 'on'
                ? 'ca-pillDot ca-pillDotOk'
                : (globalCapsuleState === 'warn' ? 'ca-pillDot ca-pillDotWarn' : 'ca-pillDot ca-pillDotMissing')
              var hasPluginNav = typeof canOpenFullSettings === 'function' && canOpenFullSettings()

              bodyNode = h('div', {
                className: 'ca-popBody',
                'data-pane': 'home',
                'data-tab-panel': 'global',
                'data-global-scope': 'true',
              },
              h('div', { className: 'ca-hint', style: { margin: '2px 6px 0' } }, t.globalScopeIntro),
              h('div', { className: 'ca-toggleRow' },
                h('div', { className: 'ca-toggleRowMain' },
                  h('span', { className: 'ca-toggleRowTitle' }, t.globalSwitchLabel),
                  h('span', {
                    className: 'ca-popBadge',
                    style: { alignSelf: 'flex-start', marginTop: '2px' },
                    'data-state': globalCapsuleState,
                    'data-global-status': enabled ? 'on' : 'off',
                  }, globalStatusText)),
                h('button', {
                  type: 'button',
                  className: 'ca-switch',
                  role: 'switch',
                  'aria-checked': enabled,
                  'aria-label': enabled ? t.menuOffItem : t.menuOnItem,
                  'data-on': enabled ? 'true' : 'false',
                  'data-global-switch': 'true',
                  disabled: locked,
                  onClick: toggle,
                }, h('span', { className: 'ca-knob' }))),
              // 决策 6A：外发模式安全提示放在全局页。
              h('div', {
                className: confirmBeforeSend ? 'ca-hint ca-capsuleSendMode' : 'ca-warnBanner ca-capsuleNotice',
                role: 'status',
                'data-capsule-send-mode': confirmBeforeSend ? 'confirm' : 'silent',
              }, confirmBeforeSend ? t.capsuleConfirmNotice : t.capsuleSilentNotice),
              globalSameModelWarnNode,

              // 默认顾问模型卡 + 测活 + 更换 + 跨层覆盖提示
              h('div', { className: 'ca-popSection' },
                h('div', { className: 'ca-popSectionHead' }, h('span', null, t.globalModelLabel)),
                h('div', { className: 'ca-pillOptionRow' },
                  h('button', {
                    type: 'button',
                    className: 'ca-pillOption' + (globalCapsuleState === 'on' ? ' ca-pillOptionActive' : ''),
                    'data-action': 'capsule-pick-model',
                    disabled: locked,
                    onClick: function () {
                      setQuery('')
                      setSelectedTab(null)
                      setPane('model')
                    },
                  },
                  h('span', { className: dotCls, 'aria-hidden': 'true' }),
                  h('span', { className: 'ca-pillOptionText' },
                    h('span', { className: 'ca-pillOptionName' }, modelTitle),
                    h('span', { className: 'ca-pillOptionSub' }, modelSub))),
                  h('div', { className: 'ca-popModelActions' },
                    hasModel
                      ? h('button', {
                        type: 'button',
                        className: 'ca-popMiniBtn',
                        'data-action': 'capsule-test',
                        disabled: probe.status === 'pending',
                        onClick: runProbe,
                      }, probe.status === 'pending' ? t.capsuleTestingShort : t.capsuleTestShort)
                      : null,
                    h('button', {
                      type: 'button',
                      className: hasModel ? 'ca-popMiniBtn' : 'ca-popMiniBtn ca-popMiniBtnPrimary',
                      'data-action': 'capsule-pick-model-btn',
                      disabled: locked,
                      onClick: function () {
                        setQuery('')
                        setSelectedTab(null)
                        setPane('model')
                      },
                    }, hasModel ? t.capsuleChange : t.capsulePick))),
                probeNode,
                sessionHasCustomModel
                  ? h('div', { className: 'ca-crossScopeHint', 'data-cross-scope-override': 'model' },
                    t.globalCrossScopeModelHint.replace('{value}', effectiveDisplayName || (effectiveProvider + '/' + effectiveModel)))
                  : null),

              // 默认协作模式三档 + 跨层覆盖提示
              h('div', { className: 'ca-popSection' },
                h('div', { className: 'ca-popSectionHead' },
                  h('span', null, t.globalStrategyLabel),
                  strategy === 'proactive' ? h('span', null, reviewEverySteps + ' ' + t.stepsUnit) : null),
                h('div', { className: 'ca-popSeg', role: 'group', 'aria-label': t.strategy },
                  h('button', {
                    type: 'button',
                    className: 'ca-popSegBtn',
                    'data-menu-strategy': 'minimax',
                    'data-active': strategy === 'minimax' ? 'true' : 'false',
                    disabled: locked,
                    onClick: function () { chooseStrategy('minimax') },
                  }, t.strategyMinimax),
                  h('button', {
                    type: 'button',
                    className: 'ca-popSegBtn',
                    'data-menu-strategy': 'breakthrough',
                    'data-active': strategy === 'breakthrough' ? 'true' : 'false',
                    disabled: locked,
                    onClick: function () { chooseStrategy('breakthrough') },
                  }, t.strategyBreakthrough),
                  h('button', {
                    type: 'button',
                    className: 'ca-popSegBtn',
                    'data-menu-strategy': 'proactive',
                    'data-active': strategy === 'proactive' ? 'true' : 'false',
                    disabled: locked,
                    onClick: function () { chooseStrategy('proactive') },
                  }, t.strategyProactive)),
                strategy === 'proactive'
                  ? h('div', { className: 'ca-hStrip', 'data-capsule-steps': 'true' },
                    [5, 10, 15, 20].map(function (preset) {
                      return h('button', {
                        key: String(preset),
                        type: 'button',
                        className: 'ca-menuEffortPill',
                        'data-step-preset': String(preset),
                        'data-selected': reviewEverySteps === preset ? 'true' : 'false',
                        disabled: locked,
                        onClick: function () { chooseSteps(preset) },
                      }, preset + ' ' + t.stepsUnit)
                    }))
                  : null,
                sessionHasCustomStrategy
                  ? h('div', { className: 'ca-crossScopeHint', 'data-cross-scope-override': 'strategy' },
                    t.globalCrossScopeStrategyHint.replace('{value}', strategyLabel))
                  : null),

              // 决策 5A：推理强度、生效范围、收尾复核与完整设置入口折入「更多全局选项」
              h('div', { className: 'ca-popSection' },
                h('button', {
                  type: 'button',
                  className: 'ca-foldBtn',
                  'data-action': 'toggle-global-more',
                  'aria-expanded': globalMoreOpen,
                  onClick: function () { setGlobalMoreOpen(!globalMoreOpen) },
                },
                h('span', { className: 'ca-foldBtnLeft' },
                  h('span', null, t.globalMoreToggle),
                  h('span', { className: 'ca-foldSub' }, t.globalMoreSummary)),
                h('span', { className: 'ca-foldArrow', 'data-open': globalMoreOpen ? 'true' : 'false', 'aria-hidden': 'true' }, '▸')),
                globalMoreOpen
                  ? h('div', { className: 'ca-foldBody', 'data-global-more-body': 'true' },
                    hasModel && effortChoices.length > 1
                      ? renderEffortStrip(t, effortChoices, effort, locked || !enabled, chooseEffort)
                      : null,
                    h('div', null,
                      h('div', { className: 'ca-popSectionHead', style: { marginBottom: '4px' } },
                        h('span', null, t.scope),
                        scopeMode === 'selected'
                          ? h('button', {
                            type: 'button',
                            className: 'ca-popMiniBtn',
                            'data-action': 'capsule-manage-main',
                            disabled: locked,
                            onClick: function () {
                              setQuery('')
                              setSelectedTab(null)
                              setPane('main-models')
                            },
                          }, t.capsuleManageMain + ' ›')
                          : null),
                      h('div', { className: 'ca-popSegTwo', role: 'group', 'aria-label': t.scope },
                        h('button', {
                          type: 'button',
                          className: 'ca-popSegBtn',
                          'data-capsule-scope': 'all',
                          'data-active': scopeMode === 'all' ? 'true' : 'false',
                          disabled: locked,
                          onClick: function () { chooseScope('all') },
                        }, t.capsuleAllModels),
                        h('button', {
                          type: 'button',
                          className: 'ca-popSegBtn',
                          'data-capsule-scope': 'selected',
                          'data-active': scopeMode === 'selected' ? 'true' : 'false',
                          disabled: locked,
                          onClick: function () { chooseScope('selected') },
                        }, t.capsuleSelectedPrefix + mainModels.length + t.capsuleSelectedSuffix))),
                    h('div', { className: 'ca-popSectionHead' },
                      h('span', null, t.finalReview),
                      h('button', {
                        type: 'button',
                        className: 'ca-switch',
                        role: 'switch',
                        'aria-checked': finalReview,
                        'aria-label': t.finalReview,
                        'data-on': finalReview ? 'true' : 'false',
                        'data-final-review': finalReview ? 'true' : 'false',
                        title: t.finalReviewHint,
                        disabled: locked || !enabled,
                        onClick: toggleFinalReview,
                      }, h('span', { className: 'ca-knob' }))),
                    hasPluginNav
                      ? h('button', {
                        type: 'button',
                        className: 'ca-popMiniBtn ca-fullWidthBtn',
                        'data-action': 'open-full-settings',
                        onClick: function () {
                          setOpen(false)
                          setPane('home')
                          openFullSettings()
                        },
                      }, t.globalOpenFullSettings)
                      : h('div', { className: 'ca-hint', style: { marginTop: 0 } }, t.globalFullSettingsFallback))
                  : null),

              unavailable ? h('div', { className: 'ca-menuNotice' }, t.unavailable) : null,
              failed ? h('div', { className: 'ca-error' }, t.failed) : null)
            }
          }

          var footerText = ''
          var activityNode = null
          var capsuleBudgetExceeded = false
          if (statsState.status === 'ready' && statsState.data && Array.isArray(statsState.data.activeRequests)) {
            var activeRequests = statsState.data.activeRequests
            if (activeRequests.length > 0) {
              activityNode = h('div', { className: 'ca-popSection ca-activitySection', 'data-activity-count': activeRequests.length },
                h('div', { className: 'ca-popSectionHead' }, t.statsActivityTitle),
                activeRequests.map(function (item) {
                  var stateLabel = item.activity === 'quiet' ? t.statsActivityQuiet : t.statsActivityActive
                  return h('div', { className: 'ca-activityRow', key: item.requestId, 'data-activity': item.activity || 'active' },
                    h('span', { className: 'ca-activityState' }, stateLabel),
                    h('span', { className: 'ca-activityMeta' }, (item.channel || '') + ' · ' + (item.route || '') + ' · ' + formatDurationMs(item.elapsedMs || 0)))
                }))
            }
          }
          if (statsState.status === 'ready' && statsState.data) {
            capsuleBudgetExceeded = Boolean(statsState.data.budget && statsState.data.budget.exceeded === true)
            var calls = typeof statsState.data.totalCalls === 'number' ? statsState.data.totalCalls : 0
            if (calls > 0) {
              var prefix = statsState.scope === 'global' ? (t.capsuleStatsGlobalPrefix || t.capsuleStatsPrefix) : t.capsuleStatsPrefix
              var parts = [prefix + calls + t.capsuleStatsCalls]
              if (typeof statsState.data.totalDurationMs === 'number' && statsState.data.totalDurationMs > 0) {
                parts.push(formatDurationMs(statsState.data.totalDurationMs / calls))
              }
              if (typeof statsState.data.totalTokens === 'number' && statsState.data.totalTokens > 0) {
                parts.push(statsState.data.totalTokens + ' tok')
              }
              if (capsuleBudgetExceeded) parts.push(t.capsuleBudgetStopped)
              footerText = parts.join(' · ')
            } else {
              footerText = capsuleBudgetExceeded ? t.capsuleBudgetStopped : t.capsuleStatsEmpty
            }
          }

          var popDialog = h('div', {
            ref: popRef,
            className: 'ca-popover',
            role: 'dialog',
            'aria-label': t.menuPanelTitle,
            'data-advisor-popover': 'true',
            style: popPos !== null ? { left: popPos.left + 'px', top: popPos.top + 'px' } : undefined,
            onKeyDown: function (event) {
              if (event.key === 'Escape' || event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Tab') {
                event.stopPropagation()
              }
            },
          },
          h('div', { className: 'ca-popHeader' }, headerLeft, headerRight),
          tabsNode,
          bodyNode,
          activityNode,
          footerText !== '' && pane === 'home'
            ? h('div', {
              className: 'ca-popFooter',
              'data-capsule-stats': 'true',
              'data-budget-exceeded': capsuleBudgetExceeded ? 'true' : undefined,
            },
            h('span', null, footerText))
            : null)

          popoverNode = typeof createPortal === 'function' && typeof document !== 'undefined' && document.body
            ? createPortal(popDialog, document.body)
            : popDialog
        }

        return h('div', {
          ref: wrapRef,
          className: 'ca-capsuleWrap',
          'data-advisor-capsule': 'true',
          'data-advisor-open': open ? 'true' : 'false',
          'data-session-override': sessionOverrideActive ? 'true' : 'false',
        },
        h('button', {
          ref: triggerRef,
          type: 'button',
          className: 'ca-capsule',
          'data-state': capsuleState,
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          'aria-label': capsuleAria,
          title: capsuleTitle,
          'data-session-override': sessionOverrideActive ? 'true' : 'false',
          disabled: props !== undefined && props !== null && props.locked === true,
          onMouseDown: function (event) { event.preventDefault() },
          onClick: toggleOpen,
        },
        h('span', { className: 'ca-capsuleIcon' }, renderBotIcon()),
        h('span', { className: 'ca-capsuleProvider' },
          h('span', { className: 'ca-capsuleLabel' }, t.capsuleLabel),
          effectiveEnabled
            ? h('span', { className: 'ca-capsuleModel' }, '· ' + (hasEffectiveModel ? effectiveDisplayName : t.menuNone))
            : (globalEnabled && sessionPaused
              ? h('span', { className: 'ca-capsuleModel' }, '· ' + t.capsuleSessionPausedShort)
              : null)),
        sessionActiveOverrideDot
          ? h('span', {
            className: 'ca-capsuleOverrideDot',
            'data-session-override-dot': 'true',
            'aria-label': t.capsuleOverrideDotAria,
          })
          : null,
        h('span', { className: 'ca-capsuleCaret' + (open ? ' ca-capsuleCaretOpen' : ''), 'aria-hidden': 'true' }, renderCaretIcon())),
        popoverNode)
      }
    }

    // ---- client-src/review-row.js ----
    // consult-advisor 交付前审阅消息折叠行与回合修订尾注（由 scripts/build-client.mjs 拼入 client.js）。

    var ADVISOR_REVIEW_SOURCE_KIND = 'plugin:consult-advisor'
    var ADVISOR_REVIEW_OPENING_TAG = '<advisor-review>'
    var ADVISOR_REVIEW_CLOSING_TAG = '</advisor-review>'
    var ADVISOR_REVIEW_DEF_KIND = 'advisor-review'
    var ADVISOR_REVIEW_NODE_KIND = 'advisor-review'
    var ADVISOR_REVIEW_TAIL_ID = 'consult-advisor'
    function extractMessageText(content) {
      if (!Array.isArray(content)) return ''
      var out = ''
      for (var i = 0; i < content.length; i++) {
        var block = content[i]
        if (block && block.type === 'text' && typeof block.text === 'string') {
          out += block.text
        }
      }
      return out
    }

    function isAdvisorReviewMessageEvent(event) {
      if (!event || typeof event !== 'object') return false
      if (event.type !== 'user/message') return false
      if (event.surfaceOp !== 'append') return false
      var data = event.data
      if (!data || typeof data !== 'object') return false
      var source = data.source
      if (!source || typeof source !== 'object' || source.kind !== ADVISOR_REVIEW_SOURCE_KIND) return false
      var text = extractMessageText(data.content)
      return text.trimStart().indexOf(ADVISOR_REVIEW_OPENING_TAG) === 0
    }

    function extractAdviceBody(text) {
      if (typeof text !== 'string') return ''
      // 与服务端边界净化保持同一口径：匹配首个开标签与最后一个闭合标签（允许闭合标签含空白/换行）。
      var openMatch = /<advice(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>/i.exec(text)
      if (openMatch) {
        var bodyStart = openMatch.index + openMatch[0].length
        var closeRe = /<\/advice\s*>/gi
        var lastClose = -1
        var m
        while ((m = closeRe.exec(text)) !== null) {
          if (m.index >= bodyStart) lastClose = m.index
        }
        if (lastClose >= bodyStart) {
          return text.slice(bodyStart, lastClose).trim()
        }
      }
      var trimmed = text.trim()
      if (trimmed.indexOf(ADVISOR_REVIEW_OPENING_TAG) === 0) {
        trimmed = trimmed.slice(ADVISOR_REVIEW_OPENING_TAG.length)
      }
      var closeReviewRe = /<\/advisor-review\s*>/gi
      var lastReviewClose = -1
      var rm
      while ((rm = closeReviewRe.exec(trimmed)) !== null) {
        lastReviewClose = rm.index
      }
      if (lastReviewClose !== -1) {
        trimmed = trimmed.slice(0, lastReviewClose)
      }
      return trimmed.trim()
    }

    function parseReviewSummaryMeta(summary) {
      if (typeof summary !== 'string') return { route: '', outcome: 'advice', hasOutcome: false, unresolved: null, disagreed: 0 }
      var routeMatch = summary.match(/route=([^,)\s]+)/)
      var outcomeMatch = summary.match(/outcome=([^,)\s]+)/)
      var unresolvedMatch = summary.match(/unresolved=(\d+)/)
      var disagreedMatch = summary.match(/disagreed=(\d+)/)
      return {
        route: routeMatch ? routeMatch[1] : '',
        outcome: outcomeMatch ? outcomeMatch[1] : 'advice',
        hasOutcome: outcomeMatch !== null,
        unresolved: unresolvedMatch ? Number(unresolvedMatch[1]) : null,
        disagreed: disagreedMatch ? Number(disagreedMatch[1]) : 0,
      }
    }

    /**
     * 从正文里读出失败类别（`<failure kind="...">`，由 `src/review.js` 写入）。
     * @param {unknown} text 消息正文。
     * @returns {string} 失败类别；没有则空串。
     */
    function extractFailureKind(text) {
      if (typeof text !== 'string') return ''
      var match = text.match(/<failure\s+kind="([^"\r\n]{1,64})"/)
      return match ? match[1] : ''
    }

    /**
     * 取出失败提示的正文（`<failure>` 与 `</failure>` 之间），没有就返回空串。
     * @param {unknown} text 消息正文。
     * @returns {string} 失败说明。
     */
    function extractFailureBody(text) {
      if (typeof text !== 'string') return ''
      var open = text.indexOf('<failure')
      var close = text.lastIndexOf('</failure>')
      if (open === -1 || close <= open) return ''
      var tagEnd = text.indexOf('>', open)
      if (tagEnd === -1 || tagEnd >= close) return ''
      return text.slice(tagEnd + 1, close).trim()
    }

    /**
     * 判定这一行的结局：**结构化优先，兼容旧文本**。
     *
     * 顺序固定：
     * 1. `source.outcome`（宿主透传的结构化结局）；
     * 2. `source.summary` 里的 `outcome=`（现行 notice 摘要，语言无关）；
     * 3. 正文标记：`<failure kind=…>` → 失败；`[Partial review:` → 不完整；
     * 4. 都没有就按「有建议」处理（老版本只发过建议）。
     *
     * 失败与不完整必须与「有建议」分开：把「顾问没应答」显示成「已附意见」，
     * 用户就会把一次调用失败读成「顾问看过没问题」。
     * @param {object} source 消息的 source 对象。
     * @param {string} text 消息正文。
     * @returns {{outcome: string, failureKind: string}} 结局与失败类别。
     */
    function resolveReviewOutcome(source, text) {
      var structured = source && typeof source.outcome === 'string' ? source.outcome.trim() : ''
      var failureKind = extractFailureKind(text)
      var meta = parseReviewSummaryMeta(source && typeof source.summary === 'string' ? source.summary : '')
      var unresolved = source && typeof source.unresolved === 'number' && Number.isFinite(source.unresolved) && source.unresolved >= 0
        ? Math.floor(source.unresolved)
        : meta.unresolved
      var disagreed = source && typeof source.disagreed === 'number' && Number.isFinite(source.disagreed) && source.disagreed >= 0
        ? Math.floor(source.disagreed)
        : meta.disagreed
      if (structured === 'disposition' || (structured === 'audit' && meta.outcome === 'disposition')) {
        return { outcome: 'disposition', failureKind: '', unresolved: unresolved, disagreed: disagreed }
      }
      if (structured === 'audit') {
        return { outcome: 'audit', failureKind: '', unresolved: unresolved, disagreed: 0 }
      }
      if (structured === 'failed' || structured === 'partial' || structured === 'advice' || structured === 'no_concerns') {
        return { outcome: structured, failureKind: failureKind, unresolved: null, disagreed: 0 }
      }
      if (meta.hasOutcome && (meta.outcome === 'failed' || meta.outcome === 'partial' || meta.outcome === 'audit' || meta.outcome === 'disposition')) {
        return { outcome: meta.outcome, failureKind: failureKind, unresolved: unresolved, disagreed: meta.outcome === 'disposition' ? disagreed : 0 }
      }
      if (failureKind !== '' || (typeof text === 'string' && text.indexOf('</failure>') !== -1)) {
        return { outcome: 'failed', failureKind: failureKind, unresolved: null, disagreed: 0 }
      }
      if (typeof text === 'string' && text.indexOf('[Partial review:') !== -1) {
        return { outcome: 'partial', failureKind: '', unresolved: null, disagreed: 0 }
      }
      return { outcome: meta.outcome, failureKind: '', unresolved: null, disagreed: 0 }
    }

    /**
     * 取出这条建议的**决策 id**（关联令牌）。
     *
     * 令牌由宿主在注入审阅消息时写进 `source.decisionId`：它是决策日志里那条
     * `decision` 记录的 id。客户端点「忽略」时把它原样回传，宿主就能把
     * 「用户明说不采纳」挂到**正确的**那条建议上。
     *
     * 令牌里只有 id，**没有建议正文**。
     * @param {unknown} source 消息的 source 对象。
     * @returns {string} 决策 id；没有则是空串。
     */
    function extractDecisionId(source) {
      if (!source || typeof source !== 'object') return ''
      var value = source.decisionId
      return typeof value === 'string' ? value.trim() : ''
    }

    function firstLinePreview(text, maxChars) {
      var limit = typeof maxChars === 'number' && maxChars > 0 ? maxChars : 88
      if (typeof text !== 'string') return ''
      var lines = text.split(/\r?\n/)
      var picked = ''
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim()
        if (line.length > 0) {
          picked = line
          break
        }
      }
      if (!picked) return ''
      return picked.length <= limit ? picked : picked.slice(0, limit - 1) + '…'
    }

    function createAdvisorReviewDefinition() {
      return {
        kind: ADVISOR_REVIEW_DEF_KIND,
        target: 'chat',
        match: function (event) {
          if (!isAdvisorReviewMessageEvent(event)) return null
          var id = event.data && event.data.id !== undefined && event.data.id !== null
            ? String(event.data.id)
            : ''
          if (!id) return null
          return { id: id, role: 'start', exclusive: true }
        },
        start: function (_context, match) {
          var event = match && match.event
          if (!event || event.type !== 'user/message') {
            throw new Error('advisor-review start requires user/message')
          }
          var data = event.data
          var source = data.source || {}
          var text = extractMessageText(data.content)
          var meta = parseReviewSummaryMeta(source.summary)
          var resolved = resolveReviewOutcome(source, text)
          var adviceBody = extractAdviceBody(text)
          var failureBody = resolved.outcome === 'failed' ? extractFailureBody(text) : ''
          return {
            id: String(data.id),
            seq: event.seq,
            time: event.time,
            route: meta.route,
            outcome: resolved.outcome,
            failureKind: resolved.failureKind,
            unresolved: resolved.unresolved,
            disagreed: resolved.disagreed || 0,
            failed: resolved.outcome === 'failed',
            partial: resolved.outcome === 'partial',
            summary: typeof source.summary === 'string' ? source.summary : '',
            // 失败行显示的是**失败原因**，不是「建议」：正文里没有 `<advice>`，
            // 硬套建议解析会把运行时声明当成顾问意见展示出来。
            advice: failureBody !== '' ? failureBody : adviceBody,
            decisionId: extractDecisionId(source),
          }
        },
        update: function (context) {
          return context.state
        },
        buildViewNode: function (context) {
          if (!context || !context.state) return null
          var location = (context.start && context.start.location)
            || (context.matches && context.matches[0] && context.matches[0].location)
            || { kind: 'unresolved' }
          return {
            key: context.key,
            id: context.id,
            kind: ADVISOR_REVIEW_NODE_KIND,
            target: 'chat',
            anchorSeq: context.state.seq,
            location: location,
            // groupTree 'turn'：这一行留在本回合内、但站在回合过程折叠区之外。
            // 不给 groupTree 的话，宿主会把它并进「已调用工具」那一组过程折叠里，
            // 折叠状态下整行看不见（真机验收实测：尾注在、折叠行不在）。
            groupTree: 'turn',
            visibility: 'visible',
            data: context.state,
          }
        },
      }
    }

    function selectAdvisorReviewKeys(snapshot, turnNumber) {
      if (!snapshot || !snapshot.locations || typeof snapshot.locations.getTurn !== 'function' || !snapshot.nodes) {
        return ''
      }
      var keys = snapshot.locations.getTurn(turnNumber)
      if (!keys || typeof keys.length !== 'number') return ''
      var matched = []
      for (var i = 0; i < keys.length; i++) {
        var key = keys[i]
        var node = snapshot.nodes.get(key)
        if (node && node.kind === ADVISOR_REVIEW_NODE_KIND && node.data) {
          matched.push(key)
        }
      }
      return matched.join('\n')
    }

    function hasAssistantReplyBlocks(blocks) {
      if (!Array.isArray(blocks)) return false
      for (var i = 0; i < blocks.length; i++) {
        var block = blocks[i]
        if (!block) continue
        if (block.kind === 'text' && typeof block.text === 'string' && block.text.trim() !== '') return true
        if (block.kind !== 'text' && block.kind !== 'reasoning') return true
      }
      return false
    }

    function hasPostReviewAssistant(snapshot, turnNumber) {
      if (!snapshot || !snapshot.locations || typeof snapshot.locations.getTurn !== 'function' || !snapshot.nodes) {
        return false
      }
      var keys = snapshot.locations.getTurn(turnNumber)
      if (!keys || typeof keys.length !== 'number') return false
      var lastReviewSeq = -1
      var nodes = []
      for (var i = 0; i < keys.length; i++) {
        var node = snapshot.nodes.get(keys[i])
        if (!node) continue
        nodes.push(node)
        // 处置回执行挂在 turn/end 之后，不是等待主模型回应的意见行；计算「主模型是否回应过」时跳过它。
        var nodeOutcome = node.data && typeof node.data.outcome === 'string' ? node.data.outcome : ''
        if (node.kind === ADVISOR_REVIEW_NODE_KIND
          && nodeOutcome !== 'disposition'
          && typeof node.anchorSeq === 'number'
          && node.anchorSeq > lastReviewSeq) {
          lastReviewSeq = node.anchorSeq
        }
      }
      if (lastReviewSeq < 0) return false
      for (var j = 0; j < nodes.length; j++) {
        var item = nodes[j]
        if (item.kind === 'assistant-step'
          && typeof item.anchorSeq === 'number'
          && item.anchorSeq > lastReviewSeq
          && item.data
          && hasAssistantReplyBlocks(item.data.blocks)) {
          return true
        }
      }
      return false
    }

    function countAdvisorReviewFailures(snapshot, turnNumber) {
      if (!snapshot || !snapshot.locations || typeof snapshot.locations.getTurn !== 'function' || !snapshot.nodes) {
        return 0
      }
      var keys = snapshot.locations.getTurn(turnNumber)
      if (!keys || typeof keys.length !== 'number') return 0
      var failed = 0
      for (var i = 0; i < keys.length; i++) {
        var node = snapshot.nodes.get(keys[i])
        if (node && node.kind === ADVISOR_REVIEW_NODE_KIND && node.data && node.data.outcome === 'failed') {
          failed += 1
        }
      }
      return failed
    }

    function createAdvisorReviewComponents(deps) {
      var h = deps.h
      var useState = deps.useState
      var useLang = deps.useLang

      function renderReviewIcon(size) {
        var px = size || 13
        return h('svg', {
          viewBox: '0 0 16 16',
          width: px,
          height: px,
          fill: 'none',
          'aria-hidden': 'true',
          className: 'ca-reviewIcon',
        },
        h('rect', { x: 2.5, y: 4.5, width: 11, height: 8.5, rx: 2.5, stroke: 'currentColor', strokeWidth: 1.5 }),
        h('path', { d: 'M8 2v2.5M6 8.5h.01M10 8.5h.01M6.2 10.7h3.6', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }))
      }

      function renderChevron(open) {
        return h('svg', {
          viewBox: '0 0 16 16',
          width: 12,
          height: 12,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.75,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          className: 'ca-reviewChevron',
          style: { transform: open ? 'rotate(90deg)' : 'rotate(0deg)' },
        },
        h('path', { d: 'M6 4l4 4-4 4' }))
      }

      function AdvisorReviewRow(props) {
        var openState = useState(false)
        var open = openState[0]
        var setOpen = openState[1]
        var noticeState = useState('')
        var notice = noticeState[0]
        var setNotice = noticeState[1]
        var lang = useLang()
        var data = props && props.node && props.node.data ? props.node.data : null
        if (!data) return null
        var outcome = typeof data.outcome === 'string' && data.outcome !== '' ? data.outcome : 'advice'
        // 失败行**单列**：标题说「本轮未给出意见」，不给「引用 / 忽略」——
        // 没有建议可引用，也没有一条建议可供用户表态忽略。
        var failed = outcome === 'failed'
        var partial = outcome === 'partial'
        var isAudit = outcome === 'audit'
        var isDisposition = outcome === 'disposition'
        var unresolved = typeof data.unresolved === 'number' && Number.isFinite(data.unresolved) ? data.unresolved : null
        var disagreed = typeof data.disagreed === 'number' && Number.isFinite(data.disagreed) && data.disagreed > 0
          ? Math.floor(data.disagreed)
          : 0
        var bodyText = data.advice || data.summary || ''
        var preview = firstLinePreview(bodyText, 88)
        var titleText = failed
          ? lang.reviewRowFailedTitle
          : partial
            ? lang.reviewRowPartialTitle
            : isAudit
              ? lang.reviewRowAuditTitle
              : isDisposition ? lang.reviewRowDispositionTitle : lang.reviewRowTitle
        var auditBadge = ''
        if ((isAudit || isDisposition) && unresolved !== null) {
          var disagreedText = isDisposition && disagreed > 0
            ? lang.reviewRowDisagreed.replace('{n}', String(disagreed))
            : ''
          if (unresolved > 0) {
            var unresolvedText = lang.reviewRowUnresolved.replace('{n}', String(unresolved))
            auditBadge = disagreedText !== '' ? (unresolvedText + ' · ' + disagreedText) : unresolvedText
          } else if (isDisposition) {
            auditBadge = disagreedText !== ''
              ? (lang.reviewRowAllResolved + ' · ' + disagreedText)
              : lang.reviewRowAllResolved
          }
        }
        var failureKind = typeof data.failureKind === 'string' ? data.failureKind : ''
        // 「忽略」需要关联令牌（决策 id）；没有令牌就不显示这个按钮——
        // 不能让用户点一个注定挂不上的动作。
        var decisionId = typeof data.decisionId === 'string' ? data.decisionId : ''
        var inputActions = props && props.inputActions ? props.inputActions : null
        var sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''

        /**
         * 「忽略」：把「用户明说不采纳这条建议」写回决策日志。
         *
         * 请求只带决策 id（关联令牌）与元数据，**不带建议正文**。
         */
        function onIgnore() {
          if (decisionId === '') return
          setNotice('pending')
          postReviewAction({
            action: 'ignore',
            decisionId: decisionId,
            sessionId: sessionId,
            route: data.route || '',
          }).then(function (result) {
            if (result && result.ok === true) {
              setNotice(result.status === 'not_recorded' ? 'ignored_unlogged' : 'ignored')
              return
            }
            setNotice('failed')
          })
        }

        /**
         * 「引用到输入框」：把这条建议的正文放进输入框（**不自动发送**）。
         *
         * 用的是宿主自己的 `inputActions.insertQuote`：它把文本作为一个原子引用块
         * 插入输入框（Markdown 引用），用户可以接着写自己的话再发出去。
         */
        function onQuote() {
          if (!inputActions || typeof inputActions.insertQuote !== 'function') {
            setNotice('failed')
            return
          }
          if (bodyText === '') {
            setNotice('failed')
            return
          }
          var inserted = inputActions.insertQuote(bodyText)
          setNotice(inserted === true ? 'quoted' : 'failed')
        }

        var noticeText = notice === 'pending' ? lang.reviewActionPending
          : notice === 'ignored' ? lang.reviewActionIgnored
          : notice === 'ignored_unlogged' ? lang.reviewActionIgnoredUnlogged
          : notice === 'quoted' ? lang.reviewActionQuoted
          : notice === 'failed' ? lang.reviewActionFailed
          : ''

        return h('div', {
          className: failed ? 'ca-reviewRow ca-reviewRowFailed'
            : partial ? 'ca-reviewRow ca-reviewRowPartial' : 'ca-reviewRow',
          'data-advisor-review-row': data.id || 'true',
          'data-advisor-review-outcome': outcome,
          'data-open': open ? 'true' : undefined,
        },
        h('button', {
          type: 'button',
          className: 'ca-reviewRowBtn',
          'aria-expanded': open,
          onClick: function () { setOpen(!open) },
        },
        renderReviewIcon(14),
        h('span', { className: 'ca-reviewTitle' }, titleText),
        data.route ? h('span', { className: 'ca-reviewSep', 'aria-hidden': 'true' }) : null,
        data.route ? h('span', { className: 'ca-reviewRoute', title: data.route }, data.route) : null,
        auditBadge !== '' ? h('span', { className: 'ca-reviewSep', 'aria-hidden': 'true' }) : null,
        auditBadge !== '' ? h('span', {
          className: (unresolved > 0 || (isDisposition && disagreed > 0)) ? 'ca-reviewFailureKind' : 'ca-reviewRoute',
          'data-advisor-audit-unresolved': String(unresolved),
          'data-advisor-audit-disagreed': String(disagreed),
        }, auditBadge) : null,
        failed && failureKind !== '' ? h('span', { className: 'ca-reviewSep', 'aria-hidden': 'true' }) : null,
        failed && failureKind !== '' ? h('span', {
          className: 'ca-reviewFailureKind',
          'data-advisor-review-failure-kind': failureKind,
          title: failureKind,
        }, lang.reviewRowFailureKind + lang.reviewRowFailureSep + failureKind) : null,
        !open && preview ? h('span', { className: 'ca-reviewSep', 'aria-hidden': 'true' }) : null,
        !open && preview ? h('span', { className: 'ca-reviewPreview' }, preview) : null,
        renderChevron(open)),
        open ? h('div', {
          className: 'ca-reviewBody',
          'data-advisor-review-body': 'true',
        }, bodyText) : null,
        open && !failed && !isDisposition && (decisionId !== '' || bodyText !== '') ? h('div', {
          className: 'ca-reviewActions',
          'data-advisor-review-actions': 'true',
        },
        bodyText !== '' ? h('button', {
          type: 'button',
          className: 'ca-reviewActionBtn',
          'data-advisor-review-action': 'quote',
          onClick: onQuote,
        }, lang.reviewActionQuote) : null,
        decisionId !== '' ? h('button', {
          type: 'button',
          className: 'ca-reviewActionBtn',
          'data-advisor-review-action': 'ignore',
          onClick: onIgnore,
        }, lang.reviewActionIgnore) : null,
        noticeText ? h('span', {
          className: 'ca-reviewActionNotice',
          'data-advisor-review-notice': notice,
        }, noticeText) : null) : null)
      }

      function AdvisorRevisionTail(props) {
        var state = useState(false)
        var open = state[0]
        var setOpen = state[1]
        var lang = useLang()
        var hasTurn = props && props.turn && typeof props.turn.turn === 'number' && typeof props.useChat === 'function'
        var turnNumber = hasTurn ? props.turn.turn : -1
        var keysStr = hasTurn
          ? props.useChat(function (snapshot) { return selectAdvisorReviewKeys(snapshot, turnNumber) })
          : ''
        var responded = hasTurn
          ? props.useChat(function (snapshot) { return hasPostReviewAssistant(snapshot, turnNumber) })
          : false
        var failedCount = hasTurn
          ? props.useChat(function (snapshot) { return countAdvisorReviewFailures(snapshot, turnNumber) })
          : 0
        var parts = keysStr ? keysStr.split('\n') : []
        var lastKey = parts.length > 0 ? parts[parts.length - 1] : ''
        var latestNode = hasTurn
          ? props.useChat(function (snapshot) {
            return lastKey && snapshot && snapshot.nodes ? snapshot.nodes.get(lastKey) : undefined
          })
          : undefined

        if (!hasTurn || !keysStr || !latestNode || !latestNode.data) return null
        var data = latestNode.data
        var adviceText = data.advice || data.summary || ''
        var outcome = typeof data.outcome === 'string' && data.outcome !== '' ? data.outcome : 'advice'
        var failed = outcome === 'failed'
        var partial = outcome === 'partial'
        var isAudit = outcome === 'audit'
        var isDisposition = outcome === 'disposition'
        var unresolved = typeof data.unresolved === 'number' && Number.isFinite(data.unresolved) ? data.unresolved : null
        var disagreed = typeof data.disagreed === 'number' && Number.isFinite(data.disagreed) && data.disagreed > 0
          ? Math.floor(data.disagreed)
          : 0
        var failureKind = typeof data.failureKind === 'string' ? data.failureKind : ''
        // 尾注**不许把失败说成已附意见**：失败与不完整各有自己的口径，
        // 「已按顾问意见修订」这类断言一律不再出现——「之后有助手回复」只说明主模型
        // 回应过，证明不了它按顾问意见改了什么。
        var labelText = failed
          ? lang.reviewTailFailed
          : partial
            ? lang.reviewTailPartial
            : isAudit
              ? lang.reviewTailAudit
              : isDisposition ? lang.reviewTailDisposition : lang.reviewTailReceived
        var tailAuditBadge = ''
        if ((isAudit || isDisposition) && unresolved !== null) {
          var tailDisagreedText = isDisposition && disagreed > 0
            ? lang.reviewRowDisagreed.replace('{n}', String(disagreed))
            : ''
          if (unresolved > 0) {
            var tailUnresolvedText = lang.reviewRowUnresolved.replace('{n}', String(unresolved))
            tailAuditBadge = tailDisagreedText !== '' ? (tailUnresolvedText + ' · ' + tailDisagreedText) : tailUnresolvedText
          } else if (isDisposition) {
            tailAuditBadge = tailDisagreedText !== ''
              ? (lang.reviewRowAllResolved + ' · ' + tailDisagreedText)
              : lang.reviewRowAllResolved
          }
        }
        var respondedText = !failed && responded ? lang.reviewTailResponded : ''
        var failuresChip = failedCount > 0 && !failed
          ? lang.reviewTailFailuresCount.replace('{n}', String(failedCount))
          : ''

        return h('div', {
          className: failed ? 'ca-revisionTail ca-revisionTailFailed' : 'ca-revisionTail',
          'data-advisor-revision-tail': 'true',
          'data-outcome': outcome,
          'data-responded': responded ? 'true' : 'false',
          'data-failures': String(failedCount),
        },
        h('div', { className: 'ca-revisionHeader' },
        renderReviewIcon(13),
        h('span', { className: 'ca-revisionLabel' }, labelText),
        tailAuditBadge !== '' ? h('span', { className: 'ca-reviewSep', 'aria-hidden': 'true' }) : null,
        tailAuditBadge !== '' ? h('span', {
          className: (unresolved > 0 || (isDisposition && disagreed > 0)) ? 'ca-reviewFailureKind' : 'ca-revisionRoute',
          'data-advisor-tail-unresolved': String(unresolved),
          'data-advisor-tail-disagreed': String(disagreed),
        }, tailAuditBadge) : null,
        respondedText ? h('span', { className: 'ca-reviewSep', 'aria-hidden': 'true' }) : null,
        respondedText ? h('span', { className: 'ca-revisionResponded' }, respondedText) : null,
        data.route ? h('span', { className: 'ca-reviewSep', 'aria-hidden': 'true' }) : null,
        data.route ? h('span', { className: 'ca-revisionRoute', title: data.route }, data.route) : null,
        failed && failureKind !== '' ? h('span', { className: 'ca-reviewSep', 'aria-hidden': 'true' }) : null,
        failed && failureKind !== '' ? h('span', {
          className: 'ca-reviewFailureKind',
          'data-advisor-review-failure-kind': failureKind,
          title: failureKind,
        }, lang.reviewRowFailureKind + lang.reviewRowFailureSep + failureKind) : null,
        parts.length > 1 ? h('span', { className: 'ca-revisionCount' }, '×' + parts.length) : null,
        failuresChip ? h('span', { className: 'ca-revisionFailures' }, failuresChip) : null,
        adviceText ? h('button', {
          type: 'button',
          className: 'ca-revisionToggle',
          'aria-expanded': open,
          onClick: function () { setOpen(!open) },
        }, open ? lang.reviewTailHide : (failed ? lang.reviewTailShowReason : lang.reviewTailShow)) : null),
        open && adviceText ? h('div', {
          className: 'ca-revisionBody',
          'data-advisor-revision-body': 'true',
        }, adviceText) : null)
      }

      return {
        AdvisorReviewRow: AdvisorReviewRow,
        AdvisorRevisionTail: AdvisorRevisionTail,
      }
    }

    // ---- client-src/entry.js ----
    // consult-advisor Cordis 浏览器侧入口装配（由 scripts/build-client.mjs 拼入 client.js）。

    /**
     * `models` 命名空间迟迟不到时，等多久就按「这台宿主没有它」收口。
     *
     * DSH 0.3.0-rc.1 把模型目录挪到了 `models` Remote 命名空间
     * （`remote.models.catalog()`），旧的 `remote.session.modelCatalog()`
     * 已从 session 命名空间移除。命名空间是客户端启动时**异步**挂上的，
     * 所以插件得给它一点时间；超过这个窗口还没到，就让界面给出明确的
     * 「服务未就绪」结论，而不是一直停在「读取中…」。
     */
    var MODELS_NAMESPACE_WAIT_MS = 1200

    function register(ctx) {
      if (typeof ctx.inject !== 'function') return
      ensureCss()

      // handles.catalogNamespace：`models` Remote 命名空间（0.3 起提供模型目录）。
      // handles.catalogState：该命名空间的来源状态（pending / ready / absent）。
      // handles.remoteVersion：远端状态的变化计数，供 useRemoteReady 当作
      // 「快照」使用——命名空间晚到时计数会变，依赖它的效果因此重跑并重拉目录。
      var handles = { locale: null, form: null, remote: null, catalogNamespace: null, commandsNamespace: null, pluginNavigation: null, catalogState: 'pending', remoteVersion: 0 }
      var localeListeners = new Set()
      var formListeners = new Set()
      var remoteListeners = new Set()
      var unsubLocale = null
      var unsubForm = null
      var modelsWaitTimer = null

      function notify(listeners) {
        listeners.forEach(function (fn) {
          try { fn() } catch (_error) {}
        })
      }

      function setLocale(next) {
        if (unsubLocale !== null) { unsubLocale(); unsubLocale = null }
        handles.locale = next
        if (next !== null && next !== undefined && typeof next.subscribe === 'function') {
          unsubLocale = next.subscribe(function () { notify(localeListeners) })
        }
        notify(localeListeners)
      }

      function setForm(next) {
        if (unsubForm !== null) { unsubForm(); unsubForm = null }
        handles.form = next
        if (next !== null && next !== undefined && typeof next.subscribe === 'function') {
          unsubForm = next.subscribe(function () { notify(formListeners) })
        }
        notify(formListeners)
      }

      function clearModelsWaitTimer() {
        if (modelsWaitTimer !== null) {
          if (typeof clearTimeout === 'function') clearTimeout(modelsWaitTimer)
          modelsWaitTimer = null
        }
      }

      function hasCatalogMethod(target) {
        if (target === null || target === undefined) return false
        try {
          return typeof target.catalog === 'function'
        } catch (_error) {
          return false
        }
      }

      function safeProp(target, key) {
        if (target === null || target === undefined) return undefined
        try {
          return target[key]
        } catch (_error) {
          return undefined
        }
      }

      function setRemote(next) {
        handles.remote = next
        // Cordis 4.2 的 `remote` Proxy 在仅 inject `['remote']` 时读取 `.models` 会同步抛错，
        // 所以必须用 safeProp 保护；仅当宿主把普通对象或已授权对象挂在 `remote` 上时才提前就绪。
        if (hasCatalogMethod(safeProp(next, 'models'))) {
          clearModelsWaitTimer()
          handles.catalogState = 'ready'
        }
        bumpRemoteVersion()
      }

      /**
       * 远端状态变化计数：命名空间晚到、`remote` 换了一个实例，都会让它 +1。
       *
       * 它是 useRemoteReady 的「快照」：值变了，依赖它的效果就重跑一次并重拉目录。
       */
      function bumpRemoteVersion() {
        handles.remoteVersion += 1
        notify(remoteListeners)
      }

      /**
       * 记录模型目录来源的状态，并唤醒等待它的界面。
       *
       * 'pending' → 'ready'（`models` 命名空间到位）或 'absent'（等到超时仍没有）。
       * @param {string} next 新的来源状态。
       */
      function setCatalogState(next) {
        if (handles.catalogState === next) return
        handles.catalogState = next
        bumpRemoteVersion()
      }

      function subscribeLocale(onChange) {
        localeListeners.add(onChange)
        return function () { localeListeners.delete(onChange) }
      }

      function subscribeForm(onChange) {
        formListeners.add(onChange)
        return function () { formListeners.delete(onChange) }
      }

      function subscribeRemote(onChange) {
        remoteListeners.add(onChange)
        return function () { remoteListeners.delete(onChange) }
      }

      // 会话级命令写入：复用宿主标准 commands Remote（随会话日志持久化，投影自动更新）。
      // 旧宿主或精简测试环境没有该命名空间时，界面明确禁用会话覆盖，不假装保存。
      function executeAdvisorCommand(sessionId, line) {
        var ns = handles.commandsNamespace
        if (typeof sessionId !== 'string' || sessionId === '' || !ns || typeof ns.execute !== 'function') {
          return Promise.resolve({ ok: false, reason: 'no_command_channel' })
        }
        try {
          return Promise.resolve(ns.execute(sessionId, line, [])).then(function (result) {
            if (result && result.ok === true) return { ok: true, value: result.value }
            var reason = result && result.error && typeof result.error.message === 'string' ? result.error.message : 'command_failed'
            return { ok: false, reason: reason }
          }).catch(function () { return { ok: false, reason: 'command_failed' } })
        } catch (_error) {
          return Promise.resolve({ ok: false, reason: 'command_failed' })
        }
      }

      ctx.inject(['locale'], function (scope) {
        setLocale(scope.locale)
        scope.effect(function () {
          return function () { setLocale(null) }
        }, 'consult-advisor: locale handle')
      })
      ctx.inject(['configForms'], function (scope) {
        setForm(scope.configForms.get(NS))
        scope.effect(function () {
          return function () { setForm(null) }
        }, 'consult-advisor: config form handle')
      })
      // 顶层只挂 `remote` 聚合服务：`remote.session` 仍是 0.3 的合法命名空间，
      // 但模型目录已改由 `models` 命名空间提供，硬依赖某个可能不存在（或晚到）
      // 的服务键会让整块客户端在宿主上装不起来。
      ctx.inject(['remote'], function (scope) {
        setRemote(scope.remote)
        scope.effect(function () {
          return function () { setRemote(null) }
        }, 'consult-advisor: remote handle')
      })

      // `models` 命名空间必须与 `remote` 同时声明在同一个 `ctx.inject` 里：
      // Cordis 4.2 严格校验嵌套服务访问权限，只有同时注入 `['remote', 'remote.models']`
      // 后，在该 scope 上读取 `scope.remote.models` 才合法且不会抛 `without inject`。
      ctx.inject(['remote', 'remote.models'], function (scope) {
        clearModelsWaitTimer()
        var directNs = safeProp(scope, 'remote.models')
        var scopedRemote = safeProp(scope, 'remote')
        var nestedNs = safeProp(scopedRemote, 'models')
        var ns = null
        if (hasCatalogMethod(nestedNs)) {
          ns = nestedNs
        } else if (hasCatalogMethod(directNs)) {
          ns = directNs
        } else if (hasCatalogMethod(scopedRemote)) {
          ns = scopedRemote
        }
        handles.catalogNamespace = ns
        setCatalogState('ready')
        scope.effect(function () {
          return function () {
            handles.catalogNamespace = null
            var fallbackReady = hasCatalogMethod(safeProp(handles.remote, 'models'))
            setCatalogState(fallbackReady ? 'ready' : 'absent')
          }
        }, 'consult-advisor: models namespace handle')
      })
      ctx.inject(['remote', 'remote.commands'], function (scope) {
        var direct = safeProp(scope, 'remote.commands')
        var nested = safeProp(safeProp(scope, 'remote'), 'commands')
        handles.commandsNamespace = direct && typeof direct.execute === 'function'
          ? direct
          : (nested && typeof nested.execute === 'function' ? nested : null)
        scope.effect(function () {
          return function () { handles.commandsNamespace = null }
        }, 'consult-advisor: commands namespace handle')
      })
      ctx.inject(['pluginNavigation'], function (scope) {
        var nav = safeProp(scope, 'pluginNavigation')
        handles.pluginNavigation = nav && typeof nav.openBundle === 'function' ? nav : null
        scope.effect(function () {
          return function () { handles.pluginNavigation = null }
        }, 'consult-advisor: plugin navigation handle')
      })
      if (handles.catalogState === 'pending' && typeof setTimeout === 'function') {
        modelsWaitTimer = setTimeout(function () {
          modelsWaitTimer = null
          setCatalogState('absent')
        }, MODELS_NAMESPACE_WAIT_MS)
        // Node 侧（测试）不让这个计时器吊住事件循环。
        if (modelsWaitTimer !== null && typeof modelsWaitTimer.unref === 'function') modelsWaitTimer.unref()
        if (typeof ctx.effect === 'function') {
          ctx.effect(function () {
            return function () { clearModelsWaitTimer() }
          }, 'consult-advisor: models wait timer')
        }
      }

      function readLang() {
        var locale = handles.locale
        if (locale === undefined || locale === null) return 'zh'
        try {
          return pickLang(locale.getSnapshot().active)
        } catch (_error) {
          return 'zh'
        }
      }

      function makeUseLang(useSyncExternalStore) {
        return function useLang() {
          return TEXT[typeof useSyncExternalStore === 'function' ? useSyncExternalStore(subscribeLocale, readLang) : readLang()]
        }
      }

      ctx.inject(['slots'], function (scope) {
        var slots = scope.slots
        var react
        try {
          react = require('react')
        } catch (error) {
          console.error('[consult-advisor] settings card skipped:', error)
          return
        }
        if (react === undefined || react === null || typeof react.createElement !== 'function') return
        var h = react.createElement
        var useSyncExternalStore = react.useSyncExternalStore
        var useState = react.useState
        var useEffect = react.useEffect
        var useLayoutEffect = typeof react.useLayoutEffect === 'function' ? react.useLayoutEffect : useEffect
        var useRef = typeof react.useRef === 'function'
          ? react.useRef
          : function (initial) { return useState({ current: initial })[0] }
        var createPortal = null
        try {
          var reactDom = require('react-dom')
          if (reactDom && typeof reactDom.createPortal === 'function') {
            createPortal = reactDom.createPortal
          }
        } catch (_error) {}

        function loadCatalog() {
          return loadCatalogFromRemote(handles.remote, handles.catalogNamespace)
        }

        var useLang = makeUseLang(useSyncExternalStore)

        function readForm() {
          var form = handles.form
          return form !== undefined && form !== null ? form.getSnapshot() : null
        }

        function useForm() {
          return typeof useSyncExternalStore === 'function' ? useSyncExternalStore(subscribeForm, readForm) : readForm()
        }

        /**
         * 目录来源是否可用。
         *
         * 返回**版本计数**（`handles.remoteVersion`）：命名空间晚到、`remote` 换了
         * 实例都会让它变化，依赖它的效果因此重跑一次并重拉目录。
         * 目录来源还没定下来时返回 0（未就绪），界面停在「读取中…」。
         *
         * @returns {number} 版本计数；0 表示未就绪。
         */
        function readRemote() {
          if (handles.catalogState === 'pending') return 0
          return handles.remoteVersion
        }

        function useRemoteReady() {
          return typeof useSyncExternalStore === 'function' ? useSyncExternalStore(subscribeRemote, readRemote) : readRemote()
        }

        function valueOf(snapshot) {
          return snapshot !== undefined && snapshot !== null && typeof snapshot.value === 'object' && snapshot.value !== null
            ? snapshot.value
            : {}
        }

        function mutateOps(form, ops) {
          if (form === undefined || form === null || typeof form.mutate !== 'function') return Promise.resolve(false)
          return form.mutate(ops).catch(function () { return false })
        }

        function write(form, field, value) {
          return mutateOps(form, [{ op: 'set', path: [field], value: value }])
        }

        function canOpenFullSettings() {
          return Boolean(handles.pluginNavigation && typeof handles.pluginNavigation.openBundle === 'function')
        }

        function openFullSettings() {
          if (!canOpenFullSettings()) return false
          try {
            handles.pluginNavigation.openBundle('dsh-consult-advisor')
            return true
          } catch (_error) {
            return false
          }
        }

        var browserHelpers = createCatalogBrowserHelpers(h)
        var sharedDeps = {
          h: h,
          useState: useState,
          useEffect: useEffect,
          useLayoutEffect: useLayoutEffect,
          useRef: useRef,
          useLang: useLang,
          useForm: useForm,
          useRemoteReady: useRemoteReady,
          getForm: function () { return handles.form },
          loadCatalog: loadCatalog,
          fetchStats: fetchStats,
          executeAdvisorCommand: executeAdvisorCommand,
          canOpenFullSettings: canOpenFullSettings,
          openFullSettings: openFullSettings,
          valueOf: valueOf,
          mutateOps: mutateOps,
          write: write,
          createPortal: createPortal,
          renderCatalogBrowser: browserHelpers.renderCatalogBrowser,
          renderEffortStrip: browserHelpers.renderEffortStrip,
        }

        var AdvisorSection = createAdvisorSection(sharedDeps)
        var AdvisorCapsule = createAdvisorCapsule(sharedDeps)

        slots.inject('settings.section', function () {
          return slots.register({
            name: 'settings.section',
            id: 'consult-advisor',
            order: 30,
            label: function () { return TEXT[pickLang((function () {
              try { return handles.locale.getSnapshot().active } catch (_error) { return 'zh' }
            })())].nav },
          }, AdvisorSection)
        })

        slots.inject('conversation.input.right', function () {
          return slots.register({
            name: 'conversation.input.right',
            id: 'consult-advisor',
            order: 30,
            label: function () { return TEXT[pickLang((function () {
              try { return handles.locale.getSnapshot().active } catch (_error) { return 'zh' }
            })())].capsuleLabel },
          }, AdvisorCapsule)
        })
      })

      ctx.inject(['slots', 'uiConversation'], function (scope) {
        var slots = scope.slots
        var uiConversation = scope.uiConversation
        var react
        try {
          react = require('react')
        } catch (_error) {
          return
        }
        if (react === undefined || react === null || typeof react.createElement !== 'function') return
        var h = react.createElement
        var useState = react.useState
        var useLang = makeUseLang(react.useSyncExternalStore)

        try {
          if (uiConversation && uiConversation.events && typeof uiConversation.events.register === 'function') {
            var definition = createAdvisorReviewDefinition()
            var disposeDefinition = uiConversation.events.register(definition)
            if (typeof disposeDefinition === 'function' && typeof scope.effect === 'function') {
              scope.effect(function () { return disposeDefinition }, 'consult-advisor: advisor-review definition')
            }
          }

          var reviewComponents = createAdvisorReviewComponents({
            h: h,
            useState: useState,
            useLang: useLang,
          })

          slots.inject('conversation.chat.node', function () {
            return slots.register({
              name: 'conversation.chat.node',
              key: ADVISOR_REVIEW_NODE_KIND,
            }, reviewComponents.AdvisorReviewRow)
          })

          slots.inject('conversation.chat.turnTail', function () {
            return slots.register({
              name: 'conversation.chat.turnTail',
              id: ADVISOR_REVIEW_TAIL_ID,
              order: 20,
            }, reviewComponents.AdvisorRevisionTail)
          })
        } catch (error) {
          console.error('[consult-advisor] review UI skipped:', error)
        }
      })
    }

    function apply(ctx) {
      try {
        register(ctx)
      } catch (error) {
        console.error('[consult-advisor] client half skipped:', error)
      }
    }

    exports.apply = apply
    exports.inject = []
    exports.__text = TEXT
    // 目录读取的四态（无数据 / 真实空目录 / 服务未就绪 / 调用异常失败）在界面上
    // 只有两种文案，因此单独导出原始读取结果，供测试逐态断言。
    exports.__catalog = {
      loadCatalogFromRemote: loadCatalogFromRemote,
      resolveCatalogNamespace: resolveCatalogNamespace,
    }
    exports.__reviewRow = {
      isAdvisorReviewMessageEvent: isAdvisorReviewMessageEvent,
      extractAdviceBody: extractAdviceBody,
      parseReviewSummaryMeta: parseReviewSummaryMeta,
      createAdvisorReviewDefinition: createAdvisorReviewDefinition,
      selectAdvisorReviewKeys: selectAdvisorReviewKeys,
      hasPostReviewAssistant: hasPostReviewAssistant,
    }

    return module.exports
  },
})
