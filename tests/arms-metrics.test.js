import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { writeDiag } from '../src/diag.js'
import { buildAuditMessage, buildAuditStatusMessage } from '../src/audit.js'
import { buildProactiveFailureMessage, buildProactiveNoticeMessage } from '../src/proactive.js'
import { buildFinalReviewMessage, buildReviewFailureMessage } from '../src/final-review.js'
import { buildResult, renderResult } from '../src/result.js'
import { advisorOutcome, classifyFailure, classifyTurnEnd, parseDiagLines, summarize } from '../evaluation/arms-metrics.mjs'

function frame(sessionId, event) {
  return { method: 'session.event', params: { sessionId, event } }
}

test('advisorOutcome 识别散文 tool/result 为成功送达，并拆出契约丢弃与闸门拦截', () => {
  const sid = 's-tool'
  const notifications = [
    frame(sid, { type: 'tool/call', data: { name: 'consult_advisor', callId: 'c1' } }),
    frame(sid, {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c1' },
          content: [{ type: 'text', text: '[advisor — antigravity/gemini-4-neon · 12s]\n\n1. Check cache key.' }],
        },
      },
    }),
    frame(sid, { type: 'tool/call', data: { name: 'consult_advisor', callId: 'c2' } }),
    frame(sid, {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c2' },
          content: [{ type: 'text', text: JSON.stringify({ status: 'unavailable', reason: 'route_redispatched' }) }],
        },
      },
    }),
    frame(sid, { type: 'tool/call', data: { name: 'consult_advisor', callId: 'c3' } }),
    frame(sid, {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c3' },
          content: [{ type: 'text', text: JSON.stringify({ status: 'blocked_content', reason: 'conversation_contains_sensitive_content' }) }],
        },
      },
    }),
  ]
  const diag = [
    '2026-12-09T10:00:00Z usage {"route":"antigravity/gemini-4-neon","verdict":"issues_found","usage":{"inputTokens":100,"outputTokens":20,"totalTokens":120}}',
  ].join('\n')

  const out = advisorOutcome(notifications, sid, diag)
  assert.equal(out.initiated, 3)
  assert.equal(out.delivered, 1)
  assert.equal(out.contractDropped, 1)
  assert.equal(out.gateBlocked, 1)
  assert.equal(out.failed, 0)
  assert.equal(out.byChannel.tool.delivered, 1)
  assert.equal(out.usage.totalTokens, 120)
  assert.equal(out.verdict, 'issues_found')
})

test('advisorOutcome 在 proactive 与 finalReview 通道下正确统计（0 工具调用也不再恒为 0）', () => {
  const sid = 's-proactive'
  const notifications = [
    frame(sid, {
      type: 'user/message',
      data: {
        source: { kind: 'plugin:consult-advisor', form: 'notice' },
        content: [{ type: 'text', text: '[Advisor reviewed · proactive check (step 5, antigravity/gemini-4-neon)]\n\nCheck diamond.' }],
      },
    }),
    frame(sid, {
      type: 'user/message',
      data: {
        source: { kind: 'plugin:consult-advisor', form: 'notice' },
        content: [{ type: 'text', text: '<advisor-review>\n<advice>Fix cycle</advice>\n</advisor-review>' }],
      },
    }),
  ]
  const diag = [
    `2026-12-09T10:00:00Z proactive:start {"sessionId":"${sid}","step":5}`,
    `2026-12-09T10:00:01Z proactive:outcome {"sessionId":"${sid}","step":5,"outcome":"advice","usage":{"inputTokens":200,"outputTokens":50,"totalTokens":250}}`,
    `2026-12-09T10:01:00Z proactive:start {"sessionId":"${sid}","step":10}`,
    `2026-12-09T10:01:01Z proactive:outcome {"sessionId":"${sid}","step":10,"outcome":"no_concerns","usage":{"inputTokens":180,"outputTokens":10,"totalTokens":190}}`,
    `2026-12-09T10:02:00Z proactive:start {"sessionId":"${sid}","step":15}`,
    `2026-12-09T10:02:01Z proactive:failed {"sessionId":"${sid}","step":15,"status":"invalid_output","reason":"advisor_used_native_tool"}`,
    `2026-12-09T10:03:00Z final-review:start {"sessionId":"${sid}","turn":1}`,
    `2026-12-09T10:03:01Z final-review:outcome {"sessionId":"${sid}","turn":1,"outcome":"advice","usage":{"inputTokens":300,"outputTokens":40,"totalTokens":340}}`,
    `2026-12-09T10:04:00Z proactive:start {"sessionId":"other-session","step":5}`,
  ].join('\n')

  const out = advisorOutcome(notifications, sid, diag)
  assert.equal(out.byChannel.tool.initiated, 0)
  assert.equal(out.byChannel.proactive.initiated, 3)
  assert.equal(out.byChannel.proactive.delivered, 1)
  assert.equal(out.byChannel.proactive.noConcerns, 1)
  assert.equal(out.byChannel.proactive.contractDropped, 1)
  assert.equal(out.byChannel.finalReview.initiated, 1)
  assert.equal(out.byChannel.finalReview.delivered, 1)
  assert.equal(out.initiated, 4)
  assert.equal(out.delivered, 2)
  assert.equal(out.noConcerns, 1)
  assert.equal(out.contractDropped, 1)
  assert.equal(out.usage.totalTokens, 780)
})

