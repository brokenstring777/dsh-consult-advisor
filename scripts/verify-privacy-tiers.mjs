#!/usr/bin/env node
/**
 * #15 隐私档位 / 可编辑请求包 / 图片外发闸门的**冒烟验证**（不是评测）。
 *
 * 它不调真实模型、不需要真人确认、不产生任何评测数据；它只把「什么真的出了
 * 本机」这条链路的每一环用假上游跑一遍，让人能当场看到：
 *
 *   1. `full` 档：工具结果、工具参数、运行时通知与图片**照旧全发**（行为不变）；
 *   2. `summary` 档：以上四样**一律不出本机**，顾问只拿到对话文字；
 *   3. 图片三道闸门：总开关 → 张数上限 → 单图体积上限，逐道生效；
 *   4. 被丢掉的图片**有计数回报**（用户看得见，不静默消失）；
 *   5. 可编辑请求包：改过的文本仍过凭据闸门（编辑不等于豁免）；
 *   6. 确认卡片：第一问手输 = 不确认（与旧版逐字一致），第二问的自由文本才是改稿。
 *
 * 用法：node scripts/verify-privacy-tiers.mjs
 * 退出码 0 = 全部通过；非 0 = 有环节不符。
 */

import {
  applyEditedPayload,
  applyImageLimits,
  prepareAdvisorOutbound,
  summarizeConversation,
} from '../src/outbound.js'
import { CONFIRM_QUESTION_ID, EDIT_QUESTION_ID, requestConsent } from '../src/consent.js'
import { normalizeConfig } from '../src/config.js'
import { buildClientSource } from './build-client.mjs'

const results = []

/**
 * 记一条验证结论。
 * @param {string} name 检查项名称。
 * @param {boolean} ok 是否通过。
 * @param {string} detail 细节。
 */
function check(name, ok, detail) {
  results.push({ name, ok, detail })
  console.log(`[${mark(ok)}] ${name}${detail ? ` — ${detail}` : ''}`)
}

/**
 * 结论标记。
 * @param {boolean} ok 是否通过。
 * @returns {string} PASS / FAIL。
 */
function mark(ok) {
  return ok ? 'PASS' : 'FAIL'
}

/**
 * 造一批带工具结果、工具参数、运行时通知与图片的消息。
 * @returns {object[]} 消息。
 */
function sampleMessages() {
  return [
    { role: 'user', content: '把这两个数组合并', images: [{ type: 'image', attachment: { attachmentId: 'img-1', bytes: 1024 } }] },
    { role: 'assistant', content: '先分组再合并。' },
    {
      role: 'tool',
      name: 'read',
      args: '{"path":"C:\\Users\\Z\\secret.txt"}',
      content: 'def merge(a, b): ...',
    },
    { role: 'notice', name: 'tool-jobs', content: '后台作业 finished' },
    { role: 'assistant', content: '合并完成。' },
  ]
}

/**
 * 用假上游跑一次外发准备。
 * @param {object[]} messages 消息。
 * @param {object} options 外发选项。
 * @returns {object} 外发载荷。
 */
function outbound(messages, options) {
  return prepareAdvisorOutbound(messages, {
    contextMode: 'full',
    secretPolicy: 'mask',
    redactBeforeSend: false,
    maxConversationBytes: 120000,
    maxOutputTokens: 2048,
    phase: 'review',
    advisorMode: 'silent-review',
    ...options,
  })
}

// --- 1：full 档行为不变 ---

const full = outbound(sampleMessages(), { privacyTier: 'full' })
check(
  'full 档：工具结果、工具参数、运行时通知与图片照旧全发（行为不变）',
  full.tier === 'full'
    && full.payloadText.includes('def merge')
    && full.payloadText.includes('后台作业')
    && full.payloadText.includes('secret.txt')
    && full.images.length === 1,
  `images=${full.images.length}`,
)

// --- 2：summary 档只发对话文字 ---

const summary = outbound(sampleMessages(), { privacyTier: 'summary' })
check(
  'summary 档：工具结果、工具参数、运行时通知与图片一律不出本机',
  summary.tier === 'summary'
    && !summary.payloadText.includes('def merge')
    && !summary.payloadText.includes('后台作业')
    && !summary.payloadText.includes('secret.txt')
    && summary.images.length === 0
    && summary.payloadText.includes('把这两个数组合并')
    && summary.payloadText.includes('合并完成'),
  `images=${summary.images.length} dropped=${summary.tierDroppedMessages}`,
)
check(
  'summary 档：顾问自己知道这是摘要档',
  summary.payloadText.includes('[Privacy tier: summary'),
)

// --- 3：图片三道闸门 ---

const images = [
  { type: 'image', attachment: { attachmentId: 'a', bytes: 100 } },
  { type: 'image', attachment: { attachmentId: 'b', bytes: 200 } },
  { type: 'image', attachment: { attachmentId: 'c', bytes: 5000 } },
]
const off = applyImageLimits(images, { enabled: false })
check('图片闸门：总开关关掉就一张都不发', off.images.length === 0 && off.dropped === 3)

const capped = applyImageLimits(images, { enabled: true, maxImages: 1, maxBytes: 0 })
check('图片闸门：张数上限生效，超出的被丢', capped.images.length === 1 && capped.dropped === 2)

const sized = applyImageLimits(images, { enabled: true, maxImages: 0, maxBytes: 1000 })
check('图片闸门：单图体积上限生效，超大的那张被丢', sized.images.length === 2 && sized.dropped === 1)

