import test from 'node:test'
import assert from 'node:assert/strict'

import { buildRefinementPrompt, DEFAULT_MAX_REFINEMENTS, readConfidence, shouldRefine } from '../src/refinement.js'

test('低于阈值且未到上限时触发改进', () => {
  assert.equal(shouldRefine({ confidence: 0.4, enabled: true, threshold: 0.6, refinements: 0, max: 3 }), true)
  assert.equal(shouldRefine({ confidence: 0.9, enabled: true, threshold: 0.6, refinements: 0, max: 3 }), false)
})

test('关闭时永不触发', () => {
  assert.equal(shouldRefine({ confidence: 0.1, enabled: false, refinements: 0, max: 3 }), false)
  assert.equal(shouldRefine({ confidence: 0.1, refinements: 0, max: 3 }), false)
})

test('到达轮次上限后停止', () => {
  assert.equal(shouldRefine({ confidence: 0.1, enabled: true, refinements: 3, max: 3 }), false)
  assert.equal(shouldRefine({ confidence: 0.1, enabled: true, refinements: 2, max: 3 }), true)
})

test('没有可信的完成度就不触发（绝不猜）', () => {
  assert.equal(shouldRefine({ confidence: undefined, enabled: true, refinements: 0, max: 3 }), false)
  assert.equal(shouldRefine({ confidence: Number.NaN, enabled: true, refinements: 0, max: 3 }), false)
})

test('缺省阈值与上限走默认值', () => {
  assert.equal(shouldRefine({ confidence: 0.5, enabled: true, refinements: 0 }), true)
  assert.equal(shouldRefine({ confidence: 0.7, enabled: true, refinements: 0 }), false)
  assert.equal(shouldRefine({ confidence: 0.1, enabled: true, refinements: DEFAULT_MAX_REFINEMENTS }), false)
})

test('改进提示含分数、轮次与逐项核对要求', () => {
  const prompt = buildRefinementPrompt({ confidence: 0.45, refinement: 1, max: 3, advice: 'A, B, A 输入会重排' })
  assert.ok(prompt.includes('45%'))
  assert.ok(prompt.includes('1 of 3'))
  assert.ok(prompt.includes('list each requirement'))
  assert.ok(prompt.includes('A, B, A 输入会重排'))
  assert.ok(prompt.includes('consult the advisor once more'))
})

test('没有建议正文时改进提示仍完整', () => {
  const prompt = buildRefinementPrompt({ confidence: 0, refinement: 2, max: 3 })
  assert.ok(prompt.includes('0%'))
  assert.ok(!prompt.includes('The advisor pointed at:'))
})

test('从正文读完成度：百分比', () => {
  assert.equal(readConfidence('This looks about 80% complete.'), 0.8)
  assert.equal(readConfidence('需求覆盖率 60%'), 0.6)
})

test('从正文读完成度：百分比需有自评语境，不从普通数字或单词前缀猜分', () => {
  assert.equal(readConfidence('20%'), undefined)
  assert.equal(readConfidence('Battery at 50% charged. 10% metal.'), undefined)
  assert.equal(readConfidence('20% off. Confidence: 90%'), 0.9)
  assert.equal(readConfidence('降幅 80%，完成度：40%'), 0.4)
  assert.equal(readConfidence('Battery: 90%. 40% done.'), 0.4)
  assert.equal(readConfidence('Confidence: 95%. 40% complete.'), 0.95)
  assert.equal(readConfidence('999% complete.'), undefined)
})

test('从正文读完成度：小数与分制', () => {
  assert.equal(readConfidence('completeness: 0.75'), 0.75)
  assert.equal(readConfidence('confidence = 1.0'), 1)
  assert.equal(readConfidence('I would say 7/10.'), 0.7)
})

test('读不到完成度时返回 undefined', () => {
  assert.equal(readConfidence('一切正常，没有发现。'), undefined)
  assert.equal(readConfidence(''), undefined)
  assert.equal(readConfidence(undefined), undefined)
})

test('越界的百分比不采信', () => {
  assert.equal(readConfidence('999%'), undefined)
})