test('classifyFailure 与 parseDiagLines 边界正确，且 summarize 涵盖四臂口径', () => {
  assert.equal(classifyFailure('unavailable', 'route_unobserved'), 'contractDropped')
  assert.equal(classifyFailure('invalid_output', 'advisor_emitted_tool_call'), 'contractDropped')
  assert.equal(classifyFailure('turn_limit', undefined), 'gateBlocked')
  assert.equal(classifyFailure('timeout', 'request_timeout'), 'failed')
  assert.equal(parseDiagLines('bad line\n2026-12-09T00:00:00Z tag {"ok":true}\n').length, 1)

  const summary = summarize([
    {
      task: 'T2',
      arm: 'flash-proactive',
      rep: 1,
      model: 'deepseek-v4.1-flash',
      durationMs: 12000,
      usage: { uncachedInputTokens: 1000, cacheReadTokens: 2000, outputTokens: 500, totalTokens: 3500, calls: 6 },
      costCny: 0.01,
      advisor: { initiated: 2, contractDropped: 0, gateBlocked: 0, failed: 0, delivered: 1, noConcerns: 1 },
      grade: { passed: true, truncated: false },
    },
  ])
  assert.equal(summary.verdict.passRate.flashProactive, 1)
  assert.equal(summary.verdict.advisorCalls.flashProactive, 2)
  assert.equal(summary.verdict.advisorBreakdown.flashProactive.delivered, 1)
  assert.equal(summary.verdict.advisorBreakdown.flashProactive.noConcerns, 1)
  assert.equal(summary.byTask.T2['flash-proactive'].advisor.noConcerns, 1)
})

test('writeDiag 同步落盘：紧接在调用之后立即读取文件即可读到 final-review:outcome', () => {
  const dir = mkdtempSync(join(tmpdir(), 'diag-sync-'))
  const file = join(dir, 'run.diag.log')
  const prevEnabled = process.env.CONSULT_ADVISOR_DIAG
  const prevFile = process.env.CONSULT_ADVISOR_DIAG_FILE
  process.env.CONSULT_ADVISOR_DIAG = '1'
  process.env.CONSULT_ADVISOR_DIAG_FILE = file
  try {
    const sid = 's-sync'
    void writeDiag('final-review:start', { sessionId: sid, turn: 1 })
    void writeDiag('final-review:outcome', {
      sessionId: sid,
      turn: 1,
      outcome: 'no_concerns',
      durationMs: 1200,
      usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
    })
    // 不 await、不 sleep，直接同步读盘（模拟 turn/end 后立刻采样）
    const diagText = readFileSync(file, 'utf8')
    const out = advisorOutcome([], sid, diagText)
    assert.equal(out.initiated, 1)
    assert.equal(out.noConcerns, 1)
    assert.equal(out.byChannel.finalReview.noConcerns, 1)
    assert.equal(out.usage.totalTokens, 120)
  } finally {
    if (prevEnabled === undefined) delete process.env.CONSULT_ADVISOR_DIAG
    else process.env.CONSULT_ADVISOR_DIAG = prevEnabled
    if (prevFile === undefined) delete process.env.CONSULT_ADVISOR_DIAG_FILE
    else process.env.CONSULT_ADVISOR_DIAG_FILE = prevFile
    rmSync(dir, { recursive: true, force: true })
  }
})

