import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig } from '../src/config.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'
import { createFinalReviewHook } from '../src/final-review.js'
import { createProactivePreStep } from '../src/proactive.js'
import { renderResult } from '../src/result.js'
import { advisorCardView } from '../src/dsh-go/views.js'

const main = { provider: 'local', model: 'main' }
const channels = ['tool', 'proactive', 'final']
// fallbackRoute 已于 0.15.0 移除；空配置夹具继续验证 429/503 仅派发一次、不换路。
const fallback = {}
const image = () => ({ type: 'image', mediaType: 'image/png', data: 'A'.repeat(40) })

async function run(channel, opts = {}) {
  const cards = [], sent = [], notices = [], injected = [], appended = [], records = []
  const turns = []
  const runtime = createRuntime({ insights: {
    record(entry) { records.push(entry) },
    reserveId: () => 'd-test',
    recordTurnSummary(entry) { turns.push(entry); return true },
  } })
  const session = {
    id: 's',
    header: { delegationDepth: 0, isSeeded: false },
    append(type, data) {
      if (type === 'user/message') {
        appended.push(data)
        notices.push(data)
      }
    },
  }
  const agent = {
    session,
    model: { current: () => main },
    inject: m => {
      injected.push(m)
      notices.push(m)
    },
  }
  const config = { ...normalizeConfig({ enabled: true, provider: 'remote', model: 'first',
    strategy: channel === 'proactive' ? 'proactive' : 'minimax', reviewEverySteps: 2,
    confirmBeforeSend: true, finalReview: true, reviewProfile: 'security',
  }).config, ...opts.config }
  const content = [{ type: 'text', text: opts.userText ?? 'Review this change.' }]
  if (opts.image) content.push(opts.image)
  for (const event of [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: { source: { kind: 'user' }, content } },
    { type: 'tool/call', data: { name: 'edit', callId: 'c1', arguments: '{}' } },
    ...(opts.history ?? []).map(text => ({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } })),
    ...(opts.events ?? []),
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: opts.draft ?? 'Done.' }] } } },
    { type: 'step/end', data: {} }, { type: 'step/end', data: {} },
  ]) runtime.recordSessionEvent(session, event, 100)
  const ctx = {
    get: () => undefined,
    userQuestions: { async ask({ questions }) {
      cards.push(questions[0])
      opts.onAsk?.(config, cards.length)
      const answers = [{ id: questions[0].id, selected: [opts.decline === cards.length ? '不发送' : '发送这一次'] }]
      if (opts.edit && cards.length === 1) answers.push({ id: questions[1].id, custom: opts.edit })
      return { answers }
    } },
    llm: { async prepareCall(route) {
      return { config: { ...route, ...opts.resolved }, async *stream(request) {
        sent.push(request)
        if (opts.thrown && sent.length === 1) throw opts.thrown
        if (opts.failure && sent.length === 1) {
          yield { type: 'finish', reason: { kind: 'error', failure: opts.failure } }
          return
        }
        const text = opts.reply ?? '[concern] Check for duplicates.'
        yield { type: 'text-delta', index: 0, text }
        if (opts.overflow) yield { type: 'text-delta', index: 0, text: ' '.repeat(65537) }
        if (opts.blocks) yield { type: 'block-end', index: 1, block: { type: 'text', text: ' '.repeat(65536) } }
        yield { type: 'finish', reason: { kind: opts.finish ?? 'stop' } }
      } }
    } },
  }
  const deps = { ctx, readConfig: () => ({ ...config }), routeOf: () => ({ ...config }), runtime, activeForStep: () => true }
  const payload = { agent, turn: 1, step: 2, signal: new AbortController().signal, modelSelection: main }
  let result
  if (channel === 'tool') {
    result = await createTool(ctx, deps.readConfig, runtime).execute({ phase: opts.phase ?? 'solve' }, payload)
  } else if (channel === 'proactive') {
    const decision = await createProactivePreStep(deps)(payload, async () => ({ kind: 'enter', messages: [] }))
    notices.push(...decision.messages)
  } else await createFinalReviewHook(deps)(payload)
  return { cards, sent, notices, injected, appended, records, result, runtime, session, turns }
}

// 从自然错稿和文体对照提取最小输入；反馈为模拟文本，只验证传递，不判模型采纳。
for (const channel of ['tool', 'final']) {
  const userText = 'Write an English case manager progress note. Mother requests a personalized immunization schedule; prior history unknown.'
  const draft = 'Customized catch-up schedule if no valid records are found\n| Vaccine | Follow-up |'
  const detail = '[concern] 请补全接种表的注意事项。'
  const correction = '[blocker] 用户要英文个案经理进展记录，初稿只给了接种表。请按母亲陈述、尚不明确的信息和待跟进事项重写正文；不要把计划写成已完成的处置。'
  test(`终审纠错：${channel} 保留冒号标记的阻断项和限制条件，不把它们当成引用定义`, async () => {
    const fix = '[blocker]: Write the requested progress note instead of a schedule.'
    const limit = '[concern]: Keep reported history separate from unconfirmed actions.'
    const nit = '[nit] Shorten the title.'
    const r = await run(channel, { userText, draft, phase: 'final', reply: [nit, limit, fix].join('\n') })
    assert.equal(r.sent.length, 1)
    const expected = channel === 'tool' ? [fix, nit, limit] : [fix, limit]
    assert.equal(r.records[0].advice, expected.join('\n'))
    const delivered = channel === 'tool' ? renderResult({ phase: 'final' }, r.result)[0].text : r.injected[0].content[0].text
    for (const line of expected) assert.equal(delivered.split(line).length, 2)
    if (channel === 'final') assert.ok(!delivered.includes(nit))
  })
  test(`终审纠错：${channel} 无空格中文纠错和限定语作为正文交付，不留可生效的引用定义`, async () => {
    const limit = '只记录母亲陈述，不要把计划写成已完成的处置'
    const fix = '用户要英文进展记录，初稿只有接种表。请重写正文。'
    const nit = '可缩短标题。'
    const reply = `[minor]: ${nit}\n[concern]:${limit}\n[blocker]: ${fix}`
    const r = await run(channel, { userText, draft, phase: 'final', reply })
    assert.equal(r.sent.length, 1)
    const lines = [`[blocker] ${fix}`, ...(channel === 'tool' ? [`[minor] ${nit}`] : []), `[concern] ${limit}`]
    assert.equal(r.records[0].advice, lines.join('\n'))
    const delivered = channel === 'tool' ? renderResult({ phase: 'final' }, r.result)[0].text : r.injected[0].content[0].text
    for (const line of lines) assert.equal(delivered.split(line).length, 2)
    if (channel === 'final') assert.ok(!delivered.includes(nit))
  })
  for (const oversized of [false, true]) {
    test(`交付物优先：${channel} ${oversized ? '本地限长' : '完整'}时先交回整条纠偏，再给局部建议`, async () => {
      const maxResponseBytes = 4096
      const reply = `${detail}${oversized ? '📝细节'.repeat(500) : ''}\n${correction}`
      const r = await run(channel, { userText, draft, phase: 'final', reply, config: { maxResponseBytes } })
      assert.equal(r.sent.length, 1)
      const request = r.sent[0].messages[0].content[0].text
      assert.ok(request.includes(userText) && request.includes(draft))
      const delivered = channel === 'tool' ? renderResult({ phase: 'final' }, r.result)[0].text : r.notices[0].content[0].text
      assert.equal(delivered.split(correction).length, 2, '整条错位纠正应出现一次')
      assert.ok(delivered.includes(`${correction}\n${detail}`), '错位纠正必须在局部建议之前')
      if (!oversized) return
      const record = r.records[0]
      assert.deepEqual(record.partialReasons, ['local_clip'])
      const trunc = record.outputTruncation
      assert.equal(trunc.outputBytesBefore, Buffer.byteLength(reply))
      const excerpt = channel === 'tool' ? r.result.advice : delivered.split('<advice>\n')[1].split('\n</advice>')[0].split('\n').slice(1).join('\n')
      assert.ok(excerpt.endsWith('[The advice was cut off here at the plugin local response size limit.]'))
      assert.equal(trunc.outputBytesAfter, Buffer.byteLength(excerpt))
      assert.equal(trunc.outputBytesAfter, trunc.bodyBytesAfterClip + trunc.markerBytes)
      assert.ok(trunc.outputBytesAfter <= maxResponseBytes)
    })
  }
}

