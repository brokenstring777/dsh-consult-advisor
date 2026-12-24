import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { normalizeConfig } from '../src/config.js'
import { computeEvidenceBudget, resolveEffectiveMaxOutputTokensWithMeta, resolveRouteCapacity } from '../src/context-budget.js'
import { COMPACT_TOOL_KEEP } from '../src/conversation.js'
import { allocateDynamicBudget, buildEvidenceInventory, KNOWN_READONLY_TOOLS } from '../src/evidence-inventory.js'

const normalized = raw => normalizeConfig(raw).config
const capacity = contextWindow => resolveRouteCapacity({ modelInfo: { contextWindow } })

test('归一化区分缺省与显式 120000，包括 volatile 值', () => {
  for (const value of [undefined, 120_000]) {
    for (const maxConversationBytes of [value, { get: () => value }]) {
      const config = normalized({ maxConversationBytes })
      assert.equal(config.maxConversationBytes, 120_000)
      assert.equal(config.maxConversationBytesExplicit, value !== undefined)
    }
  }
})

test('二次归一化保留原始配置来源，显式覆盖不沿用旧的缺省标志', () => {
  const implicit = normalized({})
  assert.equal(normalized(implicit).maxConversationBytesExplicit, false)
  for (const maxConversationBytes of [120_000, 65_536, 500_000]) {
    const explicit = normalized({ ...implicit, maxConversationBytes })
    assert.equal(explicit.maxConversationBytesExplicit, true)
    assert.equal(normalized(explicit).maxConversationBytesExplicit, true)
    assert.equal(normalized(explicit).maxConversationBytes, maxConversationBytes)
  }
})

test('主动 tool、显式 audit 与 finalReview 且缺省上限时，可信窗口取安全容量与 320000 的交集', () => {
  const config = normalized(normalized({}))
  const catalog = capacity(200_000)
  const route = resolveRouteCapacity({ preparedConfig: { contextWindow: 1_000_000 } })
  const nested = resolveRouteCapacity({ modelInfo: { context: { contextWindow: 1_000_000 }, defaultMaxTokens: 128_000 } })
  for (const channel of ['tool', 'audit', 'finalReview']) {
    for (const source of [catalog, route, nested]) {
      const budget = computeEvidenceBudget({ ...config, channel, capacity: source })
      assert.equal(budget.maxConversationBytes, 320_000)
      assert.equal(budget.effectiveConversationBytes, 320_000)
    }
  }
})

test('显式 120000、未知窗口与自动通道都保持原行为', () => {
  const cases = [
    { channel: 'tool', capacity: capacity(200_000) },
    { channel: 'tool', maxConversationBytesExplicit: true, capacity: capacity(200_000) },
    { channel: 'tool', maxConversationBytesExplicit: false, capacity: capacity(0) },
    { channel: 'tool', maxConversationBytesExplicit: false, capacity: { ...capacity(200_000), estimated: true } },
    { channel: 'tool', maxConversationBytesExplicit: false, capacity: { ...capacity(200_000), windowSource: 'unknown' } },
    { channel: 'audit', maxConversationBytesExplicit: true, capacity: capacity(200_000) },
    { channel: 'proactive', maxConversationBytesExplicit: false, capacity: capacity(200_000) },
  ]
  for (const options of cases) {
    const budget = computeEvidenceBudget({ ...options, maxConversationBytes: 120_000, systemText: '', maxOutputTokens: 2_048 })
    assert.equal(budget.maxConversationBytes, 120_000)
    assert.equal(budget.effectiveConversationBytes, Math.min(120_000, budget.tokenDerivedBytes))
  }
})

test('显式 modelContextWindow 足以启用自适应，小窗口按含图片和提示词的安全容量限流', () => {
  const config = normalized({ modelContextWindow: 80_000 })
  const budget = computeEvidenceBudget({
    ...config, channel: 'tool', capacity: resolveRouteCapacity({ config }),
    imageCount: 1, systemText: 'test', protocolOverheadBytes: 5,
  })
  assert.equal(budget.effectiveConversationBytes, (80_000 - 8_000 - 4_096 - 1_000 - 3) * 3)
  assert.equal(budget.bottleneck, 'model_window')
})

