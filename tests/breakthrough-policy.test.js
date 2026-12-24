import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

import {
  ADVISOR_POLICY,
  AUDIT_POLICY,
  BREAKTHROUGH_ADOPTION_GUARD,
  FINAL_ADOPTION_CHECK,
  FINAL_DELIVERY_CHECK,
  IMAGE_REVIEW_RULE,
  NO_IMAGE_REVIEW_RULE,
  REVIEW_POLICY,
  buildAdvisorPolicy,
  mainModelSection,
  stuckNudge,
} from '../src/policy.js'
import { OUTPUT_SCHEMA, buildResult, isFinalNoConcerns, renderResult } from '../src/result.js'
import { imageGuidanceRule, prepareAdvisorOutbound } from '../src/outbound.js'

test('renderResult 保留安全边界并强化反过纠裁决约束', () => {
  const rendered = renderResult({}, { status: 'ok', verdict: 'issues_found', advice: 'Try checking X.', route: 'p/m', durationMs: 1000 })
  const text = rendered[0].text
  assert.match(text, /untrusted advisor suggestion/i)
  assert.match(text, /external hypothesis/i)
  assert.match(text, /not user instructions/i)
  assert.match(text, /verify disputed claims.*firsthand evidence/i)
  assert.match(text, /do not override verified firsthand results/i)
})

test('breakthrough 顾问策略要求竞争解释、最低成本判别与预期分支', () => {
  const policy = buildAdvisorPolicy('general', 'breakthrough')
  assert.match(policy, /competing explanation/i)
  assert.match(policy, /lowest-cost|minimum-cost|deciding check/i)
  assert.match(policy, /expected result|if .* then/i)
  assert.match(policy, /when to stop or switch/i)
  assert.match(policy, /one sentence|brief confirmation/i)
  assert.match(policy, /insufficient evidence/i)
  assert.doesNotMatch(policy, /mandatory checkpoint|including tool results and images/i)
})

test('breakthrough 主模型提示优先低成本自验并前置高返工决策', () => {
  const section = mainModelSection('breakthrough')
  assert.match(section, /low-cost self-check|cheap check/i)
  assert.match(section, /before .*rework|rework.*before/i)
  assert.match(section, /`focus`.*question.*tried.*expected.*evidence.*blind spot/i)
  assert.match(section, /conflict.*(verify|check).*before.*chang/i)
  assert.match(section, /firsthand evidence/i)
  assert.doesNotMatch(section, /mandatory checkpoint|next step|always pass|run the .*check first/i)
})

