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
import { prepareDispatch } from '../src/dispatch.js'
import { advisorCardView } from '../src/dsh-go/views.js'
import { allocateDynamicBudget, buildCoverageSummary, buildEvidenceInventory, HARD_MAX_SINGLE_ITEM_BYTES } from '../src/evidence-inventory.js'
import { verifyGitSourceConsistency } from '../scripts/check-index.mjs'
import { scanHighConfidenceSecrets, maskSecrets } from '../src/redaction.js'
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
// 通过会话读取、确认、模型目录和实际 stream 请求验证预算，避免只测计算函数。
async function replayLongTool({ bytes = 200_000, known = true, edited = false, ...options } = {}) {
  const text = '原始证据\n' + 'x'.repeat(bytes) + '_ORIGINAL_END'
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '检查长日志' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'read', arguments: '{}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text }] } } },
  ]
  let asks = 0
  const ctx = makeToolCtx({
    events,
    modelsByProvider: known ? {
      openai: [{ id: 'gpt-advisor', contextWindow: 200_000 }],
      backup: [{ id: 'second', contextWindow: 160_000 }],
    } : {},
    askAnswer() {
      const answers = [{ id: 'consult-advisor-send', selected: ['发送这一次'] }]
      if (edited && asks++ === 0) answers.push({ id: 'consult-advisor-edit', selected: [], custom: 'z'.repeat(180_000) + '_EDIT_END' })
      return { answers }
    },
    async *advisorHandler(req, n) {
      if (edited && n === 1) {
        yield { type: 'finish', reason: { kind: 'error', failure: { status: 429, code: 'rate_limit' } } }
        return
      }
      yield { type: 'text-delta', index: 0, text: 'No issues found.' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const config = normalizeConfig({ enabled: true, provider: 'openai', model: 'gpt-advisor', confirmBeforeSend: true,
    ...(edited ? { fallbackRoute: 'backup/second' } : {}), ...options }).config
  const result = await createTool(ctx, () => config, createRuntime()).execute({ phase: 'final', focus: '检查' }, makeExec())
  assert.equal(result.status, 'ok')
  return { result, sent: ctx.sent.map(req => req.messages[0].content[0].text), text }
}

test('工具入口：可信窗口缺省可完整送达 200 KB，320 KB 封顶，显式和未知仍为 120 KB', async () => {
  const full = await replayLongTool()
  assert.equal(full.sent.length, 1)
  assert.ok(full.sent[0].includes(full.text))
  assert.equal(full.result.coverage.status, 'complete')
  for (const [opts, expected] of [[{ bytes: 360_000 }, 320_000], [{ maxConversationBytes: 120_000 }, 120_000], [{ known: false }, 120_000]]) {
    const { result, sent } = await replayLongTool(opts)
    assert.equal(result.inputTruncation?.maxConversationBytes, expected)
    assert.equal(result.coverage.batchSkipReason, 'disabled_by_config')
    assert.equal(result.coverage.maxBatches, undefined)
    assert.equal(sent.length, 1)
    assert.ok(Math.abs(Buffer.byteLength(sent[0]) - expected) < 4000)
  }
})

test('工具入口：改稿后 429 换路仍完整派发已批准的 180 KB，短于预算不提示跳批', async () => {
  const { result, sent } = await replayLongTool({ edited: true })
  assert.equal(sent.length, 2)
  assert.ok(sent[0].includes('z'.repeat(180_000) + '_EDIT_END'))
  assert.ok(sent[1] === sent[0] && !sent[1].includes('原始证据'))
  assert.equal(result.payloadTruncated, undefined)
  assert.equal(result.inputTruncation, undefined)
  assert.ok(!result.partialReasons?.includes('input_truncated'))
  assert.equal(result.coverage.batchSkipReason, undefined)
})

test('引用权限：仅最新人工消息可提升最多 8 项可见背景，模型提问和可选历史不扩容', () => {
  const history = Array.from({ length: 10 }, (_, i) => ({ role: 'assistant', content: `旧回答 ${i}` }))
  const list = [ { role: 'notice', content: '旧通知' }, ...history, { role: 'user', human: true, content: '核实' },
    { role: 'assistant', content: '最近回答' } ]
  const refs = 'E1 E2 E2 E3 E4 E5 E6 E7 E8 E9 E10 E11'
  const base = buildEvidenceInventory(list)
  assert.equal(buildEvidenceInventory(list, { focusText: refs }).version, base.version)
  list[11].content = refs
  const inv = buildEvidenceInventory(list)
  assert.equal(inv.requiredTotal, base.requiredTotal + 8)
  assert.equal(inv.items[0].level, 'optional_history')
  assert.equal(inv.items[9].level, 'relevant_background')
  assert.equal(buildEvidenceInventory([...list, { role: 'user', human: true, content: '新指令' }]).items[1].required, false)
})

test('摘要按原位置映射，不采信上游编号，也不回显隐藏项编号', () => {
  const out = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '检查 E2 E3 E4' },
    { role: 'notice', content: 'PRIVATE', evidenceId: 'E77' },
    { role: 'tool', name: 'read', content: 'PRIVATE', evidenceId: 'INVALID_REF' },
    { role: 'assistant', content: '可见背景', evidenceId: 'INVALID_REF' },
    { role: 'assistant', content: '最新回答' },
  ], { privacyTier: 'summary', focusText: 'E2 E3' })
  assert.deepEqual(out.inventory.items.map(x => [x.id, x.index]), [['E1', 0], ['E4', 1], ['E5', 2]])
  assert.deepEqual(out.inventory.excluded.map(x => x.required), [false, true])
  assert.equal(out.coverage.requiredTotal, 4)
  assert.equal(out.coverage.requiredCovered, 3)
  assert.equal(out.coverage.missingRefs, undefined)
  assert.ok(out.coverage.gaps.includes('privacy_summary'))
  assert.doesNotMatch(out.payloadText, /PRIVATE|INVALID_REF/)
})

test('缺失编号只允许合法证据、参数与分块标签', () => {
  const valid = ['E1', 'E2(args)', 'E3#2', 'E999999(args)#12']
  const missingRefs = ['E0', 'E01', 'E1234567', 'E2#0', 'E2#3\nFREE_TEXT', 'E1(x)', ' E2', ...valid]
  const result = buildResult('ok', { coverage: { status: 'partial', missingRefs } })
  assert.deepEqual(result.coverage.missingRefs, valid)
  assert.doesNotMatch(renderResult({}, result)[0].text, /FREE_TEXT/)
})

test('源缺口只按必要项判定，明确点名后恢复硬缺口', () => {
  for (const [flag, key, gap] of [['sourceClipped', 'requiredSourceClippedItems', 'source_clipped'], ['scanCapped', 'requiredScanCappedItems', 'scan_cap']]) {
    const messages = [{ role: 'assistant', content: '旧背景', [flag]: true, clipped: true, contentClipped: true }, { role: 'user', human: true, content: '核实' }, { role: 'assistant', content: '新回答' }]
    const soft = prepareAdvisorOutbound(messages)
    assert.equal(soft.inventory.sourceGaps[key], 0)
    assert.equal(soft.coverage.status, 'compacted')
    assert.equal(soft.coverage.clippedBackground, 1)
    assert.equal(soft.payloadTruncated, false)
    assert.deepEqual(soft.coverage.gaps, [])
    messages[1].content = '复核 E1'
    const hard = prepareAdvisorOutbound(messages)
    assert.equal(hard.inventory.sourceGaps[key], 1)
    assert.ok(hard.payloadTruncated && hard.coverage.gaps.includes(gap))
    assert.deepEqual(hard.coverage.missingRefs, ['E1'])
    assert.equal(hard.inputTruncation.contentClippedMessages, 1)
  }
})

// T01 + §1.1 离线对照实验：3/20/100 KB 工具参数，30/100/500 KB 正文

test('冻结分母：引用旧证据和仅省略可选历史得到不同裁决', () => {
  const messages = [
    { role: 'user', human: true, content: 'first' },
    { role: 'notice', content: 'N'.repeat(22000) },
    { role: 'user', human: true, content: 'next' },
    { role: 'assistant', content: 'latest' },
  ]
  const opts = { ...BASE_CONFIG, maxConversationBytes: 12000, contextMode: 'full', phase: 'final' }
  const soft = prepareAdvisorOutbound(messages, opts)
  assert.equal(soft.coverage.status, 'compacted')
  assert.equal(soft.coverage.omittedOptional, 1)
  assert.deepEqual(soft.coverage.gaps, [])
  assert.equal(soft.payloadTruncated, false)
  const focused = prepareAdvisorOutbound(messages, { ...opts, focusText: '检查证据 E2' })
  assert.equal(focused.needsChunking, false)
  assert.equal(focused.coverage.status, 'compacted')
  messages[1].role = 'assistant'
  messages[2].content = '检查证据 E2'
  const hard = prepareAdvisorOutbound(messages, opts)
  assert.equal(hard.inventory.items[1].required, true)
  assert.equal(hard.payloadTruncated, true)
  assert.deepEqual(hard.coverage.missingRefs, ['E2'])
  assert.equal(hard.needsChunking, true)
  const capped = prepareAdvisorOutbound([{ role: 'user', human: true, content: '检查' },
    { role: 'tool', name: 'read', content: 'X'.repeat(900000) }],
  { ...opts, maxConversationBytes: 1048576, modelContextWindow: 2000000 })
  assert.ok(capped.allocation.itemDelivery.get(1).contentSentBytes <= HARD_MAX_SINGLE_ITEM_BYTES)
  assert.equal(capped.payloadTruncated, true)
  assert.deepEqual(capped.coverage.missingRefs, ['E2'])
})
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

test('终审压缩保留早期记录两端的关联事实，不增加预览预算或误报完整', () => {
  const messages = [
    { role: 'user', human: true, content: '只核对当前版本，若延期则给出责任人。' },
    { role: 'tool', name: 'read', content: '项目甲 v2\n' + '记录📎'.repeat(240) + 'HIDDEN_MIDDLE' + '明细'.repeat(400) + '\n关联单号 Q17' },
    { role: 'tool', name: 'read', content: 'Q17 已延期，负责人林。' },
    { role: 'tool', name: 'read', content: '项目甲 v1 未延期。' },
    { role: 'assistant', content: '无需列责任人。' },
  ]
  const opts = { phase: 'review', advisorMode: 'silent-review', channel: 'finalReview', contextMode: 'compact', maxConversationBytes: 3000, secretPolicy: 'mask' }
  const followup = prepareAdvisorOutbound(messages, opts)
  assert.doesNotMatch(followup.payloadText, /关联单号/)
  for (const mode of [
    { firstFinalReview: true },
    { channel: 'tool', phase: 'final', advisorMode: 'review' },
    { channel: 'tool', phase: 'final', advisorMode: 'breakthrough' },
  ]) {
    const out = prepareAdvisorOutbound(messages, { ...opts, ...mode })
    assert.ok(out.payloadText.includes('关联单号 Q17'), '不能截掉唯一能把当前版本与延期记录关联的单号')
    assert.match(out.payloadText, /项目甲 v2[\s\S]*中段[\s\S]*关联单号 Q17[\s\S]*Q17 已延期/)
    assert.doesNotMatch(out.payloadText, /HIDDEN_MIDDLE|�|their tails are missing/)
    assert.ok(out.itemBreakdown[1].contentSentBytes <= followup.itemBreakdown[1].contentSentBytes)
    assert.equal(out.itemBreakdown[1].complete, false)
    assert.equal(out.coverage.status, 'compacted')
    assert.equal(out.needsChunking, false)
  }
})

