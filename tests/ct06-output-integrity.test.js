import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { requestAdvisor } from '../src/advisor-client.js'
import {
  buildOutputTruncation,
  LOCAL_CLIP_MARKER,
  parseAdvisorOutput,
  partialReasonsOf,
} from '../src/advisor-protocol.js'
import { createAuditState } from '../src/advisor-state.js'
import { createAuditHook } from '../src/audit.js'
import { parseAuditOpinion } from '../src/audit-protocol.js'
import { buildSynthesisPackage, executeMultiBatchReview } from '../src/batch-review.js'
import { normalizeConfig } from '../src/config.js'
import {
  resolveEffectiveMaxOutputTokensWithMeta,
  resolveRouteCapacity,
} from '../src/context-budget.js'
import { buildConversation } from '../src/conversation.js'
import { createDecisionLog, sanitizeLogEntry } from '../src/decision-log.js'
import { SYNTHETIC_SK_TOKEN } from './fixtures/synthetic-secrets.mjs'
import { createInsights } from '../src/insights.js'
import { renderAdvisorStatus } from '../src/advisor-command.js'
import { advisorCardView } from '../src/dsh-go/views.js'
import {
  buildOutputDiagnostics,
  extractAdvisorMetaDecisionId,
  HOST_PRUNE_MARKER,
  isHostPrunedToolResultEvent,
  recoverOriginalToolResult,
} from '../src/output-integrity.js'
import { probeAdvisorRoute } from '../src/probe.js'
import { buildResult, OUTPUT_SCHEMA, renderResult } from '../src/result.js'
import { assessReview, parseReviewFindings } from '../src/review.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'

const normalized = raw => normalizeConfig(raw).config

/** 复现 DSH `@deepseek-ai/dsh-compaction-tool-result-pruner` 默认修剪算法（8192 / 4096 / 1024）。 */
function simulateHostPrune(text, { thresholdChars = 8192, headChars = 4096, tailChars = 1024 } = {}) {
  const points = Array.from(text)
  if (points.length <= thresholdChars) return null
  const removedStart = headChars
  const removedEnd = points.length - tailChars
  return points.slice(0, removedStart).join('') + HOST_PRUNE_MARKER + points.slice(removedEnd).join('')
}

function makeStreamCtx(generatorFactory, overrides = {}) {
  const preparedCalls = []
  const ctx = {
    llm: {
      async resolveModelInfo(provider, model) {
        if (overrides.modelInfo) return { provider, id: model, ...overrides.modelInfo }
        return {
          provider,
          id: model,
          context: { contextWindow: 200_000 },
          reasoning: { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'high' },
        }
      },
      async prepareCall(opts) {
        preparedCalls.push(opts)
        return {
          config: opts,
          stream(req) {
            return generatorFactory(req, opts)
          },
        }
      },
    },
  }
  return { ctx, preparedCalls }
}

// ============================================================================
// P0-1 · 输出终态与正文完整性分类
// ============================================================================

test('CT-06 P0-1: 覆盖 7 种输出终态并赋予唯一 partialReasons 与完整性分类，错误带正文保留已收正文且不隐式重试', async () => {
  const cases = [
    {
      name: '正常 stop',
      stream: async function* () {
        yield { type: 'text-delta', index: 0, text: '1. Verdict: looks good.\n2. Risks: check edge case.' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
      expectStatus: 'ok',
      expectGen: 'complete',
      expectCol: 'complete',
      expectReasons: [],
    },
    {
      name: 'max_tokens 带正文',
      stream: async function* () {
        yield { type: 'text-delta', index: 0, text: 'Partial advice before token cap.' }
        yield { type: 'finish', reason: { kind: 'length' } }
      },
      expectStatus: 'ok',
      expectGen: 'truncated',
      expectCol: 'complete',
      expectReasons: ['max_tokens'],
    },
    {
      name: 'max_tokens 空正文',
      stream: async function* () {
        yield { type: 'finish', reason: { kind: 'max_tokens' } }
      },
      expectStatus: 'truncated',
      expectGen: 'truncated',
      expectCol: 'empty',
      expectReasons: ['max_tokens'],
    },
    {
      name: '错误带正文 (finish error)',
      stream: async function* () {
        yield { type: 'text-delta', index: 0, text: 'Already streamed useful risk analysis before upstream error.' }
        yield { type: 'finish', reason: { kind: 'error', failure: { status: 502, code: 'UPSTREAM_DROP', message: 'secret upstream body' } } }
      },
      expectStatus: 'ok',
      expectGen: 'error',
      expectCol: 'partial',
      expectReasons: ['provider_error'],
      expectTextIncludes: 'Already streamed useful risk analysis',
    },
    {
      name: '流抛错带正文 (stream_failed)',
      stream: async function* () {
        yield { type: 'text-delta', index: 0, text: 'Streamed half analysis before socket reset.' }
        throw new Error('socket hang up')
      },
      expectStatus: 'ok',
      expectGen: 'error',
      expectCol: 'partial',
      expectReasons: ['stream_failed'],
      expectTextIncludes: 'Streamed half analysis',
    },
    {
      name: '错误无正文 (finish error)',
      stream: async function* () {
        yield { type: 'finish', reason: { kind: 'error', failure: { status: 503, code: 'OVERLOADED' } } }
      },
      expectStatus: 'unavailable',
      expectReason: 'provider_error',
      expectGen: 'error',
      expectCol: 'empty',
    },
    {
      name: '无终态带正文 (no_terminal_state)',
      stream: async function* () {
        yield { type: 'text-delta', index: 0, text: 'Everything looks fine so far without finish chunk.' }
      },
      expectStatus: 'ok',
      expectGen: 'unknown',
      expectCol: 'partial',
      expectReasons: ['no_terminal_state'],
      expectTextIncludes: 'Everything looks fine',
    },
    {
      name: '无终态无正文 (no_terminal_state)',
      stream: async function* () {
        yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 0, totalTokens: 100 } }
      },
      expectStatus: 'unavailable',
      expectReason: 'no_terminal_state',
      expectGen: 'unknown',
      expectCol: 'empty',
    },
    {
      name: 'collection_limit 带正文',
      stream: async function* () {
        yield { type: 'text-delta', index: 0, text: 'B'.repeat(70_000) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
      expectStatus: 'ok',
      expectGen: 'unknown',
      expectCol: 'truncated',
      expectReasons: ['collection_limit'],
    },
  ]

  for (const tc of cases) {
    const { ctx, preparedCalls } = makeStreamCtx(() => tc.stream())
    const res = await requestAdvisor(ctx, {
      provider: 'custom-claude',
      model: 'claude-opus-5-5',
      maxTokens: 4096,
      payloadText: 'U1: check',
      fallbackRoute: 'openai/gpt-5',
      signal: new AbortController().signal,
    })
    assert.equal(res.status, tc.expectStatus, `${tc.name}: status`)
    if (tc.expectReason) assert.equal(res.reason, tc.expectReason, `${tc.name}: reason`)
    assert.equal(res.generationIntegrity, tc.expectGen, `${tc.name}: generationIntegrity`)
    assert.equal(res.collectionIntegrity, tc.expectCol, `${tc.name}: collectionIntegrity`)
    if (tc.expectTextIncludes) {
      assert.ok(res.text?.includes(tc.expectTextIncludes), `${tc.name}: 应保留已收正文`)
      assert.equal(preparedCalls.length, 1, `${tc.name}: 有正文失败不得隐式换路重试`)
    }
    if (tc.expectStatus === 'ok') {
      const parsed = parseAdvisorOutput(res.text, { maxBodyBytes: 128_000 })
      const reasons = partialReasonsOf({}, res, parsed)
      assert.deepEqual(reasons, tc.expectReasons, `${tc.name}: partialReasons 应唯一匹配`)
    }
  }
})

test('CT-06 P0-1: tool 通道与审阅通道对错误带正文/无终态带正文均标 partial 且绝不放行 NO_CONCERNS', async () => {
  const { ctx } = makeStreamCtx(async function* () {
    yield { type: 'text-delta', index: 0, text: 'NO_CONCERNS' }
    // 无 finish 终态
  })
  const runtime = createRuntime()
  const config = normalized({
    enabled: true,
    provider: 'custom-claude',
    model: 'claude-opus-5-5',
    confirmBeforeSend: false,
    routeContract: 'allow-unverified',
  })
  const observeTurn = () => ({
    turn: 1,
    overflow: false,
    events: [
      { seq: 1, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'check this' }] } },
      { seq: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'done' }] } } },
    ],
  })
  const tool = createTool(ctx, () => config, runtime, observeTurn)
  const agent = { session: { id: 's-no-term', header: { origin: 'user' } } }
  const res = await tool.execute({ phase: 'final', focus: 'check' }, {
    agent,
    signal: new AbortController().signal,
    modelSelection: { provider: 'openai', model: 'gpt-5' },
  })
  assert.equal(res.status, 'ok')
  assert.equal(res.partial, true)
  assert.deepEqual(res.partialReasons, ['no_terminal_state'])
  assert.equal(res.verdict, 'insufficient_evidence')
  assert.ok(!res.advice.includes('NO_CONCERNS'), '缺终态时的 NO_CONCERNS 不得作为放行结论')

  // assessReview 同样必须把无终态 NO_CONCERNS 标为 partial 并阻断静默放行
  const parsed = parseReviewFindings('NO_CONCERNS')
  const assessed = assessReview({}, { status: 'ok', incompleteOutput: true, outputIncompleteReason: 'no_terminal_state' }, parsed)
  assert.equal(assessed.outcome, 'partial')
  assert.deepEqual(assessed.partialReasons, ['no_terminal_state'])
  assert.equal(assessed.gate.inject, true)
})

