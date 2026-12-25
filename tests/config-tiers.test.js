/**
 * 配置分档守卫：配置清理后 58 项逐个有档位与理由，JSON 与 DEFAULTS 键/默认值一致，文档折叠呈现。
 */
import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { ACTIVE_CONFIG_KEYS, COMPAT_CONFIG_KEYS, CONFIG_GROUPS, DEFAULTS, normalizeConfig } from '../src/config.js'

const tiers = JSON.parse(readFileSync(new URL('../docs/config-tiers.json', import.meta.url), 'utf8'))
const doc = readFileSync(new URL('../docs/CONFIG-TIERS.zh.md', import.meta.url), 'utf8')

const REMOVED_KEYS = ['multiBatchEnabled', 'maxBatchesPerReview', 'maxChunkRetries', 'refineEnabled', 'refineThreshold', 'maxRefinements', 'maxInputTokens', 'auditDepth', 'auditTemplate', 'routeContract', 'routeTransport', 'routeSandbox']
const FINAL_REVIEW_REASON = '旧全局键默认保留 `true`，仅作兼容读取（不会随对话开启静默派发）；本对话收尾复核默认关闭，已从 DSH Go 原生设置页隐藏，需在顾问胶囊 / DSH Go 面板 / `/advisor session finalReview on` 显式开启。'

test('配置分档：58 个 DEFAULTS 键逐项有档位与理由，无遗漏无重复', () => {
  const keys = Object.keys(DEFAULTS)
  assert.equal(keys.length, 58)
  assert.equal(tiers.items.length, 58)
  assert.equal(tiers.version, '0.15.0')
  const tierIds = new Set(tiers.tiers.map(t => t.id))
  const seen = new Set()
  for (let i = 0; i < keys.length; i += 1) {
    const item = tiers.items[i]
    assert.equal(item.key, keys[i], `第 ${i + 1} 项键或顺序不一致`)
    assert.ok(!seen.has(item.key), `重复键 ${item.key}`)
    seen.add(item.key)
    assert.ok(tierIds.has(item.tier), `未知档位：${item.key} -> ${item.tier}`)
    assert.ok(typeof item.reason === 'string' && item.reason.trim().length > 0, `${item.key} 缺少理由`)
    assert.deepEqual(item.default, DEFAULTS[item.key], `${item.key} 默认值与 DEFAULTS 不一致`)
  }
  for (const key of REMOVED_KEYS) {
    assert.ok(!Object.hasOwn(DEFAULTS, key), `${key} 应从 DEFAULTS 移除`)
    assert.ok(!tiers.items.some(i => i.key === key), `${key} 应从分档清单移除`)
  }
  // finalReview 口径：旧全局键默认 true 仅兼容读取，本对话默认关闭并需显式开启；JSON、文档、测试逐字一致。
  const finalReviewItem = tiers.items.find(i => i.key === 'finalReview')
  assert.equal(finalReviewItem.reason, FINAL_REVIEW_REASON)
  assert.ok(doc.includes(FINAL_REVIEW_REASON), 'CONFIG-TIERS.zh.md 必须与 config-tiers.json 的 finalReview 理由逐字一致')
})

