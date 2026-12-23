/**
 * 第八步（O2 / O3 / O4）回归与守卫测试：
 * - O2：P0-05A.1 预算优先保真（预算充足时 compact/economy 不抢跑压缩，超预算才压缩）；
 * - O3：/advisor status 丢弃/拦截/静默分桶 + unreported 分母 + cacheRead/cacheWrite（纯内存态，不扩落盘）；
 * - O4：reasoningEffort 发包前能力门禁 + status 生效态展示（默认留空走适配器默认）。
 */
import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import test from 'node:test'

import { requestAdvisor } from '../src/advisor-client.js'
import { createAdvisorCommand, renderAdvisorStatus } from '../src/advisor-command.js'
import { resolveEffectiveReasoningEffort, resolveRouteCapacity } from '../src/context-budget.js'
import { prepareAdvisorOutbound } from '../src/outbound.js'
import { createRuntime } from '../src/runtime.js'

test('O2 守卫：prepareAdvisorOutbound 在 breakthrough/compact 预算充足时保真，超预算才压缩', () => {
  const keyMid = 'CRITICAL_MIDDLE_LINE_O2_GUARD'
  const keyTail = 'CRITICAL_TAIL_LINE_O2_GUARD'
  const longRead = `TOP\n${'x'.repeat(3000)}\n${keyMid}\n${'y'.repeat(3000)}\n${keyTail}`
  const messages = [
    { role: 'user', human: true, content: '请检查早期日志里的关键行。' },
    { role: 'tool', name: 'read', args: '{"path":"trace.log"}', content: longRead },
    { role: 'tool', name: 'read', args: '{"path":"r1.log"}', content: 'recent-1' },
    { role: 'tool', name: 'read', args: '{"path":"r2.log"}', content: 'recent-2' },
    { role: 'assistant', content: '未发现异常。' },
  ]
  const intact = prepareAdvisorOutbound(messages, {
    channel: 'tool',
    phase: 'solve',
    advisorMode: 'breakthrough',
    contextMode: 'compact',
    contextStrategy: 'smart',
    maxConversationBytes: 120_000,
    maxOutputTokens: 4096,
    redactBeforeSend: false,
  })
  assert.equal(intact.compactedMessages, 0)
  assert.equal(intact.payloadTruncated, false)
  assert.equal(intact.coverage.status, 'complete')
  assert.ok(intact.payloadText.includes(keyMid))
  assert.ok(intact.payloadText.includes(keyTail))

  const overBudget = prepareAdvisorOutbound(messages, {
    channel: 'tool',
    phase: 'solve',
    advisorMode: 'breakthrough',
    contextMode: 'compact',
    contextStrategy: 'smart',
    maxConversationBytes: 3_000,
    maxConversationBytesExplicit: true,
    maxOutputTokens: 4096,
    redactBeforeSend: false,
  })
  assert.equal(overBudget.compactedMessages, 1)
  assert.equal(overBudget.coverage.status, 'compacted')
  assert.ok(!overBudget.payloadText.includes(keyTail))
})