// ============================================================================
// P0-2 · 插件本地输出字节核算
// ============================================================================

test('CT-06 P0-2: 多字节 UTF-8 本地裁剪逐字节一致，尾注不撑破 maxResponseBytes 且不误写模型输出上限', () => {
  const maxBodyBytes = 256
  const body = '中'.repeat(150) + '🚀'.repeat(40) // 450 + 160 = 610 UTF-8 字节

  const parsed = parseAdvisorOutput(body, { maxBodyBytes })
  assert.equal(parsed.ok, true)
  assert.equal(parsed.truncated, true)
  const actualBytes = Buffer.byteLength(parsed.text, 'utf8')
  assert.ok(actualBytes <= maxBodyBytes, `最终字节 ${actualBytes} 不得超过上限 ${maxBodyBytes}`)
  assert.equal(parsed.outputBytesBefore, Buffer.byteLength(body, 'utf8'))
  assert.equal(parsed.outputBytesAfter, actualBytes, 'outputBytesAfter 必须与实际 UTF-8 字节逐字节一致')
  assert.equal(parsed.bodyBytesAfterClip + parsed.markerBytes, parsed.outputBytesAfter)
  assert.ok(parsed.markerBytes > 0)
  assert.ok(parsed.text.includes(LOCAL_CLIP_MARKER))
  assert.ok(!/model'?s output limit/i.test(parsed.text), 'local_clip 尾注不得写成模型达到输出上限')

  const trunc = buildOutputTruncation({ status: 'ok' }, parsed, { maxResponseBytes: maxBodyBytes })
  assert.deepEqual(trunc.causes, ['local_clip'])
  assert.equal(trunc.outputBytesBefore, parsed.outputBytesBefore)
  assert.equal(trunc.bodyBytesAfterClip, parsed.bodyBytesAfterClip)
  assert.equal(trunc.markerBytes, parsed.markerBytes)
  assert.equal(trunc.outputBytesAfter, actualBytes)

  // renderResult 也不得把纯 local_clip 写成模型输出上限
  const toolVal = buildResult('ok', {
    verdict: 'insufficient_evidence',
    advice: parsed.text,
    partialReasons: ['local_clip'],
    truncated: true,
    outputTruncation: trunc,
    route: 'custom-claude/claude-opus-5-5',
  })
  const rendered = renderResult({}, toolVal)[0].text
  assert.ok(rendered.includes('local_clip') || rendered.includes('clipped locally'))
  assert.ok(!/reached the advisor model'?s output limit/i.test(rendered))

  // review.js 与 audit-protocol.js unstructured 分支同样逐字节守上限
  const rev = parseReviewFindings(body, { maxBodyBytes })
  assert.equal(rev.truncated, true)
  assert.equal(rev.outputBytesAfter, Buffer.byteLength(rev.text, 'utf8'))
  assert.ok(rev.outputBytesAfter <= maxBodyBytes)
  assert.equal(rev.bodyBytesAfterClip + rev.markerBytes, rev.outputBytesAfter)
  assert.ok(!/model'?s output limit/i.test(rev.text))

  const aud = parseAuditOpinion(body, { maxBodyBytes })
  assert.equal(aud.status, 'unstructured')
  assert.equal(aud.clipped, true)
  assert.equal(aud.outputBytesAfter, Buffer.byteLength(aud.text, 'utf8'))
  assert.ok(aud.outputBytesAfter <= maxBodyBytes)
  assert.equal(aud.bodyBytesAfterClip + aud.markerBytes, aud.outputBytesAfter)

  // 极端边界：maxBodyBytes 甚至小于尾注本身，最终输出字节仍严格 <= maxBodyBytes
  const tiny = parseAdvisorOutput(body, { maxBodyBytes: 24 })
  assert.equal(tiny.truncated, true)
  assert.equal(tiny.outputBytesAfter, Buffer.byteLength(tiny.text, 'utf8'))
  assert.ok(tiny.outputBytesAfter <= 24)
  assert.equal(tiny.bodyBytesAfterClip + tiny.markerBytes, tiny.outputBytesAfter)
})

// ============================================================================
// P1-3 · 持久化输出预算来源
// ============================================================================

test('CT-06 P1-3 新口径: 未配置/思考/audit 均不下发 maxTokens；旧版 2048 与用户显式上限原样保留', async () => {
  const thinkingCap = resolveRouteCapacity({
    modelInfo: {
      context: { contextWindow: 1_000_000 },
      reasoning: { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'high' },
    },
  })
  const plainCap = resolveRouteCapacity({
    modelInfo: { context: { contextWindow: 200_000 } },
  })

  // 1) 无配置普通模型 -> 不下发 maxTokens（model_default）
  const implicit = normalized({})
  const rDefault = resolveEffectiveMaxOutputTokensWithMeta({ config: implicit, routeCapacity: plainCap, channel: 'tool' })
  assert.equal(rDefault.maxTokens, undefined)
  assert.equal(rDefault.source, 'model_default')
  assert.equal(rDefault.legacyMigrationHint, false)

  // 2) 无配置思考模型高推理 -> 不下发 maxTokens，不做动态预算
  const rDynamic = resolveEffectiveMaxOutputTokensWithMeta({ config: implicit, routeCapacity: thinkingCap, reasoningEffort: 'high', channel: 'tool' })
  assert.equal(rDynamic.maxTokens, undefined)
  assert.equal(rDynamic.source, 'model_default')
  assert.equal(rDynamic.legacyMigrationHint, false)

  // 3) 无配置普通模型 audit -> 不下发 maxTokens
  const rAudit = resolveEffectiveMaxOutputTokensWithMeta({ config: implicit, routeCapacity: plainCap, channel: 'audit' })
  assert.equal(rAudit.maxTokens, undefined)
  assert.equal(rAudit.source, 'model_default')

  // 4) 旧版持久化 maxOutputTokens=2048 + 高推理思考模型 -> 保留 2048 不改写配置，给出只读迁移提示
  const legacyRaw = {
    enabled: true,
    provider: 'custom-claude',
    model: 'claude-opus-5-5',
    reasoningEffort: 'high',
    maxOutputTokens: 2048,
    confirmBeforeSend: false,
    routeContract: 'allow-unverified',
  }
  const legacyCfg = normalized(legacyRaw)
  const rLegacy = resolveEffectiveMaxOutputTokensWithMeta({ config: legacyCfg, routeCapacity: thinkingCap, reasoningEffort: 'high', channel: 'tool' })
  assert.equal(rLegacy.maxTokens, 2048)
  assert.equal(rLegacy.source, 'legacy_persisted_2048')
  assert.equal(rLegacy.legacyMigrationHint, true)
  assert.equal(rLegacy.explicit, true)
  assert.equal(rLegacy.dynamicCandidate, undefined)
  assert.equal(legacyRaw.maxOutputTokens, 2048, '迁移提示不得自动改写用户原始配置')

  // 5) 用户显式上限 -> explicit_config
  const explicitCfg = normalized({ maxOutputTokens: 6000 })
  const rExplicit = resolveEffectiveMaxOutputTokensWithMeta({ config: explicitCfg, routeCapacity: thinkingCap, reasoningEffort: 'high', channel: 'tool' })
  assert.equal(rExplicit.maxTokens, 6000)
  assert.equal(rExplicit.source, 'explicit_config')
  assert.equal(rExplicit.legacyMigrationHint, false)

  // 6) 端到端 tool 通道：prepareCall.maxTokens 必须与诊断输出完全一致（都是 2048，不显示 16384）
  const dir = mkdtempSync(join(tmpdir(), 'ct06-budget-'))
  try {
    const logPath = join(dir, 'decisions.jsonl')
    const cfgWithLog = normalized({ ...legacyRaw, decisionLogEnabled: true, decisionLogPath: logPath })
    const insights = createInsights({ readConfig: () => cfgWithLog })
    const runtime = createRuntime({ insights })
    const { ctx, preparedCalls } = makeStreamCtx(async function* () {
      yield { type: 'text-delta', index: 0, text: '1. Verdict: ok.' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })
    const observeTurn = () => ({
      turn: 1,
      overflow: false,
      events: [
        { seq: 1, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] } },
      ],
    })
    const tool = createTool(ctx, () => cfgWithLog, runtime, observeTurn)
    const res = await tool.execute({ phase: 'plan', focus: 'check budget' }, {
      agent: { session: { id: 's-legacy-2048', header: { origin: 'user' } } },
      signal: new AbortController().signal,
      modelSelection: { provider: 'openai', model: 'gpt-5' },
    })
    assert.equal(res.status, 'ok')
    assert.equal(preparedCalls[0].maxTokens, 2048)
    const entries = createDecisionLog({ path: logPath }).readAll()
    const dec = entries.find(e => e.kind === 'decision')
    assert.equal(dec.outputDiagnostics?.maxOutputTokens, 2048)
    const budgetSource = dec.outputDiagnostics?.maxOutputTokensSource
    assert.equal(budgetSource, 'legacy_persisted_2048')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ============================================================================
// P1-4 · 宿主修剪可见性
// ============================================================================

test('CT-06 P1-4: 宿主修剪后保留恢复引用且不被二次修剪，runtime 分记完整与 compacted，且可从会话事件恢复原文', () => {
  const longAdvice = '重要分析段落：' + '详细检查逻辑与风险点。'.repeat(1200) + '结尾关键结论。'
  const val = buildResult('ok', {
    verdict: 'issues_found',
    advice: longAdvice,
    route: 'custom-claude/claude-opus-5-5',
    durationMs: 3000,
    decisionId: 'd-test-prune-1',
  })
  const fullRendered = renderResult({}, val)[0].text
  assert.ok(Array.from(fullRendered).length > 8192, '测试构造应超过 DSH 默认 8192 码点修剪阈值')

  // 第一次宿主修剪
  const prunedOnce = simulateHostPrune(fullRendered)
  assert.ok(typeof prunedOnce === 'string' && prunedOnce.includes(HOST_PRUNE_MARKER))
  // 修剪元数据与恢复引用必须在尾部保护区（tailChars=1024）内完整留存
  assert.ok(prunedOnce.includes('d-test-prune-1'), '恢复引用 decisionId 必须在修剪后保留')
  assert.ok(/host compaction|pruned/i.test(prunedOnce.slice(-1024)), '修剪不可当作完整的警示应在尾部保留')
  // 第二次执行宿主修剪必须不再触发二次修剪
  const prunedTwice = simulateHostPrune(prunedOnce)
  assert.equal(prunedTwice, null, '修剪后的结果与元数据绝不得被二次修剪')

  // 模拟会话事件流：tool/call -> 原始完整 tool/result -> compaction/prune -> 替换修剪 tool/result
  const dir = mkdtempSync(join(tmpdir(), 'ct06-host-vis-'))
  try {
    const logPath = join(dir, 'decisions.jsonl')
    const cfg = normalized({ decisionLogEnabled: true, decisionLogPath: logPath })
    const insights = createInsights({ readConfig: () => cfg })
    const runtime = createRuntime({ insights })
    const session = { id: 's-prune', header: { origin: 'user' } }

    const evCall = { seq: 10, type: 'tool/call', data: { callId: 'call-adv-1', name: 'consult_advisor', arguments: '{"phase":"final"}' } }
    const evOrig = {
      seq: 11,
      type: 'tool/result',
      surfaceOp: 'append',
      data: {
        message: {
          role: 'tool',
          source: { kind: 'tool', callId: 'call-adv-1' },
          content: [{ type: 'text', text: fullRendered }],
        },
      },
    }
    const evPrune = {
      seq: 12,
      type: 'compaction/prune',
      data: { shadowedRange: { start: 11, end: 11 }, shadowedSeqs: [11], shadowedTokenCount: 4000 },
    }
    const evReplaced = {
      seq: 13,
      type: 'tool/result',
      surfaceOp: { op: 'replace', startSeq: 11, endSeq: 11 },
      sourceEventSeqs: [11],
      data: {
        message: {
          role: 'tool',
          source: { kind: 'tool', callId: 'call-adv-1' },
          content: [{ type: 'text', text: prunedOnce }],
        },
      },
    }

    for (const ev of [evCall, evOrig, evPrune, evReplaced]) {
      runtime.recordSessionEvent(session, ev, 100)
    }

    // 分记插件完整结果与主模型当前宿主可见状态
    const vis = runtime.hostVisibilityOf?.('s-prune', 'call-adv-1')
    assert.equal(vis?.hostVisibility, 'compacted')
    assert.equal(vis?.originalSeq, 11)
    assert.equal(vis?.replacementSeq, 13)
    assert.equal(vis?.decisionId, 'd-test-prune-1')
    assert.ok(vis.fullChars > vis.visibleChars)

    // 决策日志写入了 host-visibility 关联记录且绝不含正文
    const entries = createDecisionLog({ path: logPath }).readAll()
    const hv = entries.find(e => e.kind === 'host-visibility')
    assert.ok(hv, '应追加 host-visibility 诊断记录')
    assert.equal(hv.hostVisibility, 'compacted')
    assert.equal(hv.id, 'd-test-prune-1')
    assert.equal(hv.originalSeq, 11)
    assert.equal(hv.replacementSeq, 13)
    assert.ok(!JSON.stringify(hv).includes('重要分析段落'), '日志绝不得落正文')

    // 可从会话事件流恢复完整原始结果
    const recovered = recoverOriginalToolResult([evCall, evOrig, evPrune, evReplaced], { callId: 'call-adv-1' })
    assert.equal(recovered?.originalSeq, 11)
    assert.equal(recovered?.text, fullRendered)
    assert.equal(recovered?.compacted, true)
    assert.equal(recovered?.replacementSeq, 13)

    // buildConversation 遇到被替换的 tool/result 不应重复输出两条，并标 hostVisibility='compacted'
    const conv = buildConversation([
      { seq: 1, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'do work' }] } },
      evCall,
      evOrig,
      evPrune,
      evReplaced,
    ])
    const advMsgs = conv.messages.filter(m => m.role === 'tool' && m.name === 'consult_advisor')
    assert.equal(advMsgs.length, 1, '被宿主替换的 tool/result 不应在会话重建中重复出现')
    assert.equal(advMsgs[0].hostVisibility, 'compacted')
    assert.equal(advMsgs[0].originalSeq, 11)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ============================================================================
// P2-5 · 最小诊断字段与隐私白名单 + 排除项（外部桥接未观测）
// ============================================================================

test('CT-06 P2-5: 最小诊断字段全链路串通，无法观测显式标 unknown，白名单拒绝正文/凭据/工具参数', () => {
  const diag = buildOutputDiagnostics({
    provider: 'antigravity',
    response: { status: 'ok', generationIntegrity: 'complete', collectionIntegrity: 'complete' },
    parsed: { ok: true, truncated: false, outputBytesBefore: 420, bodyBytesAfterClip: 420, markerBytes: 0, outputBytesAfter: 420, maxBodyBytes: 32768 },
    partialReasons: [],
    maxOutputTokens: 16384,
    maxOutputTokensSource: 'legacy_persisted_2048',
    maxResponseBytes: 32768,
    hostVisibility: 'unknown',
  })
  assert.equal(diag.generationIntegrity, 'complete')
  assert.equal(diag.collectionIntegrity, 'complete')
  assert.equal(diag.localDelivery, 'complete')
  assert.equal(diag.hostVisibility, 'unknown')
  assert.equal(diag.bridgeInputVisibility, 'unobserved', 'antigravity 外部桥接输入阶段应显式标为 unobserved')
  assert.deepEqual(diag.partialReasons, [])
  assert.equal(diag.maxOutputTokens, 16384)
  assert.equal(diag.maxOutputTokensSource, 'legacy_persisted_2048')
  assert.equal(diag.maxResponseBytes, 32768)
  assert.equal(diag.outputBytesBefore, 420)
  assert.equal(diag.outputBytesAfter, 420)

  // 写入侧白名单必须剔除任何混入的正文、凭据、工具参数或未知键
  const sanitized = sanitizeLogEntry({
    kind: 'decision',
    id: 'd-1',
    sessionId: 's-1',
    channel: 'tool',
    status: 'ok',
    outputDiagnostics: {
      ...diag,
      advice: 'SECRET ADVICE BODY',
      credentialField: SYNTHETIC_SK_TOKEN,
      toolArgs: '{"password":"123"}',
      generationIntegrity: 'INVALID_ENUM',
    },
  }, Date.now())
  assert.equal(sanitized.outputDiagnostics.generationIntegrity, 'unknown', '非法枚举必须回落为 unknown')
  assert.equal(sanitized.outputDiagnostics.advice, undefined)
  assert.equal(sanitized.outputDiagnostics.credentialField, undefined)
  assert.equal(sanitized.outputDiagnostics.toolArgs, undefined)
  assert.equal(sanitized.outputDiagnostics.maxOutputTokens, 16384)
  assert.equal(sanitized.outputDiagnostics.bridgeInputVisibility, 'unobserved')

  // OUTPUT_SCHEMA 支持 decisionId 与 outputTruncation.bodyBytesAfterClip / markerBytes / maxOutputTokensSource
  assert.ok(OUTPUT_SCHEMA.properties.decisionId)
  assert.ok(OUTPUT_SCHEMA.properties.outputTruncation.properties.bodyBytesAfterClip)
  assert.ok(OUTPUT_SCHEMA.properties.outputTruncation.properties.markerBytes)
  assert.ok(OUTPUT_SCHEMA.properties.outputTruncation.properties.maxOutputTokensSource)
})

test('CT-06 补充闭环: /advisor status 显示旧版持久化 2048 来源与只读迁移提示，且 dsh-go 工具卡准确渲染非正常终态', () => {
  const legacyCfg = normalized({
    enabled: true,
    provider: 'custom-claude',
    model: 'claude-opus-5-5',
    reasoningEffort: 'high',
    maxOutputTokens: 2048,
  })
  const statusText = renderAdvisorStatus({
    ...legacyCfg,
    provider: 'custom-claude',
    model: 'claude-opus-5-5',
  })
  assert.ok(statusText.includes('maxOut=2048 (plugin sends explicit maxTokens; legacy_persisted_2048)'), `应展示显式 2048 与来源: ${statusText}`)
  assert.ok(statusText.includes('remove maxOutputTokens'), '应提示移除旧配置以让宿主/模型默认生效')

  const card = advisorCardView({}, buildResult('ok', {
    verdict: 'insufficient_evidence',
    advice: 'Partial advice captured before stream broke.',
    partialReasons: ['provider_error'],
    route: 'custom-claude/claude-opus-5-5',
  }))
  const cardText = JSON.stringify(card)
  assert.ok(cardText.includes('上游报错中断'), `卡片应明确展示上游报错中断而非模型截断: ${cardText}`)
})

// ============================================================================
// CT-06 独立审查报告 P1-1 ~ P1-7 与高价值 P2 回归用例
// ============================================================================

test('CT-06 审查 P1-1: antigravity 单次派发契约下，非正常终态带正文零观测必须报 route_unobserved 丢弃正文；空正文错误保留原错误码', async () => {
  const streamsWithText = [
    {
      name: 'finish error + text',
      factory: async function* () {
        yield { type: 'text-delta', index: 0, text: 'Unverified partial text before error.' }
        yield { type: 'finish', reason: { kind: 'error', failure: { status: 502 } } }
      },
    },
    {
      name: 'streamError + text',
      factory: async function* () {
        yield { type: 'text-delta', index: 0, text: 'Unverified partial text before throw.' }
        throw new Error('socket reset')
      },
    },
    {
      name: 'no_terminal_state + text',
      factory: async function* () {
        yield { type: 'text-delta', index: 0, text: 'Unverified partial text without finish.' }
      },
    },
    {
      name: 'unexpected_finish + text',
      factory: async function* () {
        yield { type: 'text-delta', index: 0, text: 'Unverified partial text with weird finish.' }
        yield { type: 'finish', reason: { kind: 'weird' } }
      },
    },
  ]

  for (const tc of streamsWithText) {
    const { ctx } = makeStreamCtx(() => tc.factory())
    const res = await requestAdvisor(ctx, {
      provider: 'antigravity',
      model: 'claude-opus-5-5',
      maxTokens: 4096,
      payloadText: 'U1: check',
      routeContract: 'single-dispatch',
      routeTransport: 'cli',
      signal: new AbortController().signal,
    })
    assert.equal(res.status, 'unavailable', `${tc.name}: 零观测带正文绝不可按 ok 放行`)
    assert.equal(res.reason, 'route_unobserved', `${tc.name}: 必须报 route_unobserved`)
    assert.equal(res.text, undefined, `${tc.name}: 违约时整份输出作废`)
  }

  // 空正文错误仍应保留原始 provider_error（不破坏既有单测契约）
  const { ctx: emptyErrCtx } = makeStreamCtx(async function* () {
    yield { type: 'finish', reason: { kind: 'error', failure: { status: 503 } } }
  })
  const emptyErrRes = await requestAdvisor(emptyErrCtx, {
    provider: 'antigravity',
    model: 'claude-opus-5-5',
    maxTokens: 4096,
    payloadText: 'U1: check',
    routeContract: 'single-dispatch',
    routeTransport: 'cli',
    signal: new AbortController().signal,
  })
  assert.equal(emptyErrRes.status, 'unavailable')
  assert.equal(emptyErrRes.reason, 'provider_error')
})

test('CT-06 审查 P1-2 & P1-6: audit 残缺交付必须显式告警不放行，且结构化正文超 maxResponseBytes 须裁剪并记账', async () => {
  const makeAuditEnv = (streamFactory, cfgOverrides = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'ct06-audit-p1-'))
    const logPath = join(dir, 'decisions.jsonl')
    const cfg = normalized({
      enabled: true,
      provider: 'custom-gpt',
      model: 'gpt-6.2-sol',
      routeContract: 'allow-unverified',
      auditPolicy: 'explicit',
      auditFamilyPolicy: 'prefer_different',
      decisionLogEnabled: true,
      decisionLogPath: logPath,
      ...cfgOverrides,
    })
    const insights = createInsights({ readConfig: () => cfg })
    const runtime = createRuntime({ insights })
    const auditState = createAuditState()
    const session = {
      id: 's-audit-p1',
      header: { delegationDepth: 0, isSeeded: false },
      appended: [],
      append(type, message, options) { this.appended.push({ type, message, options }) },
    }
    const injected = []
    const agent = {
      session,
      model: { current: () => ({ provider: 'antigravity', model: 'gemini-4-neon' }) },
      inject(msg) { injected.push(msg) },
    }
    runtime.recordSessionEvent(session, {
      seq: 1,
      type: 'user/message',
      data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'Audit this change.' }] },
    }, 100)
    runtime.recordSessionEvent(session, {
      seq: 2,
      type: 'tool/call',
      data: { callId: 'c1', name: 'read_file', arguments: '{}' },
    }, 100)
    runtime.recordSessionEvent(session, {
      seq: 3,
      type: 'tool/result',
      data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'file ok' }] } },
    }, 100)
    auditState.mark(session.id, 60_000)
    auditState.onHumanMessage(session.id, 'u1')

    const ctx = {
      get: () => undefined,
      llm: {
        async prepareCall() {
          return {
            config: {},
            stream() { return streamFactory() },
          }
        },
      },
      userQuestions: {
        async ask() { return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] } },
      },
      logger: { info() {}, warn() {}, error() {} },
    }
    const hook = createAuditHook({
      ctx,
      readConfig: () => cfg,
      routeOf: () => ({ enabled: true, provider: cfg.provider, model: cfg.model }),
      runtime,
      auditState,
    })
    return { dir, logPath, hook, agent, injected }
  }

  // P1-2: 零风险合法 JSON 但流以 provider_error 结束 -> 不得宣称无风险放行，必须带 partial 告警
  const zeroRiskJson = JSON.stringify({
    v: 1,
    stage: 'blind',
    status: 'opinion',
    judgment: 'Initial check found nothing yet.',
    alternatives: [],
    risks: [],
    missing: [],
    uncertainty: 'low',
    externalCheck: [],
    checks: [],
  })
  const env1 = makeAuditEnv(async function* () {
    yield { type: 'text-delta', index: 0, text: zeroRiskJson }
    yield { type: 'finish', reason: { kind: 'error', failure: { status: 502 } } }
  })
  try {
    await env1.hook({ agent: env1.agent, turn: 1, signal: new AbortController().signal })
    assert.equal(env1.injected.length, 1)
    const msgText = env1.injected[0].content[0].text
    const advice = msgText.slice(msgText.indexOf('<advice>'), msgText.indexOf('</advice>'))
    assert.ok(advice.includes('provider_error'), `残缺 audit 交付正文必须标明原因: ${advice}`)
    assert.ok(/partial|incomplete/i.test(advice), `残缺 audit 交付正文必须带警示: ${advice}`)
    assert.ok(!advice.includes('raised no risk item to compare.'), '零风险残缺 audit 不得使用误导放行文案')
  } finally {
    rmSync(env1.dir, { recursive: true, force: true })
  }

  // P1-6: 结构化 opinion 渲染后超 maxResponseBytes (4096) -> 必须裁剪到上限并落 local_clip / clipped
  const longText = '详'.repeat(350) // 1050B each
  const hugeStructuredJson = JSON.stringify({
    v: 1,
    stage: 'blind',
    status: 'opinion',
    judgment: longText,
    alternatives: [
      { claim: longText, for: ['E1'], against: [], falsifier: longText },
      { claim: longText, for: ['E1'], against: [], falsifier: longText },
    ],
    risks: [
      { id: 'R1', severity: 'blocker', consequence: longText, refs: ['E1'], window: longText, irreversiblePoint: longText, check: longText },
      { id: 'R2', severity: 'concern', consequence: longText, refs: ['E1'], window: longText, irreversiblePoint: longText, check: longText },
    ],
    missing: [{ item: longText, whyItMatters: longText }],
    uncertainty: 'medium',
    externalCheck: [longText, longText],
    checks: [],
  })
  const env2 = makeAuditEnv(async function* () {
    yield { type: 'text-delta', index: 0, text: hugeStructuredJson }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }, { maxResponseBytes: 4096 })
  try {
    await env2.hook({ agent: env2.agent, turn: 1, signal: new AbortController().signal })
    assert.equal(env2.injected.length, 1)
    const msgText = env2.injected[0].content[0].text
    const advice = msgText.slice(msgText.indexOf('<advice>'), msgText.indexOf('</advice>'))
    assert.ok(advice.includes(LOCAL_CLIP_MARKER), '超限结构化 audit 意见应包含本地裁剪标记')
    assert.ok(advice.includes('local_clip'), '超限结构化 audit 交付正文应提示 local_clip')
    const entries = createDecisionLog({ path: env2.logPath }).readAll()
    const dec = entries.find(e => e.kind === 'decision')
    assert.equal(dec.outputDiagnostics?.localDelivery, 'clipped')
    assert.ok(dec.outputDiagnostics?.partialReasons?.includes('local_clip'))
    assert.ok(dec.outputDiagnostics?.outputBytesAfter <= 4096, `实际字节 ${dec.outputDiagnostics?.outputBytesAfter} 不得超 4096`)
    assert.equal(
      (dec.outputDiagnostics?.bodyBytesAfterClip ?? -1) + (dec.outputDiagnostics?.markerBytes ?? -1),
      dec.outputDiagnostics?.outputBytesAfter,
    )
  } finally {
    rmSync(env2.dir, { recursive: true, force: true })
  }
})