test('配置分档：五个档位的数量与指定分类一致', () => {
  const count = id => tiers.items.filter(i => i.tier === id).length
  assert.equal(count('keep'), 29)
  assert.equal(count('keep-internal'), 21)
  assert.equal(count('freeze-constant-legacy-key'), 0)
  assert.equal(count('deprecated'), 8)
  assert.equal(count('freeze-pending'), 0)
  assert.equal(count('keep') + count('keep-internal') + count('freeze-constant-legacy-key') + count('deprecated') + count('freeze-pending'), 58)

  // 指定项必须落在指定档位
  for (const key of REMOVED_KEYS) {
    assert.equal(tiers.items.find(i => i.key === key), undefined, `${key} 已移除，不得再出现在档位清单`)
  }
  for (const key of ['maxOutputTokens', 'maxConversationBytes', 'maxEvents',
    'stuckToolCallsThreshold', 'stuckFileOpsThreshold', 'stuckElapsedMs', 'stuckMinStepsForElapsed', 'stuckNoProgressSteps']) {
    assert.equal(tiers.items.find(i => i.key === key).tier, 'deprecated', `${key} 应标弃用（仍保留在 DEFAULTS）`)
  }
  for (const key of ['stuckConsecutiveErrorsThreshold', 'stuckTestFailuresThreshold']) {
    assert.equal(tiers.items.find(i => i.key === key).tier, 'keep-internal', `${key} 是有提醒信号的阈值，应保留`)
  }
  assert.equal(tiers.items.find(i => i.key === 'confirmBeforeSend').tier, 'keep')
  assert.equal(tiers.items.find(i => i.key === 'confirmBeforeSend').default, false, 'confirmBeforeSend 新装默认 false')
  // 5 个档位定义仍在，其中两档在 PR 3 清理后为空档（计数 0）。
  assert.deepEqual(tiers.tiers.map(t => t.id), ['keep', 'keep-internal', 'freeze-constant-legacy-key', 'deprecated', 'freeze-pending'])
})