test('新安装补丁省略 maxConversationBytes / maxOutputTokens / maxInputTokens / maxEvents，避免把旧缺省写成固定上限', () => {
  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  for (const key of ['maxConversationBytes', 'maxOutputTokens', 'maxInputTokens', 'maxEvents']) {
    assert.equal(new RegExp(`^\\s*${key}\\s*:`, 'm').test(patch), false, `cordis.patch.yml 不得硬编码 ${key}`)
  }
})

test('P0-1 回归：KNOWN_READONLY_TOOLS 复用只读全集，包含 web_fetch / skill / skill_view / read_page', () => {
  for (const name of ['web_fetch', 'webfetch', 'skill', 'skill_view', 'read_page', 'x_search', 'search_web']) {
    assert.equal(KNOWN_READONLY_TOOLS.has(name), true, `应识别为只读工具: ${name}`)
  }
})

test('P0-1 回归：COMPACT_TOOL_KEEP 优先于 KNOWN_READONLY_TOOLS，compact + smart 下关键状态工具仍归 required_evidence 且不压缩为 1200B 预览', () => {
  const keepTools = ['task_board_get', 'job_output', 'terminal_read', 'ask_user_question']
  for (const name of keepTools) {
    assert.equal(KNOWN_READONLY_TOOLS.has(name), true, `${name} 应同时在 KNOWN_READONLY_TOOLS 中`)
    assert.equal(COMPACT_TOOL_KEEP.has(name), true, `${name} 应同时在 COMPACT_TOOL_KEEP 中`)
  }
  const largePayload = tag => `${tag}_START_` + 'x'.repeat(2400) + `_${tag}_END`
  const messages = [
    { role: 'user', human: true, content: '核对任务板、后台作业与问答状态' },
    ...keepTools.map(name => ({ role: 'tool', name, args: '{}', content: largePayload(name), isError: false })),
    { role: 'tool', name: 'read', args: '{"path":"a.log"}', content: largePayload('plain_read'), isError: false },
    // 尾部再放两条普通工具调用，确保上述工具不在 recentToolIndices（最近 2 条）内
    { role: 'tool', name: 'read', args: '{"path":"tail1.txt"}', content: 'tail1', isError: false },
    { role: 'tool', name: 'read', args: '{"path":"tail2.txt"}', content: 'tail2', isError: false },
    { role: 'assistant', content: '已核对完毕。' },
  ]
  const opts = { contextMode: 'compact', strategy: 'smart' }
  const inventory = buildEvidenceInventory(messages, opts)

  // O2 预算优先保真（P0-05A.1）：320 KB 预算完全装得下时，连普通只读工具也不抢跑压缩
  const underBudget = allocateDynamicBudget(messages, inventory, 320_000, opts)
  const plainUnder = underBudget.trim.messages.find(msg => msg.name === 'read' && msg.args === '{"path":"a.log"}')
  assert.notEqual(plainUnder?.compacted, true, '预算充足时不得抢跑压缩普通只读工具')
  assert.equal(plainUnder?.content, largePayload('plain_read'), '预算充足时应完整保留普通只读工具全文')

  // 超预算时触发 compact：COMPACT_TOOL_KEEP 仍受保护，普通超长只读工具压缩为 1200B 预览
  const rawTotal = inventory.items.reduce((sum, entry) => sum + entry.totalBytes, 0)
  const allocation = allocateDynamicBudget(messages, inventory, rawTotal, opts)

  for (const name of keepTools) {
    const item = inventory.items.find(entry => entry.name === name)
    assert.ok(item, `清单应包含 ${name}`)
    assert.equal(item.level, 'required_evidence', `${name} 必须归入 required_evidence`)
    const delivered = allocation.trim.messages.find(msg => msg.name === name)
    assert.ok(delivered, `输出消息应保留 ${name}`)
    assert.notEqual(delivered.compacted, true, `${name} 不得被压缩`)
    assert.equal(delivered.content, largePayload(name), `${name} 应完整保留超 1200B 输出`)
  }

  const plainReadItem = inventory.items.find(entry => entry.name === 'read' && entry.totalBytes > 2000)
  assert.equal(plainReadItem?.level, 'optional_history', '普通超长只读工具在 compact + smart 下应归入 optional_history')
  const compactedRead = allocation.trim.messages.find(msg => msg.name === 'read' && msg.args === '{"path":"a.log"}')
  assert.equal(compactedRead?.compacted, true, '超预算时普通超长只读工具应被压缩为 1200B 预览')
  assert.ok(!compactedRead.content.includes('_plain_read_END'), '普通只读工具预览不应保留尾部')
})