test('O3 守卫：合成全分桶计数、unreported 分母、cacheRead/cacheWrite 及纯内存态零落盘校验', () => {
  let clock = Date.parse('2026-12-19T00:00:00.000Z')
  const runtime = createRuntime({ now: () => (clock += 1000) })
  const sid = 'sess-o3-synthetic'

  // 1) 已派发且有缓存用量：delivered (×2)
  runtime.recordAdvisorCall(sid, {
    status: 'ok',
    route: 'anthropic/claude-opus',
    durationMs: 1200,
    usage: { inputTokens: 1000, outputTokens: 300, cacheReadTokens: 4500, cacheWriteTokens: 800 },
    dispatched: true,
  })
  runtime.recordAdvisorCall(sid, {
    status: 'ok',
    route: 'anthropic/claude-opus',
    durationMs: 800,
    usage: { inputTokens: 500, outputTokens: 200, cacheReadTokens: 1500, cacheWriteTokens: 0 },
    dispatched: true,
  })
  // 2) 已派发但宿主未报用量：no_concerns (×1) + gated (×1) + truncated (×1)
  runtime.recordAdvisorCall(sid, {
    status: 'ok',
    finalReview: true,
    finalOutcome: 'no_concerns',
    route: 'anthropic/claude-opus',
    durationMs: 600,
    dispatched: true,
  })
  runtime.recordAdvisorCall(sid, {
    status: 'ok',
    proactive: true,
    finalOutcome: 'gated',
    severity: { gated: true },
    route: 'anthropic/claude-opus',
    durationMs: 500,
    dispatched: true,
  })
  runtime.recordAdvisorCall(sid, {
    status: 'ok',
    outputTruncation: { reason: 'max_tokens' },
    partialReasons: ['output_truncated'],
    route: 'anthropic/claude-opus',
    durationMs: 900,
    usage: { inputTokens: 400, outputTokens: 100 },
    dispatched: true,
  })
  // 3) 已派发失败类：empty_or_unparsable (×1), auth_or_quota (×1), transient_or_failed (×1)
  runtime.recordAdvisorCall(sid, {
    status: 'empty',
    reason: 'empty_response',
    failureKind: 'empty_response',
    route: 'anthropic/claude-opus',
    durationMs: 300,
    dispatched: true,
  })
  runtime.recordAdvisorCall(sid, {
    status: 'unavailable',
    reason: 'rate_limit',
    failureKind: 'rate_limit',
    route: 'anthropic/claude-opus',
    durationMs: 200,
    dispatched: true,
  })
  runtime.recordAdvisorCall(sid, {
    status: 'timeout',
    reason: 'phase_timeout',
    route: 'anthropic/claude-opus',
    durationMs: 5000,
    dispatched: true,
  })
  // 4) 未派发拦截类（不计入 totalCalls / okCalls / failedCalls / usageUnknownCalls）：
  runtime.recordAdvisorCall(sid, { status: 'not_confirmed', reason: 'user_declined', dispatched: false })
  runtime.recordAdvisorCall(sid, { status: 'blocked_content', reason: 'conversation_contains_sensitive_content', dispatched: false })
  runtime.recordAdvisorCall(sid, { status: 'not_applicable', reason: 'focus_too_long', dispatched: false })
  runtime.recordAdvisorCall(sid, { status: 'turn_limit', reason: 'budget_exceeded', dispatched: false })
  // 5) physicalOnly 重试尝试不得重复计入逻辑分桶
  runtime.recordAdvisorCall(sid, { status: 'unavailable', reason: 'rate_limit', dispatched: true, physicalOnly: true })

  const stats = runtime.statsOf(sid)
  // 8 次逻辑已派发 + 1 次 physicalOnly = 9 次物理 totalCalls；逻辑 5 ok / 3 failed；6 次未报用量（3 ok/empty/rate/timeout + 1 physicalOnly）
  assert.equal(stats.totalCalls, 9)
  assert.equal(stats.okCalls, 5)
  assert.equal(stats.failedCalls, 3)
  assert.equal(stats.inputTokens, 1900)
  assert.equal(stats.outputTokens, 600)
  assert.equal(stats.cacheReadTokens, 6000)
  assert.equal(stats.cacheWriteTokens, 800)
  assert.equal(stats.usageUnknownCalls, 6)

  assert.equal(stats.buckets.delivered.count, 2)
  assert.equal(stats.buckets.no_concerns.count, 1)
  assert.equal(stats.buckets.gated.count, 1)
  assert.equal(stats.buckets.truncated.count, 1)
  assert.equal(stats.buckets.empty_or_unparsable.count, 1)
  assert.equal(stats.buckets.auth_or_quota.count, 1)
  assert.equal(stats.buckets.transient_or_failed.count, 1)
  assert.equal(stats.buckets.not_confirmed.count, 1)
  assert.equal(stats.buckets.blocked_content.count, 1)
  assert.equal(stats.buckets.focus_too_long.count, 1)
  assert.equal(stats.buckets.budget_or_limit.count, 1)

  const text = renderAdvisorStatus({
    enabled: true,
    provider: 'anthropic',
    model: 'claude-opus',
    strategy: 'breakthrough',
    finalReview: true,
    stats,
  })
  assert.match(text, /tokens: 1900 in \/ 600 out, cache 6000 read \/ 800 write \(3\/9 calls reported, 6 unreported\)/)
  assert.match(text, /Outcomes & drops:/)
  assert.match(text, /delivered 2/)
  assert.match(text, /no_concerns 1/)
  assert.match(text, /gated 1/)
  assert.match(text, /truncated 1/)
  assert.match(text, /empty_or_unparsable 1/)
  assert.match(text, /auth_or_quota 1/)
  assert.match(text, /not_confirmed 1/)
  assert.match(text, /blocked_content 1/)
  assert.match(text, /focus_too_long 1/)
  assert.match(text, /budget_or_limit 1/)

  // 即使 totalCalls === 0（仅发前拦截），/advisor status 仍应展示 Outcomes & drops
  const blockedOnlySid = 'sess-o3-blocked-only'
  runtime.recordAdvisorCall(blockedOnlySid, { status: 'not_confirmed', reason: 'user_declined', dispatched: false })
  const blockedText = renderAdvisorStatus({
    enabled: true,
    provider: 'anthropic',
    model: 'claude-opus',
    stats: runtime.statsOf(blockedOnlySid),
  })
  assert.match(blockedText, /Outcomes & drops: not_confirmed 1/)
  assert.doesNotMatch(blockedText, /Session stats:/)
})

