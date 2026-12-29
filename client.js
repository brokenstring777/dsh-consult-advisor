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
        capsuleLabel: '顾问',
        enabled: '启用顾问',
        enabledHintNeedModel: '先选择顾问模型；选择模型后开启',
        reenableHint: '该对话来自旧版升级，已按失败关闭暂停派发；请在本对话重新开启一次顾问。',
        pickModel: '选择模型',
        effort: '推理强度',
        effortDefault: '默认',
        thinkingDepth: '思考深度',
        thinkingDepthHint: '仅作用于本对话的顾问；默认档位继承全局或适配器默认。',
        thinkingDepthUnavailable: '该模型未声明可用的思考深度档位。',
        strategy: '协作模式',
        strategyMinimax: '节点把关',
        strategyMinimaxShort: '把关',
        strategyMinimaxHint: '关键节点把关，均衡介入',
        strategyBreakthrough: '疑难会诊',
        strategyBreakthroughShort: '会诊',
        strategyBreakthroughHint: '仅遇难题求助，不拖慢普通回复',
        strategyProactive: '定时巡检',
        strategyProactiveShort: '巡检',
        strategyProactiveHint: '按步定时巡查，介入更频',
        finalReview: '收尾复核',
        finalReviewHint: '回合收尾时由运行时请顾问复核一次（初答可能已显示），会额外等待约 20–60 秒；有建议就让主模型补充或改写回复，无硬伤时静默。',
        finalReviewOn: '已开启',
        finalReviewOff: '已关闭',
        reviewRowTitle: '顾问审阅建议',
        reviewRowPartialTitle: '顾问审阅建议（审阅不完整）',
        reviewRowFailedTitle: '顾问本轮未给出意见',
        reviewRowPatrolFailedTitle: '顾问巡检未完成',
        reviewRowAuditTitle: '独立复核意见（谱系未核实）',
        reviewRowDispositionTitle: '独立复核处置回执（谱系未核实）',
        reviewRowUnresolved: '未决 {n} 项',
        reviewRowDisagreed: '分歧未决 {n} 项',
        reviewRowAllResolved: '已逐项回应',
        reviewRowFailureKind: '原因',
        reviewRowFailureSep: '：',
        failureKindRateLimited: '接口限流',
        failureKindServerError: '上游服务异常',
        failureKindTimeout: '响应超时',
        failureKindRouteUnavailable: '路由不可用',
        failureKindUnparsableOutput: '输出无法解析',
        failureKindTruncatedOutput: '输出被截断',
        failureKindCancelled: '已取消',
        failureKindNotConfirmed: '未获确认',
        failureKindUnknown: '调用失败',
        reviewActionIgnore: '忽略',
        reviewActionQuote: '引用到输入框',
        reviewActionIgnored: '已忽略',
        reviewActionIgnoredUnlogged: '已忽略（未写入决策日志）',
        reviewActionQuoted: '已引用到输入框',
        reviewActionPending: '处理中…',
        reviewActionFailed: '操作失败',
        reviewActionNotFound: '该建议记录已过期或不可忽略',
        recoveryLowerEffort: '降为 {level} 思考',
        recoveryLowerEffortDone: '已切至 {level}，下次调用生效',
        recoveryPickModel: '切换顾问模型',
        reviewTailReceived: '已附顾问审阅意见',
        reviewTailPartial: '已附顾问意见（审阅不完整）',
        reviewTailFailed: '顾问本轮未给出意见',
        reviewTailPatrolFailed: '本轮顾问巡检未完成',
        reviewTailAudit: '已附独立复核意见（谱系未核实）',
        reviewTailDisposition: '独立复核回执（谱系未核实）',
        reviewTailResponded: '主模型已回应',
        reviewTailFailuresCount: '本轮另有 {n} 次未完成',
        reviewRowTextOnly: '纯文本复核',
        reviewRowDroppedNit: '已滤 {n} 条 nit',
        reviewTailShow: '查看建议',
        reviewTailShowReason: '查看原因',
        reviewTailHide: '收起',
        allProviders: '全部',
        searchPlaceholder: '搜索顾问模型…',
        searchEmpty: '没有匹配的模型。',
        unavailable: '设置暂不可写。',
        loading: '读取中…',
        menuBack: '返回',
        menuOff: '未开启',
        menuNone: '未选择模型',
        menuPick: '选择顾问模型',
        menuEmpty: '没有可用的模型目录。',
        menuFailed: '读取模型目录失败。',
        menuNotReady: '模型目录服务尚未就绪。',
        catalogEmptyHint: '下一步：请先在宿主或对应模型插件中配置并启用至少一个模型提供方，然后重试。',
        catalogFailedHint: '下一步：检查模型提供方的配置与连接后重试；也可在对话中运行 /advisor models 查看宿主当前目录。',
        catalogNotReadyHint: '下一步：请稍候重试；若持续出现，请检查当前 DSH 版本及模型目录服务是否可用。',
        catalogRetry: '重新加载模型目录',
        searchClear: '清空搜索',
        sessionScopeTitle: '本对话',
        sessionModelLabel: '顾问模型',
        capsuleStatusOn: '已开启',
        capsuleStatusNoModel: '未选模型',
        capsuleStatusReenable: '迁移待重开',
        capsuleStatusSameModel: '与主模型相同，已跳过，请更换顾问模型',
        sessionEnableToggleLabel: '启用顾问',
        capsuleAriaOn: '顾问已开启，点击打开设置面板',
        capsuleAriaOff: '顾问未开启，点击打开设置面板',
        capsuleAriaNoModel: '顾问已开启但未选择模型，点击选择模型',
        capsuleAriaReenable: '顾问迁移待重开，点击打开设置面板',
        capsuleAriaSameModel: '与主模型相同，已跳过，请更换顾问模型；点击打开设置面板',
        sameModelWarn: '当前顾问与主模型使用同一路由（{route}），该对话会自动跳过、不调用顾问。请为顾问改选其他模型。',
        sameModelOptionTag: '与主模型相同，会被跳过',
        enableConfirmNotice: '外发前确认已开启：每次常规外发都会先展示预览卡；显式独立复核（/advisor audit）仍强制确认。',
        decisionLog: '决策日志',
        decisionLogHint: '把每次顾问介入的元数据写到本地文件（只记次数、耗时、Token 与建议哈希，不记正文），便于事后统计效果。',
        settingsIntro: '日常开关、模型、思考深度、协作模式、收尾复核在输入框旁的顾问胶囊里设置。',
        settingsAdvancedGroup: '高级选项',
        settingsConfirmHint: '新装默认关闭：常规单包静默脱敏外发。开启后常规外发先展示预览卡；独立复核（/advisor audit）无论开关如何都强制确认。',
        settingsRedactLabel: '脱敏',
        settingsPrivacyHint: '完整档含对话与工具输出；仅对话文字档只发用户与助手文字。',
        settingsPrivacyFull: '完整（full）',
        settingsPrivacySummary: '仅对话文字',
        privacyTier: '隐私档位',
        confirmBeforeSend: '外发前确认',
        redactBeforeSendHint: '把路径、邮箱、长数字等机器标识在发送前打码。',
        commandFailed: '命令执行失败，请查看 /advisor status。',
        failed: '保存失败，请重试。',
        probeAction: '测试连通',
        probeTesting: '测试中…',
        probeIdle: '检测',
        probeOk: '已连通 · {ms}',
        probeErrAuxDisabled: '未放行辅助调用：请在模型插件设置中开启 allowAuxiliary',
        probeErrRateLimitedRetry: '触发限流，请 {s} 秒后重试',
        probeErrRateLimited: '触发限流，请稍后再试',
        probeErrAuth: '鉴权失败或当前路由受限',
        probeErrUntrusted: '本地请求来源校验未通过（untrusted_request）',
        probeErrRouteNotAllowed: '测活路由与当前对话配置不一致（route_not_allowed）',
        probeErrTimeout: '测活响应超时',
        probeErrEmpty: '返回空正文，建议降低思考深度或重试',
        probeErrNoEndpoint: '当前环境未挂载测活接口，可在对话运行 /advisor test',
        probeErrSessionNotFound: '当前会话不存在或已关闭，请刷新后重试',
        probeErrGeneric: '测活失败：{detail}',
        livePhaseThinking: '思考中',
        livePhaseOutput: '输出中',
        livePhaseClosing: '收尾中',
        livePhaseQuiet: '等待上游响应',
        livePhaseConnecting: '连接中',
        liveUsageSessionCount: '本对话已调用 {n} 次',
        liveUsageSessionLimit: '本对话 {used}/{max} 次',
        liveUsageDayLimit: '今日 {used}/{max} 次',
        auditShortcutLabel: '独立复核',
        auditHint: '仅作用于下一条消息收尾，发送前强制确认预览',
        auditNeedEnable: '需先选好模型并开启本对话顾问',
        auditBusyHint: '当前轮已进入复核或待回应，暂不能修改',
        auditStatusPending: '已标记 · {template}',
        auditStatusRunning: '本轮执行中',
        auditStatusAwaiting: '待主模型回应',
        auditStatusOff: '未标记',
        auditTemplateGeneral: '通用',
        auditTemplateSecurity: '安全',
        auditTemplateArchitecture: '架构',
        auditTemplateRelease: '发布',
        auditDescGeneral: '通用复查，不限定领域',
        auditDescSecurity: '鉴权、注入与密钥泄露',
        auditDescArchitecture: '边界、状态与兼容性',
        auditDescRelease: '版本、回滚与发布门禁',
        auditCancel: '取消独立复核标记',
        auditMarkedNotice: '已标记独立复核 · {template}',
        auditCancelledNotice: '已取消独立复核标记',
        askOnceLabel: '临时问一次',
        askOnceHint: '填入命令，不自动发送',
        askNeedModel: '先选好顾问模型',
        askInserted: '已填入输入框，补充问题后发送',
        askCopied: '已复制命令，粘贴到输入框补充问题',
        askManualHint: '请手动复制下面的命令，粘贴到输入框补充问题',
      },
      en: {
        nav: 'Advisor',
        capsuleLabel: 'Advisor',
        enabled: 'Enable advisor',
        enabledHintNeedModel: 'Pick a model first; then enable.',
        reenableHint: 'This chat was migrated from an older version and is paused fail-closed. Re-enable the advisor once in this chat.',
        pickModel: 'Pick model',
        effort: 'Reasoning effort',
        effortDefault: 'Default',
        thinkingDepth: 'Thinking depth',
        thinkingDepthHint: 'Applies only to the advisor in this conversation. Default inherits the global setting or adapter default.',
        thinkingDepthUnavailable: 'This model declares no thinking-depth levels.',
        strategy: 'Collaboration mode',
        strategyMinimax: 'Checkpoint Review',
        strategyMinimaxShort: 'Review',
        strategyMinimaxHint: 'Checks key milestones with balanced pacing',
        strategyBreakthrough: 'Hard-Case Consult',
        strategyBreakthroughShort: 'Consult',
        strategyBreakthroughHint: 'Only when stuck; no delay on normal replies',
        strategyProactive: 'Periodic Patrol',
        strategyProactiveShort: 'Patrol',
        strategyProactiveHint: 'Patrols on step intervals; more frequent',
        finalReview: 'Turn-end review',
        finalReviewHint: 'At turn end (the initial reply may already be visible) the runtime asks the advisor once, adding roughly 20–60s of wait; if there is advice the main model follows up or rewrites its reply, and stays silent when there is nothing to fix.',
        finalReviewOn: 'On',
        finalReviewOff: 'Off',
        reviewRowTitle: 'Advisor review',
        reviewRowPartialTitle: 'Advisor review (incomplete)',
        reviewRowFailedTitle: 'Advisor gave no advice this turn',
        reviewRowPatrolFailedTitle: 'Advisor patrol did not complete',
        reviewRowAuditTitle: 'Independent audit (lineage unverified)',
        reviewRowDispositionTitle: 'Audit disposition (lineage unverified)',
        reviewRowUnresolved: '{n} unresolved',
        reviewRowDisagreed: '{n} open disagreement(s)',
        reviewRowAllResolved: 'all items responded',
        reviewRowFailureKind: 'Reason',
        reviewRowFailureSep: ': ',
        failureKindRateLimited: 'Rate limited',
        failureKindServerError: 'Upstream error',
        failureKindTimeout: 'Timed out',
        failureKindRouteUnavailable: 'Route unavailable',
        failureKindUnparsableOutput: 'Unparsable output',
        failureKindTruncatedOutput: 'Output truncated',
        failureKindCancelled: 'Cancelled',
        failureKindNotConfirmed: 'Not confirmed',
        failureKindUnknown: 'Call failed',
        reviewActionIgnore: 'Ignore',
        reviewActionQuote: 'Quote to input',
        reviewActionIgnored: 'Ignored',
        reviewActionIgnoredUnlogged: 'Ignored (not written to the decision log)',
        reviewActionQuoted: 'Quoted to input',
        reviewActionPending: 'Working…',
        reviewActionFailed: 'Action failed',
        reviewActionNotFound: 'This advice record has expired or can no longer be ignored',
        recoveryLowerEffort: 'Lower thinking to {level}',
        recoveryLowerEffortDone: 'Lowered to {level}; takes effect on the next call',
        recoveryPickModel: 'Switch advisor model',
        reviewTailReceived: 'Advisor review attached',
        reviewTailPartial: 'Advisor advice attached (incomplete review)',
        reviewTailFailed: 'Advisor gave no advice this turn',
        reviewTailPatrolFailed: 'Advisor patrol did not complete this turn',
        reviewTailAudit: 'Independent audit attached (lineage unverified)',
        reviewTailDisposition: 'Audit disposition (lineage unverified)',
        reviewTailResponded: 'main model responded',
        reviewTailFailuresCount: '{n} more incomplete this turn',
        reviewRowTextOnly: 'Text-only review',
        reviewRowDroppedNit: '{n} nit filtered',
        reviewTailShow: 'View advice',
        reviewTailShowReason: 'View reason',
        reviewTailHide: 'Hide',
        allProviders: 'All',
        searchPlaceholder: 'Search advisor models…',
        searchEmpty: 'No matching models.',
        unavailable: 'Settings are read-only here.',
        loading: 'Loading…',
        menuBack: 'Back',
        menuOff: 'Off',
        menuNone: 'No model',
        menuPick: 'Select advisor model',
        menuEmpty: 'No model catalog is available.',
        menuFailed: 'Could not read the model catalog.',
        menuNotReady: 'Model catalog service is not ready yet.',
        catalogEmptyHint: 'Next: configure and enable at least one model provider in DSH or its model plugin, then retry.',
        catalogFailedHint: 'Next: check the model provider configuration and connection, then retry; you can also run /advisor models in chat to inspect the host catalog.',
        catalogNotReadyHint: 'Next: wait a moment and retry; if this persists, check the DSH version and whether the model catalog service is available.',
        catalogRetry: 'Reload model catalog',
        searchClear: 'Clear search',
        sessionScopeTitle: 'This chat',
        sessionModelLabel: 'Advisor model',
        capsuleStatusOn: 'On',
        capsuleStatusNoModel: 'No model',
        capsuleStatusReenable: 'Re-enable required',
        capsuleStatusSameModel: 'Same as main model — skipped; choose another advisor model',
        sessionEnableToggleLabel: 'Enable advisor',
        capsuleAriaOn: 'Advisor is on, click to open controls',
        capsuleAriaOff: 'Advisor is off, click to open controls',
        capsuleAriaNoModel: 'Advisor is on with no model selected, click to pick a model',
        capsuleAriaReenable: 'Advisor migration requires re-enabling, click to open controls',
        capsuleAriaSameModel: 'Same as main model — skipped; choose another advisor model. Click to open controls',
        sameModelWarn: 'The advisor and main model use the same route ({route}). This chat skips consultation automatically; choose a different advisor model.',
        sameModelOptionTag: 'Same as main — skipped',
        enableConfirmNotice: 'Confirm before sending is on: every regular outbound request shows a preview first. Explicit audit (/advisor audit) still requires confirmation.',
        decisionLog: 'Decision log',
        decisionLogHint: 'Write each advisor call metadata to a local file (counts, latency, tokens and an advice hash — never the text) so you can review the effect afterwards.',
        settingsIntro: 'Daily toggle, model, thinking depth, collaboration mode, and turn-end review are configured in the advisor capsule next to the input box.',
        settingsAdvancedGroup: 'Advanced',
        settingsConfirmHint: 'Fresh installs default off: ordinary single-payload sends go out silently after redaction. When on, regular outbound requests show a preview card first. Explicit audit (/advisor audit) always requires confirmation either way.',
        settingsRedactLabel: 'Redaction',
        settingsPrivacyHint: 'Full sends bounded conversation context and tool outputs; Conversation text only sends user and assistant text turns.',
        settingsPrivacyFull: 'Full',
        settingsPrivacySummary: 'Conversation text only',
        privacyTier: 'Privacy tier',
        confirmBeforeSend: 'Confirm before sending',
        redactBeforeSendHint: 'Mask paths, emails and long numbers before sending.',
        commandFailed: 'Command failed. Check /advisor status.',
        failed: 'Could not save. Try again.',
        probeAction: 'Test connection',
        probeTesting: 'Testing…',
        probeIdle: 'Run',
        probeOk: 'Connected · {ms}',
        probeErrAuxDisabled: 'Auxiliary calls disabled: enable allowAuxiliary in the model plugin settings',
        probeErrRateLimitedRetry: 'Rate limited, retry in {s}s',
        probeErrRateLimited: 'Rate limited, please try again later',
        probeErrAuth: 'Authentication failed or route restricted',
        probeErrUntrusted: 'Local request origin check failed (untrusted_request)',
        probeErrRouteNotAllowed: 'Probe route does not match this chat configuration (route_not_allowed)',
        probeErrTimeout: 'Probe request timed out',
        probeErrEmpty: 'Empty reply body; try a lower thinking depth or retry',
        probeErrNoEndpoint: 'Probe endpoint unavailable here; run /advisor test in chat',
        probeErrSessionNotFound: 'This chat session was not found or has closed. Refresh and try again.',
        probeErrGeneric: 'Probe failed: {detail}',
        livePhaseThinking: 'Thinking',
        livePhaseOutput: 'Writing',
        livePhaseClosing: 'Finishing',
        livePhaseQuiet: 'Waiting for upstream',
        livePhaseConnecting: 'Connecting',
        liveUsageSessionCount: '{n} calls in this chat',
        liveUsageSessionLimit: 'This chat {used}/{max}',
        liveUsageDayLimit: 'Today {used}/{max}',
        auditShortcutLabel: 'Independent audit',
        auditHint: 'Applies only to the end of your next message; a confirmation preview is always required before sending.',
        auditNeedEnable: 'Pick a model and enable the advisor for this chat first',
        auditBusyHint: 'This turn is already under audit or awaiting a reply; changes are unavailable',
        auditStatusPending: 'Armed · {template}',
        auditStatusRunning: 'Running',
        auditStatusAwaiting: 'Awaiting reply',
        auditStatusOff: 'Off',
        auditTemplateGeneral: 'General',
        auditTemplateSecurity: 'Security',
        auditTemplateArchitecture: 'Architecture',
        auditTemplateRelease: 'Release',
        auditDescGeneral: 'General review, no domain focus',
        auditDescSecurity: 'Auth, injection, and secret leaks',
        auditDescArchitecture: 'Boundaries, state, and compatibility',
        auditDescRelease: 'Versioning, rollback, and release gates',
        auditCancel: 'Cancel independent audit mark',
        auditMarkedNotice: 'Independent audit marked · {template}',
        auditCancelledNotice: 'Independent audit mark cancelled',
        askOnceLabel: 'Ask once',
        askOnceHint: 'Fills the command, never sends',
        askNeedModel: 'Pick an advisor model first',
        askInserted: 'Inserted into the input box — add your question and send',
        askCopied: 'Command copied — paste it into the input box and add your question',
        askManualHint: 'Copy the command below into the input box and add your question',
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
      '@keyframes ca-dot-pulse{0%,100%{opacity:.55;transform:scale(.9)}50%{opacity:1;transform:scale(1.1)}}',
      // ---- 通用提示与基础控件（0.15.0 的全局设置页样式见文件末尾 .ca-settings*） ----
      '.ca-hint{color:var(--dsw-alias-label-secondary,#777);margin-top:3px;font-size:12px;line-height:18px;max-width:600px}',
      '.ca-warnBanner{padding:7px 10px;border-radius:var(--dsw-radius-sm,8px);font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e));background:rgba(245,158,11,.1);border:.5px solid rgba(245,158,11,.28)}',
      '.ca-catalogHelp{padding:0 10px 4px;max-width:none}',
      '.ca-catalogRetry{margin:4px 10px 8px;align-self:flex-start}',
      '.ca-capsuleNotice{margin:4px 2px 2px;padding:6px 8px;font-size:11.5px;line-height:17px}',
      '.ca-switch{position:relative;display:inline-flex;flex:none;width:36px;height:20px;border-radius:999px;border:0;padding:0;cursor:pointer;background:var(--dsw-alias-border-l3,rgba(127,127,127,.35));transition:background .15s}',
      '.ca-switch[data-on="true"]{background:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4c78ff);outline-offset:2px}',
      '.ca-switch:disabled{opacity:.5;cursor:default}',
      '.ca-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:.5px solid var(--dsw-alias-border-l3,rgba(127,127,127,.35));background:transparent;color:var(--dsw-alias-label-primary,inherit);font:inherit;font-size:12px;line-height:16px;font-weight:500;padding:5px 11px;border-radius:var(--dsw-radius-sm,8px);cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s}',
      '.ca-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.12))}',
      '.ca-btn:disabled{opacity:.45;cursor:default}',
      '.ca-btnPrimary{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4c78ff) 45%,transparent);background:var(--dsw-alias-state-business-tertiary,rgba(76,120,255,.1));color:var(--dsw-alias-state-business-primary,#4c78ff)}',
      '.ca-btnPrimary:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-tertiary,rgba(76,120,255,.12)),var(--dsw-alias-state-business-primary,#4c78ff) 8%)}',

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
      '.ca-capsuleDot{flex:none;width:6px;height:6px;border-radius:50%;background-color:var(--dsw-static-neutral-400,#9ca3af)}',
      '.ca-capsuleDot[data-enabled-dot="true"],.ca-capsuleDot[data-dot-state="on"]{background-color:var(--dsw-alias-state-success-primary,#10b981)}',
      '.ca-capsuleDot[data-dot-state="off"]{background-color:var(--dsw-static-neutral-400,#9ca3af)}',
      '.ca-capsuleDot[data-dot-state="pending"],.ca-capsuleDot[data-dot-state="warn"]{background-color:var(--dsw-alias-state-warn-primary,#f59e0b)}',
      '.ca-capsuleDot[data-active="true"]{animation:ca-dot-pulse 1.4s ease-in-out infinite}',
      '@container (max-width:520px){.ca-capsule{padding:0 6px}}',

      // ---- 胶囊弹出菜单（对齐 DSH 原生模型选择器 ._9r0rkG_menu / settingsMenu） ----
      '.ca-pop{position:fixed;z-index:2147483000;box-sizing:border-box;width:min(248px,calc(100vw - 24px));max-width:calc(100vw - 24px);max-height:min(380px,calc(100vh - 24px));max-height:min(380px,calc(100dvh - 24px));display:flex;flex-direction:column;padding:4px;border:0;border-radius:var(--dsw-radius-lg,10px);background-color:var(--dsw-menu-surface-fill,rgba(255,255,255,.96));background-image:none;backdrop-filter:var(--dsw-menu-backdrop-filter,blur(40px) saturate(150%));-webkit-backdrop-filter:var(--dsw-menu-backdrop-filter,blur(40px) saturate(150%));color:var(--dsw-alias-label-primary,#141413);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1,#E8E6DC);box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px #E8E6DC,0 3px 8px 0 rgba(0,0,0,.04),0 0 20px 0 rgba(0,0,0,.05));overflow:hidden;animation:ca-pop-in .12s ease-out;transform-origin:left bottom;isolation:isolate;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2,rgba(127,127,127,.3));--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2,rgba(127,127,127,.5))}',
      'body[data-ds-dark-theme] .ca-pop{background-color:var(--dsw-menu-surface-fill,rgba(48,48,46,.96));color:var(--dsw-alias-label-primary,#FAF9F5);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1,rgba(255,255,255,.12));box-shadow:var(--dsw-elevation-prominent,0 0 0 .5px rgba(255,255,255,.14),0 3px 8px 0 rgba(0,0,0,.3),0 0 20px 0 rgba(0,0,0,.35))}',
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
      '.ca-reviewTag{flex:none;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 6px;border-radius:999px;font-size:11px;line-height:18px;color:var(--dsw-alias-label-secondary,#4b5563);background:var(--dsw-alias-bg-module-platform,rgba(127,127,127,.12))}',
      'body[data-ds-dark-theme] .ca-reviewTag{color:#d6d3cd;background:rgba(255,255,255,.1)}',
      '.ca-reviewPreview{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:12.5px}',
      '.ca-reviewChevron{flex:none;color:var(--dsw-alias-label-secondary,#6b7280);transition:transform .12s ease}',
      '.ca-reviewBody{box-sizing:border-box;width:calc(100% - 20px);max-height:200px;margin:4px 0 6px 20px;padding:10px 12px;overflow:auto;border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-markdown-code-block,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary,#374151);font-size:12.5px;line-height:18px;white-space:pre-wrap;word-break:break-word}',
      '.ca-reviewActions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:0 0 2px 20px}',
      '.ca-reviewActionBtn{padding:1px 8px;border:1px solid var(--dsw-alias-line-secondary,rgba(127,127,127,.24));border-radius:999px;background:none;color:var(--dsw-alias-label-secondary,#4b5563);font:inherit;font-size:11.5px;line-height:18px;cursor:pointer}',
      '.ca-reviewActionBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.1));color:var(--dsw-alias-label-primary,inherit)}',
      '.ca-reviewActionBtn:disabled{opacity:.55;cursor:not-allowed}',
      '.ca-reviewActionNotice{color:var(--dsw-alias-label-tertiary,#6b7280);font-size:11.5px;line-height:18px}',
      '.ca-recoveryNotice{flex:1 1 100%;min-width:0;color:var(--dsw-alias-label-tertiary,#6b7280);font-size:11.5px;line-height:18px;word-break:break-word}',
      '.ca-recoveryOk{color:var(--dsw-alias-state-success-primary,#15803d)}',
      '.ca-recoveryErr{color:var(--dsw-alias-state-danger,#b42318)}',
      '.ca-recoveryPending{color:var(--dsw-alias-label-tertiary,#6b7280)}',
      'body[data-ds-dark-theme] .ca-recoveryOk{color:#34d399}',
      'body[data-ds-dark-theme] .ca-recoveryErr{color:#fca5a5}',
      'body[data-ds-dark-theme] .ca-recoveryPending{color:#c2c0b6}',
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
      '.ca-menuOption.ca-selected{background-color:var(--dsw-alias-state-business-tertiary,rgba(76,120,255,.1))}',
      'body[data-ds-dark-theme] .ca-menuOption.ca-selected{background-color:rgba(76,120,255,.18)}',
      '.ca-menuOption.ca-selected:disabled{background-color:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08))}',
      '.ca-auditList .ca-menuOption{padding:7px 8px}',
      '.ca-auditList .ca-menuOptionDesc{white-space:normal;overflow:visible;text-overflow:clip;line-height:16px}',
      '.ca-auditCancel{width:calc(100% - 8px);margin:6px 4px 2px;flex:none}',
      '.ca-menuOptionCheck{flex:0 0 14px;display:grid;place-items:center;color:var(--dsw-alias-label-primary,#141413)}',
      '.ca-menuOptionCheck svg{width:14px;height:14px;display:block}',
      '.ca-popSingle .ca-capsuleNotice{margin:2px 4px 4px;padding:6px 8px;border-radius:var(--dsw-radius-md,8px);font-size:11.5px;line-height:16px}',
      '.ca-popSingle .ca-capsuleNotice.ca-hint{color:var(--dsw-alias-label-secondary,#3D3D3A);background-color:var(--dsw-alias-bg-module-platform,rgba(20,20,19,.045));border:0}',
      '.ca-popSingle .ca-capsuleNotice.ca-hint[data-hint="need-model"],.ca-popSingle .ca-capsuleNotice.ca-hint[data-hint="need-model-before-enable"]{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.ca-pop .ca-warnBanner{color:var(--dsw-alias-state-warn-label,var(--dsw-alias-state-warn-primary,#92400e));background-color:var(--dsw-alias-state-warn-tertiary,rgba(245,158,11,.12));border:0}',
      '.ca-pop .ca-hint{color:var(--dsw-alias-label-tertiary,#6D6B64);margin-top:0}',
      '.ca-liveBar{display:flex;align-items:center;gap:6px;min-width:0;margin:2px 4px 4px;padding:6px 8px;border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-state-business-tertiary,rgba(76,120,255,.1));color:var(--dsw-alias-label-primary,#141413);font-size:11.5px;line-height:16px}',
      '.ca-liveBarDot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary,#4c78ff);animation:ca-dot-pulse 1.4s ease-in-out infinite}',
      '.ca-liveBarText{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ca-liveBarRoute{color:var(--dsw-alias-label-tertiary,#6D6B64)}',
      '.ca-liveBarTime{flex:none;color:var(--dsw-alias-label-secondary,#3D3D3A);font-variant-numeric:tabular-nums}',
      '.ca-sessionUsage{margin:2px 8px 4px;color:var(--dsw-alias-label-tertiary,#6D6B64);font-size:11px;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}',
      '.ca-askDraft{margin:2px 4px 4px;padding:6px 8px;border-radius:var(--dsw-radius-md,8px);border:.5px solid var(--dsw-alias-border-l2,rgba(127,127,127,.28));background-color:var(--dsw-alias-bg-module-platform,rgba(20,20,19,.045));color:var(--dsw-alias-label-primary,#141413);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11.5px;line-height:17px;white-space:pre-wrap;word-break:break-all;-webkit-user-select:all;user-select:all;cursor:text}',
      'body[data-ds-dark-theme] .ca-askDraft{border-color:rgba(255,255,255,.2);background-color:rgba(255,255,255,.08);color:#f3f1ea}',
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
      'body[data-ds-dark-theme] .ca-liveBar{background:rgba(76,120,255,.16)}',
      'body[data-ds-dark-theme] .ca-sessionUsage{color:var(--dsw-alias-label-tertiary,#9C9A92)}',
      '.ca-probeStatus{margin:1px 8px 4px;padding:4px 8px;border-radius:var(--dsw-radius-sm,6px);font-size:11.5px;line-height:16px;white-space:normal;word-break:break-word}',
      '.ca-probeOk{color:var(--dsw-alias-state-success-primary,#15803d);background:rgba(16,185,129,.1)}',
      '.ca-probeErr{color:var(--dsw-alias-state-danger,#b42318);background:rgba(239,68,68,.09)}',
      'body[data-ds-dark-theme] .ca-probeOk{color:#34d399;background:rgba(16,185,129,.16)}',
      'body[data-ds-dark-theme] .ca-probeErr{color:#fca5a5;background:rgba(239,68,68,.16)}',
      'body[data-ds-dark-theme] .ca-popSingle .ca-capsuleNotice.ca-hint{color:var(--dsw-alias-label-secondary,#C2C0B6);background-color:rgba(255,255,255,.06)}',
      '@media (prefers-reduced-motion:reduce){.ca-pop{animation:none}.ca-switch,.ca-switchKnob,.ca-popCell,.ca-menuBackBtn,.ca-menuOption,.ca-menuItem{transition:none}.ca-capsuleDot[data-active="true"],.ca-liveBarDot{animation:none}}',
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

    function formatElapsedSec(ms) {
      var total = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0
      var minutes = Math.floor(total / 60)
      var seconds = total % 60
      if (minutes <= 0) return total + 's'
      return minutes + 'm ' + (seconds < 10 ? '0' : '') + seconds + 's'
    }

    /**
     * 把测活失败结果翻译成一句用户能看懂的话。
     * 胶囊与审阅行恢复动作共用同一份映射，避免两处文案漂移。
     * @param {object} t 当前语言的词典。
     * @param {unknown} res 测活结果。
     * @returns {string} 失败提示。
     */
    function formatProbeFailureText(t, res) {
      var r = res !== null && typeof res === 'object' ? res : {}
      var status = typeof r.status === 'string' ? r.status : ''
      var reason = typeof r.reason === 'string' ? r.reason : ''
      var code = typeof r.code === 'string' ? r.code : ''
      var httpStatus = r.httpStatus
      if (code === 'AUX_DISABLED') return t.probeErrAuxDisabled
      if (reason === 'session_not_found') return t.probeErrSessionNotFound
      if (httpStatus === 429 || status === 'rate_limited' || reason === 'rate_limited' || reason === 'probe_daily_limit' || reason === 'probe_in_progress') {
        return Number.isInteger(r.retryAfterSeconds) && r.retryAfterSeconds > 0
          ? t.probeErrRateLimitedRetry.replace('{s}', String(r.retryAfterSeconds))
          : t.probeErrRateLimited
      }
      if (reason === 'untrusted_request') return t.probeErrUntrusted || t.probeErrAuth
      if (reason === 'route_not_allowed') return t.probeErrRouteNotAllowed || t.probeErrAuth
      if (httpStatus === 401 || httpStatus === 403) {
        return t.probeErrAuth
      }
      if (status === 'timeout' || reason === 'probe_timeout') return t.probeErrTimeout
      if (reason === 'empty_output_after_reasoning' || reason === 'empty_probe_output') return t.probeErrEmpty
      if (status === 'no_endpoint') return t.probeErrNoEndpoint
      var detail = [reason, code, httpStatus].filter(Boolean).join(' / ') || status || 'failed'
      return t.probeErrGeneric.replace('{detail}', detail)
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

    /**
     * 只读拉取当前会话的轻量统计与在途进度。
     *
     * 仅使用 GET + no-store；不发送任何会话正文。404/401/403 或网络异常视为
     * 宿主未提供该只读端点（停止轮询），429 交由调用方退避重试。
     * @param {string} sessionId 当前会话 id。
     * @returns {Promise<{ok: boolean, session?: object|null, global?: object|null, audit?: object|null, modelEfforts?: string[]|null, unsupported?: boolean, rateLimited?: boolean}>} 结果。
     */
    function fetchSessionStats(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') {
        return Promise.resolve({ ok: false, unsupported: true })
      }
      var fetchFn = resolveFetchFn()
      if (!fetchFn) return Promise.resolve({ ok: false, unsupported: true })
      var url = resolveHttpOrigin() + STATS_PATH + '?sessionId=' + encodeURIComponent(sessionId)
      var request
      try {
        request = fetchFn(url, { method: 'GET', cache: 'no-store' })
      } catch (_error) {
        return Promise.resolve({ ok: false, unsupported: true })
      }
      return Promise.resolve(request).then(function (res) {
        if (!res) return { ok: false, unsupported: true }
        var status = typeof res.status === 'number' ? res.status : 0
        if (status === 429) return { ok: false, rateLimited: true }
        var ok = res.ok === true || (status >= 200 && status < 300)
        if (!ok) return { ok: false, unsupported: true }
        return Promise.resolve(res.json()).then(function (data) {
          if (data && data.ok === true) {
            return {
              ok: true,
              session: data.session === undefined || data.session === null ? null : data.session,
              global: data.global === undefined || data.global === null ? null : data.global,
              audit: data.audit && typeof data.audit === 'object' ? data.audit : null,
              modelEfforts: Array.isArray(data.modelEfforts) ? data.modelEfforts : null,
            }
          }
          return { ok: false, unsupported: true }
        }, function () {
          return { ok: false, unsupported: true }
        })
      }, function () {
        return { ok: false, unsupported: true }
      })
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
        if (res.status === 404) {
          return res.json().then(function (data) {
            if (data && typeof data === 'object' && !Array.isArray(data)
              && typeof data.status === 'string' && data.status !== '') {
              return { ok: false, status: data.status, reason: data.reason, httpStatus: 404 }
            }
            return { ok: false, status: 'no_endpoint', reason: 'not_found' }
          }, function () {
            return { ok: false, status: 'no_endpoint', reason: 'not_found' }
          })
        }
        var retryHeader = !res.ok && res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null
        var retrySec = retryHeader !== null && retryHeader !== undefined && retryHeader !== '' ? Math.ceil(Number(retryHeader)) : 0
        return res.json().then(function (data) {
          var retryExtra = Number.isInteger(retrySec) && retrySec > 0 ? { retryAfterSeconds: retrySec } : {}
          if (data && typeof data === 'object') {
            if (res.ok) return data
            var withMeta = typeof data.httpStatus === 'number' ? data : Object.assign({ httpStatus: res.status }, data)
            return typeof withMeta.retryAfterSeconds === 'number' ? withMeta : Object.assign({}, withMeta, retryExtra)
          }
          return { ok: false, status: 'unavailable', reason: 'invalid_response', httpStatus: res.status }
        }, function () {
          return { ok: res.ok, status: res.ok ? 'ok' : (res.status === 401 || res.status === 403 ? 'forbidden' : 'unavailable'), reason: 'invalid_json', httpStatus: res.status }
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
        if (res.status === 404) {
          // 404 语义分流：服务端对未知决策 id 返回结构化 JSON（status: 'not_found' / reason: 'unknown_decision_id'），
          // 须原样透传给调用方；只有空体 / 非 JSON / 无 status 字段（路由不存在）才判为 no_endpoint。
          return Promise.resolve(res.json()).then(function (data) {
            if (data && typeof data === 'object' && typeof data.status === 'string' && data.status !== '') {
              return { ok: false, status: data.status, reason: typeof data.reason === 'string' ? data.reason : undefined }
            }
            return { ok: false, status: 'no_endpoint', reason: 'not_found' }
          }, function () {
            return { ok: false, status: 'no_endpoint', reason: 'not_found' }
          })
        }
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

    function effortsFor(models, provider, model, currentEffort, defaultLabel, fallbackEfforts) {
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
      // 与后端 src/config.js 的 REASONING_EFFORT_LEVELS 保持一致：未知档位后端必定拒收，不渲染成可点按钮。
      var allowedLevels = { off: true, minimal: true, low: true, medium: true, high: true, xhigh: true, max: true }
      var addedLevels = false
      var hasEffortsArray = reasoning !== null && typeof reasoning === 'object' && Array.isArray(reasoning.efforts)
      if (hasEffortsArray) {
        for (var j = 0; j < reasoning.efforts.length; j += 1) {
          var level = reasoning.efforts[j]
          var rawId = typeof level === 'string' ? level.trim() : (level !== null && typeof level === 'object' && typeof level.id === 'string' ? level.id.trim() : '')
          var levelId = rawId.toLowerCase()
          if (levelId === '' || allowedLevels[levelId] !== true || seen[levelId]) continue
          seen[levelId] = true
          var levelName = level !== null && typeof level === 'object' && typeof level.name === 'string' && level.name !== '' ? level.name : levelId
          out.push({ id: levelId, name: levelName })
          addedLevels = true
        }
      }
      // 目录未声明 reasoning.efforts 时回退到 /stats 透出的当前模型真实档位（resolveModelInfo）。
      if (!addedLevels && Array.isArray(fallbackEfforts)) {
        for (var f = 0; f < fallbackEfforts.length; f += 1) {
          var fallbackId = typeof fallbackEfforts[f] === 'string' ? fallbackEfforts[f].trim().toLowerCase() : ''
          if (fallbackId === '' || allowedLevels[fallbackId] !== true || seen[fallbackId]) continue
          seen[fallbackId] = true
          out.push({ id: fallbackId, name: fallbackId })
          addedLevels = true
        }
      }
      if (!addedLevels && !hasEffortsArray && reasoning !== null && reasoning !== false) {
        var fallback = ['low', 'medium', 'high', 'xhigh']
        for (var k = 0; k < fallback.length; k += 1) {
          if (!seen[fallback[k]]) {
            seen[fallback[k]] = true
            out.push({ id: fallback[k], name: fallback[k] })
          }
        }
      }
      var currentId = typeof currentEffort === 'string' ? currentEffort.trim().toLowerCase() : ''
      if (currentId !== '' && allowedLevels[currentId] === true && !seen[currentId]) {
        out.push({ id: currentId, name: currentId })
      }
      return out
    }

    // 推理强度合法档位（从高到低）。与 src/config.js 的 REASONING_EFFORT_LEVELS 保持同一口径。
    var REASONING_EFFORT_DESCENT_LADDER = ['max', 'xhigh', 'high', 'medium', 'low', 'minimal', 'off']
    // 模型未声明具体档位时的默认降档阶梯。
    var REASONING_EFFORT_DEFAULT_LADDER = ['max', 'xhigh', 'high', 'medium', 'low']

    // `/advisor ask` 草稿允许写入 `--effort` 的合法枚举值（与后端 REASONING_EFFORT_LEVELS 同口径）。
    var ASK_DRAFT_EFFORT_LEVELS = { off: true, minimal: true, low: true, medium: true, high: true, xhigh: true, max: true }

    /**
     * 构造 `/advisor ask` 命令草稿（只用于填入输入框或复制，绝不自动提交）。
     * @param {unknown} provider 临时顾问 provider。
     * @param {unknown} model 临时顾问 model。
     * @param {unknown} effort 思考深度；仅合法枚举值会写入 `--effort`。
     * @returns {string} 命令草稿；provider 或 model 任一为空时返回空串。
     */
    function buildAdvisorAskDraft(provider, model, effort) {
      var p = typeof provider === 'string' ? provider.trim() : ''
      var m = typeof model === 'string' ? model.trim() : ''
      if (p === '' || m === '') return ''
      var rawEffort = typeof effort === 'string' ? effort.trim().toLowerCase() : ''
      var level = rawEffort !== '' && ASK_DRAFT_EFFORT_LEVELS[rawEffort] === true ? rawEffort : ''
      return '/advisor ask ' + p + '/' + m + (level !== '' ? ' --effort ' + level : '') + ' '
    }

    /**
     * 归一化模型声明的推理强度列表：去空白、转小写、过滤非法档位并去重。
     * @param {unknown} declaredEfforts 模型声明的档位（字符串或 `{ id }` 对象）。
     * @returns {string[]} 合法档位 id 数组。
     */
    function normalizeDeclaredReasoningEfforts(declaredEfforts) {
      if (!Array.isArray(declaredEfforts)) return []
      var out = []
      for (var i = 0; i < declaredEfforts.length; i += 1) {
        var raw = declaredEfforts[i]
        var text = typeof raw === 'string'
          ? raw
          : (raw !== null && typeof raw === 'object' && typeof raw.id === 'string' ? raw.id : '')
        var id = text.trim().toLowerCase()
        if (id === '' || REASONING_EFFORT_DESCENT_LADDER.indexOf(id) === -1) continue
        if (out.indexOf(id) !== -1) continue
        out.push(id)
      }
      return out
    }

    /**
     * 取某个模型在当前目录条目里声明的合法推理强度 id。
     * 仅认模型显式声明的列表（`reasoning.efforts`）；没有声明就返回空数组，
     * 由 `nextLowerReasoningEffort` 决定默认降档策略。
     * @param {object[]} models 扁平化后的模型目录。
     * @param {string} provider 提供方 id。
     * @param {string} model 模型 id。
     * @returns {string[]} 合法档位 id 数组。
     */
    function declaredReasoningEffortsFor(models, provider, model) {
      var wantProvider = String(provider).toLowerCase()
      var selectedItem = null
      for (var i = 0; i < models.length; i += 1) {
        if (models[i].provider.toLowerCase() === wantProvider && models[i].id === model) {
          selectedItem = models[i]
          break
        }
      }
      var reasoning = selectedItem !== null ? selectedItem.reasoning : undefined
      if (reasoning === null || typeof reasoning !== 'object' || !Array.isArray(reasoning.efforts)) return []
      return normalizeDeclaredReasoningEfforts(reasoning.efforts)
    }

    /**
     * 计算「再降一档」推理强度的目标档位。
     *
     * - 当前为空（默认档）：优先 `low`，其次 `medium`，否则空串；
     * - 当前非空：在目标列表里找严格低于当前档位的最近一档；
     * - 模型未声明具体列表时回退默认阶梯，且 `max` / `xhigh` 直接步降到 `high`。
     *
     * @param {unknown} currentEffort 当前推理强度（空串表示默认档）。
     * @param {unknown} declaredEfforts 模型声明的档位列表。
     * @returns {string} 目标档位 id；无可降档位时为空串。
     */
    function nextLowerReasoningEffort(currentEffort, declaredEfforts) {
      var declared = normalizeDeclaredReasoningEfforts(declaredEfforts)
      var hasDeclared = declared.length > 0
      var target = hasDeclared ? declared : REASONING_EFFORT_DEFAULT_LADDER
      var current = typeof currentEffort === 'string' ? currentEffort.trim().toLowerCase() : ''
      if (current === '') {
        if (target.indexOf('low') !== -1) return 'low'
        if (target.indexOf('medium') !== -1) return 'medium'
        return ''
      }
      var currentIndex = REASONING_EFFORT_DESCENT_LADDER.indexOf(current)
      if (currentIndex === -1) return ''
      if (!hasDeclared && (current === 'max' || current === 'xhigh')) return 'high'
      var best = ''
      var bestIndex = REASONING_EFFORT_DESCENT_LADDER.length + 1
      for (var i = 0; i < target.length; i += 1) {
        var index = REASONING_EFFORT_DESCENT_LADDER.indexOf(target[i])
        if (index > currentIndex && index < bestIndex) {
          best = target[i]
          bestIndex = index
        }
      }
      return best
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

        var confirmBeforeSend = value.confirmBeforeSend === true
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
      var registerCapsuleController = typeof deps.registerCapsuleController === 'function' ? deps.registerCapsuleController : null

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
        var locked = props !== undefined && props !== null && props.locked === true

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
        var confirmBeforeSend = value.confirmBeforeSend === true
        var currentMain = mainModelProjection
          ? (mainModelProjection.next && typeof mainModelProjection.next === 'object' ? mainModelProjection.next : mainModelProjection.lastUsed)
          : null
        var mainRouteKey = currentMain && typeof currentMain.provider === 'string' && typeof currentMain.model === 'string'
          ? normalizeKey(currentMain.provider, currentMain.model) : ''
        var routeKey = hasModel ? normalizeKey(provider, model) : ''
        var sameModelAsMain = mainRouteKey !== '' && routeKey !== '' && mainRouteKey === routeKey
        var sameModelConflict = enabled && sameModelAsMain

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
        var failReasonState = useState('')
        var failReason = failReasonState[0]
        var setFailReason = failReasonState[1]
        var busyState = useState(false)
        var busy = busyState[0]
        var setBusy = busyState[1]
        var hintState = useState('')
        var hint = hintState[0]
        var setHint = hintState[1]
        var posState = useState(null)
        var popPos = posState[0]
        var setPopPos = posState[1]
        var probeStateHook = useState({ status: 'idle' })
        var probeState = probeStateHook[0]
        var setProbeState = probeStateHook[1]
        var statsStateHook = useState({ sessionId: '', session: null, global: null, audit: null, modelEfforts: null, modelEffortsRoute: '' })
        var statsState = statsStateHook[0]
        var setStatsState = statsStateHook[1]
        var auditNoticeState = useState('')
        var auditNotice = auditNoticeState[0]
        var setAuditNotice = auditNoticeState[1]
        var askUiState = useState({ text: '', draft: '' })
        var askUi = askUiState[0]
        var setAskUi = askUiState[1]
        var statsRefreshState = useState(0)
        var statsRefreshKey = statsRefreshState[0]
        var setStatsRefreshKey = statsRefreshState[1]

        var wrapRef = useRef(null)
        var triggerRef = useRef(null)
        var popRef = useRef(null)
        var probeSeqRef = useRef(0)
        var askSeqRef = useRef(0)
        var livePollMetaRef = useRef({ sessionId: '', unsupported: false, rateLimited: false })
        var controllerActionsRef = useRef(null)
        var latestEffortContextRef = useRef({ effort: '', declaredEfforts: [] })
        var models = flattenCatalog(catalog.groups)
        var currentModelEfforts = statsState && statsState.sessionId === sessionId && statsState.modelEffortsRoute === routeKey && Array.isArray(statsState.modelEfforts) ? statsState.modelEfforts : null
        var declaredEfforts = hasModel ? declaredReasoningEffortsFor(models, provider, model) : []
        if (declaredEfforts.length === 0 && currentModelEfforts !== null) {
          declaredEfforts = normalizeDeclaredReasoningEfforts(currentModelEfforts)
        }
        latestEffortContextRef.current = { effort: effort, declaredEfforts: declaredEfforts }
        controllerActionsRef.current = {
          openModelPicker: function () {
            if (sessionId === '') return
            setOpen(true)
            setPane('model')
            setQuery('')
            setSelectedTab(null)
            setFailed(false)
            setFailReason('')
            setHint('')
          },
        }
        var controlsDisabled = locked || sessionId === '' || typeof executeAdvisorCommand !== 'function' || busy
        var probeDisabled = controlsDisabled || !hasModel || probeState.status === 'loading'

        // 把当前已挂载胶囊的轻量控制器登记给入口层，供审阅行恢复动作打开选模型面板；
        // 卸载或切会话时注销，避免残留旧会话的回调。
        useEffect(function () {
          if (sessionId === '' || registerCapsuleController === null) return undefined
          var controller = {
            openModelPicker: function () {
              var actions = controllerActionsRef.current
              if (actions !== null && typeof actions.openModelPicker === 'function') actions.openModelPicker()
            },
            getEffortContext: function () {
              var latest = latestEffortContextRef.current
              if (latest === null || typeof latest !== 'object') return { effort: '', declaredEfforts: [] }
              return {
                effort: typeof latest.effort === 'string' ? latest.effort : '',
                declaredEfforts: Array.isArray(latest.declaredEfforts) ? latest.declaredEfforts.slice() : [],
              }
            },
          }
          var dispose = registerCapsuleController(sessionId, controller)
          return function () {
            if (typeof dispose === 'function') dispose()
          }
        }, [sessionId])

        // 路由（模型/思考深度）或会话变化时清空旧测活结果并作废在途请求，避免旧绿灯误导。
        useEffect(function () {
          probeSeqRef.current += 1
          setProbeState(function (prev) { return prev.status === 'idle' ? prev : { status: 'idle' } })
          return function () { probeSeqRef.current += 1 }
        }, [sessionId, provider, model, effort])

        // 关闭弹出面板时作废在途测活回包并复位 loading，避免重开面板卡在「测试中…」。
        useEffect(function () {
          if (!open) {
            probeSeqRef.current += 1
            setProbeState(function (prev) { return prev.status === 'loading' ? { status: 'idle' } : prev })
          }
        }, [open])

        // 切换会话、模型/思考深度或关闭弹窗时复位「临时问一次」的行内提示与手动命令条。
        useEffect(function () {
          askSeqRef.current += 1
          setAskUi({ text: '', draft: '' })
        }, [sessionId, provider, model, effort, open])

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

        // 切换会话时清空旧统计并复位 unsupported / rateLimited；渲染侧再按 sessionId 匹配兜底，
        // 避免新会话首帧误显示上一个会话的在途进度。
        useEffect(function () {
          livePollMetaRef.current = { sessionId: sessionId, unsupported: false, rateLimited: false }
          setStatsState(function (prev) {
            if (!prev || prev.sessionId === sessionId) return prev
            return { sessionId: sessionId, session: null, global: null, audit: null, modelEfforts: null, modelEffortsRoute: '' }
          })
        }, [sessionId])

        // 只读轮询：仅在面板打开或本对话顾问已开启且路由不冲突时串行拉取。
        // 有在途请求 1.5s；无在途且已开启 3s；只打开未开启且无在途时只拉一次。
        useEffect(function () {
          if (isSubagent || sessionId === '') return
          // 同会话切换模型/路由时立即清掉旧路由的 modelEfforts，避免新路由沿用旧模型档位。
          setStatsState(function (prev) {
            if (!prev || prev.sessionId !== sessionId || prev.modelEffortsRoute === routeKey || prev.modelEfforts === null) return prev
            return Object.assign({}, prev, { modelEfforts: null, modelEffortsRoute: '' })
          })
          var wantsLive = open === true || (enabled === true && !sameModelConflict)
          if (!wantsLive) {
            setStatsState(function (prev) {
              if (!prev || prev.sessionId !== sessionId || !prev.session || typeof prev.session !== 'object') return prev
              if (!Array.isArray(prev.session.activeRequests) || prev.session.activeRequests.length === 0) return prev
              return {
                sessionId: prev.sessionId,
                session: Object.assign({}, prev.session, { activeRequests: [] }),
                global: prev.global,
                audit: prev.audit !== undefined ? prev.audit : null,
                modelEfforts: prev.modelEfforts !== undefined ? prev.modelEfforts : null,
                modelEffortsRoute: prev.modelEffortsRoute !== undefined ? prev.modelEffortsRoute : '',
              }
            })
            return
          }
          var meta = livePollMetaRef.current
          if (!meta || meta.sessionId !== sessionId) {
            meta = { sessionId: sessionId, unsupported: false, rateLimited: false }
            livePollMetaRef.current = meta
          }
          if (meta.unsupported) return
          var alive = true
          var timer = null
          var inFlight = false
          var doc = typeof document !== 'undefined' ? document : null
          var isHidden = function () {
            return doc !== null && doc.visibilityState === 'hidden'
          }
          var clearTimer = function () {
            if (timer !== null) {
              if (typeof clearTimeout === 'function') clearTimeout(timer)
              timer = null
            }
          }
          var schedule = function (delay) {
            if (!alive || meta.unsupported || isHidden() || timer !== null) return
            timer = setTimeout(function () {
              timer = null
              if (!alive || meta.unsupported || isHidden()) return
              poll()
            }, delay)
            if (timer && typeof timer.unref === 'function') timer.unref()
          }
          var poll = function () {
            if (!alive || meta.unsupported || isHidden() || inFlight) return
            inFlight = true
            var request
            try {
              request = fetchSessionStats(sessionId)
            } catch (_error) {
              request = Promise.resolve({ ok: false, unsupported: true })
            }
            Promise.resolve(request).then(function (result) {
              inFlight = false
              if (!alive || meta.sessionId !== sessionId) return
              if (result && result.ok === true) {
                meta.rateLimited = false
                var nextSession = result.session !== null && typeof result.session === 'object' ? result.session : null
                var nextGlobal = result.global !== null && typeof result.global === 'object' ? result.global : null
                var nextAudit = result.audit !== null && typeof result.audit === 'object' ? result.audit : null
                var nextModelEfforts = Array.isArray(result.modelEfforts) ? result.modelEfforts : null
                setStatsState({ sessionId: sessionId, session: nextSession, global: nextGlobal, audit: nextAudit, modelEfforts: nextModelEfforts, modelEffortsRoute: routeKey })
                if (meta.unsupported || isHidden()) return
                var activeCount = nextSession && Array.isArray(nextSession.activeRequests) ? nextSession.activeRequests.length : 0
                var delay = activeCount > 0 ? 1500 : (enabled === true ? 3000 : 0)
                if (delay > 0) schedule(delay)
                return
              }
              if (result && result.rateLimited === true) {
                meta.rateLimited = true
                schedule(10000)
                return
              }
              meta.unsupported = true
              clearTimer()
              setStatsState({ sessionId: sessionId, session: null, global: null, audit: null, modelEfforts: null, modelEffortsRoute: '' })
            }, function () {
              inFlight = false
              if (!alive || meta.sessionId !== sessionId) return
              meta.unsupported = true
              clearTimer()
              setStatsState({ sessionId: sessionId, session: null, global: null, audit: null, modelEfforts: null, modelEffortsRoute: '' })
            })
          }
          var onVisibilityChange = function () {
            if (!alive) return
            if (isHidden()) { clearTimer(); return }
            if (meta.unsupported) return
            clearTimer()
            poll()
          }
          if (doc && typeof doc.addEventListener === 'function') {
            doc.addEventListener('visibilitychange', onVisibilityChange)
          }
          if (!isHidden()) {
            if (meta.rateLimited) schedule(10000)
            else if (open === true) poll()
            else schedule(120)
          }
          return function () {
            alive = false
            clearTimer()
            if (doc && typeof doc.removeEventListener === 'function') {
              doc.removeEventListener('visibilitychange', onVisibilityChange)
            }
          }
        }, [sessionId, routeKey, isSubagent, open, enabled, sameModelConflict, statsRefreshKey])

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
            var x = rect.right - pw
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

        var labelInfo = hasModel ? findModelLabel(models, provider, model) : { providerName: '', name: '' }
        var displayName = labelInfo.name || model
        var effortChoices = hasModel ? effortsFor(models, provider, model, effort, t.effortDefault, currentModelEfforts) : [{ id: '', name: t.effortDefault }]
        var selectedEffortChoice = null
        for (var effortIndex = 0; effortIndex < effortChoices.length; effortIndex += 1) {
          if (effortChoices[effortIndex].id === effort) { selectedEffortChoice = effortChoices[effortIndex]; break }
        }
        var effortDisplay = !hasModel ? t.effortDefault : (selectedEffortChoice !== null ? selectedEffortChoice.name : (effort !== '' ? effort : t.effortDefault))
        var hasEffortChoices = hasModel && effortChoices.length > 1
        var strategyLabel = strategy === 'proactive' ? t.strategyProactive : (strategy === 'breakthrough' ? t.strategyBreakthrough : t.strategyMinimax)
        var strategyShort = strategy === 'proactive' ? t.strategyProactiveShort : (strategy === 'breakthrough' ? t.strategyBreakthroughShort : t.strategyMinimaxShort)
        var isZh = t.nav === '顾问'
        var currentStats = statsState && statsState.sessionId === sessionId ? statsState : null
        var currentAudit = currentStats && currentStats.audit && typeof currentStats.audit === 'object' ? currentStats.audit : null
        var auditStateName = currentAudit && typeof currentAudit.state === 'string' && currentAudit.state !== '' ? currentAudit.state : 'none'
        var auditTemplateId = currentAudit && typeof currentAudit.template === 'string' && currentAudit.template !== '' ? currentAudit.template : 'general'
        var auditTemplateOptions = [
          { id: 'general', name: t.auditTemplateGeneral, description: t.auditDescGeneral },
          { id: 'security', name: t.auditTemplateSecurity, description: t.auditDescSecurity },
          { id: 'architecture', name: t.auditTemplateArchitecture, description: t.auditDescArchitecture },
          { id: 'release', name: t.auditTemplateRelease, description: t.auditDescRelease },
        ]
        var auditTemplateName = t.auditTemplateGeneral
        for (var auditTemplateIndex = 0; auditTemplateIndex < auditTemplateOptions.length; auditTemplateIndex += 1) {
          if (auditTemplateOptions[auditTemplateIndex].id === auditTemplateId) auditTemplateName = auditTemplateOptions[auditTemplateIndex].name
        }
        var auditStatusText = auditStateName === 'pending'
          ? t.auditStatusPending.replace('{template}', auditTemplateName)
          : (auditStateName === 'armed' || auditStateName === 'in_flight'
            ? t.auditStatusRunning
            : (auditStateName === 'delivered' ? t.auditStatusAwaiting : t.auditStatusOff))
        var auditLockedBySession = auditStateName === 'armed' || auditStateName === 'in_flight' || auditStateName === 'delivered'
        var auditDisabled = controlsDisabled || !enabled || !hasModel || auditLockedBySession
        var auditTemplateNameFor = function (id) {
          for (var idx = 0; idx < auditTemplateOptions.length; idx += 1) {
            if (auditTemplateOptions[idx].id === id) return auditTemplateOptions[idx].name
          }
          return t.auditTemplateGeneral
        }
        var liveSession = currentStats && currentStats.session && typeof currentStats.session === 'object' ? currentStats.session : null
        var liveActiveRequests = liveSession && Array.isArray(liveSession.activeRequests)
          ? liveSession.activeRequests
          : []
        var liveCount = liveActiveRequests.length
        var hasLive = liveCount > 0
        var liveRequest = hasLive ? liveActiveRequests[0] : null
        var livePhase = liveRequest && typeof liveRequest.phase === 'string' && liveRequest.phase !== '' ? liveRequest.phase : 'connecting'
        var liveActivity = liveRequest && typeof liveRequest.activity === 'string' ? liveRequest.activity : ''
        var livePhaseText = livePhase === 'output'
          ? t.livePhaseOutput
          : (liveActivity === 'quiet'
            ? t.livePhaseQuiet
            : (livePhase === 'thinking'
              ? t.livePhaseThinking
              : (livePhase === 'closing' ? t.livePhaseClosing : t.livePhaseConnecting)))
        var liveElapsedText = formatElapsedSec(liveRequest ? liveRequest.elapsedMs : 0)
        var liveRoute = liveRequest && typeof liveRequest.route === 'string' ? liveRequest.route : ''
        var liveExtraCount = liveCount > 1 ? ' +' + (liveCount - 1) : ''
        var liveSummaryText = livePhaseText + liveExtraCount + ' · ' + liveElapsedText

        var liveUsageText = ''
        if (liveSession) {
          var liveBudget = liveSession.budget && typeof liveSession.budget === 'object' ? liveSession.budget : null
          var pickLiveNumber = function () {
            for (var liveNumberIndex = 0; liveNumberIndex < arguments.length; liveNumberIndex += 1) {
              var liveNumber = arguments[liveNumberIndex]
              if (typeof liveNumber === 'number' && Number.isFinite(liveNumber)) return liveNumber
            }
            return 0
          }
          var liveSessionMax = liveBudget ? pickLiveNumber(liveBudget.limitSessionCalls, liveBudget.session && liveBudget.session.maxCalls, liveBudget.session && liveBudget.session.limit) : 0
          var liveDayMax = liveBudget ? pickLiveNumber(liveBudget.limitDayCalls, liveBudget.day && liveBudget.day.maxCalls, liveBudget.day && liveBudget.day.limit) : 0
          var liveTotalCalls = pickLiveNumber(liveSession.totalCalls)
          var liveSessionUsed = liveSessionMax > 0
            ? pickLiveNumber(liveBudget && liveBudget.sessionCalls, liveBudget && liveBudget.session && liveBudget.session.used, liveBudget && liveBudget.session && liveBudget.session.calls, liveTotalCalls)
            : liveTotalCalls
          var liveDayUsed = liveBudget ? pickLiveNumber(liveBudget.dayCalls, liveBudget.day && liveBudget.day.used, liveBudget.day && liveBudget.day.calls) : 0
          if (liveTotalCalls > 0 || liveSessionMax > 0 || liveDayMax > 0) {
            var liveUsageParts = []
            if (liveSessionMax > 0) {
              liveUsageParts.push(t.liveUsageSessionLimit.replace('{used}', String(liveSessionUsed)).replace('{max}', String(liveSessionMax)))
            } else if (liveTotalCalls > 0) {
              liveUsageParts.push(t.liveUsageSessionCount.replace('{n}', String(liveTotalCalls)))
            }
            if (liveDayMax > 0) {
              liveUsageParts.push(t.liveUsageDayLimit.replace('{used}', String(liveDayUsed)).replace('{max}', String(liveDayMax)))
            }
            liveUsageText = liveUsageParts.join(' · ')
          }
        }
        var capsuleState = !enabled ? 'off' : (hasModel ? (sameModelConflict ? 'warn' : 'on') : 'warn')
        var dotState = needsReenable ? 'pending' : capsuleState
        var capsuleStatusText = needsReenable
          ? t.capsuleStatusReenable
          : (!enabled ? t.menuOff : (!hasModel ? t.capsuleStatusNoModel : (sameModelConflict ? t.capsuleStatusSameModel : t.capsuleStatusOn)))
        var capsuleAria = needsReenable
          ? t.capsuleAriaReenable
          : (!enabled ? t.capsuleAriaOff : (!hasModel ? t.capsuleAriaNoModel : (sameModelConflict ? t.capsuleAriaSameModel : t.capsuleAriaOn)))
        if (hasLive) {
          capsuleAria = capsuleAria + (isZh ? '（' + liveSummaryText + '）' : ' (' + liveSummaryText + ')')
        }
        var tooltipModel = hasModel ? displayName : t.menuNone
        var capsuleTitle = t.nav
          + (isZh
            ? '（' + capsuleStatusText + (hasLive ? ' · ' + liveSummaryText : '') + '）：'
            : ' (' + capsuleStatusText + (hasLive ? ' · ' + liveSummaryText : '') + '): ')
          + tooltipModel
          + ' · ' + strategyLabel
          + ' · ' + t.thinkingDepth + (isZh ? '：' : ': ') + effortDisplay

        var runCommand = function (line, after) {
          if (controlsDisabled) return
          setFailed(false)
          setFailReason('')
          setBusy(true)
          executeAdvisorCommand(sessionId, line).then(function (result) {
            setBusy(false)
            if (!result || result.ok !== true) {
              var reason = result && typeof result.reason === 'string' && result.reason !== '' && result.reason !== 'command_failed' ? result.reason : ''
              setFailReason(reason)
              setFailed(true)
            }
            if (typeof after === 'function') after(result)
          }).catch(function () {
            setBusy(false)
            setFailReason('')
            setFailed(true)
          })
        }

        var toggle = function () {
          if (controlsDisabled) return
          if (enabled) { setHint(''); runCommand('/advisor session off'); return }
          if (!hasModel) { setHint(t.enabledHintNeedModel); return }
          setHint('')
          runCommand('/advisor session on')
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
          runCommand('/advisor session model ' + entry.provider + '/' + entry.id, function (result) {
            if (result && result.ok === true) {
              setPane('home'); setQuery(''); setSelectedTab(null)
            }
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
        var runProbe = function () {
          if (probeDisabled) return
          var seq = probeSeqRef.current + 1
          probeSeqRef.current = seq
          setProbeState({ status: 'loading' })
          var request
          try {
            request = postProbe({ sessionId: sessionId, provider: provider, model: model, reasoningEffort: effort })
          } catch (_error) {
            request = Promise.resolve({ ok: false, status: 'no_endpoint', reason: 'request_failed' })
          }
          Promise.resolve(request).then(function (result) {
            if (probeSeqRef.current !== seq) return
            if (result && result.status === 'ok' && result.ok !== false) {
              setProbeState({ status: 'ok', durationMs: result.durationMs })
            } else {
              setProbeState({ status: 'error', result: result && typeof result === 'object' ? result : {} })
            }
          }, function () {
            if (probeSeqRef.current !== seq) return
            setProbeState({ status: 'error', result: { ok: false, status: 'unavailable', reason: 'probe_request_failed' } })
          })
        }
        var applyLocalAudit = function (nextAudit) {
          setStatsState(function (prev) {
            var base = prev && prev.sessionId === sessionId ? prev : null
            return {
              sessionId: sessionId,
              session: base && base.session ? base.session : null,
              global: base && base.global ? base.global : null,
              audit: nextAudit,
              modelEfforts: base && Array.isArray(base.modelEfforts) ? base.modelEfforts : null,
              modelEffortsRoute: base && typeof base.modelEffortsRoute === 'string' ? base.modelEffortsRoute : '',
            }
          })
          setStatsRefreshKey(function (n) { return n + 1 })
        }
        var chooseAuditTemplate = function (nextTemplate) {
          if (auditDisabled) return
          setAuditNotice('')
          runCommand('/advisor audit ' + nextTemplate, function (result) {
            if (!result || result.ok !== true) return
            applyLocalAudit({ state: 'pending', template: nextTemplate })
            setAuditNotice(t.auditMarkedNotice.replace('{template}', auditTemplateNameFor(nextTemplate)))
          })
        }
        var cancelAudit = function () {
          if (controlsDisabled || !enabled || !hasModel || auditLockedBySession || auditStateName !== 'pending') return
          setAuditNotice('')
          runCommand('/advisor audit off', function (result) {
            if (!result || result.ok !== true) return
            applyLocalAudit({ state: 'none', template: 'general' })
            setAuditNotice(t.auditCancelledNotice)
          })
        }
        var copyAskCommand = function () {
          if (!hasModel) {
            setAskUi({ text: t.askNeedModel, draft: '' })
            return
          }
          var draft = buildAdvisorAskDraft(provider, model, effort)
          if (draft === '') return
          var seq = askSeqRef.current + 1
          askSeqRef.current = seq
          setAskUi({ text: '', draft: '' })
          var inputActions = props && props.inputActions ? props.inputActions : null
          var inserted = false
          if (inputActions !== null && typeof inputActions === 'object') {
            // DSH 0.3.0-rc.5 真实 InputActions 契约：captureInsertion() 取 TokenSpan，
            // insertText(text, span) 写入；旧版 setDraft(text) 兜底。
            // 严禁用 insertQuote：它会把命令包成 Markdown 引用块，导致 /advisor ask ... 无法执行。
            if (typeof inputActions.captureInsertion === 'function' && typeof inputActions.insertText === 'function') {
              var span = null
              try {
                span = inputActions.captureInsertion()
              } catch (_error) {}
              if (span !== null && typeof span === 'object') {
                try {
                  if (inputActions.insertText(draft, span) === true) inserted = true
                } catch (_error) {}
              }
            } else if (typeof inputActions.setDraft === 'function') {
              try {
                inputActions.setDraft(draft)
                inserted = true
              } catch (_error) {}
            }
          }
          if (inserted) {
            if (askSeqRef.current === seq) setAskUi({ text: t.askInserted, draft: '' })
            return
          }
          var clipboard = null
          try {
            clipboard = typeof navigator !== 'undefined' && navigator !== null ? navigator.clipboard : null
          } catch (_error) {
            clipboard = null
          }
          if (clipboard !== null && typeof clipboard === 'object' && typeof clipboard.writeText === 'function') {
            var pending
            try {
              pending = Promise.resolve(clipboard.writeText(draft))
            } catch (_error) {
              pending = Promise.reject(_error)
            }
            pending.then(function (written) {
              if (askSeqRef.current !== seq) return
              if (written === false) {
                setAskUi({ text: '', draft: draft })
                return
              }
              setAskUi({ text: t.askCopied, draft: '' })
            }, function () {
              if (askSeqRef.current !== seq) return
              setAskUi({ text: '', draft: draft })
            })
            return
          }
          setAskUi({ text: '', draft: draft })
        }
        var probeValueText = probeState.status === 'loading'
          ? t.probeTesting
          : (probeState.status === 'ok' ? formatDurationMs(probeState.durationMs) : t.probeIdle)

        var sameModelWarnNode = sameModelAsMain
          ? h('div', { className: 'ca-warnBanner ca-capsuleNotice', role: 'alert', 'data-same-model-warning': 'true' },
            t.sameModelWarn.replace('{route}', provider + '/' + model))
          : null

        var homeChildren = []
        if (hasLive) {
          homeChildren.push(h('div', {
            key: 'advisorLive',
            className: 'ca-liveBar',
            role: 'status',
            'data-advisor-live': 'true',
            'data-active-phase': livePhase,
          },
          h('span', { className: 'ca-liveBarDot', 'aria-hidden': 'true' }),
          h('span', { className: 'ca-liveBarText' },
            livePhaseText + liveExtraCount,
            liveRoute !== '' ? h('span', { className: 'ca-liveBarRoute' }, ' · ' + liveRoute) : null),
          h('span', { className: 'ca-liveBarTime' }, liveElapsedText)))
        }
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
        homeChildren.push(h('button', {
          key: 'probeRow',
          type: 'button',
          className: 'ca-popCell',
          'data-action': 'test-advisor',
          'aria-label': t.probeAction,
          disabled: probeDisabled,
          'aria-busy': probeState.status === 'loading' ? 'true' : 'false',
          onClick: runProbe,
        },
        h('span', { className: 'ca-popCellLabel' }, t.probeAction),
        h('span', { className: 'ca-popCellValue' }, probeValueText)))
        if (probeState.status === 'ok' || probeState.status === 'error') {
          homeChildren.push(h('div', {
            key: 'probeStatus',
            className: probeState.status === 'ok' ? 'ca-probeStatus ca-probeOk' : 'ca-probeStatus ca-probeErr',
            role: probeState.status === 'error' ? 'alert' : 'status',
            'data-probe-status': probeState.status,
          }, probeState.status === 'ok'
            ? t.probeOk.replace('{ms}', formatDurationMs(probeState.durationMs))
            : formatProbeFailureText(t, probeState.result)))
        }
        if (value.auditPolicy !== 'off') {
          homeChildren.push(h('button', {
            key: 'auditRow',
            type: 'button',
            role: 'menuitem',
            className: 'ca-popCell',
            'data-action': 'pick-audit',
            'data-audit-state': auditStateName,
            'aria-label': t.auditShortcutLabel + ': ' + auditStatusText,
            title: t.auditHint,
            onClick: function () {
              setAuditNotice('')
              setPane('audit')
            },
          },
          h('span', { className: 'ca-popCellLabel' }, t.auditShortcutLabel),
          h('span', { className: 'ca-popCellValue', 'data-audit-value': auditStateName }, auditStatusText),
          renderChevronRight()))
        }
        homeChildren.push(h('button', {
          key: 'askRow',
          type: 'button',
          className: 'ca-popCell',
          'data-action': 'copy-ask-command',
          'aria-label': t.askOnceLabel + (hasModel ? '' : ': ' + t.askNeedModel),
          title: hasModel ? t.askOnceHint : t.askNeedModel,
          disabled: !hasModel,
          onClick: copyAskCommand,
        },
        h('span', { className: 'ca-popCellLabel' }, t.askOnceLabel),
        h('span', { className: 'ca-popCellValue' }, hasModel ? t.askOnceHint : t.askNeedModel)))
        if (askUi.text !== '') {
          homeChildren.push(h('div', { key: 'askNotice', className: 'ca-capsuleNotice ca-hint', role: 'status', 'data-ask-notice': 'true' }, askUi.text))
        }
        if (askUi.draft !== '') {
          homeChildren.push(h('div', { key: 'askManualHint', className: 'ca-capsuleNotice ca-hint' }, t.askManualHint))
          homeChildren.push(h('div', {
            key: 'askDraft',
            className: 'ca-askDraft',
            'data-advisor-ask-draft': 'true',
            role: 'textbox',
            'aria-readonly': 'true',
            tabIndex: 0,
          }, askUi.draft))
        }
        if (hint !== '') {
          homeChildren.push(h('div', { key: 'hint', className: 'ca-capsuleNotice ca-hint', role: 'status', 'data-hint': 'need-model-before-enable' }, hint))
        }
        homeChildren.push(sameModelWarnNode)
        if (confirmBeforeSend && enabled) {
          homeChildren.push(h('div', { key: 'confirm', className: 'ca-capsuleNotice ca-hint' }, t.enableConfirmNotice))
        }
        if (liveUsageText !== '') {
          homeChildren.push(h('div', {
            key: 'sessionUsage',
            className: 'ca-sessionUsage',
            'data-advisor-session-usage': 'true',
          }, liveUsageText))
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

        var auditPaneChildren = [renderSubHeader(t.auditShortcutLabel)]
        auditPaneChildren.push(h('div', { key: 'auditHint', className: 'ca-capsuleNotice ca-hint', 'data-audit-hint': 'true' }, t.auditHint))
        if (auditNotice !== '') {
          auditPaneChildren.push(h('div', { key: 'auditNotice', className: 'ca-capsuleNotice ca-hint', role: 'status', 'data-audit-notice': 'true' }, auditNotice))
        }
        if (!enabled || !hasModel) {
          auditPaneChildren.push(h('div', { key: 'auditNeedEnable', className: 'ca-capsuleNotice ca-hint', role: 'status', 'data-audit-disabled-reason': 'need-enable' }, t.auditNeedEnable))
        } else if (auditLockedBySession) {
          auditPaneChildren.push(h('div', { key: 'auditBusy', className: 'ca-capsuleNotice ca-hint', role: 'status', 'data-audit-disabled-reason': 'turn-active' }, t.auditBusyHint))
        }
        auditPaneChildren.push(h('div', {
          key: 'auditList',
          className: 'ca-subList ca-auditList',
          role: 'menu',
          'data-menu': 'audit',
          'aria-label': t.auditShortcutLabel,
        }, auditTemplateOptions.map(function (option) {
          var active = auditStateName === 'pending' && auditTemplateId === option.id
          return h('button', {
            key: 'audit-' + option.id,
            type: 'button',
            className: 'ca-menuOption' + (active ? ' ca-selected' : ''),
            role: 'menuitemradio',
            'aria-checked': active,
            'data-audit-template': option.id,
            'data-selected': active ? 'true' : 'false',
            'data-active': active ? 'true' : 'false',
            disabled: auditDisabled,
            onClick: function () { chooseAuditTemplate(option.id) },
          },
          h('span', { className: 'ca-menuOptionCopy' },
            h('span', { className: 'ca-menuOptionName' }, option.name),
            h('span', { className: 'ca-menuOptionDesc' }, option.description)),
          h('span', { className: 'ca-menuOptionCheck', 'aria-hidden': 'true' }, active ? renderCheckIcon() : null))
        })))
        if (auditStateName === 'pending' || auditLockedBySession) {
          auditPaneChildren.push(h('button', {
            key: 'cancelAudit',
            type: 'button',
            className: 'ca-btn ca-auditCancel',
            'data-action': 'cancel-audit',
            disabled: controlsDisabled || !enabled || !hasModel || auditStateName !== 'pending',
            onClick: cancelAudit,
          }, t.auditCancel))
        }

        var popupChildren = pane === 'model'
          ? modelPaneChildren
          : (pane === 'effort'
            ? effortPaneChildren
            : (pane === 'strategy'
              ? strategyPaneChildren
              : (pane === 'audit'
                ? auditPaneChildren
                : [h('div', { key: 'homeBody', className: 'ca-popMenuList', role: 'menu' }, homeChildren)])))
        if (failed) {
          popupChildren = popupChildren.concat([h('div', {
            key: 'commandFailed',
            className: 'ca-warnBanner ca-capsuleNotice',
            role: 'alert',
            'data-command-error': failReason || 'command_failed',
          }, failReason !== '' ? failReason : (t.commandFailed || 'Command failed. Check /advisor status.'))])
        }

        var trigger = h('button', {
          key: 'trigger',
          type: 'button',
          className: 'ca-capsule',
          'data-state': capsuleState,
          'data-dot-state': dotState,
          'data-active': hasLive ? 'true' : undefined,
          'data-active-phase': hasLive ? livePhase : undefined,
          'data-same-model': sameModelConflict ? 'true' : 'false',
          'data-enabled': enabled ? 'true' : 'false',
          'data-strategy': strategy,
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          'aria-label': capsuleAria,
          title: capsuleTitle,
          ref: triggerRef,
          onClick: function () {
            if (open) { setOpen(false); setPane('home'); setQuery(''); setSelectedTab(null); return }
            setOpen(true); setPane('home'); setFailed(false); setFailReason(''); setHint('')
          },
        },
        h('span', { className: 'ca-capsuleIcon', 'aria-hidden': 'true' }, renderBotIcon()),
        h('span', {
          className: 'ca-capsuleDot',
          'data-enabled-dot': enabled ? 'true' : 'false',
          'data-dot-state': dotState,
          'data-active': hasLive ? 'true' : undefined,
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
            channel: typeof source.channel === 'string' ? source.channel : '',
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
            droppedNit: Number.isInteger(source.droppedNit) && source.droppedNit > 0 ? source.droppedNit : 0,
            reviewScope: source.reviewScope === 'text_only' ? 'text_only' : '',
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

    /**
     * 把失败类别机器码翻成当前语言的人话短标签。
     * 命中 8 个已知 FAILURE_KIND 时返回词典标签；未知/未来新增的枚举原样返回，
     * 保证新类别不会从界面上消失（排查仍可看 data 属性与 title）。
     * @param {object} lang 当前语言词典。
     * @param {unknown} failureKind 失败类别机器码。
     * @returns {unknown} 人话标签或原机器码。
     */
    function formatFailureKindLabel(lang, failureKind) {
      if (typeof failureKind !== 'string' || failureKind === '') return failureKind
      if (lang === null || typeof lang !== 'object') return failureKind
      switch (failureKind) {
        case 'rate_limited': return lang.failureKindRateLimited || failureKind
        case 'server_error': return lang.failureKindServerError || failureKind
        case 'timeout': return lang.failureKindTimeout || failureKind
        case 'route_unavailable': return lang.failureKindRouteUnavailable || failureKind
        case 'unparsable_output': return lang.failureKindUnparsableOutput || failureKind
        case 'truncated_output': return lang.failureKindTruncatedOutput || failureKind
        case 'cancelled': return lang.failureKindCancelled || failureKind
        case 'not_confirmed': return lang.failureKindNotConfirmed || failureKind
        case 'unknown': return lang.failureKindUnknown || failureKind
        default: return failureKind
      }
    }

    function createAdvisorReviewComponents(deps) {
      var h = deps.h
      var useState = deps.useState
      var useLang = deps.useLang
      var useEffect = typeof deps.useEffect === 'function' ? deps.useEffect : function () {}
      var useRef = typeof deps.useRef === 'function'
        ? deps.useRef
        : function (initial) { return useState({ current: initial })[0] }
      var executeAdvisorCommand = typeof deps.executeAdvisorCommand === 'function' ? deps.executeAdvisorCommand : null
      var canExecuteCommand = typeof deps.canExecuteCommand === 'function'
        ? deps.canExecuteCommand
        : function () { return executeAdvisorCommand !== null }
      var getSessionEffortContext = typeof deps.getSessionEffortContext === 'function'
        ? deps.getSessionEffortContext
        : function () { return { effort: '', declaredEfforts: [] } }
      var openCapsuleModelPicker = typeof deps.openCapsuleModelPicker === 'function'
        ? deps.openCapsuleModelPicker
        : function () { return false }
      var hasCapsuleController = typeof deps.hasCapsuleController === 'function'
        ? deps.hasCapsuleController
        : function () { return false }
      var postProbeFn = typeof deps.postProbe === 'function' ? deps.postProbe : postProbe

      // 恢复动作的失败类别集合（严格按产品规格，不在集合内的类别不出按钮）。
      var LOWER_EFFORT_FAILED_KINDS = {
        truncated_output: true,
        timeout: true,
        unparsable_output: true,
      }
      var PROBE_FAILED_KINDS = {
        route_unavailable: true,
        server_error: true,
        rate_limited: true,
        timeout: true,
        unknown: true,
      }
      var PICK_MODEL_FAILED_KINDS = {
        route_unavailable: true,
        rate_limited: true,
        server_error: true,
        truncated_output: true,
        timeout: true,
        unknown: true,
      }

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
        var recoveryNoticeState = useState(null)
        var recoveryNotice = recoveryNoticeState[0]
        var setRecoveryNotice = recoveryNoticeState[1]
        var probeBusyState = useState(false)
        var probeBusy = probeBusyState[0]
        var setProbeBusy = probeBusyState[1]
        var lowerBusyState = useState(false)
        var lowerBusy = lowerBusyState[0]
        var setLowerBusy = lowerBusyState[1]
        var ignoreBusyState = useState(false)
        var ignoreBusy = ignoreBusyState[0]
        var setIgnoreBusy = ignoreBusyState[1]
        var aliveRef = useRef(true)
        var ignoreSeqRef = useRef(0)
        var probeSeqRef = useRef(0)
        var lowerSeqRef = useRef(0)
        var sessionId = props && typeof props.sessionId === 'string' ? props.sessionId : ''
        // 卸载后忽略在途回包：aliveRef 置 false 并作废序号，避免对已卸载组件 setState。
        useEffect(function () {
          aliveRef.current = true
          return function () {
            aliveRef.current = false
            ignoreSeqRef.current += 1
            probeSeqRef.current += 1
            lowerSeqRef.current += 1
          }
        }, [])
        // 切会话时复位恢复反馈并作废旧会话的在途回包。
        useEffect(function () {
          ignoreSeqRef.current += 1
          probeSeqRef.current += 1
          lowerSeqRef.current += 1
          setIgnoreBusy(false)
          setProbeBusy(false)
          setLowerBusy(false)
          setRecoveryNotice(null)
          // 「忽略/引用」的行内反馈同样属于旧会话上下文，切会话时一并清掉，避免 pending/failed 残留到新会话。
          setNotice('')
        }, [sessionId])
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
          ? (data.channel === 'proactive' ? lang.reviewRowPatrolFailedTitle : lang.reviewRowFailedTitle)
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
        var effortContext = sessionId !== '' ? getSessionEffortContext(sessionId) : null
        var currentEffort = effortContext && typeof effortContext.effort === 'string' ? effortContext.effort : ''
        var declaredEfforts = effortContext && Array.isArray(effortContext.declaredEfforts) ? effortContext.declaredEfforts : []
        var lowerTarget = sessionId !== '' ? nextLowerReasoningEffort(currentEffort, declaredEfforts) : ''
        var partialTruncated = partial && (bodyText.indexOf('output_truncated') !== -1 || bodyText.indexOf('max_tokens') !== -1)
        var canLowerEffort = sessionId !== '' && canExecuteCommand()
          && ((failed && LOWER_EFFORT_FAILED_KINDS[failureKind] === true) || partialTruncated)
          && lowerTarget !== ''
        var canProbe = failed && sessionId !== '' && PROBE_FAILED_KINDS[failureKind] === true
        var canPickModel = failed && sessionId !== '' && PICK_MODEL_FAILED_KINDS[failureKind] === true && hasCapsuleController(sessionId)
        var showLowerEffort = open && canLowerEffort && typeof executeAdvisorCommand === 'function'
        var showProbe = open && canProbe
        var showPickModel = open && canPickModel

        /**
         * 「忽略」：把「用户明说不采纳这条建议」写回决策日志。
         *
         * 请求只带决策 id（关联令牌）与元数据，**不带建议正文**。
         */
        function onIgnore() {
          if (ignoreBusy || decisionId === '') return
          var seq = ignoreSeqRef.current + 1
          ignoreSeqRef.current = seq
          setIgnoreBusy(true)
          setNotice('pending')
          var request
          try {
            request = postReviewAction({
              action: 'ignore',
              decisionId: decisionId,
              sessionId: sessionId,
              route: data.route || '',
            })
          } catch (_error) {
            request = Promise.resolve({ ok: false, status: 'no_endpoint', reason: 'request_failed' })
          }
          Promise.resolve(request).then(function (result) {
            if (!aliveRef.current || ignoreSeqRef.current !== seq) return
            setIgnoreBusy(false)
            if (result && result.ok === true) {
              setNotice(result.status === 'not_recorded' ? 'ignored_unlogged' : 'ignored')
              return
            }
            // 服务端明确返回「决策记录不存在」：与端点缺失（no_endpoint）区分开，给出可操作提示。
            if (result && result.status === 'not_found') {
              setNotice('not_found')
              return
            }
            setNotice('failed')
          }, function () {
            if (!aliveRef.current || ignoreSeqRef.current !== seq) return
            setIgnoreBusy(false)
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

        /**
         * 恢复动作①「降低思考深度」：只下发会话级推理强度命令。
         * 不自动重试审阅，也不向输入框或对话发送任何消息。
         */
        function onLowerEffort() {
          if (lowerBusy || lowerTarget === '' || sessionId === '' || executeAdvisorCommand === null) return
          if (!canExecuteCommand()) return
          var seq = lowerSeqRef.current + 1
          lowerSeqRef.current = seq
          setLowerBusy(true)
          setRecoveryNotice({ tone: 'pending', text: lang.reviewActionPending })
          var pending
          try {
            pending = executeAdvisorCommand(sessionId, '/advisor session reasoningEffort ' + lowerTarget)
          } catch (_error) {
            pending = Promise.resolve({ ok: false, reason: 'command_failed' })
          }
          Promise.resolve(pending).then(function (result) {
            if (!aliveRef.current || lowerSeqRef.current !== seq) return
            setLowerBusy(false)
            if (result && result.ok === true) {
              setRecoveryNotice({ tone: 'ok', text: lang.recoveryLowerEffortDone.replace('{level}', lowerTarget) })
            } else {
              setRecoveryNotice({ tone: 'error', text: lang.commandFailed })
            }
          }, function () {
            if (!aliveRef.current || lowerSeqRef.current !== seq) return
            setLowerBusy(false)
            setRecoveryNotice({ tone: 'error', text: lang.commandFailed })
          })
        }

        /**
         * 恢复动作②「测试连通」：只带 sessionId 调测活端点。
         * 加载中禁用防连点；卸载或重开后作废旧回包。
         */
        function onProbe() {
          if (probeBusy || sessionId === '') return
          var seq = probeSeqRef.current + 1
          probeSeqRef.current = seq
          setProbeBusy(true)
          setRecoveryNotice({ tone: 'pending', text: lang.probeTesting })
          var request
          try {
            request = postProbeFn({ sessionId: sessionId })
          } catch (_error) {
            request = Promise.resolve({ ok: false, status: 'unavailable', reason: 'probe_request_failed' })
          }
          Promise.resolve(request).then(function (res) {
            if (!aliveRef.current || probeSeqRef.current !== seq) return
            setProbeBusy(false)
            if (res && res.status === 'ok' && res.ok !== false) {
              setRecoveryNotice({ tone: 'ok', text: lang.probeOk.replace('{ms}', formatDurationMs(res.durationMs)) })
            } else {
              setRecoveryNotice({ tone: 'error', text: formatProbeFailureText(lang, res && typeof res === 'object' ? res : {}) })
            }
          }, function () {
            if (!aliveRef.current || probeSeqRef.current !== seq) return
            setProbeBusy(false)
            setRecoveryNotice({ tone: 'error', text: formatProbeFailureText(lang, { ok: false, status: 'unavailable', reason: 'probe_request_failed' }) })
          })
        }

        /**
         * 恢复动作③「切换顾问模型」：直接打开同会话胶囊的选模型面板。
         */
        function onPickModel() {
          if (sessionId === '') return
          var opened = false
          try {
            opened = openCapsuleModelPicker(sessionId) === true
          } catch (_error) {
            opened = false
          }
          if (!opened) setRecoveryNotice({ tone: 'error', text: lang.reviewActionFailed })
        }

        var noticeText = notice === 'pending' ? lang.reviewActionPending
          : notice === 'ignored' ? lang.reviewActionIgnored
          : notice === 'ignored_unlogged' ? lang.reviewActionIgnoredUnlogged
          : notice === 'quoted' ? lang.reviewActionQuoted
          : notice === 'not_found' ? lang.reviewActionNotFound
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
        data.reviewScope === 'text_only' ? h('span', {
          className: 'ca-reviewTag',
          'data-advisor-review-scope': 'text_only',
        }, lang.reviewRowTextOnly) : null,
        typeof data.droppedNit === 'number' && data.droppedNit > 0 ? h('span', {
          className: 'ca-reviewTag',
          'data-advisor-dropped-nit': String(data.droppedNit),
        }, lang.reviewRowDroppedNit.replace('{n}', String(data.droppedNit))) : null,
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
        }, lang.reviewRowFailureKind + lang.reviewRowFailureSep + formatFailureKindLabel(lang, failureKind)) : null,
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
          disabled: ignoreBusy,
          'aria-busy': ignoreBusy ? 'true' : 'false',
          onClick: onIgnore,
        }, lang.reviewActionIgnore) : null,
        noticeText ? h('span', {
          className: 'ca-reviewActionNotice',
          'data-advisor-review-notice': notice,
        }, noticeText) : null) : null,
        (showLowerEffort || showProbe || showPickModel) ? h('div', {
          className: 'ca-reviewActions',
          'data-advisor-recovery-actions': 'true',
        },
        showLowerEffort ? h('button', {
          type: 'button',
          className: 'ca-reviewActionBtn',
          'data-advisor-recovery-action': 'lower-effort',
          disabled: lowerBusy,
          onClick: onLowerEffort,
        }, lang.recoveryLowerEffort.replace('{level}', lowerTarget)) : null,
        showProbe ? h('button', {
          type: 'button',
          className: 'ca-reviewActionBtn',
          'data-advisor-recovery-action': 'probe',
          disabled: probeBusy,
          'aria-busy': probeBusy ? 'true' : 'false',
          onClick: onProbe,
        }, lang.probeAction) : null,
        showPickModel ? h('button', {
          type: 'button',
          className: 'ca-reviewActionBtn',
          'data-advisor-recovery-action': 'pick-model',
          onClick: onPickModel,
        }, lang.recoveryPickModel) : null,
        recoveryNotice ? h('span', {
          className: recoveryNotice.tone === 'ok'
            ? 'ca-recoveryNotice ca-recoveryOk'
            : (recoveryNotice.tone === 'error'
              ? 'ca-recoveryNotice ca-recoveryErr'
              : 'ca-recoveryNotice ca-recoveryPending'),
          role: recoveryNotice.tone === 'error' ? 'alert' : 'status',
          'data-advisor-recovery-notice': recoveryNotice.tone,
        }, recoveryNotice.text) : null) : null)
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
          ? (data.channel === 'proactive' ? lang.reviewTailPatrolFailed : lang.reviewTailFailed)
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
        }, lang.reviewRowFailureKind + lang.reviewRowFailureSep + formatFailureKindLabel(lang, failureKind)) : null,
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
            if (result && result.ok === true) {
              var value = result.value
              if (value === undefined) return { ok: false, reason: 'unknown_command' }
              var inner = value !== null && typeof value === 'object' && value.result !== null && typeof value.result === 'object' ? value.result : null
              var innerKind = inner !== null ? inner.kind : undefined
              var valueKind = value !== null && typeof value === 'object' ? value.kind : undefined
              if (innerKind === 'error' || (innerKind !== undefined && innerKind !== 'success') || valueKind === 'error') {
                var detail = inner !== null && typeof inner.text === 'string' && inner.text !== ''
                  ? inner.text
                  : (value !== null && typeof value === 'object' && typeof value.text === 'string' && value.text !== '' ? value.text : 'command_failed')
                return { ok: false, reason: detail }
              }
              return { ok: true, value: value }
            }
            var reason = result && result.error && typeof result.error.message === 'string' ? result.error.message : 'command_failed'
            return { ok: false, reason: reason }
          }).catch(function () { return { ok: false, reason: 'command_failed' } })
        } catch (_error) {
          return Promise.resolve({ ok: false, reason: 'command_failed' })
        }
      }

      // 当前已挂载胶囊的轻量控制器表（按 sessionId 索引，仅存回调，不存会话数据）。
      // 同一会话重复挂载时后挂载者生效；旧实例卸载时仅在仍指向自己时才删除，避免误删新实例。
      var capsuleControllers = new Map()

      function registerCapsuleController(sessionId, controller) {
        if (typeof sessionId !== 'string' || sessionId === '' || controller === null || typeof controller !== 'object') {
          return function () {}
        }
        capsuleControllers.set(sessionId, controller)
        return function () {
          if (capsuleControllers.get(sessionId) === controller) capsuleControllers.delete(sessionId)
        }
      }

      function readCapsuleController(sessionId) {
        if (typeof sessionId !== 'string' || sessionId === '') return null
        var controller = capsuleControllers.get(sessionId)
        return controller !== undefined ? controller : null
      }

      function hasCapsuleController(sessionId) {
        return readCapsuleController(sessionId) !== null
      }

      function openCapsuleModelPicker(sessionId) {
        var controller = readCapsuleController(sessionId)
        if (controller === null || typeof controller.openModelPicker !== 'function') return false
        try {
          controller.openModelPicker()
          return true
        } catch (_error) {
          return false
        }
      }

      function getSessionEffortContext(sessionId) {
        var controller = readCapsuleController(sessionId)
        if (controller === null || typeof controller.getEffortContext !== 'function') {
          return { effort: '', declaredEfforts: [] }
        }
        try {
          var context = controller.getEffortContext()
          if (context === null || typeof context !== 'object') return { effort: '', declaredEfforts: [] }
          return {
            effort: typeof context.effort === 'string' ? context.effort : '',
            declaredEfforts: Array.isArray(context.declaredEfforts) ? context.declaredEfforts.slice() : [],
          }
        } catch (_error) {
          return { effort: '', declaredEfforts: [] }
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
      // 0.4.x 网关以 `remote:models` 注册，依赖 Cordis P19 normalizeServiceName 把此处
      // 点号注入键过渡为冒号键；若未来移除该兼容层，需要同步迁移为冒号键。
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
      // 同上：0.4.x 的 `remote:commands` 通过 Cordis P19 点号→冒号过渡层解析。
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
          registerCapsuleController: registerCapsuleController,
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

          var useReviewRef = typeof react.useRef === 'function'
            ? react.useRef
            : function (initial) { return useState({ current: initial })[0] }
          var reviewComponents = createAdvisorReviewComponents({
            h: h,
            useState: useState,
            useEffect: react.useEffect,
            useRef: useReviewRef,
            useLang: useLang,
            executeAdvisorCommand: executeAdvisorCommand,
            canExecuteCommand: function () {
              return !!(handles.commandsNamespace && typeof handles.commandsNamespace.execute === 'function')
            },
            getSessionEffortContext: getSessionEffortContext,
            openCapsuleModelPicker: openCapsuleModelPicker,
            hasCapsuleController: hasCapsuleController,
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
      nextLowerReasoningEffort: nextLowerReasoningEffort,
      buildAdvisorAskDraft: buildAdvisorAskDraft,
    }
    exports.__liveStats = {
      STATS_PATH: STATS_PATH,
      fetchSessionStats: fetchSessionStats,
      formatElapsedSec: formatElapsedSec,
    }
    exports.__reviewRow = {
      isAdvisorReviewMessageEvent: isAdvisorReviewMessageEvent,
      extractAdviceBody: extractAdviceBody,
      parseReviewSummaryMeta: parseReviewSummaryMeta,
      createAdvisorReviewDefinition: createAdvisorReviewDefinition,
      selectAdvisorReviewKeys: selectAdvisorReviewKeys,
      hasPostReviewAssistant: hasPostReviewAssistant,
      formatFailureKindLabel: formatFailureKindLabel,
    }

    return module.exports
  },
})