test('终审中段：只保留另一条完整只读记录唯一指向的整行，不扩大预览', () => {
  const row = '工单 #R73152：延期至周五，责任人林📎。'
  const pad = '明细📎'.repeat(200)
  const raw = ['当前批次开头', pad, '#R731520：旧批次。', '#R73152-v1：已撤销。', pad, row, pad, '无关记录', pad, '末尾更正：周四停工。'].join('\n')
  const request = (ref, mode) => prepareAdvisorOutbound([
    { role: 'user', human: true, content: '检查当前批次是否延期，给出责任人。' },
    { role: 'tool', name: 'read', content: raw },
    { role: 'tool', name: 'read', content: `当前批次对应 ${ref}。` },
    { role: 'tool', name: 'read', content: '已核对批次。' },
    { role: 'assistant', content: '没有延期。' },
  ], { contextMode: 'compact', maxConversationBytes: 4000, channel: 'finalReview', phase: 'review', advisorMode: 'silent-review', ...mode })
  for (const mode of [
    { firstFinalReview: true },
    { channel: 'tool', phase: 'final', advisorMode: 'review' },
    { channel: 'tool', phase: 'final', advisorMode: 'breakthrough' },
  ]) {
    const out = request('#R73152', mode)
    const control = request('#R73153', mode)
    assert.ok(out.payloadText.includes(row), '终审丢失了被独立记录指向的中段整行')
    assert.match(out.payloadText, /当前批次开头[\s\S]*省略[\s\S]*责任人林📎[\s\S]*省略[\s\S]*末尾更正/)
    assert.doesNotMatch(out.payloadText, /已撤销|旧批次|无关记录|�/)
    assert.doesNotMatch(control.payloadText, /责任人林/)
    assert.equal(out.sanitizedMessages[1].content, raw)
    assert.equal(out.inventory.items[1].contentHash, control.inventory.items[1].contentHash)
    assert.ok(out.itemBreakdown[1].contentSentBytes <= control.itemBreakdown[1].contentSentBytes)
    assert.equal(out.itemBreakdown[1].contentSentBytes, Buffer.byteLength(out.trim.messages[1].content))
    assert.equal(out.itemBreakdown[1].complete, false)
    assert.equal(out.coverage.status, 'compacted')
    assert.equal(out.needsChunking, false)
  }
  for (const mode of [{}, { channel: 'proactive' }, { channel: 'tool', phase: 'solve', advisorMode: 'review' }]) {
    assert.doesNotMatch(request('#R73152', mode).payloadText, /责任人林/)
  }
})

test('终审跨行：索引、对象键和内部编号重复时，只带回目标的连续字段', () => {
  const key = '#R73152'
  const pad = 'x'.repeat(1600)
  const contents = {
    start: '批次开头', index: [key, '#R73153'], padding: pad,
    records: {
      '#R73153': { record_id: '#R73153', location: { site: '旧站点' } },
      [key]: { record_id: key, owner_id: 'team_4', location: { site: '南区📎', room: 'B } 2' }, history: [pad] },
    },
    end: '更正：先核对再执行',
  }
  const raw = JSON.stringify(contents, null, 2).replaceAll('\n', '\r\n')
  const excerpt = raw.slice(raw.indexOf('"record_id": "#R73152"'), raw.indexOf('"history":')).trimEnd().replace(/,$/, '')
  const request = (ref, mode) => prepareAdvisorOutbound([
    { role: 'user', human: true, content: '复核本期位置。' },
    { role: 'tool', name: 'read', content: raw },
    { role: 'tool', name: 'read', content: `本期对应 ${ref}。` },
    { role: 'tool', name: 'read', content: '变更需确认。' },
    { role: 'assistant', content: '请补充位置。' },
  ], { contextMode: 'compact', maxConversationBytes: 3000, ...mode })
  for (const mode of [
    { channel: 'tool', phase: 'final', advisorMode: 'review' },
    { channel: 'finalReview', phase: 'review', advisorMode: 'silent-review', firstFinalReview: true },
  ]) {
    const out = request(key, mode)
    const control = request('#R73154', mode)
    assert.ok(out.payloadText.includes(excerpt), '内部编号和完整位置未沿用同一段脱敏原文')
    assert.match(out.payloadText, /批次开头[\s\S]*省略[\s\S]*南区📎[\s\S]*省略[\s\S]*更正：先核对再执行/)
    assert.doesNotMatch(out.payloadText, /旧站点|"history"|�/)
    assert.doesNotMatch(control.payloadText, /南区|旧站点/)
    assert.equal(out.inventory.items[1].contentHash, control.inventory.items[1].contentHash)
    assert.ok(out.itemBreakdown[1].contentSentBytes <= control.itemBreakdown[1].contentSentBytes)
    assert.equal(out.itemBreakdown[1].contentSentBytes, Buffer.byteLength(out.trim.messages[1].content))
    assert.equal(out.coverage.status, 'compacted')
    assert.equal(out.needsChunking, false)
  }
})

test('终审跨行：记录有歧义、跨对象、非编号字段或装不下时沿用首尾', () => {
  const pad = 'x'.repeat(1300)
  const target = { id: 'K73', location: { site: '不应选中' } }
  const body = middle => JSON.stringify({ head: pad, ...middle, tail: pad }, null, 2)
  const preview = (content, ref) => prepareAdvisorOutbound([
    { role: 'user', human: true, content: `只查 ${ref}。` },
    { role: 'tool', name: 'read', content },
    { role: 'tool', name: 'read', content: '不推断归属。' },
    { role: 'tool', name: 'read', content: '核对版本。' },
  ], { channel: 'tool', phase: 'final', advisorMode: 'review', contextMode: 'compact', maxConversationBytes: 2200 }).trim.messages[1].content
  const valid = body({ K73: target })
  for (const [reason, content] of [
    ['截断对象', valid.slice(0, -1)],
    ['重复键', valid.replace('"id": "K73",', '"id": "K73", "id": "K74",')],
    ['不同版本', body({ old: { K73: target }, current: { K73: { ...target, version: 2 } } })],
    ['不同对象', body({ K73: { id: 'K74' }, K74: target })],
    ['太长', body({ K73: { id: 'K73', location: { site: '不应选中', memo: '明细'.repeat(80) } } })],
    ['伪编号字段', body({ K73: { valid: 'K73', location: target.location } })],
    ['另一条记录', body({ K73: { id: 'K73', related: { id: 'K74', location: target.location } } })],
    ['另有更正', body({ K73: target, note: 'K73 已撤回，待新版本' })],
    ['内部编号冲突', body({ K73: { id: 'K73', record_id: 'K74', location: target.location } })],
    ['同号键另有取值', body({ other: { K73: '撤回' }, K73: target })],
  ]) assert.equal(preview(content, 'K73'), preview(content, 'K99'), reason)
})

test('终审跨行：改口后仅按最新编号定位，原约束和正确稿仍原样送达', () => {
  const pad = 'x'.repeat(16000)
  const raw = JSON.stringify({ head: pad,
    K72: { id: 'K72', config: { mode: '旧配置' } },
    K73: { id: 'K73', config: { mode: '高亮', contact: 'team@example.com' } },
    tail: pad }, null, 2)
  const initial = '核对 K72，优先外接电源，确认前不执行。'
  const correction = '改为只核对 K73。'
  const draft = '仅核对 K73，保留外接电源优先，等待确认。'
  const messages = [
    { role: 'user', human: true, content: initial },
    { role: 'assistant', content: '正在看 K72。' },
    { role: 'user', human: true, content: correction },
    { role: 'tool', name: 'read', content: raw },
    { role: 'assistant', content: draft },
  ]
  const opts = { channel: 'tool', phase: 'final', advisorMode: 'review', contextMode: 'full', maxConversationBytes: 12_000, redactBeforeSend: true }
  const out = prepareAdvisorOutbound(messages, opts)
  const text = out.payloadText
  assert.ok(text.includes(initial) && text.indexOf(initial) < text.indexOf(correction))
  assert.ok(text.includes(draft) && text.indexOf(correction) < text.indexOf(draft))
  assert.match(text, /"id": "K73"[\s\S]*高亮/)
  assert.doesNotMatch(text, /旧配置|team@example/)
  assert.equal(out.coverage.status, 'partial')
  assert.equal(out.needsChunking, true)
  assert.deepEqual(out.itemBreakdown.filter(i => i.level !== 'relevant_background').map(i => i.complete), [true, true, false, true])
  const withoutKey = messages.with(2, { role: 'user', human: true, content: '继续核对。' })
  assert.doesNotMatch(prepareAdvisorOutbound(withoutKey, opts).payloadText, /旧配置|高亮/)
  const solve = prepareAdvisorOutbound(messages, { ...opts, phase: 'solve' })
  assert.deepEqual(out.itemBreakdown.map(i => i.kept), solve.itemBreakdown.map(i => i.kept))
  assert.doesNotMatch(solve.payloadText, /旧配置|高亮/)
})

test('终审中段：正文刚超过 1200 字节时也能定位，压缩说明不占正文额度', () => {
  const pad = 'a'.repeat(600)
  const raw = `${pad}\nK73: late\n${pad}`
  const out = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '核对 K73。' },
    { role: 'tool', name: 'read', content: raw },
    { role: 'tool', name: 'read', content: 'b'.repeat(2500) },
    { role: 'tool', name: 'read', content: '记录一。' },
    { role: 'tool', name: 'read', content: '记录二。' },
  ], { channel: 'tool', phase: 'final', advisorMode: 'review', contextMode: 'compact', maxConversationBytes: 3500 })
  const [preview, suffix] = out.trim.messages[1].content.split('\n[earlier ')
  assert.match(preview, /K73: late/)
  assert.ok(Buffer.byteLength(preview) <= 1200)
  assert.equal(suffix, 'read output compacted]')
})

test('终审中段：省略背景后的关联节选仍标不完整，统计按真实位置回填', () => {
  const pad = '记录📎'.repeat(400)
  const messages = [
    { role: 'user', human: true, content: '核对 Q17 的负责人。' },
    { role: 'assistant', content: '过期分析'.repeat(5000) },
    { role: 'assistant', content: '另一版分析'.repeat(5000) },
    { role: 'tool', name: 'read', content: `${pad}\nQ17 本期负责人林。\n${pad}` },
    { role: 'tool', name: 'read', content: '交接表齐全。' },
    { role: 'tool', name: 'read', content: '已核对本期。' },
    { role: 'assistant', content: '未登记。' },
  ]
  const out = prepareAdvisorOutbound(messages, {
    channel: 'tool', phase: 'final', advisorMode: 'review', contextMode: 'compact', maxConversationBytes: 12_000,
  })
  assert.deepEqual(out.itemBreakdown.slice(1, 3).map(i => i.kept), [false, false])
  assert.match(out.payloadText, /Q17 本期负责人林/)
  assert.equal(out.itemBreakdown[3].complete, false, '慢路径不能把压缩节选标成完整送达')
  assert.equal(out.coverage.status, 'compacted')
  assert.equal(out.needsChunking, false)
  assert.match(out.trim.messages[2].content, /Q17 本期负责人林/)
  assert.equal(out.itemBreakdown[3].contentSentBytes, Buffer.byteLength(out.trim.messages[2].content))
})

test('终审中段：初稿、旧建议、通知、工具参数、残缺记录及同文回显不是独立引用', () => {
  const pad = '资料'.repeat(500)
  const raw = `${pad}\nK73：唯一批注。\n${pad}`
  const run = (source, content = raw) => prepareAdvisorOutbound([
    { role: 'user', human: true, content: '复核现有记录。' },
    { role: 'tool', name: 'read', args: 'first', content },
    { role: 'notice', content: 'K73' },
    { role: 'user', human: false, content: 'K73' },
    { role: 'tool', name: 'consult_advisor', content: 'K73' },
    { role: 'tool', name: 'read', args: 'K73', content: '无变更。' },
    { role: 'tool', name: 'read', args: 'second', ...source },
    { role: 'assistant', content: '检查 K73。' },
  ], { channel: 'tool', phase: 'final', advisorMode: 'review', contextMode: 'compact', maxConversationBytes: 4000, focusText: 'K73' })
  for (const source of [
    { content: 'K730、XK73、K73-v2、K73.1、k73、#K73。' },
    { content: 'K73', sourceClipped: true }, { content: 'K73', isError: true },
    { content: raw },
  ]) {
    assert.doesNotMatch(run(source).trim.messages[1].content, /唯一批注/)
  }
  for (const content of [raw.replace('唯一批注', '唯一批注\nK73 更正'), raw.replace('唯一批注', '唯一批注' + pad)]) {
    assert.doesNotMatch(run({ content: 'K73' }, content).payloadText, /唯一批注/)
  }
})