test('O4 守卫：reasoningEffort 发包前能力门禁四象限与 status 生效态展示', async () => {
  const capWithList = resolveRouteCapacity({
    modelInfo: { contextWindow: 200_000, reasoning: { defaultEffort: 'medium', efforts: ['low', 'medium', 'high'] } },
  })
  // 1) 默认留空 → 走适配器默认（绝不降为最小声明档 low）
  const rDefault = resolveEffectiveReasoningEffort({ configuredEffort: '', routeCapacity: capWithList })
  assert.equal(rDefault.effectiveEffort, '')
  assert.equal(rDefault.source, 'adapter_default')
  assert.equal(rDefault.defaultEffort, 'medium')
  assert.deepEqual(rDefault.declaredEfforts, ['low', 'medium', 'high'])

  // 2) 显式配置在声明列表内 → 透传
  const rOk = resolveEffectiveReasoningEffort({ configuredEffort: 'high', routeCapacity: capWithList })
  assert.equal(rOk.effectiveEffort, 'high')
  assert.equal(rOk.source, 'configured')

  // 3) 显式配置不在声明列表内（如 xhigh）→ 门禁回退为空并标 fallback_undeclared
  const rFallback = resolveEffectiveReasoningEffort({ configuredEffort: 'xhigh', routeCapacity: capWithList })
  assert.equal(rFallback.effectiveEffort, '')
  assert.equal(rFallback.source, 'fallback_undeclared')
  assert.equal(rFallback.reason, 'effort_not_in_declared_list')

  // 4) 明确声明不支持思考 → 门禁省略并标 fallback_unsupported
  const capNoReason = resolveRouteCapacity({ modelInfo: { contextWindow: 128_000, reasoning: false } })
  const rUnsupported = resolveEffectiveReasoningEffort({ configuredEffort: 'high', routeCapacity: capNoReason })
  assert.equal(rUnsupported.effectiveEffort, '')
  assert.equal(rUnsupported.source, 'fallback_unsupported')

  // 5) 未知目录（无 efforts 也无 reasoning:false）→ 保守透传
  const rUnknown = resolveEffectiveReasoningEffort({ configuredEffort: 'high', routeCapacity: resolveRouteCapacity({}) })
  assert.equal(rUnknown.effectiveEffort, 'high')
  assert.equal(rUnknown.source, 'configured')
  assert.equal(rUnknown.reason, 'capabilities_undeclared')

  // 6) 真实 requestAdvisor 派发前门禁验证：xhigh 对只声明 [low, medium, high] 的模型不透传 reasoningEffort
  const preparedArgs = []
  const fakeCtx = {
    llm: {
      async listModels(provider) {
        if (provider === 'openai') {
          return [{ id: 'm-reason', contextWindow: 200_000, reasoning: { defaultEffort: 'medium', efforts: ['low', 'medium', 'high'] } }]
        }
        return []
      },
      async prepareCall(cfg) {
        preparedArgs.push(cfg)
        return {
          config: { ...cfg },
          async *stream() {
            yield { type: 'text-delta', index: 0, text: 'OK' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const gatedRes = await requestAdvisor(fakeCtx, {
    provider: 'openai',
    model: 'm-reason',
    reasoningEffort: 'xhigh',
    maxTokens: 4096,
    payloadText: 'hello',
    signal: new AbortController().signal,
  })
  assert.equal(gatedRes.status, 'ok')
  assert.equal('reasoningEffort' in preparedArgs[0], false, '未声明档位不得透传至 prepareCall')
  assert.equal(gatedRes.effortResolution?.source, 'fallback_undeclared')

  const passRes = await requestAdvisor(fakeCtx, {
    provider: 'openai',
    model: 'm-reason',
    reasoningEffort: 'high',
    maxTokens: 4096,
    payloadText: 'hello',
    signal: new AbortController().signal,
  })
  assert.equal(passRes.status, 'ok')
  assert.equal(preparedArgs[1].reasoningEffort, 'high')
  assert.equal(passRes.effortResolution?.source, 'configured')

  // 7) /advisor status 生效态展示（含 createAdvisorCommand 注入 readModelInfo）
  const cmd = createAdvisorCommand({
    readConfig: () => ({
      enabled: true,
      provider: 'openai',
      model: 'm-reason',
      strategy: 'breakthrough',
      finalReview: true,
      reasoningEffort: 'xhigh',
    }),
    readSession: () => ({ provider: 'openai', model: 'm-reason', enabled: true }),
    writeSession: () => ({}),
    resetSession: () => {},
    writeGlobal: async () => true,
    readModelInfo: () => ({ contextWindow: 200_000, reasoning: { defaultEffort: 'medium', efforts: ['low', 'medium', 'high'] } }),
  })
  const out = await cmd.handler({ rawInput: 'status', agent: { session: { id: 's-o4' } } })
  assert.equal(out.kind, 'success')
  assert.match(out.text, /Effort: adapter default \(fallback-undeclared: configured "xhigh" not in \[low, medium, high\]\)/)

  const defStatus = renderAdvisorStatus({
    enabled: true,
    provider: 'openai',
    model: 'm-reason',
    reasoningEffort: '',
    modelInfo: { contextWindow: 200_000, reasoning: { defaultEffort: 'medium', efforts: ['low', 'medium', 'high'] } },
  })
  assert.match(defStatus, /Effort: adapter default \(model default: medium\) · declared: low, medium, high/)
})