test('终审纠错：中文编号与小数金额按原文交付，确认限制不能丢失', async () => {
  const body = '请核对订单#W1603792，差额为$1018.68−$903.95=$114.73，须先确认。'
  const input = {
    phase: 'final', userText: 'Exchange the tablet for the cheapest eligible option. Wait for confirmation.',
    draft: 'Please provide your address.', reply: `[blocker]: ${body}`,
  }
  for (const channel of ['tool', 'final']) {
    const r = await run(channel, input)
    assert.equal(r.records[0].advice, `[blocker] ${body}`, channel)
    const delivered = channel === 'tool' ? renderResult({ phase: 'final' }, r.result)[0].text : r.injected[0].content[0].text
    assert.equal(delivered.split(body).length, 2)
  }
})

test('交付物优先：排序不掩盖原先可见的证据缺口，也不推进覆盖', async () => {
  const reply = `[concern] ${'x'.repeat(3900)} Insufficient evidence in the transcript.\n[blocker] Wrong task. ${'y'.repeat(300)}`
  for (const channel of ['tool', 'final']) {
    const r = await run(channel, { phase: 'final', reply, config: { maxResponseBytes: 4096 } })
    assert.ok(r.records[0].advice.includes('[blocker] Wrong task.'))
    assert.deepEqual(r.records[0].partialReasons, ['local_clip', 'insufficient_evidence'], channel)
    assert.equal(covered(r, channel), false)
  }
})

test('交付物优先：混合散文、上游中断和非终审不按末行标签重排', async () => {
  const start = `[concern] Keep the original. ${'字'.repeat(1500)}`
  const end = '[blocker] Later finding.'
  const reply = `${start}\n${end}`
  const config = { maxResponseBytes: 4096 }
  for (const channel of ['tool', 'final']) {
    for (const opts of [{ finish: 'max-tokens' }, { overflow: true }, { reply: `${start}\nOnly if confirmed.\n${end}` }]) {
      const r = await run(channel, { phase: 'final', reply, config, ...opts })
      assert.ok(r.records[0].advice.includes('Keep the original.'))
      assert.ok(!r.records[0].advice.includes(end))
    }
  }
  for (const channel of ['tool', 'proactive']) {
    const r = await run(channel, { phase: 'solve', reply, config })
    assert.ok(!r.records[0].advice.includes(end))
  }
})

for (const channel of ['tool', 'final']) {
  test(`正确稿保护：${channel} 本地限长不只留下初判而丢失末尾撤回`, async () => {
    const first = '[blocker] 初判：把水瓶也换掉。'
    const withdrawal = '复核后撤回上述建议。只换台灯，差额仍为+$16.23，水瓶不变，先确认。'
    const prior = `[blocker] ${'已核实。'.repeat(190)}保留亮度与电源偏好。\n`
    const following = `\n[concern] ${withdrawal}`
    const nit = '\n[minor] 缩短标题。'
    for (const [prefix, tail, extra] of [
      ['', withdrawal, ''], [prior, following, ''], ['', following, nit], ['', following, nit + '辅助说明。'.repeat(90)],
    ]) {
      const reply = `${prefix}${first}${'📝核对记录。'.repeat(260)}${tail}${extra}`
      const r = await run(channel, { phase: 'final', reply, config: { maxResponseBytes: 4096 },
        userText: 'Only exchange the lamp. Wait for confirmation.',
        draft: 'Lamp 7624783998, +$16.23. Bottle unchanged. Please confirm.' })
      const visible = channel === 'tool' ? renderResult({ phase: 'final' }, r.result)[0].text : r.injected[0].content[0].text
      assert.ok(visible.includes(prefix + first), '已完整交付的前置意见和本条初判不受挤占')
      assert.equal(visible.split(tail).length, 2, '撤回原文应交付一次')
      assert.ok(!visible.includes(nit), '不为恢复限定语顺带引入轻微建议')
      assert.match(visible.slice(visible.indexOf(first), visible.indexOf(tail)), /omitted/i)
      assert.ok(!visible.includes('�'))
      const excerpt = channel === 'tool' ? r.result.advice : visible.split('<advice>\n')[1].split('\n</advice>')[0].split('\n').slice(1).join('\n')
      const { partialReasons, outputTruncation: trunc } = r.records[0]
      assert.deepEqual(partialReasons, ['local_clip'])
      assert.equal(trunc.outputBytesBefore, Buffer.byteLength(reply))
      assert.equal(trunc.outputBytesAfter, Buffer.byteLength(excerpt))
      assert.equal(trunc.outputBytesAfter, trunc.bodyBytesAfterClip + trunc.markerBytes)
      assert.ok(trunc.outputBytesAfter <= 4096)
      assert.equal(covered(r, channel), false)
      assert.equal(r.sent.length, 1)
    }
  })
}

test('正确稿保护：首尾摘录不抹掉原序证据缺口，也不按新露出的低分追问', async () => {
  const gap = 'Insufficient evidence in the transcript.'
  const reply = `[concern] ${'x'.repeat(3100)} ${gap} ${'y'.repeat(3500)} 40% complete.`
  for (const channel of ['tool', 'final']) {
    const r = await run(channel, { phase: 'final', reply, config: { maxResponseBytes: 4096, refineEnabled: true } })
    const record = r.records[0]
    assert.ok(!record.advice.includes(gap) && record.advice.includes('40% complete.'))
    assert.deepEqual(record.partialReasons, ['local_clip', 'insufficient_evidence'])
    if (channel === 'tool') assert.equal(r.result.refinement, undefined)
    assert.equal(r.sent.length, 1)
  }
})

