import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeConfig } from '../src/config.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'
import { createFinalReviewHook } from '../src/final-review.js'
import { createProactivePreStep } from '../src/proactive.js'

/**
 * B3 / B6 回归：取消与版本守卫、真实宿主事件顺序下的新轮隔离。
 *
 * 守卫的三道复核点分别是派发前、写覆盖前、提交消息前；测试按这三段窗口逐个注入扰动，
 * 每个用例都断言「旧建议零送达」——没有注入、没有 notice、没有覆盖、没有采纳登记。
 */

const main = { provider: 'local', model: 'main' }
const humanMessage = text => ({
  type: 'user/message',
  data: { source: { kind: 'user' }, content: [{ type: 'text', text }] },
})
const toolCall = name => ({ type: 'tool/call', data: { name, callId: `c-${name}`, arguments: '{}' } })
const assistant = text => ({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } })
const stepEnd = () => ({ type: 'step/end', data: {} })
const turnStart = turn => ({ type: 'turn/start', data: { turn } })

/** 一段「主模型干了活」的会话历史。 */
function workEvents(steps = 2) {
  return [
    turnStart(1),
    humanMessage('Fix the parser'),
    toolCall('edit'),
    assistant('Done.'),
    ...Array.from({ length: steps }, stepEnd),
  ]
}

async function run(channel, opts = {}) {
  const sent = []
  const notices = []
  const records = []
  const deliveries = []
  const appended = []
  const cards = []
  let sequence = 0
  const insights = {
    record(entry) { records.push(entry); return entry.id ?? `d-${++sequence}` },
    reserveId() { return `d-${++sequence}` },
    recordDelivery(entry) { deliveries.push(entry); return true },
    observeEvent() {},
    settleTurn() {},
  }
  const runtime = createRuntime({ insights })
  const session = {
    id: 's',
    header: { delegationDepth: 0, isSeeded: false },
    append(type, message) { appended.push({ type, message }); return { seq: appended.length } },
  }
  const agent = {
    session,
    model: { current: () => main },
    inject(message) { notices.push(message) },
    ...opts.agent,
  }
  const base = normalizeConfig({
    enabled: true,
    provider: 'remote',
    model: 'first',
    strategy: channel === 'proactive' ? 'proactive' : 'minimax',
    reviewEverySteps: 2,
    confirmBeforeSend: false,
    finalReview: true,
  }).config
  const config = { ...base, ...opts.config }
  for (const event of opts.events ?? workEvents()) runtime.recordSessionEvent(session, event, 100)

  const harness = {
    runtime,
    session,
    agent,
    config,
    sent,
    notices,
    records,
    deliveries,
    appended,
    cards,
    /** 模拟宿主 `agent/inbox/inserted`（人工消息已入队、尚未提交进会话）。 */
    newHumanInput(text = 'Actually, do something else.') {
      runtime.cancelAgent(agent)
      return text
    },
  }
  // 顾问返回之后、写覆盖与提交消息之前的那段窗口：用「流被消费完并关闭」当确定性钩子。
  // （`for await` 提前 break 时会调用迭代器的 `return()`，生成器的 finally 就在那一刻跑，
  //   正好落在通道复核版本守卫之前。）

  const ctx = {
    get: () => undefined,
    logger: { info() {}, warn() {}, error() {} },
    userQuestions: {
      async ask({ questions }) {
        cards.push(questions[0])
        opts.onAsk?.(harness, cards.length)
        return { answers: [{ id: questions[0].id, selected: [opts.decline === cards.length ? '不发送' : '发送这一次'] }] }
      },
    },
    llm: {
      async prepareCall(route) {
        return {
          config: { ...route },
          async *stream(request) {
            sent.push(request)
            opts.onStream?.(harness)
            try {
              yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }
              yield { type: 'text-delta', index: 0, text: opts.reply ?? '[concern] Check for duplicates.' }
              yield { type: 'finish', reason: { kind: 'stop' } }
            } finally {
              // 流被关闭 = 顾问这次调用已经返回（通道还没复核版本守卫）。
              opts.onReturned?.(harness)
            }
          },
        }
      },
    },
  }
  const deps = {
    ctx,
    readConfig: () => ({ ...harness.config }),
    routeOf: () => ({ enabled: harness.config.enabled, provider: harness.config.provider, model: harness.config.model }),
    runtime,
    activeForStep: () => true,
  }
  const payload = {
    agent,
    turn: opts.turn ?? 1,
    step: opts.step ?? 2,
    signal: opts.signal ?? new AbortController().signal,
    modelSelection: main,
    messages: opts.claimed ?? [],
  }
  let result
  let decision
  if (channel === 'tool') {
    result = await createTool(ctx, deps.readConfig, runtime).execute({ phase: opts.phase ?? 'solve' }, payload)
  } else if (channel === 'proactive') {
    decision = await createProactivePreStep(deps)(payload, async () => ({ kind: 'enter', messages: [] }))
    notices.push(...(decision.messages ?? []))
  } else {
    await createFinalReviewHook(deps)(payload)
  }
  return { ...harness, result, decision, payload }
}