test('B8 真实构造器回放：renderResult 失败散文与终审/巡检失败 notice 均不得计入 delivered（仅失败时 delivered=0）', () => {
  const sid = 's-b8-failures'
  const notifications = [
    // agy_tool 外壳包住 consult_advisor，且返回 renderResult 渲染出的失败散文
    frame(sid, {
      type: 'tool/call',
      data: {
        name: 'agy_tool',
        callId: 'c-timeout',
        arguments: JSON.stringify({ tool: 'consult_advisor', input: { phase: 'solve' } }),
      },
    }),
    frame(sid, {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c-timeout' },
          content: renderResult({}, buildResult('timeout', {
            reason: 'request_timeout',
            failureKind: 'timeout',
            route: 'antigravity/gemini-4-neon',
          })),
        },
      },
    }),
    frame(sid, { type: 'tool/call', data: { name: 'consult_advisor', callId: 'c-phase' } }),
    frame(sid, {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c-phase' },
          content: renderResult({}, buildResult('not_applicable', {
            reason: 'invalid_phase',
            failureText: 'phase 必须是以下之一：plan, stuck, pivot, final, solve, decide。未发送给顾问，本轮没有给出意见。',
          })),
        },
      },
    }),
    frame(sid, { type: 'tool/call', data: { name: 'consult_advisor', callId: 'c-contract' } }),
    frame(sid, {
      type: 'tool/result',
      data: {
        message: {
          source: { callId: 'c-contract' },
          content: renderResult({}, buildResult('unavailable', {
            reason: 'route_redispatched',
            failureKind: 'provider_error',
          })),
        },
      },
    }),
    // 终审与巡检各自产出真实失败 notice
    frame(sid, {
      type: 'user/message',
      data: buildReviewFailureMessage({
        route: 'antigravity/gemini-4-neon',
        kind: 'timeout',
        text: '顾问超时未返回，本轮没有给出意见。',
      }),
    }),
    frame(sid, {
      type: 'user/message',
      data: buildProactiveFailureMessage({
        route: 'antigravity/gemini-4-neon',
        kind: 'rate_limit',
        text: '顾问触发限流，本轮巡检跳过。',
      }),
    }),
  ]
  const diag = [
    `2026-12-12T10:00:00Z proactive:start {"sessionId":"${sid}","step":10}`,
    `2026-12-12T10:00:01Z proactive:failed {"sessionId":"${sid}","step":10,"status":"unavailable","reason":"rate_limited","failureKind":"rate_limit"}`,
    `2026-12-12T10:01:00Z final-review:start {"sessionId":"${sid}","turn":1}`,
    `2026-12-12T10:01:01Z final-review:failed {"sessionId":"${sid}","turn":1,"status":"timeout","reason":"request_timeout","failureKind":"timeout"}`,
    `2026-12-12T10:01:02Z final-review:failure-notice-merged {"sessionId":"${sid}","kind":"timeout","count":2}`,
  ].join('\n')

  const out = advisorOutcome(notifications, sid, diag)
  assert.equal(out.delivered, 0, '仅失败时 delivered 必须严格为 0')
  assert.equal(out.byChannel.tool.initiated, 3)
  assert.equal(out.byChannel.tool.failed, 1)
  assert.equal(out.byChannel.tool.gateBlocked, 1)
  assert.equal(out.byChannel.tool.contractDropped, 1)
  assert.equal(out.byChannel.proactive.delivered, 0)
  assert.equal(out.byChannel.proactive.failed, 1)
  assert.equal(out.byChannel.proactive.failureNotices, 1)
  assert.equal(out.byChannel.finalReview.delivered, 0)
  assert.equal(out.byChannel.finalReview.failed, 1)
  assert.equal(out.byChannel.finalReview.failureNotices, 1)
  assert.equal(out.byChannel.finalReview.failureNoticesMerged, 1)
  assert.equal(out.failureNotices, 2)
  assert.equal(out.failureNoticesMerged, 1)
  assert.notEqual(out.status, 'ok')
})