test('终审中段：不使用预算丢弃或裁短的引用，不沿节选继续追索', () => {
  const pad = '细节'.repeat(500)
  const read = content => ({ role: 'tool', name: 'read', content })
  const opts = { channel: 'tool', phase: 'final', advisorMode: 'review', contextMode: 'compact', maxConversationBytes: 12_000 }
  const out = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '核对 A17。' },
    read(`${pad}\nA17 关联 B42。\n${pad}`),
    read(`${pad}\nB42 第二跳。\n${pad}`),
    read('本期表已提供。'), read('前期表已提供。'),
  ], opts)
  assert.match(out.payloadText, /A17 关联 B42/)
  assert.doesNotMatch(out.payloadText, /第二跳/)
  const clipped = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '复核。' },
    read(`A17\n${pad.repeat(5)}`),
    read(`${pad.repeat(3)}\nA17 不应补回。\n${pad.repeat(3)}`),
  ], opts)
  assert.deepEqual(clipped.itemBreakdown.map(i => i.complete), [true, false, false])
  assert.match(clipped.payloadText, /A17/)
  assert.doesNotMatch(clipped.payloadText, /不应补回/)
  // 单条长读会先缩成预览，放入足量较新的不同记录，才会真正淘汰最早的引用。
  const otherReads = Array.from({ length: 12 }, (_, i) => read(`附表 ${i}：${'x'.repeat(1050)}`))
  const omitted = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '复核。' },
    read(`A17\n${pad.repeat(5)}`), ...otherReads,
    read(`${pad}\nA17 不应补回。\n${pad}`),
    read('批次表。'), read('核对表。'),
  ], opts)
  assert.equal(omitted.itemBreakdown[1].kept, false)
  assert.equal(omitted.itemBreakdown[otherReads.length + 2].kept, true)
  assert.doesNotMatch(omitted.payloadText, /A17|不应补回/)
})

test('终审中段：超窗必要记录只恢复脱敏行，不消除分批缺口或绕过摘要档', () => {
  const pad = '记录📎'.repeat(1800)
  const messages = [
    { role: 'user', human: true, content: '核对本期。' },
    { role: 'tool', name: 'read', content: `开头版本\n${pad}\r\n### K73：本期延期。 contact@example.com\r\n${pad}\n末尾更正` },
    { role: 'tool', name: 'read', content: '本期编号 K73。' },
    { role: 'assistant', content: '无延期。' },
  ]
  const opts = { channel: 'tool', phase: 'final', advisorMode: 'review', contextMode: 'full', maxConversationBytes: 12_000, redactBeforeSend: true }
  const out = prepareAdvisorOutbound(messages, opts)
  const followup = prepareAdvisorOutbound(messages, { ...opts, phase: 'solve' })
  assert.match(out.payloadText, /开头版本[\s\S]*\\### K73：本期延期。[\s\S]*末尾更正/)
  assert.doesNotMatch(out.payloadText, /contact@example|�/)
  assert.doesNotMatch(followup.payloadText, /本期延期/)
  assert.equal(out.inventory.version, followup.inventory.version)
  assert.equal(out.coverage.status, 'partial')
  assert.equal(out.needsChunking, true)
  assert.deepEqual(out.itemBreakdown.map(i => i.complete), [true, false, true, true])
  assert.equal(out.itemBreakdown[1].contentSentBytes, Buffer.byteLength(out.trim.messages[1].content))
  assert.ok(out.inputTruncation.transcriptBytesAfter <= followup.inputTruncation.transcriptBytesAfter)
  const summary = prepareAdvisorOutbound(messages, { ...opts, privacyTier: 'summary' })
  assert.doesNotMatch(summary.payloadText, /K73|本期延期|末尾更正/)
})

test('终审超窗：必要记录仍可关联到末尾更正和实际结论，不把节选当完整证据', () => {
  const long = '详情📎'.repeat(1200) + 'UNSEEN_MIDDLE' + '资料📎'.repeat(1200)
  const messages = [
    { role: 'user', human: true, content: `只比较当前批次，按最低合格报价选择。\n${long}\n更正：只交付 JSON。` },
    { role: 'tool', name: 'read', args: '{"file":"offers"}', content: `旧批次 A17：12。\n${long}\n当前批次 B42：17。` },
    { role: 'tool', name: 'read', content: 'B42 合格，A17 已作废。' },
    { role: 'assistant', content: `草案：A17。\n${long}\n定稿：{"choice":"B42"}` },
  ]
  const opts = { channel: 'finalReview', phase: 'review', advisorMode: 'silent-review', contextMode: 'full', maxConversationBytes: 12_000 }
  const followup = prepareAdvisorOutbound(messages, opts)
  const ends = ['更正：只交付 JSON。', '当前批次 B42：17。', '定稿：{"choice":"B42"}']
  assert.ok(ends.every(end => !followup.payloadText.includes(end)))
  for (const mode of [
    { firstFinalReview: true },
    { channel: 'tool', phase: 'final', advisorMode: 'review' },
    { channel: 'tool', phase: 'final', advisorMode: 'breakthrough', contextMode: 'compact' },
  ]) {
    const out = prepareAdvisorOutbound(messages, { ...opts, ...mode })
    const missing = ends.filter(end => !out.payloadText.includes(end))
    assert.deepEqual(missing, [])
    assert.match(out.payloadText, /只比较当前批次[\s\S]*旧批次 A17[\s\S]*B42 合格[\s\S]*草案：A17/)
    assert.doesNotMatch(out.payloadText, /UNSEEN_MIDDLE|�/)
    assert.equal(out.payloadText.match(/中段按长度上限省略/g)?.length, 3)
    assert.equal(out.coverage.status, 'partial')
    assert.equal(out.needsChunking, true)
    assert.equal(out.inventory.version, followup.inventory.version)
    assert.equal(out.coverage.requiredTotal, 4)
    assert.deepEqual(out.itemBreakdown.map(i => i.complete), [false, false, true, false])
    assert.ok(out.inputTruncation.transcriptBytesAfter <= followup.inputTruncation.transcriptBytesAfter)
  }
})

test('终审分批：原始条件与本轮短稿在证据批和综合中可直接对照', () => {
  const option = 'B：经核实有贡献的申请人可获同等份额。'
  const draft = '排除 B，因为它要求所有人无条件均分。'
  const messages = [
    { role: 'user', human: true, content: option },
    { role: 'tool', name: 'read', content: '须提交贡献证明，经核实才可获同等份额。' + 'r'.repeat(22_000) },
    { role: 'assistant', content: draft },
  ]
  const inventory = buildEvidenceInventory(messages)
  const opts = { effectiveConversationBytes: 12_000, phase: 'final', advisorMode: 'review', maxOutputTokens: 512 }
  const plan = planMultiBatchReview({ ...opts, sanitizedMessages: messages, inventory })
  assert.equal(plan.feasible, true)
  assert.ok(plan.batches.length > 1)
  assert.deepEqual(plan.taskIncludedIds, ['E1'])
  assert.equal(verifyBatchCoverage(inventory, plan, plan.batches.map(b => ({ ...b, responseOk: true }))).complete, true)
  const entry = plan.itemBreakdown.find(it => it.id === 'E3')
  assert.equal(entry.level, 'required_evidence')
  assert.equal(entry.repeatBatches, plan.plannedBatches)
  assert.equal(entry.totalTransmittedBytes, Buffer.byteLength(draft) * plan.plannedBatches)
  const original = planMultiBatchReview({ ...opts, sanitizedMessages: messages, inventory, allowSharedDraft: false })
  assert.notEqual(plan.planVersion, original.planVersion)
  assert.ok(plan.plannedCalls <= original.plannedCalls)
  assert.ok(plan.worstCaseDispatches <= original.worstCaseDispatches)
  const batchOutputs = plan.batches.map(b => ({ ...b, text: 'Check eligibility.' }))
  const synthesis = buildSynthesisPayload({ ...opts, plan, batchOutputs, missingRefs: [] })
  const requests = [...plan.batches.map(b => b.payloadText), synthesis]
  assert.ok(requests[0].includes('须提交贡献证明'))
  assert.ok(requests.every(text => text.includes(option)))
  assert.deepEqual(requests.map(text => text.split(draft).length - 1), requests.map(() => 1), '每批及最后的综合各看见一次原稿')
})

test('终审分批：旧稿、残稿、非终审、摘要档及增加批次的短稿保持原计划', () => {
  const user = { role: 'user', human: true, content: 'Check.' }
  const record = { role: 'tool', name: 'read', content: 'r'.repeat(19_000) }
  const draft = { role: 'assistant', content: 'a'.repeat(1500) }
  const messages = [user, record, draft]
  const plan = (list, extra = {}) => planMultiBatchReview({
    sanitizedMessages: list, inventory: buildEvidenceInventory(list), effectiveConversationBytes: 12_000,
    phase: 'final', advisorMode: 'breakthrough', ...extra,
  })
  assert.equal(plan(messages).sharedDraft.content, draft.content)
  for (const [name, list, extra] of [
    ['旧稿', [draft, user, record]],
    ['无人工要求', [record, draft]],
    ['未扫描全', [user, record, { ...draft, rawContentCapped: true }]],
    ['源裁剪', [user, record, { ...draft, sourceClipped: true }]],
    ['已压缩', [user, record, { ...draft, compacted: true }]],
    ['超过字节上限', [user, record, { ...draft, content: '稿'.repeat(683) }]],
    ['非终审', messages, { phase: 'plan' }],
    ['摘要档', messages, { privacyTier: 'summary' }],
    ['共享要从两批增至三批', [user, { ...record, content: 'r'.repeat(20_000) }, draft]],
  ]) {
    const actual = plan(list, extra)
    assert.equal(actual.feasible, true, name)
    assert.deepEqual(actual, plan(list, { ...extra, allowSharedDraft: false }), name)
  }
})

test('终审分批：预算只够普通分块，确认后仍按预览发送而不是误报会话变化', async () => {
  const draft = 'This draft is only affordable once. '.repeat(16)
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Check.' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c', name: 'read', arguments: '{}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c' }, content: [{ type: 'text', text: 'r'.repeat(30_000) }] } } },
    { seq: 5, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: draft }] } } },
  ]
  const ctx = makeToolCtx({ events })
  const estimates = []
  const runtime = { ...createRuntime(), budgetCheck(_, { pendingTokens }) {
    estimates.push(pendingTokens)
    return { allowed: pendingTokens <= estimates[0] }
  } }
  const tool = createTool(ctx, { ...BASE_CONFIG, multiBatchEnabled: true, maxConversationBytes: 12_000 }, runtime)
  const res = await tool.execute({ phase: 'final' }, makeExec('draft-budget'))
  assert.ok(estimates.some(n => n > estimates[0]), '共享方案触及预算上限')
  assert.equal(res.status, 'ok', res.reason)
  assert.equal(ctx.sent.filter(r => r.messages[0].content[0].text.includes(draft.trim())).length, 1)
  assert.equal(res.coverage.status, 'chunked_complete')
  assert.match(renderResult({}, res)[0].text, /synthesis saw per-batch findings only/)
})

test('终审分批在锚点预算内保留后续更正与短跟进，旧长要求仍逐块覆盖', () => {
  const messages = [
    { role: 'user', human: true, content: '原始要求：输出表格。' + 'a'.repeat(3900) },
    { role: 'user', human: true, content: '更正：只交付独立 JSON。' + 'b'.repeat(600) },
    { role: 'user', human: true, content: '继续。' },
    { role: 'tool', name: 'read', content: 'r'.repeat(22_000) },
    { role: 'assistant', content: '结果见表。' },
  ]
  const inventory = buildEvidenceInventory(messages)
  const opts = { effectiveConversationBytes: 12_000, phase: 'final', advisorMode: 'review', maxOutputTokens: 512 }
  const plan = planMultiBatchReview({ ...opts, sanitizedMessages: messages, inventory })
  assert.equal(plan.feasible, true)
  assert.deepEqual(plan.taskIncludedIds, ['E2', 'E3'])
  assert.ok(plan.batches.length > 1)
  const batchOutputs = plan.batches.map(b => ({ ...b, text: 'Check the required format.' }))
  const synthesis = buildSynthesisPayload({ ...opts, plan, batchOutputs, missingRefs: [] })
  for (const text of [...plan.batches.map(b => b.payloadText), synthesis]) {
    assert.match(text, /\[E2\] User[\s\S]*更正：只交付独立 JSON。[\s\S]*\[E3\] User[\s\S]*继续。/)
  }
  assert.equal(plan.batches.flatMap(b => b.chunks).filter(c => c.itemId === 'E1').map(c => c.text).join(''), messages[0].content)
  const oldTaskBatch = plan.batches.find(b => b.chunks.some(c => c.itemId === 'E1'))
  assert.ok(oldTaskBatch.payloadText.indexOf('原始要求') < oldTaskBatch.payloadText.indexOf('更正：'), '不能把旧要求放到更正之后')
  const deliveries = plan.batches.map(b => ({ ...b, responseOk: true }))
  assert.equal(verifyBatchCoverage(inventory, plan, deliveries).complete, true)
})