const unlimited = applyImageLimits(images, { enabled: true, maxImages: 0, maxBytes: 0 })
check('图片闸门：张数上限 0 表示不限（不是一张都不发）', unlimited.images.length === 3)

const droppedVisible = outbound(
  [{ role: 'user', content: '看图', images: [{ type: 'image', attachment: { attachmentId: 'x', bytes: 10 } }, { type: 'image', attachment: { attachmentId: 'y', bytes: 20 } }] }],
  { privacyTier: 'full', outboundImagesEnabled: true, maxOutboundImages: 1, maxOutboundImageBytes: 0 },
)
check(
  '图片闸门：被丢掉的图片有计数回报（不静默消失）',
  droppedVisible.images.length === 1 && droppedVisible.imagesDropped === 1,
  `dropped=${droppedVisible.imagesDropped}`,
)

// --- 4：可编辑请求包仍过凭据闸门 ---

const secretText = 'token: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'
const blockedEdit = applyEditedPayload(secretText, { secretPolicy: 'block', redactBeforeSend: false })
check('可编辑请求包：改稿命中高置信凭据仍然整包拦截（编辑不等于豁免）', blockedEdit.blocked === true)

const maskedEdit = applyEditedPayload(secretText, { secretPolicy: 'mask', redactBeforeSend: false })
check(
  '可编辑请求包：mask 档下改稿里的凭据被打码',
  maskedEdit.blocked === false && !maskedEdit.text.includes('ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'),
)

// --- 5：确认卡片的两问语义 ---

/**
 * 造一个只回指定答案的假提问器。
 * @param {object[]} answers 答案。
 * @returns {{ctx: object, asked: object[]}} 假上下文与提问记录。
 */
function fakeAsker(answers) {
  const asked = []
  return {
    asked,
    ctx: {
      userQuestions: {
        async ask(request) {
          asked.push(request)
          return { answers }
        },
      },
    },
  }
}

const typed = fakeAsker([{ id: CONFIRM_QUESTION_ID, selected: [], custom: '我想先看看，别发' }])
const typedResult = await requestConsent(typed.ctx, {
  agent: {},
  signal: new AbortController().signal,
  route: { provider: 'p', model: 'm', bytes: 10, imageCount: 0 },
  previewText: 'preview',
})
check(
  '确认卡片：第一问手输文字仍然是不确认（与旧版逐字一致）',
  typedResult.confirmed === false && typedResult.reason === 'custom_answer' && typedResult.editedText === undefined,
)

const edited = fakeAsker([
  { id: CONFIRM_QUESTION_ID, selected: ['发送这一次'] },
  { id: EDIT_QUESTION_ID, selected: [], custom: '改过的请求包' },
])
const editedResult = await requestConsent(edited.ctx, {
  agent: {},
  signal: new AbortController().signal,
  route: { provider: 'p', model: 'm', bytes: 10, imageCount: 0 },
  previewText: 'preview',
})
check(
  '确认卡片：只有第二问的自由文本才是改过的请求包',
  editedResult.confirmed === true && editedResult.editedText === '改过的请求包',
)
check(
  '确认卡片：第一问的选项没有被悄悄改掉',
  typed.asked[0].questions[0].options[0].label === '发送这一次'
    && typed.asked[0].questions[0].id === CONFIRM_QUESTION_ID,
)

// --- 6：配置口径 ---

const badTier = normalizeConfig({ privacyTier: 'nonsense' })
const goodTier = normalizeConfig({ privacyTier: 'summary' }).config
check(
  '配置：隐私档位写坏了按安全优先失败关闭回落 summary 并报错',
  badTier.config.privacyTier === 'summary'
    && badTier.problems.some(p => p.includes('privacyTier'))
    && goodTier.privacyTier === 'summary',
)
check(
  '配置：图片上限的非法值回落默认（不假装没设上限）',
  normalizeConfig({ maxOutboundImageBytes: 0 }).config.maxOutboundImageBytes === 1048576
    && normalizeConfig({ maxOutboundImageBytes: '262144' }).config.maxOutboundImageBytes === 262144
    && normalizeConfig({ maxOutboundImages: 0 }).config.maxOutboundImages === 0,
)

// --- 7：设置页把这一档暴露出来 ---

const clientSource = buildClientSource()
check(
  '设置页：暴露隐私档位、脱敏与凭据、图片外发三道闸门',
  clientSource.includes("'data-privacy-tier': 'full'")
    && clientSource.includes("'data-privacy-tier': 'summary'")
    && clientSource.includes("'data-redact': 'true'")
    && clientSource.includes("'data-secret-policy': 'block'")
    && clientSource.includes("'data-outbound-images': 'true'")
    && clientSource.includes("'data-image-count-preset'")
    && clientSource.includes("'data-image-bytes-preset'"),
)
check(
  '设置页：摘要档有明确警示，且图片控件在此档置灰',
  clientSource.includes('privacyTierSummaryWarn')
    && clientSource.includes('imagesMoot'),
)

// --- 汇总 ---

const failedCount = results.filter(item => !item.ok).length
console.log('')
console.log(`#15 冒烟验证：${results.length - failedCount}/${results.length} 项通过`)
if (failedCount > 0) {
  console.log(`未通过 ${failedCount} 项：`)
  for (const item of results.filter(entry => !entry.ok)) console.log(`  - ${item.name}${item.detail ? `（${item.detail}）` : ''}`)
  process.exit(1)
}
