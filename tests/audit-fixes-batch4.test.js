import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBudgetGuard } from '../src/budget.js'
import { createDecisionLog, dayKey } from '../src/decision-log.js'
import { createInsights } from '../src/insights.js'
import { createRuntime } from '../src/runtime.js'
import { createFinalReviewHook } from '../src/final-review.js'
import { createAuditHook } from '../src/audit.js'
import { createAdvisorState, createAuditState } from '../src/advisor-state.js'
import { requestConsent } from '../src/consent.js'
import { createProactivePreStep } from '../src/proactive.js'
import { rejectIfUntrusted } from '../src/http-route.js'

function tempDir(prefix = 'ca-audit-b4-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

const userEvent = text => ({
  type: 'user/message',
  data: { source: { kind: 'user' }, content: [{ type: 'text', text }] },
})
const toolCallEvent = (name, callId) => ({
  type: 'tool/call',
  data: { name, callId, arguments: { path: 'src/a.js' } },
})
const toolResultEvent = (callId, text) => ({
  type: 'tool/result',
  data: { message: { source: { kind: 'tool', callId }, content: [{ type: 'text', text }] } },
})
const assistantEvent = text => ({
  type: 'assistant/message',
  data: { message: { content: [{ type: 'text', text }] } },
})

function makeSession(id) {
  const appended = []
  return {
    id,
    appended,
    header: { delegationDepth: 0, isSeeded: false },
    append(type, data, opts) {
      appended.push({ type, data, opts })
      return { seq: appended.length }
    },
  }
}

// ---------------------------------------------------------------------------
// P1-1：预算闸门按需读日额度 + 决策日志读侧缓存 + writer 复用
// ---------------------------------------------------------------------------

test('P1-1 budget.check/reserve 在日限额为 0 时零读日用量，snapshot 与日限额开启后口径不变', () => {
  let config = { budgetMaxCallsPerDay: 0, budgetMaxTokensPerDay: 0, budgetMaxCallsPerSession: 100 }
  let dayReads = 0
  const guard = createBudgetGuard({
    readConfig: () => config,
    now: () => 1_700_000_000_000,
    dayUsage: () => {
      dayReads += 1
      return { calls: 2, tokens: 400 }
    },
  })
  for (let i = 0; i < 30; i += 1) {
    assert.equal(guard.check('s1').allowed, true)
    const r = guard.reserve('s1', { tokens: 10 })
    assert.equal(r.ok, true)
    guard.settle(r.id)
  }
  assert.equal(dayReads, 0, '日限额均为 0 时 check/reserve 不得读取 dayUsage')

  const snap = guard.snapshot('s1')
  assert.equal(snap.dayCalls, 2, 'snapshot 显式 includeDay，面板 dayCalls 口径不变')
  assert.equal(snap.dayTokens, 400)
  assert.ok(dayReads >= 1)

  dayReads = 0
  config = { ...config, budgetMaxCallsPerDay: 5 }
  assert.equal(guard.check('s1').allowed, true)
  assert.ok(dayReads >= 1, '开启日限额后 check 正常触发读取')

  dayReads = 0
  config = { ...config, budgetMaxCallsPerDay: 0, budgetMaxTokensPerDay: 1 }
  guard.reserve('s1', { tokens: 5 })
  assert.ok(dayReads >= 1, '开启日 token 限额后 reserve 触发读取')
})

test('P1-1 跨重启日预算以决策日志与进程内 max 合并，口径不变', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const ts = new Date(2026, 11, 20, 12, 0, 0).getTime()
    let cfg = {
      decisionLogEnabled: true,
      decisionLogPath: file,
      budgetMaxCallsPerDay: 3,
      budgetMaxTokensPerDay: 0,
    }
    const first = createInsights({ readConfig: () => cfg, now: () => ts })
    first.record({ channel: 'tool', status: 'ok', dispatched: true, tokens: 100 })
    first.record({ channel: 'tool', status: 'timeout', dispatched: true, tokens: 50 })

    // 新实例模拟进程重启：进程内 dayCounters 为空，完全依赖落盘日志真源。
    const reopened = createInsights({ readConfig: () => cfg, now: () => ts })
    assert.equal(reopened.budget.snapshot().dayCalls, 2, '重启后从日志恢复已派发次数')
    assert.equal(reopened.budget.check('s').allowed, true)
    reopened.record({ channel: 'tool', status: 'ok', dispatched: true, tokens: 120 })
    assert.equal(reopened.budget.check('s').allowed, false, '重启后第 3 次达到上限 3 即拦截')
    assert.equal(reopened.budget.check('s').reason, 'daily_call_budget_exceeded')

    // 未派发记录不占日额度，且 max(日志, 进程内) 合并口径不变。
    reopened.record({ channel: 'tool', status: 'not_confirmed', dispatched: false, reason: undefined })
    const day = dayKey(ts)
    assert.equal(reopened.decisionLog.dayTotals(day).calls, 3)
    assert.equal(reopened.budget.snapshot().dayCalls, 3)
    cfg = { ...cfg }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P1-1 decision-log 读侧按指纹缓存，append 与外部修改自动失效', () => {
  const dir = tempDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const ts = new Date(2026, 11, 20, 12, 0, 0).getTime()
    const day = dayKey(ts)
    const log = createDecisionLog({ path: file, now: () => ts, maxFiles: 3 })
    assert.equal(log.append({ kind: 'decision', channel: 'tool', status: 'ok', dispatched: true, tokens: 100, ts, day }), true)
    assert.deepEqual(log.dayTotals(day), { calls: 1, tokens: 100 })

    const cachedAll = log.readAll()
    assert.equal(log.readAll(), cachedAll, '文件未变时 readAll 命中缓存返回同一数组引用')
    assert.deepEqual(log.dayTotals(day), { calls: 1, tokens: 100 })

    // 本写入器 append 后立即可见，且 readAll 缓存被清空重建。
    assert.equal(log.append({ kind: 'decision', channel: 'tool', status: 'ok', dispatched: true, tokens: 150, ts, day }), true)
    assert.deepEqual(log.dayTotals(day), { calls: 2, tokens: 250 })
    const afterAppendAll = log.readAll()
    assert.notEqual(afterAppendAll, cachedAll, 'append 成功后读缓存被清空')

    // 外部进程直接追加（绕过本写入器）：指纹 size/mtimeMs 变化自动失效。
    const externalLine = `${JSON.stringify({ ts, day, kind: 'decision', channel: 'tool', status: 'ok', dispatched: true, tokens: 40 })}\n`
    appendFileSync(file, externalLine, 'utf8')
    assert.deepEqual(log.dayTotals(day), { calls: 3, tokens: 290 }, '外部追加使指纹变化并自动失效')

    // 外部覆写不同大小内容同样触发重读（不写死旧记录）。
    writeFileSync(file, `${JSON.stringify({ ts, day, kind: 'decision', channel: 'tool', status: 'ok', dispatched: true, tokens: 77 })}\n`, 'utf8')
    assert.deepEqual(log.dayTotals(day), { calls: 1, tokens: 77 })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P1-1 insights.decisionLog writer 按配置签名复用，配置变更后重建', () => {
  const dir = tempDir()
  try {
    let cfg = { decisionLogEnabled: true, decisionLogPath: join(dir, 'a.jsonl'), decisionLogMaxBytes: 1024, decisionLogMaxFiles: 2 }
    const insights = createInsights({ readConfig: () => cfg })
    const w1 = insights.decisionLog
    assert.equal(insights.decisionLog, w1, '配置不变时复用同一个写入器实例')
    assert.equal(insights.budget.check('s').allowed, true)
    assert.equal(insights.decisionLog, w1, '预算闸门与外部 getter 共用同一缓存写入器')

    cfg = { ...cfg, decisionLogMaxFiles: 4 }
    const w2 = insights.decisionLog
    assert.notEqual(w2, w1, 'maxFiles 变化触发重建')
    assert.equal(insights.decisionLog, w2)

    cfg = { ...cfg, decisionLogPath: join(dir, 'b.jsonl') }
    const w3 = insights.decisionLog
    assert.notEqual(w3, w2, 'path 变化触发重建')
    assert.equal(w3.path, join(dir, 'b.jsonl'))

    cfg = { ...cfg, decisionLogEnabled: false }
    const w4 = insights.decisionLog
    assert.notEqual(w4, w3, 'enabled 变化触发重建')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// P1-2：sessionById 仅持有轻量 meta，不持有事件正文
// ---------------------------------------------------------------------------

test('P1-2 sessionById 只存轻量 meta，状态/记账/可见性同步且不引用事件正文', () => {
  const runtime = createRuntime()
  try {
    const session = makeSession('s-meta')
    const bigText = 'SECRET_BODY_'.repeat(5000)
    runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 3 } }, 4000)
    runtime.recordSessionEvent(session, userEvent(bigText), 4000)
    runtime.recordSessionEvent(session, toolCallEvent('consult_advisor', 'call-1'), 4000)
    runtime.recordSessionEvent(session, toolResultEvent('call-1', 'advice result'), 4000)
    runtime.recordSessionEvent(session, assistantEvent(bigText), 4000)

    const entry = runtime.sessionMetaEntryOf('s-meta')
    assert.ok(entry, 'sessionById 存有该会话的轻量元数据')
    for (const banned of ['events', 'turnTools', 'lastAssistantReply', 'turnReply', 'stuck', 'session', 'meta']) {
      assert.equal(banned in entry, false, `sessionById 存储对象不得包含 ${banned}`)
    }

    // 从 meta 出发沿对象图搜索，不得能走到 session、事件数组或正文大字符串。
    const seen = new Set()
    const stack = [entry]
    let foundBody = false
    while (stack.length > 0) {
      const cur = stack.pop()
      if (cur === null || typeof cur !== 'object' || seen.has(cur)) continue
      seen.add(cur)
      if (cur === session) foundBody = true
      for (const value of Object.values(cur)) {
        if (typeof value === 'string' && value.includes('SECRET_BODY_')) foundBody = true
        else if (value !== null && typeof value === 'object') stack.push(value)
      }
    }
    assert.equal(foundBody, false, 'sessionById 元数据图不反向引用 session 或正文')

    // sessionStatusOf 与 sessionLogs 内的状态同步。
    const st1 = runtime.sessionStatusOf('s-meta')
    assert.equal(st1.humanGeneration, 1)
    assert.equal(st1.nudgeInjected, 0)
    assert.equal(runtime.hostVisibilityOf('s-meta', 'call-1')?.hostVisibility, 'full')

    // recordAdvisorCall 更新共享 turnCounters / lastOutputDispatch，sessionStatusOf 立即可见。
    runtime.recordAdvisorCall('s-meta', {
      status: 'ok',
      verdict: 'on_track',
      channel: 'tool',
      dispatched: true,
      outputDiagnostics: { maxOutputTokens: 2048, maxOutputTokensSource: 'explicit_config' },
    })
    assert.equal(runtime.sessionStatusOf('s-meta').lastOutputDispatch?.maxOutputTokens, 2048)
    runtime.noteStuckNudgeInjected(session)
    assert.equal(runtime.sessionStatusOf('s-meta').nudgeInjected >= 1, true, 'meta.turnCounters 与活跃会话同步')

    // 再来一轮人工输入，代次同步推进，meta 引用不变。
    runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 4 } }, 4000)
    runtime.recordSessionEvent(session, userEvent('new task'), 4000)
    assert.equal(runtime.sessionMetaEntryOf('s-meta'), entry, '同一会话持续复用同一 meta 对象')
    assert.equal(runtime.sessionStatusOf('s-meta').humanGeneration, 2)
  } finally {
    runtime.dispose()
  }
})

