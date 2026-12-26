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
