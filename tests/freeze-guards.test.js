/**
 * 冻结守卫：0.12.1 观察期开始后，模型可见的提醒文案 / breakthrough 主提示词、
 * 三个提醒上限常量、七个卡住阈值全部按内容哈希锁定；改动即变红。
 *
 * 哈希对象是运行时实际输出的 UTF-8 字符串（或 `NAME=value` 键值文本），不是源码文本，
 * 因此格式化、注释、换行风格变化不会误报，任何可见字词或数值改动都会变红。
 */
import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import { DEFAULTS } from '../src/config.js'
import { mainModelSection, stuckNudge } from '../src/policy.js'
import {
  STUCK_NUDGE_L1_STEPS,
  STUCK_NUDGE_L2_STEPS,
  STUCK_NUDGE_MAX_PER_EVENT,
  STUCK_NUDGE_MAX_PER_TURN,
  STUCK_NUDGE_MECHANISM_VERSION,
} from '../src/runtime.js'

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

const STUCK_NUDGE_CASES = Object.freeze({
  '连续失败 3 次': {
    input: { reasons: [{ kind: 'consecutive_errors', count: 3 }] },
    hash: '5e55447e1edbe50563ac5763a956a5e3fce95deace43bfa50a61cf21a867acc5',
  },
  '自测失败 2 次': {
    input: { reasons: [{ kind: 'test_failures', count: 2 }] },
    hash: '735f4ae7bf27173275149a3df213705facda40ff35aa9c17d771cdb77a1d0da7',
  },
  '连续失败 + 自测失败组合': {
    input: { reasons: [{ kind: 'consecutive_errors', count: 2 }, { kind: 'test_failures', count: 3 }] },
    hash: 'cdfb01fce8d242977599b882b9053aa6b4630415e5ec83a8c11a6ddca968d967',
  },
  'B 类文件写入': {
    input: { reasons: [{ kind: 'file_churn', file: 'src/a.js', writes: 3, writeSteps: 3, steps: 3 }] },
    hash: 'f0e3ae6c62f825918fd995c2c52259c5ee34116dd8880f3e310cea819ca5eb6a',
  },
  'B 类稳定重复调用': {
    input: { reasons: [{ kind: 'repeat_call', count: 3, hash: 'a'.repeat(64) }] },
    hash: '29f04c24ddc6a98ac55fd807a0f3dc1f6d1a81e8a15b60cbcac005c86e6687b7',
  },
  'L1 机械证据': {
    input: { reasons: [{ kind: 'test_failures', count: 2 }], nudge: { eligible: true, level: 'L1', stepsSinceFirst: 4 } },
    hash: '73b05c6f44dbea355f3d34761b88c566612b67bd67cddd93ed13d9201e14e99a',
  },
  'L2 选择式文案': {
    input: { reasons: [{ kind: 'consecutive_errors', count: 2 }], nudge: { eligible: true, level: 'L2', stepsSinceFirst: 8 } },
    hash: '104c03ec379a81155baf2fa144582dfd031ca07048d41905afc0dc7c578152cf',
  },
  '只有工作量类原因（不应提醒，空串）': {
    input: { reasons: [{ kind: 'tool_calls', count: 20 }] },
    hash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  },
})

const BREAKTHROUGH_PROMPT_HASHES = Object.freeze({
  default: '34262cfd585bdc96e24814e66bbf4118090e2136f2c4b60b7f2bee2bb27f6127',
  summary: 'a9234b1e269452564b819f3dc33b31b6b3195226287c5bf1457b3f817e811e34',
})

const NUDGE_CAP_HASHES = Object.freeze({
  STUCK_NUDGE_MECHANISM_VERSION: 'f3b55a44eb4036da1385710c5d3ccbab96aa2d8dedc10291291314141e1460f3',
  STUCK_NUDGE_L1_STEPS: 'dee493c15de183ceb487fab9bd279d47338032a8d3f831cd56c277aade4f9aa8',
  STUCK_NUDGE_L2_STEPS: '30f6ef3d6e8b1da1b740d2508a1e24abc5a891c7810cd4ff1048aacc060d2e74',
  STUCK_NUDGE_MAX_PER_EVENT: 'b5d4bc05051755844a51f64f56fd131b9af1750f6707a6eb1c5421c4367b62f6',
  STUCK_NUDGE_MAX_PER_TURN: 'ba311955f31d5d7008946761ca08f5e6d1a3c72ef7189c33850374649bcdb0b1',
})

