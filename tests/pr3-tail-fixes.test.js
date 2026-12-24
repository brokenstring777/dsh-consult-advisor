import test from 'node:test'
import assert from 'node:assert/strict'

import { ESTIMATED_TOKENS_PER_IMAGE, estimateTokensForBytes } from '../src/context-budget.js'
import { prepareAdvisorOutbound } from '../src/outbound.js'
import { IMAGE_REVIEW_RULE, NO_IMAGE_REVIEW_RULE } from '../src/policy.js'

const baseOptions = {
  channel: 'tool',
  phase: 'final',
  advisorMode: 'review',
  contextMode: 'full',
  privacyTier: 'full',
  secretPolicy: 'mask',
  redactBeforeSend: false,
  maxConversationBytes: 120_000,
  maxOutputTokens: 2048,
}

const textMessages = [{ role: 'user', human: true, content: '核对这次改动。' }]
const image = { type: 'image', mediaType: 'image/png', data: 'AAAA' }
const imageMessages = [{ role: 'user', human: true, content: '核对这张截图。', images: [image] }]
const offloadedMessages = [{ role: 'user', human: true, content: '核对这张截图 [image]', offloadedImages: 1 }]

const fixedTokens = out => out.budgetPlan.fixedTokens
const RULE_BYTES = Math.max(Buffer.byteLength(IMAGE_REVIEW_RULE, 'utf8'), Buffer.byteLength(NO_IMAGE_REVIEW_RULE, 'utf8'))
const ruleTokenMin = Math.floor(RULE_BYTES / 3)
const ruleTokenMax = Math.ceil(RULE_BYTES / 3)

test('D3：非 audit 图片回合把保守 imageRule 字节预留进协议开销，纯文本零图片回合仍为 0', () => {
  const text = prepareAdvisorOutbound(textMessages, baseOptions)
  const withImage = prepareAdvisorOutbound(imageMessages, baseOptions)
  assert.equal(text.blocked, false)
  assert.equal(withImage.blocked, false)
  assert.equal(withImage.images.length, 1, '默认外发图片开关打开，图片应实际送达')

  // 纯文本基线不含规则预留：带图回合的固定开销增量 = 图片估算 1000 token + 规则字节的 token 增量。
  const imageDelta = fixedTokens(withImage) - fixedTokens(text)
  assert.ok(imageDelta >= ESTIMATED_TOKENS_PER_IMAGE + ruleTokenMin && imageDelta <= ESTIMATED_TOKENS_PER_IMAGE + ruleTokenMax,
    `带图回合固定开销增量应含图片与规则预留，实际 ${imageDelta}`)
})

test('D3：图片被闸门禁用/原对话图片被省略时仍预留较长规则字节；audit 通道不预留', () => {
  const text = prepareAdvisorOutbound(textMessages, baseOptions)
  const withImage = prepareAdvisorOutbound(imageMessages, baseOptions)

  // 1) outboundImagesEnabled=false：图片未送达（preImageGate.images 为空），但原对话含图片 → 预留 max(两条规则)。
  const disabled = prepareAdvisorOutbound(imageMessages, { ...baseOptions, outboundImagesEnabled: false })
  assert.equal(disabled.images.length, 0)
  assert.equal(disabled.imagesDropped, 1)
  const disabledDelta = fixedTokens(disabled) - fixedTokens(text)
  assert.ok(disabledDelta >= ruleTokenMin && disabledDelta <= ruleTokenMax, `图片被禁用仍应预留规则字节，实际 ${disabledDelta}`)
  // 被禁用与实际送达的差只应是图片自身的 1000 token 估算。
  assert.equal(fixedTokens(withImage) - fixedTokens(disabled), ESTIMATED_TOKENS_PER_IMAGE)

  // 2) 原对话图片被省略（offloadedImages）：同样属于「可能带图」的回合。
  const offloaded = prepareAdvisorOutbound(offloadedMessages, baseOptions)
  assert.equal(offloaded.images.length, 0)
  assert.equal(offloaded.imagesMissing, true)
  const offloadedDelta = fixedTokens(offloaded) - fixedTokens(text)
  assert.ok(offloadedDelta >= ruleTokenMin && offloadedDelta <= ruleTokenMax, `图片被省略仍应预留规则字节，实际 ${offloadedDelta}`)

  // 3) 纯文本零图片：不含规则预留（否则上面的增量不可能 >= ruleTokenMin）。
  assert.ok(disabledDelta > 0 && offloadedDelta > 0)
  assert.ok(fixedTokens(text) < fixedTokens(disabled))

  // 4) audit 通道不追加 imageRule 字节：带图与纯文本的固定开销差恰为图片估算。
  const auditText = prepareAdvisorOutbound(textMessages, { ...baseOptions, channel: 'audit', advisorMode: 'audit' })
  const auditImage = prepareAdvisorOutbound(imageMessages, { ...baseOptions, channel: 'audit', advisorMode: 'audit' })
  assert.equal(fixedTokens(auditImage) - fixedTokens(auditText), ESTIMATED_TOKENS_PER_IMAGE)
})