// ---------------------------------------------------------------------------
// P2-2：final-review 外层 catch 可见失败行 + 记账 + 去重 + fail-open
// ---------------------------------------------------------------------------

const FR_CONFIG = {
  enabled: true,
  provider: 'custom-gpt',
  model: 'gpt-6.2-sol',
  pilotPreset: '',
  scope: 'all',
  mainModels: [],
  strategy: 'breakthrough',
  finalReview: true,
  finalReviewMaxPerTurn: 2,
  finalReviewTimeoutMs: 60_000,
  reasoningEffort: '',
  maxOutputTokens: 2048,
  maxConversationBytes: 120_000,
  reviewProfile: 'general',
  confirmBeforeSend: false,
  confirmationTimeoutMs: 60_000,
  requireOwnerSource: true,
  maxConcurrentPerProfile: 2,
  contextMode: 'full',
  contextModeExplicit: false,
  secretPolicy: 'mask',
  redactBeforeSend: true,
  privacyTier: 'full',
  outboundImagesEnabled: false,
  maxOutboundImages: 0,
  maxOutboundImageBytes: 1024,
}

test('P2-2 final-review 外层未预期异常保持 fail-open、记失败账、挂可见行并同任务去重', async () => {
  const runtime = createRuntime()
  try {
    const session = makeSession('s-fr-catch')
    const agent = {
      session,
      model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) },
      steer() {},
      inject() {},
    }
    runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 1 } }, 100)
    runtime.recordSessionEvent(session, userEvent('修一下解析器'), 100)
    runtime.recordSessionEvent(session, toolCallEvent('write', 'w1'), 100)
    runtime.recordSessionEvent(session, assistantEvent('改完了'), 100)

    let failMode = 'snapshot'
    const ctx = {
      get(name) {
        if (name === 'sessionQuery' && failMode === 'snapshot') {
          return { async observeSession() { throw new Error('unexpected snapshot failure') } }
        }
        return undefined
      },
      llm: { async prepareCall() { throw new Error('should not reach dispatch') } },
      logger: { info() {}, warn() {}, error() {} },
    }
    const hook = createFinalReviewHook({
      ctx,
      readConfig: () => FR_CONFIG,
      routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
      runtime,
    })

    await assert.doesNotReject(() => hook({ agent, turn: 1, signal: new AbortController().signal }))
    assert.equal(runtime.statsOf('s-fr-catch').failedCalls, 1, 'readSessionSnapshot 异常计入失败统计')
    assert.equal(runtime.statsOf('s-fr-catch').finalReviewCalls, 1)
    assert.equal(session.appended.length, 1, '异常后挂出一条可见失败行')
    assert.ok(session.appended[0].data.content[0].text.includes('收尾复核发生未预期异常，本轮没有给出意见。'))
    assert.equal(session.appended[0].data.source.outcome, 'failed')
    assert.equal(runtime.inFlight, 0, 'finally 正常释放在途与守卫')

    // 第二次改在 reviewMeta 生成之后抛错：仍不重复挂同因提示（同任务去重），但记账照记。
    failMode = 'later'
    runtime.coverageSnapshot = () => { throw new Error('unexpected coverage failure') }
    await assert.doesNotReject(() => hook({ agent, turn: 1, signal: new AbortController().signal }))
    assert.equal(runtime.statsOf('s-fr-catch').failedCalls, 2)
    assert.equal(runtime.statsOf('s-fr-catch').finalReviewCalls, 2)
    assert.equal(session.appended.length, 1, '同一任务同一失败类别提示合并去重')
    assert.equal(runtime.inFlight, 0)
  } finally {
    runtime.dispose()
  }
})