/** 零送达：没有注入、没有 notice、没有覆盖推进。 */
function assertNothingDelivered(run, channel) {
  assert.equal(run.notices.length, 0, '不应有 notice / 注入消息')
  if (channel === 'tool') {
    assert.notEqual(run.result?.status, 'ok', '工具通道不应交回建议')
  } else {
    assert.equal(run.runtime.reviewWorkState(run.session).sinceReview > 0, true, '不应推进审阅覆盖基线')
  }
  assert.equal(run.records.some(record => record.advice !== undefined), false, '不应登记任何建议正文')
  assert.equal(run.records.some(record => record.severity?.injected === true), false, '不应记为已注入')
}

// --- B3：取消与版本守卫 ---------------------------------------------------

test('B3 终审：确认期间来了新人工输入 → 零派发、零注入', async () => {
  const review = await run('final', {
    config: { confirmBeforeSend: true },
    onAsk: harness => harness.newHumanInput(),
  })
  assert.equal(review.sent.length, 0, '确认期间作废就不该派发')
  assertNothingDelivered(review, 'final')
  assert.equal(review.records[0].status, 'cancelled')
})

test('B3 终审：流式返回期间来了新人工输入（适配器忽略取消照旧返回正文）→ 零注入', async () => {
  const review = await run('final', { onStream: harness => harness.newHumanInput() })
  assert.equal(review.sent.length, 1, '派发已经发生，作废发生在流中')
  assertNothingDelivered(review, 'final')
  assert.equal(review.records[0].status, 'cancelled')
  assert.equal(review.records[0].outcome, 'failed', '作废的介入不计入成功结局')
})

test('B3 终审：顾问返回之后、注入之前来了新人工输入 → 零送达、零覆盖，但资源照记', async () => {
  const review = await run('final', { onReturned: harness => harness.newHumanInput() })
  assert.equal(review.sent.length, 1)
  assertNothingDelivered(review, 'final')
  const record = review.records[0]
  assert.equal(record.status, 'cancelled')
  assert.equal(record.outcome, 'failed')
  assert.equal(record.tokens, 15, '已派发的资源必须照记')
})

test('B3 终审：返回后切档 → 旧档口径的建议零送达', async () => {
  const review = await run('final', {
    onReturned: harness => {
      harness.runtime.syncStrategy(harness.session, 'minimax')
      harness.runtime.syncStrategy(harness.session, 'breakthrough')
    },
  })
  assertNothingDelivered(review, 'final')
  assert.equal(review.records[0].status, 'stale')
})

test('B3 终审：返回后关掉顾问总开关 → 零送达', async () => {
  const review = await run('final', { onReturned: harness => { harness.config.enabled = false } })
  assertNothingDelivered(review, 'final')
  assert.equal(review.records[0].status, 'stale')
})

test('B3 终审：返回后换了顾问路由 → 零送达', async () => {
  const review = await run('final', { onReturned: harness => { harness.config.model = 'second' } })
  assertNothingDelivered(review, 'final')
  assert.equal(review.records[0].status, 'stale')
})

test('B3 终审：宿主没有注入入口 → 建议零送达、失败可见、不推进覆盖', async () => {
  const review = await run('final', { agent: { inject: undefined, steer: undefined } })
  assert.equal(review.records[0].status, 'handoff_failed')
  assertNothingDelivered(review, 'final')
  assert.deepEqual(review.deliveries.map(entry => [entry.state, entry.reason]), [['failed', 'no_inject_api']])
  assert.equal(review.appended.length, 1, '失败必须让用户看得见')
  assert.match(review.appended[0].message.content[0].text, /handoff_failed/)
})

test('B3 终审：注入抛错 → 建议零送达、失败可见', async () => {
  const review = await run('final', { agent: { inject() { throw new Error('boom') } } })
  assert.equal(review.records[0].status, 'handoff_failed')
  assertNothingDelivered(review, 'final')
  assert.deepEqual(review.deliveries.map(entry => [entry.state, entry.reason]), [['failed', 'inject_failed']])
})

test('B3 终审：提交成功才记送达；会话事件出现后才算确认送达', async () => {
  const review = await run('final')
  assert.equal(review.notices.length, 1, '正常路径应当交回主模型')
  assert.equal(review.records[0].severity.injected, true)
  assert.deepEqual(review.deliveries.map(entry => entry.state), ['committed'])
  const delivered = review.notices[0]
  assert.equal(typeof delivered.source.decisionId, 'string')

  // 宿主的会话事件里真的出现这条消息 → 事件确认送达。
  review.runtime.recordSessionEvent(review.session, { type: 'user/message', data: delivered }, 100)
  assert.deepEqual(review.deliveries.map(entry => entry.state), ['committed', 'confirmed'])

  // 没提交过的 id 不能被任何外来消息伪造成「已送达」。
  review.runtime.recordSessionEvent(review.session, {
    type: 'user/message',
    data: { source: { kind: 'plugin:consult-advisor', decisionId: 'd-forged-1' }, content: [] },
  }, 100)
  assert.equal(review.deliveries.length, 2)
})

