import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { requestAdvisor } from '../src/advisor-client.js'
import { parseAdvisorOutput } from '../src/advisor-protocol.js'
import { createAuditHook } from '../src/audit.js'
import { createAuditState } from '../src/advisor-state.js'
import { parseAuditOpinion } from '../src/audit-protocol.js'
import { buildSynthesisPayload, executeMultiBatchReview } from '../src/batch-review.js'
import { planMultiBatchReview, splitUtf8ByStructure, verifyBatchCoverage } from '../src/chunk-planner.js'
import { normalizeConfig } from '../src/config.js'
import { computeEvidenceBudget, resolveRouteCapacity } from '../src/context-budget.js'
import { boundSessionEvents, buildConversation } from '../src/conversation.js'
import { createDecisionLog } from '../src/decision-log.js'
import { advisorCardView } from '../src/dsh-go/views.js'
import { buildEvidenceInventory } from '../src/evidence-inventory.js'
import { createFinalReviewHook } from '../src/final-review.js'
import { createInsights } from '../src/insights.js'
import { prepareAdvisorOutbound } from '../src/outbound.js'
import { createProactivePreStep } from '../src/proactive.js'
import { buildResult, OUTPUT_SCHEMA, renderResult } from '../src/result.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'

const BASE_CONFIG = normalizeConfig({
  enabled: true,
  provider: 'openai',
  model: 'gpt-advisor',
  confirmBeforeSend: false,
  maxConversationBytes: 120_000,
  maxOutputTokens: 2048,
}).config

function makeExec(sessionId = 's-cov', turn = 1) {
  return {
    agent: {
      session: { id: sessionId, header: { origin: 'user' } },
      model: { current: () => ({ provider: 'deepseek', model: 'main' }) },
    },
    modelSelection: { provider: 'deepseek', model: 'main' },
    signal: new AbortController().signal,
    turn,
  }
}

function makeToolCtx({ events, advisorHandler, modelsByProvider, askAnswer }) {
  const sent = []
  return {
    sent,
    get(name) {
      if (name === 'sessionQuery') {
        return {
          async observeSession() {
            return { events, dispose() {} }
          },
        }
      }
      return undefined
    },
    logger: { info() {}, warn() {}, error() {} },
    userQuestions: {
      async ask(req) {
        if (typeof askAnswer === 'function') return askAnswer(req)
        return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] }
      },
    },
    llm: {
      listProviders() {
        return Object.keys(modelsByProvider ?? {}).map(id => ({ id, name: id }))
      },
      async listModels(provider) {
        return modelsByProvider?.[provider] ?? []
      },
      async prepareCall(cfg) {
        return {
          config: { ...cfg },
          async *stream(req) {
            sent.push(req)
            if (typeof advisorHandler === 'function') {
              yield* advisorHandler(req, sent.length)
              return
            }
            yield { type: 'text-delta', index: 0, text: '1. Requirements met.\n2. No blocking issues.' }
            yield { type: 'usage', usage: { inputTokens: 200, outputTokens: 50, totalTokens: 250 } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
}

// =========================================================================
// T01 + §1.1 离线对照实验：3/20/100 KB 工具参数，30/100/500 KB 正文
// =========================================================================

test('T01 + §1.1：总预算充足时 3/20/100 KB 参数与 30/100 KB 正文首中尾逐字节保留且只派发一次', async () => {
  // 1) §1.1 组一 & 组二：120 KB 预算下 3 KB write 参数与 30 KB read 正文尾部不丢
  const arg3k = `HEAD_ARG_${'a'.repeat(1500)}_MID_ARG_${'b'.repeat(1500)}_END_ARG`
  const body30k = `HEAD_BODY_${'c'.repeat(15000)}_MID_BODY_${'d'.repeat(15000)}_END_BODY`
  const events120 = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '核对完整参数与文件正文' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: JSON.stringify({ path: 'doc.md', content: arg3k }) } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'written' }] } } },
    { seq: 5, type: 'tool/call', data: { callId: 'c2', name: 'read', arguments: JSON.stringify({ path: 'doc.md' }) } },
    { seq: 6, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c2' }, content: [{ type: 'text', text: body30k }] } } },
  ]
  const ctx120 = makeToolCtx({ events: events120 })
  const tool120 = createTool(ctx120, BASE_CONFIG, createRuntime())
  const res120 = await tool120.execute({ phase: 'final', focus: '检查尾部' }, makeExec('s-t01-a'))
  assert.equal(res120.status, 'ok')
  assert.equal(ctx120.sent.length, 1, '装得下时只派发一次')
  assert.equal(res120.payloadTruncated, undefined)
  assert.equal(res120.coverage?.status, 'complete')
  const sentText = ctx120.sent[0].messages[0].content[0].text
  for (const marker of ['HEAD_ARG_', '_MID_ARG_', '_END_ARG', 'HEAD_BODY_', '_MID_BODY_', '_END_BODY']) {
    assert.ok(sentText.includes(marker), `最终请求必须包含标记 ${marker}`)
  }

  // 2) 100 KB 工具参数 + 100 KB 正文在 240 KB 预算下同样零裁剪（超越 64 KB / 128 KB 软参考后借用剩余空间）
  const arg100k = `A_START_${'x'.repeat(50_000)}_A_MID_${'y'.repeat(50_000)}_A_END`
  const body100k = `B_START_${'p'.repeat(50_000)}_B_MID_${'q'.repeat(50_000)}_B_END`
  const out240 = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '请全量核对' },
    { role: 'tool', name: 'write', argsData: { path: 'big.txt', content: arg100k }, content: body100k },
  ], {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 240_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(out240.blocked, false)
  assert.equal(out240.payloadTruncated, false)
  assert.equal(out240.coverage.status, 'complete')
  assert.ok(out240.payloadText.includes(arg100k), '100 KB 参数应逐字节完整匹配脱敏候选')
  assert.ok(out240.payloadText.includes(body100k), '100 KB 正文应逐字节完整匹配脱敏候选')

  // 3) 500 KB 正文在 120 KB 窗口下显式报告缺口并标记可分块
  const body500k = `S500_${'m'.repeat(500_000)}_E500`
  const out500 = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '核对 500 KB 大文件' },
    { role: 'tool', name: 'read', content: body500k },
  ], {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(out500.payloadTruncated, true)
  assert.equal(out500.needsChunking, true)
  assert.equal(out500.coverage.status, 'partial')
  assert.ok(out500.inputTruncation.causes.includes('message_clip'))
})

// =========================================================================
// T02：2,000 / 24,000 字节边界前后 ±1 字节；中文、emoji、嵌套 JSON 重组零乱码
// =========================================================================