// ---------------------------------------------------------------------------
// P2-3：audit inFlight 按 `${sessionId}#${turn}` 去重
// ---------------------------------------------------------------------------

const INSUFFICIENT_JSON = JSON.stringify({
  v: 1,
  stage: 'blind',
  status: 'insufficient',
  judgment: 'The pack lacks the guideline needed to judge.',
  alternatives: [],
  risks: [],
  missing: [],
  uncertainty: 'high',
  externalCheck: [],
  checks: [],
})

test('P2-3 第 1 轮慢 audit 不误杀第 2 轮，但同轮重入仍精确返回 busy', async () => {
  const runtime = createRuntime()
  try {
    const session = makeSession('s-audit-turn')
    const agent = {
      session,
      model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) },
      steer() {},
      inject() {},
    }
    runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 1 } }, 100)
    runtime.recordSessionEvent(session, userEvent('请核对这次剂量调整'), 100)
    runtime.recordSessionEvent(session, toolCallEvent('read', 'r1'), 100)
    runtime.recordSessionEvent(session, toolResultEvent('r1', 'guideline table row'), 100)
    runtime.recordSessionEvent(session, assistantEvent('准备调整剂量'), 100)

    const cfg = {
      ...FR_CONFIG,
      auditPolicy: 'explicit',
      auditDepth: 'blind',
      auditTemplate: 'general',
      auditFamilyPolicy: 'prefer_different',
      auditTimeoutMs: 60_000,
      maxConcurrentPerProfile: 8,
      maxResponseBytes: 32_768,
    }
    let releaseFirst
    const firstGate = new Promise(resolve => { releaseFirst = resolve })
    let streamCalls = 0
    let notifyFirstStream
    const firstStreamStarted = new Promise(resolve => { notifyFirstStream = resolve })
    const ctx = {
      get: () => undefined,
      logger: { info() {}, warn() {}, error() {} },
      userQuestions: {
        async ask() { return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] } },
      },
      llm: {
        async prepareCall() {
          const index = streamCalls++
          return {
            config: {},
            stream() {
              return (async function* () {
                if (index === 0) {
                  notifyFirstStream()
                  await firstGate
                }
                yield { type: 'text-delta', index: 0, text: INSUFFICIENT_JSON }
                yield { type: 'finish', reason: { kind: 'stop' } }
              })()
            },
          }
        },
      },
    }
    const recorded = []
    const baseRecord = runtime.recordAdvisorCall.bind(runtime)
    runtime.recordAdvisorCall = (sid, entry) => {
      recorded.push(entry)
      return baseRecord(sid, entry)
    }
    const auditState = {
      claim: () => ({ template: 'general' }),
      blockTurn() {},
      statusOf: () => ({}),
      finish() {},
      isTurnEnded: () => false,
      notePack() {},
      deliver() {},
    }
    const hook = createAuditHook({
      ctx,
      readConfig: () => cfg,
      routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
      runtime,
      auditState,
    })

    const p1 = hook({ agent, turn: 1, signal: new AbortController().signal })
    await firstStreamStarted

    // 同一会话同一轮重入：命中 `s#1` inFlight，精确 busy。
    await hook({ agent, turn: 1, signal: new AbortController().signal })
    assert.ok(recorded.some(e => e.turn === 1 && e.status === 'busy'), '第 1 轮同轮重入被判定为 busy')

    // 第 1 轮仍在途未 finally，第 2 轮显式 audit 不应被误杀为 busy。
    await hook({ agent, turn: 2, signal: new AbortController().signal })
    assert.equal(streamCalls, 2, '第 2 轮 audit 未被第 1 轮 inFlight 拦截，真实发起了请求')
    assert.ok(!recorded.some(e => e.turn === 2 && e.status === 'busy'), '第 2 轮不出现 busy 终态')

    releaseFirst()
    await p1
  } finally {
    runtime.dispose()
  }
})