const STUCK_THRESHOLD_HASHES = Object.freeze({
  stuckConsecutiveErrorsThreshold: '582ab20e2cdfd8241e5f7318e39e7f9c36f49c867a6246d6ab24be0fa74ee9fa',
  stuckToolCallsThreshold: 'c19947af2e163661b7235a7bf0b83965856369b081beedc598541d2ff42a1220',
  stuckFileOpsThreshold: '70af0fe5eb5093fc02c818c087df16630a9f73fe2d9bb83cabe5cfe83dfe9fa1',
  stuckElapsedMs: 'b729c100f5463f86b5396e6b0f9354f4b998bf74248b17cadfc7c4d9e36bd9ee',
  stuckMinStepsForElapsed: '6b92295079731b33dddbf864a243ffe12f1ee53114c19c844846d6f44d3223e1',
  stuckNoProgressSteps: '42c299e0af92c5320620b49fab09d25a1214dc0884227adf3b7b988790c93437',
  stuckTestFailuresThreshold: 'd9d2fb7a624dc9bc2e7f5e54c5b6a589fcc52182b5e179a6b9e21bea62e69d2b',
})

test('冻结守卫：stuckNudge 提醒文案按输出哈希锁定', () => {
  for (const [name, item] of Object.entries(STUCK_NUDGE_CASES)) {
    const actual = stuckNudge(item.input)
    assert.equal(sha256(actual), item.hash, `stuckNudge(${name}) 文案已变化：${JSON.stringify(actual)}`)
  }
})

test('冻结守卫：breakthrough 主提示词按输出哈希锁定', () => {
  assert.equal(
    sha256(mainModelSection('breakthrough')),
    BREAKTHROUGH_PROMPT_HASHES.default,
    'mainModelSection("breakthrough") 主提示词已变化',
  )
  assert.equal(
    sha256(mainModelSection('breakthrough', 10, 'summary')),
    BREAKTHROUGH_PROMPT_HASHES.summary,
    'mainModelSection("breakthrough", 10, "summary") 提示词已变化',
  )
  assert.match(mainModelSection('breakthrough'), /treat it as a direct cue/)
})

test('冻结守卫：stuck-nudge-v2 版本与阶梯上限常量按值哈希锁定，且不新增为配置项', () => {
  const actualCaps = {
    STUCK_NUDGE_MECHANISM_VERSION,
    STUCK_NUDGE_L1_STEPS,
    STUCK_NUDGE_L2_STEPS,
    STUCK_NUDGE_MAX_PER_EVENT,
    STUCK_NUDGE_MAX_PER_TURN,
  }
  for (const [name, hash] of Object.entries(NUDGE_CAP_HASHES)) {
    const value = actualCaps[name]
    if (name !== 'STUCK_NUDGE_MECHANISM_VERSION') assert.ok(Number.isSafeInteger(value), `${name} 必须是整数常量`)
    assert.equal(sha256(`${name}=${value}`), hash, `${name} 常量值已变化：${value}`)
  }
  assert.equal(STUCK_NUDGE_MECHANISM_VERSION, 'stuck-nudge-v2')
  assert.equal(STUCK_NUDGE_L1_STEPS, 4)
  assert.equal(STUCK_NUDGE_L2_STEPS, 8)
  assert.equal(STUCK_NUDGE_MAX_PER_EVENT, 3)
  assert.equal(STUCK_NUDGE_MAX_PER_TURN, 3)
  for (const key of Object.keys(DEFAULTS)) {
    assert.ok(!/NUDGE|STUCK_NUDGE/i.test(key), `提醒上限不得变成配置项：${key}`)
  }
})

test('冻结守卫：七个卡住阈值按 DEFAULTS 值与哈希锁定', () => {
  const stuckKeys = Object.keys(DEFAULTS).filter(key => key.startsWith('stuck')).sort()
  assert.deepEqual(stuckKeys, Object.keys(STUCK_THRESHOLD_HASHES).sort(), '卡住阈值集合发生变化')
  for (const [key, hash] of Object.entries(STUCK_THRESHOLD_HASHES)) {
    const value = DEFAULTS[key]
    assert.equal(sha256(`${key}=${value}`), hash, `${key} 默认值已变化：${value}`)
  }
  assert.equal(DEFAULTS.stuckConsecutiveErrorsThreshold, 2)
  assert.equal(DEFAULTS.stuckToolCallsThreshold, 16)
  assert.equal(DEFAULTS.stuckFileOpsThreshold, 5)
  assert.equal(DEFAULTS.stuckElapsedMs, 180000)
  assert.equal(DEFAULTS.stuckMinStepsForElapsed, 8)
  assert.equal(DEFAULTS.stuckNoProgressSteps, 10)
  assert.equal(DEFAULTS.stuckTestFailuresThreshold, 2)
})

test('冻结守卫：配置项总数仍为 61（PR 3 移除 multiBatch/refinement/auditDepth 等 9 个废弃键，未新增配置项）', () => {
  assert.equal(Object.keys(DEFAULTS).length, 61)
})
