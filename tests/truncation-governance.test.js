import assert from 'node:assert/strict'
import test from 'node:test'

import { normalizeConfig } from '../src/config.js'
import {
  extractReasoningMetadata,
  extractVerifiedContextWindow,
  extractVerifiedMaxOutputTokens,
  resolveEffectiveMaxOutputTokens,
  resolveRouteCapacity,
} from '../src/context-budget.js'
import { readModelMetadata } from '../src/dsh-go/model-catalog.js'
import { buildEvidenceInventory } from '../src/evidence-inventory.js'
import { prepareAdvisorOutbound } from '../src/outbound.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'

const normalized = raw => normalizeConfig(raw).config

test('readModelMetadata 优先读取 DSH resolveModelInfo 的嵌套 contextWindow、defaultMaxTokens 与 reasoning', async () => {
  const ctx = {
    llm: {
      listModels: async () => [{ provider: 'custom-claude', id: 'claude-opus-5-5', name: 'Opus 5.5' }],
      resolveModelInfo: async (provider, model) => ({
        provider,
        id: model,
        name: 'Claude Opus 5.5',
        context: { contextWindow: 1_000_000 },
        defaultMaxTokens: 128_000,
        reasoning: {
          efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }],
          defaultEffort: 'high',
        },
      }),
    },
  }
  const meta = await readModelMetadata(ctx, 'custom-claude', 'claude-opus-5-5')
  assert.equal(meta.contextWindow, 1_000_000)
  assert.equal(meta.context?.contextWindow, 1_000_000)
  assert.equal(meta.defaultMaxTokens, 128_000)
  assert.deepEqual(meta.reasoning?.efforts, ['low', 'high'])
  assert.equal(meta.reasoning?.defaultEffort, 'high')

  const cap = resolveRouteCapacity({ modelInfo: meta })
  assert.equal(cap.contextWindow, 1_000_000)
  assert.equal(cap.maxOutputTokens, 128_000)
  assert.equal(cap.windowSource, 'catalog')
  assert.equal(cap.estimated, false)
  assert.equal(cap.supportsReasoning, true)
  assert.equal(cap.defaultReasoningEffort, 'high')
})

test('readModelMetadata 在 resolveModelInfo 缺失或抛错时回退 listModels', async () => {
  const ctx = {
    llm: {
      resolveModelInfo: async () => { throw new Error('not supported') },
      listModels: async () => [{ provider: 'p', id: 'm', name: 'M', contextWindow: 200_000, maxTokens: 32_768 }],
    },
  }
  const meta = await readModelMetadata(ctx, 'p', 'm')
  assert.equal(extractVerifiedContextWindow(meta), 200_000)
  assert.equal(extractVerifiedMaxOutputTokens(meta), 32_768)
})

