#!/usr/bin/env node
/**
 * 输入侧/输出侧截断的**冒烟验证**（不是评测）。
 *
 * 用户报的现象是「顾问有时候看到的是被截断的问题」。这个脚本把「截断」这件事
 * 从**代码里能定位**到**用户看得见**，一条一条跑给人看：
 *
 *   1. 输出侧：顾问回复超长时，**已收集到的正文要保留**（不再整段丢掉）；
 *   2. 输出侧：完全没产出的截断单列一类，文案说清「没给出意见」但**不说「调用失败」**；
 *   3. 输入侧：单条消息被截 → 顾问**知道自己看到的是残缺内容**；
 *   4. 输入侧：整段消息被省略 → 条数有出口（omitted）；
 *   5. 输入侧：用户改稿被截 → **留痕**，并把这件事告诉主模型；
 *   6. 截断不可降级（换路由重试仍会撞同一个上限）。
 *
 * 用法：node scripts/verify-truncation-visibility.mjs
 * 退出码 0 = 全部通过；非 0 = 有环节不符。
 */

import {
  FAILURE_KIND,
  classifyFailure,
  failureCode,
  failureText,
  isFallbackEligible,
} from '../src/failure.js'
import { requestAdvisor } from '../src/advisor-client.js'
import { applyEditedPayload, prepareAdvisorOutbound } from '../src/outbound.js'
import { buildResult, renderResult } from '../src/result.js'

const results = []

/**
 * 记一条验证结论。
 * @param {string} name 检查项名称。
 * @param {boolean} ok 是否通过。
 * @param {string} detail 细节。
 */
