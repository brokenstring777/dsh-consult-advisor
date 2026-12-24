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
    async *advisorHandler() {
      yield { type: 'text-delta', index: 0, text: 'No issues found.' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const config = normalizeConfig({ enabled: true, provider: 'openai', model: 'gpt-advisor', confirmBeforeSend: true, ...options }).config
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
    assert.equal(result.coverage.batchSkipReason, undefined, '多批已移除，不再写死历史跳批原因')
    assert.equal(result.coverage.maxBatches, undefined)
    assert.equal(sent.length, 1)
    assert.ok(Math.abs(Buffer.byteLength(sent[0]) - expected) < 4000)
  }
})

test('工具入口：改稿后完整派发已批准的 180 KB，短于预算不提示跳批（fallbackRoute 已移除）', async () => {
  const { result, sent } = await replayLongTool({ edited: true })
  assert.equal(sent.length, 1)
  assert.ok(sent[0].includes('z'.repeat(180_000) + '_EDIT_END'))
  assert.ok(!sent[0].includes('原始证据'))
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

test('T02：2000/24000 边界 ±1 字节与中文、emoji、嵌套 JSON 完整保留', () => {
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

  // 中文 + 4 字节 emoji + 嵌套 JSON 在单包内完整保留且无 U+FFFD 乱码
  const nestedJson = JSON.stringify({
    meta: { title: '临床病例分析🧪🔬', notes: '中文字符边界检查🚀'.repeat(400) },
    sections: Array.from({ length: 12 }, (_, i) => ({
      id: `sec-${i}`,
      heading: `第${i + 1}节🩺`,
      body: `内容段${i}_🧬_${'汉'.repeat(300)}`,
    })),
    tail: { sentinel: 'JSON_TAIL_OK_✅' },
  })
  const nestedOut = prepareAdvisorOutbound([
    { role: 'user', human: true, content: '核对嵌套 JSON' },
    { role: 'tool', name: 'read', content: nestedJson },
  ], {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120_000,
    maxOutputTokens: 2048,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(nestedOut.blocked, false)
  assert.equal(nestedOut.payloadTruncated, false)
  assert.ok(nestedOut.payloadText.includes('JSON_TAIL_OK_✅'), '嵌套 JSON 尾部哨兵必须完整保留')
  assert.ok(!nestedOut.payloadText.includes('\ufffd'), '单包载荷不得出现 UTF-8 替换乱码')
})

// =========================================================================
// T03：原文跨 64/128 KiB 扫描边界时 block 阻断、mask 单包零残片泄露
// =========================================================================

test('T03：模拟凭据横跨 64/128 KiB 边界时 block 阻断、mask 单包零残片泄露', () => {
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

  // 2) mask 模式 + 单包：完整脱敏后，载荷不得出现任何凭据残片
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
  assert.ok(!masked.payloadText.includes(synthToken), '单包载荷不得含 token 原文')
  assert.ok(!masked.payloadText.includes('CrossBoundary'), '单包载荷不得含密码残片')
  assert.ok(!masked.payloadText.includes('Passw0rd99'), '单包载荷不得含密码尾片')
  assert.ok(!JSON.stringify(masked.sanitizedMessages).includes(synthToken))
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
  // 1) 改稿删除证据后（旧 multiBatchEnabled 键已移除并静默忽略），只发用户批准的改稿版本，不标 complete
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

test('深度回归：早期巨量日志耗尽累计扫描上限时仍保住首末人工指令与最新工具', () => {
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

})
test('深度回归：final-review 始终单包收尾复核，旧多批键静默忽略，audit 重算保持盲审隔离', async () => {
  // 1) final-review 在旧配置携带 multiBatchEnabled / maxBatchesPerReview 时仍只做单包收尾复核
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
      yield { type: 'text-delta', index: 0, text: callNo === 1 ? '[blocker] Missing footer check.' : 'Unexpected second call.' }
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
  assert.equal(Object.hasOwn(frCfg, 'multiBatchEnabled'), false, '旧多批键必须静默忽略')
  assert.equal(Object.hasOwn(frCfg, 'maxBatchesPerReview'), false, '旧多批键必须静默忽略')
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
  assert.equal(frCtx.sent.length, 1, 'final-review 始终单包派发')
  assert.equal(injected.length, 1)
  const frUsage = frRuntime.sessionUsageOf('s-fr-batch')
  assert.equal(frUsage.totalCalls, 1, 'final-review 单包账本调用次数必须为一次')
  assert.equal(frUsage.totalTokens, 900, 'final-review 单包账本只记录一次实际用量')
})

test('P0-1 回归：未闭合 XML 凭据标签洪泛线性复杂度 + 结构化参数计入 4MiB 扫描上限', () => {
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
})
test('确认口径回归：新装默认关闭确认时单包静默脱敏外发；显式开启后未获批准零派发', async () => {
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '检查' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'X'.repeat(16000) + ' TOKEN_PLACEHOLDER' }] } } },
  ]
  // 1) 默认（confirmBeforeSend 缺省/未显式 true）且 config 对象直接含旧多批键：静默单包外发、零弹窗
  assert.equal(BASE_CONFIG.confirmBeforeSend, false)
  let asked = 0
  const silentCtx = makeToolCtx({ events, askAnswer() { asked += 1; return { answers: [] } } })
  const silentTool = createTool(silentCtx, { ...BASE_CONFIG, multiBatchEnabled: true, maxConsultationsPerTurn: 10, maxConversationBytes: 8000 }, createRuntime())
  const silentRes = await silentTool.execute({ phase: 'final' }, makeExec('silent-default'))
  assert.equal(silentRes.status, 'ok')
  assert.equal(asked, 0, '默认关闭确认时不得弹预览')
  assert.equal(silentCtx.sent.length, 1, '单包静默只派发一次')
  assert.ok(silentCtx.sent[0].messages[0].content[0].text.includes("X".repeat(100)), '正文仍完整送达')
  // 2) 显式 confirmBeforeSend: true：未获批准（拒绝/无应答/超时）一律零派发
  const config = { ...BASE_CONFIG, confirmBeforeSend: true, maxConsultationsPerTurn: 10, maxConversationBytes: 8000 }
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
})