for (const channel of ['tool', 'proactive']) {
  test(`B3 ${channel}：顾问返回之后来了新人工输入 → 零送达`, async () => {
    const result = await run(channel, { onReturned: harness => harness.newHumanInput() })
    assertNothingDelivered(result, channel)
    if (channel === 'tool') assert.equal(result.result.status, 'cancelled')
  })
  test(`B3 ${channel}：返回后切档 → 零送达`, async () => {
    const result = await run(channel, {
      onReturned: harness => {
        harness.runtime.syncStrategy(harness.session, harness.config.strategy)
        harness.runtime.syncStrategy(harness.session, 'breakthrough')
      },
    })
    assertNothingDelivered(result, channel)
  })
}

// --- B6：真实宿主事件顺序下的新轮隔离 -------------------------------------

test('B6 真实顺序 turn/start → pre-step(已领取人工消息) → user/message：首步不巡检旧任务', async () => {
  // 上一轮攒了足够多的步数：不隔离的话，新一轮第一步就会拿旧任务的增量去巡检。
  const patrol = await run('proactive', {
    events: [...workEvents(12), turnStart(2)],
    turn: 2,
    step: 1,
    claimed: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'New task.' }] }],
  })
  assert.equal(patrol.sent.length, 0, '首步不得巡检旧任务')
  assert.equal(patrol.notices.length, 0)
  assert.equal(patrol.records.length, 0)

  // 宿主在 pre-step 返回之后才把这条人工消息追加进会话；新基线建立后调度窗口重新可用。
  patrol.runtime.recordSessionEvent(patrol.session, humanMessage('New task.'), 100)
  patrol.runtime.recordSessionEvent(patrol.session, toolCall('read'), 100)
  patrol.runtime.recordSessionEvent(patrol.session, stepEnd(), 100)
  patrol.runtime.recordSessionEvent(patrol.session, stepEnd(), 100)
  assert.equal(patrol.runtime.stepsSinceProactiveOf(patrol.session), 2, '新基线之后步数从零重新累计')
  assert.ok(patrol.runtime.proactiveActivityDeltaOf(patrol.session) > 0, '新任务有新活动可巡检')
})

test('B6 同轮插话：pre-step 带着新人工消息时跳过旧巡检', async () => {
  const patrol = await run('proactive', {
    events: workEvents(4),
    step: 5,
    claimed: [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Wait, also do Y.' }] }],
  })
  assert.equal(patrol.sent.length, 0, '这一步的输入带着新任务，旧巡检必须让路')
  assert.equal(patrol.notices.length, 0)
})

for (const everySteps of [1, 10]) {
  test(`B6 间隔 ${everySteps}：turn/start 清空本轮调度窗口，首步不巡检`, async () => {
    const patrol = await run('proactive', {
      config: { reviewEverySteps: everySteps },
      events: [...workEvents(12), turnStart(2)],
      turn: 2,
      step: 1,
    })
    assert.equal(patrol.sent.length, 0, '上一轮累计的步数不得带入新一轮首步')
    assert.equal(patrol.notices.length, 0)
  })
}

test('B6 非人工唤醒（schedule / 插件 notice）不跳过巡检', async () => {
  for (const claimed of [
    [],
    [{ role: 'user', source: { kind: 'schedule' }, content: [{ type: 'text', text: 'tick' }] }],
    [{ role: 'user', source: { kind: 'plugin:consult-advisor' }, content: [{ type: 'text', text: 'notice' }] }],
  ]) {
    const patrol = await run('proactive', { events: workEvents(4), step: 5, claimed })
    assert.equal(patrol.sent.length, 1, '非人工唤醒不是新任务，巡检照常')
    assert.equal(patrol.notices.length, 1)
  }
})

test('B6 巡检照常送达时：决策 id 进 notice，事件确认后才记 confirmed', async () => {
  const patrol = await run('proactive', { events: workEvents(4), step: 5 })
  assert.equal(patrol.notices.length, 1)
  assert.equal(typeof patrol.notices[0].source.decisionId, 'string')
  assert.deepEqual(patrol.deliveries.map(entry => entry.state), ['committed'])
  patrol.runtime.recordSessionEvent(patrol.session, { type: 'user/message', data: patrol.notices[0] }, 100)
  assert.deepEqual(patrol.deliveries.map(entry => entry.state), ['committed', 'confirmed'])
})
