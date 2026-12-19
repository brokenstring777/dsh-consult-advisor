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
    var sessionOverrideActive = sessionEnabledValue !== undefined || sessionStrategyValue !== undefined || sessionRoutePinned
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
    }, [remoteReady, open])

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
    }, [open, pane, catalog.status, strategy, probe.status, scopeMode, provider, model])

    if (isSubagent) return null

    var models = flattenCatalog(catalog.groups)
    var hasModel = provider !== '' && model !== ''
    var labelInfo = hasModel ? findModelLabel(models, provider, model) : { providerName: '', name: '' }
    var displayName = labelInfo.name
    var hasEffectiveModel = effectiveProvider !== '' && effectiveModel !== ''
    var effectiveLabelInfo = hasEffectiveModel ? findModelLabel(models, effectiveProvider, effectiveModel) : { providerName: '', name: '' }
    var effectiveDisplayName = effectiveLabelInfo.name
    var effortChoices = effortsFor(models, provider, model, effort, t.effortDefault)

    var globalCapsuleState = !enabled ? 'off' : (hasModel ? 'on' : 'warn')
    var capsuleState = !effectiveEnabled ? 'off' : (hasEffectiveModel ? 'on' : 'warn')
    var strategyLabel = effectiveStrategy === 'proactive'
      ? t.strategyProactive
      : (effectiveStrategy === 'breakthrough' ? t.strategyBreakthrough : t.strategyMinimax)

    var capsuleAria = !effectiveEnabled
      ? t.capsuleAriaOff
      : (hasEffectiveModel ? t.capsuleAriaOn : t.capsuleAriaNoModel)
    var capsuleTitle = !effectiveEnabled
      ? (hasEffectiveModel ? t.nav + ': ' + t.menuOff + ' (' + effectiveDisplayName + ')' : t.nav + ': ' + t.menuOff)
      : (hasEffectiveModel ? t.nav + ': ' + effectiveLabelInfo.providerName + ' · ' + effectiveDisplayName + ' · ' + strategyLabel : t.nav + ': ' + t.menuNone)
    if (sessionOverrideActive) {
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
        setPane('home')
        runSessionCommand('/advisor session model ' + entry.provider + '/' + entry.id)
        return
      }
      var ops = [
        { op: 'set', path: ['provider'], value: entry.provider },
        { op: 'set', path: ['model'], value: entry.id },
        { op: 'set', path: ['route'], value: entry.provider + '/' + entry.id },
        { op: 'set', path: ['enabled'], value: true },
      ]
      if (effort !== '' && entry.reasoning !== null && typeof entry.reasoning === 'object' && Array.isArray(entry.reasoning.efforts)) {
        var supported = entry.reasoning.efforts.some(function (lvl) { return lvl && lvl.id === effort })
        if (!supported) ops.push({ op: 'set', path: ['reasoningEffort'], value: '' })
      }
      setProbe({ status: 'idle', message: '', code: '' })
      setQuery('')
      setSelectedTab(null)
      setPane('home')
      runMutate(ops)
    }

    var chooseEffort = function (nextEffort) {
      if (locked) return
      var ops = [{ op: 'set', path: ['reasoningEffort'], value: nextEffort }]
      if (!enabled && hasModel) ops.push({ op: 'set', path: ['enabled'], value: true })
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
        setPane(!hasModel && !enabled ? 'home' : 'home')
        setQuery('')
        setSelectedTab(null)
      }
    }

    var popoverNode = null
    if (open) {
      var headerLeft
      var headerRight
      var bodyNode

      if (pane === 'model' || pane === 'session-model' || pane === 'main-models') {
        var subTitle = pane === 'model' ? t.menuPick : (pane === 'session-model' ? t.sessionPickModel : t.capsuleMainModelsTitle)
        headerLeft = h('button', {
          type: 'button',
          className: 'ca-popBackBtn',
          'data-action': 'capsule-back',
          onClick: function () {
            setQuery('')
            setSelectedTab(null)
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
            disabled: locked,
            onClick: toggle,
          }, h('span', { className: 'ca-knob' }))
          : pane === 'session-model'
            ? h('span', { style: { display: 'none' } })
            : h('span', { className: 'ca-popBadge', 'data-state': mainModels.length > 0 ? 'on' : 'off' },
              t.capsuleSelectedPrefix + mainModels.length + t.capsuleSelectedSuffix)

        var built = renderCatalogBrowser({
          t: t,
          models: models,
          catalog: catalog,
          remoteReady: remoteReady,
          query: query,
          setQuery: setQuery,
          selectedTab: selectedTab,
          setSelectedTab: setSelectedTab,
          defaultProvider: pane === 'model' || pane === 'session-model' ? provider : '',
          searchPlaceholder: pane === 'model' || pane === 'session-model' ? t.searchPlaceholder : t.mainModelsSearch,
          alwaysShowSearch: true,
          isSelected: pane === 'model' || pane === 'session-model'
            ? function (entry) { return entry.provider === provider && entry.id === model }
            : function (entry) { return mainModels.indexOf(normalizeKey(entry.provider, entry.id)) !== -1 },
          onSelect: pane === 'model' || pane === 'session-model' ? chooseAdvisorModel : toggleMainModel,
          onEscapeClose: function () {
            setQuery('')
            setSelectedTab(null)
            setPane('home')
          },
        })

        bodyNode = h('div', { className: 'ca-popPickerWrap', 'data-pane': pane },
          built.sticky.length > 0 ? h('div', { className: 'ca-menuSticky' }, built.sticky) : null,
          h('div', { className: 'ca-menuList' }, built.listItems))
      } else {
        // 顶部开关写的是全局 enabled；徽标必须跟随全局并明确标注，
        // 本对话的有效启停只在下方「本对话」区显示。
        var statusText = !enabled ? t.globalOff : (hasModel ? t.globalOn : t.globalNoModel)
        headerLeft = h('div', { className: 'ca-popHeaderLeft' },
          h('span', { className: 'ca-capsuleIcon' }, renderBotIcon()),
          h('span', { className: 'ca-popTitle' }, t.menuPanelTitle),
          h('span', { className: 'ca-popBadge', 'data-state': globalCapsuleState, 'data-global-status': enabled ? 'on' : 'off' }, statusText))

        headerRight = h('div', { className: 'ca-popHeaderRight' },
          h('button', {
            type: 'button',
            className: 'ca-switch',
            role: 'switch',
            'aria-checked': enabled,
            'aria-label': enabled ? t.menuOffItem : t.menuOnItem,
            'data-on': enabled ? 'true' : 'false',
            disabled: locked,
            onClick: toggle,
          }, h('span', { className: 'ca-knob' })))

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

        var sessionModelText = hasEffectiveModel ? (effectiveProvider + '/' + effectiveModel) : t.menuNone
        var sessionBar = h('div', {
          className: 'ca-popSection ca-sessionScope',
          'data-session-scope': 'true',
          'data-session-override': sessionOverrideActive ? 'true' : 'false',
        },
        h('div', { className: 'ca-popSectionHead' },
          h('span', null, t.sessionScopeTitle),
          h('span', { className: 'ca-popBadge', 'data-state': sessionOverrideActive ? 'on' : 'off' },
            sessionOverrideActive ? t.sessionOverridden : t.sessionInheritGlobal)),
        h('div', { className: 'ca-hint', 'data-session-effective': 'true' },
          (effectiveEnabled
            ? t.sessionSummaryOn
            : (sessionBlockedByGlobal ? t.sessionSummaryBlockedGlobal : t.sessionSummaryOff))
          + ' · ' + strategyLabel + ' · ' + sessionModelText),
        h('div', { className: 'ca-popSectionHead' }, h('span', null, t.sessionEnableLabel)),
        h('div', { className: 'ca-popSeg', role: 'group', 'aria-label': t.sessionEnableLabel },
          h('button', {
            type: 'button', className: 'ca-popSegBtn',
            'data-session-enabled': 'on', 'data-active': sessionEnabledValue === true ? 'true' : 'false',
            disabled: sessionControlsDisabled, onClick: function () { runSessionCommand('/advisor session on') },
          }, t.sessionOn),
          h('button', {
            type: 'button', className: 'ca-popSegBtn',
            'data-session-enabled': 'off', 'data-active': sessionEnabledValue === false ? 'true' : 'false',
            disabled: sessionControlsDisabled, onClick: function () { runSessionCommand('/advisor session off') },
          }, t.sessionOff),
          h('button', {
            type: 'button', className: 'ca-popSegBtn',
            'data-session-enabled': 'inherit', 'data-active': sessionEnabledValue === undefined ? 'true' : 'false',
            disabled: sessionControlsDisabled, onClick: function () { runSessionCommand('/advisor session inherit') },
          }, t.sessionInherit)),
        h('div', { className: 'ca-popSectionHead' },
          h('span', null, t.sessionStrategyLabel),
          h('span', null, sessionStrategyValue !== undefined ? t.sessionOverridden : t.sessionInheritGlobal)),
        h('div', {
          className: 'ca-popSeg ca-popSegFour',
          style: { gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' },
          role: 'group',
          'aria-label': t.sessionStrategyLabel,
        },
          h('button', {
            type: 'button', className: 'ca-popSegBtn',
            'data-session-strategy': 'minimax', 'data-active': sessionStrategyValue === 'minimax' ? 'true' : 'false',
            disabled: sessionControlsDisabled, onClick: function () { runSessionCommand('/advisor session strategy minimax') },
          }, t.strategyMinimax),
          h('button', {
            type: 'button', className: 'ca-popSegBtn',
            'data-session-strategy': 'breakthrough', 'data-active': sessionStrategyValue === 'breakthrough' ? 'true' : 'false',
            disabled: sessionControlsDisabled, onClick: function () { runSessionCommand('/advisor session strategy breakthrough') },
          }, t.strategyBreakthrough),
          h('button', {
            type: 'button', className: 'ca-popSegBtn',
            'data-session-strategy': 'proactive', 'data-active': sessionStrategyValue === 'proactive' ? 'true' : 'false',
            disabled: sessionControlsDisabled, onClick: function () { runSessionCommand('/advisor session strategy proactive') },
          }, t.strategyProactive),
          h('button', {
            type: 'button', className: 'ca-popSegBtn',
            'data-session-strategy': 'inherit', 'data-active': sessionStrategyValue === undefined ? 'true' : 'false',
            disabled: sessionControlsDisabled, onClick: function () { runSessionCommand('/advisor session strategy inherit') },
          }, t.sessionInherit)),
        h('div', { className: 'ca-popSectionHead' },
          h('span', null, t.sessionModelLabel),
          h('span', null, sessionRoutePinned ? t.sessionOverridden : t.sessionInheritGlobal)),
        h('div', { className: 'ca-btnRow' },
          h('button', {
            type: 'button', className: 'ca-popMiniBtn',
            'data-session-model': 'pick', disabled: sessionControlsDisabled,
            onClick: function () { setQuery(''); setSelectedTab(null); setPane('session-model') },
          }, t.sessionPickModel),
          h('button', {
            type: 'button', className: 'ca-popMiniBtn',
            'data-session-model': 'inherit', disabled: sessionControlsDisabled || !sessionRoutePinned,
            onClick: function () { runSessionCommand('/advisor session model inherit') },
          }, t.sessionInheritModel),
          h('button', {
            type: 'button', className: 'ca-popMiniBtn',
            'data-action': 'session-reset', disabled: sessionControlsDisabled || !sessionOverrideActive,
            onClick: function () { runSessionCommand('/advisor session reset') },
          }, t.sessionReset)),
        !sessionId ? h('div', { className: 'ca-hint' }, t.sessionUnavailable) : null)

        bodyNode = h('div', { className: 'ca-popBody', 'data-pane': 'home' },
          sessionBar,
          h('div', { className: 'ca-hint', 'data-global-scope': 'true' }, t.capsuleGlobalHint),
          // 当前顾问模型行（对齐 dsh-image-gen .dsh-ig-pill-option-row）+ 一键测活 + 更换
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

          // 协作模式三档切换
          h('div', { className: 'ca-popSection' },
            h('div', { className: 'ca-popSectionHead' },
              h('span', null, t.strategy),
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
              : null),

          // 推理强度（所选模型支持多档时显示）
          hasModel && effortChoices.length > 1
            ? renderEffortStrip(t, effortChoices, effort, locked, chooseEffort)
            : null,

          // 生效范围 + 一键管理主模型
          h('div', { className: 'ca-popSection' },
            h('div', { className: 'ca-popSectionHead' },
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

          // 交付前审阅开关（与设置页同一个 finalReview 字段）
          h('div', { className: 'ca-popSection' },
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
              }, h('span', { className: 'ca-knob' })))),

          unavailable ? h('div', { className: 'ca-menuNotice' }, t.unavailable) : null,
          failed ? h('div', { className: 'ca-error' }, t.failed) : null)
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
      h('span', { className: 'ca-capsuleLabel' }, sessionOverrideActive ? t.sessionOverridden : t.capsuleLabel),
      effectiveEnabled
        ? h('span', { className: 'ca-capsuleModel' }, '· ' + (hasEffectiveModel ? effectiveDisplayName : t.menuNone))
        : null),
    h('span', { className: 'ca-capsuleCaret' + (open ? ' ca-capsuleCaretOpen' : ''), 'aria-hidden': 'true' }, renderCaretIcon())),
    popoverNode)
  }
}