// ---------------------------------------------------------------------------
// P2-4：进程级 Map/Set 有界上限、主模型用量归档与 dispose 清零
// ---------------------------------------------------------------------------

test('P2-4 mainFolders 上限 500 且淘汰归档不丢全局主模型 token，turn 容器上限 1000，dispose 清零', () => {
  const runtime = createRuntime()
  for (let i = 0; i < 520; i += 1) {
    const session = { id: `s-cap-${i}` }
    runtime.recordSessionEvent(session, {
      type: 'assistant/message',
      data: {
        turn: 1,
        step: 1,
        usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 10, cacheWriteTokens: 5 },
      },
    }, 4000)
  }
  assert.equal(runtime.mainFolderCount(), 500, 'mainFolders 驻留桶数不超过 500')
  const before = runtime.globalStats()
  // 每桶 total = 100 + 20 + 10 + 5 = 135，520 个会话合计 70200（被淘汰桶已归档累加）。
  assert.equal(before.mainTotalTokens, 520 * 135, 'globalStats 保留被淘汰会话的主模型 token 总量')
  assert.equal(before.mainOutputTokens, 520 * 20)
  assert.equal(before.mainCacheReadTokens, 520 * 10)

  for (let i = 0; i < 1020; i += 1) {
    const key = `s#${i}`
    runtime.noteRequest(key)
    runtime.noteSuccess(key)
    runtime.notePrompt(key)
    runtime.noteDeclined(key)
  }
  assert.equal(runtime.requestedTurns.size, 1000)
  assert.equal(runtime.succeededTurns.size, 1000)
  assert.equal(runtime.promptedTurns.size, 1000)
  assert.equal(runtime.declinedTurns.size, 1000)
  assert.equal(runtime.requestCountOf('s#0'), 0, '最旧轮次键被淘汰')
  assert.equal(runtime.requestCountOf('s#1019'), 1)

  runtime.dispose()
  assert.equal(runtime.mainFolderCount(), 0)
  assert.equal(runtime.globalStats().mainTotalTokens, 0, 'dispose 后 archivedMainTotals 与活跃桶全部清零')
  assert.equal(runtime.globalStats().totalTokens, 0)
  assert.equal(runtime.requestedTurns.size, 0)
  assert.equal(runtime.succeededTurns.size, 0)
  assert.equal(runtime.promptedTurns.size, 0)
  assert.equal(runtime.declinedTurns.size, 0)
})