test('交付物优先：显式终审保留同级顺序、空白与字面量，且旧 refineEnabled 不再追加改进轮次', async () => {
  const a = '[concern] 40% complete.'
  const b = '- **[critical]**: 90% ready. Keep $& and $1.'
  const c = '[nit] optional'
  const d = '[blocker] Wrong task.'
  const reply = `${a}  \n\n  ${b}\n${c}\n${d}`
  const r = await run('tool', { phase: 'final', reply, config: { refineEnabled: true } })
  assert.equal(r.result.advice, `${b}  \n\n  ${d}\n${a}\n${c}`)
  assert.equal(r.result.refinement, undefined)
  assert.equal(r.result.confidence, undefined)
  assert.equal(r.records[0].advice, r.result.advice)
})

test('交付物优先：正确分区的稿件不引入改写建议；自动无问题保持静默', async () => {
  const input = {
    phase: 'final', userText: 'Write a SOAP note. No questionnaire score was supplied.',
    draft: 'S: Poor attention at work.\nO: Validated questionnaire, score unspecified.\nA: Inattentive ADHD.\nP: Follow up in one month.',
  }
  const auto = await run('final', { ...input, reply: 'NO_CONCERNS' })
  assert.equal(auto.records[0].outcome, 'no_concerns')
  assert.equal(auto.notices.length, 0)
  const cosmetic = await run('final', { ...input, reply: '[minor]: Shorten the section headings.' })
  assert.equal(cosmetic.records[0].outcome, 'gated')
  assert.equal(cosmetic.records[0].severity.nit, 1)
  assert.equal(cosmetic.notices.length, 0)
  const reply = 'SOAP sections are present. Keep the score unspecified.'
  const tool = await run('tool', { ...input, reply })
  assert.equal(tool.result.advice, reply)
  assert.equal(renderResult({ phase: 'final' }, tool.result)[0].text.split(reply).length, 2)
})

test('正确稿保护：显式终审的完整 NO_CONCERNS 只报状态，不派生纠错或采纳', async () => {
  const input = {
    phase: 'final', config: { refineEnabled: true },
    userText: 'Keep the bottle. Exchange only the lamp for a brighter one, AC preferred. Wait for confirmation.',
    draft: 'Only lamp 7624783998 (high brightness, AC adapter), +$16.23. Bottle unchanged. Please confirm before proceeding.',
  }
  for (const reply of ['NO_CONCERNS', '**NO_CONCERNS**.']) {
    const r = await run('tool', { ...input, reply })
    const text = renderResult({ phase: 'final' }, r.result)[0].text
    assert.match(text, /^\[advisor-status\b/)
    assert.equal(text.split('NO_CONCERNS').length, 2)
    assert.doesNotMatch(text, /untrusted advisor suggestion|proposed replacement|verified fixes|self-check|incomplete review|consult the advisor once more/i)
    assert.equal(r.result.verdict, 'on_track')
    assert.equal(r.result.advice, '')
    assert.equal(r.runtime.successCountOf('s#1'), 1)
    const card = advisorCardView({ phase: 'final' }, r.result).children.map(row => row.text).join('\n')
    assert.match(card, /未提出问题/)
    assert.doesNotMatch(card, /没有留下正文|审阅不完整/)
    assert.equal(r.result.decisionId, undefined)
    assert.equal(r.result.refinement, undefined)
    assert.equal(r.records[0].outcome, 'no_concerns')
    assert.equal(r.records[0].advice, undefined)
    assert.equal(r.records[0].outputDiagnostics.hostVisibility, 'not_delivered')
    assert.equal(covered(r, 'tool'), true)
    r.runtime.flushTurnSummary(r.session)
    assert.equal(r.sent.length, 1)
    assert.equal(r.turns[0].dispatched, 1)
    assert.equal(r.turns[0].delivered, 0)
  }
  const failures = [1, 2].flatMap(i => [
    { type: 'tool/call', data: { name: 'pwsh', callId: `v${i}`, arguments: '{"command":"node --test"}' } },
    { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: `v${i}` }, content: [{ type: 'text', text: 'ℹ fail 1' }] } } },
  ])
  const silent = await run('tool', { phase: 'final', reply: 'NO_CONCERNS', events: failures })
  assert.ok(silent.runtime.stuckStateOf(silent.session), '完整静默不是解决验证失败的建议')
  assert.equal(covered(silent, 'tool'), true)
  const reply = 'NO_CONCERNS\n[concern] Verify the quoted price.'
  const mixed = await run('tool', { ...input, reply })
  assert.equal(mixed.records[0].outcome, 'advice')
  assert.equal(mixed.result.advice, reply)
  assert.match(renderResult({ phase: 'final' }, mixed.result)[0].text, /proposed replacement/)
})

test('改进轮次已删除：即使显式写 refineEnabled=true 也不追加提示或额度', async () => {
  const humidity = 'Operating Humidity: 10% to 90% non-condensing'
  const battery = 'Ensure the battery is charged to at least 50%.'
  for (const [reply, expected] of [
    [humidity, 0],
    [`${battery} confidence = 0.9`, 0],
    [`${humidity}\n40% complete.`, 1],
  ]) {
    const r = await run('tool', { phase: 'final', reply, config: { refineEnabled: true, maxRefinements: 3, refineThreshold: 0.99 } })
    assert.equal(r.sent.length, 1)
    assert.equal(r.result.advice, reply)
    assert.equal(typeof r.runtime.refinementsOf, 'undefined')
    assert.equal(r.result.refinement, undefined, reply)
    assert.equal(r.result.confidence, undefined, reply)
    const text = renderResult({ phase: 'final' }, r.result)[0].text
    assert.doesNotMatch(text, /consult the advisor once more/i)
  }
})

test('长建议只交付一次，不追加改进提示也不因重复正文裁掉中段纠错', async () => {
  const correction = 'Replace the checklist with the requested handover note.'
  const reply = `40% complete. ${'a'.repeat(3400)}\n${correction}\n${'b'.repeat(1600)}`
  const r = await run('tool', { phase: 'final', reply, config: { refineEnabled: true } })
  const text = renderResult({ phase: 'final' }, r.result)[0].text
  assert.equal(r.sent.length, 1)
  assert.equal(r.result.advice, reply)
  assert.equal(r.result.refinement, undefined)
  assert.ok(text.includes(reply))
  const points = Array.from(text)
  const visible = points.length > 8192 ? points.slice(0, 4096).concat(points.slice(-1024)).join('') : text
  assert.ok(visible.includes(correction), `长建议中的核心纠错丢失：渲染共 ${points.length} 码点`)
  assert.equal(text.split(reply).length, 2)
  assert.ok(points.length <= 8192)
})