test('B8 gated、partial、decisionId 去重、audit 隔离与分母守恒', () => {
  const sid = 's-b8-mixed'
  const frAdvice = buildFinalReviewMessage({
    advice: 'Fix error path.',
    route: 'antigravity/gemini-4-neon',
    decisionId: 'd-fr-1',
    outcome: 'partial',
  })
  const prAdvice = buildProactiveNoticeMessage({
    route: 'antigravity/gemini-4-neon',
    everySteps: 10,
    step: 10,
    advice: 'Check bounds.',
    verdict: 'advice',
    decisionId: 'd-pr-1',
  })
  const auditMsg = buildAuditMessage({
    advice: 'Audit risk item.',
    route: 'antigravity/gemini-4-neon',
    decisionId: 'd-au-1',
    unresolved: 1,
  })
  const notifications = [
    // 同一 decisionId 的 notice 事件重复出现两次，不应双计
    frame(sid, { type: 'user/message', data: frAdvice }),
    frame(sid, { type: 'user/message', data: frAdvice }),
    frame(sid, { type: 'user/message', data: prAdvice }),
    // audit 消息不能混进 finalReview.delivered
    frame(sid, { type: 'user/message', data: auditMsg }),
  ]
  const diag = [
    `2026-12-12T10:00:00Z proactive:start {"sessionId":"${sid}","step":10}`,
    `2026-12-12T10:00:01Z proactive:outcome {"sessionId":"${sid}","step":10,"outcome":"advice","usage":{"inputTokens":100,"outputTokens":20,"totalTokens":120}}`,
    `2026-12-12T10:00:10Z proactive:start {"sessionId":"${sid}","step":20}`,
    `2026-12-12T10:00:11Z proactive:outcome {"sessionId":"${sid}","step":20,"outcome":"gated","usage":{"inputTokens":90,"outputTokens":10,"totalTokens":100}}`,
    `2026-12-12T10:01:00Z final-review:start {"sessionId":"${sid}","turn":1}`,
    `2026-12-12T10:01:01Z final-review:outcome {"sessionId":"${sid}","turn":1,"outcome":"partial","usage":{"inputTokens":200,"outputTokens":30,"totalTokens":230}}`,
    `2026-12-12T10:02:00Z audit:start {"sessionId":"${sid}","turn":2}`,
    `2026-12-12T10:02:01Z audit:delivered {"sessionId":"${sid}","turn":2}`,
  ].join('\n')

  const out = advisorOutcome(notifications, sid, diag)
  assert.equal(out.byChannel.proactive.initiated, 2)
  assert.equal(out.byChannel.proactive.delivered, 1)
  assert.equal(out.byChannel.proactive.gated, 1)
  assert.equal(out.byChannel.proactive.unresolved, 0)
  assert.equal(out.byChannel.finalReview.initiated, 1)
  assert.equal(out.byChannel.finalReview.delivered, 1)
  assert.equal(out.byChannel.finalReview.partial, 1)
  assert.equal(out.byChannel.finalReview.unresolved, 0)
  assert.equal(out.byChannel.audit.initiated, 1)
  assert.equal(out.byChannel.audit.delivered, 1)
  assert.equal(out.byChannel.audit.unresolved, 0)
  assert.equal(out.gated, 1)
  assert.equal(out.partial, 1)
  assert.equal(out.delivered, 3)
  assert.equal(out.initiated, 4)
  assert.equal(out.unresolved, 0)
  assert.equal(out.unmatchedOutcomes, 0)
  assert.equal(out.conservationOk, true, '四通道全部满足 initiated === outcomeSum 真守恒')
  assert.equal(out.usage.totalTokens, 450)
  assert.equal(out.usageKnown, true)
})