test('CT-06 审查 P1-3: 兼容 range:{fromSeq,toSeq} 与无 linkage 仅 shadowedSeqs 去重，且超大 replace 范围不卡死', () => {
  const evUser = { seq: 1, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'do work' }] } }
  const evCall = { seq: 10, type: 'tool/call', data: { callId: 'call-r1', name: 'consult_advisor', arguments: '{}' } }
  const evOrig = {
    seq: 11,
    type: 'tool/result',
    surfaceOp: 'append',
    data: { message: { role: 'tool', source: { kind: 'tool', callId: 'call-r1' }, content: [{ type: 'text', text: 'A'.repeat(9000) }] } },
  }
  const evPrune = {
    seq: 12,
    type: 'compaction/prune',
    data: { shadowedRange: { start: 11, end: 11 }, shadowedSeqs: [11] },
  }

  // 1) range: { fromSeq, toSeq } 形态（无 sourceEventSeqs）
  const evRangeReplace = {
    seq: 13,
    type: 'tool/result',
    surfaceOp: { op: 'replace', range: { fromSeq: 11, toSeq: 11 } },
    data: {
      message: {
        role: 'tool',
        source: { kind: 'tool', callId: 'call-r1' },
        content: [{ type: 'text', text: `AAAA${HOST_PRUNE_MARKER}ZZZZ` }],
      },
    },
  }
  const conv1 = buildConversation([evUser, evCall, evOrig, evPrune, evRangeReplace])
  const adv1 = conv1.messages.filter(m => m.role === 'tool' && m.name === 'consult_advisor')
  assert.equal(adv1.length, 1, 'range:{fromSeq,toSeq} 替换后不得重复入队')
  assert.equal(adv1[0].hostVisibility, 'compacted')
  assert.equal(adv1[0].originalSeq, 11)

  const rec1 = recoverOriginalToolResult([evCall, evOrig, evPrune, evRangeReplace], { callId: 'call-r1' })
  assert.equal(rec1?.compacted, true)
  assert.equal(rec1?.originalSeq, 11)
  assert.equal(rec1?.replacementSeq, 13)

  // 2) 无 linkage（无 surfaceOp.replace、无 sourceEventSeqs），仅 compaction/prune.shadowedSeqs + 同 callId 修剪版
  const evNoLinkPruned = {
    seq: 14,
    type: 'tool/result',
    surfaceOp: 'append',
    data: {
      message: {
        role: 'tool',
        source: { kind: 'tool', callId: 'call-r1' },
        content: [{ type: 'text', text: `AAAA${HOST_PRUNE_MARKER}ZZZZ` }],
      },
    },
  }
  const conv2 = buildConversation([evUser, evCall, evOrig, evPrune, evNoLinkPruned])
  const adv2 = conv2.messages.filter(m => m.role === 'tool' && m.name === 'consult_advisor')
  assert.equal(adv2.length, 1, '无 linkage 但 shadowedSeqs 命中的旧原件不应重复入队')
  assert.equal(adv2[0].hostVisibility, 'compacted')
  assert.equal(adv2[0].originalSeq, 11)

  const rec2 = recoverOriginalToolResult([evCall, evOrig, evPrune, evNoLinkPruned], { callId: 'call-r1' })
  assert.equal(rec2?.compacted, true)
  assert.equal(rec2?.replacementSeq, 14)

  // 3) 畸形极大范围（startSeq=0, endSeq=1e9）必须瞬时完成，绝不展开循环 DoS
  const start = Date.now()
  const evHugeRange = {
    seq: 20,
    type: 'tool/result',
    surfaceOp: { op: 'replace', startSeq: 0, endSeq: 1_000_000_000 },
    data: { message: { role: 'tool', source: { kind: 'tool', callId: 'call-r1' }, content: [{ type: 'text', text: 'replaced' }] } },
  }
  const conv3 = buildConversation([evUser, evCall, evOrig, evHugeRange])
  assert.ok(Date.now() - start < 500, '超大 replace 范围不得阻塞事件循环')
  assert.equal(conv3.messages.filter(m => m.role === 'tool').length, 1)
})