test('T02：2000/24000 边界 ±1 字节与中文、emoji、嵌套 JSON 完整保留及分块重组逐字节还原', () => {
  for (const boundary of [2000, 24000]) {
    for (const delta of [-1, 0, 1]) {
      const len = boundary + delta
      const arg = `${'a'.repeat(Math.max(1, len - 12))}_TAIL_${String(len)}`
      const out = prepareAdvisorOutbound([
        { role: 'user', human: true, content: '核对边界' },
        { role: 'tool', name: 'edit', args: arg, content: `${'b'.repeat(Math.max(1, len - 12))}_BODY_${String(len)}` },
      ], {
        contextMode: 'full',
        secretPolicy: 'mask',
        redactBeforeSend: false,
        maxConversationBytes: 120_000,
        maxOutputTokens: 2048,
        phase: 'plan',
        advisorMode: 'review',
      })
      assert.equal(out.payloadTruncated, false, `boundary=${boundary} delta=${delta} 不应被旧固定上限误截`)
      assert.ok(out.payloadText.includes(`_TAIL_${String(len)}`))
      assert.ok(out.payloadText.includes(`_BODY_${String(len)}`))
    }
  }

  // 中文 + 4 字节 emoji + 嵌套 JSON 结构化切分：重组后逐字节一致且无 U+FFFD 乱码
  const nestedJson = JSON.stringify({
    meta: { title: '临床病例分析🧪🔬', notes: '中文字符边界检查🚀'.repeat(400) },
    sections: Array.from({ length: 12 }, (_, i) => ({
      id: `sec-${i}`,
      heading: `第${i + 1}节🩺`,
      body: `内容段${i}_🧬_${'汉'.repeat(300)}`,
    })),
    tail: { sentinel: 'JSON_TAIL_OK_✅' },
  })
  const chunks = splitUtf8ByStructure(nestedJson, 4096, { kind: 'json' })
  assert.ok(chunks.length >= 4)
  let prevEnd = 0
  for (const ch of chunks) {
    assert.equal(ch.byteStart, prevEnd, '分块区间必须首尾相接无间隙')
    assert.ok(!ch.text.includes('\ufffd'), '分块正文不得出现 UTF-8 替换乱码')
    assert.ok(!ch.overlapText.includes('\ufffd'), '重叠上下文不得出现 UTF-8 替换乱码')
    prevEnd = ch.byteEnd
  }
  assert.equal(prevEnd, Buffer.byteLength(nestedJson, 'utf8'))
  const reassembled = chunks.map(c => c.text).join('')
  assert.equal(reassembled, nestedJson, '所有分块按序重组必须与原 JSON 逐字节完全一致')
  assert.deepEqual(JSON.parse(reassembled).tail.sentinel, 'JSON_TAIL_OK_✅')
})

// =========================================================================
// T03：原文跨 64/128 KiB 扫描边界 & 模拟凭据横跨分块边界
// =========================================================================

test('T03：模拟凭据横跨 64/128 KiB 边界及分块边界时 block 阻断、mask 任何分块零残片泄露', () => {
  const synthToken = ['ghp_', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].join('')
  const synthPassword = ['Sup3rS3cret', 'CrossBoundary', 'Passw0rd99!'].join('')
  // 精准将模拟凭据摆在 64 KiB、128 KiB 以及后续分块切点上
  const bigBody = [
    'A'.repeat(65_520),
    `token="${synthToken}"`,
    'B'.repeat(65_500),
    `password="${synthPassword}"`,
    'C'.repeat(40_000),
  ].join('\n')

  const bigArgs = `${'k'.repeat(65_520)} password="${synthPassword}" ${'z'.repeat(20_000)}`

  // 1) block 模式：任一处跨 64/128 KiB 边界凭据都必须整包阻断
  const blockedBody = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '审查大文件' },
    { role: 'tool', name: 'read', content: bigBody },
  ], {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(blockedBody.blocked, true, '跨 64/128 KiB 正文凭据在 block 模式必须阻断')

  const blockedArgs = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '审查大参数' },
    { role: 'tool', name: 'bash', rawArgsText: bigArgs, args: bigArgs.slice(0, 2000), content: 'ok' },
  ], {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(blockedArgs.blocked, true, '跨 64 KiB 裸参数凭据在 block 模式必须阻断')

  // 2) mask 模式 + 分块：先完整脱敏再分块，任何分块（含 overlap）不得出现任何凭据残片
  const masked = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '审查大文件' },
    { role: 'tool', name: 'read', content: bigBody },
  ], {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    maxConversationBytes: 60_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(masked.blocked, false)
  const plan = planMultiBatchReview({
    sanitizedMessages: masked.sanitizedMessages,
    inventory: masked.inventory,
    effectiveConversationBytes: 40_000,
    maxBatches: 10,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(plan.feasible, true)
  assert.ok(plan.batches.length >= 4)
  for (const batch of plan.batches) {
    assert.ok(!batch.payloadText.includes(synthToken), '分块载荷不得含 token 原文')
    assert.ok(!batch.payloadText.includes('CrossBoundary'), '分块载荷不得含密码残片')
    assert.ok(!batch.payloadText.includes('Passw0rd99'), '分块载荷不得含密码尾片')
  }
})

// =========================================================================
// T04：2,000 条以上事件、早期纠正、工具调用与结果跨窗口 → 标源缺口，不虚报覆盖率
// =========================================================================

test('T04：事件超过 2,000 条且早期用户纠正与工具配对缺失时，标未知分母并禁止虚报完整', () => {
  const rawEvents = [
    { seq: 1, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'ORIGIN_TASK' }] } },
    { seq: 2, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'EARLY_CORRECTION_LOST' }] } },
  ]
  for (let i = 0; i < 70; i += 1) {
    rawEvents.push({ seq: 10 + i, type: 'tool/call', data: { callId: `early-${i}`, name: 'read', arguments: JSON.stringify({ path: `f${i}.js` }) } })
  }
  for (let i = 0; i < 2100; i += 1) {
    rawEvents.push({ seq: 100 + i, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: `step ${i}` }] } } })
  }
  for (let i = 0; i < 70; i += 1) {
    rawEvents.push({ seq: 3000 + i, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: `early-${i}` }, content: [{ type: 'text', text: `res ${i}` }] } } })
  }
  rawEvents.push({ seq: 4000, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'LATEST_REQUEST' }] } })

  const bounded = boundSessionEvents(rawEvents, 2000)
  assert.equal(bounded.overflow, true)
  assert.ok(bounded.droppedEvents > 0)
  assert.ok(bounded.droppedHumanMessages >= 1, '应精确计数出窗的早期用户纠正')
  assert.ok(bounded.missingCallBackfills >= 6, '超 64 条回补上限的缺失 tool/call 应被计数')

  const conv = buildConversation(bounded.events)
  assert.ok(conv.messages.some(m => m.callArgsMissing === true), '缺失配对 tool/call 的结果应标记 callArgsMissing')

  const out = prepareAdvisorOutbound(conv.messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
    sourceMeta: {
      overflow: bounded.overflow,
      droppedEvents: bounded.droppedEvents,
      droppedHumanMessages: bounded.droppedHumanMessages,
      missingCallBackfills: bounded.missingCallBackfills,
    },
  })
  assert.equal(out.payloadTruncated, true)
  assert.equal(out.coverage.status, 'partial', '上游事件溢出后绝不得显示 complete')
  assert.equal(out.coverage.unknownDenominator, true, '分母未知时必须标 unknownDenominator')
  assert.ok(out.coverage.gaps.includes('source_overflow'))
  assert.ok(out.coverage.gaps.includes('source_clipped'))
  assert.ok(out.payloadText.includes('Earlier session events exceeded the local event window'))

  // 在未溢出的会话中，中期用户纠正必须与首末人工指令一并保留（P1 优先级）
  const withCorrection = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '最初要求：用方案A' },
    ...Array.from({ length: 12 }, (_, i) => ({ role: 'assistant', content: `冗长日志 ${i} ` + 'z'.repeat(8000) })),
    { role: 'user', human: true, content: 'CRITICAL_USER_CORRECTION：改用方案B且禁止删库' },
    ...Array.from({ length: 12 }, (_, i) => ({ role: 'assistant', content: `后续日志 ${i} ` + 'w'.repeat(8000) })),
    { role: 'user', human: true, content: '最新指令：检查改动' },
  ], {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 60_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.ok(withCorrection.payloadText.includes('最初要求：用方案A'))
  assert.ok(withCorrection.payloadText.includes('CRITICAL_USER_CORRECTION：改用方案B且禁止删库'))
  assert.ok(withCorrection.payloadText.includes('最新指令：检查改动'))
})

