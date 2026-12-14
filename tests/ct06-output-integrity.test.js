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
import { parseAuditOpinion } from '../src/audit-protocol.js'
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
  HOST_PRUNE_MARKER,
  recoverOriginalToolResult,
} from '../src/output-integrity.js'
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

test('CT-06 P1-3: 区分无配置/动态推理/audit 动态/旧版持久化 2048/用户显式上限，保留显式值且与 prepareCall.maxTokens 一致', async () => {
  const thinkingCap = resolveRouteCapacity({
    modelInfo: {
      context: { contextWindow: 1_000_000 },
      reasoning: { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'high' },
    },
  })
  const plainCap = resolveRouteCapacity({
    modelInfo: { context: { contextWindow: 200_000 } },
  })

  // 1) 无配置普通模型 -> default (4096)
  const implicit = normalized({})
  const rDefault = resolveEffectiveMaxOutputTokensWithMeta({ config: implicit, routeCapacity: plainCap, channel: 'tool' })
  assert.equal(rDefault.maxTokens, 4096)
  assert.equal(rDefault.source, 'default')
  assert.equal(rDefault.legacyMigrationHint, false)

  // 2) 无配置思考模型高推理 -> dynamic_reasoning (16384)
  const rDynamic = resolveEffectiveMaxOutputTokensWithMeta({ config: implicit, routeCapacity: thinkingCap, reasoningEffort: 'high', channel: 'tool' })
  assert.equal(rDynamic.maxTokens, 16384)
  assert.equal(rDynamic.source, 'dynamic_reasoning')
  assert.equal(rDynamic.legacyMigrationHint, false)

  // 3) 无配置普通模型 audit -> dynamic_audit (8192)
  const rAudit = resolveEffectiveMaxOutputTokensWithMeta({ config: implicit, routeCapacity: plainCap, channel: 'audit' })
  assert.equal(rAudit.maxTokens, 8192)
  assert.equal(rAudit.source, 'dynamic_audit')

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
  assert.equal(rLegacy.dynamicCandidate, 16384)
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
    refinement: '跟进建议：' + '补充验证步骤。'.repeat(300),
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
    maxOutputTokensSource: 'dynamic_reasoning',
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
  assert.equal(diag.maxOutputTokensSource, 'dynamic_reasoning')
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
  assert.ok(statusText.includes('maxOut=2048 (legacy_persisted_2048'), `应展示实际 2048 与来源: ${statusText}`)
  assert.ok(statusText.includes('remove maxOutputTokens'), '应提示移除旧配置以启用动态默认')

  const card = advisorCardView({}, buildResult('ok', {
    verdict: 'insufficient_evidence',
    advice: 'Partial advice captured before stream broke.',
    partialReasons: ['provider_error'],
    route: 'custom-claude/claude-opus-5-5',
  }))
  const cardText = JSON.stringify(card)
  assert.ok(cardText.includes('上游报错中断'), `卡片应明确展示上游报错中断而非模型截断: ${cardText}`)
})