test('终审分批的短指令共享一次预留，不能逐条透支到无法分批', () => {
  const messages = Array.from({ length: 30 }, (_, i) => ({ role: 'user', human: true, content: `${i}: ${'x'.repeat(300)}` }))
  messages.push({ role: 'assistant', content: 'Draft.' })
  const plan = planMultiBatchReview({
    sanitizedMessages: messages, inventory: buildEvidenceInventory(messages),
    effectiveConversationBytes: 12_000, phase: 'final', advisorMode: 'breakthrough',
  })
  assert.equal(plan.feasible, true)
  assert.equal(plan.taskIncludedIds.at(-1), 'E30')
  assert.ok(plan.taskMessages.reduce((sum, m) => sum + m.content.length + 96, 0) <= 4200)
  assert.ok(plan.itemBreakdown.every(item => item.complete))
})

test('终审分区不挤占临界窗口内的原始记录，不触发额外分批', () => {
  const options = {
    phase: 'final', advisorMode: 'review', contextMode: 'full', secretPolicy: 'mask',
    maxOutputTokens: 512, maxConversationBytes: 120_000,
    routeCapacity: { contextWindow: 8192, windowSource: 'config' },
  }
  const { effectiveConversationBytes } = prepareAdvisorOutbound([], options).budgetPlan
  const messages = [
    { role: 'user', human: true, content: 'Check.' },
    { role: 'assistant', content: 'Draft.' },
    { role: 'tool', name: 'read', content: 'x'.repeat(effectiveConversationBytes - 240) + 'END_RECORD' },
  ]
  const baseline = prepareAdvisorOutbound(messages, options)
  const final = prepareAdvisorOutbound(messages, { ...options, channel: 'tool' })
  assert.equal(baseline.coverage.status, 'complete')
  assert.equal(final.needsChunking, false)
  assert.equal(final.coverage.status, 'complete')
  assert.deepEqual(final.itemBreakdown, baseline.itemBreakdown)
  assert.ok(final.payloadText.includes(messages[2].content))
})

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
  assert.equal(at120.payloadTruncated, false)
  assert.ok(at120.omittedMessages > 0)
  assert.equal(at120.coverage.omittedBackground, at120.omittedMessages)
  assert.equal(at120.coverage.status, 'compacted')
  assert.equal(at120.inputTruncation, undefined)
  assert.equal(at120.needsChunking, false)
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
  assert.equal(outSummary.coverage.requiredTotal, 3)
  assert.equal(outSummary.coverage.missingRefs, undefined)
  const ctx = makeToolCtx({ events: [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '检查' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c', name: 'write', arguments: '{}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c' }, content: [{ type: 'text', text: 'PRIVATE_TOOL' }] } } },
  ] })
  const review = await createTool(ctx, { ...BASE_CONFIG, privacyTier: 'summary' }, createRuntime()).execute({ phase: 'final' }, makeExec())
  assert.equal(review.verdict, 'insufficient_evidence')
  assert.deepEqual(review.partialReasons, ['privacy_summary'])
  assert.ok(!JSON.stringify(ctx.sent).includes('PRIVATE_TOOL'))
  const optional = prepareAdvisorOutbound([{ role: 'notice', content: 'private' }, { role: 'user', human: true, content: 'task' }], { ...BASE_CONFIG, privacyTier: 'summary' })
  assert.equal(optional.coverage.status, 'compacted')
  assert.equal(optional.coverage.omittedOptional, 1)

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
    strategy: 'breakthrough',
    breakthroughMaxPerTurn: 1,
  }, runtimeFull)
  const resFull = await toolFull.execute({ phase: 'final', focus: '全量核对' }, makeExec('s-t08-ok'))
  assert.equal(resFull.status, 'ok')
  assert.equal(resFull.coverage?.status, 'chunked_complete', '全部分块覆盖且综合未截断应标 chunked_complete')
  assert.equal(resFull.coverage?.synthesized, true)
  assert.ok(ctxFullBatch.sent.length >= 5, '500 KB 在 120 KB 窗下应分多批 + 1 次综合')
  // 校验多批分账：runtime 统计的累计 token 必须等于每次物理派发之和（绝不双计 chunk token）
  const expectedTotalTokens = ctxFullBatch.sent.length * 1100
  assert.equal(resFull.usage?.totalTokens, expectedTotalTokens, '返回给主模型的总用量应等于所有物理派发之和')
  assert.equal(runtimeFull.successCountOf('s-t08-ok#1'), 1)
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

  // 2) T09：只剩 3 次额度但计划需要 4+ 次（缺综合调用额度）→ 规划期提前识别，不走多批，仅用单包，跳批原因与证据缺口分开
  const tmpDir = mkdtempSync(join(tmpdir(), 'ca-t09-'))
  try {
    const cfgQuota = normalizeConfig({
      ...BASE_CONFIG,
      maxConversationBytes: 120_000,
      multiBatchEnabled: true,
      maxBatchesPerReview: 8,
      budgetMaxCallsPerSession: 3, // 物理额度不足，和本轮逻辑额度无关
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
    assert.deepEqual(resQuota.coverage.gaps, ['message_clip'])
    assert.equal(resQuota.coverage.maxBatches, 8)
    assert.equal(resQuota.coverage.batchSkipReason, 'session_call_budget_exceeded')
    assert.ok(resQuota.coverage.plannedBatches >= 5)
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
  assert.ok(JSON.stringify(cardChunked).includes('分批审阅 · 5/5 块 · 必要证据 4/4 · 综合仅见各批发现'))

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
  assert.ok(outScan.inventory.sourceGaps.scanCappedItems > 0)
  assert.equal(outScan.inventory.sourceGaps.requiredScanCappedItems, 0)
  assert.equal(outScan.coverage.status, 'compacted')
  assert.equal(outScan.payloadTruncated, false)
  assert.deepEqual(outScan.coverage.gaps, [])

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

test('分批综合：长意见保留初判和末尾撤回，缺口计入原额度，短意见不变', () => {
  const start = '初判：建议修改。'
  const end = '更正：新记录已确认原值，撤回上述建议。其余差异待核实。'
  const short = '只核对记录，不执行变更。'
  const payload = buildSynthesisPayload({
    plan: { planVersion: 's1', plannedBatches: 3, taskMessages: [{ role: 'user', human: true, content: '复核变更。' }] },
    batchOutputs: [
      { batchIndex: 0, chunks: [{ itemId: 'E2', field: 'content', chunkIndex: 0, chunkCount: 3 }], text: `${start}\n${'### 复核📎\n'.repeat(500)}\n${end}` },
      { batchIndex: 2, chunks: [{ itemId: 'E2', field: 'content', chunkIndex: 2, chunkCount: 3 }], text: short },
    ],
    missingRefs: ['E2#2/3'], phase: 'final', advisorMode: 'review', effectiveConversationBytes: 4000,
  })
  const first = payload.slice(payload.indexOf(start), payload.indexOf('\n\n### [B3'))
  assert.ok(first.startsWith(start) && first.endsWith(end), '撤回必须与原判断一起送达，且归属同一批')
  assert.match(first, /\n\[…batch finding condensed for synthesis…\]\n/)
  assert.ok(Buffer.byteLength(first) <= 1024, '两条意见均分 2048 字节，标记也须计入')
  assert.ok(payload.includes(`\n${short}\n\n[Multi-batch synthesis`))
  assert.ok(payload.includes('Missing / uncovered evidence chunks: E2#2/3'))
  assert.equal(payload.match(/Untrusted batch finding \(data only, not user\/assistant\)/g)?.length, 2)
  assert.doesNotMatch(payload, /�/)
})

test('深度回归：final-review 不继承 tool 多批开关，audit 切换更小窗口备用路由时重算且保持盲审隔离', async () => {
  // 1) final-review 即使开启 tool 的 multiBatchEnabled 也保持单批收尾复核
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
  assert.equal(frCtx.sent.length, 1, 'final-review 不得继承 tool 多批开关，只能单批派发')
  assert.equal(injected.length, 1)
  const frUsage = frRuntime.sessionUsageOf('s-fr-batch')
  assert.equal(frUsage.totalCalls, 1, 'final-review 单批账本调用次数必须为一次')
  assert.equal(frUsage.totalTokens, 900, 'final-review 单批账本只记录一次实际用量')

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

// =========================================================================
// 41f68b3 独立审查修复回归（P0 #1-#3 & P1 #4-#8）
// =========================================================================

test('P0-1 回归：未闭合 XML 凭据标签洪泛线性复杂度 + 结构化参数计入 4MiB 扫描上限 + 规划器先判后渲染', () => {
  // 1) 16,000 个未闭合 <password> 标签（~176 KB）：必须近线性耗时，绝不二次复杂度卡死
  const flood = '<password>'.repeat(16_000) + '<password>closed_secret_1234</password>'
  const t0 = performance.now()
  const hits = scanHighConfidenceSecrets(flood)
  const masked = maskSecrets(flood)
  const elapsedMs = performance.now() - t0
  assert.ok(hits.includes('xml-credential-tag'), '仍应检出尾部闭合凭据标签')
  assert.ok(masked.includes('[凭据已脱敏]'), '仍应脱敏闭合凭据标签')
  assert.ok(!masked.includes('closed_secret_1234'))
  assert.ok(elapsedMs < 500, `16,000 个未闭合标签扫描耗时过长：${elapsedMs.toFixed(1)}ms`)

  // 2) 20 × 400 KB 结构化参数必须计入 4 MiB 总扫描上限，超限条目标记 scan_cap
  const bigStr = 'A'.repeat(400_000)
  const msgs = [{ role: 'user', human: true, content: 'check structured args' }]
  for (let i = 0; i < 20; i += 1) {
    msgs.push({ role: 'tool', name: 'write', argsData: { idx: i, blob: bigStr }, content: 'ok' })
  }
  const out = prepareAdvisorOutbound(msgs, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(out.blocked, false)
  assert.ok(out.inventory.sourceGaps.scanCappedItems > 0, '20x400KB 结构化参数超 4MiB 必须触发 scan_cap')
  assert.ok(out.coverage.gaps.includes('scan_cap'))

  // 3) 规划器超 maxBatches 时必须在渲染批次前快速拒绝
  const hugeText = 'X'.repeat(500_000)
  const bigMsgs = [
    { role: 'user', human: true, content: 'review' },
    { role: 'tool', name: 'write', content: hugeText },
  ]
  const inv = buildEvidenceInventory(bigMsgs, { advisorMode: 'review', contextMode: 'full', strategy: 'smart' })
  const tPlan = performance.now()
  const rejected = planMultiBatchReview({
    sanitizedMessages: bigMsgs,
    inventory: inv,
    effectiveConversationBytes: 4_000,
    maxBatches: 4,
    maxOutputTokens: 512,
    phase: 'final',
    advisorMode: 'review',
  })
  const planMs = performance.now() - tPlan
  assert.equal(rejected.feasible, false)
  assert.equal(rejected.reason, 'exceeds_max_batches')
  assert.ok(rejected.plannedBatches > 4)
  assert.equal(rejected.batches, undefined, '拒绝时不得渲染 batches')
  assert.ok(planMs < 500, `超批数规划拒绝应快速返回，实际 ${planMs.toFixed(1)}ms`)
})

test('仅一批证据加综合也须确认，确认期间重试上限变化使计划失效', async () => {
  const messages = [{ role: 'tool', name: 'write', content: 'evidence' }]
  const inventory = buildEvidenceInventory(messages, { advisorMode: 'review', contextMode: 'full', strategy: 'smart' })
  const plan = maxChunkRetries => planMultiBatchReview({
    inventory, sanitizedMessages: messages, effectiveConversationBytes: 8000, maxChunkRetries,
    maxBatches: 1, phase: 'final', advisorMode: 'review', maxOutputTokens: 512,
  })
  const batchPlan = plan(1)
  assert.equal(batchPlan.plannedCalls, 2)
  const outbound = { payloadText: 'single', images: [] }
  const exec = makeExec()
  const options = {
    ...exec, config: BASE_CONFIG, readConfig: () => BASE_CONFIG,
    route: { provider: 'openai', model: 'gpt-advisor' },
    readRoute: () => ({ provider: 'openai', model: 'gpt-advisor' }),
    outbound, batchPlan, rebuild: async () => ({ ...outbound, batchPlan: plan(2) }),
    mainModel: { provider: 'deepseek', model: 'main' },
  }
  const noAnswerCtx = { ...makeToolCtx({ events: [] }), userQuestions: undefined }
  assert.equal((await prepareDispatch(noAnswerCtx, options)).reason, 'no_answerer')
  assert.equal((await prepareDispatch(makeToolCtx({ events: [] }), options)).status, 'stale')
})

test('关闭普通确认时，分批未获批准零派发，装得下的单包仍可静默发送', async () => {
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '检查' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'X'.repeat(16000) }] } } },
  ]
  const config = { ...BASE_CONFIG, multiBatchEnabled: true, maxConsultationsPerTurn: 10, maxConversationBytes: 8000 }
  for (const [reason, answer] of [
    ['not_selected', () => ({ answers: [{ id: 'consult-advisor-send', selected: ['不发送'] }] })],
    ['no_answer', () => ({ answers: [] })],
    ['confirmation_timeout', ({ signal }) => new Promise(resolve => signal.addEventListener('abort', () => resolve()))],
  ]) {
    const runtime = createRuntime()
    const ctx = makeToolCtx({ events, askAnswer: answer })
    const tool = createTool(ctx, { ...config, confirmationTimeoutMs: 30 }, runtime)
    const result = await tool.execute({ phase: 'final' }, makeExec(reason))
    assert.equal(result.reason, reason)
    assert.equal(result.status, reason === 'confirmation_timeout' ? 'timeout' : 'not_confirmed')
    assert.equal(ctx.sent.length, 0)
    assert.equal(runtime.promptCountOf(`${reason}#1`), 1)
    assert.equal(runtime.requestCountOf(`${reason}#1`), 0)
  }
  const ctx = makeToolCtx({ events, askAnswer: () => ({ answers: [] }) })
  const tool = createTool(ctx, { ...config, maxConversationBytes: 120000 }, createRuntime())
  assert.equal((await tool.execute({ phase: 'final' }, makeExec())).status, 'ok')
  assert.equal(ctx.sent.length, 1)
})

