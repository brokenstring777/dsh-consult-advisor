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
