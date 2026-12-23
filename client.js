// GENERATED FILE — DO NOT EDIT DIRECTLY.
// Edit modules in client-src/ and run `npm run build:client`.
//
// consult-advisor 的浏览器半边：精简设置页「顾问」小节（四项全局高级配置）+ 对话框底部「顾问」胶囊。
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
        enabledHint: '全局关闭会暂停所有对话的顾问外发（硬刹车）。每个新对话仍需在本对话内单独配置模型并启用。',
        enabledHintNeedModel: '先选择顾问模型；选择模型后开启',
        reenableHint: '该对话来自旧版升级，已按失败关闭暂停派发；请在本对话重新开启一次顾问。',
        model: '顾问模型',
        modelHint: '不设默认顾问，也不跨对话继承模型；每个新对话必须在本对话内单独配置顾问模型。请选择与主模型不同的模型；同一路由会自动跳过。',
        pickModel: '选择模型',
        changeModel: '更换模型',
        collapsePicker: '收起列表',
        lastRemembered: '已关闭（全局模型配置：',
        lastRememberedEnd: '）',
        effort: '推理强度',
        effortHint: '仅作用于顾问模型；留空表示用该适配器的默认档位。',
        effortDefault: '默认',
        thinkingDepth: '思考深度',
        thinkingDepthHint: '仅作用于本对话的顾问；默认档位继承全局或适配器默认。',
        thinkingDepthUnavailable: '该模型未声明可用的思考深度档位。',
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
        strategyMinimaxHint: '关键节点复核',
        strategyBreakthrough: '疑难会诊',
        strategyBreakthroughShort: '会诊',
        strategyBreakthroughHint: '遇难题请顾问',
        strategyProactive: '定时巡检',
        strategyProactiveShort: '巡检',
        strategyProactiveHint: '定时巡查',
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
        sessionModelLabel: '顾问模型',
        sessionPickModel: '固定模型…',
        sessionInheritModel: '清除本对话模型',
        sessionReset: '全部恢复跟随全局',
        sessionUnavailable: '当前未识别到会话，无法设置本对话覆盖。',
        capsuleGlobalHint: '以下为全局设置；顾问模型不跨对话继承，每个新对话须在本对话内单独配置。',
        capsuleSessionPausedShort: '本对话已关',
        capsuleStatusOn: '已开启',
        capsuleStatusSessionOff: '本对话已关',
        capsuleStatusGlobalOff: '全局已关闭',
        capsuleStatusNoModel: '未选模型',
        capsuleStatusReenable: '迁移待重开',
        capsuleTabSession: '本对话',
        capsuleTabGlobal: '全局设置',
        sessionEffectiveAllDefault: '本对话生效 · 使用全局设置（模型须本对话配置）',
        sessionEffectiveCustomCount: '当前生效 · {n} 项仅本对话',
        sessionEffectivePausedTitle: '本对话未启用',
        sessionEnableToggleLabel: '启用顾问',
        sessionPausedOnlyHint: '默认关闭；打开后仅在本对话启用',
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
        globalModelLabel: '全局顾问模型（不跨对话继承）',
        globalStrategyLabel: '默认协作模式',
        globalCrossScopeModelHint: '本对话已单独设为「{value}」，修改此处不会影响本对话。',
        globalCrossScopeStrategyHint: '本对话已单独设为「{value}」，修改此处不会影响本对话。',
        globalMoreToggle: '更多全局选项',
        globalMoreSummary: '推理强度 · 生效范围 · 收尾复核',
        globalOpenFullSettings: '打开完整设置（隐私、脱敏、预算）↗',
        globalFullSettingsFallback: '隐私、脱敏与预算请在左侧「设置 → 顾问」中调整。',
        globalPickModelTitle: '选择全局顾问模型（不跨对话继承）',
        sessionPickModelTitle: '选择本对话顾问模型',
        capsuleOverrideDotAria: '本对话有自定义覆盖',
        sessionRetainedEnabledOn: '启停=开',
        sessionRetainedEnabledOff: '启停=关',
        sessionRetainedStrategy: '策略={value}',
        sessionRetainedModel: '模型={value}',
        capsuleAriaOn: '顾问已开启，点击打开设置面板',
        capsuleAriaOff: '顾问未开启，点击打开设置面板',
        capsuleAriaNoModel: '顾问已开启但未选择模型，点击选择模型',
        capsuleAriaReenable: '顾问迁移待重开，点击打开设置面板',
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
        heroPausedPrefix: '已暂停（全局模型配置：',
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
        advancedHint: '独立复核、上下文覆盖、图片上限与 Token 预算。默认值适合多数使用；改动写入全局设置，模型与启用状态须在每个对话内单独配置。',
        contextStrategy: '上下文覆盖策略',
        contextStrategyHint: '智能档按模型窗口自适应；经济档收紧证据；完整档更积极保留长证据。',
        contextStrategyEconomy: '经济',
        contextStrategySmart: '智能',
        contextStrategyComplete: '完整',
        modelContextWindow: '模型上下文窗口',
        modelContextWindowHint: '手工声明顾问模型的窗口（Token）；0 表示自动读取宿主目录。',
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
        settingsIntro: '日常开关、模型、思考深度、协作模式、收尾复核在输入框旁的顾问胶囊里设置。',
        settingsAdvancedGroup: '高级选项',
        settingsConfirmHint: '开启时常规外发先展示预览卡；关闭后静默发送。独立复核与多批计划仍强制确认。',
        settingsRedactLabel: '脱敏',
        settingsPrivacyHint: '完整档含对话与工具输出；仅对话文字档只发用户与助手文字。',
        settingsPrivacyFull: '完整（full）',
        settingsPrivacySummary: '仅对话文字',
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
        silentSendStatus: '静默外发已开启：常规工具、定时巡检与收尾复核会直接发送对话，不再逐次确认。仍强制确认：显式独立复核（/advisor audit），以及可行的多批工具计划（整份计划确认一次）。',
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
        enabledHint: 'Turning this off blocks advisor dispatch in every conversation (global hard brake). Each new chat still needs its own advisor model and must be enabled there.',
        enabledHintNeedModel: 'Pick a model first; then enable.',
        reenableHint: 'This chat was migrated from an older version and is paused fail-closed. Re-enable the advisor once in this chat.',
        model: 'Advisor model',
        modelHint: 'No default advisor and no model inheritance across chats. Each new chat must configure its own advisor model. Choose a model different from the main model; the same route is skipped.',
        pickModel: 'Pick model',
        changeModel: 'Change',
        collapsePicker: 'Close',
        lastRemembered: 'Off (global model setting: ',
        lastRememberedEnd: ')',
        effort: 'Reasoning effort',
        effortHint: 'Applies only to the advisor model. Empty uses the adapter default.',
        effortDefault: 'Default',
        thinkingDepth: 'Thinking depth',
        thinkingDepthHint: 'Applies only to the advisor in this conversation. Default inherits the global setting or adapter default.',
        thinkingDepthUnavailable: 'This model declares no thinking-depth levels.',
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
        strategyMinimaxHint: 'Key checkpoints',
        strategyBreakthrough: 'Hard-Case Consult',
        strategyBreakthroughShort: 'Consult',
        strategyBreakthroughHint: 'Hard problems',
        strategyProactive: 'Periodic Patrol',
        strategyProactiveShort: 'Patrol',
        strategyProactiveHint: 'Periodic checks',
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
        sessionModelLabel: 'Advisor model',
        sessionPickModel: 'Pin model…',
        sessionInheritModel: 'Clear this chat model',
        sessionReset: 'Reset all to global',
        sessionUnavailable: 'No current session is available for per-chat overrides.',
        capsuleGlobalHint: 'Below are global settings. Advisor models are not inherited across chats; configure each new chat under "This chat".',
        capsuleSessionPausedShort: 'off here',
        capsuleStatusOn: 'On',
        capsuleStatusSessionOff: 'Off here',
        capsuleStatusGlobalOff: 'Global off',
        capsuleStatusNoModel: 'No model',
        capsuleStatusReenable: 'Re-enable required',
        capsuleTabSession: 'This chat',
        capsuleTabGlobal: 'Global settings',
        sessionEffectiveAllDefault: 'Active in this chat · Using global settings (model configured here)',
        sessionEffectiveCustomCount: 'Active · {n} custom here',
        sessionEffectivePausedTitle: 'Off in this chat',
        sessionEnableToggleLabel: 'Enable advisor',
        sessionPausedOnlyHint: 'Off by default; turning it on applies to this chat only',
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
        globalModelLabel: 'Global advisor model (not inherited)',
        globalStrategyLabel: 'Default collaboration mode',
        globalCrossScopeModelHint: 'This chat uses "{value}"; changing this will not affect it.',
        globalCrossScopeStrategyHint: 'This chat uses "{value}"; changing this will not affect it.',
        globalMoreToggle: 'More global options',
        globalMoreSummary: 'Effort · Scope · Turn-end review',
        globalOpenFullSettings: 'Open full settings (privacy, redaction, budget) ↗',
        globalFullSettingsFallback: 'Adjust privacy, redaction, and budgets in Settings → Advisor.',
        globalPickModelTitle: 'Select global advisor model (not inherited)',
        sessionPickModelTitle: 'Select advisor model for this chat',
        capsuleOverrideDotAria: 'Custom overrides active in this chat',
        sessionRetainedEnabledOn: 'switch=on',
        sessionRetainedEnabledOff: 'switch=off',
        sessionRetainedStrategy: 'mode={value}',
        sessionRetainedModel: 'model={value}',
        capsuleAriaOn: 'Advisor is on, click to open controls',
        capsuleAriaOff: 'Advisor is off, click to open controls',
        capsuleAriaNoModel: 'Advisor is on with no model selected, click to pick a model',
        capsuleAriaReenable: 'Advisor migration requires re-enabling, click to open controls',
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
        heroPausedPrefix: 'Paused (global model setting: ',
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
        advancedHint: 'Explicit audit, context coverage, image caps and token budgets. Defaults suit most uses. Changes update global settings; configure the model and enablement separately in each chat.',
        contextStrategy: 'Context coverage',
        contextStrategyHint: 'Smart adapts to the model window; Economy trims evidence; Complete keeps long evidence more aggressively.',
        contextStrategyEconomy: 'Economy',
        contextStrategySmart: 'Smart',
        contextStrategyComplete: 'Complete',
        modelContextWindow: 'Model context window',
        modelContextWindowHint: 'Manually declare the advisor token window; 0 reads host metadata.',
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
        settingsIntro: 'Daily toggle, model, thinking depth, collaboration mode, and turn-end review are configured in the advisor capsule next to the input box.',
        settingsAdvancedGroup: 'Advanced',
        settingsConfirmHint: 'When on, regular outbound requests show a preview card first; when off, they send silently. Explicit audit and multi-batch plans still require confirmation.',
        settingsRedactLabel: 'Redaction',
        settingsPrivacyHint: 'Full sends bounded conversation context and tool outputs; Conversation text only sends user and assistant text turns.',
        settingsPrivacyFull: 'Full',
        settingsPrivacySummary: 'Conversation text only',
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
        silentSendStatus: 'Silent send is active: regular tool, patrol, and turn-end reviews send context directly without per-send confirmation. Confirmation is still mandatory for explicit audit (/advisor audit) and feasible multi-batch tool plans (one whole-plan confirmation).',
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
      // 仅做位移/缩放，不淡入：弹窗从第一帧起就完全不透明，不会在动画期间透出下层文字。
      '@keyframes ca-pop-in{from{transform:translateY(4px) scale(.985)}to{transform:translateY(0) scale(1)}}',
      '@keyframes ca-effort-in{from{opacity:0;transform:translateY(-2px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}',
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

      // ---- 对话框底部工具栏胶囊（对齐 DSH 原生模型触发器 ._9r0rkG_trigger） ----
      '.ca-capsuleWrap{position:relative;display:inline-flex;align-items:center;height:28px;min-width:0;max-width:100%}',
      '.ca-capsule{display:inline-flex;align-items:center;justify-content:center;flex:none;gap:3px;height:28px;min-width:28px;padding:0 6px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--dsw-alias-label-secondary,#3D3D3A);font:inherit;font-size:13px;font-weight:400;line-height:20px;cursor:pointer;transition:background-color .12s,color .12s;-webkit-user-select:none;user-select:none}',
      '.ca-capsule:hover:not(:disabled),.ca-capsule[aria-expanded="true"]{background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045));color:var(--dsw-alias-label-primary,#141413)}',
      '.ca-capsule:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:1px}',
      '.ca-capsule:disabled{opacity:.5;cursor:not-allowed}',
      '.ca-capsule[data-state="on"]{color:var(--dsw-alias-label-primary,#141413)}',
      '.ca-capsule[data-state="warn"]{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e))}',
      '.ca-capsuleIcon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;color:var(--dsw-alias-label-tertiary,#6D6B64);transition:color .12s}',
      '.ca-capsule[data-state="on"] .ca-capsuleIcon,.ca-capsule[aria-expanded="true"] .ca-capsuleIcon{color:var(--dsw-alias-label-primary,#141413)}',
      '.ca-capsule[data-state="warn"] .ca-capsuleIcon{color:var(--dsw-alias-state-warn-primary,#f59e0b)}',
      '.ca-capsuleProvider{display:inline-flex;align-items:center;gap:4px;max-width:150px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-capsuleLabel{flex:none;white-space:nowrap}',
      '.ca-capsuleModel{flex:0 1 auto;min-width:0;max-width:128px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:inherit;font-size:13px;font-weight:400}',
      '.ca-capsuleDot{flex:none;width:6px;height:6px;border-radius:50%;background-color:var(--dsw-static-neutral-400,#9ca3af)}',
      '.ca-capsuleDot[data-enabled-dot="true"],.ca-capsuleDot[data-dot-state="on"]{background-color:var(--dsw-alias-state-success-primary,#10b981)}',
      '.ca-capsuleDot[data-dot-state="off"]{background-color:var(--dsw-static-neutral-400,#9ca3af)}',
      '.ca-capsuleDot[data-dot-state="pending"],.ca-capsuleDot[data-dot-state="warn"]{background-color:var(--dsw-alias-state-warn-primary,#f59e0b)}',
      '.ca-capsuleCaret{flex:none;display:inline-flex;align-items:center;justify-content:center;transition:transform .15s}',
      '.ca-capsuleCaretOpen{transform:rotate(180deg)}',
      '@container (max-width:700px){.ca-capsuleCaret{display:none}.ca-capsuleModel{max-width:96px}}',
      '@container (max-width:520px){.ca-capsuleModel,.ca-capsuleLabel{display:none}.ca-capsule{padding:0 6px}}',

      // ---- 胶囊弹出菜单（对齐 DSH 原生模型选择器 ._9r0rkG_menu / settingsMenu） ----
      '.ca-pop{position:fixed;z-index:2147483000;box-sizing:border-box;width:min(248px,calc(100vw - 24px));max-width:calc(100vw - 24px);max-height:min(380px,calc(100vh - 24px));max-height:min(380px,calc(100dvh - 24px));display:flex;flex-direction:column;padding:4px;border:0;border-radius:var(--dsw-radius-lg,10px);background-color:var(--dsw-menu-surface-fill,rgba(255,255,255,.96));background-image:none;backdrop-filter:var(--dsw-menu-backdrop-filter,blur(40px) saturate(150%));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,blur(40px) saturate(150%));color:var(--dsw-alias-label-primary,#141413);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1,#E8E6DC);box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px #E8E6DC,0 3px 8px 0 rgba(0,0,0,.04),0 0 20px 0 rgba(0,0,0,.05));overflow:hidden;animation:ca-pop-in .12s ease-out;transform-origin:left bottom;isolation:isolate;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2,rgba(127,127,127,.3));--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2,rgba(127,127,127,.5))}',
      'body[data-ds-dark-theme] .ca-pop{background-color:var(--dsw-menu-surface-fill,rgba(48,48,46,.96));color:var(--dsw-alias-label-primary,#FAF9F5);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1,rgba(255,255,255,.12));box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px rgba(255,255,255,.14),0 3px 8px 0 rgba(0,0,0,.3),0 0 20px 0 rgba(0,0,0,.35))}',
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

      // ---- 共用模型浏览器列表样式（对齐 DSH 原生模型菜单） ----
      '.ca-menuSticky{flex:0 0 auto;display:flex;flex-direction:column;gap:4px;padding:4px 4px 3px;border-bottom:.5px solid var(--dsw-alias-border-l1,#E8E6DC)}',
      '.ca-menuList{flex:1 1 auto;min-height:48px;overflow-y:auto;padding:2px 0}',
      '.ca-menuSearchWrap{position:relative;display:flex;align-items:center}',
      '.ca-menuSearch{width:100%;box-sizing:border-box;font:inherit;font-size:13px;line-height:18px;padding:5px 28px 5px 8px;border-radius:var(--dsw-radius-md,8px);border:.5px solid var(--dsw-alias-border-l1,rgba(127,127,127,.18));background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.04));color:inherit;outline:none}',
      '.ca-menuSearch:focus{border-color:var(--dsw-alias-border-l4,#B0AEA5);background:transparent}',
      '.ca-menuSearchClear{position:absolute;right:4px;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border:0;border-radius:50%;background:transparent;color:var(--dsw-alias-label-secondary,#6D6B64);cursor:pointer;font-size:13px;line-height:1}',
      '.ca-menuSearchClear:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.06))}',
      '.ca-menuEffortBar{flex:1;min-width:0;display:flex;flex-wrap:nowrap;align-items:center;gap:4px;overflow-x:auto;overflow-y:hidden;padding:2px 0;--dsh-scrollbar-width:4px}',
      '.ca-menuEffortLabel{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary,#6b7280);margin-right:2px;white-space:nowrap;font-weight:600}',
      '.ca-menuEffortPill{flex:none;white-space:nowrap;border:1px solid var(--dsw-alias-border-l2,#e5e7eb);background:transparent;color:inherit;font:inherit;font-size:11px;line-height:16px;padding:2px 8px;border-radius:999px;cursor:pointer}',
      '.ca-menuEffortPill:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}',
      '.ca-menuEffortPill[data-selected="true"]{background:var(--dsw-alias-interactive-bg-active,rgba(20,20,19,.08));color:var(--dsw-alias-label-primary,#141413);font-weight:500;border-color:var(--dsw-alias-border-l3,#CCCBC8)}',
      '.ca-menuEffortPill:disabled{opacity:.45;cursor:default}',
      '.ca-hStrip{display:flex;align-items:center;gap:2px;min-width:0}',
      '.ca-scrollBtn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:22px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary,#6D6B64);cursor:pointer;font-size:13px;line-height:1;padding:0}',
      '.ca-scrollBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.06));color:inherit}',
      '.ca-menuTabs{flex:1;min-width:0;display:flex;flex-wrap:nowrap;align-items:center;gap:3px;overflow-x:auto;overflow-y:hidden;padding:2px 0;--dsh-scrollbar-width:4px}',
      '.ca-menuTab{flex:none;white-space:nowrap;border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#6D6B64);font:inherit;font-size:11.5px;line-height:16px;padding:3px 7px;border-radius:var(--dsw-radius-sm,6px);cursor:pointer}',
      '.ca-menuTab:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045));color:var(--dsw-alias-label-primary,#141413)}',
      '.ca-menuTab[data-active="true"]{background:var(--dsw-alias-interactive-bg-active,rgba(20,20,19,.08));color:var(--dsw-alias-label-primary,#141413);font-weight:500}',
      '.ca-menuGroupLabel{font-size:11px;line-height:16px;font-weight:500;color:var(--dsw-alias-label-tertiary,#6D6B64);padding:6px 8px 2px}',
      '.ca-menuItem{box-sizing:border-box;display:flex;width:100%;min-height:34px;align-items:center;gap:6px;border:0;border-radius:var(--dsw-radius-md,8px);background:transparent;color:inherit;font:inherit;font-size:13px;line-height:18px;font-weight:400;padding:5px 8px;cursor:pointer;text-align:left;outline:none;transition:background-color .1s}',
      '.ca-menuItem:hover,.ca-menuItem:focus-visible{background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045))}',
      '.ca-menuItem[data-selected="true"]{background:transparent;color:var(--dsw-alias-label-primary,inherit);font-weight:400}',
      '.ca-menuItem[data-selected="true"]:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045))}',
      '.ca-menuItemProvider{flex:none;color:var(--dsw-alias-label-tertiary,#6D6B64);font-size:12px}',
      '.ca-menuItemName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-menuWarnTag{flex:none;font-size:10.5px;line-height:16px;padding:1px 6px;border-radius:999px;white-space:nowrap;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e));background:var(--dsw-alias-state-warn-tertiary,rgba(245,158,11,.12))}',
      '.ca-menuCheck{flex:0 0 14px;display:grid;place-items:center;color:var(--dsw-alias-label-primary,#141413)}',
      '.ca-menuCheck svg{width:14px;height:14px;display:block}',
      '.ca-menuNotice{flex:none;color:var(--dsw-alias-label-tertiary,#6D6B64);font-size:11px;line-height:15px;padding:4px 6px}',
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
    ].join('') + [
      // ---- 胶囊单页弹窗（.ca-pop / .ca-popSingle）内部样式：1:1 对齐 DSH 原生模型菜单 ._9r0rkG_* ----
      '.ca-pop *{box-sizing:border-box}',
      '.ca-pop.ca-popSingle{width:min(248px,calc(100vw - 24px));max-width:calc(100vw - 24px);min-width:0;padding:4px;border-radius:var(--dsw-radius-lg,10px)}',
      '.ca-pop.ca-popSingle.ca-popModel{width:min(300px,calc(100vw - 24px))}',
      '.ca-popMenuList{display:flex;flex-direction:column;gap:0;min-width:0}',
      '.ca-popCell{box-sizing:border-box;width:100%;min-width:0;height:34px;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:0 8px;border:0;border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-primary,#141413);font:inherit;font-size:13px;line-height:20px;font-weight:400;text-align:left;cursor:pointer;outline:none;transition:background-color .1s}',
      '.ca-popCellStatic{cursor:default}',
      '.ca-popCell:not(.ca-popCellStatic):hover:not(:disabled),.ca-popCell:not(.ca-popCellStatic):focus-visible{background-color:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045))}',
      '.ca-popCell:disabled{opacity:.48;cursor:not-allowed}',
      '.ca-popCellLabel{flex:none;white-space:nowrap;color:var(--dsw-alias-label-primary,#141413)}',
      '.ca-popCellValue{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;color:var(--dsw-alias-label-tertiary,#6D6B64);font-size:13px;line-height:20px;font-weight:400}',
      '.ca-popCellChevron{flex:none;width:12px;height:12px;color:var(--dsw-alias-label-tertiary,#6D6B64)}',
      '.ca-menuHeader{flex:none;display:flex;align-items:center;padding:2px 2px 4px;margin-bottom:2px;border-bottom:.5px solid var(--dsw-alias-border-l1,#E8E6DC)}',
      '.ca-menuBackBtn{display:inline-flex;align-items:center;gap:4px;width:100%;min-width:0;height:30px;padding:0 6px;border:0;border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-primary,#141413);font:inherit;font-size:13px;line-height:18px;font-weight:400;text-align:left;cursor:pointer;outline:none;transition:background-color .1s}',
      '.ca-menuBackBtn:hover,.ca-menuBackBtn:focus-visible{background-color:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045))}',
      '.ca-menuBackText{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-subList{display:flex;flex-direction:column;gap:0;min-width:0;max-height:min(320px,calc(100vh - 96px));max-height:min(320px,calc(100dvh - 96px));overflow-y:auto;overflow-x:hidden}',
      '.ca-menuOption{box-sizing:border-box;width:100%;min-width:0;min-height:34px;display:flex;align-items:center;gap:6px;padding:5px 8px;border:0;border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-primary,#141413);font:inherit;text-align:left;cursor:pointer;outline:none;transition:background-color .1s}',
      '.ca-menuOption:hover:not(:disabled),.ca-menuOption:focus-visible{background-color:var(--dsw-alias-interactive-bg-hover,rgba(20,20,19,.045))}',
      '.ca-menuOption:disabled{color:var(--dsw-alias-label-dimmed,#9ca3af);cursor:default}',
      '.ca-menuOptionCopy{display:flex;flex-direction:column;gap:2px;flex:1 1 0%;min-width:0}',
      '.ca-subList[data-menu="strategy"] .ca-menuOption{padding:7px 8px}',
      '.ca-menuOptionName{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:18px;font-weight:400;color:inherit}',
      '.ca-menuOptionDesc{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;line-height:15px;font-weight:400;color:var(--dsw-alias-label-tertiary,#6D6B64)}',
      '.ca-menuOptionCheck{flex:0 0 14px;display:grid;place-items:center;color:var(--dsw-alias-label-primary,#141413)}',
      '.ca-menuOptionCheck svg{width:14px;height:14px;display:block}',
      '.ca-popSingle .ca-capsuleNotice{margin:2px 4px 4px;padding:6px 8px;border-radius:var(--dsw-radius-md,8px);font-size:11.5px;line-height:16px}',
      '.ca-popSingle .ca-capsuleNotice.ca-hint{color:var(--dsw-alias-label-secondary,#3D3D3A);background-color:var(--dsw-alias-bg-module-platform,rgba(20,20,19,.045));border:0}',
      '.ca-popSingle .ca-capsuleNotice.ca-hint[data-hint="need-model"],.ca-popSingle .ca-capsuleNotice.ca-hint[data-hint="need-model-before-enable"]{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.ca-pop .ca-warnBanner{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e));background-color:var(--dsw-alias-state-warn-tertiary,rgba(245,158,11,.12));border:0}',
      '.ca-pop .ca-hint{color:var(--dsw-alias-label-tertiary,#6D6B64);margin-top:0}',
      '.ca-popCell:focus-visible,.ca-menuBackBtn:focus-visible,.ca-menuOption:focus-visible,.ca-menuItem:focus-visible,.ca-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:-1px}',
      '.ca-catalogStatus{padding:6px 8px;color:var(--dsw-alias-label-tertiary,#6D6B64);font-size:12px;line-height:18px;white-space:normal}',
      // 开关：对齐 DSH 原生 .PoE2lq_switch（36×20，2px 内边距，16×16 滑块）。
      '.ca-switch{box-sizing:border-box;width:36px;height:20px;padding:2px;background:var(--dsw-alias-border-l3,#CCCBC8)}',
      'body[data-ds-dark-theme] .ca-switch{background:var(--dsw-alias-border-l3,#4A4843)}',
      '.ca-switch[aria-checked="true"],.ca-switch[data-on="true"]{background:var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary,#4c78ff))}',
      'body[data-ds-dark-theme] .ca-switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary,#4c78ff))}',
      '.ca-switchKnob{position:absolute;top:2px;left:2px;display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-switch-thumb,#fff);box-shadow:0 1px 2px rgba(0,0,0,.18);transition:transform .12s}',
      '.ca-switch[aria-checked="true"] .ca-switchKnob,.ca-switch[data-on="true"] .ca-switchKnob{transform:translateX(16px)}',
      '.ca-pop .ca-switch:disabled{opacity:.42;cursor:not-allowed}',
      // 深色主题对比度覆盖
      'body[data-ds-dark-theme] .ca-pop .ca-warnBanner{color:#fcd34d;background-color:rgba(245,158,11,.16)}',
      'body[data-ds-dark-theme] .ca-pop .ca-hint{color:var(--dsw-alias-label-tertiary,#9C9A92)}',
      'body[data-ds-dark-theme] .ca-popSingle .ca-capsuleNotice.ca-hint{color:var(--dsw-alias-label-secondary,#C2C0B6);background-color:rgba(255,255,255,.06)}',
      '@media (prefers-reduced-motion:reduce){.ca-pop{animation:none}.ca-switch,.ca-switchKnob,.ca-popCell,.ca-menuBackBtn,.ca-menuOption,.ca-menuItem{transition:none}}',
      '@media (max-width:300px){.ca-pop.ca-popSingle{padding:3px;border-radius:var(--dsw-radius-md,8px)}}',
      // ---- 设置页「顾问」小节（对齐 DSH 原生设置页卡片与开关风格，仅 4 项全局高级配置） ----
      '.ca-settingsPage{display:flex;flex-direction:column;gap:16px;padding:4px 0 16px;color:var(--dsw-alias-label-primary,inherit)}',
      '.ca-settingsIntro{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.ca-settingsGroup{display:flex;flex-direction:column;gap:8px}',
      '.ca-settingsGroupLabel{font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary,#6b7280);padding:0 2px}',
      '.ca-settingsCard{display:flex;flex-direction:column;border-radius:var(--dsw-radius-md,12px);border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2,transparent));overflow:hidden}',
      'body[data-ds-dark-theme] .ca-settingsCard{border-color:var(--dsw-alias-border-l2,rgba(255,255,255,.12));background:var(--dsw-alias-settings-card-fill,var(--dsw-alias-bg-layer-2,rgba(255,255,255,.03)))}',
      '.ca-settingsRow{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:14px 16px;min-width:0}',
      '.ca-settingsRow+.ca-settingsRow{border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.06))}',
      'body[data-ds-dark-theme] .ca-settingsRow+.ca-settingsRow{border-top-color:var(--dsw-alias-border-l1,rgba(255,255,255,.08))}',
      '@media (max-width:520px){.ca-settingsRow{flex-wrap:wrap;gap:12px}}',
      '.ca-settingsRowCopy{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 200px}',
      '.ca-settingsRowTitle{font-size:14px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary,inherit)}',
      '.ca-settingsRowHint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.ca-settingsSwitch{position:relative;display:inline-flex;flex:none;box-sizing:border-box;width:36px;height:20px;padding:2px;border:0;border-radius:999px;cursor:pointer;background:var(--dsw-alias-border-l3,#CCCBC8);transition:background-color .15s}',
      'body[data-ds-dark-theme] .ca-settingsSwitch{background:var(--dsw-alias-border-l3,#4A4843)}',
      '.ca-settingsSwitch[aria-checked="true"]{background:var(--dsw-alias-brand-primary,var(--dsw-alias-state-business-primary,#4c78ff))}',
      'body[data-ds-dark-theme] .ca-settingsSwitch[aria-checked="true"]{background:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-settingsSwitch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:2px}',
      '.ca-settingsSwitch:disabled{opacity:.45;cursor:not-allowed}',
      '.ca-settingsSwitchKnob{position:absolute;top:2px;left:2px;display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-switch-thumb,#fff);box-shadow:0 1px 2px rgba(0,0,0,.18);transition:transform .15s}',
      'body[data-ds-dark-theme] .ca-settingsSwitchKnob{background:#fff}',
      '.ca-settingsSwitch[aria-checked="true"] .ca-settingsSwitchKnob{transform:translateX(16px)}',
      '.ca-settingsSeg{display:inline-flex;flex:none;flex-wrap:wrap;gap:2px;padding:3px;border-radius:var(--dsw-radius-sm,8px);border:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.08))}',
      'body[data-ds-dark-theme] .ca-settingsSeg{border-color:var(--dsw-alias-border-l2,rgba(255,255,255,.12));background:var(--dsw-alias-bg-module-platform,rgba(255,255,255,.06))}',
      '.ca-settingsSegBtn{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:12px;line-height:18px;font-weight:400;padding:4px 11px;border-radius:var(--dsw-radius-xs,6px);cursor:pointer;white-space:nowrap;transition:background-color .12s,color .12s,box-shadow .12s}',
      '.ca-settingsSegBtn:hover:not(:disabled){color:var(--dsw-alias-label-primary,inherit);background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
      '.ca-settingsSegBtn[data-active="true"]{background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,inherit);font-weight:500;box-shadow:0 0 0 .5px var(--dsw-alias-border-l2,rgba(0,0,0,.08)),0 1px 2px rgba(0,0,0,.08)}',
      'body[data-ds-dark-theme] .ca-settingsSegBtn[data-active="true"]{background:var(--dsw-alias-interactive-bg-active,rgba(255,255,255,.14));color:var(--dsw-alias-label-primary,#faf9f5);box-shadow:0 0 0 .5px var(--dsw-alias-border-l3,rgba(255,255,255,.2)),0 1px 2px rgba(0,0,0,.28)}',
      '.ca-settingsSegBtn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:-1px}',
      '.ca-settingsSegBtn:disabled{opacity:.45;cursor:not-allowed}',
      '.ca-settingsNotice{padding:8px 12px;border-radius:var(--dsw-radius-sm,8px);font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#6b7280);background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.06));border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.18))}',
      'body[data-ds-dark-theme] .ca-settingsNotice{color:var(--dsw-alias-label-secondary,#c2c0b6);background:var(--dsw-alias-bg-module-platform,rgba(255,255,255,.06));border-color:var(--dsw-alias-border-l2,rgba(255,255,255,.12))}',
      '.ca-settingsError{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary,#c33)}',
      'body[data-ds-dark-theme] .ca-settingsError{color:var(--dsw-alias-state-error-primary,#f87171)}',
      '@media (prefers-reduced-motion:reduce){.ca-settingsSwitch,.ca-settingsSwitchKnob,.ca-settingsSegBtn{transition:none}}',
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
      if (reasoning !== null && typeof reasoning === 'object' && Array.isArray(reasoning.efforts)) {
        for (var j = 0; j < reasoning.efforts.length; j += 1) {
          var level = reasoning.efforts[j]
          var levelId = typeof level === 'string' ? level.trim() : (level !== null && typeof level === 'object' && typeof level.id === 'string' ? level.id.trim() : '')
          if (levelId === '' || seen[levelId]) continue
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
    // 只提供四项全局高级配置：外发前确认、脱敏、隐私档位、决策日志。
    // 日常开关、模型、思考深度、协作模式与收尾复核均在输入框旁的顾问胶囊里按对话设置。

    function createAdvisorSection(deps) {
      var h = deps.h
      var useState = deps.useState
      var useLang = deps.useLang
      var useForm = deps.useForm
      var getForm = deps.getForm
      var valueOf = deps.valueOf
      var mutateOps = deps.mutateOps

      return function AdvisorSection() {
        var t = useLang()
        var snapshot = useForm()
        var value = valueOf(snapshot)
        var writable = snapshot === undefined || snapshot === null || snapshot.writable !== false
        var form = getForm()

        var busyState = useState(false)
        var busy = busyState[0]
        var setBusy = busyState[1]
        var failedState = useState(false)
        var failed = failedState[0]
        var setFailed = failedState[1]

        var confirmBeforeSend = value.confirmBeforeSend !== false
        var redactBeforeSend = value.redactBeforeSend !== false
        var privacyTier = (value.privacyTier === undefined || value.privacyTier === '' || value.privacyTier === 'full')
          ? 'full'
          : 'summary'
        var decisionLogEnabled = value.decisionLogEnabled !== false

        var loading = snapshot === undefined || snapshot === null || snapshot.status === 'loading'
        var unavailable = snapshot !== undefined && snapshot !== null && snapshot.status === 'unavailable'
        var disabled = !writable || unavailable || loading || busy || form === undefined || form === null

        var runOps = function (ops) {
          if (disabled) return Promise.resolve(false)
          setFailed(false)
          setBusy(true)
          return mutateOps(form, ops).then(function (ok) {
            setBusy(false)
            if (!ok) setFailed(true)
            return ok
          })
        }

        var onToggleConfirmBeforeSend = function () {
          return runOps([{ op: 'set', path: ['confirmBeforeSend'], value: !confirmBeforeSend }])
        }

        var onToggleRedactBeforeSend = function () {
          return runOps([{ op: 'set', path: ['redactBeforeSend'], value: !redactBeforeSend }])
        }

        var onPickPrivacyTier = function (nextTier) {
          if (nextTier !== 'full' && nextTier !== 'summary') return Promise.resolve(false)
          if (nextTier === privacyTier) return Promise.resolve(false)
          return runOps([{ op: 'set', path: ['privacyTier'], value: nextTier }])
        }

        var onToggleDecisionLog = function () {
          return runOps([{ op: 'set', path: ['decisionLogEnabled'], value: !decisionLogEnabled }])
        }

        function renderSwitchRow(key, title, hint, checked, action, onClick) {
          return h('div', { className: 'ca-settingsRow', 'data-setting': key },
            h('div', { className: 'ca-settingsRowCopy' },
              h('div', { className: 'ca-settingsRowTitle' }, title),
              h('div', { className: 'ca-settingsRowHint' }, hint)),
            h('button', {
              type: 'button',
              className: 'ca-settingsSwitch',
              role: 'switch',
              'aria-checked': checked,
              'aria-label': title,
              'data-action': action,
              'data-on': checked ? 'true' : 'false',
              disabled: disabled,
              onClick: onClick,
            }, h('span', { className: 'ca-settingsSwitchKnob', 'aria-hidden': 'true' })))
        }

        return h('div', { className: 'ca-settingsPage', 'data-settings-page': 'consult-advisor' },
          h('p', { className: 'ca-settingsIntro', 'data-settings-intro': 'true' }, t.settingsIntro),
          unavailable
            ? h('div', { className: 'ca-settingsNotice', role: 'status', 'data-settings-status': 'unavailable' }, t.unavailable)
            : null,
          h('div', { className: 'ca-settingsGroup' },
            h('div', { className: 'ca-settingsGroupLabel' }, t.settingsAdvancedGroup),
            h('div', { className: 'ca-settingsCard', 'data-settings-card': 'advanced' },
              renderSwitchRow(
                'confirmBeforeSend',
                t.confirmBeforeSend,
                t.settingsConfirmHint,
                confirmBeforeSend,
                'toggle-confirm-before-send',
                onToggleConfirmBeforeSend,
              ),
              renderSwitchRow(
                'redactBeforeSend',
                t.settingsRedactLabel,
                t.redactBeforeSendHint,
                redactBeforeSend,
                'toggle-redact-before-send',
                onToggleRedactBeforeSend,
              ),
              h('div', { className: 'ca-settingsRow', 'data-setting': 'privacyTier' },
                h('div', { className: 'ca-settingsRowCopy' },
                  h('div', { className: 'ca-settingsRowTitle' }, t.privacyTier),
                  h('div', { className: 'ca-settingsRowHint' }, t.settingsPrivacyHint)),
                h('div', {
                  className: 'ca-settingsSeg',
                  role: 'group',
                  'aria-label': t.privacyTier,
                  'data-privacy-tier-group': 'true',
                },
                  h('button', {
                    type: 'button',
                    className: 'ca-settingsSegBtn',
                    'data-privacy-tier': 'full',
                    'data-active': privacyTier === 'full' ? 'true' : 'false',
                    'aria-pressed': privacyTier === 'full',
                    disabled: disabled,
                    onClick: function () { return onPickPrivacyTier('full') },
                  }, t.settingsPrivacyFull),
                  h('button', {
                    type: 'button',
                    className: 'ca-settingsSegBtn',
                    'data-privacy-tier': 'summary',
                    'data-active': privacyTier === 'summary' ? 'true' : 'false',
                    'aria-pressed': privacyTier === 'summary',
                    disabled: disabled,
                    onClick: function () { return onPickPrivacyTier('summary') },
                  }, t.settingsPrivacySummary))),
              renderSwitchRow(
                'decisionLogEnabled',
                t.decisionLog,
                t.decisionLogHint,
                decisionLogEnabled,
                'toggle-decision-log',
                onToggleDecisionLog,
              ))),
          failed
            ? h('div', { className: 'ca-settingsError', role: 'alert', 'data-settings-error': 'true' }, t.failed)
            : null)
      }
    }

    // ---- client-src/composer-capsule.js ----
    // consult-advisor 输入框工具栏胶囊与单页会话控制面板（由 scripts/build-client.mjs 拼入 client.js）。
    // 顾问按对话自决：这里只读写当前对话的模型、开关与策略，不再提供全局页或全局写入口。

    function createAdvisorCapsule(deps) {
      var h = deps.h
      var useState = deps.useState
      var useEffect = deps.useEffect
      var useLayoutEffect = deps.useLayoutEffect
      var useRef = deps.useRef
      var useLang = deps.useLang
      var useForm = deps.useForm
      var useRemoteReady = deps.useRemoteReady
      var loadCatalog = deps.loadCatalog
      var valueOf = deps.valueOf
      var createPortal = deps.createPortal
      var renderCatalogBrowser = deps.renderCatalogBrowser
      var executeAdvisorCommand = deps.executeAdvisorCommand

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

      function renderChevronRight() {
        return h('svg', {
          className: 'ca-popCellChevron',
          viewBox: '0 0 12 12',
          width: 12,
          height: 12,
          fill: 'none',
          'aria-hidden': 'true',
        },
        h('path', {
          d: 'M4.5 2.5L8 6L4.5 9.5',
          stroke: 'currentColor',
          strokeWidth: 1.35,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }))
      }

      function renderChevronLeft() {
        return h('svg', {
          viewBox: '0 0 12 12',
          width: 12,
          height: 12,
          fill: 'none',
          'aria-hidden': 'true',
        },
        h('path', {
          d: 'M7.5 2.5L4 6L7.5 9.5',
          stroke: 'currentColor',
          strokeWidth: 1.35,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }))
      }

      function renderCheckIcon() {
        return h('svg', {
          width: 14,
          height: 14,
          viewBox: '0 0 16 16',
          fill: 'none',
          'aria-hidden': 'true',
        },
        h('path', {
          d: 'M3 8.5l3.1 3.2L13 4.5',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }))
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
        var writable = snapshot === undefined || snapshot === null || snapshot.writable !== false
        var unavailable = snapshot !== undefined && snapshot !== null && snapshot.status === 'unavailable'
        var locked = (props !== undefined && props !== null && props.locked === true) || !writable || unavailable

        var sessionProvider = sessionProjection && typeof sessionProjection.provider === 'string' ? sessionProjection.provider : ''
        var sessionModel = sessionProjection && typeof sessionProjection.model === 'string' ? sessionProjection.model : ''
        var sessionHasModel = sessionProvider !== '' && sessionModel !== ''
        var sessionEffort = sessionProjection && typeof sessionProjection.reasoningEffort === 'string' ? sessionProjection.reasoningEffort : ''
        var sessionHasEffort = sessionEffort !== ''
        var sessionStrategy = sessionProjection && (sessionProjection.strategy === 'minimax' || sessionProjection.strategy === 'breakthrough' || sessionProjection.strategy === 'proactive')
          ? sessionProjection.strategy
          : ''
        var sessionHasStrategy = sessionStrategy !== ''

        // 记住上次选择：新对话从全局配置预填顾问模型 / 思考深度 / 协作模式，但绝不自动开启。
        // finalReview 只认本对话开关，全局旧值不静默生效。
        var sessionFinalReview = sessionProjection !== null && sessionProjection.finalReview === true
        var rememberedRoute = resolveAdvisorRoute(value)
        var rememberedEffort = typeof value.reasoningEffort === 'string' ? value.reasoningEffort.trim() : ''
        var rememberedStrategy = (value.strategy === 'minimax' || value.strategy === 'breakthrough' || value.strategy === 'proactive')
          ? value.strategy
          : 'breakthrough'

        var provider = sessionHasModel ? sessionProvider : rememberedRoute.provider
        var model = sessionHasModel ? sessionModel : rememberedRoute.model
        var effort = sessionHasEffort ? sessionEffort : rememberedEffort
        var strategy = sessionHasStrategy ? sessionStrategy : rememberedStrategy
        var hasModel = provider !== '' && model !== ''
        var needsReenable = sessionProjection !== null && sessionProjection.needsReenable === true
        // 旧版会话被迁移闸门关住时投影里仍是 enabled=true，但对本对话实际未生效；
        // 胶囊必须与 /advisor 状态一致显示为关闭，一次点击发送 session on 重新开启。
        var enabled = sessionProjection !== null && sessionProjection.enabled === true && !needsReenable
        var confirmBeforeSend = value.confirmBeforeSend !== false

        var openState = useState(false)
        var open = openState[0]
        var setOpen = openState[1]
        var paneState = useState('home')
        var pane = paneState[0]
        var setPane = paneState[1]
        var queryState = useState('')
        var query = queryState[0]
        var setQuery = queryState[1]
        var tabState = useState(null)
        var selectedTab = tabState[0]
        var setSelectedTab = tabState[1]
        var catalogState = useState({ status: 'idle', groups: [], error: undefined })
        var catalog = catalogState[0]
        var setCatalog = catalogState[1]
        var retryState = useState(0)
        var retryKey = retryState[0]
        var setRetryKey = retryState[1]
        var failState = useState(false)
        var failed = failState[0]
        var setFailed = failState[1]
        var busyState = useState(false)
        var busy = busyState[0]
        var setBusy = busyState[1]
        var hintState = useState('')
        var hint = hintState[0]
        var setHint = hintState[1]
        var posState = useState(null)
        var popPos = posState[0]
        var setPopPos = posState[1]

        var wrapRef = useRef(null)
        var triggerRef = useRef(null)
        var popRef = useRef(null)
        var controlsDisabled = locked || sessionId === '' || typeof executeAdvisorCommand !== 'function' || busy

        useEffect(function () {
          if (!remoteReady) return
          if (catalog.status === 'ready' && catalog.groups.length > 0) return
          if (!open && catalog.status === 'error') return
          var live = true
          setCatalog(function (prev) { return { status: 'loading', groups: prev.groups, error: undefined } })
          loadCatalog().then(function (next) {
            if (!live) return
            setCatalog({ status: next.error !== undefined ? 'error' : 'ready', groups: next.groups, error: next.error })
          })
          return function () { live = false }
        }, [remoteReady, open, retryKey])

        useEffect(function () {
          if (!open || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return
          var onMouseDown = function (event) {
            var target = event.target
            if (wrapRef.current && typeof wrapRef.current.contains === 'function' && wrapRef.current.contains(target)) return
            if (popRef.current && typeof popRef.current.contains === 'function' && popRef.current.contains(target)) return
            setOpen(false)
            setPane('home')
            setQuery('')
            setSelectedTab(null)
          }
          var onKeyDown = function (event) {
            if (event.key !== 'Escape') return
            if (pane !== 'home') {
              if (query !== '') setQuery('')
              else { setPane('home'); setSelectedTab(null) }
              return
            }
            setOpen(false)
            if (triggerRef.current && typeof triggerRef.current.focus === 'function') triggerRef.current.focus()
          }
          document.addEventListener('mousedown', onMouseDown, true)
          document.addEventListener('keydown', onKeyDown, true)
          return function () {
            document.removeEventListener('mousedown', onMouseDown, true)
            document.removeEventListener('keydown', onKeyDown, true)
          }
        }, [open, pane, query])

        useLayoutEffect(function () {
          if (!open) { setPopPos(null); return }
          if (typeof window === 'undefined' || !triggerRef.current || typeof triggerRef.current.getBoundingClientRect !== 'function') return
          var place = function () {
            if (!triggerRef.current || typeof triggerRef.current.getBoundingClientRect !== 'function') return
            var rect = triggerRef.current.getBoundingClientRect()
            var margin = 12
            var fallbackW = pane === 'model' ? 300 : 248
            var pw = popRef.current && typeof popRef.current.offsetWidth === 'number' && popRef.current.offsetWidth > 0 ? popRef.current.offsetWidth : fallbackW
            var ph = popRef.current && typeof popRef.current.offsetHeight === 'number' && popRef.current.offsetHeight > 0 ? popRef.current.offsetHeight : 160
            var x = rect.left
            var y = rect.top - 6 - ph
            if (y < margin && rect.bottom + 6 + ph <= window.innerHeight - margin) y = rect.bottom + 6
            x = Math.min(Math.max(x, margin), Math.max(margin, window.innerWidth - pw - margin))
            y = Math.min(Math.max(y, margin), Math.max(margin, window.innerHeight - ph - margin))
            setPopPos({ left: Math.round(x), top: Math.round(y) })
          }
          var onScroll = function (event) {
            var target = event && event.target
            if (popRef.current && typeof popRef.current.contains === 'function' && target && popRef.current.contains(target)) return
            if (triggerRef.current && typeof triggerRef.current.getBoundingClientRect === 'function') {
              var rect = triggerRef.current.getBoundingClientRect()
              if (rect.bottom < 0 || rect.top > window.innerHeight) { setOpen(false); return }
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
        }, [open, pane, catalog.status, strategy, provider, model, enabled])

        if (isSubagent) return null

        var models = flattenCatalog(catalog.groups)
        var labelInfo = hasModel ? findModelLabel(models, provider, model) : { providerName: '', name: '' }
        var displayName = labelInfo.name || model
        var effortChoices = hasModel ? effortsFor(models, provider, model, effort, t.effortDefault) : [{ id: '', name: t.effortDefault }]
        var selectedEffortChoice = null
        for (var effortIndex = 0; effortIndex < effortChoices.length; effortIndex += 1) {
          if (effortChoices[effortIndex].id === effort) { selectedEffortChoice = effortChoices[effortIndex]; break }
        }
        var effortDisplay = !hasModel ? t.effortDefault : (selectedEffortChoice !== null ? selectedEffortChoice.name : (effort !== '' ? effort : t.effortDefault))
        var hasEffortChoices = hasModel && effortChoices.length > 1
        var strategyLabel = strategy === 'proactive' ? t.strategyProactive : (strategy === 'breakthrough' ? t.strategyBreakthrough : t.strategyMinimax)
        var strategyShort = strategy === 'proactive' ? t.strategyProactiveShort : (strategy === 'breakthrough' ? t.strategyBreakthroughShort : t.strategyMinimaxShort)
        var capsuleState = !enabled ? 'off' : (hasModel ? 'on' : 'warn')
        var dotState = needsReenable ? 'pending' : capsuleState
        var capsuleStatusText = needsReenable
          ? t.capsuleStatusReenable
          : (!enabled ? t.menuOff : (hasModel ? t.capsuleStatusOn : t.capsuleStatusNoModel))
        var capsuleAria = needsReenable
          ? t.capsuleAriaReenable
          : (!enabled ? t.capsuleAriaOff : (hasModel ? t.capsuleAriaOn : t.capsuleAriaNoModel))
        var isZh = t.nav === '顾问'
        var tooltipModel = hasModel ? displayName : t.menuNone
        var capsuleTitle = t.nav
          + (isZh ? '（' + capsuleStatusText + '）：' : ' (' + capsuleStatusText + '): ')
          + tooltipModel
          + ' · ' + strategyLabel
          + ' · ' + t.thinkingDepth + (isZh ? '：' : ': ') + effortDisplay
        var currentMain = mainModelProjection
          ? (mainModelProjection.next && typeof mainModelProjection.next === 'object' ? mainModelProjection.next : mainModelProjection.lastUsed)
          : null
        var mainRouteKey = currentMain && typeof currentMain.provider === 'string' && typeof currentMain.model === 'string'
          ? normalizeKey(currentMain.provider, currentMain.model) : ''
        var routeKey = hasModel ? normalizeKey(provider, model) : ''
        var sameModelAsMain = mainRouteKey !== '' && routeKey !== '' && mainRouteKey === routeKey

        var runCommand = function (line, after) {
          if (controlsDisabled) return
          setFailed(false)
          setBusy(true)
          executeAdvisorCommand(sessionId, line).then(function (result) {
            setBusy(false)
            if (!result || result.ok !== true) setFailed(true)
            if (typeof after === 'function') after(result)
          }).catch(function () {
            setBusy(false)
            setFailed(true)
          })
        }

        var runCommands = function (lines, after) {
          if (controlsDisabled || !Array.isArray(lines) || lines.length === 0) return
          setFailed(false)
          setBusy(true)
          var idx = 0
          var step = function () {
            if (idx >= lines.length) {
              setBusy(false)
              if (typeof after === 'function') after({ ok: true })
              return
            }
            var line = lines[idx]
            idx += 1
            executeAdvisorCommand(sessionId, line).then(function (result) {
              if (!result || result.ok !== true) {
                setBusy(false)
                setFailed(true)
                if (typeof after === 'function') after(result)
                return
              }
              step()
            }).catch(function () {
              setBusy(false)
              setFailed(true)
            })
          }
          step()
        }

        var toggle = function () {
          if (controlsDisabled) return
          if (enabled) { setHint(''); runCommand('/advisor session off'); return }
          if (!hasModel) { setHint(t.enabledHintNeedModel); return }
          setHint('')
          if (needsReenable) {
            runCommand('/advisor session on')
            return
          }
          var setup = []
          if (!sessionHasModel) setup.push('/advisor session model ' + provider + '/' + model)
          if (!sessionHasEffort && effort !== '') setup.push('/advisor session reasoningEffort ' + effort)
          if (!sessionHasStrategy) setup.push('/advisor session strategy ' + strategy)
          setup.push('/advisor session on')
          runCommands(setup)
        }
        var toggleFinalReview = function () {
          if (controlsDisabled) return
          runCommand('/advisor session finalReview ' + (sessionFinalReview ? 'off' : 'on'))
        }
        var chooseStrategy = function (next) {
          if (controlsDisabled) return
          setPane('home')
          if (next === strategy) return
          runCommand('/advisor session strategy ' + next)
        }
        var openModelPicker = function () {
          if (controlsDisabled) return
          setQuery('')
          setSelectedTab(null)
          setPane('model')
        }
        var chooseModel = function (entry) {
          if (!entry || typeof entry.provider !== 'string' || typeof entry.id !== 'string') return
          runCommand('/advisor session model ' + entry.provider + '/' + entry.id, function () {
            setPane('home'); setQuery(''); setSelectedTab(null)
          })
        }
        var openEffortPicker = function () {
          if (controlsDisabled || !hasEffortChoices) return
          setPane('effort')
        }
        var openStrategyPicker = function () {
          if (controlsDisabled) return
          setPane('strategy')
        }
        var chooseEffort = function (next) {
          if (controlsDisabled) return
          setPane('home')
          if (next === effort) return
          runCommand('/advisor session reasoningEffort ' + (next === '' ? 'clear' : next))
        }
        var backHome = function () {
          setPane('home')
          setQuery('')
          setSelectedTab(null)
        }
        var retryCatalog = function () {
          setCatalog(function (prev) { return { status: 'loading', groups: prev && Array.isArray(prev.groups) ? prev.groups : [], error: undefined } })
          setRetryKey(retryKey + 1)
        }

        var sameModelWarnNode = sameModelAsMain
          ? h('div', { className: 'ca-warnBanner ca-capsuleNotice', role: 'alert', 'data-same-model-warning': 'true' },
            t.sameModelWarn.replace('{route}', provider + '/' + model))
          : null

        var homeChildren = []
        if (!hasModel) {
          homeChildren.push(h('div', { key: 'needModel', className: 'ca-capsuleNotice ca-hint', 'data-hint': 'need-model' }, t.enabledHintNeedModel))
        }
        if (needsReenable && hasModel) {
          homeChildren.push(h('div', { key: 'reenable', className: 'ca-capsuleNotice ca-hint', 'data-hint': 'migration-reenable' }, t.reenableHint || t.enabledHintNeedModel))
        }
        homeChildren.push(h('div', { key: 'toggleRow', className: 'ca-popCell ca-popCellStatic', 'data-field': 'enable' },
          h('span', { className: 'ca-popCellLabel' }, t.sessionEnableToggleLabel || t.enabled || 'Advisor'),
          h('button', {
            type: 'button',
            className: 'ca-switch',
            role: 'switch',
            'data-action': 'toggle-enabled',
            'aria-checked': enabled,
            'aria-label': enabled ? t.capsuleAriaOn : t.capsuleAriaOff,
            title: !hasModel ? t.enabledHintNeedModel : undefined,
            disabled: controlsDisabled || !hasModel,
            onClick: toggle,
          }, h('span', { className: 'ca-switchKnob' }))))
        homeChildren.push(h('button', {
          key: 'modelRow',
          type: 'button',
          role: 'menuitem',
          className: 'ca-popCell',
          'data-field': 'model',
          'data-action': 'pick-advisor',
          disabled: controlsDisabled,
          title: hasModel ? provider + '/' + model : t.pickModel,
          onClick: openModelPicker,
        },
        h('span', { className: 'ca-popCellLabel' }, t.sessionModelLabel),
        h('span', { className: 'ca-popCellValue' }, hasModel ? displayName : t.menuNone),
        renderChevronRight()))
        homeChildren.push(h('button', {
          key: 'effortRow',
          type: 'button',
          role: 'menuitem',
          className: 'ca-popCell',
          'data-field': 'reasoningEffort',
          'data-action': 'pick-reasoning-effort',
          'aria-label': t.thinkingDepth + ': ' + effortDisplay,
          title: hasEffortChoices ? t.thinkingDepthHint : t.thinkingDepthUnavailable,
          disabled: controlsDisabled || !hasEffortChoices,
          onClick: openEffortPicker,
        },
        h('span', { className: 'ca-popCellLabel' }, t.thinkingDepth),
        h('span', { className: 'ca-popCellValue', 'data-effort-value': effort || 'default' }, effortDisplay),
        renderChevronRight()))
        homeChildren.push(h('button', {
          key: 'strategyRow',
          type: 'button',
          role: 'menuitem',
          className: 'ca-popCell',
          'data-field': 'strategy',
          'data-action': 'pick-strategy',
          'aria-label': (t.strategy || 'Strategy') + ': ' + strategyLabel,
          disabled: controlsDisabled,
          onClick: openStrategyPicker,
        },
        h('span', { className: 'ca-popCellLabel' }, t.strategy || 'Strategy'),
        h('span', { className: 'ca-popCellValue', 'data-strategy-value': strategy }, strategyShort),
        renderChevronRight()))
        homeChildren.push(h('div', { key: 'finalReviewRow', className: 'ca-popCell ca-popCellStatic', 'data-field': 'finalReview' },
          h('span', { className: 'ca-popCellLabel' }, t.finalReview || 'Turn-end review'),
          h('button', {
            type: 'button',
            className: 'ca-switch',
            role: 'switch',
            'data-action': 'toggle-final-review',
            'aria-checked': sessionFinalReview,
            'aria-label': (t.finalReview || 'Turn-end review') + ': ' + (sessionFinalReview ? t.finalReviewOn : t.finalReviewOff),
            title: t.finalReviewHint,
            disabled: controlsDisabled,
            onClick: toggleFinalReview,
          }, h('span', { className: 'ca-switchKnob' }))))
        if (hint !== '') {
          homeChildren.push(h('div', { key: 'hint', className: 'ca-capsuleNotice ca-hint', role: 'status', 'data-hint': 'need-model-before-enable' }, hint))
        }
        homeChildren.push(sameModelWarnNode)
        if (failed) {
          homeChildren.push(h('div', { key: 'failed', className: 'ca-warnBanner ca-capsuleNotice', role: 'alert' }, t.commandFailed || 'Command failed. Check /advisor status.'))
        }
        if (confirmBeforeSend && enabled) {
          homeChildren.push(h('div', { key: 'confirm', className: 'ca-capsuleNotice ca-hint' }, t.enableConfirmNotice))
        }

        function renderSubHeader(titleText) {
          return h('div', { key: 'subHeader', className: 'ca-menuHeader' },
            h('button', {
              type: 'button',
              className: 'ca-menuBackBtn',
              'data-action': 'back-home',
              'aria-label': t.menuBack,
              onClick: backHome,
            }, renderChevronLeft(), h('span', { className: 'ca-menuBackText' }, titleText)))
        }

        var modelPaneChildren = [renderSubHeader(t.sessionModelLabel)]
        var builtBrowser = renderCatalogBrowser({
          t: t,
          models: models,
          catalog: catalog,
          remoteReady: remoteReady,
          query: query,
          setQuery: setQuery,
          selectedTab: selectedTab,
          setSelectedTab: setSelectedTab,
          defaultProvider: hasModel ? provider : '',
          isSelected: function (entry) { return hasModel && entry.provider === provider && entry.id === model },
          onSelect: chooseModel,
          onEscapeClose: backHome,
          onRetry: retryCatalog,
          warnModelKey: mainRouteKey,
        })
        modelPaneChildren.push(h('div', { key: 'browser', className: 'ca-popPickerWrap', 'data-pane': pane },
          builtBrowser.sticky.length > 0 ? h('div', { className: 'ca-menuSticky' }, builtBrowser.sticky) : null,
          h('div', { className: 'ca-menuList' }, builtBrowser.listItems)))

        var effortPaneChildren = [
          renderSubHeader(t.thinkingDepth),
          h('div', {
            key: 'effortList',
            className: 'ca-subList',
            role: 'menu',
            'data-menu': 'thinking-depth',
            'aria-label': t.thinkingDepth,
          }, effortChoices.map(function (level) {
            var active = level.id === effort
            return h('button', {
              key: 'effort-' + (level.id || 'default'),
              type: 'button',
              className: 'ca-menuOption' + (active ? ' ca-selected' : ''),
              role: 'menuitemradio',
              'aria-checked': active,
              'data-effort': level.id || 'default',
              'data-selected': active ? 'true' : 'false',
              disabled: controlsDisabled,
              onClick: function () { chooseEffort(level.id) },
            },
            h('span', { className: 'ca-menuOptionCopy' }, h('span', { className: 'ca-menuOptionName' }, level.name)),
            h('span', { className: 'ca-menuOptionCheck', 'aria-hidden': 'true' }, active ? renderCheckIcon() : null))
          })),
        ]

        var strategyPaneChildren = [
          renderSubHeader(t.strategy || 'Strategy'),
          h('div', {
            key: 'strategyList',
            className: 'ca-subList',
            role: 'menu',
            'data-menu': 'strategy',
            'aria-label': t.strategy || 'Strategy',
          }, ['breakthrough', 'minimax', 'proactive'].map(function (id) {
            var active = strategy === id
            var label = id === 'proactive' ? t.strategyProactive : (id === 'breakthrough' ? t.strategyBreakthrough : t.strategyMinimax)
            var shortLabel = id === 'proactive' ? t.strategyProactiveShort : (id === 'breakthrough' ? t.strategyBreakthroughShort : t.strategyMinimaxShort)
            var desc = id === 'proactive' ? t.strategyProactiveHint : (id === 'breakthrough' ? t.strategyBreakthroughHint : t.strategyMinimaxHint)
            return h('button', {
              key: id,
              type: 'button',
              className: 'ca-menuOption' + (active ? ' ca-selected' : ''),
              role: 'menuitemradio',
              'aria-checked': active,
              'data-strategy': id,
              'data-active': active ? 'true' : 'false',
              'aria-pressed': active,
              'aria-label': label,
              title: desc,
              disabled: controlsDisabled,
              onClick: function () { chooseStrategy(id) },
            },
            h('span', { className: 'ca-menuOptionCopy' },
              h('span', { key: 'name', className: 'ca-menuOptionName' }, shortLabel),
              h('span', { key: 'desc', className: 'ca-menuOptionDesc' }, desc)),
            h('span', { className: 'ca-menuOptionCheck', 'aria-hidden': 'true' }, active ? renderCheckIcon() : null))
          })),
        ]

        var popupChildren = pane === 'model'
          ? modelPaneChildren
          : (pane === 'effort'
            ? effortPaneChildren
            : (pane === 'strategy'
              ? strategyPaneChildren
              : [h('div', { key: 'homeBody', className: 'ca-popMenuList', role: 'menu' }, homeChildren)]))

        var trigger = h('button', {
          key: 'trigger',
          type: 'button',
          className: 'ca-capsule',
          'data-state': capsuleState,
          'data-dot-state': dotState,
          'data-enabled': enabled ? 'true' : 'false',
          'data-strategy': strategy,
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          'aria-label': capsuleAria,
          title: capsuleTitle,
          ref: triggerRef,
          onClick: function () {
            if (open) { setOpen(false); setPane('home'); setQuery(''); setSelectedTab(null); return }
            setOpen(true); setPane('home'); setFailed(false); setHint('')
          },
        },
        h('span', { className: 'ca-capsuleIcon', 'aria-hidden': 'true' }, renderBotIcon()),
        h('span', {
          className: 'ca-capsuleDot',
          'data-enabled-dot': enabled ? 'true' : 'false',
          'data-dot-state': dotState,
          'aria-hidden': 'true',
        }))

        var popup = null
        if (open) {
          // 定位、层级、宽度（含窄屏夹取）、磨砂材质/阴影都在 .ca-pop 样式里；这里只给坐标。
          var style = {}
          if (popPos) { style.left = popPos.left + 'px'; style.top = popPos.top + 'px' }
          var popNode = h('div', {
            className: 'ca-pop ca-popSingle' + (pane === 'model' ? ' ca-popModel' : ''),
            role: 'dialog',
            'aria-label': t.nav + ' · ' + t.sessionScopeTitle,
            'data-pane': pane,
            'data-session-scope': 'single',
            'data-effective-enabled': enabled ? 'true' : 'false',
            'data-effective-strategy': strategy,
            ref: popRef,
            style: style,
          }, popupChildren)
          popup = typeof createPortal === 'function' && typeof document !== 'undefined' && document.body ? createPortal(popNode, document.body) : popNode
        }

        return h('span', { className: 'ca-capsuleWrap', ref: wrapRef }, trigger, popup)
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
      var handles = { locale: null, form: null, remote: null, catalogNamespace: null, commandsNamespace: null, catalogState: 'pending', remoteVersion: 0 }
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
          console.error('[consult-advisor] capsule skipped:', error)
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
          try {
            return Promise.resolve(form.mutate(ops)).catch(function () { return false })
          } catch (_error) {
            return Promise.resolve(false)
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
          executeAdvisorCommand: executeAdvisorCommand,
          valueOf: valueOf,
          mutateOps: mutateOps,
          createPortal: createPortal,
          renderCatalogBrowser: browserHelpers.renderCatalogBrowser,
        }

        var AdvisorSection = createAdvisorSection(sharedDeps)
        var AdvisorCapsule = createAdvisorCapsule(sharedDeps)

        slots.inject('settings.section', function () {
          return slots.register({
            name: 'settings.section',
            id: 'consult-advisor',
            order: 30,
            label: function () { return TEXT[readLang()].nav },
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