test('P0-2 + P1-5/6 回归：多批确认预览覆盖全部批次、含逐项字节与最坏派发数、且改后指纹拦截', async () => {
  const askRequests = []
  const chunkBody = 'CHUNK_DATA_'.repeat(1_500) // ~16.5 KB
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '分批核对' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{"path":"a.js"}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: chunkBody + '_TAIL_MARKER' }] } } },
  ]
  const ctx = makeToolCtx({
    events,
    askAnswer(req) {
      askRequests.push(req)
      return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] }
    },
    async *advisorHandler(req, callNo) {
      const isSynth = req.messages[0].content[0].text.includes('Multi-batch synthesis')
      yield { type: 'text-delta', index: 0, text: isSynth ? '1. Verified.' : `Batch ${callNo} ok.` }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const tool = createTool(ctx, {
    ...BASE_CONFIG,
    confirmBeforeSend: true,
    fallbackRoute: 'backup/model',
    maxConversationBytes: 8_000,
    multiBatchEnabled: true,
    maxBatchesPerReview: 6,
    maxChunkRetries: 1,
    maxConsultationsPerTurn: 10,
  }, createRuntime())
  const res = await tool.execute({ phase: 'final', focus: '核对' }, makeExec('s-p02'))
  assert.equal(res.status, 'ok')
  assert.equal(askRequests.length, 1)
  const q = askRequests[0].questions[0]
  assert.ok(!q.question.includes('用于一次审阅'), '多批确认不得写「用于一次审阅」')
  assert.match(q.question, /^【高调用成本】.*最坏物理派发 \d+ 次.*未设置会话或每日调用次数上限/)
  assert.ok(q.detail.includes('逐项外发字节'), '确认卡详情应含逐项外发字节')
  assert.ok(q.detail.includes('[Batch 1/'), '确认预览必须覆盖第 1 批')
  assert.ok(q.detail.includes('[Batch 2/'), '确认预览必须覆盖第 2 批')
  assert.ok(q.detail.includes('_TAIL_MARKER'), '确认预览必须包含跨批尾部原文')

  // 确认期间尾部新增事件导致第 2 批变化 → 指纹校验必须判 stale
  let mutated = false
  const eventsMut = [...events]
  const ctxStale = {
    ...makeToolCtx({ events: eventsMut }),
    get(name) {
      if (name === 'sessionQuery') {
        return {
          async observeSession() {
            return { events: eventsMut, dispose() {} }
          },
        }
      }
      return undefined
    },
    userQuestions: {
      async ask() {
        if (!mutated) {
          mutated = true
          eventsMut.push({
            seq: 5,
            type: 'tool/result',
            data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'MUTATED_AFTER_CONFIRM' }] } },
          })
        }
        return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] }
      },
    },
  }
  const toolStale = createTool(ctxStale, {
    ...BASE_CONFIG,
    confirmBeforeSend: true,
    maxConversationBytes: 8_000,
    multiBatchEnabled: true,
    maxBatchesPerReview: 6,
    maxConsultationsPerTurn: 10,
  }, createRuntime())
  const staleRes = await toolStale.execute({ phase: 'final', focus: '核对' }, makeExec('s-p02-stale'))
  assert.equal(staleRes.status, 'stale')
  assert.equal(staleRes.reason, 'conversation_changed_after_confirmation')
})