test('P2-4 ownedTurns / revisions / 其他进程级容器上限 500 与 dispose 清理', () => {
  const auditState = createAuditState()
  for (let i = 0; i < 520; i += 1) auditState.blockTurn(`s-own-${i}`, 1)
  assert.equal(auditState.blocksOrdinaryReview('s-own-0', 1), false, 'ownedTurns 淘汰最旧会话键')
  assert.equal(auditState.blocksOrdinaryReview('s-own-519', 1), true, '最新会话键仍在 ownedTurns 内')
  auditState.dispose()
  assert.equal(auditState.blocksOrdinaryReview('s-own-519', 1), false)

  const advisorState = createAdvisorState()
  for (let i = 0; i < 520; i += 1) advisorState.set(`s-rev-${i}`, { enabled: true })
  assert.equal(advisorState.revisionOf('s-rev-0'), 0, 'revisions 最旧键被淘汰')
  assert.ok(advisorState.revisionOf('s-rev-519') >= 1)
  advisorState.dispose()
  assert.equal(advisorState.revisionOf('s-rev-519'), 0, 'advisorState.dispose 清空 revisions')

  // 静态核对 index.js / final-review.js 的 500 上限接线。
  const indexSrc = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.ok(indexSrc.includes('addBounded(explicitlyEnabledSessions, sessionId, 500)'))
  assert.ok(indexSrc.includes('setBounded(uncertainAuditTurns, sessionId, String(turn), 500)'))
  assert.ok(indexSrc.includes('explicitlyEnabledSessions.clear()'))
  const frSrc = readFileSync(new URL('../src/final-review.js', import.meta.url), 'utf8')
  assert.ok(frSrc.includes('setBounded(reviewCount, sessionId,'))
  assert.ok(frSrc.includes(', 500)'))
})