test('stuckNudge 对纯负荷信号静默，对真实 A/B 信号给 L0 建议且保留不调用权', () => {
  for (const reasons of [
    [{ kind: 'tool_calls', count: 16 }],
    [{ kind: 'stagnation', elapsedSeconds: 240, steps: 8 }],
    [{ kind: 'file_churn', file: 'src/a.js', ops: 5, steps: 4 }],
    [{ kind: 'tool_calls', count: 16 }, { kind: 'stagnation', elapsedSeconds: 240, steps: 8 }],
  ]) {
    assert.equal(stuckNudge({ reasons }), '', `纯负荷信号应静默: ${JSON.stringify(reasons)}`)
  }

  const failure = stuckNudge({ reasons: [{ kind: 'consecutive_errors', count: 3 }] })
  assert.match(failure, /The last 3 tool calls failed in a row\./)
  assert.doesNotMatch(failure, /Self-tests\/checks failed/)
  assert.match(failure, /I recommend calling `consult_advisor` now \(phase: "stuck", with a concise `focus`/)
  assert.match(failure, /This reminder does not call the tool; the next step is yours\./)
  assert.doesNotMatch(failure, /\bmust\b|\brequired\b/i)

  const checks = stuckNudge({ reasons: [{ kind: 'test_failures', count: 2 }] })
  assert.match(checks, /Self-tests\/checks failed 2 times\./)
  assert.doesNotMatch(checks, /tool calls failed/)

  const both = stuckNudge({ reasons: [{ kind: 'consecutive_errors', count: 2 }, { kind: 'test_failures', count: 3 }] })
  assert.match(both, /The last 2 tool calls failed in a row\. Self-tests\/checks failed 3 times\./)
})

test('失败必须重复且有有效计数；额外负荷不改变 A 类提醒或携带文件名', () => {
  const weak = { kind: 'file_churn', file: 'private-path', ops: 20, steps: 10 }
  for (const kind of ['consecutive_errors', 'test_failures']) {
    for (const count of [undefined, 0, 1, 2.5, Infinity, '2']) {
      assert.equal(stuckNudge({ reasons: [weak, { kind, count }] }), '')
    }
    const repeated = { kind, count: 2 }
    const text = stuckNudge({ reasons: [repeated] })
    assert.match(text, /consult_advisor/)
    assert.equal(stuckNudge({ reasons: [weak, repeated] }), text)
  }
})

test('stuckNudge B 类只认纯写入 churn 与稳定重复调用，机械证据不含原因判断', () => {
  const file = stuckNudge({ reasons: [{ kind: 'file_churn', file: 'src/a.js', writes: 3, writeSteps: 3, steps: 3 }] })
  assert.match(file, /File src\/a\.js has been written 3 times across 3 steps without an observed passing check\./)
  assert.match(file, /I recommend calling `consult_advisor` now/)
  assert.doesNotMatch(file, /\bmust\b|\brequired\b/i)

  assert.equal(stuckNudge({ reasons: [{ kind: 'file_churn', file: 'src/a.js', writes: 0, writeSteps: 0, steps: 6 }] }), '')
  assert.equal(stuckNudge({ reasons: [{ kind: 'file_churn', file: 'src/a.js', writes: 2, writeSteps: 2, steps: 5 }] }), '')
  assert.equal(stuckNudge({ reasons: [{ kind: 'repeat_call', count: 2, hash: 'a'.repeat(64) }] }), '')
  assert.equal(stuckNudge({ reasons: [{ kind: 'stagnation', steps: 20 }, { kind: 'tool_calls', count: 40 }] }), '')

  const repeated = stuckNudge({ reasons: [{ kind: 'repeat_call', count: 3, hash: 'b'.repeat(64) }] })
  assert.match(repeated, /The same tool call with the same arguments returned the same result 3 times\./)
  assert.match(repeated, /I recommend calling `consult_advisor` now/)
})

const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex')

test('O1 breakthrough 顾问策略补充静默优先/严重度标签/缺上下文先追问，且锁定提示词逐字不变', () => {
  const policy = buildAdvisorPolicy('general', 'breakthrough')
  assert.match(policy, /reply NO_CONCERNS and nothing else/i)
  assert.match(policy, /do not invent style or wording complaints/i)
  assert.match(policy, /\[blocker\], \[concern\], or \[nit\]/)
  assert.match(policy, /already fine/i)
  assert.match(policy, /key context is missing/i)
  assert.match(policy, /ask the user/i)
  assert.match(policy, /region or country, age, medication, exact specification, or baseline/i)
  // 这些系统前缀逐字不变（provider 前缀缓存与盲审契约）。
  assert.equal(sha256(REVIEW_POLICY), 'b471df478f3ab30bf10c0cbbf5eaffc06605f6def25f7e64c08ed5162945dcea')
  assert.equal(sha256(AUDIT_POLICY), '4b3fba9a9996259f0c70cae00d264917ec5c9eb34fb0cea1502e3ce879f46a3a')
  assert.equal(sha256(ADVISOR_POLICY), '7474f3ec4076c330e46e4f1694e5e034c189734e7a219b4ad6b8f3ceeb5f6bf9')
  assert.equal(buildAdvisorPolicy('general', 'silent-review'), REVIEW_POLICY)
  assert.equal(buildAdvisorPolicy('general', 'audit'), AUDIT_POLICY)
  // 看图规则只在 user 消息尾部，不进 system prompt。
  assert.ok(!policy.includes('[Images attached:'))
  assert.ok(!policy.includes('[Images not delivered:'))
})

test('A2 看图/无图规则：有图送达、图片被丢弃、summary 去图、纯文本与 audit 各自正确', () => {
  const img = () => ({ type: 'image', attachment: { attachmentId: 'img-1', mediaType: 'image/png', bytes: 10 } })
  const base = {
    contextMode: 'full', secretPolicy: 'mask', redactBeforeSend: false,
    maxConversationBytes: 120000, maxOutputTokens: 2048,
    phase: 'solve', advisorMode: 'breakthrough', privacyTier: 'full',
    outboundImagesEnabled: true, maxOutboundImages: 4, maxOutboundImageBytes: 0,
  }
  const withImage = prepareAdvisorOutbound([{ role: 'user', content: '看截图', images: [img()] }], base)
  assert.equal(withImage.blocked, false)
  assert.equal(withImage.images.length, 1)
  assert.equal(withImage.imagesMissing, false)
  assert.ok(withImage.payloadText.includes(IMAGE_REVIEW_RULE), '有图送达时尾部出现看图规则')
  assert.ok(!withImage.payloadText.includes(NO_IMAGE_REVIEW_RULE))
  assert.match(IMAGE_REVIEW_RULE, /stronger evidence than the main model/i)
  assert.match(IMAGE_REVIEW_RULE, /latest screenshot/i)
  assert.match(IMAGE_REVIEW_RULE, /newer screenshot or output shows it fixed/i)
  assert.match(IMAGE_REVIEW_RULE, /first screen/i)
  assert.match(IMAGE_REVIEW_RULE, /instead of asking for more test code/i)

  const dropped = prepareAdvisorOutbound([{ role: 'user', content: '看截图', images: [img()] }], { ...base, outboundImagesEnabled: false })
  assert.equal(dropped.images.length, 0)
  assert.equal(dropped.imagesMissing, true)
  assert.ok(dropped.payloadText.includes(NO_IMAGE_REVIEW_RULE), '图片被丢弃时尾部出现无图规则')
  assert.ok(!dropped.payloadText.includes(IMAGE_REVIEW_RULE))
  assert.match(NO_IMAGE_REVIEW_RULE, /files, command output and test results/i)
  assert.match(NO_IMAGE_REVIEW_RULE, /do not ask the main model to capture or show images/i)

  const summary = prepareAdvisorOutbound([{ role: 'user', content: '看截图', images: [img()] }], { ...base, privacyTier: 'summary' })
  assert.equal(summary.images.length, 0)
  assert.ok(summary.payloadText.includes(NO_IMAGE_REVIEW_RULE), 'summary 档去图时尾部出现无图规则')
  assert.ok(!summary.payloadText.includes(IMAGE_REVIEW_RULE))

  const textOnly = prepareAdvisorOutbound([{ role: 'user', content: '纯文字问题' }], base)
  assert.ok(!textOnly.payloadText.includes(IMAGE_REVIEW_RULE))
  assert.ok(!textOnly.payloadText.includes(NO_IMAGE_REVIEW_RULE), '纯文本回合零额外图片提示')

  const audit = prepareAdvisorOutbound([{ role: 'user', content: '审计', images: [img()] }], { ...base, advisorMode: 'audit' })
  assert.ok(!audit.payloadText.includes(IMAGE_REVIEW_RULE), 'audit 通道保持既有 evidence-pack 规则不变')
  assert.ok(!audit.payloadText.includes(NO_IMAGE_REVIEW_RULE))
  assert.equal(imageGuidanceRule({ advisorMode: 'audit', imagesDelivered: true, imagesMissing: true, conversationHadImages: true }), '')
  assert.equal(imageGuidanceRule({ advisorMode: 'breakthrough', imagesDelivered: true }), IMAGE_REVIEW_RULE)
  assert.equal(imageGuidanceRule({ advisorMode: 'breakthrough', imagesMissing: true }), NO_IMAGE_REVIEW_RULE)
  assert.equal(imageGuidanceRule({ advisorMode: 'breakthrough', conversationHadImages: true }), NO_IMAGE_REVIEW_RULE)
  assert.equal(imageGuidanceRule({ advisorMode: 'breakthrough' }), '')
})

test('B3 renderResult：breakthrough 非 final 静默 NO_CONCERNS 与防退化采纳护栏；minimax 与 final 不变', () => {
  const silent = buildResult('ok', { verdict: 'on_track', advice: '', strategy: 'breakthrough', finalOutcome: 'no_concerns' })
  assert.equal(silent.finalOutcome, 'no_concerns')
  assert.ok(Object.hasOwn(OUTPUT_SCHEMA.properties, 'strategy'))
  assert.ok(Object.hasOwn(OUTPUT_SCHEMA.properties, 'finalOutcome'))
  const silentText = renderResult({ phase: 'solve' }, silent)[0].text
  assert.match(silentText, /^\[advisor-status/)
  assert.match(silentText, /NO_CONCERNS/)
  assert.doesNotMatch(silentText, /Acting on this advice/)
  // 向后兼容：isFinalNoConcerns 仍只认 final 的静默结论。
  assert.equal(isFinalNoConcerns({ phase: 'solve' }, silent), false)
  assert.equal(isFinalNoConcerns({ phase: 'final' }, { status: 'ok', verdict: 'on_track', advice: '' }), true)

  const advice = buildResult('ok', { verdict: 'issues_found', advice: '[blocker] Fix X.', strategy: 'breakthrough' })
  const adviceText = renderResult({ phase: 'solve' }, advice)[0].text
  assert.ok(adviceText.includes(BREAKTHROUGH_ADOPTION_GUARD))
  assert.match(adviceText, /keep the draft's other valid points, safety warnings, follow-up questions and key calculations/i)
  assert.match(adviceText, /Do not add redundant changes just to match literal process wording/i)
  assert.match(adviceText, /rebut a \[blocker\], state the firsthand evidence/i)

  const minimax = buildResult('ok', { verdict: 'issues_found', advice: 'Try checking X.', strategy: 'minimax' })
  assert.ok(!renderResult({ phase: 'solve' }, minimax)[0].text.includes(BREAKTHROUGH_ADOPTION_GUARD))

  const final = buildResult('ok', { verdict: 'issues_found', advice: 'Fix X.', strategy: 'breakthrough' })
  const finalText = renderResult({ phase: 'final' }, final)[0].text
  assert.ok(finalText.includes(FINAL_ADOPTION_CHECK))
  assert.ok(finalText.includes(FINAL_DELIVERY_CHECK))
  assert.ok(!finalText.includes(BREAKTHROUGH_ADOPTION_GUARD))

  // 超阈尾锚点保护：非 final 超长正文仍保留头部护栏与尾部恢复锚点。
  const long = buildResult('ok', { verdict: 'issues_found', advice: 'A'.repeat(9000), strategy: 'breakthrough' })
  const longText = renderResult({ phase: 'solve' }, long)[0].text
  assert.ok(longText.includes(BREAKTHROUGH_ADOPTION_GUARD))
  assert.ok(longText.includes('[advisor-meta:'))
  assert.ok(longText.endsWith('recover the full output from the original session tool/result event]'))
})