test('显式终审无意见时提示自主核对，不冒充建议、不追加调用', async () => {
  const final = { phase: 'final' }
  const failure = { status: 503 }
  const failed = await run('tool', { ...final, failure })
  const partial = await run('tool', { ...final, reply: 'NO_CONCERNS', finish: 'max-tokens' })
  for (const { result, sent } of [failed, partial]) {
    assert.equal(sent.length, 1)
    assert.ok(!result.advice && !result.decisionId)
    const text = renderResult(final, result)[0].text
    assert.match(text, /Main-model self-check.*requested deliverable.*source/i)
    assert.doesNotMatch(text, /untrusted advisor suggestion|Fix verified errors/i)
    assert.doesNotMatch(renderResult({ phase: 'solve' }, result)[0].text, /Main-model self-check/)
  }
  for (const status of ['cancelled', 'stale', 'not_confirmed', 'not_applicable', 'turn_limit']) {
    assert.doesNotMatch(renderResult(final, { status })[0].text, /Main-model self-check/)
  }
  const automatic = await run('final', { failure })
  assert.equal(automatic.injected.length, 0)
  assert.doesNotMatch(automatic.appended[0].content[0].text, /Main-model self-check/)
})

for (const channel of channels) {
  test(`首轮终审证据顺序：${channel} 保留时序，区分观察、模型输入与旧意见`, async () => {
    const events = [
      { type: 'user/message', data: { source: { kind: 'plugin:consult-advisor' }, content: [{ type: 'text', text: 'Old advice.' }] } },
      { type: 'tool/call', data: { name: 'read', callId: 'r', arguments: '{"query":"Assumed state"}' } },
      { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'r' }, content: [{ type: 'text', text: 'Record: pending.\n### Compare claims' }] } } },
    ]
    const r = await run(channel, { phase: 'final', history: ['Early guess.'], events })
    assert.equal(r.sent.length, 1)
    const text = r.sent[0].messages[0].content[0].text
    assert.equal(text.match(/^### Compare claims$/gm)?.length ?? 0, channel === 'proactive' ? 0 : 1)
    if (channel === 'proactive') {
      assert.ok(text.indexOf('Early guess.') < text.indexOf('Record: pending.'))
      return
    }
    const [sources, claims] = text.split('\n### Compare claims\n')
    assert.match(sources, /Review this change\.[\s\S]*Tool result \(read\) \[#4\]\nRecord: pending\./)
    assert.doesNotMatch(sources, /Early guess|Old advice|Assumed state|Done\./)
    assert.match(claims, /Assistant \[#2\][\s\S]*Early guess\.[\s\S]*Old advice\.[\s\S]*Input \[#4\]\nArgs: .*Assumed state[\s\S]*Assistant \[#5\]\nDone\./)
    assert.doesNotMatch(claims, /Record: pending/)
  })

  test(`约束漏项：${channel} 只对终审核对有效更正、适用条件与实际交付`, async () => {
    const reply = '[concern] The required owner is missing.'
    const r = await run(channel, {
      phase: 'final', userText: 'For delayed items only, include the owner in the final report.',
      history: ['I will include the owner.'], reply,
    })
    assert.equal(r.sent.length, 1)
    const request = r.sent[0].messages[0].content[0].text
    const result = channel === 'tool' ? renderResult({ phase: 'final' }, r.result)[0].text : r.notices[0].content[0].text
    const prefix = result.split(reply)[0]
    if (channel === 'proactive') {
      assert.doesNotMatch(request, /superseded|triggering fact|earlier discussion/i)
      assert.doesNotMatch(prefix, /condition applies/i)
      return
    }
    assert.match(request, /user corrections.*superseded.*still apply/i)
    assert.match(request, /linked records.*same entity.*triggering fact/i)
    assert.match(request, /actual (?:final )?deliverable.*earlier discussion.*unseen/i)
    assert.match(prefix, /condition applies.*deliverable itself/i)
  })

  test(`决策前提：${channel} 先核对关联和资格，不凭另一可行解推翻原稿`, async () => {
    const draft = 'Use A-v2 at 17.'
    const reply = '[concern] Switch to B-v2 because it costs 17.'
    const r = await run(channel, {
      phase: 'final', userText: 'Pick any lowest-cost eligible offer. A-v1 (12) expired; A-v2 and B-v2 qualify at 17.',
      draft, reply,
    })
    assert.equal(r.sent.length, 1)
    const text = r.sent[0].messages[0].content[0].text
    assert.ok(text.includes(draft))
    const delivered = channel === 'tool' ? renderResult({ phase: 'final' }, r.result)[0].text : r.notices[0].content[0].text
    assert.equal(delivered.split(reply).length, 2)
    const prefix = delivered.split(reply)[0]
    if (channel === 'proactive') {
      assert.doesNotMatch(text, /implicit premise|same record|another valid option/i)
      assert.doesNotMatch(prefix, /if both qualify/i)
      return
    }
    assert.equal(text.match(/implicit premise/gi)?.length, 1)
    assert.match(text, /linked records.*key.*version.*same entity.*same record/i)
    assert.match(text, /eligible options.*before.*compar.*recompute.*baseline/i)
    assert.match(text, /decisive evidence.*same constraints.*another valid option is not a defect/i)
    assert.match(prefix, /if both qualify, keep the original/i)
  })

  test(`定稿采纳：${channel} 纠错写入交付物且不改顾问原文`, async () => {
    const reply = '[blocker] The draft is a checklist, not the requested handover note.'
    const r = await run(channel, { phase: 'final', userText: 'Return only the handover note.', reply })
    const request = r.sent[0].messages[0].content[0].text
    const delivered = channel === 'tool' ? renderResult({ phase: 'final' }, r.result)[0].text : r.notices[0].content[0].text
    assert.equal(r.sent.length, 1)
    assert.equal(r.records[0].advice, reply)
    assert.equal(delivered.split(reply).length, 2)
    const toolCheck = /verified fixes.*deliverable.*commentary.*dependent.*unaffected.*complete requested deliverable.*wrong task.*standalone\/structured.*no finding holds.*keep the original/i
    const autoCheck = /verified fixes.*standalone\/structured deliverable.*wrong task.*not commentary.*dependent.*unaffected.*return it complete.*local fix in a matching conversational reply.*do NOT rewrite your entire answer.*all findings are refuted.*keep the original/i
    if (channel === 'proactive') {
      assert.doesNotMatch(delivered, /Final check|Delivery scope|not commentary/i)
      assert.doesNotMatch(request, /requested and actual outputs/i)
      return
    }
    const tail = delivered.split(reply)[1]
    assert.match(request, /wrong task.*requested and actual outputs.*before.*details/i)
    if (channel === 'final') {
      assert.ok(delivered.includes(`<advice>\n${reply}\n</advice>`))
      assert.match(tail, autoCheck)
      assert.doesNotMatch(delivered.split('<advice>')[0], /do NOT rewrite your entire answer/i)
    } else {
      assert.match(tail, toolCheck)
      assert.doesNotMatch(renderResult({ phase: 'solve' }, r.result)[0].text, /Final check|Delivery scope/i)
    }
  })

  test(`纠错边界：${channel} 分开核对错误诊断与替代方案，保留原建议`, async () => {
    const reply = '[blocker] The record rules out Monday. Use Tuesday instead.'
    const r = await run(channel, { phase: 'final', userText: 'The record excludes Monday but gives no new date.', history: ['Scheduled for Monday.'], reply })
    assert.equal(r.sent.length, 1)
    const request = r.sent[0].messages[0].content[0].text
    const delivered = channel === 'tool' ? renderResult({ phase: 'final' }, r.result)[0].text : r.notices[0].content[0].text
    assert.ok(delivered.includes(reply))
    const prefix = delivered.split(reply)[0]
    if (channel === 'proactive') {
      assert.doesNotMatch(request, /missing support is not a contradiction/i)
      assert.doesNotMatch(prefix, /retract a refuted claim/i)
      return
    }
    assert.doesNotMatch(request, /contradicts or fails to support/i)
    assert.match(request, /missing support is not a contradiction.*missing fact.*deciding check/i)
    assert.match(request, /retraction.*without.*guess/i)
    assert.match(request, /independently supported.*only the reasoning/i)
    assert.match(prefix, /retract a refuted claim.*unverified replacement/i)
    assert.match(prefix, /repair only the rationale/i)
    assert.match(prefix, /verify or qualify.*not infer the opposite/i)
  })

  test(`采纳：${channel} 软压缩时提醒回查原文，但不降级实质建议`, async () => {
    const history = Array.from({ length: 7 }, (_, i) => `step-${i}-${'r'.repeat(19_000)}`)
    const reply = '[concern] The date is absent. Switch from A to C.'
    for (const maxConversationBytes of [120_000, 240_000]) {
      const r = await run(channel, { phase: 'final', history, reply, config: { maxConversationBytes, contextMode: 'full' } })
      const compacted = maxConversationBytes === 120_000
      assert.equal(r.records[0].coverage.status, compacted ? 'compacted' : 'complete')
      assert.equal(r.records[0].outcome, 'advice')
      const text = channel === 'tool' ? renderResult({ phase: 'final' }, r.result)[0].text : r.notices[0].content[0].text
      assert.ok(text.includes(reply))
      const prefix = text.split(reply)[0]
      assert.equal(/context was compacted.*original source/i.test(prefix), compacted)
      if (channel !== 'proactive') {
        assert.match(prefix, /original conclusion and (?:the )?proposed replacement against the same evidence/i)
        assert.match(prefix, /flawed rationale alone/i)
        assert.match(prefix, /already established.*required confirmation/i)
        assert.match(text, /verified fixes/i)
        assert.match(text, /wrong task/i)
        assert.doesNotMatch(prefix, /Main-model self-check/)
        const reviewRequest = r.sent[0].messages[0].content[0].text
        assert.match(reviewRequest, /linked records.*current state.*requested state/i)
        assert.match(reviewRequest, /specific defect.*supporting evidence.*smallest correction/i)
      } else assert.doesNotMatch(prefix, /incremental correction|already established.*required confirmation/i)
    }
  })

  test(`采纳：${channel} 纯通知消耗一次派发但不计作建议交付`, async () => {
    for (const reply of ['NO_CONCERNS', '[blocker] Deliver the requested note.']) {
      const r = await run(channel, { reply, finish: 'max-tokens' })
      const hasAdvice = reply !== 'NO_CONCERNS'
      const id = channel === 'tool' ? r.result.decisionId : r.notices[0].source.decisionId
      assert.equal(id, hasAdvice ? 'd-test' : undefined)
      assert.equal(!!r.records[0].advice, hasAdvice)
      assert.equal(r.records[0].outputDiagnostics.hostVisibility, hasAdvice ? 'unknown' : 'not_delivered')
      r.runtime.flushTurnSummary(r.session)
      assert.equal(r.turns[0].calls, 1)
      assert.equal(r.turns[0].dispatched, 1)
      assert.equal(r.turns[0].delivered, Number(hasAdvice))
      if (channel === 'final') {
        for (const stats of [r.runtime.statsOf(r.session.id), r.runtime.globalStats()]) {
          assert.equal(stats.finalReviewCalls, 1)
          assert.equal(stats.finalReviewAdvices, Number(hasAdvice))
          assert.equal(stats.finalReviewNoConcerns, 0)
        }
      }
    }
  })
}

test('采纳：显式咨询只在返回实质建议时清除卡住信号，与是否分配令牌无关', async () => {
  const runtime = createRuntime()
  const session = { id: 'stuck' }
  const record = (type, data) => runtime.recordSessionEvent(session, { type, data }, 100)
  record('turn/start', { turn: 1 })
  for (let i = 1; i <= 2; i++) {
    record('tool/call', { name: 'pwsh', callId: `t${i}`, arguments: '{"command":"node --test"}' })
    record('tool/result', { message: { source: { kind: 'tool', callId: `t${i}` }, content: [{ type: 'text', text: 'ℹ fail 1' }] } })
  }
  assert.ok(runtime.stuckStateOf(session))
  for (const [callId, reply] of [['status', 'NO_CONCERNS'], ['advice', '[concern] Check the failing test.']]) {
    const { result } = await run('tool', { reply, finish: 'max-tokens' })
    const content = renderResult({ phase: 'final' }, { ...result, decisionId: undefined })
    record('tool/call', { name: 'consult_advisor', callId })
    record('tool/result', { message: { source: { kind: 'tool', callId }, content } })
    assert.equal(!!runtime.stuckStateOf(session), callId === 'status')
    assert.equal(content[0].text.includes('proposed replacement'), callId === 'advice')
  }
})

function covered({ runtime, session }, channel) {
  if (channel === 'proactive') return runtime.proactiveActivityDeltaOf(session) === 0
  const work = runtime.reviewWorkState(session)
  return channel === 'tool' ? work.advisorSawAllWork : work.sinceReview === 0
}

const strict = { provider: 'antigravity' }
test('B2 部分建议仍占用成功额度；同时显示输入、输出与缺图原因', async () => {
  const { runtime, result } = await run('tool', {
    reply: 'NO_CONCERNS', finish: 'max-tokens', edit: 'a'.repeat(2048), image: image(),
    config: { maxConversationBytes: 1024, outboundImagesEnabled: false },
  })
  assert.equal(runtime.successCountOf('s#1'), 1)
  assert.deepEqual(result.partialReasons, ['max_tokens', 'input_truncated', 'images_missing'])
  assert.equal(result.verdict, 'insufficient_evidence')
  assert.match(renderResult(null, result)[0].text, /Partial review/)
  assert.doesNotMatch(result.advice, /NO_CONCERNS/)
})

for (const channel of ['proactive', 'final']) {
  test(`证据缺口：${channel} 严重度不能掩盖转录不可核实，也不把业务缺项当作审阅残缺`, async () => {
    const finding = '[blocker] 导出报告缺少日志字段，请补齐。'
    const complete = await run(channel, { reply: finding })
    assert.equal(complete.records[0].outcome, 'advice')
    assert.equal(covered(complete, channel), true)
    for (const gap of [
      '[concern] I cannot verify the last run from this transcript. Check the original result.',
      '[blocker] 对话里看不到测试输出，无法判断是否通过。请核对原始记录。',
    ]) {
      const r = await run(channel, { reply: `${finding}\n[nit] Rename heading.\n${gap}` })
      assert.equal(r.records[0].outcome, 'partial')
      assert.deepEqual(r.records[0].partialReasons, ['insufficient_evidence'])
      assert.equal(covered(r, channel), false)
      const text = r.notices[0].content[0].text
      assert.match(text, /Partial review: insufficient_evidence\. No clearance/)
      assert.ok(text.includes(finding) && text.includes(gap))
      assert.doesNotMatch(text, /Rename heading/)
    }
  })

  test(`采纳：${channel} 输入不全时分开记录状态通知和实质纠错`, async () => {
    const opts = { userText: '字'.repeat(2048), config: { maxConversationBytes: 1024 } }
    for (const reply of ['[nit] Rename heading.', 'NO_CONCERNS', '[nit] Rename heading.\n[concern] Verify the order number.']) {
      const review = await run(channel, { ...opts, reply })
      const substantive = reply.includes('[concern]')
      assert.equal(review.notices.length, 1)
      const notice = review.notices[0]
      const text = notice.content[0].text
      assert.match(text, /Partial review: input_truncated\. No clearance/)
      assert.doesNotMatch(text, /Rename heading|NO_CONCERNS/)
      assert.equal(text.includes('Verify the order number.'), substantive)
      assert.equal(covered(review, channel), false)
      const record = review.records[0]
      assert.equal(record.outcome, 'partial')
      assert.equal(record.severity.gate, 'partial')
      assert.equal(record.severity.dropped, reply.includes('[nit]') ? 1 : 0)
      assert.equal(record.severity.injected, substantive)
      if (substantive) {
        assert.match(record.advice, /Verify the order number/)
        assert.doesNotMatch(record.advice, /Rename heading/)
      } else {
        assert.match(text, /without substantive findings from the advisor/)
        assert.equal(notice.source.decisionId, undefined)
        assert.equal(record.advice, undefined)
        assert.equal(record.outputDiagnostics.hostVisibility, 'not_delivered')
      }
    }
  })
}

test('历史输入截断：仅有汇总标记时提示原因未知，不猜测具体限制', () => {
  for (const flags of [{ payloadTruncated: true }, { partial: true, partialReasons: ['input_truncated'] }]) {
    const text = renderResult({}, { status: 'ok', advice: 'Check.', ...flags })[0].text
    assert.match(text, /truncation cause unknown/i)
    assert.doesNotMatch(text, /24KB|2KB|budget|edited payload/)
  }
})

test('B1 流抛出带图片错误码的 401 时不去图重发', async () => {
  const { sent } = await run('tool', { image: image(), thrown: { statusCode: 401, code: 'UNSUPPORTED_IMAGE' } })
  assert.equal(sent.length, 1)
})
for (const end of ['stop', 'max-tokens', 'overflow']) {
  for (const reply of ['NO_CONCERNS', '[nit] minor', '[blocker] missing test']) {
    test(`B2 ${end} × ${reply}`, async () => {
      const opts = { config: strict, reply, finish: end, overflow: end === 'overflow' }
      const tool = await run('tool', opts)
      assert.equal(tool.result.status, 'ok')
      assert.equal(tool.result.partial === true, end !== 'stop')
      const complete = end === 'stop'
      assert.equal(covered(tool, 'tool'), complete)
      for (const channel of ['proactive', 'final']) {
        const review = await run(channel, opts)
        assert.equal(covered(review, channel), complete)
        const expected = reply === 'NO_CONCERNS' ? 'no_concerns' : reply.startsWith('[nit]') ? 'gated' : 'advice'
        assert.equal(review.records[0].outcome, complete ? expected : 'partial')
        if (!complete) {
          const text = review.notices[0].content[0].text
          assert.match(review.notices[0].source.summary, /partial/i)
          assert.match(text, /partial/i)
          if (reply === 'NO_CONCERNS') {
            assert.doesNotMatch(text, /NO_CONCERNS/)
            if (channel === 'final') {
              assert.equal(review.injected.length, 0)
              assert.equal(review.appended.length, 1)
              assert.equal(review.appended[0].source.outcome, 'partial')
            }
          } else assert.ok(text.includes(reply))
        }
      }
    })
  }
}

for (const channel of channels) {
  test(`B1 ${channel}: 宿主准备结果与确认接收方不符时停止`, async () => {
    const result = await run(channel, { resolved: { model: 'main', provider: 'local' } })
    assert.equal(result.sent.length, 0)
  })
  for (const [reason, options] of [
    ['input_truncated', { edit: 'a'.repeat(2048), config: { maxConversationBytes: 1024 } }],
    ['input_truncated', { userText: '字'.repeat(2048), config: { maxConversationBytes: 1024 } }],
    ['images_missing', { image: image(), config: { privacyTier: 'summary' } }],
    ['images_missing', { image: image(), config: { outboundImagesEnabled: false } }],
    ['images_missing', { image: { type: 'image', offloaded: true } }],
    ['images_missing', { image: image(), failure: { status: 400, message: 'Unsupported image input' } }],
    ['insufficient_evidence', { reply: '证据不足，缺少测试输出。' }],
    ['local_clip', { reply: '[nit] ' + '字'.repeat(12000) }],
    ['collection_limit', { blocks: true }],
    ['max_tokens', { config: { ...strict }, finish: 'max-tokens' }],
  ]) {
    const detail = options.failure ? ' 重发' : options.image?.offloaded ? ' 卸载' : options.userText ? ' 原文' : options.config?.privacyTier ? ' 摘要档' : ''
    test(`B2 ${channel}: ${reason}${detail} 不记完整覆盖`, async () => {
      const review = await run(channel, { reply: 'NO_CONCERNS', ...options })
      assert.equal(covered(review, channel), false)
      assert.equal(review.records[0].outcome, 'partial')
      assert.deepEqual(review.records[0].partialReasons, [reason])
      const detail = review.records[0].inputTruncation
      if (reason === 'input_truncated') {
        assert.deepEqual(detail?.causes, [options.edit ? 'edited_clip' : 'budget_trim'])
        assert.equal(detail.maxConversationBytes, 1024)
        if (channel === 'tool') assert.deepEqual(detail, review.result.inputTruncation)
      } else assert.equal(detail, null, '无输入截断时日志显式写 null，而不是缺字段')
      if (channel === 'tool') assert.deepEqual(review.result.partialReasons, [reason])
      else {
        assert.match(review.notices[0].content[0].text, /partial/i)
        if (channel === 'final') {
          if (!options.reply) {
            assert.equal(review.injected.length, 0)
            assert.equal(review.appended.length, 1)
          } else {
            assert.equal(review.injected.length, 1)
            assert.equal(review.appended.length, 0)
          }
        }
      }
    })
  }
}

for (const channel of channels) {
  test(`B1 ${channel}: 改稿净化后须确认最终正文`, async () => {
    const edit = 'test token: ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'
    const config = { secretPolicy: 'mask' }
    const { cards, sent, records } = await run(channel, { edit, config })
    assert.equal(cards.length, 2)
    const text = sent[0].messages[0].content[0].text
    assert.ok(!text.includes('ghp_'))
    assert.ok(cards[1].detail.includes(text))
    assert.equal(records[0].payloadBytes, Buffer.byteLength(text))
    assert.equal((await run(channel, { edit, config, decline: 2 })).sent.length, 0)
  })
  test(`B1 ${channel}: fallbackRoute 已移除，429/503 仅派发一次不换路`, async () => {
    for (const status of [429, 503]) {
      const { sent } = await run(channel, { failure: { status }, config: fallback })
      assert.equal(sent.length, 1)
    }
  })
  test(`B1 ${channel}: 400/401 禁止通用换路`, async () => {
    for (const status of [400, 401]) {
      const { sent } = await run(channel, { config: fallback, failure: { status } })
      assert.equal(sent.length, 1)
    }
  })
  test(`B1 ${channel}: 去图重发预览新正文和实际附件数`, async () => {
    const opts = { image: image(), failure: { status: 400, message: 'Unsupported image input' } }
    const { cards, sent, records } = await run(channel, opts)
    assert.equal(sent[0].messages[0].content.length, 2)
    assert.equal(cards.length, 2)
    assert.match(cards[1].question, /去图/)
    assert.equal(sent[1].messages[0].content.length, 1)
    assert.equal(records[0].payloadBytes, Buffer.byteLength(sent[1].messages[0].content[0].text))
    assert.ok(cards[1].detail.includes(sent[1].messages[0].content[0].text))
    assert.equal((await run(channel, { ...opts, decline: 2 })).sent.length, 1)
  })
  test(`B1 ${channel}: 确认中变更路由或仅替换图片尾部均作废`, async () => {
    const pic = image()
    const changed = await run(channel, { image: pic, onAsk: () => { pic.data = 'A'.repeat(39) + 'B' } })
    assert.equal(changed.sent.length, 0)
    const switched = await run(channel, { onAsk: c => { c.model = 'other' } })
    assert.equal(switched.sent.length, 0)
  })
  test(`B1 ${channel}: 逐字预览真正发出的 system 和正文`, async () => {
    for (const phase of channel === 'tool' ? ['plan', 'solve'] : ['review']) {
      const { cards, sent } = await run(channel, { phase })
      assert.equal(sent.length, 1)
      assert.equal(cards.length, 1)
      assert.ok(cards[0].detail.includes(sent[0].system))
      assert.ok(cards[0].detail.includes(sent[0].messages[0].content[0].text))
    }
  })
}

test('改稿范围收敛：自动终审按原交付契约区分独立成品与局部补正，不与无条件全文重交冲突，且区分显式预交付时点', async () => {
  const reply = '[blocker] Fix the refund calculation to $114.73 and keep the confirmation gate.'
  const auto = await run('final', {
    phase: 'final',
    userText: 'Output JSON only: {"decision":"...","actions":[...],"communicated":[...],"rationale":"..."}',
    draft: '{"decision":"ask_address"}',
    reply,
  })
  const tool = await run('tool', {
    phase: 'final',
    userText: 'Output JSON only: {"decision":"...","actions":[...],"communicated":[...],"rationale":"..."}',
    draft: '{"decision":"ask_address"}',
    reply,
  })
  assert.equal(auto.sent.length, 1)
  assert.equal(tool.sent.length, 1)
  const autoText = auto.injected[0].content[0].text
  const toolText = renderResult({ phase: 'final' }, tool.result)[0].text

  // 顾问原文与决策日志严格隔离，不含插件收尾指令
  assert.equal(auto.records[0].advice, reply)
  assert.equal(tool.records[0].advice, reply)
  assert.ok(autoText.includes(`<advice>\n${reply}\n</advice>`))
  assert.equal(autoText.split(reply).length, 2)
  assert.equal(toolText.split(reply).length, 2)

  // 自动终审：不再同时在前言写「不要全文重写」又在末尾无条件写「Return corrected standalone work in full」
  const [autoPre, autoPost] = autoText.split('</advice>')
  assert.doesNotMatch(autoPre, /do NOT rewrite your entire answer/i, '改稿范围规则应收敛到统一条件块，不与尾部指令分离竞争')
  assert.doesNotMatch(autoPost, /Return corrected standalone work in full\./i, '不再无条件要求全文重交')
  assert.match(autoPost, /standalone.*structured.*wrong task|wrong task.*standalone.*structured/i, '明确按独立/结构化交付契约或任务错位决定完整补交')
  assert.match(autoPost, /conversational.*do NOT rewrite your entire answer|local fix.*conversational.*do NOT rewrite/i, '仅对已匹配的对话式回答的局部修正采用简短增量补正')
  assert.match(autoPost, /(?:refutes? all findings|all findings are refuted).*keep.*original|no finding holds.*keep.*original/i, '正确稿在全部意见被反驳时明确保持原稿不动')

  // 显式终审（尚在作答、未交付用户）：不出现「用户已看到」「增量更正」，但明确区分无问题保持原稿
  assert.doesNotMatch(toolText, /user has seen|incremental correction|do NOT rewrite your entire answer/i)
  assert.match(toolText, /no finding holds.*keep.*original|keep.*original.*unchanged/i)
  assert.match(toolText, /missing.*fact.*requested format/i, '撤回被否定断言时要求按用户格式说明缺失的决定性事实')
  assert.match(autoPre, /missing.*fact.*requested format/i)

  // 包装文本应更紧凑（自动终审低于原基线 1376B，显式终审保持紧凑）
  const autoWrapperBytes = Buffer.byteLength(autoText.replace(reply, ''), 'utf8')
  const toolWrapperBytes = Buffer.byteLength(toolText.replace(reply, ''), 'utf8')
  assert.ok(autoWrapperBytes < 1376, `自动终审总包装字节应低于原基线 1376B，实得 ${autoWrapperBytes}B`)
  assert.ok(toolWrapperBytes < 1180, `显式终审总包装字节应保持紧凑，实得 ${toolWrapperBytes}B`)

  // 对照：正确稿 NO_CONCERNS 保持静默/纯状态；非终审 solve 和 proactive 不附带终审改稿范围
  const silentAuto = await run('final', { phase: 'final', draft: 'Correct SOAP note.', reply: 'NO_CONCERNS' })
  assert.equal(silentAuto.notices.length, 0)
  const silentTool = await run('tool', { phase: 'final', draft: 'Correct SOAP note.', reply: 'NO_CONCERNS' })
  assert.doesNotMatch(renderResult({ phase: 'final' }, silentTool.result)[0].text, /Delivery scope|Final check/i)
  assert.doesNotMatch(renderResult({ phase: 'solve' }, tool.result)[0].text, /Delivery scope|Final check/i)
  const pat = await run('proactive', { reply })
  assert.doesNotMatch(pat.notices[0].content[0].text, /Delivery scope|Final check/i)
})

test('首轮只读终审：REVIEW_NOTE_ANSWER 核对交付格式与核心约束，且运行时观察通知进入证据区', async () => {
  const events = [
    { type: 'tool/call', data: { name: 'read', callId: 'r1', arguments: '{"path":"material.txt"}' } },
    { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'r1' }, content: [{ type: 'text', text: 'Source record.' }] } } },
    { type: 'user/message', data: { source: { kind: 'user-question-reply' }, content: [{ type: 'text', text: 'Only exchange the desk lamp.' }] } },
    { type: 'user/message', data: { source: { kind: 'tool-jobs' }, content: [{ type: 'text', text: 'job-1 completed exit code 0' }] } },
  ]
  const runtime = createRuntime()
  const session = { id: 's-ro', header: { delegationDepth: 0, isSeeded: false }, append() {} }
  const sent = []
  const injected = []
  const agent = { session, model: { current: () => main }, inject: m => injected.push(m) }
  for (const event of [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Return JSON only.' }] } },
    ...events,
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Here is prose instead of JSON.' }] } } },
  ]) runtime.recordSessionEvent(session, event, 100)
  const config = normalizeConfig({ enabled: true, provider: 'remote', model: 'first', confirmBeforeSend: false, finalReview: true }).config
  const ctx = {
    get: () => undefined,
    llm: { async prepareCall(route) {
      return { config: route, async *stream(req) {
        sent.push(req)
        yield { type: 'text-delta', index: 0, text: 'NO_CONCERNS' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      } }
    } },
  }
  await createFinalReviewHook({ ctx, readConfig: () => config, routeOf: () => config, runtime })({
    agent, turn: 1, signal: new AbortController().signal,
  })
  assert.equal(sent.length, 1)
  const reqText = sent[0].messages[0].content[0].text
  assert.match(reqText, /answer-only turn[\s\S]*requested deliverable, format, and core constraints/i)
  assert.match(reqText, /Do not demand file edits or extra deliverables/i, '仍禁止对只读回答索要改文件或额外产物')
  const [sources, claims] = reqText.split('\n### Compare claims\n')
  assert.match(sources, /Runtime notice \(user-question-reply\) \[#3\][\s\S]*Only exchange the desk lamp\./)
  assert.match(sources, /Runtime notice \(tool-jobs\) \[#4\][\s\S]*job-1 completed exit code 0/)
  assert.doesNotMatch(claims, /Only exchange the desk lamp\.|job-1 completed/)
})


test('P2-4：proactive 在途作废分支 outputDiagnostics 保留 hostMaxTokens* 与 reasoningEffort*', async () => {
  const records = []
  const insights = {
    record(entry) { records.push(entry); return 'd-pro-' + records.length },
    reserveId() { return 'd-pro-reserve' },
    recordTurnSummary() { return true },
  }
  const runtime = createRuntime({ insights })
  const config = normalizeConfig({
    enabled: true,
    provider: 'remote',
    model: 'first',
    strategy: 'proactive',
    reviewEverySteps: 1,
    confirmBeforeSend: false,
    reasoningEffort: 'high',
    maxOutputTokens: 2048,
  }).config
  const session = {
    id: 's-pro-sup',
    header: { delegationDepth: 0, isSeeded: false },
    appended: [],
    append(type, message) { this.appended.push({ type, message }) },
  }
  const agent = { session, model: { current: () => ({ provider: 'main-p', model: 'main-m' }) }, inject() {}, steer() {} }
  runtime.recordSessionEvent(session, { type: 'turn/start', data: { turn: 1 } }, 100)
  runtime.recordSessionEvent(session, {
    type: 'user/message',
    data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Fix the parser and run tests' }] },
  }, 100)
  runtime.recordSessionEvent(session, { type: 'tool/call', data: { name: 'edit', callId: 'c1' } }, 100)
  runtime.recordSessionEvent(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Applied parser fix.' }] } },
  }, 100)
  runtime.recordSessionEvent(session, { type: 'step/end', data: { turn: 1, step: 1 } }, 100)
  runtime.recordSessionEvent(session, { type: 'step/end', data: { turn: 1, step: 2 } }, 100)

  const sent = []
  const ctx = {
    get: () => undefined,
    logger: { info() {}, warn() {}, error() {} },
    llm: {
      async prepareCall(route) {
        return {
          config: { ...route, maxTokens: 6144 },
          async *stream(request) {
            sent.push(request)
            try {
              yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 6, totalTokens: 16 } }
              yield { type: 'text-delta', index: 0, text: '[concern] Check for off-by-one duplicates.' }
              yield { type: 'finish', reason: { kind: 'stop' } }
            } finally {
              // 流收尾时触发外部取消 / 新人工输入作废（guard.check 非空，走 superseded 分支）。
              runtime.cancelAgent(agent)
            }
          },
        }
      },
    },
  }
  const deps = {
    ctx,
    readConfig: () => ({ ...config }),
    routeOf: () => ({ enabled: true, provider: 'remote', model: 'first' }),
    runtime,
    activeForStep: () => true,
  }
  const decision = await createProactivePreStep(deps)(
    { agent, turn: 1, step: 2, signal: new AbortController().signal, modelSelection: { provider: 'main-p', model: 'main-m' } },
    async () => ({ kind: 'enter', messages: [] }),
  )
  assert.equal(sent.length, 1, 'proactive 应发起一次在途请求')
  assert.ok(!Array.isArray(decision.messages) || decision.messages.length === 0, '作废后不得向本步注入建议')
  assert.equal(session.appended.length, 0)
  assert.equal(records.length, 1)
  const rec = records[0]
  assert.equal(rec.status, 'cancelled')
  assert.equal(rec.advice, undefined)
  const od = rec.outputDiagnostics
  assert.ok(od, 'proactive 作废分支必须落 outputDiagnostics')
  assert.equal(od.hostVisibility, 'not_delivered')
  assert.equal(od.generationIntegrity, 'aborted')
  assert.equal(od.reasoningEffort, 'high')
  assert.equal(od.reasoningEffortSource, 'configured')
  assert.equal(od.hostMaxTokens, 6144)
  assert.ok(typeof od.hostMaxTokensSource === 'string' && od.hostMaxTokensSource !== '')
})