// =========================================================================
// T05：120 KB vs 240 KB 对照、模型窗口未知/已知/过小、备用路由窗口更小重算与确认
// =========================================================================

test('T05：§1.1 第三组 120K/240K 对照、模型窗口计算与切换更小备用路由重算确认', async () => {
  // 1) §1.1 第三组：1 条含 END_TOOL 的工具结果 + 7 条各 19,000 字符的助手消息
  const msgsGroup3 = [
    { role: 'user', human: true, content: '请检查工具结果与后续推理' },
    { role: 'tool', name: 'bash', content: 'test passed END_TOOL' },
    ...Array.from({ length: 7 }, (_, i) => ({ role: 'assistant', content: `step-${i}-${'r'.repeat(19_000)}` })),
  ]
  const at120 = prepareAdvisorOutbound(msgsGroup3, {
    contextMode: 'full', secretPolicy: 'mask', redactBeforeSend: false,
    maxConversationBytes: 120_000, maxOutputTokens: 2048, phase: 'final', advisorMode: 'review',
  })
  assert.equal(at120.payloadTruncated, true)
  assert.ok(at120.omittedMessages > 0)
  assert.ok(at120.inputTruncation.causes.includes('budget_trim'))
  assert.ok(at120.payloadText.includes('END_TOOL'), '优先保留关键工具证据，不让后续大助手消息挤掉唯一工具结果')

  const at240 = prepareAdvisorOutbound(msgsGroup3, {
    contextMode: 'full', secretPolicy: 'mask', redactBeforeSend: false,
    maxConversationBytes: 240_000, maxOutputTokens: 2048, phase: 'final', advisorMode: 'review',
  })
  assert.equal(at240.payloadTruncated, false)
  assert.equal(at240.omittedMessages, 0)
  assert.equal(at240.coverage.status, 'complete')
  assert.ok(at240.payloadText.includes('END_TOOL'))

  // 2) 容量公式核对：未知窗口标 estimated；128k 窗口准确扣减；固定开销占满窗口时报告 insufficientCapacity
  const unknownCap = resolveRouteCapacity({ config: { maxInputTokens: 6000 } })
  assert.equal(unknownCap.estimated, true, '旧 maxInputTokens 不得冒充模型上下文窗口')
  assert.equal(unknownCap.contextWindow, 0)

  const budget128k = computeEvidenceBudget({
    capacity: { contextWindow: 128_000, windowSource: 'catalog' },
    systemText: 's'.repeat(6000), // 2000 tokens
    protocolOverheadBytes: 6000,  // 2000 tokens
    imageCount: 0,
    maxOutputTokens: 8000,
    maxConversationBytes: 400_000,
  })
  assert.equal(budget128k.insufficientCapacity, false)
  assert.equal(budget128k.estimated, false)
  assert.ok(budget128k.availableEvidenceTokens > 100_000 && budget128k.availableEvidenceTokens < 110_000)

  const budgetTooSmall = computeEvidenceBudget({
    capacity: { contextWindow: 2048, windowSource: 'route' },
    systemText: 's'.repeat(3000),
    protocolOverheadBytes: 1000,
    maxOutputTokens: 2048,
    maxConversationBytes: 120_000,
  })
  assert.equal(budgetTooSmall.insufficientCapacity, true)
  assert.equal(budgetTooSmall.bottleneck, 'fixed_overhead')

  // 3) 切换更小窗口的备用路由时重新预算并触发确认（T05）
  const confirmCalls = []
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '核对大正文' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'read', arguments: '{}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'D'.repeat(25_000) + '_TAIL_FB' }] } } },
  ]
  const ctxFb = makeToolCtx({
    events,
    modelsByProvider: {
      openai: [{ id: 'gpt-advisor', name: 'Primary', contextWindow: 128_000 }],
      backup: [{ id: 'small-model', name: 'Small', contextWindow: 8_000 }],
    },
    askAnswer(req) {
      confirmCalls.push(req)
      return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] }
    },
    async *advisorHandler(req, callNo) {
      if (callNo === 1) {
        yield { type: 'finish', reason: { kind: 'error', failure: { status: 429, code: 'rate_limit' } } }
        return
      }
      yield { type: 'text-delta', index: 0, text: '1. Checked on smaller fallback route.' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const toolFb = createTool(ctxFb, {
    ...BASE_CONFIG,
    confirmBeforeSend: true,
    fallbackRoute: 'backup/small-model',
  }, createRuntime())
  const resFb = await toolFb.execute({ phase: 'final', focus: '复核' }, makeExec('s-t05-fb'))
  assert.equal(resFb.status, 'ok')
  assert.equal(ctxFb.sent.length, 2)
  assert.equal(confirmCalls.length, 2, '切换更小备用路由前必须再次确认')
  const firstSentBytes = Buffer.byteLength(ctxFb.sent[0].messages[0].content[0].text, 'utf8')
  const secondSentBytes = Buffer.byteLength(ctxFb.sent[1].messages[0].content[0].text, 'utf8')
  assert.ok(secondSentBytes < firstSentBytes, `更小备用路由应重新裁剪（${secondSentBytes} < ${firstSentBytes}）`)
  assert.equal(resFb.payloadTruncated, true, '备用路由重裁后结果必须反映真实截断状态')
  assert.equal(resFb.coverage?.status, 'partial')
})

// =========================================================================
// P1：相同内容只读去重 vs 相同路径不同版本绝不误合并
// =========================================================================

test('P1：相同版本多次只读折叠引用，同路径修改前后不同版本绝不误合并', () => {
  const sameContent = 'line1\nline2\n'.repeat(400) // ~4.8 KB
  const modifiedContent = 'line1\nFIXED_LINE2\n'.repeat(400)
  const msgs = [
    { role: 'user', human: true, content: '修 bug 并核对前后版本' },
    { role: 'tool', name: 'read', args: '{"path":"app.js"}', content: sameContent },
    { role: 'tool', name: 'read', args: '{"path":"app.js"}', content: sameContent },
    { role: 'tool', name: 'read', args: '{"path":"app.js"}', content: sameContent },
    { role: 'tool', name: 'edit', args: '{"path":"app.js"}', content: 'edited app.js' },
    { role: 'tool', name: 'read', args: '{"path":"app.js"}', content: modifiedContent },
  ]
  const inv = buildEvidenceInventory(msgs)
  assert.equal(inv.items[1].duplicateOf, 'E4', '同内容较早读取应指向同内容最晚一次')
  assert.equal(inv.items[2].duplicateOf, 'E4')
  assert.equal(inv.items[3].duplicateOf, undefined, '修改前最后一次读取与修改后内容不同，绝不误合并')
  assert.equal(inv.items[5].duplicateOf, undefined)

  // 触发去重压缩（预算足以装下去重后的两个版本，但装不下 4 份全量副本）
  const out = prepareAdvisorOutbound(msgs, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 13_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(out.payloadTruncated, false)
  assert.equal(out.coverage.status, 'compacted')
  assert.ok(out.payloadText.includes('duplicate of E4'))
  assert.ok(out.payloadText.includes('line1\nline2\n'), '修改前版本必须保留')
  assert.ok(out.payloadText.includes('FIXED_LINE2'), '修改后版本必须保留')
})

// =========================================================================
// T06：改稿删证据、确认后会话更新、摘要隐私档、必要图片丢失
// =========================================================================

test('T06：改稿不借分块恢复删去内容、确认后变更作废、摘要档与缺图不显完整审阅', async () => {
  // 1) 改稿删除证据后即使开启 multiBatchEnabled，也只发用户批准的改稿版本，不标 complete
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '核对大文件' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'read', arguments: '{}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'REMOVED_SECRET_EVIDENCE_' + 'x'.repeat(20_000) }] } } },
  ]
  const ctxEdit = makeToolCtx({
    events,
    askAnswer() {
      return {
        answers: [
          { id: 'consult-advisor-send', selected: ['发送这一次'] },
          { id: 'consult-advisor-edit', selected: [], custom: '只审阅我保留的这一行结论' },
        ],
      }
    },
  })
  const toolEdit = createTool(ctxEdit, {
    ...BASE_CONFIG,
    confirmBeforeSend: true,
    maxConversationBytes: 8_000,
    multiBatchEnabled: true,
  }, createRuntime())
  const resEdit = await toolEdit.execute({ phase: 'final', focus: '核对' }, makeExec('s-t06-edit'))
  assert.equal(resEdit.status, 'ok')
  assert.equal(ctxEdit.sent.length, 1, '改稿后只按批准版本单次派发，严禁借分块复活删去内容')
  assert.ok(!ctxEdit.sent[0].messages[0].content[0].text.includes('REMOVED_SECRET_EVIDENCE_'))
  assert.equal(resEdit.coverage?.status, 'partial')
  assert.ok(resEdit.coverage?.gaps.includes('user_edited'))

  // 2) summary 隐私档排除工具结果 → 单列 privacy_summary 且不显示 complete
  const outSummary = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '核对测试结果' },
    { role: 'tool', name: 'bash', content: 'pytest failed' },
    { role: 'assistant', content: '已完成' },
  ], {
    contextMode: 'full',
    privacyTier: 'summary',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(outSummary.coverage.status, 'partial')
  assert.ok(outSummary.coverage.gaps.includes('privacy_summary'))
  assert.ok(!outSummary.payloadText.includes('pytest failed'))

  // 3) 必要图片丢失（offloaded 或被图片闸门丢弃）→ coverage 不显 complete
  const outImg = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '看这张图 [image]', offloadedImages: 1 },
  ], {
    contextMode: 'full',
    privacyTier: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(outImg.imagesMissing, true)
  assert.equal(outImg.coverage.status, 'partial')
  assert.ok(outImg.coverage.gaps.includes('images_missing'))
})