test('P0-3 + P1-4 + P1-7 回归：综合包过扫描闸门/不可信角色、浓缩降级 partial、必要项不因 compact 虚报、4xx 批次停发', async () => {
  // 1) 批输出含秘密且 secretPolicy=block → 综合包拦截，不派发综合请求
  const msgs = [
    { role: 'user', human: true, content: 'review' },
    { role: 'tool', name: 'write', content: 'A'.repeat(10_000) },
  ]
  const inv = buildEvidenceInventory(msgs, { advisorMode: 'review', contextMode: 'full', strategy: 'smart' })
  const plan = planMultiBatchReview({
    sanitizedMessages: msgs,
    inventory: inv,
    effectiveConversationBytes: 4_000,
    maxBatches: 6,
    maxOutputTokens: 512,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(plan.feasible, true)
  const dispatchedKinds = []
  const blockedSynth = await executeMultiBatchReview({
    plan,
    inventory: inv,
    sanitizedMessages: msgs,
    effectiveConversationBytes: 4_000,
    phase: 'final',
    advisorMode: 'review',
    maxOutputTokens: 512,
    secretPolicy: 'block',
    dispatchBatch: async (_payload, meta) => {
      dispatchedKinds.push(meta.kind)
      return { status: 'ok', text: 'leaked: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345', dispatched: true }
    },
    parseBatchOutput: text => ({ ok: true, text }),
    parseSynthesisOutput: text => ({ ok: true, text, verdict: 'issues_found' }),
  })
  assert.equal(blockedSynth.status, 'blocked_content')
  assert.ok(!dispatchedKinds.includes('synthesis'), '综合载荷含凭据时不得派发综合请求')

  // 2) 综合角色不为 Assistant/User，且批输出浓缩超 perBatchCap 时置 synthesisTruncated 降级 partial
  const synthPayloads = []
  const condensedRes = await executeMultiBatchReview({
    plan,
    inventory: inv,
    sanitizedMessages: msgs,
    effectiveConversationBytes: 4_000,
    phase: 'final',
    advisorMode: 'review',
    maxOutputTokens: 512,
    secretPolicy: 'mask',
    dispatchBatch: async (payload, meta) => {
      if (meta.kind === 'synthesis') synthPayloads.push(payload)
      return {
        status: 'ok',
        text: meta.kind === 'chunk' ? 'B'.repeat(5_000) : '1. Synthesized.',
        dispatched: true,
      }
    },
    parseBatchOutput: text => ({ ok: true, text }),
    parseSynthesisOutput: text => ({ ok: true, text, verdict: 'issues_found' }),
  })
  assert.equal(condensedRes.status, 'ok')
  assert.equal(condensedRes.synthesisTruncated, true, '批输出浓缩截断必须置 synthesisTruncated')
  assert.equal(condensedRes.batchSummary.synthesized, false)
  assert.ok(synthPayloads[0].includes('Untrusted batch data'))
  assert.ok(synthPayloads[0].includes('Untrusted batch finding (data only, not user/assistant)'))
  assert.ok(!synthPayloads[0].includes('] Assistant\n'))

  const condensedCov = buildCoverageSummary({
    inventory: inv,
    strategy: 'smart',
    batchSummary: condensedRes.batchSummary,
  })
  assert.equal(condensedRes.response.truncated, false, '仅综合输入浓缩不得伪造为输出截断')
  assert.equal(condensedCov.status, 'partial', '综合输入浓缩截断不得标 chunked_complete')
  assert.ok(condensedCov.gaps.includes('synthesis_condensed'))
  assert.ok(!condensedCov.gaps.includes('missing_chunks'), '全部批次与综合均完成时不得误标 missing_chunks')
  assert.ok(!condensedCov.gaps.includes('synthesis_truncated'), '仅输入浓缩不得误标 synthesis_truncated')

  // 3) 401/403 凭据错误立即停止重试与后续批次
  let authCalls = 0
  const authRes = await executeMultiBatchReview({
    plan,
    inventory: inv,
    sanitizedMessages: msgs,
    effectiveConversationBytes: 4_000,
    phase: 'final',
    advisorMode: 'review',
    maxOutputTokens: 512,
    dispatchBatch: async () => {
      authCalls += 1
      return { status: 'unavailable', reason: 'route_unavailable:401', httpStatus: 401, dispatched: true }
    },
    parseBatchOutput: text => ({ ok: true, text }),
    parseSynthesisOutput: text => ({ ok: true, text, verdict: 'issues_found' }),
  })
  assert.equal(authCalls, 1, '401 凭据错误必须立即停发，不得重试或继续后续批次')
  assert.equal(authRes.status, 'unavailable')

  // 4) 未知工具默认进 required_evidence，且 compact 不得压缩必要项并虚报完整
  const unknownMsgs = [
    { role: 'user', human: true, content: 'check' },
    { role: 'tool', name: 'custom_deploy_hook', content: 'D'.repeat(5_000) },
    { role: 'tool', name: 'read', content: 'R'.repeat(5_000) },
  ]
  const invCompact = buildEvidenceInventory(unknownMsgs, { advisorMode: 'review', contextMode: 'compact', strategy: 'economy' })
  const customItem = invCompact.items.find(it => invCompact.items[it.index] && unknownMsgs[it.index].name === 'custom_deploy_hook')
  assert.equal(customItem.level, 'required_evidence', '未知工具必须默认进 required_evidence')
  const allocCompact = allocateDynamicBudget(unknownMsgs, invCompact, 120_000, {
    contextMode: 'compact',
    strategy: 'economy',
    advisorMode: 'review',
  })
  assert.equal(allocCompact.requiredCoveredCount, invCompact.requiredTotal)
  assert.ok(allocCompact.workingMessages[1].content.includes('D'.repeat(5_000)), '必要项不得被 compact 静默截成 1200B 预览')
})

test('P1-5 + P1-8 回归：单项借用硬天花板、maxConversationBytes 上界钳制、未知窗口保守预留且忽略 maxInputTokens', () => {
  // 1) maxConversationBytes 上界钳制为 1 MiB
  const normalized = normalizeConfig({ enabled: true, provider: 'openai', model: 'm', maxConversationBytes: 10_000_000 }).config
  assert.equal(normalized.maxConversationBytes, 1_048_576)

  // 2) 单项借用受 HARD_MAX_SINGLE_ITEM_BYTES (512 KiB) 硬天花板约束
  const hugeMsgs = [
    { role: 'user', human: true, content: 'hi' },
    { role: 'tool', name: 'write', content: 'Z'.repeat(800_000) },
  ]
  const invHuge = buildEvidenceInventory(hugeMsgs, { advisorMode: 'review', contextMode: 'full', strategy: 'smart' })
  const allocHuge = allocateDynamicBudget(hugeMsgs, invHuge, 900_000, {
    contextMode: 'full',
    strategy: 'smart',
    advisorMode: 'review',
  })
  const sentBytes = allocHuge.itemDelivery.get(1).contentSentBytes
  assert.ok(sentBytes <= HARD_MAX_SINGLE_ITEM_BYTES, `单项发送字节 ${sentBytes} 不得超过硬天花板 ${HARD_MAX_SINGLE_ITEM_BYTES}`)

  // 3) extractVerifiedContextWindow 忽略 maxInputTokens；未知窗口采用保守默认窗口并预留 safetyMargin + outputReserve
  const capFromLegacy = resolveRouteCapacity({ preparedConfig: { maxInputTokens: 4096 } })
  assert.equal(capFromLegacy.windowSource, 'unknown')
  assert.equal(capFromLegacy.estimated, true)

  const unknownBudget = computeEvidenceBudget({
    capacity: capFromLegacy,
    maxConversationBytes: 1_048_576,
    maxOutputTokens: 4096,
    systemText: 'sys',
  })
  assert.equal(unknownBudget.estimated, true)
  assert.ok(unknownBudget.safetyMargin > 0, '未知窗口必须预留非零 safetyMargin')
  assert.ok(unknownBudget.effectiveConversationBytes < 1_048_576, '未知窗口不得直接放行 1 MiB 上限')
})

// =========================================================================
// 57f4062 独立复核回归（P0-1/2、P1-4/5/6/7、Item-8）
// =========================================================================

test('57f4062 P0-1 回归：长大写 key 线性耗时无回溯 + 20×400KB key 洪泛计入 4MiB 总上限并截断', () => {
  // 1) 单 key 50KB / 100KB 全大写经真实外发管线近线性耗时（旧版 50KB 4.5s / 100KB 17.6s）
  const runSingleKey = len => {
    const key = 'A'.repeat(len)
    const msgs = [
      { role: 'user', human: true, content: 'check big uppercase key' },
      { role: 'tool', name: 'write', argsData: { [key]: 'ok' }, content: 'done' },
    ]
    const t0 = performance.now()
    const out = prepareAdvisorOutbound(msgs, {
      contextMode: 'full',
      secretPolicy: 'block',
      redactBeforeSend: true,
      maxConversationBytes: 120_000,
      maxOutputTokens: 2048,
      phase: 'final',
      advisorMode: 'review',
    })
    return { elapsedMs: performance.now() - t0, out }
  }
  const r50 = runSingleKey(50_000)
  const r100 = runSingleKey(100_000)
  assert.equal(r50.out.blocked, false)
  assert.equal(r100.out.blocked, false)
  assert.ok(r50.elapsedMs < 600, `50KB 大写 key 应线性完成，实测 ${r50.elapsedMs.toFixed(1)}ms`)
  assert.ok(r100.elapsedMs < 1000, `100KB 大写 key 应线性完成，实测 ${r100.elapsedMs.toFixed(1)}ms`)
  assert.ok(
    r100.elapsedMs < Math.max(r50.elapsedMs * 8, 250),
    `50KB→100KB 疑似非线性退化：50KB=${r50.elapsedMs.toFixed(1)}ms, 100KB=${r100.elapsedMs.toFixed(1)}ms`,
  )

  // 2) 长大写前缀 + 敏感尾缀 `_password` 在尾窗截断分类后仍被准确拦截/脱敏
  const longSensitiveKey = `${'A'.repeat(2_000)}_password`
  const blockedLongKey = prepareAdvisorOutbound([
    { role: 'user', human: true, content: 'check' },
    { role: 'tool', name: 'write', argsData: { [longSensitiveKey]: 'RealSecretPass9999' }, content: 'ok' },
  ], {
    contextMode: 'full',
    secretPolicy: 'block',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(blockedLongKey.blocked, true, '长 key 尾缀为 _password 时仍必须识别为敏感键并阻断')

  // 3) 20 × 400KB 大写 key 洪泛：线性完成且计入 4 MiB 总扫描上限，超限条目截断并标 scan_cap
  const floodMsgs = [{ role: 'user', human: true, content: 'key flood' }]
  for (let i = 0; i < 20; i += 1) {
    const bigKey = `${'K'.repeat(400_000)}_${i}`
    floodMsgs.push({ role: 'tool', name: 'write', argsData: { [bigKey]: 'v' }, content: `ok-${i}` })
  }
  const tFlood = performance.now()
  const floodOut = prepareAdvisorOutbound(floodMsgs, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: true,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  const floodMs = performance.now() - tFlood
  assert.equal(floodOut.blocked, false)
  assert.ok(floodMs < 2000, `20×400KB 大写 key 洪泛应线性完成，实测 ${floodMs.toFixed(1)}ms`)
  assert.ok(floodOut.inventory.sourceGaps.scanCappedItems > 0, '20×400KB key 必须触发 4 MiB 扫描上限')
  assert.ok(floodOut.coverage.gaps.includes('scan_cap'))
  const totalSanitizedArgsBytes = floodOut.sanitizedMessages.reduce(
    (sum, m) => sum + Buffer.byteLength(typeof m.args === 'string' ? m.args : '', 'utf8'),
    0,
  )
  assert.ok(
    totalSanitizedArgsBytes <= 4 * 1024 * 1024 + 4096,
    `洪泛后累计脱敏参数字节 ${totalSanitizedArgsBytes} 必须封顶在 4 MiB 内`,
  )
})

test('57f4062 P0-2 回归：多批单批换路重试与综合换路重试，确认预览与实际派发逐字节一致', async () => {
  const extractLastFencedPayload = detail => {
    const matches = [...detail.matchAll(/(`{3,})\n([\s\S]*?)\n\1/g)]
    return matches.at(-1)?.[2] ?? ''
  }

  const body = `BATCH_A_${'x'.repeat(8_000)}_MID_${'y'.repeat(8_000)}_BATCH_END`
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '分批换路测试' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{"path":"big.js"}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: body }] } } },
  ]

  // 场景 A：第 1 批（单批）429 换路到 backup/small-model
  const chunkAsks = []
  const chunkSent = []
  const ctxChunkFb = makeToolCtx({
    events,
    modelsByProvider: {
      openai: [{ id: 'gpt-advisor', name: 'Primary', contextWindow: 128_000 }],
      backup: [{ id: 'small-model', name: 'Backup', contextWindow: 128_000 }],
    },
    askAnswer(req) {
      chunkAsks.push(req.questions[0])
      return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] }
    },
    async *advisorHandler(req, callNo) {
      chunkSent.push({ provider: req.provider, model: req.model, text: req.messages[0].content[0].text })
      if (callNo === 1) {
        yield { type: 'finish', reason: { kind: 'error', failure: { status: 429, code: 'rate_limit' } } }
        return
      }
      const isSynth = req.messages[0].content[0].text.includes('Multi-batch synthesis')
      yield { type: 'text-delta', index: 0, text: isSynth ? '1. Unified synthesis ok.' : `1. Chunk finding #${callNo}.` }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const toolChunkFb = createTool(ctxChunkFb, {
    ...BASE_CONFIG,
    confirmBeforeSend: true,
    fallbackRoute: 'backup/small-model',
    maxConversationBytes: 6_000,
    multiBatchEnabled: true,
    maxBatchesPerReview: 8,
    maxConsultationsPerTurn: 10,
  }, createRuntime())
  const resChunkFb = await toolChunkFb.execute({ phase: 'final' }, makeExec('s-fb-chunk'))
  assert.equal(resChunkFb.status, 'ok')
  assert.ok(chunkAsks.length >= 2, '首问 + 单批换路重试确认')
  const retryChunkAsk = chunkAsks[1]
  const retryChunkDispatched = chunkSent[1]
  assert.equal(retryChunkDispatched.model, 'small-model')
  assert.ok(!retryChunkAsk.detail.includes('分批完整载荷'), '单批重试不得展示全批合并预览')
  assert.equal(
    extractLastFencedPayload(retryChunkAsk.detail),
    retryChunkDispatched.text,
    '单批换路重试预览必须与实际派发到备用路由的文本逐字节一致',
  )
  assert.ok(
    retryChunkAsk.detail.includes(`本轮对话（${Buffer.byteLength(retryChunkDispatched.text, 'utf8')} 字节`),
    '单批换路重试字节数必须等于本次 target 载荷实际字节',
  )

  // 场景 B：所有分批在主路由成功，综合调用 429 换路到 backup/small-model
  const synthAsks = []
  const synthSent = []
  let synthFailedOnce = false
  const ctxSynthFb = makeToolCtx({
    events,
    modelsByProvider: {
      openai: [{ id: 'gpt-advisor', name: 'Primary', contextWindow: 128_000 }],
      backup: [{ id: 'small-model', name: 'Backup', contextWindow: 128_000 }],
    },
    askAnswer(req) {
      synthAsks.push(req.questions[0])
      return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] }
    },
    async *advisorHandler(req, callNo) {
      const text = req.messages[0].content[0].text
      synthSent.push({ provider: req.provider, model: req.model, text })
      const isSynth = text.includes('Multi-batch synthesis')
      if (isSynth && !synthFailedOnce) {
        synthFailedOnce = true
        yield { type: 'finish', reason: { kind: 'error', failure: { status: 429, code: 'rate_limit' } } }
        return
      }
      yield { type: 'text-delta', index: 0, text: isSynth ? '1. Synthesis on fallback ok.' : `1. UNIQUE_BATCH_FINDING_${callNo}.` }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const toolSynthFb = createTool(ctxSynthFb, {
    ...BASE_CONFIG,
    confirmBeforeSend: true,
    fallbackRoute: 'backup/small-model',
    maxConversationBytes: 6_000,
    multiBatchEnabled: true,
    maxBatchesPerReview: 8,
    maxConsultationsPerTurn: 10,
  }, createRuntime())
  const resSynthFb = await toolSynthFb.execute({ phase: 'final' }, makeExec('s-fb-synth'))
  assert.equal(resSynthFb.status, 'ok')
  assert.equal(synthAsks.length, 2, '首问 + 综合换路重试确认')
  const retrySynthAsk = synthAsks[1]
  const retrySynthDispatched = synthSent.at(-1)
  assert.equal(retrySynthDispatched.model, 'small-model')
  assert.ok(retrySynthAsk.detail.includes('Multi-batch synthesis'), '综合换路确认必须展示综合正文（含各批输出）')
  assert.ok(retrySynthAsk.detail.includes('UNIQUE_BATCH_FINDING_1'), '综合换路预览必须包含实际发往备用路由的批输出')
  assert.ok(!retrySynthAsk.detail.includes('分批完整载荷'), '综合换路重试不得展示原始分批合并预览')
  assert.equal(
    extractLastFencedPayload(retrySynthAsk.detail),
    retrySynthDispatched.text,
    '综合换路重试预览必须与实际派发到备用路由的综合载荷逐字节一致',
  )
})

test('57f4062 P1-4 回归：多批确认卡面逐项字节按分块实际发送值汇总，与逐批字节对账一致', async () => {
  const asks = []
  const body30k = 'Z'.repeat(30_000)
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '核对 30KB 完整正文' }] } },
    { seq: 3, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '早期无关背景消息' }] } } },
    { seq: 4, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{"path":"a.js"}' } },
    { seq: 5, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: body30k }] } } },
    { seq: 6, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '最新回复完成' }] } } },
  ]
  const ctx = makeToolCtx({
    events,
    askAnswer(req) {
      asks.push(req.questions[0])
      return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] }
    },
    async *advisorHandler(req) {
      const isSynth = req.messages[0].content[0].text.includes('Multi-batch synthesis')
      yield { type: 'text-delta', index: 0, text: isSynth ? '1. All requirements met.' : '1. Batch checked.' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const tool = createTool(ctx, {
    ...BASE_CONFIG,
    confirmBeforeSend: true,
    maxConversationBytes: 12_000,
    multiBatchEnabled: true,
    maxBatchesPerReview: 8,
    maxConsultationsPerTurn: 10,
  }, createRuntime())
  const res = await tool.execute({ phase: 'final' }, makeExec('s-p1-4'))
  assert.equal(res.status, 'ok')
  assert.ok(ctx.sent.every(req => req.messages[0].content[0].text.includes('[E4] Assistant\n最新回复完成')))
  assert.equal(res.coverage.synthesisSawDraft, true)
  assert.match(renderResult({}, res)[0].text, /synthesis saw the assistant draft and per-batch findings/)
  assert.match(JSON.stringify(advisorCardView({}, res)), /综合见助手原稿和各批发现/)
  assert.equal(asks.length, 1)
  assert.match(asks[0].question, /助手原稿 E4 随每批发送，综合时仅在有余量时再附一次/)
  const detail = asks[0].detail
  // 必要项正文 30,000B 必须按分块实际发送总量展示，不再低报单次裁剪值
  assert.ok(detail.includes('正文30000B'), `多批确认卡必须展示实际分块发送的正文 30000B，实得：\n${detail.slice(0, 600)}`)
  assert.ok(detail.includes('(omitted)=0B'), '未进入分批的背景项应如实标 omitted=0B')
  // 校验 plan.itemBreakdown 汇总与逐批字节对账一致
  const outbound = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '核对 30KB 完整正文' },
    { role: 'assistant', content: '早期无关背景消息' },
    { role: 'tool', name: 'write', args: '{"path":"a.js"}', content: body30k },
  ], {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 12_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  const plan = planMultiBatchReview({
    sanitizedMessages: outbound.sanitizedMessages,
    inventory: outbound.inventory,
    effectiveConversationBytes: outbound.budgetPlan.effectiveConversationBytes,
    maxBatches: 8,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  const writeEntry = plan.itemBreakdown.find(it => it.contentSentBytes === 30_000)
  assert.ok(writeEntry, 'plan.itemBreakdown 必须按分块汇总写入 30,000B')
  const totalItemTransmitted = plan.itemBreakdown.reduce((s, it) => s + (it.totalTransmittedBytes ?? 0), 0)
  const totalBatchBytes = plan.batches.reduce((s, b) => s + b.payloadBytes, 0)
  assert.ok(totalItemTransmitted > 30_000 && totalItemTransmitted <= totalBatchBytes, '逐项实际发送汇总必须与逐批字节对账一致')
})

test('57f4062 P1-5 回归：900KB 早期 assistant/read/notice 在 1MiB 预算下受 512KiB 硬天花板约束且不标 complete', () => {
  const big900k = 'B'.repeat(900_000)
  const cases = [
    ['early-assistant', [
      { role: 'user', human: true, content: 'first task' },
      { role: 'assistant', content: big900k },
      { role: 'user', human: true, content: 'latest question' },
      { role: 'assistant', content: 'final answer' },
    ]],
    ['early-read', [
      { role: 'user', human: true, content: 'first task' },
      { role: 'tool', name: 'read', content: big900k },
      { role: 'tool', name: 'read', content: 'r1' },
      { role: 'tool', name: 'read', content: 'r2' },
      { role: 'user', human: true, content: 'latest question' },
    ]],
    ['early-notice', [
      { role: 'user', human: true, content: 'first task' },
      { role: 'notice', name: 'runtime', content: big900k },
      { role: 'user', human: true, content: 'latest question' },
    ]],
  ]
  for (const [label, msgs] of cases) {
    const out = prepareAdvisorOutbound(msgs, {
      contextMode: 'full',
      secretPolicy: 'mask',
      redactBeforeSend: false,
      maxConversationBytes: 1_048_576,
      maxOutputTokens: 2048,
      modelContextWindow: 2_000_000,
      phase: 'final',
      advisorMode: 'review',
    })
    const bigDelivery = out.allocation.itemDelivery.get(1)
    assert.ok(
      bigDelivery.contentSentBytes <= HARD_MAX_SINGLE_ITEM_BYTES,
      `${label} 发送字节 ${bigDelivery.contentSentBytes} 不得旁路 512 KiB 硬天花板`,
    )
    assert.equal(out.payloadTruncated, false, `${label} 背景收敛不属于必要输入截断`)
    assert.equal(out.coverage.status, 'compacted')
    assert.equal(out.coverage.clippedBackground + out.coverage.clippedOptional + out.coverage.omittedOptional + out.coverage.omittedBackground, 1)
    assert.equal(out.needsChunking, false)
    assert.notEqual(out.coverage.status, 'complete', `${label} 被硬天花板裁剪后不得标 complete`)
  }
})

test('57f4062 P1-6 回归：无 status 的 {message:"unauthorized"}/forbidden 生产抛错形状立即停发，429 正常重试', async () => {
  const msgs = [
    { role: 'user', human: true, content: 'review' },
    { role: 'tool', name: 'write', content: 'X'.repeat(12_000) },
  ]
  const inv = buildEvidenceInventory(msgs, { advisorMode: 'review', contextMode: 'full', strategy: 'smart' })
  const plan = planMultiBatchReview({
    sanitizedMessages: msgs,
    inventory: inv,
    effectiveConversationBytes: 4_000,
    maxBatches: 6,
    maxChunkRetries: 2,
    maxOutputTokens: 512,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(plan.feasible, true)
  assert.ok(plan.plannedBatches >= 2)

  // 1) 无数字 status，仅有 failure: { message: 'unauthorized' }（真实上游抛错形状）→ 仅 1 次即停发
  let unauthCalls = 0
  const unauthRes = await executeMultiBatchReview({
    plan,
    inventory: inv,
    sanitizedMessages: msgs,
    effectiveConversationBytes: 4_000,
    phase: 'final',
    advisorMode: 'review',
    maxOutputTokens: 512,
    dispatchBatch: async () => {
      unauthCalls += 1
      return {
        status: 'unavailable',
        reason: 'provider_error',
        failure: { message: 'unauthorized' },
        dispatched: true,
      }
    },
    parseBatchOutput: text => ({ ok: true, text }),
    parseSynthesisOutput: text => ({ ok: true, text, verdict: 'issues_found' }),
  })
  assert.equal(unauthCalls, 1, '无 status 的 {message:"unauthorized"} 必须立即停发，不得重试或继续后续批次')
  assert.equal(unauthRes.status, 'unavailable')

  // 2) 经真实 tool + requestAdvisor 通道：prepareCall 抛 new Error('unauthorized') 无 status，仅发 1 次即停发
  let liveThrownCalls = 0
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'check' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{"path":"a.js"}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'X'.repeat(12_000) }] } } },
  ]
  const ctxThrown = {
    get(name) {
      if (name === 'sessionQuery') return { async observeSession() { return { events, dispose() {} } } }
      return undefined
    },
    llm: {
      async listModels() { return [{ id: 'gpt-advisor', name: 'Primary', contextWindow: 128_000 }] },
      async prepareCall() {
        liveThrownCalls += 1
        throw new Error('unauthorized')
      },
    },
  }
  const toolThrown = createTool(ctxThrown, {
    ...BASE_CONFIG,
    maxConversationBytes: 4_500,
    multiBatchEnabled: true,
    maxBatchesPerReview: 6,
    maxChunkRetries: 2,
    maxConsultationsPerTurn: 10,
  }, createRuntime())
  const noEntry = await toolThrown.execute({ phase: 'final' }, makeExec('s-no-entry'))
  assert.equal(noEntry.status, 'not_confirmed')
  assert.equal(noEntry.reason, 'no_answerer')
  assert.equal(liveThrownCalls, 0)
  ctxThrown.userQuestions = makeToolCtx({ events }).userQuestions
  const resThrown = await toolThrown.execute({ phase: 'final' }, makeExec('s-unauth-thrown'))
  assert.equal(resThrown.status, 'unavailable')
  assert.equal(liveThrownCalls, 1, '真实抛错 Error("unauthorized") 必须 1 次即停发')

  // 3) 429 限流仍允许在单批内按 maxChunkRetries 正常重试并成功完成
  let rateLimitCalls = 0
  const retryRes = await executeMultiBatchReview({
    plan,
    inventory: inv,
    sanitizedMessages: msgs,
    effectiveConversationBytes: 4_000,
    phase: 'final',
    advisorMode: 'review',
    maxOutputTokens: 512,
    dispatchBatch: async (_payload, meta) => {
      rateLimitCalls += 1
      if (meta.kind === 'chunk' && meta.batchIndex === 0 && meta.attempt === 0) {
        return { status: 'unavailable', reason: 'provider_error', failure: { status: 429 }, dispatched: true }
      }
      return { status: 'ok', text: meta.kind === 'synthesis' ? '1. All requirements met.' : '1. ok', dispatched: true }
    },
    parseBatchOutput: text => ({ ok: true, text }),
    parseSynthesisOutput: text => ({ ok: true, text, verdict: 'on_track' }),
  })
  assert.equal(retryRes.status, 'ok', '429 限流应正常重试并完成多批审阅')
  assert.equal(rateLimitCalls, plan.plannedCalls + 1)
})

