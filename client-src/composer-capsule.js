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