// =========================================================================
// T07 + T08 + T09：P2 多批分块覆盖核对、综合截断、证据不足、额度预检与取消
// =========================================================================

test('T07：本地覆盖核对准确处理漏块、重复、乱序、重叠、错版本与有限重试', async () => {
  const bigBody = Array.from({ length: 60 }, (_, i) => `Section ${i}: ${'k'.repeat(400)}`).join('\n')
  const msgs = [
    { role: 'user', human: true, content: '逐段审查全文' },
    { role: 'tool', name: 'read', content: bigBody },
  ]
  const inv = buildEvidenceInventory(msgs)
  const plan = planMultiBatchReview({
    sanitizedMessages: msgs,
    inventory: inv,
    effectiveConversationBytes: 9_000,
    maxBatches: 10,
    maxChunkRetries: 1,
    maxOutputTokens: 1024,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(plan.feasible, true)
  assert.ok(plan.batches.length >= 3)

  // 1) 缺第 2 块 + 重复第 1 块 + 乱序 + 错误版本交付 → 精确定位缺块，绝不误报 complete
  const deliveriesPartial = [
    { planVersion: plan.planVersion, responseOk: true, chunks: plan.batches[2].chunks }, // 乱序
    { planVersion: plan.planVersion, responseOk: true, chunks: plan.batches[0].chunks },
    { planVersion: plan.planVersion, responseOk: true, chunks: plan.batches[0].chunks }, // 重复
    { planVersion: 'bp1-wrongversion', responseOk: true, chunks: plan.batches[1].chunks }, // 错版本
  ]
  const checkPartial = verifyBatchCoverage(inv, plan, deliveriesPartial)
  assert.equal(checkPartial.complete, false)
  assert.ok(checkPartial.rejectedDeliveries >= 1)
  assert.ok(checkPartial.missingRefs.some(r => r.startsWith('E2#')))

  // 2) 重叠区间不重复计数（coveredBytesTotal 绝不超过 expectedBytesTotal）
  const c0 = plan.batches[0].chunks[0]
  const overlapping = [
    { planVersion: plan.planVersion, responseOk: true, chunks: [c0] },
    {
      planVersion: plan.planVersion,
      responseOk: true,
      chunks: [{ ...c0, byteStart: Math.floor(c0.byteEnd / 2), byteEnd: c0.byteEnd }],
    },
  ]
  const checkOverlap = verifyBatchCoverage(inv, plan, overlapping)
  assert.ok(checkOverlap.coveredBytesTotal <= checkOverlap.expectedBytesTotal, '重叠字节不得重复计数')

  // 3) 单批首试超时、补发一次成功 → 最终全部覆盖且补发有上限
  let batch1Attempts = 0
  const execRes = await executeMultiBatchReview({
    plan,
    inventory: inv,
    sanitizedMessages: msgs,
    effectiveConversationBytes: 9_000,
    phase: 'final',
    advisorMode: 'review',
    maxOutputTokens: 1024,
    dispatchBatch: async (_payload, meta) => {
      if (meta.kind === 'chunk' && meta.batchIndex === 1) {
        batch1Attempts += 1
        if (batch1Attempts === 1) return { status: 'timeout', reason: 'request_timeout', dispatched: true }
      }
      return {
        status: 'ok',
        text: meta.kind === 'synthesis' ? '1. Synthesized cleanly.\n2. All chunks verified.' : `Finding for batch ${meta.batchIndex}`,
        dispatched: true,
        payloadBytes: 2000,
        usage: { inputTokens: 100, outputTokens: 30, totalTokens: 130 },
      }
    },
    parseBatchOutput: t => parseAdvisorOutput(t),
    parseSynthesisOutput: t => parseAdvisorOutput(t),
  })
  assert.equal(execRes.status, 'ok')
  assert.equal(batch1Attempts, 2, '仅补发失败的第 2 批一次')
  assert.equal(execRes.coverageCheck.complete, true)
  assert.equal(execRes.batchSummary.synthesized, true)
  assert.equal(execRes.totalDispatches, plan.batches.length + 2, '真实派发数含 1 次重试与 1 次综合')
})

test('T08 + T09：500KB 多批完成、综合截断降级 partial、额度规划提前报缺口与取消释放预占', async () => {
  // 1) T08：500 KB 材料在受控小窗口下开启 multiBatchEnabled 完成分批与综合；综合 max_tokens 截断时绝不标 chunked_complete
  const text500k = Array.from({ length: 250 }, (_, i) => `Paragraph ${i}: ${'v'.repeat(2000)}`).join('\n')
  const events500 = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '全量审阅 500 KB 材料' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'read', arguments: '{}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: text500k }] } } },
  ]

  // 1a) 完整无截断 → chunked_complete
  const ctxFullBatch = makeToolCtx({
    events: events500,
    async *advisorHandler(req, callNo) {
      const isSynth = req.messages[0].content[0].text.includes('Multi-batch synthesis')
      yield { type: 'text-delta', index: 0, text: isSynth ? '1. All requirements met across all batches.\n2. No conflicts.' : `Batch #${callNo} ok.` }
      yield { type: 'usage', usage: { inputTokens: 1000, outputTokens: 100, totalTokens: 1100 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const runtimeFull = createRuntime()
  const toolFull = createTool(ctxFullBatch, {
    ...BASE_CONFIG,
    maxConversationBytes: 120_000,
    multiBatchEnabled: true,
    maxBatchesPerReview: 8,
    maxConsultationsPerTurn: 10,
  }, runtimeFull)
  const resFull = await toolFull.execute({ phase: 'final', focus: '全量核对' }, makeExec('s-t08-ok'))
  assert.equal(resFull.status, 'ok')
  assert.equal(resFull.coverage?.status, 'chunked_complete', '全部分块覆盖且综合未截断应标 chunked_complete')
  assert.equal(resFull.coverage?.synthesized, true)
  assert.ok(ctxFullBatch.sent.length >= 5, '500 KB 在 120 KB 窗下应分多批 + 1 次综合')
  // 校验多批分账：runtime 统计的累计 token 必须等于每次物理派发之和（绝不双计 chunk token）
  const expectedTotalTokens = ctxFullBatch.sent.length * 1100
  assert.equal(resFull.usage?.totalTokens, expectedTotalTokens, '返回给主模型的总用量应等于所有物理派发之和')
  const sessionUsage = runtimeFull.sessionUsageOf('s-t08-ok')
  assert.equal(sessionUsage?.totalTokens, expectedTotalTokens, '运行时账本绝不得对 chunk token 重复记账')
  assert.equal(sessionUsage?.totalCalls, ctxFullBatch.sent.length, '运行时调用次数必须与实际物理派发次数一致')

  // 1b) 分块全回但综合 max_tokens 截断 → 必须降级为 partial + outputTruncation，不给 chunked_complete
  const ctxTruncSynth = makeToolCtx({
    events: events500,
    async *advisorHandler(req, callNo) {
      const isSynth = req.messages[0].content[0].text.includes('Multi-batch synthesis')
      yield { type: 'text-delta', index: 0, text: isSynth ? '1. Partial synthesis cut off...' : `Batch #${callNo} ok.` }
      yield { type: 'finish', reason: { kind: isSynth ? 'max-tokens' : 'stop' } }
    },
  })
  const toolTrunc = createTool(ctxTruncSynth, {
    ...BASE_CONFIG,
    maxConversationBytes: 120_000,
    multiBatchEnabled: true,
    maxBatchesPerReview: 8,
    maxConsultationsPerTurn: 10,
  }, createRuntime())
  const resTrunc = await toolTrunc.execute({ phase: 'final', focus: '全量核对' }, makeExec('s-t08-trunc'))
  assert.equal(resTrunc.status, 'ok')
  assert.equal(resTrunc.partial, true)
  assert.ok(resTrunc.partialReasons.includes('max_tokens'))
  assert.equal(resTrunc.coverage?.status, 'partial', '综合输出截断绝不得标 chunked_complete')
  assert.ok(resTrunc.coverage?.gaps.includes('synthesis_truncated'))
  assert.deepEqual(resTrunc.outputTruncation?.causes, ['max_tokens'])

  // 2) T09：只剩 3 次额度但计划需要 4+ 次（缺综合调用额度）→ 规划期提前识别，不走多批，只做单次调用并标 batch_budget_insufficient
  const tmpDir = mkdtempSync(join(tmpdir(), 'ca-t09-'))
  try {
    const cfgQuota = normalizeConfig({
      ...BASE_CONFIG,
      maxConversationBytes: 120_000,
      multiBatchEnabled: true,
      maxBatchesPerReview: 8,
      maxConsultationsPerTurn: 3, // 需要 >4 次（至少 5 批 + 1 综合），本轮只剩 3 次
      decisionLogEnabled: true,
      decisionLogPath: join(tmpDir, 'decisions.jsonl'),
    }).config
    const ctxQuota = makeToolCtx({ events: events500 })
    const insightsQuota = createInsights({ readConfig: () => cfgQuota })
    const runtimeQuota = createRuntime({ insights: insightsQuota })
    const toolQuota = createTool(ctxQuota, cfgQuota, runtimeQuota)
    const resQuota = await toolQuota.execute({ phase: 'final', focus: '检查额度' }, makeExec('s-t09-quota'))
    assert.equal(resQuota.status, 'ok')
    assert.equal(ctxQuota.sent.length, 1, '额度不够分批+综合时不得盲发多批')
    assert.equal(resQuota.coverage?.status, 'partial')
    assert.ok(resQuota.coverage?.gaps.includes('batch_budget_insufficient'))
    assert.equal(insightsQuota.budget.pendingCount(), 0, '结束后不得残留未结算预占')
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }

  // 3) T09：中途取消停止后续批次并释放全部预占
  const ac = new AbortController()
  const msgsCancel = [
    { role: 'user', human: true, content: '审阅' },
    { role: 'tool', name: 'read', content: 'z'.repeat(25_000) },
  ]
  const invCancel = buildEvidenceInventory(msgsCancel)
  const planCancel = planMultiBatchReview({
    sanitizedMessages: msgsCancel,
    inventory: invCancel,
    effectiveConversationBytes: 8_000,
    maxBatches: 8,
    maxOutputTokens: 1024,
    phase: 'final',
    advisorMode: 'review',
  })
  let callsBeforeCancel = 0
  const cancelRes = await executeMultiBatchReview({
    plan: planCancel,
    inventory: invCancel,
    sanitizedMessages: msgsCancel,
    effectiveConversationBytes: 8_000,
    phase: 'final',
    advisorMode: 'review',
    maxOutputTokens: 1024,
    signal: ac.signal,
    dispatchBatch: async () => {
      callsBeforeCancel += 1
      if (callsBeforeCancel === 1) ac.abort()
      return { status: 'ok', text: 'batch 1', dispatched: true }
    },
    parseBatchOutput: t => parseAdvisorOutput(t),
    parseSynthesisOutput: t => parseAdvisorOutput(t),
  })
  assert.equal(cancelRes.status, 'cancelled')
  assert.equal(callsBeforeCancel, 1, '取消后必须立即停止后续批次与综合调用')
})

// =========================================================================
// T10 + 输出截断全链路：四通道、日志无自由文本、工具卡展示与输出上限可配化
// =========================================================================

test('T10 + 输出截断：四通道、决策日志零自由文本、工具卡状态与输出截断修复', async () => {
  // 1) 配置解耦：未显式配置 maxInputTokens 时允许 maxOutputTokens > 6000，maxResponseBytes 可放宽
  const raised = normalizeConfig({
    enabled: true,
    provider: 'openai',
    model: 'gpt-advisor',
    maxOutputTokens: 8192,
    maxResponseBytes: 65536,
  })
  assert.equal(raised.ok, true, '提高 maxOutputTokens 至 8192 不应被历史默认 maxInputTokens=6000 拦下')
  assert.equal(raised.config.maxOutputTokens, 8192)
  assert.equal(raised.config.maxResponseBytes, 65536)

  // 20 KB 中文建议在默认 16 KiB 下触发 local_clip，而在 maxResponseBytes=32768 下完整保留
  const cn20k = '中文建议细节。'.repeat(1000) // ~21 KB
  const clipped16k = parseAdvisorOutput(cn20k)
  assert.equal(clipped16k.truncated, true)
  assert.ok(clipped16k.outputBytesBefore > 16384)
  const intact32k = parseAdvisorOutput(cn20k, { maxBodyBytes: 32768 })
  assert.equal(intact32k.truncated, false)

  // 2) advisor-client 兼容 length / incomplete 输出截断终态（保留已收正文）
  const lengthResp = await requestAdvisor({
    llm: {
      async prepareCall(cfg) {
        return {
          config: { ...cfg },
          async *stream() {
            yield { type: 'text-delta', index: 0, text: 'Partial advice before length cap' }
            yield { type: 'finish', reason: { kind: 'length' } }
          },
        }
      },
    },
  }, {
    provider: 'openai', model: 'm', maxTokens: 512, payloadText: 'hi', images: [], signal: new AbortController().signal,
  })
  assert.equal(lengthResp.status, 'ok')
  assert.equal(lengthResp.truncated, true)
  assert.equal(lengthResp.truncationReason, 'max_tokens')

  // 3) audit-protocol 非结构化输出按 UTF-8 字节截断无乱码，且 audit 通道捕获 response.truncated
  const auditUnstructured = parseAuditOpinion('中文非结构化长文🚀'.repeat(1000), { maxBodyBytes: 4096 })
  assert.equal(auditUnstructured.status, 'unstructured')
  assert.equal(auditUnstructured.clipped, true)
  assert.ok(!auditUnstructured.text.includes('\ufffd'), 'audit 非结构化截断不得切碎 UTF-8 字符')

  // audit 通道实跑：顾问返回有效 JSON 但 finish.kind='max-tokens' → meta.partial 与日志必须记录 max_tokens 与 outputTruncation
  const tmpDir = mkdtempSync(join(tmpdir(), 'ca-t10-'))
  try {
    const logPath = join(tmpDir, 'decisions.jsonl')
    const cfg = normalizeConfig({
      enabled: true,
      provider: 'openai',
      model: 'gpt-advisor',
      confirmBeforeSend: false,
      decisionLogEnabled: true,
      decisionLogPath: logPath,
    }).config
    const insights = createInsights({ readConfig: () => cfg })
    const runtime = createRuntime({ insights })
    const auditState = createAuditState()
    const session = { id: 's-t10-audit', header: { origin: 'user' }, append() {} }
    auditState.mark('s-t10-audit', 60_000)
    auditState.onHumanMessage('s-t10-audit', 'u-t10-1')
    const auditEvents = [
      { seq: 1, type: 'turn/start', data: { turn: 1 } },
      { seq: 2, type: 'user/message', data: { id: 'u-t10-1', source: { kind: 'user' }, content: [{ type: 'text', text: '盲审此项' }] } },
      { seq: 3, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'MAIN_SECRET_DRAFT_MUST_NOT_LEAK' }] } } },
    ]
    const auditCtx = {
      get: name => (name === 'sessionQuery' ? { async observeSession() { return { events: auditEvents, dispose() {} } } } : undefined),
      logger: { info() {}, warn() {}, error() {} },
      userQuestions: { async ask() { return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] } } },
      llm: {
        async prepareCall(c) {
          return {
            config: { ...c },
            async *stream(req) {
              // 验证盲审隔离未破坏
              assert.ok(!req.messages[0].content[0].text.includes('MAIN_SECRET_DRAFT_MUST_NOT_LEAK'))
              yield {
                type: 'text-delta',
                index: 0,
                text: JSON.stringify({
                  v: 1, stage: 'blind', status: 'opinion', judgment: 'Looks ok',
                  alternatives: [], risks: [], missing: [], uncertainty: 'low', externalCheck: [], checks: [],
                }),
              }
              yield { type: 'finish', reason: { kind: 'max-tokens' } }
            },
          }
        },
      },
    }
    const auditHook = createAuditHook({
      ctx: auditCtx,
      readConfig: () => cfg,
      routeOf: () => ({ enabled: true, provider: 'openai', model: 'gpt-advisor' }),
      runtime,
      auditState,
    })
    await auditHook({
      agent: { session, model: { current: () => ({ provider: 'deepseek', model: 'main' }) }, inject() {} },
      signal: new AbortController().signal,
      turn: 1,
    })

    // 4) 校验决策日志原始 JSONL 文件：允许固定枚举与数字，绝不写入自由文本 / missingRefs / 动态工具名 / 哈希
    const log = createDecisionLog({ path: logPath, enabled: true })
    log.append({
      kind: 'decision',
      id: 'd-test-cov',
      sessionId: 's-t10',
      channel: 'tool',
      status: 'ok',
      outcome: 'partial',
      coverage: {
        status: 'partial',
        strategy: 'smart',
        requiredTotal: 5,
        requiredCovered: 3,
        unknownDenominator: false,
        emptyInventory: false,
        compactedOptional: 2,
        batchesPlanned: 4,
        batchesCompleted: 3,
        synthesized: false,
        gaps: ['missing_chunks', 'synthesis_truncated', 'FREE_TEXT_INJECTION'],
        missingRefs: ['E3#2', 'SECRET_TOOL_NAME'],
        chunkHash: 'deadbeef1234',
      },
      outputTruncation: {
        causes: ['max_tokens', 'local_clip', 'INVALID_CAUSE'],
        outputBytesBefore: 20000,
        outputBytesAfter: 16384,
        maxOutputTokens: 2048,
        maxResponseBytes: 16384,
        freeText: 'MUST_BE_DROPPED',
      },
    })
    const rawLog = readFileSync(logPath, 'utf8')
    assert.ok(!rawLog.includes('FREE_TEXT_INJECTION'), '非法枚举不得写入日志')
    assert.ok(!rawLog.includes('SECRET_TOOL_NAME'), 'missingRefs / 动态工具名不得写入日志')
    assert.ok(!rawLog.includes('deadbeef1234'), '分块校验值不得写入日志')
    assert.ok(!rawLog.includes('MUST_BE_DROPPED'), '自由文本字段不得写入日志')
    const parsedLines = rawLog.trim().split('\n').map(l => JSON.parse(l))
    const auditRecord = parsedLines.find(r => r.channel === 'audit')
    assert.ok(auditRecord?.audit?.partial?.includes('max_tokens'), 'audit 通道输出 max_tokens 截断必须落入 audit.partial')
    assert.deepEqual(auditRecord?.outputTruncation?.causes, ['max_tokens'])
    const testRecord = parsedLines.find(r => r.id === 'd-test-cov')
    assert.deepEqual(testRecord.coverage.gaps, ['missing_chunks', 'synthesis_truncated'])
    assert.equal(testRecord.coverage.missingRefs, undefined)
    assert.deepEqual(testRecord.outputTruncation.causes, ['max_tokens', 'local_clip'])
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }

  // 5) 工具卡与 renderResult：覆盖四种状态 + insufficient_evidence 优先 + 空清单/未知分母绝不显示 100% + 输出截断明细
  const cardComplete = advisorCardView({}, buildResult('ok', {
    verdict: 'on_track',
    advice: 'Everything looks solid.',
    coverage: { status: 'complete', strategy: 'smart', requiredTotal: 6, requiredCovered: 6, unknownDenominator: false, emptyInventory: false, compactedOptional: 0, batchesPlanned: 1, batchesCompleted: 1, synthesized: false, gaps: [] },
  }))
  assert.ok(JSON.stringify(cardComplete).includes('单次审阅 · 必要证据 6/6'))

  const cardCompacted = advisorCardView({}, buildResult('ok', {
    verdict: 'on_track',
    advice: 'Solid.',
    coverage: { status: 'compacted', strategy: 'economy', requiredTotal: 5, requiredCovered: 5, unknownDenominator: false, emptyInventory: false, compactedOptional: 12, batchesPlanned: 1, batchesCompleted: 1, synthesized: false, gaps: [] },
  }))
  assert.ok(JSON.stringify(cardCompacted).includes('必要证据 5/5 · 压缩历史 12 条'))

  const cardChunked = advisorCardView({}, buildResult('ok', {
    verdict: 'issues_found',
    advice: 'Cross-chunk summary.',
    coverage: { status: 'chunked_complete', strategy: 'smart', requiredTotal: 4, requiredCovered: 4, unknownDenominator: false, emptyInventory: false, compactedOptional: 0, batchesPlanned: 6, batchesCompleted: 6, synthesized: true, gaps: [] },
  }))
  assert.ok(JSON.stringify(cardChunked).includes('分批审阅 · 5/5 块 · 已综合'))

  const cardUnknown = advisorCardView({}, buildResult('ok', {
    verdict: 'issues_found',
    advice: 'Some advice.',
    partialReasons: ['input_truncated'],
    coverage: { status: 'partial', strategy: 'smart', requiredTotal: 3, requiredCovered: 3, unknownDenominator: true, emptyInventory: false, compactedOptional: 0, batchesPlanned: 1, batchesCompleted: 1, synthesized: false, gaps: ['source_overflow'] },
  }))
  assert.ok(JSON.stringify(cardUnknown).includes('覆盖未知'))
  assert.ok(!JSON.stringify(cardUnknown).includes('100%'))

  const cardInsufficient = advisorCardView({}, buildResult('ok', {
    verdict: 'insufficient_evidence',
    advice: 'Cannot judge without test logs.',
    partialReasons: ['insufficient_evidence', 'max_tokens'],
    truncated: true,
    outputTruncation: { causes: ['max_tokens'], maxOutputTokens: 2048 },
    coverage: { status: 'complete', strategy: 'smart', requiredTotal: 4, requiredCovered: 4, unknownDenominator: false, emptyInventory: false, compactedOptional: 0, batchesPlanned: 1, batchesCompleted: 1, synthesized: false, gaps: [] },
  }))
  assert.ok(JSON.stringify(cardInsufficient).includes('证据不足 · 必要证据 4/4'))
  assert.ok(JSON.stringify(cardInsufficient).includes('达到模型输出上限（max_tokens）'))

  // 校验 OUTPUT_SCHEMA 允许新增的 coverage 与 outputTruncation 字段
  const sampleResult = buildResult('ok', {
    verdict: 'issues_found',
    advice: 'Fix line 10.',
    truncated: true,
    outputTruncation: { causes: ['local_clip'], outputBytesBefore: 20000, outputBytesAfter: 16384, maxResponseBytes: 16384 },
    coverage: { status: 'partial', strategy: 'smart', requiredTotal: 2, requiredCovered: 1, unknownDenominator: false, emptyInventory: false, compactedOptional: 0, batchesPlanned: 1, batchesCompleted: 1, synthesized: false, gaps: ['message_clip'], missingRefs: ['E2'] },
  })
  for (const key of Object.keys(sampleResult)) {
    assert.ok(Object.hasOwn(OUTPUT_SCHEMA.properties, key), `result 含未在 OUTPUT_SCHEMA 声明的键 ${key}`)
  }
  const renderedOut = renderResult({}, sampleResult)[0].text
  assert.ok(renderedOut.includes('response clipped locally 20000B -> 16384B / limit 16384B'))
  assert.ok(renderedOut.includes('[Coverage: partial · required evidence 1/2 · missing: E2 (message_clip)]'))

  // 校验 proactive 与 finalReview 通道均可正常产出带 coverage/outputTruncation 的决策记录
  const tmpDir2 = mkdtempSync(join(tmpdir(), 'ca-t10-ch-'))
  try {
    const logPath2 = join(tmpDir2, 'decisions.jsonl')
    const cfg2 = normalizeConfig({
      enabled: true,
      provider: 'openai',
      model: 'gpt-advisor',
      strategy: 'proactive',
      reviewEverySteps: 1,
      confirmBeforeSend: false,
      decisionLogEnabled: true,
      decisionLogPath: logPath2,
    }).config
    const insights2 = createInsights({ readConfig: () => cfg2 })
    const runtime2 = createRuntime({ insights: insights2 })
    const sess2 = { id: 's-t10-ch', header: { origin: 'user' }, append() {} }
    const ev2 = [
      { seq: 1, type: 'turn/start', data: { turn: 1 } },
      { seq: 2, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '检查改动' }] } },
      { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'edit', arguments: '{"path":"a.js"}' } },
      { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'ok' }] } } },
      { seq: 5, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已改完' }] } } },
      { seq: 6, type: 'step/end', data: { step: 1 } },
    ]
    for (const e of ev2) runtime2.recordSessionEvent(sess2, e, 2000)
    const chCtx = makeToolCtx({
      events: ev2,
      async *advisorHandler() {
        yield { type: 'text-delta', index: 0, text: '[blocker] Missing edge test.' }
        yield { type: 'finish', reason: { kind: 'max-tokens' } }
      },
    })
    const proactive = createProactivePreStep({
      ctx: chCtx,
      readConfig: () => cfg2,
      routeOf: () => ({ enabled: true, provider: 'openai', model: 'gpt-advisor' }),
      activeForStep: () => true,
      runtime: runtime2,
    })
    await proactive({
      agent: { session: sess2, model: { current: () => ({ provider: 'deepseek', model: 'main' }) } },
      step: 1,
      signal: new AbortController().signal,
      modelSelection: { provider: 'deepseek', model: 'main' },
      messages: [],
    }, async () => ({ kind: 'allow', messages: [] }))

    const finalHook = createFinalReviewHook({
      ctx: chCtx,
      readConfig: () => ({ ...cfg2, strategy: 'minimax', finalReview: true }),
      routeOf: () => ({ enabled: true, provider: 'openai', model: 'gpt-advisor' }),
      runtime: runtime2,
    })
    await finalHook({
      agent: { session: sess2, model: { current: () => ({ provider: 'deepseek', model: 'main' }) }, inject() {} },
      signal: new AbortController().signal,
      turn: 1,
    })
    const records2 = readFileSync(logPath2, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(r => r.kind === 'decision')
    const pRec = records2.find(r => r.channel === 'proactive')
    const fRec = records2.find(r => r.channel === 'finalReview')
    assert.ok(pRec?.coverage?.status === 'complete' || pRec?.coverage?.status === 'compacted')
    assert.deepEqual(pRec?.outputTruncation?.causes, ['max_tokens'])
    assert.equal(fRec?.coverage?.status, 'complete')
    assert.deepEqual(fRec?.outputTruncation?.causes, ['max_tokens'])
  } finally {
    rmSync(tmpDir2, { recursive: true, force: true })
  }
})