test('P0-3 回归：未知工具默认进 required_evidence，且 compact 不得压缩必要项并虚报完整', () => {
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

test('57f4062 P0-2 回归：fallbackRoute 与多批已移除，单包审阅正常执行且仅确认一次', async () => {
  const body = `SINGLE_A_${'x'.repeat(8_000)}_MID_${'y'.repeat(8_000)}_SINGLE_END`
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: '单包回归测试' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{"path":"big.js"}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: body }] } } },
  ]
  const asks = []
  const ctx = makeToolCtx({
    events,
    modelsByProvider: {
      openai: [{ id: 'gpt-advisor', name: 'Primary', contextWindow: 128_000 }],
    },
    askAnswer(req) {
      asks.push(req.questions[0])
      return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] }
    },
    async *advisorHandler(req, callNo) {
      yield { type: 'text-delta', index: 0, text: '1. Unified review ok.' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  const tool = createTool(ctx, {
    ...BASE_CONFIG,
    confirmBeforeSend: true,
    maxConversationBytes: 6_000,
    multiBatchEnabled: true,
    maxBatchesPerReview: 8,
    maxChunkRetries: 2,
    maxConsultationsPerTurn: 10,
  }, createRuntime())
  const res = await tool.execute({ phase: 'final' }, makeExec('s-batch-no-fb'))
  assert.equal(res.status, 'ok')
  assert.equal(asks.length, 1, '单包审阅仅确认一次（旧多批键静默忽略）')
  assert.equal(ctx.sent.length, 1, '只派发一次，不再分批或综合')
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

test('57f4062 P1-6 回归：无 status 的 {message:"unauthorized"} 生产抛错形状立即停发（单包通道）', async () => {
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
    askAnswer() { return { answers: [{ id: 'consult-advisor-send', selected: ['发送这一次'] }] } },
  }
  const toolThrown = createTool(ctxThrown, {
    ...BASE_CONFIG,
    confirmBeforeSend: true,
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
})

test('交付物优先：单包终审在本地裁剪前保住阻断项，未完稿不重排', async () => {
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '核对交付物' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{}' } },
    { seq: 4, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'Y'.repeat(14_000) }] } } },
  ]
  const correction = '[blocker] Replace the schedule with an English case-manager progress note. Separate reported history from unconfirmed actions.'
  const reply = `[nit] Polish the title. ${'x'.repeat(3930)} Insufficient evidence in the transcript.\n${correction}`
  for (const mode of ['single', 'unfinished', 'solve', 'refs-only']) {
    const args = { phase: mode === 'solve' ? 'solve' : 'final', focus: '核对交付物' }
    const ctx = makeToolCtx({ events, async *advisorHandler(req, index) {
      const interrupted = mode === 'unfinished'
      const text = mode === 'refs-only' ? '[blocker]: ../guide "Read this first"' : reply
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'finish', reason: { kind: interrupted ? 'max-tokens' : 'stop' } }
    } })
    const tool = createTool(ctx, { ...BASE_CONFIG, maxConversationBytes: mode === 'single' ? 30_000 : 5_000, maxResponseBytes: 4096 }, createRuntime())
    const res = await tool.execute(args, makeExec(`s-delivery-${mode}`))
    if (mode === 'refs-only') {
      assert.equal(res.status, 'invalid_output')
      assert.equal(res.reason, 'empty_output')
      assert.ok(!res.advice)
      continue
    }
    assert.equal(res.status, 'ok')
    assert.equal(ctx.sent.length, 1)
    assert.equal(res.partial, true)
    assert.ok(res.partialReasons.includes('insufficient_evidence'), mode)
    const visible = renderResult(args, res)[0].text
    const interrupted = mode.startsWith('unfinished')
    const promoted = !interrupted && args.phase === 'final'
    assert.equal(res.advice.startsWith(correction), promoted, mode)
    assert.equal(visible.includes(correction), promoted, mode)
    assert.equal(visible.includes('advice was clipped locally'), !interrupted, mode)
    assert.equal(res.partialReasons.includes('max_tokens'), interrupted, mode)
    assert.deepEqual(res.outputTruncation.causes, interrupted ? ['max_tokens', 'local_clip'] : ['local_clip'], mode)
  }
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