test('P0-07 新口径：布尔 reasoning:true 识别为思考模型但不推算输出上限；未显式配置不下发 maxTokens，显式 8192 原样保留', () => {
  const boolCap = resolveRouteCapacity({ modelInfo: { contextWindow: 400_000, reasoning: true } })
  assert.equal(boolCap.supportsReasoning, true)
  const dynamicMeta = resolveEffectiveMaxOutputTokensWithMeta({
    config: normalized({}),
    routeCapacity: boolCap,
    channel: 'tool',
  })
  assert.equal(dynamicMeta.reasoningActive, true)
  assert.equal(dynamicMeta.source, 'model_default')
  assert.equal(dynamicMeta.maxTokens, undefined)
  assert.equal(dynamicMeta.explicit, false)

  const cappedMeta = resolveEffectiveMaxOutputTokensWithMeta({
    config: normalized({ maxOutputTokens: 8192, reasoningEffort: 'high' }),
    routeCapacity: boolCap,
    channel: 'tool',
  })
  assert.equal(cappedMeta.maxTokens, 8192)
  assert.equal(cappedMeta.source, 'explicit_config')
  assert.equal(cappedMeta.explicit, true)
  assert.equal(cappedMeta.reasoningActive, true)
})

test('O2 守卫（P0-05A.1 预算优先保真）：预算充足时 compact 与 economy 不抢跑压缩，超预算才压缩且可见', () => {
  const middleMarker = 'MID_CRITICAL_EVIDENCE_O2'
  const tailMarker = 'TAIL_CRITICAL_EVIDENCE_O2'
  const earlyRead = `HEAD_START\n${'a'.repeat(3500)}\n${middleMarker}\n${'b'.repeat(3500)}\n${tailMarker}`
  const messages = [
    { role: 'user', human: true, content: '请检查早期日志中的关键结论。' },
    { role: 'tool', name: 'read', args: '{"path":"early.log"}', content: earlyRead, isError: false },
    { role: 'tool', name: 'read', args: '{"path":"r1.log"}', content: 'recent-1', isError: false },
    { role: 'tool', name: 'read', args: '{"path":"r2.log"}', content: 'recent-2', isError: false },
    { role: 'assistant', content: '初步判断没有问题。' },
  ]
  for (const opts of [
    { contextMode: 'compact', strategy: 'smart' },
    { contextMode: 'full', strategy: 'economy' },
    { contextMode: 'compact', strategy: 'economy' },
  ]) {
    const inv = buildEvidenceInventory(messages, opts)
    const ok = allocateDynamicBudget(messages, inv, 120_000, opts)
    assert.equal(ok.compactedOptionalCount, 0, `预算充足下不应提前压缩 (${JSON.stringify(opts)})`)
    assert.equal(ok.trim.truncated, false)
    const delivered = ok.trim.messages[1]
    assert.notEqual(delivered.compacted, true)
    assert.ok(delivered.content.includes(middleMarker), '预算充足时应完整保留中段证据')
    assert.ok(delivered.content.includes(tailMarker), '预算充足时应完整保留尾段证据')

    // 紧预算（3000B < ~7.5KB）下应触发压缩并显式计数
    const tight = allocateDynamicBudget(messages, inv, 3_000, opts)
    assert.equal(tight.compactedOptionalCount, 1, `超预算下应触发可选历史压缩 (${JSON.stringify(opts)})`)
    assert.equal(tight.trim.messages[1].compacted, true)
    assert.ok(!tight.trim.messages[1].content.includes(tailMarker))
  }
})