test('summarize 核算缺价覆盖率、结束原因与双账本，移除跨模型 token 比盈亏线', () => {
  const summary = summarize([
    {
      task: 'T1',
      arm: 'flash-advisor',
      rep: 1,
      model: 'deepseek-v4.1-flash',
      turnEnded: false,
      endedReason: 'budget_timeout',
      durationMs: 180000,
      usage: { uncachedInputTokens: 1000, cacheReadTokens: 0, outputTokens: 200, totalTokens: 1200, calls: 2 },
      costCny: undefined,
      advisor: {
        initiated: 1,
        delivered: 1,
        partial: 0,
        noConcerns: 0,
        gated: 0,
        contractDropped: 0,
        gateBlocked: 0,
        failed: 0,
        usage: { totalTokens: 900 },
      },
      grade: { passed: false, truncated: true },
    },
    {
      task: 'T1',
      arm: 'strong',
      rep: 1,
      model: 'deepseek-v4-pro',
      turnEnded: true,
      endedReason: 'turn_end',
      durationMs: 45000,
      usage: { uncachedInputTokens: 500, cacheReadTokens: 0, outputTokens: 300, totalTokens: 800, calls: 1 },
      costCny: 0.02,
      advisor: { initiated: 0, delivered: 0, contractDropped: 0, gateBlocked: 0, failed: 0, noConcerns: 0, gated: 0 },
      grade: { passed: true, truncated: false },
    },
  ])

  assert.equal(summary.byTask.T1['flash-advisor'].costCny, null, '缺价不得被求和写成 0')
  assert.equal(summary.byTask.T1['flash-advisor'].missingPriceRuns, 1)
  assert.equal(summary.verdict.costCny.flashAdvisor, undefined)
  assert.equal(summary.verdict.priceCoverage.flashAdvisor.missing, 1)
  assert.equal(summary.verdict.priceCoverage.strong.priced, 1)
  assert.equal(summary.verdict.savingRateVsStrong, undefined, '缺价时不得算节省率')
  assert.equal(summary.verdict.advisorTokens.flashAdvisor, 900)
  assert.equal(summary.verdict.endedReasons.flashAdvisor.budget_timeout, 1)
  assert.equal(summary.verdict.endedReasons.strong.turn_end, 1)
  assert.equal(summary.verdict.ledgers.advisorQuota, 'absent', '双账本必须明示配额账缺席')
  assert.equal('breakevenMultiplierVsFlash' in summary.verdict, false, '不得再用跨模型 token 比当盈亏线')
})

test('P0-5 回归：真实 buildAuditStatusMessage 仅失败回放归属 audit 通道且 delivered=0', () => {
  const sid = 's-audit-only-fail'
  const failMsg = buildAuditStatusMessage({
    route: 'antigravity/gemini-4-neon',
    kind: 'timeout',
    text: 'the advisor call timed out.',
  })
  const notifications = [
    frame(sid, { type: 'user/message', data: failMsg }),
  ]
  const diag = [
    `2026-12-12T12:00:00Z audit:start {"sessionId":"${sid}","turn":1}`,
    `2026-12-12T12:00:10Z audit:finished {"sessionId":"${sid}","turn":1,"terminal":"timeout","reason":"timed out"}`,
  ].join('\n')

  const out = advisorOutcome(notifications, sid, diag)
  assert.equal(out.delivered, 0, '仅失败时 delivered 必须为 0')
  assert.equal(out.byChannel.audit.initiated, 1)
  assert.equal(out.byChannel.audit.failed, 1)
  assert.equal(out.byChannel.audit.failureNotices, 1, 'audit 失败行必须归属 audit 通道')
  assert.equal(out.byChannel.finalReview.failureNotices, 0, '不得误归到 finalReview 通道')
  assert.equal(out.conservationOk, true)
})

test('P0-5 回归：真守恒校验把差额放进 unresolved/unmatchedOutcomes，不再用 Math.max 垫平', () => {
  const sid = 's-unreconciled'
  const diag = [
    `2026-12-12T12:00:00Z proactive:start {"sessionId":"${sid}","step":10}`,
    // 故意缺少 proactive:outcome → unresolved=1
    `2026-12-12T12:01:00Z audit:delivered {"sessionId":"${sid}","turn":2}`,
    // 故意缺少 audit:start → unmatchedOutcomes=1（initiated 保持 0，不垫成 1）
  ].join('\n')
  const out = advisorOutcome([], sid, diag)
  assert.equal(out.byChannel.proactive.initiated, 1)
  assert.equal(out.byChannel.proactive.unresolved, 1)
  assert.equal(out.byChannel.audit.initiated, 0)
  assert.equal(out.byChannel.audit.unmatchedOutcomes, 1)
  assert.equal(out.unresolved, 1)
  assert.equal(out.unmatchedOutcomes, 1)
  assert.equal(out.conservationOk, false)
})