test('resolveEffectiveMaxOutputTokens 为思考模型与 audit 自动预留推理空间，并尊重显式 maxOutputTokens', () => {
  const implicit = normalized({})
  assert.equal(implicit.maxOutputTokens, 4096)
  assert.equal(implicit.maxOutputTokensExplicit, false)
  assert.equal(normalized(implicit).maxOutputTokensExplicit, false)

  const thinkingCap = resolveRouteCapacity({
    modelInfo: {
      context: { contextWindow: 1_000_000 },
      defaultMaxTokens: 128_000,
      reasoning: { efforts: [{ id: 'low' }, { id: 'medium' }, { id: 'high' }], defaultEffort: 'high' },
    },
  })

  // 未显式配置 maxOutputTokens：按思考档位自动扩容，避免思考链耗尽 2048/4096 硬顶
  assert.equal(resolveEffectiveMaxOutputTokens({ config: implicit, routeCapacity: thinkingCap, reasoningEffort: 'high', channel: 'tool' }), 16_384)
  assert.equal(resolveEffectiveMaxOutputTokens({ config: implicit, routeCapacity: thinkingCap, reasoningEffort: 'medium', channel: 'tool' }), 12_288)
  assert.equal(resolveEffectiveMaxOutputTokens({ config: implicit, routeCapacity: thinkingCap, reasoningEffort: 'low', channel: 'tool' }), 8_192)
  // 路由默认带思考（未传 reasoningEffort）也应自动预留
  assert.equal(resolveEffectiveMaxOutputTokens({ config: implicit, routeCapacity: thinkingCap, reasoningEffort: '', channel: 'tool' }), 16_384)
  // 显式关闭思考时回到基础值
  assert.equal(resolveEffectiveMaxOutputTokens({ config: implicit, routeCapacity: thinkingCap, reasoningEffort: 'off', channel: 'tool' }), 4_096)
  // 非思考模型的 audit 通道默认 8192（完整 JSON 契约）
  const plainCap = resolveRouteCapacity({ modelInfo: { context: { contextWindow: 200_000 }, defaultMaxTokens: 32_768 } })
  assert.equal(resolveEffectiveMaxOutputTokens({ config: implicit, routeCapacity: plainCap, channel: 'tool' }), 4_096)
  assert.equal(resolveEffectiveMaxOutputTokens({ config: implicit, routeCapacity: plainCap, channel: 'audit' }), 8_192)

  // 显式配置 maxOutputTokens 严格尊重用户值，且钳制在模型声明上限内
  const explicit = normalized({ maxOutputTokens: 2048 })
  assert.equal(explicit.maxOutputTokensExplicit, true)
  assert.equal(resolveEffectiveMaxOutputTokens({ config: explicit, routeCapacity: thinkingCap, reasoningEffort: 'high', channel: 'tool' }), 2_048)

  // 小模型输出上限与小窗口安全夹逼
  const smallCap = resolveRouteCapacity({ modelInfo: { context: { contextWindow: 32_000 }, defaultMaxTokens: 6_000, supportsThinking: true } })
  assert.equal(resolveEffectiveMaxOutputTokens({ config: implicit, routeCapacity: smallCap, reasoningEffort: 'high', channel: 'tool' }), 6_000)
  const tinyWindowCap = resolveRouteCapacity({ modelInfo: { context: { contextWindow: 24_000 }, defaultMaxTokens: 32_000, supportsThinking: true } })
  assert.equal(resolveEffectiveMaxOutputTokens({ config: implicit, routeCapacity: tinyWindowCap, reasoningEffort: 'high', channel: 'tool' }), 6_000)

  // 旧配置仅传小 maxInputTokens 且未显式设 maxOutputTokens 时平滑兼容不报错
  const legacy = normalizeConfig({ maxInputTokens: 3000 })
  assert.equal(legacy.ok, true)
  assert.equal(legacy.config.maxOutputTokens, 3000)
  assert.equal(extractReasoningMetadata({ supportsThinking: true }).supportsReasoning, true)
})

test('长会话历史轮次的 pwsh/edit/write 归 relevant_background，不再虚撑 requiredTotal 导致假 input_truncated', () => {
  const messages = [{ role: 'user', human: true, content: '最初任务：排查系统故障' }]
  // 模拟 30 轮历史工程操作（每轮 pwsh + edit_file，合计 60 条历史工具消息，约 240 KB）
  for (let i = 0; i < 30; i += 1) {
    messages.push({ role: 'tool', name: 'pwsh', args: JSON.stringify({ command: `echo step-${i}` }), content: 'h'.repeat(2000), isError: i % 5 === 0 })
    messages.push({ role: 'tool', name: 'edit_file', args: JSON.stringify({ path: `src/mod${i}.js` }), content: 'e'.repeat(2000) })
  }
  // 最新人工请求与当前轮工具证据
  messages.push({ role: 'user', human: true, content: '请检查最新这一轮的修复是否正确' })
  messages.push({ role: 'tool', name: 'pwsh', args: JSON.stringify({ command: 'npm test' }), content: 'all 10 tests passed' })
  messages.push({ role: 'assistant', content: '已完成修复并通过测试。' })

  const inv = buildEvidenceInventory(messages, { strategy: 'smart', contextMode: 'compact' })
  // 必要集应只含：2 条人工消息 + 1 条当前轮 pwsh + 1 条最新助手消息 = 4 条（而非 64 条！）
  assert.equal(inv.requiredTotal, 4)
  assert.equal(inv.items[1].level, 'relevant_background')
  assert.equal(inv.items[2].level, 'relevant_background')
  assert.equal(inv.items[inv.items.length - 2].level, 'required_evidence')

  // 即便在 120 KB 预算下，历史 60 条工具被软收敛也不得把完整当前轮误判为 partial / input_truncated
  const out = prepareAdvisorOutbound(messages, {
    channel: 'tool',
    contextMode: 'compact',
    strategy: 'smart',
    maxConversationBytes: 120_000,
    maxConversationBytesExplicit: true,
    maxOutputTokens: 4096,
    phase: 'final',
    advisorMode: 'review',
  })
  assert.equal(out.payloadTruncated, false)
  assert.equal(out.inputTruncation, undefined)
  assert.equal(out.coverage.requiredTotal, 4)
  assert.equal(out.coverage.requiredCovered, 4)
  assert.equal(out.coverage.status, 'compacted')
})