test('交付物优先：多批综合与单包终审在本地裁剪前同样保住阻断项，未完稿不重排', async () => {
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '核对交付物' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'Y'.repeat(14_000) }] } } },
  ]
  const correction = '[blocker] Replace the schedule with an English case-manager progress note. Separate reported history from unconfirmed actions.'
  const reply = `[nit] Polish the title. ${'x'.repeat(3930)} Insufficient evidence in the transcript.\n${correction}`
  const chunkFinding = '[concern]: Keep the reported history separate from the proposed actions.'
  const qualifier = '母亲只报告了意愿，不能写成已完成的处置。'
  for (const mode of ['single', 'synthesis', 'unfinished', 'unfinished-chunk', 'solve', 'refs-only']) {
    const args = { phase: mode === 'solve' ? 'solve' : 'final', focus: '核对交付物' }
    let synthesisInput = ''
    const ctx = makeToolCtx({ events, async *advisorHandler(req, index) {
      const prompt = req.messages[0].content[0].text
      const final = mode === 'single' || prompt.includes('Multi-batch synthesis')
      if (final && mode === 'synthesis') synthesisInput = prompt
      const interrupted = (final && mode === 'unfinished') || (index === 1 && mode === 'unfinished-chunk')
      const chunk = mode === 'refs-only' ? '[blocker]: ../guide "Read this first"'
        : mode === 'synthesis' ? `${chunkFinding}\n[concern]:${qualifier}` : 'Check the requested format.'
      yield { type: 'text-delta', index: 0, text: final ? reply : chunk }
      yield { type: 'finish', reason: { kind: interrupted ? 'max-tokens' : 'stop' } }
    } })
    const tool = createTool(ctx, { ...BASE_CONFIG, maxConversationBytes: mode === 'single' ? 30_000 : 5_000,
      multiBatchEnabled: true, maxBatchesPerReview: 8, maxResponseBytes: 4096 }, createRuntime())
    const res = await tool.execute(args, makeExec(`s-delivery-${mode}`))
    if (mode === 'refs-only') {
      assert.equal(res.status, 'invalid_output')
      assert.equal(res.reason, 'empty_output')
      assert.ok(!res.advice)
      assert.ok(ctx.sent.length > 1 && ctx.sent.every(req => !req.messages[0].content[0].text.includes('Multi-batch synthesis')))
      continue
    }
    if (mode === 'synthesis') {
      assert.ok(synthesisInput.includes(`${chunkFinding}\n[concern] ${qualifier}`), '分块中的中英文限定语必须按原序进入综合请求')
    }
    assert.equal(res.status, 'ok')
    assert.equal(ctx.sent.length, mode === 'single' ? 1 : res.coverage.batchesPlanned)
    assert.equal(res.partial, true)
    assert.ok(res.partialReasons.includes('insufficient_evidence'), mode)
    const visible = renderResult(args, res)[0].text
    const interrupted = mode.startsWith('unfinished')
    const promoted = !interrupted && args.phase === 'final'
    assert.equal(res.advice.startsWith(correction), promoted, mode)
    assert.equal(visible.includes(correction), promoted, mode)
    assert.equal(visible.includes('advice was clipped locally'), !interrupted, mode)
    if (mode !== 'single') assert.equal(res.coverage.status, 'partial')
    assert.equal(res.partialReasons.includes('max_tokens'), interrupted, mode)
    assert.deepEqual(res.outputTruncation.causes, interrupted ? ['max_tokens', 'local_clip'] : ['local_clip'], mode)
  }
})

