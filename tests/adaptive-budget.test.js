import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { normalizeConfig } from '../src/config.js'
import { computeEvidenceBudget, resolveRouteCapacity } from '../src/context-budget.js'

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

test('主动 tool 与显式 audit 且缺省上限时，可信窗口取安全容量与 320000 的交集', () => {
  const config = normalized(normalized({}))
  const catalog = capacity(200_000)
  const route = resolveRouteCapacity({ preparedConfig: { contextWindow: 1_000_000 } })
  const nested = resolveRouteCapacity({ modelInfo: { context: { contextWindow: 1_000_000 }, defaultMaxTokens: 128_000 } })
  for (const channel of ['tool', 'audit']) {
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
    { channel: 'finalReview', maxConversationBytesExplicit: false, capacity: capacity(200_000) },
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
