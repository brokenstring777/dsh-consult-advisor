/**
 * 配置分档守卫：71 项逐个有档位与理由，JSON 与 DEFAULTS 键/默认值一致，文档折叠呈现。
 */
import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { DEFAULTS } from '../src/config.js'

const tiers = JSON.parse(readFileSync(new URL('../docs/config-tiers.json', import.meta.url), 'utf8'))
const doc = readFileSync(new URL('../docs/CONFIG-TIERS.zh.md', import.meta.url), 'utf8')

test('配置分档：71 个 DEFAULTS 键逐项有档位与理由，无遗漏无重复', () => {
  const keys = Object.keys(DEFAULTS)
  assert.equal(keys.length, 71)
  assert.equal(tiers.items.length, 71)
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
  assert.equal(count('keep'), 30)
  assert.equal(count('keep-internal'), 26)
  assert.equal(count('freeze-constant-legacy-key'), 2)
  assert.equal(count('deprecated'), 9)
  assert.equal(count('freeze-pending'), 4)
  assert.equal(count('keep') + count('keep-internal') + count('freeze-constant-legacy-key') + count('deprecated') + count('freeze-pending'), 71)

  // 指定项必须落在指定档位
  for (const key of ['auditDepth', 'auditTemplate']) {
    assert.equal(tiers.items.find(i => i.key === key).tier, 'freeze-constant-legacy-key')
  }
  for (const key of ['maxInputTokens', 'maxOutputTokens', 'maxConversationBytes', 'maxEvents',
    'stuckToolCallsThreshold', 'stuckFileOpsThreshold', 'stuckElapsedMs', 'stuckMinStepsForElapsed', 'stuckNoProgressSteps']) {
    assert.equal(tiers.items.find(i => i.key === key).tier, 'deprecated', `${key} 应标弃用`)
  }
  for (const key of ['refineEnabled', 'refineThreshold', 'maxRefinements', 'multiBatchEnabled']) {
    assert.equal(tiers.items.find(i => i.key === key).tier, 'freeze-pending', `${key} 应冻结待定`)
  }
  for (const key of ['stuckConsecutiveErrorsThreshold', 'stuckTestFailuresThreshold']) {
    assert.equal(tiers.items.find(i => i.key === key).tier, 'keep-internal', `${key} 是有提醒信号的阈值，应保留`)
  }
})

test('配置分档文档折叠呈现全部 71 键', () => {
  const detailsOpen = (doc.match(/<details>/g) ?? []).length
  const detailsClose = (doc.match(/<\/details>/g) ?? []).length
  assert.equal(detailsOpen, 5)
  assert.equal(detailsClose, 5)
  for (const item of tiers.items) {
    assert.ok(doc.includes('`' + item.key + '`'), `文档缺少配置键 ${item.key}`)
    assert.ok(doc.includes(item.reason), `文档缺少 ${item.key} 的理由`)
  }
  assert.match(doc, /只标不删/)
  assert.match(doc, /\*\*合计\*\* \| \*\*71\*\*/)
})