// ---------------------------------------------------------------------------
// P2-5：consent 按 UserQuestionError.code 分流 + 自动通道准确中文提示
// ---------------------------------------------------------------------------

test('P2-5 requestConsent 按 error.code 精确分流确认失败原因', async () => {
  const cases = [
    ['CALLER_NOT_LIVE', 'session_not_interactive'],
    ['DELEGATED_CALLER', 'session_not_interactive'],
    ['PROVIDER_ERROR', 'confirm_provider_error'],
    ['NO_PROVIDER', 'no_answerer'],
    ['ASK_CANCELLED', 'cancelled'],
    ['ASK_TIMED_OUT', 'confirmation_timeout'],
    ['ASK_ABORTED', 'cancelled'],
    ['SOMETHING_ELSE', 'no_answerer'],
  ]
  for (const [code, expected] of cases) {
    const ctx = {
      userQuestions: {
        async ask() {
          const err = new Error(`question failed: ${code}`)
          err.code = code
          throw err
        },
      },
    }
    const res = await requestConsent(ctx, {
      agent: {},
      signal: new AbortController().signal,
      route: { provider: 'p', model: 'm', bytes: 12 },
      previewText: 'hello world',
    })
    assert.deepEqual(res, { confirmed: false, reason: expected }, `${code} -> ${expected}`)
  }

  // 旧宿主无 code 的普通抛错仍归为 no_answerer。
  const legacy = await requestConsent({
    userQuestions: { async ask() { throw new Error('no interactive answerer') } },
  }, {
    agent: {},
    signal: new AbortController().signal,
    route: { provider: 'p', model: 'm', bytes: 12 },
    previewText: 'hello',
  })
  assert.deepEqual(legacy, { confirmed: false, reason: 'no_answerer' })
})