// =========================================================================
// 深度回归：扫描配额保护最新任务、综合浓缩中文 UTF-8 零乱码、final-review 多批与 audit 换路重算
// =========================================================================

test('深度回归：早期巨量日志耗尽累计扫描上限时仍保住首末人工指令与最新工具；综合浓缩无 UTF-8 乱码', () => {
  // 1) 4 条各 1.2 MiB 历史日志超过 4 MiB 累计扫描上限，但首条与最新人工消息、最新工具仍必须完整保留
  const hugeOldLog = 'L'.repeat(1_200_000)
  const outScan = prepareAdvisorOutbound([
    { role: 'user', human: true, content: 'FIRST_TASK_MUST_SURVIVE' },
    { role: 'tool', name: 'read', content: hugeOldLog },
    { role: 'tool', name: 'read', content: hugeOldLog },
    { role: 'tool', name: 'read', content: hugeOldLog },
    { role: 'tool', name: 'read', content: hugeOldLog },
    { role: 'user', human: true, content: 'LATEST_TASK_MUST_SURVIVE' },
    { role: 'tool', name: 'bash', content: 'LATEST_TEST_RESULT_OK' },
  ], {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(outScan.blocked, false)
  assert.ok(outScan.payloadText.includes('FIRST_TASK_MUST_SURVIVE'), '首条人工指令不得被早期大日志饿死扫描配额')
  assert.ok(outScan.payloadText.includes('LATEST_TASK_MUST_SURVIVE'), '最新人工指令不得被早期大日志饿死扫描配额')
  assert.ok(outScan.payloadText.includes('LATEST_TEST_RESULT_OK'), '最新工具输出不得被早期大日志饿死扫描配额')
  assert.ok(outScan.coverage.gaps.includes('scan_cap'), '超扫描上限的老日志必须上报 scan_cap 缺口')

  // 2) 综合浓缩超长中文 + 4 字节 Emoji 批次发现时严格按 UTF-8 字符边界切分，零 U+FFFD 乱码
  const synthText = buildSynthesisPayload({
    plan: {
      planVersion: 'bp1-test',
      plannedBatches: 2,
      taskMessages: [{ role: 'user', human: true, content: '核对中文报告' }],
    },
    batchOutputs: [
      {
        batchIndex: 0,
        chunks: [{ itemId: 'E2', field: 'content', chunkIndex: 0, chunkCount: 2 }],
        text: '临床诊断建议🩺🧬'.repeat(600),
      },
      {
        batchIndex: 1,
        chunks: [{ itemId: 'E2', field: 'content', chunkIndex: 1, chunkCount: 2 }],
        text: '治疗方案复核💊🔬'.repeat(600),
      },
    ],
    missingRefs: [],
    phase: 'final',
    advisorMode: 'review',
    note: '',
    slots: [],
    privacyTier: 'full',
    maxOutputTokens: 2048,
    effectiveConversationBytes: 6000,
  })
  assert.ok(!synthText.includes('\ufffd'), '综合浓缩正文不得出现 UTF-8 替换乱码')
  assert.ok(synthText.includes('batch finding condensed for synthesis'))
})

test('深度回归：final-review 受控多批准确分账，audit 切换更小窗口备用路由时重算且保持盲审隔离', async () => {
  // 1) final-review 开启 multiBatchEnabled 对 300 KB 必要证据执行多批并准确分账
  const text300k = Array.from({ length: 150 }, (_, i) => `Section ${i}: ${'k'.repeat(2000)}`).join('\n')
  const frEvents = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '修改并核对长文档' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'edit', arguments: '{"path":"doc.md"}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: text300k }] } } },
    { seq: 5, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '已完成修改' }] } } },
  ]
  const frRuntime = createRuntime()
  const frSession = { id: 's-fr-batch', header: { origin: 'user' }, append() {} }
  for (const e of frEvents) frRuntime.recordSessionEvent(frSession, e, 2000)
  const frCtx = makeToolCtx({
    events: frEvents,
    async *advisorHandler(req, callNo) {
      const isSynth = req.messages[0].content[0].text.includes('Multi-batch synthesis')
      yield { type: 'text-delta', index: 0, text: isSynth ? '[blocker] Missing footer check.' : `Chunk ${callNo} note.` }
      yield { type: 'usage', usage: { inputTokens: 800, outputTokens: 100, totalTokens: 900 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const injected = []
  const frCfg = normalizeConfig({
    enabled: true,
    provider: 'openai',
    model: 'gpt-advisor',
    confirmBeforeSend: false,
    finalReview: true,
    maxConversationBytes: 120_000,
    multiBatchEnabled: true,
    maxBatchesPerReview: 6,
  }).config
  const frHook = createFinalReviewHook({
    ctx: frCtx,
    readConfig: () => frCfg,
    routeOf: () => ({ enabled: true, provider: 'openai', model: 'gpt-advisor' }),
    runtime: frRuntime,
  })
  await frHook({
    agent: { session: frSession, model: { current: () => ({ provider: 'deepseek', model: 'main' }) }, inject: m => injected.push(m) },
    signal: new AbortController().signal,
    turn: 1,
  })
  assert.ok(frCtx.sent.length >= 3, 'final-review 多批应拆分为多批 + 1 次综合')
  assert.equal(injected.length, 1)
  const frUsage = frRuntime.sessionUsageOf('s-fr-batch')
  assert.equal(frUsage.totalCalls, frCtx.sent.length, 'final-review 多批账本调用次数必须等于真实派发次数')
  assert.equal(frUsage.totalTokens, frCtx.sent.length * 900, 'final-review 多批账本绝不双计 chunk token')

  // 2) audit 切换到更小窗口备用路由时重新按新窗口重算、二次确认且保持盲审隔离（不泄露主答）
  const auditConfirmNotices = []
  const auditEvents = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { id: 'u-aud-fb', source: { kind: 'user' }, content: [{ type: 'text', text: '独立盲审这份长材料' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'read', arguments: '{"path":"big.md"}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'E'.repeat(25_000) + '_AUDIT_TAIL' }] } } },
    { seq: 5, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'MAIN_DRAFT_NEVER_IN_AUDIT_FALLBACK' }] } } },
  ]
  const auditCtxFb = makeToolCtx({
    events: auditEvents,
    modelsByProvider: {
      openai: [{ id: 'gpt-advisor', name: 'Big', contextWindow: 128_000 }],
      backup: [{ id: 'tiny-audit', name: 'Tiny', contextWindow: 8_000 }],
    },
    askAnswer(req) {
      auditConfirmNotices.push(req.questions?.[0]?.prompt ?? JSON.stringify(req))
      return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] }
    },
    async *advisorHandler(req, callNo) {
      assert.ok(!req.messages[0].content[0].text.includes('MAIN_DRAFT_NEVER_IN_AUDIT_FALLBACK'), '备用路由重算绝不得破坏盲审隔离')
      if (callNo === 1) {
        yield { type: 'finish', reason: { kind: 'error', failure: { status: 429, code: 'rate_limit' } } }
        return
      }
      yield {
        type: 'text-delta',
        index: 0,
        text: JSON.stringify({
          v: 1, stage: 'blind', status: 'opinion', judgment: 'Fallback audit ok',
          alternatives: [], risks: [], missing: [], uncertainty: 'medium', externalCheck: [], checks: [],
        }),
      }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const auditRuntimeFb = createRuntime()
  const auditStateFb = createAuditState()
  const auditSessionFb = { id: 's-aud-fb', header: { origin: 'user' }, append() {} }
  auditStateFb.mark('s-aud-fb', 60_000)
  auditStateFb.onHumanMessage('s-aud-fb', 'u-aud-fb')
  const auditCfgFb = normalizeConfig({
    enabled: true,
    provider: 'openai',
    model: 'gpt-advisor',
    fallbackRoute: 'backup/tiny-audit',
    maxOutputTokens: 2048,
    maxConversationBytes: 120_000,
  }).config
  const auditHookFb = createAuditHook({
    ctx: auditCtxFb,
    readConfig: () => auditCfgFb,
    routeOf: () => ({ enabled: true, provider: 'openai', model: 'gpt-advisor' }),
    runtime: auditRuntimeFb,
    auditState: auditStateFb,
  })
  await auditHookFb({
    agent: { session: auditSessionFb, model: { current: () => ({ provider: 'deepseek', model: 'main' }) }, inject() {} },
    signal: new AbortController().signal,
    turn: 1,
  })
  assert.equal(auditCtxFb.sent.length, 2, 'audit 429 后应切到备用路由重试')
  assert.ok(auditCtxFb.sent[1].messages[0].content[0].text.length < auditCtxFb.sent[0].messages[0].content[0].text.length, '更小窗口备用路由必须按新预算重新裁剪')
  assert.equal(auditConfirmNotices.length, 2, '更小窗口备用路由必须执行二次确认')
})