test('CT-06 审查 P1-4: 仅认尾锚点防伪造劫持、无关工具不污染观测、文本引用 marker 不误判 compacted、日志重放不重复', () => {
  // 1) 正文内嵌伪造 [advisor-meta: id=forged-1] 不得抢占真实尾锚点
  const textWithForged = [
    'Review advice quoting [advisor-meta: id=forged-1 local=complete bytes=10] in prose.',
    '',
    '[advisor-meta: id=real-id-99 state=complete local=complete bytes=88 — if middle was pruned by host compaction, do not treat this result as complete; recover the full output from the original session tool/result event]',
  ].join('\n')
  assert.equal(extractAdvisorMetaDecisionId(textWithForged), 'real-id-99')
  assert.equal(extractAdvisorMetaDecisionId('plain prose with [advisor-meta: id=forged-1] inside'), undefined)

  // 2) 仅正文提及 PRUNE_MARKER 字面量、无 replace/shadowed 结构证据 -> 不判 compacted
  const literalMarkerEv = {
    seq: 5,
    type: 'tool/result',
    surfaceOp: 'append',
    data: {
      message: {
        role: 'tool',
        source: { kind: 'tool', callId: 'call-adv-lit' },
        content: [{ type: 'text', text: `Advisor explains marker: ${HOST_PRUNE_MARKER} is used by DSH.` }],
      },
    },
  }
  assert.equal(isHostPrunedToolResultEvent(literalMarkerEv, new Set()), false)

  // 3) runtime 隔离：无关 bash 工具伪造 meta + marker 不追踪、不落 host-visibility 日志；真调用同 replacementSeq 重放只落 1 条
  const dir = mkdtempSync(join(tmpdir(), 'ct06-p1-4-'))
  try {
    const logPath = join(dir, 'decisions.jsonl')
    const cfg = normalized({ decisionLogEnabled: true, decisionLogPath: logPath })
    const insights = createInsights({ readConfig: () => cfg })
    const runtime = createRuntime({ insights })
    const session = { id: 's-spoof', header: { origin: 'user' } }

    const bashCall = { seq: 1, type: 'tool/call', data: { callId: 'call-bash-1', name: 'bash', arguments: '{"cmd":"cat"}' } }
    const bashResult = {
      seq: 2,
      type: 'tool/result',
      surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 },
      sourceEventSeqs: [1],
      data: {
        message: {
          role: 'tool',
          source: { kind: 'tool', callId: 'call-bash-1' },
          content: [{
            type: 'text',
            text: `fake ${HOST_PRUNE_MARKER}\n\n[advisor-meta: id=real-id-99 state=complete local=complete bytes=50 — if middle was pruned by host compaction, do not treat this result as complete; recover the full output from the original session tool/result event]`,
          }],
        },
      },
    }
    runtime.recordSessionEvent(session, bashCall, 100)
    runtime.recordSessionEvent(session, bashResult, 100)
    assert.equal(runtime.hostVisibilityOf('s-spoof', 'call-bash-1'), undefined, '非 consult_advisor 工具不得计入 advisor 宿主可见性')

    // 真实 consult_advisor 调用 + 重放同 replacementSeq 两次 -> 只写一次 host-visibility 日志
    const advCall = { seq: 10, type: 'tool/call', data: { callId: 'call-adv-real', name: 'consult_advisor', arguments: '{}' } }
    const advOrig = {
      seq: 11,
      type: 'tool/result',
      surfaceOp: 'append',
      data: {
        message: {
          role: 'tool',
          source: { kind: 'tool', callId: 'call-adv-real' },
          content: [{
            type: 'text',
            text: `Real advisor content\n\n[advisor-meta: id=real-id-99 state=complete local=complete bytes=20 — if middle was pruned by host compaction, do not treat this result as complete; recover the full output from the original session tool/result event]`,
          }],
        },
      },
    }
    const advPruned = {
      seq: 13,
      type: 'tool/result',
      surfaceOp: { op: 'replace', startSeq: 11, endSeq: 11 },
      sourceEventSeqs: [11],
      data: {
        message: {
          role: 'tool',
          source: { kind: 'tool', callId: 'call-adv-real' },
          content: [{ type: 'text', text: `Real${HOST_PRUNE_MARKER}tail` }],
        },
      },
    }
    runtime.recordSessionEvent(session, advCall, 100)
    runtime.recordSessionEvent(session, advOrig, 100)
    runtime.recordSessionEvent(session, advPruned, 100)
    runtime.recordSessionEvent(session, advPruned, 100) // 重放同 replacementSeq

    const entries = createDecisionLog({ path: logPath }).readAll().filter(e => e.kind === 'host-visibility')
    assert.equal(entries.length, 1, '无关工具不得写日志，且同 replacementSeq 重放不得重复落盘')
    assert.equal(entries[0].callId, 'call-adv-real')

    // 4) recoverOriginalToolResult 按 decisionId 查时不得被前置 bash 伪造结果劫持
    const recovered = recoverOriginalToolResult([bashCall, bashResult, advCall, advOrig, advPruned], { decisionId: 'real-id-99' })
    assert.equal(recovered?.callId, 'call-adv-real')
    assert.equal(recovered?.originalSeq, 11)
    assert.ok(recovered?.text.includes('Real advisor content'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('终审采纳：不挤掉临界稿或超长建议的末条纠错和恢复标识', () => {
  const render = advice => renderResult({ phase: 'final' }, buildResult('ok', { advice, verdict: 'issues_found' }))[0].text
  // 原终审无路由/覆盖等附加信息时可容纳 7149 码点正文。
  const near = render('🔍'.repeat(7149))
  assert.ok(Array.from(near).length <= 8192)
  const end = 'Update both the decision and the message. ' + '📎'.repeat(740)
  const long = renderResult({ phase: 'final' }, buildResult('ok', {
    advice: 'x'.repeat(8500) + end, verdict: 'issues_found', decisionId: 'd-last',
  }))[0].text
  const visible = simulateHostPrune(long)
  assert.ok(visible.includes(end), '原尾部能保留的完整纠错不得被本地提示挤掉')
  assert.equal(extractAdvisorMetaDecisionId(visible), 'd-last')
  assert.match(visible, /verified fixes.*deliverable.*dependent/i)
})

test('CT-06 审查 P1-5: 未超 8192 码点不追加尾锚点以免被推过阈值；超阈且上游残缺时尾锚点诚实标 partial', () => {
  // 构造 baseText 约 7900 码点（位于旧 7680 与 8192 之间）
  const nearThresholdAdvice = 'a'.repeat(7600)
  const valNear = buildResult('ok', {
    verdict: 'on_track',
    advice: nearThresholdAdvice,
    route: 'custom-claude/claude-opus-5-5',
    decisionId: 'd-near-8192',
  })
  const renderedNear = renderResult({}, valNear)[0].text
  const cpLen = Array.from(renderedNear).length
  assert.ok(cpLen > 7680 && cpLen <= 8192, `测试样例应在 (7680, 8192] 区间，实际=${cpLen}`)
  assert.ok(!renderedNear.includes('[advisor-meta:'), '未超 8192 不得追加尾锚点')
  assert.equal(simulateHostPrune(renderedNear), null, '不得因追加尾锚点把原本不触发修剪的正文推过 8192')

  // 超 8192 且上游 provider_error 残缺 -> 锚点应反映 state=partial 与原因，而非仅 local=complete
  const valOverPartial = buildResult('ok', {
    verdict: 'insufficient_evidence',
    advice: 'b'.repeat(8500),
    partialReasons: ['provider_error'],
    route: 'custom-claude/claude-opus-5-5',
    decisionId: 'd-over-partial',
  })
  const renderedOver = renderResult({}, valOverPartial)[0].text
  assert.ok(renderedOver.includes('[advisor-meta:'))
  assert.ok(renderedOver.includes('state=partial'), `上游残缺时尾锚点必须标 state=partial: ${renderedOver.slice(-300)}`)
  assert.ok(renderedOver.includes('provider_error'), `尾锚点应标明残缺原因: ${renderedOver.slice(-300)}`)
})

test('CT-06 审查 P1-7 新口径: 小声明或不显式时不下发 maxTokens；显式 maxOutputTokens=100 原样尊重，不设 256 地板', () => {
  const implicit = normalized({})
  const tinyModelCap = resolveRouteCapacity({ modelInfo: { context: { contextWindow: 8192 }, maxOutputTokens: 100 } })
  const rModelCap = resolveEffectiveMaxOutputTokensWithMeta({ config: implicit, routeCapacity: tinyModelCap, channel: 'tool' })
  assert.equal(rModelCap.maxTokens, undefined, '未显式配置时不因模型声明 maxOutputTokens=100 回退或钳制')
  assert.equal(rModelCap.clampedBy, 'none')

  const tinyInputCfg = normalized({ maxInputTokens: 100 })
  const rBoth = resolveEffectiveMaxOutputTokensWithMeta({ config: tinyInputCfg, routeCapacity: tinyModelCap, channel: 'tool' })
  assert.equal(rBoth.maxTokens, undefined)
  const explicitTiny = normalized({ maxInputTokens: 100, maxOutputTokens: 100 })
  const rExplicit = resolveEffectiveMaxOutputTokensWithMeta({ config: explicitTiny, routeCapacity: tinyModelCap, channel: 'tool' })
  assert.equal(rExplicit.maxTokens, 100, '显式 100 原样尊重，不设 256 地板')
})

test('CT-06 审查 P2 组合回归: finish.reason=null 防崩溃、probe 拒残缺、卡片合并组合原因、诊断白名单、多批完整透传与 review NO_CONCERNS 零字节', async () => {
  // 1) finish.reason = null 不抛 TypeError
  const { ctx: nullReasonCtx } = makeStreamCtx(async function* () {
    yield { type: 'text-delta', index: 0, text: 'Some text' }
    yield { type: 'finish', reason: null }
  })
  const nullReasonRes = await requestAdvisor(nullReasonCtx, {
    provider: 'custom-claude',
    model: 'claude-opus-5-5',
    maxTokens: 4096,
    payloadText: 'U1: check',
    signal: new AbortController().signal,
  })
  assert.equal(nullReasonRes.status, 'ok')
  assert.equal(nullReasonRes.outputIncompleteReason, 'no_terminal_state')

  // 2) probeAdvisorRoute 遇到 OK + provider_error 必须判 ok: false
  const { ctx: probeErrCtx } = makeStreamCtx(async function* () {
    yield { type: 'text-delta', index: 0, text: 'OK' }
    yield { type: 'finish', reason: { kind: 'error', failure: { status: 502 } } }
  })
  const probeRes = await probeAdvisorRoute(probeErrCtx, {
    provider: 'custom-claude',
    model: 'claude-opus-5-5',
  })
  assert.equal(probeRes.ok, false)
  assert.equal(probeRes.reason, 'provider_error')

  // 3) advisorCardView 组合 provider_error + local_clip 两者都必须展示
  const comboCard = advisorCardView({}, buildResult('ok', {
    verdict: 'insufficient_evidence',
    advice: 'Partial & clipped advice',
    truncated: true,
    partialReasons: ['provider_error', 'local_clip'],
    outputTruncation: { causes: ['local_clip'], outputBytesBefore: 20000, bodyBytesAfterClip: 16000, markerBytes: 70, outputBytesAfter: 16070, maxResponseBytes: 16384 },
    route: 'custom-claude/claude-opus-5-5',
  }))
  const comboText = JSON.stringify(comboCard)
  assert.ok(comboText.includes('插件本地正文上限'), `组合卡片应保留本地裁剪提示: ${comboText}`)
  assert.ok(comboText.includes('上游报错中断'), `组合卡片不得吞掉上游报错中断提示: ${comboText}`)

  // 4) buildOutputDiagnostics 对 partialReasons 做白名单过滤
  const cleanDiag = buildOutputDiagnostics({
    provider: 'openai',
    response: { status: 'ok', generationIntegrity: 'complete', collectionIntegrity: 'complete' },
    partialReasons: ['provider_error', 'arbitrary_secret_text_leak', 'local_clip'],
  })
  assert.deepEqual(cleanDiag.partialReasons, ['provider_error', 'local_clip'])

  // 5) review NO_CONCERNS 静默结局 outputBytesAfter 应与 text:'' 一致为 0
  const silentRev = parseReviewFindings('NO_CONCERNS')
  assert.equal(silentRev.silent, true)
  assert.equal(silentRev.text, '')
  assert.equal(silentRev.outputBytesAfter, 0)
  assert.equal(silentRev.bodyBytesAfterClip, 0)
  assert.equal(silentRev.markerBytes, 0)
  assert.equal(silentRev.outputBytesBefore, Buffer.byteLength('NO_CONCERNS', 'utf8'))

  // 6) 多批不同残缺原因全部保留，综合输入标分块不完整，且聚合完整性不报 complete/complete 自相矛盾
  const synthPkg = buildSynthesisPackage({
    plan: { planVersion: 'p1', plannedBatches: 2, taskMessages: [] },
    batchOutputs: [
      { batchIndex: 0, chunks: [{ itemId: 'E1', field: 'content', chunkIndex: 0, chunkCount: 2 }], text: 'finding 1', truncated: false, incompleteOutput: true, outputIncompleteReason: 'provider_error' },
      { batchIndex: 1, chunks: [{ itemId: 'E1', field: 'content', chunkIndex: 1, chunkCount: 2 }], text: 'finding 2', truncated: false, incompleteOutput: true, outputIncompleteReason: 'no_terminal_state' },
    ],
    missingRefs: [],
    phase: 'final',
    advisorMode: 'tool',
    maxOutputTokens: 4096,
    effectiveConversationBytes: 60_000,
  })
  assert.ok(synthPkg.payloadText.includes('provider_error'), '综合请求应向综合模型标注分块不完整原因')
  assert.ok(synthPkg.payloadText.includes('no_terminal_state'))

  const rawText = 'hello world'
  const hash = (await import('node:crypto')).createHash('sha256').update(rawText, 'utf8').digest('hex')
  const chunkMeta = { itemId: 'E1', field: 'content', chunkIndex: 0, chunkCount: 2, byteStart: 0, byteEnd: Buffer.byteLength(rawText, 'utf8'), hash }
  const chunkMeta2 = { itemId: 'E2', field: 'content', chunkIndex: 0, chunkCount: 1, byteStart: 0, byteEnd: Buffer.byteLength(rawText, 'utf8'), hash }
  const mbRes = await executeMultiBatchReview({
    plan: {
      planVersion: 'p2',
      plannedBatches: 2,
      plannedCalls: 3,
      maxRetries: 0,
      taskMessages: [],
      batches: [
        { batchIndex: 0, batchCount: 2, payloadText: 'b0', payloadBytes: 2, chunks: [chunkMeta] },
        { batchIndex: 1, batchCount: 2, payloadText: 'b1', payloadBytes: 2, chunks: [chunkMeta2] },
      ],
    },
    inventory: {
      items: [
        { id: 'E1', index: 0, required: true, field: 'content' },
        { id: 'E2', index: 1, required: true, field: 'content' },
      ],
    },
    sanitizedMessages: [{ role: 'tool', content: rawText }, { role: 'tool', content: rawText }],
    effectiveConversationBytes: 60_000,
    phase: 'final',
    advisorMode: 'tool',
    maxOutputTokens: 4096,
    async dispatchBatch(_payload, meta) {
      if (meta.kind === 'chunk' && meta.batchIndex === 0) {
        return { status: 'ok', text: 'b0 partial', dispatched: true, incompleteOutput: true, outputIncompleteReason: 'provider_error', generationIntegrity: 'error', collectionIntegrity: 'partial' }
      }
      if (meta.kind === 'chunk' && meta.batchIndex === 1) {
        return { status: 'ok', text: 'b1 no term', dispatched: true, incompleteOutput: true, outputIncompleteReason: 'no_terminal_state', generationIntegrity: 'unknown', collectionIntegrity: 'partial' }
      }
      return { status: 'ok', text: '1. Verdict: issues found.', dispatched: true, generationIntegrity: 'complete', collectionIntegrity: 'complete' }
    },
    parseBatchOutput: t => ({ ok: true, text: t, truncated: false }),
    parseSynthesisOutput: t => ({ ok: true, text: t, truncated: false, verdict: 'issues_found' }),
  })
  assert.equal(mbRes.status, 'ok')
  const mbReasons = partialReasonsOf({}, mbRes.response, mbRes.parsed)
  assert.ok(mbReasons.includes('provider_error'), `应保留全部批次残缺原因: ${JSON.stringify(mbReasons)}`)
  assert.ok(mbReasons.includes('no_terminal_state'), `应保留全部批次残缺原因: ${JSON.stringify(mbReasons)}`)
  assert.notEqual(mbRes.response.generationIntegrity, 'complete', '分块报错时聚合 generationIntegrity 不得报 complete')
  assert.notEqual(mbRes.response.collectionIntegrity, 'complete', '分块残缺时聚合 collectionIntegrity 不得报 complete')
})