test('预算五情形：未配置/显式0/显式上限/声明上限/未知上限', () => {
  const reasoning = { efforts: [{ id: 'high' }, { id: 'medium' }, { id: 'low' }], defaultEffort: 'high' }
  const unknown = resolveRouteCapacity({ modelInfo: { context: { contextWindow: 400_000 }, reasoning } })
  assert.equal(unknown.maxOutputTokens, 0)
  const unconfigured = resolveEffectiveMaxOutputTokensWithMeta({
    config: normalized({ reasoningEffort: 'high' }),
    routeCapacity: unknown,
    reasoningEffort: 'high',
    channel: 'tool',
  })
  assert.equal(unconfigured.maxTokens, undefined, '未配置：不下发 maxTokens，使用模型默认')
  assert.equal(unconfigured.source, 'model_default')
  assert.equal(unconfigured.explicit, false)

  const zeroCfg = normalized({ maxOutputTokens: 0, reasoningEffort: 'high' })
  assert.equal(zeroCfg.maxOutputTokensExplicit, false, '显式 0 等价于未指定')
  const zero = resolveEffectiveMaxOutputTokensWithMeta({
    config: zeroCfg,
    routeCapacity: unknown,
    reasoningEffort: 'high',
    channel: 'tool',
  })
  assert.equal(zero.maxTokens, undefined)
  assert.equal(zero.source, 'model_default')

  const explicitCfg = normalized({ maxOutputTokens: 8192, reasoningEffort: 'high' })
  assert.equal(explicitCfg.maxOutputTokensExplicit, true)
  const explicit = resolveEffectiveMaxOutputTokensWithMeta({
    config: explicitCfg,
    routeCapacity: unknown,
    reasoningEffort: 'high',
    channel: 'tool',
  })
  assert.equal(explicit.maxTokens, 8192, '显式上限原样尊重')
  assert.equal(explicit.source, 'explicit_config')
  assert.equal(explicit.explicit, true)
  assert.equal(explicit.clampedBy, 'none')

  // 声明了可验证硬顶也不上探、不当作自动预算：未显式配置时仍然不下发 maxTokens。
  const verified = resolveRouteCapacity({
    modelInfo: { context: { contextWindow: 400_000 }, reasoning, maxOutputTokens: 32768 },
  })
  assert.equal(verified.maxOutputTokens, 32768)
  for (const reasoningEffort of ['high', 'medium', 'low']) {
    const meta = resolveEffectiveMaxOutputTokensWithMeta({
      config: normalized({ reasoningEffort }),
      routeCapacity: verified,
      reasoningEffort,
      channel: 'tool',
    })
    assert.equal(meta.maxTokens, undefined, `硬顶已知时 ${reasoningEffort} 也不下发 maxTokens`)
    assert.equal(meta.source, 'model_default')
  }
  const explicitOver = resolveEffectiveMaxOutputTokensWithMeta({
    config: normalized({ maxOutputTokens: 40000, reasoningEffort: 'high' }),
    routeCapacity: verified,
    reasoningEffort: 'high',
    channel: 'tool',
  })
  assert.equal(explicitOver.maxTokens, 40000, '显式上限不因模型声明上限被改写')
  assert.equal(explicitOver.clampedBy, 'none')

  // 模型元数据的 maxTokens/defaultMaxTokens 只是适配器/模型声明，不当作插件硬顶或回退值。
  const declaredOnly = resolveRouteCapacity({
    modelInfo: { context: { contextWindow: 400_000 }, reasoning, maxTokens: 32768, defaultMaxTokens: 32768 },
  })
  assert.equal(declaredOnly.maxOutputTokens, 0)
  for (const channel of ['tool', 'audit']) {
    const meta = resolveEffectiveMaxOutputTokensWithMeta({
      config: normalized({ reasoningEffort: 'high' }),
      routeCapacity: declaredOnly,
      reasoningEffort: 'high',
      channel,
    })
    assert.equal(meta.maxTokens, undefined, '声明 maxTokens/defaultMaxTokens 不产生任何输出上限回退')
    assert.equal(meta.source, 'model_default')
  }
})