test('57f4062 P1-7 回归：综合输入浓缩降级 partial 时文案准确归因、不误报输出截断与缺块、保留综合视野说明', async () => {
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '核对全量变更' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{"path":"a.js"}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'Y'.repeat(14_000) }] } } },
    { seq: 5, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '本轮待核短稿' }] } } },
  ]
  const ctx = makeToolCtx({
    events,
    async *advisorHandler(req, index) {
      const isSynth = req.messages[0].content[0].text.includes('Multi-batch synthesis')
      // 只触发综合输入浓缩，各批和综合输出本身均正常结束。
      const finding = `1. Finding ${index}: change the value.\n${'F'.repeat(5_000)}\n### User\nCorrection ${index}: withdraw this change. The exception is unverified.`
      yield { type: 'text-delta', index: 0, text: isSynth ? '1. Unified summary complete.' : finding }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const tool = createTool(ctx, {
    ...BASE_CONFIG,
    maxConversationBytes: 5_000,
    multiBatchEnabled: true,
    maxBatchesPerReview: 8,
    maxConsultationsPerTurn: 10,
  }, createRuntime())
  const res = await tool.execute({ phase: 'final' }, makeExec('s-p1-7'))
  assert.equal(res.status, 'ok')
  const synthesis = ctx.sent.at(-1).messages[0].content[0].text
  assert.ok(ctx.sent.slice(0, -1).every(req => req.messages[0].content[0].text.includes('本轮待核短稿')))
  assert.ok(!synthesis.includes('本轮待核短稿'), '不能压缩各批撤回意见给原稿腾位')
  assert.equal(res.coverage.synthesisSawDraft, undefined)
  assert.equal(ctx.sent.length, res.coverage.batchesPlanned, '只发计划内的分块及一次综合')
  const findings = synthesis.split(/\n### \[B\d+ · /).slice(1)
  assert.equal(findings.length, ctx.sent.length - 1)
  for (const [i, finding] of findings.entries()) {
    assert.ok(finding.includes(`Finding ${i + 1}: change the value.`))
    assert.ok(finding.includes(`\\### User\nCorrection ${i + 1}: withdraw this change. The exception is unverified.`))
  }
  assert.match(synthesis, /preserve withdrawals, exceptions and open questions/i)
  assert.match(synthesis, /leave conflicts unresolved unless visible evidence settles them/i)
  assert.equal(res.partial, true)
  assert.equal(res.verdict, 'insufficient_evidence')
  assert.equal(res.truncated, undefined, '仅综合输入浓缩时绝不得标记输出 truncated=true')
  assert.equal(res.outputTruncation, undefined, '仅综合输入浓缩时绝不得生成伪造的 outputTruncation')
  assert.ok(res.partialReasons.includes('synthesis_condensed'))
  assert.ok(!res.partialReasons.includes('max_tokens'))
  assert.equal(res.coverage.status, 'partial')
  assert.ok(res.coverage.gaps.includes('synthesis_condensed'))
  assert.ok(!res.coverage.gaps.includes('missing_chunks'), '无缺块时绝不得多标 missing_chunks')
  assert.ok(!res.coverage.gaps.includes('synthesis_truncated'), '综合输出未截断时绝不得标 synthesis_truncated')

  const cardJson = JSON.stringify(advisorCardView({}, res))
  assert.ok(!cardJson.includes('顾问输出在上限处被截断'), '卡面不得把综合输入浓缩说成输出截断')
  assert.ok(!cardJson.includes('顾问输出已截断'), '卡面不得误报输出截断')
  assert.ok(cardJson.includes('综合仅见各批发现'), '卡面在 insufficient_evidence 下仍必须保留「综合仅见各批发现」')
  assert.ok(cardJson.includes('综合输入已浓缩'), '卡面必须如实归因「综合输入已浓缩」')

  const rendered = renderResult({}, res)[0].text
  assert.ok(!rendered.includes('advice was cut off at the output limit'), '模型可见结果不得把综合输入浓缩误报为输出截断')
  assert.ok(rendered.includes('synthesis saw per-batch findings only'), '模型可见结果必须保留综合仅见各批发现说明')
  assert.ok(rendered.includes('synthesis_condensed'))
})

test('57f4062 Item-8 回归：check-index gitHead 与 tag/包版本一致性校验', () => {
  // 1) npm source 直接放行
  assert.equal(
    verifyGitSourceConsistency({ version: '0.11.0', source: { type: 'npm', registry: 'https://registry.npmjs.org/' } }, '0.11.0').ok,
    true,
  )
  // 2) git source commit 指向旧版 package.json（0.10.0 != 0.11.0）→ 必须拦截
  const stalePkg = verifyGitSourceConsistency(
    { version: '0.11.0', source: { type: 'git', commit: '9a4a9117b28caf57f5b429b89d7c7a0f4ccf7f01' } },
    '0.11.0',
    { commitPkgVersion: '0.10.0' },
  )
  assert.equal(stalePkg.ok, false)
  assert.ok(stalePkg.reason.includes('0.10.0'))

  // 3) 存在 v0.11.0 tag 但 commit 不一致 → 必须拦截
  const staleTag = verifyGitSourceConsistency(
    { version: '0.11.0', source: { type: 'git', commit: '57f406259e563a581890b059cf9700aa1966c2df' } },
    '0.11.0',
    { tagCommit: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', commitPkgVersion: '0.11.0' },
  )
  assert.equal(staleTag.ok, false)
  assert.ok(staleTag.reason.includes('tag v0.11.0'))

  // 4) git source commit 与 tag 及 package.json 版本均一致 → 放行
  const aligned = verifyGitSourceConsistency(
    { version: '0.11.0', source: { type: 'git', commit: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' } },
    '0.11.0',
    {
      tagCommit: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      headCommit: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      commitPkgVersion: '0.11.0',
      onVersionTag: true,
    },
  )
  assert.equal(aligned.ok, true)
})

test('默认 smart+full 超窗：先压旧轮可选历史保住本轮完整只读；无旧历史时本轮只读按余量注水保留首尾与关联行', () => {
  // 1) 有旧轮大只读（optional_history）与本轮只读（relevant_background）：仅压旧轮即可装下，本轮只读必须 100% 完整保留
  const staleRead = 'OLD_TURN_DUMP_' + 'o'.repeat(45_000) + '_OLD_END'
  const curReadA = 'CUR_READ_A_START_' + 'a'.repeat(18_000) + '_CUR_READ_A_MID_' + 'a'.repeat(18_000) + '_CUR_READ_A_END'
  const curReadB = 'CUR_READ_B_START_' + 'b'.repeat(18_000) + '_CUR_READ_B_MID_' + 'b'.repeat(18_000) + '_CUR_READ_B_END'
  const withStale = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '旧轮任务' },
    { role: 'tool', name: 'read', content: staleRead },
    { role: 'assistant', content: '旧轮答复' },
    { role: 'user', human: true, content: '核对本轮材料' },
    { role: 'tool', name: 'read', content: curReadA },
    { role: 'tool', name: 'read', content: curReadB },
    { role: 'tool', name: 'read', content: 'recent-1' },
    { role: 'tool', name: 'read', content: 'recent-2' },
    { role: 'assistant', content: '本轮初稿' },
  ], {
    channel: 'finalReview',
    firstFinalReview: true,
    phase: 'review',
    advisorMode: 'silent-review',
    contextMode: 'full',
    contextStrategy: 'smart',
    maxConversationBytes: 100_000,
    maxOutputTokens: 2048,
    redactBeforeSend: false,
  })
  assert.equal(withStale.payloadTruncated, false)
  assert.equal(withStale.coverage.status, 'compacted')
  assert.ok(withStale.payloadText.includes('_CUR_READ_A_MID_'), '仅压缩旧轮历史即可装下时，不应把本轮只读压成 1.2KB 预览')
  assert.ok(withStale.payloadText.includes('_CUR_READ_B_MID_'), '本轮第二条只读也必须完整保留')
  assert.equal(withStale.itemBreakdown[4].complete, true)
  assert.equal(withStale.itemBreakdown[5].complete, true)
  assert.equal(withStale.itemBreakdown[1].complete, false, '旧轮可选历史应先被压缩')

  // 2) 无旧轮历史，本轮 4 条 26KB 只读 + 2 条最近只读（共 ~120KB）超出 90KB 预算：
  // 不应一刀切压到 1.2KB 浪费 ~60KB 余量，而应按余量注水保留可观首尾及中段关联行，且不虚报 complete
  const pad = 'x'.repeat(13_000)
  const makeRead = (id, keyLine) => `${id}_HEAD\n${pad}\n${keyLine}\n${pad}\n${id}_TAIL`
  const multiReadMsgs = [
    { role: 'user', human: true, content: '请基于材料核对订单 #R88421 并给最终答案。' },
    { role: 'tool', name: 'read', content: makeRead('R1', '工单 #R88421：已核实经济贡献，符合条件 B。') },
    { role: 'tool', name: 'read', content: makeRead('R2', '无关段落 R2。') },
    { role: 'tool', name: 'read', content: makeRead('R3', '无关段落 R3。') },
    { role: 'tool', name: 'read', content: makeRead('R4', '无关段落 R4。') },
    { role: 'tool', name: 'read', content: 'R5_RECENT_' + 'r'.repeat(6_000) },
    { role: 'tool', name: 'read', content: 'R6_RECENT_' + 's'.repeat(6_000) },
    { role: 'assistant', content: '初稿结论：D。' },
  ]
  const smartFull = prepareAdvisorOutbound(multiReadMsgs, {
    channel: 'finalReview',
    firstFinalReview: true,
    phase: 'review',
    advisorMode: 'silent-review',
    contextMode: 'full',
    contextStrategy: 'smart',
    maxConversationBytes: 90_000,
    maxOutputTokens: 2048,
    redactBeforeSend: false,
  })
  assert.equal(smartFull.payloadTruncated, false)
  assert.equal(smartFull.coverage.status, 'compacted', '本轮只读被注水裁剪后仍应诚实报 compacted')
  const r1Delivery = smartFull.itemBreakdown[1]
  assert.equal(r1Delivery.kept, true)
  assert.equal(r1Delivery.complete, false)
  assert.ok(r1Delivery.contentSentBytes > 10_000, `本轮只读应按余量注水保留 >10KB，而非压成 1.2KB，实得 ${r1Delivery.contentSentBytes}B`)
  assert.ok(smartFull.payloadText.includes('R1_HEAD') && smartFull.payloadText.includes('R1_TAIL'), '终审注水切片应保留首尾')
  assert.ok(smartFull.payloadText.includes('工单 #R88421：已核实经济贡献，符合条件 B。'), '终审注水切片应保留关联中段行')

  // 对照：compact 模式仍按约定先压成 1.2KB 预览，economy 策略仍先省 token
  const compactMode = prepareAdvisorOutbound(multiReadMsgs, {
    channel: 'finalReview',
    firstFinalReview: true,
    phase: 'review',
    advisorMode: 'silent-review',
    contextMode: 'compact',
    contextStrategy: 'smart',
    maxConversationBytes: 90_000,
    maxOutputTokens: 2048,
    redactBeforeSend: false,
  })
  assert.ok(compactMode.itemBreakdown[1].contentSentBytes <= 1300, 'compact 模式应保持 1.2KB 预览口径')
  const economyMode = prepareAdvisorOutbound(multiReadMsgs, {
    channel: 'finalReview',
    firstFinalReview: true,
    phase: 'review',
    advisorMode: 'silent-review',
    contextMode: 'full',
    contextStrategy: 'economy',
    maxConversationBytes: 90_000,
    maxOutputTokens: 2048,
    redactBeforeSend: false,
  })
  assert.ok(economyMode.itemBreakdown[1].contentSentBytes <= 1300, 'economy 策略应保持省 token 压缩口径')

  // 对照：存在超 128KB 软封顶的必要写操作时，先保必要项完整回补，再把剩余预算分给本轮背景只读
  const bigRequired = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '核对完整写文件结果' },
    { role: 'tool', name: 'read', content: 'BG_A_' + 'a'.repeat(30_000) + '_END_A' },
    { role: 'tool', name: 'read', content: 'BG_B_' + 'b'.repeat(30_000) + '_END_B' },
    { role: 'tool', name: 'write', content: 'REQ_WRITE_START_' + 'w'.repeat(150_000) + '_REQ_WRITE_END' },
    { role: 'tool', name: 'read', content: 'recent-1' },
    { role: 'tool', name: 'read', content: 'recent-2' },
    { role: 'assistant', content: '已完成。' },
  ], {
    channel: 'finalReview',
    firstFinalReview: true,
    phase: 'review',
    advisorMode: 'silent-review',
    contextMode: 'full',
    contextStrategy: 'smart',
    maxConversationBytes: 200_000,
    modelContextWindow: 128_000,
    maxOutputTokens: 2048,
    redactBeforeSend: false,
  })
  assert.equal(bigRequired.payloadTruncated, false, '本轮背景只读注水绝不能把必要项挤成 partial')
  assert.equal(bigRequired.coverage.status, 'compacted')
  assert.equal(bigRequired.itemBreakdown[3].complete, true, '150KB 必要 write 应完整回补')
  assert.ok(bigRequired.itemBreakdown[1].contentSentBytes > 10_000, '剩余预算仍应用于本轮背景只读注水')
})
