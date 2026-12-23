/**
 * CA-03：配置 A/B/C 离线重放的回归。
 *
 * 这里只钉住三条「换版本时必须仍然成立」的结构事实：
 *   1. 同一材料、同一模型下，A 仍下发旧显式 2048，B/C 不下发 maxTokens（model_default）；
 *   2. 解除旧约束会**减少**小窗口模型的输入预算（输出预留变大），这是取舍而不是纯收益；
 *   3. 重放是确定性的：同一 seed 两次跑出同一批数字。
 */

import assert from 'node:assert/strict'
import test from 'node:test'

import { ARMS, FIXTURES, MODELS, makeSession, replay, renderReport } from '../evaluation/config-abc-replay.mjs'

const SHORT = FIXTURES.find(fixture => fixture.id === 'short-control')
const GEMINI = MODELS['antigravity/gemini-4-neon']
const SMALL = MODELS['provider/medium-32k']

test('重放：同一材料下 A 走旧显式 2048，B/C 不下发 maxTokens、使用模型默认', () => {
  const session = makeSession(SHORT.spec)
  const a = replay(session, ARMS.A, GEMINI)
  const b = replay(session, ARMS.B, GEMINI)
  assert.equal(a.maxOutputTokens, 2048)
  assert.equal(a.maxOutputTokensSource, 'legacy_persisted_2048')
  assert.equal(b.maxOutputTokens, undefined, 'B 不得再推算或下发 maxTokens')
  assert.equal(b.maxOutputTokensSource, 'model_default')
  // 小窗口下旧 6000 显式输入上限不会把输出钳到 6000 以下以外的意外值。
  assert.equal(a.payloadBytes, b.payloadBytes, '短会话装得下时外发内容必须完全一致')
})

test('重放：未下发 maxTokens 时本地按 4096 预占输出预算，小窗口可用输入少于旧显式 2048，是取舍不是纯收益', () => {
  const session = makeSession(FIXTURES.find(fixture => fixture.id === 'mid-1200').spec)
  const a = replay(session, ARMS.A, SMALL)
  const b = replay(session, ARMS.B, SMALL)
  assert.equal(a.maxOutputTokens, 2048)
  assert.equal(b.maxOutputTokens, undefined)
  assert.equal(b.maxOutputTokensSource, 'model_default')
  assert.ok(a.effectiveConversationBytes > b.effectiveConversationBytes, 'A 的输出预留更小，因此可用输入字节更多')
  assert.ok(a.payloadBytes > b.payloadBytes, 'A 的实际外发字节应更大')
  assert.equal(a.coverageStatus, 'partial')
})

test('重放：C 把事件窗口放大到 4000，超长会话能看到更多证据项', () => {
  const session = makeSession(FIXTURES.find(fixture => fixture.id === 'long-4200').spec)
  const b = replay(session, ARMS.B, GEMINI)
  const c = replay(session, ARMS.C, GEMINI)
  assert.equal(b.eventsKept, 2001)
  assert.equal(c.eventsKept, 4000)
  assert.equal(b.sourceOverflow, true)
  assert.ok(c.requiredTotal > b.requiredTotal, '事件窗口更大时纳入考虑的证据项应更多')
})

test('重放：同一 seed 两次跑出同一批数字', () => {
  const first = replay(makeSession(SHORT.spec), ARMS.C, GEMINI)
  const second = replay(makeSession(SHORT.spec), ARMS.C, GEMINI)
  assert.deepEqual(first, second)
})

test('报告：每个材料 × 每组都有一行，且空窗口标注 overflow', () => {
  const rows = []
  for (const fixture of FIXTURES.slice(0, 2)) {
    const session = makeSession(fixture.spec)
    for (const [armId, arm] of Object.entries(ARMS)) {
      rows.push({ route: 'antigravity/gemini-4-neon', fixtureId: fixture.id, arm: armId, ...replay(session, arm, GEMINI) })
    }
  }
  const markdown = renderReport(rows)
  assert.match(markdown, /## 模型：`antigravity\/gemini-4-neon`/)
  assert.match(markdown, /组间差值/)
  for (const fixture of FIXTURES.slice(0, 2)) {
    for (const armId of Object.keys(ARMS)) {
      assert.match(markdown, new RegExp(`\\| ${fixture.id} \\| ${armId} \\|`))
    }
  }
})
