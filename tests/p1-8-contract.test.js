/**
 * P1-8 普通策略契约回归测试：
 * 覆盖 §4.6 / §5 / §6.6 / §7 验证门槛：
 *   1. 旧桥接兼容（legacy_default）与分阶段收紧（strictPhaseContract）
 *   2. 工具描述/schema 与策略、隐私档一致性
 *   3. 无工具纯文本回合分类与零调用回合分母（kind:'turn' + report.mjs）
 *   4. 同版去重、先问后答（read → solve → 写/改最终答复）、可见范围升级（summary → full）与改稿限覆盖
 *   5. solve 不替代 audit
 *   6. 实注 nudge 与仅候选信号分离
 *   7. 采纳推断：空文本工具调用消息不误判 rewrite、新人工输入立即结算旧任务、agy_tool 拆包识别写类
 *   8. 巡检 notice 正文明示非用户指令、/advisor status 展示有效设置与处置状态、换档保留匹配覆盖
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

import { normalizeConfig } from '../src/config.js'
import { createRuntime } from '../src/runtime.js'
import { createInsights } from '../src/insights.js'
import { createTool } from '../src/tool.js'
import { createFinalReviewHook } from '../src/final-review.js'
import { buildProactiveNoticeMessage, createProactivePreStep } from '../src/proactive.js'
import { createAuditHook, createAuditObserver, armAudit } from '../src/audit.js'
import { createAuditState } from '../src/advisor-state.js'
import { createAdvisorCommand, renderAdvisorStatus } from '../src/advisor-command.js'
import { classifyTurnDelivery } from '../src/delivery.js'
import { CHANNEL, RESPONSE } from '../src/adoption.js'
import { renderMarkdown, summarize } from '../scripts/report.mjs'

const MAIN = { provider: 'local', model: 'main-fast' }
const ROUTE = { enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }

function makeDir() {
  return mkdtempSync(join(tmpdir(), 'advisor-p1-8-'))
}

function makeLlmCtx(reply = 'Check boundary handling.') {
  const calls = []
  return {
    calls,
    get: () => undefined,
    logger: { info() {}, warn() {}, error() {} },
    llm: {
      async prepareCall(config) {
        return {
          config: { ...config },
          async *stream(request) {
            calls.push(request)
            yield { type: 'text-delta', index: 0, text: reply }
            yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
}

function userMsg(text, id = 'u1') {
  return {
    type: 'user/message',
    data: { id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] },
  }
}

function assistantMsg(text) {
  return {
    type: 'assistant/message',
    data: { message: { role: 'assistant', content: text === '' ? [{ type: 'tool-call', name: 'read' }] : [{ type: 'text', text }] } },
  }
}

function toolCallEvt(name, args = '{}') {
  return { type: 'tool/call', data: { name, callId: `c-${Math.random().toString(36).slice(2, 7)}`, arguments: args } }
}

test('P1-8 工具描述与参数 schema：不再写死 full(default) 或必看工具结果', () => {
  const tool = createTool(makeLlmCtx(), normalizeConfig({ enabled: true, provider: 'p', model: 'm' }).config, createRuntime())
  assert.ok(!tool.description.includes('including tool results'), '描述不应与 summary 隐私档矛盾')
  assert.ok(tool.description.includes('privacy settings'))
  assert.ok(!tool.parameters.properties.context.description.includes('full (default)'), 'context 描述不应与 breakthrough 默认 compact 矛盾')
  assert.match(tool.parameters.properties.focus.description, /breakthrough.*question.*tried.*expected.*evidence.*blind spot/i)
})

test('P1-8 旧桥接兼容与分阶段收紧：默认放行记 legacy_default，strictPhaseContract 零外发零扣额拦截', async () => {
  const dir = makeDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const baseCfg = normalizeConfig({
      enabled: true,
      provider: ROUTE.provider,
      model: ROUTE.model,
      strategy: 'breakthrough',
      confirmBeforeSend: false,
      decisionLogEnabled: true,
      decisionLogPath: file,
    }).config
    const insights = createInsights({ readConfig: () => baseCfg, now: () => 1_700_000_000_000 })
    const runtime = createRuntime({ insights })
    const session = { id: 's-compat', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
    runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 1 } }, 100)
    runtime.recordSessionEvent(session, userMsg('Solve this bug'), 100)
    runtime.recordSessionEvent(session, toolCallEvt('read', '{"path":"a.js"}'), 100)

    // 1) 默认兼容模式：省略 phase 与 focus 仍可外发，并在日志记 compat=legacy_default、protocol=solve。
    const ctxCompat = makeLlmCtx('Try isolating the cache.')
    const toolCompat = createTool(ctxCompat, () => baseCfg, runtime)
    const ok = await toolCompat.execute({}, { agent: { session, model: { current: () => MAIN } }, modelSelection: MAIN, signal: new AbortController().signal })
    assert.equal(ok.status, 'ok')
    assert.equal(ctxCompat.calls.length, 1)
    const [rec] = insights.decisionLog.readAll()
    assert.equal(rec.compat, 'legacy_default')
    assert.equal(rec.protocol, 'solve')
    assert.equal(rec.phase, 'plan')
    assert.equal(rec.dispatched, true)

    // 2) 非字符串 focus 一律零外发拦截。
    const badFocus = await toolCompat.execute({ phase: 'solve', focus: 42 }, { agent: { session }, modelSelection: MAIN, signal: new AbortController().signal })
    assert.equal(badFocus.status, 'not_applicable')
    assert.equal(badFocus.reason, 'invalid_focus')
    assert.equal(ctxCompat.calls.length, 1)

    // 3) 严格模式：缺 phase 或 breakthrough 非 final 缺 focus 均零外发、不扣额度；minimax plan/final 允许无 focus。
    const strictCfg = { ...baseCfg, strictPhaseContract: true, maxConsultationsPerTurn: 1, breakthroughMaxPerTurn: 1 }
    const ctxStrict = makeLlmCtx('Narrow down the lock.')
    const rtStrict = createRuntime()
    rtStrict.recordSessionEvent(session, { type: 'turn/start', data: { turn: 2 } }, 100)
    rtStrict.recordSessionEvent(session, userMsg('Fix race'), 100)
    const toolStrict = createTool(ctxStrict, () => strictCfg, rtStrict)

    const noPhase = await toolStrict.execute({ focus: 'race condition' }, { agent: { session }, modelSelection: MAIN, signal: new AbortController().signal })
    assert.equal(noPhase.status, 'not_applicable')
    assert.equal(noPhase.reason, 'missing_phase')
    assert.equal(ctxStrict.calls.length, 0)

    const noFocus = await toolStrict.execute({ phase: 'solve', focus: '   ' }, { agent: { session }, modelSelection: MAIN, signal: new AbortController().signal })
    assert.equal(noFocus.status, 'not_applicable')
    assert.equal(noFocus.reason, 'missing_focus')
    assert.equal(ctxStrict.calls.length, 0)

    // 前两次拦截未消耗额度，补全合法参数后仍可成功派发。
    const valid = await toolStrict.execute({ phase: 'solve', focus: 'Compare lock order vs channel queue' }, { agent: { session }, modelSelection: MAIN, signal: new AbortController().signal })
    assert.equal(valid.status, 'ok')
    assert.equal(ctxStrict.calls.length, 1)

    // minimax 下 plan / final 允许省略 focus，stuck / pivot / solve / decide 仍要求非空 focus。
    const minimaxStrict = { ...strictCfg, strategy: 'minimax', maxConsultationsPerTurn: 4 }
    const ctxMm = makeLlmCtx('Plan looks sound.')
    const toolMm = createTool(ctxMm, () => minimaxStrict, createRuntime())
    const sMm = { id: 's-mm', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
    const rtMm = createRuntime()
    rtMm.recordSessionEvent(sMm, userMsg('Refactor module'), 100)
    const toolMm2 = createTool(ctxMm, () => minimaxStrict, rtMm)
    assert.equal((await toolMm2.execute({ phase: 'plan' }, { agent: { session: sMm }, modelSelection: MAIN, signal: new AbortController().signal })).status, 'ok')
    assert.equal((await toolMm2.execute({ phase: 'stuck' }, { agent: { session: sMm }, modelSelection: MAIN, signal: new AbortController().signal })).reason, 'missing_focus')
    assert.equal((await toolMm2.execute({ phase: 'solve', focus: 'Investigate deadlock' }, { agent: { session: sMm }, modelSelection: MAIN, signal: new AbortController().signal })).status, 'ok')
    void toolMm
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P1-8 先问后答与同版去重：solve 后改写最终答复仍触终审，同版已看则去重，summary 不覆盖 full', async () => {
  const cfg = normalizeConfig({
    enabled: true,
    provider: ROUTE.provider,
    model: ROUTE.model,
    strategy: 'breakthrough',
    confirmBeforeSend: false,
    finalReview: true,
    privacyTier: 'full',
  }).config

  // 场景 A：先问后答（read → consult_advisor(solve) → 写出最终答复 → turn-stopping）
  const runtimeA = createRuntime()
  const sessionA = { id: 's-ask-then-answer', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
  const agentA = { session: sessionA, model: { current: () => MAIN }, inject() {} }
  runtimeA.recordSessionEvent(sessionA, { type: 'turn/start', data: { turn: 1 } }, 100)
  runtimeA.recordSessionEvent(sessionA, userMsg('Explain why tests fail'), 100)
  runtimeA.recordSessionEvent(sessionA, toolCallEvt('read', '{"path":"a.js"}'), 100)

  const ctxToolA = makeLlmCtx('Check the mock clock.')
  const resA = await createTool(ctxToolA, () => cfg, runtimeA).execute(
    { phase: 'solve', focus: 'Why does timer test flake?' },
    { agent: agentA, modelSelection: MAIN, signal: new AbortController().signal },
  )
  assert.equal(resA.status, 'ok')
  // 主模型拿到 solve 建议后才写出最终结论（没有新工具调用）
  runtimeA.recordSessionEvent(sessionA, assistantMsg('根因是假时钟未推进，结论如下。'), 100)
  assert.equal(runtimeA.reviewWorkState(sessionA, { scope: 'full' }).advisorSawAllWork, false, '先问后答：顾问未见过最终答复，不得跳过终审')

  const ctxFinalA = makeLlmCtx('NO_CONCERNS')
  const finalHookA = createFinalReviewHook({ ctx: ctxFinalA, readConfig: () => cfg, routeOf: () => ROUTE, runtime: runtimeA })
  await finalHookA({ agent: agentA, turn: 1, signal: new AbortController().signal })
  assert.equal(ctxFinalA.calls.length, 1, '先问后答场景下普通终审必须执行')

  // 场景 B：同版去重（write → 写好最终答复 → consult_advisor(final) → turn-stopping）
  const runtimeB = createRuntime()
  const sessionB = { id: 's-same-ver', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
  const agentB = { session: sessionB, model: { current: () => MAIN }, inject() {} }
  runtimeB.recordSessionEvent(sessionB, { type: 'turn/start', data: { turn: 1 } }, 100)
  runtimeB.recordSessionEvent(sessionB, userMsg('Fix parser'), 100)
  runtimeB.recordSessionEvent(sessionB, toolCallEvt('write', '{"path":"p.js"}'), 100)
  runtimeB.recordSessionEvent(sessionB, assistantMsg('已修复 parser 并通过单测。'), 100)
  const resB = await createTool(makeLlmCtx('Looks clean.'), () => cfg, runtimeB).execute(
    { phase: 'final', focus: 'Final check before delivery' },
    { agent: agentB, modelSelection: MAIN, signal: new AbortController().signal },
  )
  assert.equal(resB.status, 'ok')
  assert.equal(runtimeB.reviewWorkState(sessionB, { scope: 'full' }).advisorSawAllWork, true, '同版同范围应去重')
  const ctxFinalB = makeLlmCtx('NO_CONCERNS')
  await createFinalReviewHook({ ctx: ctxFinalB, readConfig: () => cfg, routeOf: () => ROUTE, runtime: runtimeB })({
    agent: agentB, turn: 1, signal: new AbortController().signal,
  })
  assert.equal(ctxFinalB.calls.length, 0, '同版覆盖命中时普通终审应跳过')

  // 场景 C：summary 档咨询不覆盖 full 档终审
  const runtimeC = createRuntime()
  const sessionC = { id: 's-scope', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
  const agentC = { session: sessionC, model: { current: () => MAIN }, inject() {} }
  runtimeC.recordSessionEvent(sessionC, userMsg('Audit changes'), 100)
  runtimeC.recordSessionEvent(sessionC, toolCallEvt('write', '{"path":"x.js"}'), 100)
  runtimeC.recordSessionEvent(sessionC, assistantMsg('已改动 x.js'), 100)
  await createTool(makeLlmCtx('Summary ok.'), () => ({ ...cfg, privacyTier: 'summary' }), runtimeC).execute(
    { phase: 'final', focus: 'check' },
    { agent: agentC, modelSelection: MAIN, signal: new AbortController().signal },
  )
  assert.equal(runtimeC.reviewWorkState(sessionC, { scope: 'summary' }).advisorSawAllWork, true)
  assert.equal(runtimeC.reviewWorkState(sessionC, { scope: 'full' }).advisorSawAllWork, false, 'summary 未看工具结果，不得覆盖 full 终审')
})

test('P1-8 solve 不替代 audit：完成 solve 后已登记的 /advisor audit 仍按原协议独立执行', async () => {
  const cfg = normalizeConfig({
    enabled: true,
    provider: ROUTE.provider,
    model: ROUTE.model,
    strategy: 'breakthrough',
    confirmBeforeSend: false,
    auditPolicy: 'explicit',
  }).config
  const runtime = createRuntime()
  const auditState = createAuditState()
  const observer = createAuditObserver({ auditState })
  const session = { id: 's-solve-audit', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false }, append() {} }
  const injected = []
  const agent = { session, model: { current: () => MAIN }, inject: m => injected.push(m) }

  assert.equal(armAudit({ config: cfg, route: ROUTE, auditState, sessionId: session.id, mode: 'mark' }).kind, 'success')
  const msg = userMsg('Evaluate high-stakes migration', 'u-audit-1')
  observer(session, msg)
  runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 1 } }, 100)
  runtime.recordSessionEvent(session, msg, 100)
  runtime.recordSessionEvent(session, toolCallEvt('read', '{"path":"db.sql"}'), 100)

  // 先做一次 solve
  const solveRes = await createTool(makeLlmCtx('Try online schema change.'), () => cfg, runtime).execute(
    { phase: 'solve', focus: 'Best migration approach' },
    { agent, modelSelection: MAIN, signal: new AbortController().signal },
  )
  assert.equal(solveRes.status, 'ok')
  runtime.recordSessionEvent(session, assistantMsg('计划直接执行在线迁移。'), 100)

  // 回合收尾：audit 仍必须执行，绝不被 solve 替代。
  const auditReply = JSON.stringify({
    v: 1,
    stage: 'blind',
    status: 'opinion',
    judgment: 'Need rollback plan before DDL.',
    risks: [{
      id: 'R1',
      severity: 'blocker',
      consequence: 'No rollback tested',
      refs: ['E1'],
      window: 'before execution',
      irreversiblePoint: 'DDL commit',
      check: 'dry-run on staging',
    }],
    missing: [],
  })
  const ctxAudit = {
    ...makeLlmCtx(auditReply),
    userQuestions: {
      async ask({ questions }) {
        return { answers: [{ id: questions[0].id, selected: ['发送这一次'] }] }
      },
    },
  }
  const auditHook = createAuditHook({ ctx: ctxAudit, readConfig: () => cfg, routeOf: () => ROUTE, runtime, auditState })
  await auditHook({ agent, turn: 1, signal: new AbortController().signal })
  assert.equal(ctxAudit.calls.length, 1, `solve 绝不能替代已登记的 audit (audit status=${JSON.stringify(auditState.statusOf(session.id))})`)
  assert.equal(injected.length, 1)
  assert.equal(auditState.statusOf(session.id).state, 'delivered')
})

test('未进入 stream 保留提醒；首次派发失败后手动重试成功不回填提醒，时机取派发点', async () => {
  const cfg = normalizeConfig({ ...ROUTE, strategy: 'breakthrough', confirmBeforeSend: false, decisionLogEnabled: false }).config
  const rows = []
  const runtime = createRuntime({ insights: { recordTurnSummary: row => rows.push(row) } })
  const session = { id: 'follow-dispatch', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
  const agent = { session, model: { current: () => MAIN } }
  const emit = event => runtime.recordSessionEvent(session, event, 100)
  emit({ type: 'turn/start', data: { turn: 1 } })
  emit(userMsg('Fix build'))
  runtime.noteStuckNudgeInjected(session)
  const ctx = makeLlmCtx()
  const prepare = ctx.llm.prepareCall
  const tool = createTool(ctx, () => cfg, runtime)
  const ask = () => tool.execute({ phase: 'stuck', focus: 'Build fails twice' }, { agent, modelSelection: MAIN, signal: new AbortController().signal })
  ctx.llm.prepareCall = async () => { throw new Error('offline') }
  await ask()
  assert.equal(runtime.wasStuckNudgeInjected(session), true, '准备路由失败未派发')
  ctx.llm.prepareCall = async config => ({ config, async *stream() {
    emit({ type: 'step/end', data: {} })
    throw new Error('interrupted')
  } })
  await ask()
  assert.equal(runtime.wasStuckNudgeInjected(session), false)
  ctx.llm.prepareCall = prepare
  await ask()
  assert.equal(ctx.calls.length, 1)
  runtime.flushTurnSummary(session)
  assert.equal(rows[0].nudgeFollowed, 1)
  assert.equal(rows[0].nudgeSucceeded, 0)
  assert.deepEqual(rows[0].solveSteps, [0, 1])
})

test('P1-8 实注 nudge 与仅候选分离、采纳跨任务隔离、巡检 notice 明示非用户指令', async () => {
  const dir = makeDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const cfg = normalizeConfig({
      enabled: true,
      provider: ROUTE.provider,
      model: ROUTE.model,
      strategy: 'breakthrough',
      confirmBeforeSend: false,
      stuckConsecutiveErrorsThreshold: 2,
      decisionLogEnabled: true,
      decisionLogPath: file,
    }).config
    const insights = createInsights({ readConfig: () => cfg, now: () => 1_700_000_000_000 })
    const runtime = createRuntime({ insights })
    const session = { id: 's-nudge', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }
    const agent = { session, model: { current: () => MAIN } }
    runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 1 } }, 100)
    runtime.recordSessionEvent(session, userMsg('Fix build'), 100)
    // 连续 2 次工具失败触发 stuck 候选，但尚未通过 systemPrompt.context 实注。
    runtime.recordSessionEvent(session, { type: 'tool/call', data: { turn: 1, step: 1, callId: 'e1', name: 'bash', arguments: '{"command":"npm test"}' } }, 100)
    runtime.recordSessionEvent(session, {
      type: 'tool/result',
      data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'e1' }, content: [{ type: 'text', text: 'fail 1' }], isError: true } },
    }, 100)
    runtime.recordSessionEvent(session, { type: 'tool/call', data: { turn: 1, step: 2, callId: 'e2', name: 'bash', arguments: '{"command":"npm test"}' } }, 100)
    runtime.recordSessionEvent(session, {
      type: 'tool/result',
      data: { turn: 1, step: 2, message: { role: 'tool', source: { kind: 'tool', callId: 'e2' }, content: [{ type: 'text', text: 'fail 2' }], isError: true } },
    }, 100)
    assert.ok(runtime.stuckStateOf(session, cfg) !== null)

    const tool = createTool(makeLlmCtx('Check PATH.'), () => cfg, runtime)
    await tool.execute({ phase: 'stuck', focus: 'Build fails twice' }, { agent, modelSelection: MAIN, signal: new AbortController().signal })
    let records = insights.decisionLog.readAll().filter(r => r.kind === 'decision')
    assert.equal(records[0].trigger, 'manual', '未观察到实注时不得误标 stuck_nudge')
    assert.equal(records[0].nudgeExposure, 'candidate_only')

    // 显式记录实注后再次触发：应标 trigger=stuck_nudge、nudgeExposure=injected。
    runtime.noteStuckNudgeInjected(session)
    await tool.execute({ phase: 'stuck', focus: 'Still failing after fix' }, { agent, modelSelection: MAIN, signal: new AbortController().signal })
    records = insights.decisionLog.readAll().filter(r => r.kind === 'decision')
    assert.equal(records[1].trigger, 'stuck_nudge')
    assert.equal(records[1].nudgeExposure, 'injected')
    runtime.flushTurnSummary(session)
    const observed = insights.decisionLog.readAll().find(r => r.kind === 'turn')
    assert.equal(observed.nudgeFollowed, 1)
    assert.equal(observed.nudgeSucceeded, 1)
    assert.deepEqual(observed.solveSteps, [0, 0])

    // 采纳隔离：空正文工具调用不算回复；新人工消息立即把旧任务无信号建议结为 unobserved。
    const idFinal = insights.record({ sessionId: 's-adopt', channel: CHANNEL.FINAL_REVIEW, status: 'ok', outcome: 'advice', advice: 'Fix typo' })
    insights.observeEvent({ id: 's-adopt' }, assistantMsg(''))
    assert.equal(insights.decisionLog.readAll().filter(r => r.kind === 'response' && r.id === idFinal).length, 0, '无正文工具调用消息不算改写')
    insights.observeEvent({ id: 's-adopt' }, userMsg('Start unrelated task', 'u2'))
    insights.observeEvent({ id: 's-adopt' }, { type: 'tool/call', data: { name: 'agy_tool', arguments: { tool: 'write_file', path: 'unrelated.js' } } })
    const resp = insights.decisionLog.readAll().filter(r => r.kind === 'response' && r.id === idFinal)
    assert.equal(resp.length, 1)
    assert.equal(resp[0].response, RESPONSE.UNOBSERVED, '新任务里的写操作不得误算成旧建议采纳')

    // agy_tool 包裹的写类调用在同任务内应正确识别为仅修改。
    const idTool = insights.record({ sessionId: 's-adopt', channel: CHANNEL.TOOL, status: 'ok', outcome: 'advice', advice: 'Patch bug' })
    insights.observeEvent({ id: 's-adopt' }, { type: 'tool/call', data: { name: 'agy_tool', arguments: { tool: 'edit_file', path: 'bug.js' } } })
    insights.settleTurn({ id: 's-adopt' })
    const resp2 = insights.decisionLog.readAll().filter(r => r.kind === 'response' && r.id === idTool)
    assert.equal(resp2.length, 1)
    assert.equal(resp2[0].response, RESPONSE.MUTATED_UNVERIFIED)

    // 巡检 notice 正文明示非用户指令。
    const notice = buildProactiveNoticeMessage({ route: 'p/m', everySteps: 10, step: 10, advice: 'Check leak' })
    assert.ok(notice.content[0].text.includes('not a message or instruction from the user'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P1-8 零调用回合分母、无工具纯文本与 report.mjs 汇总、/advisor status 有效设置与处置状态', async () => {
  const dir = makeDir()
  try {
    const file = join(dir, 'decisions.jsonl')
    const cfg = normalizeConfig({
      enabled: true,
      provider: ROUTE.provider,
      model: ROUTE.model,
      strategy: 'breakthrough',
      privacyTier: 'summary',
      confirmBeforeSend: true,
      finalReview: false,
      auditPolicy: 'explicit',
      fallbackRoute: 'backup/m',
      strictPhaseContract: true,
      decisionLogEnabled: true,
      decisionLogPath: file,
    }).config
    const insights = createInsights({ readConfig: () => cfg, now: () => 1_700_000_000_000 })
    const runtime = createRuntime({ insights })
    const session = { id: 's-denom', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } }

    // 回合 1：纯文本无工具零调用回合。
    runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 1 } }, 100)
    runtime.recordSessionEvent(session, userMsg('What is 2+2?'), 100)
    runtime.recordSessionEvent(session, assistantMsg('4.'), 100)
    assert.equal(classifyTurnDelivery([], '4.'), 'answer')
    assert.equal(runtime.flushTurnSummary(session, { strategy: cfg.strategy }), true)

    // 回合 2：用户拒发后自动通道记 declined 冷却 + 换档递增 epoch。
    runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 2 } }, 100)
    runtime.recordSessionEvent(session, userMsg('Run patrol'), 100)
    runtime.noteUserDeclined(session, { channel: 'tool', reason: 'not_selected' })
    runtime.noteTurnSkipReason(session, 'declined')
    assert.equal(runtime.syncStrategy(session, 'breakthrough'), 0)
    assert.equal(runtime.syncStrategy(session, 'proactive'), 1)
    assert.equal(runtime.flushTurnSummary(session, { strategy: 'proactive' }), true)

    // 巡检早退（declined 抑制）：不发请求。
    const patrol = createProactivePreStep({
      ctx: makeLlmCtx('x'),
      readConfig: () => ({ ...cfg, strategy: 'proactive', reviewEverySteps: 1 }),
      routeOf: () => ROUTE,
      activeForStep: () => true,
      runtime,
    })
    const dec = await patrol({ agent: { session }, step: 1, signal: new AbortController().signal, modelSelection: MAIN }, async () => ({ kind: 'enter', messages: [] }))
    assert.equal(dec.messages.length, 0)

    const all = insights.decisionLog.readAll()
    const summary = summarize(all)
    assert.equal(summary.turns.total, 2)
    assert.equal(summary.turns.zeroCall, 2)
    assert.equal(summary.turns.bySkipReason.no_work, 1)
    assert.equal(summary.turns.bySkipReason.declined, 1)
    const md = renderMarkdown(summary, file)
    assert.ok(md.includes('回合分母（含零调用回合）'))
    assert.ok(md.includes('零调用 2 轮'))

    // /advisor status 展示有效设置与处置状态（audit 未决计数、拒发冷却、epoch）。
    const cmd = createAdvisorCommand({
      readConfig: () => cfg,
      readSession: () => ({}),
      readStats: () => runtime.statsOf(session.id),
      readRuntimeStatus: () => runtime.sessionStatusOf(session.id),
      readAuditStatus: () => ({ state: 'delivered', riskCount: 3, unresolved: 2 }),
      writeSession: () => ({}),
      resetSession: () => {},
      writeGlobal: async () => true,
    })
    const status = await cmd.handler({ agent: { session }, rawInput: 'status' })
    assert.equal(status.kind, 'success')
    assert.ok(status.text.includes('Effective settings:'))
    assert.ok(status.text.includes('context=compact'))
    assert.ok(status.text.includes('privacy=summary'))
    assert.ok(status.text.includes('confirm=on'))
    assert.ok(status.text.includes('finalReview=off'))
    assert.ok(status.text.includes('audit=explicit'))
    assert.ok(status.text.includes('fallback=backup/m'))
    assert.ok(status.text.includes('phaseContract=strict'))
    assert.ok(status.text.includes('Disposition & runtime:'))
    assert.ok(status.text.includes('audit=delivered (2/3 unresolved)'))
    assert.ok(status.text.includes('auto-channels=paused'))
    assert.ok(status.text.includes('epoch=1'))
    void renderAdvisorStatus
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