test('P2-5 final-review 与 proactive 对不可交互/确认通道异常挂准确中文提示且不判用户拒发', async () => {
  const cases = [
    {
      code: 'CALLER_NOT_LIVE',
      reason: 'session_not_interactive',
      frText: '当前会话已不可交互，已跳过本次收尾复核，本轮没有给出意见。',
      proText: '当前会话已不可交互，已跳过本次巡检，本轮没有给出意见。',
    },
    {
      code: 'DELEGATED_CALLER',
      reason: 'session_not_interactive',
      frText: '当前会话已不可交互，已跳过本次收尾复核，本轮没有给出意见。',
      proText: '当前会话已不可交互，已跳过本次巡检，本轮没有给出意见。',
    },
    {
      code: 'PROVIDER_ERROR',
      reason: 'confirm_provider_error',
      frText: '发送前确认通道异常，已取消本次收尾复核，本轮没有给出意见。',
      proText: '发送前确认通道异常，已取消本次巡检，本轮没有给出意见。',
    },
  ]
  const baseCfg = {
    ...FR_CONFIG,
    strategy: 'proactive',
    finalReview: true,
    finalReviewProactiveFallback: true,
    confirmBeforeSend: true,
    confirmationTimeoutMs: 5000,
    proactiveTimeoutMs: 5000,
    reviewEverySteps: 2,
  }
  const main = { provider: 'deepseek', model: 'deepseek-chat' }

  for (const item of cases) {
    // 1) final-review 通道：验证准确文案 + 同任务去重 + 非用户拒发 + 零 LLM 派发。
    {
      const runtime = createRuntime()
      try {
        const session = makeSession(`s-fr-${item.code}-${item.reason}`)
        const agent = { session, model: { current: () => main }, steer() {}, inject() {} }
        runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 1 } }, 100)
        runtime.recordSessionEvent(session, userEvent('检查逻辑'), 100)
        runtime.recordSessionEvent(session, toolCallEvent('edit', 'e1'), 100)
        runtime.recordSessionEvent(session, assistantEvent('Done'), 100)
        let llmDispatches = 0
        const ctx = {
          get: () => undefined,
          logger: { info() {}, warn() {}, error() {} },
          userQuestions: { async ask() { const e = new Error(item.code); e.code = item.code; throw e } },
          llm: { async prepareCall() { llmDispatches += 1; throw new Error('must not dispatch') } },
        }
        const hook = createFinalReviewHook({
          ctx,
          readConfig: () => baseCfg,
          routeOf: () => ({ enabled: true, provider: 'remote', model: 'm' }),
          runtime,
        })
        await hook({ agent, turn: 1, signal: new AbortController().signal })
        await hook({ agent, turn: 1, signal: new AbortController().signal })
        assert.equal(llmDispatches, 0)
        assert.equal(runtime.autoChannelDeclined(session), false, `${item.reason} 不算用户拒发`)
        assert.equal(session.appended.length, 1, '同任务同原因提示去重只挂 1 条')
        assert.ok(session.appended[0].data.content[0].text.includes(item.frText), session.appended[0].data.content[0].text)
        assert.equal(runtime.statsOf(session.id).buckets.not_confirmed.count, 2, '每次未确认终态均照记分桶统计')
      } finally {
        runtime.dispose()
      }
    }

    // 2) proactive 通道：pre-step 返回可见失败提示消息，且不触发 autoChannelDeclined。
    {
      const runtime = createRuntime()
      try {
        const session = makeSession(`s-pro-${item.code}`)
        const agent = { session, model: { current: () => main }, steer() {} }
        runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 1 } }, 100)
        runtime.recordSessionEvent(session, userEvent('检查逻辑'), 100)
        runtime.recordSessionEvent(session, toolCallEvent('edit', 'e1'), 100)
        runtime.recordSessionEvent(session, assistantEvent('Done'), 100)
        runtime.recordSessionEvent(session, { type: 'step/end', data: {} }, 100)
        runtime.recordSessionEvent(session, { type: 'step/end', data: {} }, 100)
        const ctx = {
          get: () => undefined,
          logger: { info() {}, warn() {}, error() {} },
          userQuestions: { async ask() { const e = new Error(item.code); e.code = item.code; throw e } },
          llm: { async prepareCall() { throw new Error('must not dispatch') } },
        }
        const preStep = createProactivePreStep({
          ctx,
          readConfig: () => baseCfg,
          routeOf: () => ({ enabled: true, provider: 'remote', model: 'm' }),
          runtime,
          activeForStep: () => true,
        })
        const res = await preStep(
          { agent, turn: 1, step: 2, signal: new AbortController().signal, modelSelection: main, messages: [] },
          async () => ({ kind: 'enter', messages: [] }),
        )
        assert.equal(res.messages.length, 1)
        assert.ok(res.messages[0].content[0].text.includes(item.proText), res.messages[0].content[0].text)
        assert.equal(runtime.autoChannelDeclined(session), false, `${item.reason} 巡检不触发拒发标记`)
      } finally {
        runtime.dispose()
      }
    }
  }
})