test('配置分档文档折叠呈现全部 58 键', () => {
  const detailsOpen = (doc.match(/<details>/g) ?? []).length
  const detailsClose = (doc.match(/<\/details>/g) ?? []).length
  assert.equal(detailsOpen, 5)
  assert.equal(detailsClose, 5)
  for (const item of tiers.items) {
    assert.ok(doc.includes('`' + item.key + '`'), `文档缺少配置键 ${item.key}`)
    assert.ok(doc.includes(item.reason), `文档缺少 ${item.key} 的理由`)
  }
  assert.match(doc, /只标不删/)
  assert.match(doc, /\*\*合计\*\* \| \*\*58\*\*/)
  assert.match(doc, /## O6 公开配置面/)
  // 不再混写旧键数 70/71 作为当前 DEFAULTS 口径，也不再把隐藏字段描述为桌面设置页主区。
  assert.doesNotMatch(doc, /\*\*合计\*\* \| \*\*7[01]\*\*/)
  assert.doesNotMatch(doc, /70 项 =|71 项 =/)
  assert.match(doc, /桌面设置页[^。\n]*只呈现四项全局高级配置/)
  assert.match(doc, /已从桌面设置页与 DSH Go 原生设置页主区隐藏/)
  // 清理记录段落可以提及已移除键名，但分档表/O6 表里不得再把它们列为现役配置键。
  const tablesOnly = doc.split('### PR 3 清理记录')[0]
  for (const key of REMOVED_KEYS) assert.ok(!tablesOnly.includes('`' + key + '`'), `分档表不应再把 ${key} 列为现役配置键`)
})

test('O6 公开配置面：25 个活跃键分组固定，其余 33 键保留兼容读取', () => {
  assert.equal(CONFIG_GROUPS.main.length, 16)
  assert.equal(CONFIG_GROUPS.advanced.length, 8)
  assert.equal(CONFIG_GROUPS.deployment.length, 1)
  assert.deepEqual([...CONFIG_GROUPS.deployment], ['pilotPreset'])
  assert.equal(ACTIVE_CONFIG_KEYS.length, 25)
  assert.equal(new Set(ACTIVE_CONFIG_KEYS).size, 25)
  assert.equal(COMPAT_CONFIG_KEYS.length, 33)
  assert.equal(new Set([...ACTIVE_CONFIG_KEYS, ...COMPAT_CONFIG_KEYS]).size, 58)
  for (const key of ACTIVE_CONFIG_KEYS) assert.ok(Object.hasOwn(DEFAULTS, key), `活跃键不在 DEFAULTS: ${key}`)
  assert.ok(!Object.hasOwn(DEFAULTS, 'fallbackRoute'), 'fallbackRoute 已删除')
  assert.ok(COMPAT_CONFIG_KEYS.includes('provider') && COMPAT_CONFIG_KEYS.includes('model'), 'provider/model 是兼容别名')
  for (const key of REMOVED_KEYS) {
    assert.ok(!COMPAT_CONFIG_KEYS.includes(key), `${key} 已移除，不再是兼容键`)
    assert.ok(!ACTIVE_CONFIG_KEYS.includes(key), `${key} 已移除，不再是活跃键`)
  }
  assert.ok(ACTIVE_CONFIG_KEYS.includes('confirmBeforeSend'), '确认开关仍对用户可见')
  assert.ok(ACTIVE_CONFIG_KEYS.includes('finalReview'), 'finalReview 旧键仍可兼容配置')
  for (const key of ['maxOutputTokens', 'maxConversationBytes', 'maxEvents',
    'stuckToolCallsThreshold', 'stuckFileOpsThreshold', 'stuckElapsedMs', 'stuckMinStepsForElapsed', 'stuckNoProgressSteps',
    'stuckConsecutiveErrorsThreshold', 'stuckTestFailuresThreshold']) {
    assert.ok(COMPAT_CONFIG_KEYS.includes(key), `${key} 应保留在兼容键中`)
  }
  assert.equal(tiers.o6.activeCount, 25)
  assert.equal(tiers.o6.compatCount, 33)
  assert.deepEqual(tiers.o6.groups, JSON.parse(JSON.stringify(CONFIG_GROUPS)))
  assert.match(doc, /## O6 公开配置面/)
})

test('O6 旧配置携带已移除 12 键时静默忽略、不报错且不产生行为，活跃与兼容键语义不变', () => {
  const legacyRaw = {
    provider: 'p', model: 'm',
    routeContract: 'allow-unverified', routeTransport: 'cli', routeSandbox: true,
    multiBatchEnabled: true, maxBatchesPerReview: 9, maxChunkRetries: 3,
    refineEnabled: true, refineThreshold: 0.9, maxRefinements: 5,
    maxInputTokens: 7000, auditDepth: 'deep', auditTemplate: 'medical',
  }
  const result = normalizeConfig(legacyRaw)
  assert.equal(result.ok, true, '旧配置携带已移除键时不得报错')
  const normalized = result.config
  for (const key of REMOVED_KEYS) {
    assert.equal(Object.hasOwn(normalized, key), false, `归一化结果不得再暴露已移除键 ${key}`)
  }
  assert.equal(`${normalized.provider}/${normalized.model}`, 'p/m')
  assert.equal(normalized.confirmBeforeSend, false, 'confirmBeforeSend 新装代码默认 false')
  assert.equal(normalized.finalReview, true, 'finalReview 默认不变')
  // 旧多批/refinement/深度键不产生任何行为：关闭/开启它们得到完全一致的归一化结果。
  const baseline = normalizeConfig({ provider: 'p', model: 'm' }).config
  assert.deepEqual(JSON.parse(JSON.stringify(normalized)), JSON.parse(JSON.stringify(baseline)))
  // maxOutputTokens / maxConversationBytes / maxEvents 仍作为显式覆盖上限生效。
  const explicit = normalizeConfig({ provider: 'p', model: 'm', maxOutputTokens: 2048, maxConversationBytes: 4096, maxEvents: 300 }).config
  assert.equal(explicit.maxOutputTokens, 2048)
  assert.equal(explicit.maxOutputTokensExplicit, true)
  assert.equal(explicit.maxConversationBytes, 4096)
  assert.equal(explicit.maxConversationBytesExplicit, true)
  assert.equal(explicit.maxEvents, 300)
  // 所有 stuck* 阈值仍保持原值。
  for (const [key, value] of [['stuckConsecutiveErrorsThreshold', 2], ['stuckToolCallsThreshold', 16], ['stuckFileOpsThreshold', 5],
    ['stuckElapsedMs', 180000], ['stuckMinStepsForElapsed', 8], ['stuckNoProgressSteps', 10], ['stuckTestFailuresThreshold', 2]]) {
    assert.equal(DEFAULTS[key], value)
    assert.equal(normalized[key], value)
  }
})
