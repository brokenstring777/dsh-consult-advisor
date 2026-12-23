/**
 * 配置分档守卫：71 项逐个有档位与理由，JSON 与 DEFAULTS 键/默认值一致，文档折叠呈现。
 */
import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { ACTIVE_CONFIG_KEYS, COMPAT_CONFIG_KEYS, CONFIG_GROUPS, DEFAULTS, normalizeConfig } from '../src/config.js'

const tiers = JSON.parse(readFileSync(new URL('../docs/config-tiers.json', import.meta.url), 'utf8'))
const doc = readFileSync(new URL('../docs/CONFIG-TIERS.zh.md', import.meta.url), 'utf8')

test('配置分档：70 个 DEFAULTS 键逐项有档位与理由，无遗漏无重复', () => {
  const keys = Object.keys(DEFAULTS)
  assert.equal(keys.length, 70)
  assert.equal(tiers.items.length, 70)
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
})

test('配置分档：五个档位的数量与指定分类一致', () => {
  const count = id => tiers.items.filter(i => i.tier === id).length
  assert.equal(count('keep'), 29)
  assert.equal(count('keep-internal'), 26)
  assert.equal(count('freeze-constant-legacy-key'), 2)
  assert.equal(count('deprecated'), 12)
  assert.equal(count('freeze-pending'), 1)
  assert.equal(count('keep') + count('keep-internal') + count('freeze-constant-legacy-key') + count('deprecated') + count('freeze-pending'), 70)

  // 指定项必须落在指定档位
  for (const key of ['auditDepth', 'auditTemplate']) {
    assert.equal(tiers.items.find(i => i.key === key).tier, 'freeze-constant-legacy-key')
  }
  for (const key of ['maxInputTokens', 'maxOutputTokens', 'maxConversationBytes', 'maxEvents',
    'stuckToolCallsThreshold', 'stuckFileOpsThreshold', 'stuckElapsedMs', 'stuckMinStepsForElapsed', 'stuckNoProgressSteps']) {
    assert.equal(tiers.items.find(i => i.key === key).tier, 'deprecated', `${key} 应标弃用`)
  }
  for (const key of ['refineEnabled', 'refineThreshold', 'maxRefinements']) {
    assert.equal(tiers.items.find(i => i.key === key).tier, 'deprecated', `${key} 已删除功能，仅兼容读取`)
  }
  assert.equal(tiers.items.find(i => i.key === 'multiBatchEnabled').tier, 'freeze-pending', 'multiBatch 继续冻结待定')
  for (const key of ['stuckConsecutiveErrorsThreshold', 'stuckTestFailuresThreshold']) {
    assert.equal(tiers.items.find(i => i.key === key).tier, 'keep-internal', `${key} 是有提醒信号的阈值，应保留`)
  }
})

test('配置分档文档折叠呈现全部 70 键', () => {
  const detailsOpen = (doc.match(/<details>/g) ?? []).length
  const detailsClose = (doc.match(/<\/details>/g) ?? []).length
  assert.equal(detailsOpen, 5)
  assert.equal(detailsClose, 5)
  for (const item of tiers.items) {
    assert.ok(doc.includes('`' + item.key + '`'), `文档缺少配置键 ${item.key}`)
    assert.ok(doc.includes(item.reason), `文档缺少 ${item.key} 的理由`)
  }
  assert.match(doc, /只标不删/)
  assert.match(doc, /\*\*合计\*\* \| \*\*70\*\*/)
})

test('O6 公开配置面：27 个活跃键分组固定，其余 43 键保留兼容读取', () => {
  assert.equal(CONFIG_GROUPS.main.length, 16)
  assert.equal(CONFIG_GROUPS.advanced.length, 8)
  assert.equal(CONFIG_GROUPS.deployment.length, 3)
  assert.equal(ACTIVE_CONFIG_KEYS.length, 27)
  assert.equal(new Set(ACTIVE_CONFIG_KEYS).size, 27)
  assert.equal(COMPAT_CONFIG_KEYS.length, 43)
  assert.equal(new Set([...ACTIVE_CONFIG_KEYS, ...COMPAT_CONFIG_KEYS]).size, 70)
  for (const key of ACTIVE_CONFIG_KEYS) assert.ok(Object.hasOwn(DEFAULTS, key), `活跃键不在 DEFAULTS: ${key}`)
  assert.ok(!Object.hasOwn(DEFAULTS, 'fallbackRoute'), 'fallbackRoute 已删除')
  assert.ok(COMPAT_CONFIG_KEYS.includes('provider') && COMPAT_CONFIG_KEYS.includes('model'), 'provider/model 是兼容别名')
  assert.ok(COMPAT_CONFIG_KEYS.includes('multiBatchEnabled'), 'multiBatch 继续冻结')
  assert.ok(ACTIVE_CONFIG_KEYS.includes('confirmBeforeSend'), '确认开关仍对用户可见')
  assert.ok(ACTIVE_CONFIG_KEYS.includes('finalReview'), 'finalReview 是否默认开启不由本轮改变')
  assert.equal(tiers.o6.activeCount, 27)
  assert.deepEqual(tiers.o6.groups, JSON.parse(JSON.stringify(CONFIG_GROUPS)))
  assert.match(doc, /## O6 公开配置面/)
})

test('O6 活跃项之外的历史键仍按旧语义读取且默认值不变', () => {
  const raw = { provider: 'p', model: 'm', refineEnabled: true, multiBatchEnabled: true, maxInputTokens: 7000, routeSandbox: true }
  const normalized = normalizeConfig(raw).config
  assert.equal(`${normalized.provider}/${normalized.model}`, 'p/m')
  assert.equal(normalized.refineEnabled, false, 'D7：旧 refineEnabled 键保留但不再产生行为')
  assert.equal(normalized.refineThreshold, 0.6)
  assert.equal(normalized.maxRefinements, 3)
  assert.equal(normalized.multiBatchEnabled, true)
  assert.equal(normalized.maxInputTokens, 7000)
  assert.equal(normalized.routeSandbox, true)
  assert.equal(normalized.confirmBeforeSend, true, '代码默认仍为 true')
  assert.equal(normalized.finalReview, true, 'finalReview 默认不变')
})
