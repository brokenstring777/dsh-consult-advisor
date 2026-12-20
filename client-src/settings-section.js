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