test('tool 通道端到端：通过 resolveModelInfo 激活思考 maxTokens=16384、320KB 自适应预算与 maxEvents 透传，并记录空正文截断明细', async () => {
  const preparedCalls = []
  const sentPayloads = []
  const observedMaxEvents = []
  let finishKind = 'stop'
  let replyText = '1. Verdict: looks good.\n2. Risks: none.\n3. Next: ship it.'

  const bigCurrentContent = 'X'.repeat(180_000) + '_TAIL_OK'
  const rawEvents = [
    { seq: 1, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '请复核大证据' }] } },
    ...Array.from({ length: 2400 }, (_, i) => ({
      seq: 2 + i,
      type: 'assistant/message',
      data: { message: { content: [{ type: 'text', text: `step-${i}` }] } },
    })),
    { seq: 3000, type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '核查最后改动' }] } },
    { seq: 3001, type: 'tool/call', data: { callId: 'c1', name: 'edit_file', arguments: '{"path":"a.js"}' } },
    { seq: 3002, type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: bigCurrentContent }] } } },
    { seq: 3003, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '改好了' }] } } },
  ]

  const ctx = {
    get(name) {
      if (name === 'sessionQuery') {
        return {
          async observeSession() {
            observedMaxEvents.push(rawEvents.length)
            return { events: rawEvents, dispose() {} }
          },
        }
      }
      return undefined
    },
    llm: {
      async listModels() {
        return [{ provider: 'custom-claude', id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }]
      },
      async resolveModelInfo(provider, model) {
        return {
          provider,
          id: model,
          name: 'Claude Opus 5.5',
          context: { contextWindow: 1_000_000 },
          defaultMaxTokens: 128_000,
          reasoning: { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'high' },
        }
      },
      async prepareCall(opts) {
        preparedCalls.push(opts)
        return {
          config: opts,
          stream(req) {
            sentPayloads.push(req.messages[0].content[0].text)
            return (async function* () {
              if (replyText) yield { type: 'text-delta', index: 0, text: replyText }
              yield { type: 'usage', usage: { inputTokens: 12000, outputTokens: 2048, totalTokens: 14048, reasoningTokens: 2048 } }
              yield { type: 'finish', reason: { kind: finishKind } }
            })()
          },
        }
      },
    },
  }

  const runtime = createRuntime()
  const config = normalized({
    enabled: true,
    provider: 'custom-claude',
    model: 'claude-opus-5-5',
    reasoningEffort: 'high',
    strategy: 'breakthrough',
    confirmBeforeSend: false,
    routeContract: 'allow-unverified',
  })
  const tool = createTool(ctx, () => config, runtime)
  const agent = { session: { id: 's-trunc', header: { origin: 'user' } } }
  const exec = () => ({
    agent,
    signal: new AbortController().signal,
    modelSelection: { provider: 'openai', model: 'gpt-5' },
  })

  // 1) 正常完成：验证 maxTokens=16384、180KB 当前证据完整送达且 2400 条事件未触发 source_overflow（maxEvents=4000 生效）
  const okRes = await tool.execute({ phase: 'solve', focus: '核对大证据是否完整' }, exec())
  assert.equal(okRes.status, 'ok')
  assert.equal(preparedCalls[0].maxTokens, 16_384)
  assert.ok(sentPayloads[0].includes('_TAIL_OK'), '180KB 当前证据应在 320KB 自适应预算内完整送达')
  assert.equal(okRes.payloadTruncated, undefined)
  assert.equal(okRes.coverage.unknownDenominator, false)
  assert.equal(okRes.coverage.status, 'compacted')
  assert.equal(observedMaxEvents.length, 1)

  // 2) 空正文截断失败：验证记录 outputTruncation 与可操作提示
  finishKind = 'max-tokens'
  replyText = ''
  const truncRes = await tool.execute({ phase: 'solve', focus: '验证空正文截断诊断' }, exec())
  assert.equal(truncRes.status, 'truncated')
  assert.equal(truncRes.truncated, true)
  assert.deepEqual(truncRes.outputTruncation?.causes, ['max_tokens'])
  assert.equal(truncRes.outputTruncation?.maxOutputTokens, 16_384)
  assert.equal(truncRes.outputTruncation?.collectedChars, 0)
  assert.match(truncRes.failureText ?? '', /maxTokens=16384/)
})