function check(name, ok, detail) {
  results.push({ name, ok, detail })
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`)
}

// --- 1：输出侧 —— 顾问回复超长，已收到的正文要保留 ---

const longReply = 'x'.repeat(70000)
const ctx = {
  get: () => undefined,
  logger: { info() {}, warn() {}, error() {} },
  llm: {
    async prepareCall(config) {
      return {
        config: { ...config },
        async *stream() {
          yield { type: 'text-delta', index: 0, text: longReply }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  },
}
const response = await requestAdvisor(ctx, {
  provider: 'p',
  model: 'm',
  maxTokens: 1000,
  payloadText: 'hi',
  images: [],
  signal: new AbortController().signal,
})

check(
  '输出侧：顾问回复超长时已收集到的正文要保留（不再整段丢掉）',
  response.status === 'ok' && response.truncated === true && response.text.length > 0,
  `status=${response.status} textLen=${response.text?.length ?? 0}`,
)

// --- 2：输出侧 —— 完全没产出的截断单列一类 ---

const kind = classifyFailure({ status: 'truncated', reason: 'max_tokens' })
const text = failureText(kind)
check(
  '输出侧：撞长度上限单列一类（不是 unknown、不是 5xx）',
  kind === FAILURE_KIND.TRUNCATED_OUTPUT,
  `kind=${kind}`,
)
check(
  '输出侧：文案说清「本轮没有给出意见」，但不说「调用失败」',
  text.includes('本轮没有给出意见') && !text.includes('调用失败'),
  text,
)
check(
  '输出侧：机器码可统计（截断要与 5xx / 限流分开计数）',
  failureCode(kind) === 'TRUNCATED_OUTPUT',
)
check(
  '输出侧：截断不可降级（换路由仍会撞同一个上限）',
  isFallbackEligible(kind) === false,
)

const rendered = renderResult(null, buildResult('truncated', {
  reason: 'max_tokens',
  failureKind: kind,
  route: 'p/m',
}))
check(
  '输出侧：渲染给用户的文本不再说「顾问调用失败」',
  !rendered[0].text.includes('顾问调用失败'),
  rendered[0].text.split('\n')[0],
)

// --- 3：输入侧 —— 单条消息被截，顾问要知道自己看到的是残缺内容 ---

const outboundOptions = {
  contextMode: 'full',
  secretPolicy: 'mask',
  redactBeforeSend: false,
  maxConversationBytes: 120000,
  maxOutputTokens: 2048,
  phase: 'review',
  advisorMode: 'silent-review',
  privacyTier: 'full',
}

const fitsDynamic = prepareAdvisorOutbound([
  { role: 'user', human: true, content: '短问题' },
  { role: 'tool', name: 'write', args: JSON.stringify({ path: 'a.js', body: `${'a'.repeat(3000)}END_ARG` }), content: 'ok' },
  { role: 'tool', name: 'read', content: `${'y'.repeat(30000)}END_BODY` },
], outboundOptions)
check(
  '输入侧（P0）：总预算充足时，3 KB 工具参数与 30 KB 正文尾部完整进入最终请求',
  fitsDynamic.clippedMessages === 0
    && fitsDynamic.payloadTruncated === false
    && fitsDynamic.payloadText.includes('END_ARG')
    && fitsDynamic.payloadText.includes('END_BODY'),
  `clipped=${fitsDynamic.clippedMessages} coverage=${fitsDynamic.coverage?.status}`,
)

const clipped = prepareAdvisorOutbound([
  { role: 'user', human: true, content: '短问题' },
  { role: 'assistant', content: 'y'.repeat(140000) },
], outboundOptions)
check(
  '输入侧：单条消息超动态预算被截时，载荷里有「被截断」的声明',
  clipped.clippedMessages >= 1
    && clipped.payloadText.includes('were cut off at a per-message size limit'),
  `clipped=${clipped.clippedMessages}`,
)

const clean = prepareAdvisorOutbound([{ role: 'user', content: '短问题' }], outboundOptions)
check(
  '输入侧：没被截时不声明（不制造噪音）',
  clean.clippedMessages === 0
    && !clean.payloadText.includes('were cut off at a per-message size limit'),
)

// --- 4：输入侧 —— 整段省略的条数有出口 ---

const many = []
for (let i = 0; i < 40; i += 1) {
  many.push({ role: 'assistant', content: `第 ${i} 条消息，内容足够长以便占用预算空间。`.repeat(40) })
}
many.unshift({ role: 'user', content: '最初的任务' })
many.push({ role: 'user', content: '最新的诉求' })
const omitted = prepareAdvisorOutbound(many, { ...outboundOptions, maxConversationBytes: 20000 })
check(
  '输入侧：整段省略的条数有出口（omitted 透传）',
  omitted.omittedMessages > 0 && omitted.payloadText.includes('earlier message(s) omitted'),
  `omitted=${omitted.omittedMessages}`,
)

// --- 5：输入侧 —— 用户改稿被截要留痕，并告诉主模型 ---

const edited = applyEditedPayload('改过的请求包正文'.repeat(30000), {
  secretPolicy: 'mask',
  redactBeforeSend: false,
  maxConversationBytes: 120000,
})
check(
  '输入侧：用户改稿被截时留痕（不能无声切掉尾部）',
  edited.blocked === false && edited.truncated === true && edited.text.includes('cut off here'),
)

const okResult = buildResult('ok', {
  verdict: 'issues_found',
  advice: '建议正文',
  payloadTruncated: true,
})
const okRendered = renderResult(null, okResult)
check(
  '输入侧：请求包被截这件事要告诉主模型（它的意见可能基于残缺输入）',
  okResult.payloadTruncated === true
    && okRendered[0].text.includes('the request package sent to the advisor was cut off'),
)

// --- 汇总 ---

const failedCount = results.filter(item => !item.ok).length
console.log('')
console.log(`截断可见性冒烟验证：${results.length - failedCount}/${results.length} 项通过`)
if (failedCount > 0) {
  console.log(`未通过 ${failedCount} 项：`)
  for (const item of results.filter(entry => !entry.ok)) console.log(`  - ${item.name}${item.detail ? `（${item.detail}）` : ''}`)
  process.exit(1)
}