test('已移除的 maxInputTokens 旧配置静默忽略、不钳制输出；maxResponseBytes 本地上限保持不变', () => {
  const reasoning = { efforts: [{ id: 'high' }], defaultEffort: 'high' }
  const narrow = resolveRouteCapacity({
    modelInfo: { context: { contextWindow: 40_000 }, reasoning, maxOutputTokens: 32768 },
  })
  const auto = resolveEffectiveMaxOutputTokensWithMeta({
    config: normalized({ reasoningEffort: 'high' }),
    routeCapacity: narrow,
    reasoningEffort: 'high',
    channel: 'tool',
  })
  assert.equal(auto.maxTokens, undefined)
  const explicitOverWindow = resolveEffectiveMaxOutputTokensWithMeta({
    config: normalized({ reasoningEffort: 'high', maxOutputTokens: 20000 }),
    routeCapacity: narrow,
    reasoningEffort: 'high',
    channel: 'tool',
  })
  assert.equal(explicitOverWindow.maxTokens, 20000, '显式上限不做上下文残余钳制')
  assert.equal(explicitOverWindow.clampedBy, 'none')

  const inputOnly = normalized({ reasoningEffort: 'high', maxInputTokens: 100 })
  assert.equal(Object.hasOwn(inputOnly, 'maxInputTokens'), false, 'maxInputTokens 已从 DEFAULTS 移除，归一化结果不得包含该键')
  assert.equal(inputOnly.maxOutputTokens, 4096)
  const meta = resolveEffectiveMaxOutputTokensWithMeta({
    config: inputOnly,
    routeCapacity: narrow,
    reasoningEffort: 'high',
    channel: 'tool',
  })
  assert.equal(meta.maxTokens, undefined, '旧 maxInputTokens=100 静默忽略，不得钳制输出或制造上限')
  const largeInput = normalizeConfig({ maxInputTokens: 100, maxOutputTokens: 8192 })
  assert.equal(largeInput.ok, true, 'maxOutputTokens > maxInputTokens 不应再报错')
  assert.equal(Object.hasOwn(largeInput.config, 'maxInputTokens'), false)
  assert.equal(largeInput.config.maxOutputTokens, 8192)
  assert.equal(largeInput.config.maxResponseBytes, 32768, '本地 maxResponseBytes 默认保持不变')
  const customLocal = normalizeConfig({ maxResponseBytes: 16384 })
  assert.equal(customLocal.config.maxResponseBytes, 16384, '显式本地 maxResponseBytes 保持独立配置')
})

test('预算预占：maxTokens 未定义时按保守输出预留估算，不按 0；显式上限按显式值；纯函数 estimateTokens 兼容不变', async () => {
  const { estimateTokens, estimateReservationTokens, UNBOUNDED_OUTPUT_RESERVATION_TOKENS } = await import('../src/budget.js')
  assert.equal(estimateTokens({}), 0)
  assert.equal(estimateTokens({ bytes: 300, maxTokens: 100 }), 200)
  assert.equal(estimateReservationTokens({ bytes: 300 }), 100 + UNBOUNDED_OUTPUT_RESERVATION_TOKENS)
  assert.ok(UNBOUNDED_OUTPUT_RESERVATION_TOKENS > 0)
  assert.equal(estimateReservationTokens({ bytes: 300, maxTokens: 100 }), 200)
})