// ---------------------------------------------------------------------------
// P2-1：http-route 注释与回退/兼容判断不放宽
// ---------------------------------------------------------------------------

test('P2-1 rejectIfUntrusted 在 rc.5 无 requestRejection 时走回环/Origin 兜底，mock requestRejection 仍生效', () => {
  const req = { method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:61332' } }
  const ctxNoConn = { get: () => ({}) }
  assert.equal(rejectIfUntrusted(ctxNoConn, req), undefined)

  const ctxMockReject = {
    get: name => (name === 'connection' ? { requestRejection: () => ({ status: 401 }) } : undefined),
  }
  assert.equal(rejectIfUntrusted(ctxMockReject, req), 401, '向后兼容 requestRejection 且绝不放宽拒绝')

  const remoteReq = { method: 'POST', socket: { remoteAddress: '8.8.8.8' }, headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' } }
  assert.equal(rejectIfUntrusted(ctxNoConn, remoteReq), 403)

  const httpSrc = readFileSync(new URL('../src/http-route.js', import.meta.url), 'utf8')
  assert.ok(httpSrc.includes("auth: 'required'"))
  assert.ok(!httpSrc.includes('connection.admit('))
  const zhSec = readFileSync(new URL('../docs/SECURITY.zh.md', import.meta.url), 'utf8')
  assert.ok(zhSec.includes('0.3.0-rc.5') && zhSec.includes("auth: 'required'"))
})