test('P0-5 回归：savingRateVsStrong 校验样本量 n、任务对齐与顾问成本，按均值比较', () => {
  const baseStrong = {
    task: 'T1', arm: 'strong', rep: 1, model: 'deepseek-v4-pro', turnEnded: true, endedReason: 'turn_end',
    durationMs: 10000, usage: { totalTokens: 1000, calls: 1 }, costCny: 0.10,
    advisor: { initiated: 0, delivered: 0 }, grade: { passed: true, truncated: false },
  }
  // 1) 样本量不等 → 不得给出误导性 savingRateVsStrong
  const unequal = summarize([
    { ...baseStrong },
    { ...baseStrong, rep: 2 },
    { ...baseStrong, arm: 'flash-advisor', costCny: 0.02, advisorCostCny: 0.01, advisor: { initiated: 1, delivered: 1 } },
  ])
  assert.equal(unequal.verdict.savingRateVsStrong, undefined)
  assert.equal(unequal.verdict.costComparisonStatus.advisorVsStrong, 'unequal_sample_size')

  // 2) 有顾问调用但缺顾问成本 → 不得把顾问成本当 0 算出虚假节省率
  const missingAdvCost = summarize([
    { ...baseStrong },
    { ...baseStrong, arm: 'flash-advisor', costCny: 0.02, advisor: { initiated: 1, delivered: 1 } },
  ])
  assert.equal(missingAdvCost.verdict.savingRateVsStrong, undefined)
  assert.equal(missingAdvCost.verdict.costComparisonStatus.advisorVsStrong, 'missing_main_or_advisor_cost')

  // 3) 样本对齐且均含顾问成本 → 按单次运行总成本均值计算：(0.02+0.03) vs 0.10 → 节省 50%
  const valid = summarize([
    { ...baseStrong },
    { ...baseStrong, arm: 'flash-advisor', costCny: 0.02, advisorCostCny: 0.03, advisor: { initiated: 1, delivered: 1 } },
  ])
  assert.ok(Math.abs(valid.verdict.savingRateVsStrong - 0.5) < 1e-9)
  assert.ok(Math.abs(valid.verdict.costRatioAdvisorVsStrong - 0.5) < 1e-9)
})

test('P0-5 回归：错误/中止结束不得判 PASS；旧记录缺结束原因标 unknown 而非 budget_timeout', () => {
  const sid = 's-end'
  assert.equal(classifyTurnEnd([
    frame(sid, { type: 'turn/end', data: { reason: 'error', error: 'upstream_500' } }),
  ], sid).endedNormally, false)
  assert.equal(classifyTurnEnd([
    frame(sid, { type: 'turn/end', data: { aborted: true } }),
  ], sid).endedReason, 'turn_aborted')
  assert.equal(classifyTurnEnd([
    frame(sid, { type: 'turn/end', data: { reason: 'max_steps' } }),
  ], sid).endedNormally, false)
  assert.equal(classifyTurnEnd([
    frame(sid, { type: 'turn/end', data: {} }),
  ], sid).endedNormally, true)

  const legacy = summarize([
    {
      task: 'T9', arm: 'flash', rep: 1, model: 'deepseek-v4.1-flash',
      // 旧记录缺 endedReason 且无 turnEnded / initError
      usage: { totalTokens: 500, calls: 1 }, costCny: 0.01,
      advisor: { initiated: 0, delivered: 0 }, grade: { passed: false, truncated: false },
    },
  ])
  assert.equal(legacy.rows[0].endedReason, 'unknown', '旧记录缺字段必须标 unknown，不得臆断为 budget_timeout')
  assert.equal(legacy.verdict.endedReasons.flash.unknown, 1)
  assert.equal(legacy.verdict.endedReasons.flash.budget_timeout, undefined)
})
