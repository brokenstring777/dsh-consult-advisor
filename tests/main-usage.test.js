import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  estimateCredits,
  MainUsageFolder,
  mainUsageOfEvent,
  normalizeMainUsage,
  readMainUsage,
} from '../src/main-usage.js'

test('MainUsageFolder 累加不同 step 的用量', () => {
  const folder = new MainUsageFolder()
  folder.apply({ type: 'assistant/message', data: { turn: 1, step: 1, usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 500 } } })
  folder.apply({ type: 'assistant/message', data: { turn: 1, step: 2, usage: { inputTokens: 200, outputTokens: 20, cacheReadTokens: 600 } } })
  const s = folder.snapshot()
  assert.equal(s.mainCalls, 2)
  assert.equal(s.mainBilledInputTokens, 100 + 500 + 200 + 600)
  assert.equal(s.mainOutputTokens, 30)
  assert.equal(s.mainTotalTokens, 100 + 500 + 200 + 600 + 30)
})

test('MainUsageFolder 对同一 (turn, step) 的二次结算做替换而不是叠加', () => {
  // 与宿主的 addReplacing 一致：被覆盖的尝试不能被计两次。
  const folder = new MainUsageFolder()
  folder.apply({ type: 'assistant/attempt', data: { turn: 1, step: 1, usage: { inputTokens: 100, outputTokens: 10 } } })
  folder.apply({ type: 'assistant/message', data: { turn: 1, step: 1, usage: { inputTokens: 150, outputTokens: 15 } } })
  const s = folder.snapshot()
  assert.equal(s.mainCalls, 1)
  assert.equal(s.mainBilledInputTokens, 150)
  assert.equal(s.mainOutputTokens, 15)
})

test('MainUsageFolder 在 retry-started 后让新尝试重新计入', () => {
  // 与宿主一致：retry-started 清空替换槽，于是重试后的 attempt 是「叠加」
  // 而不是「替换」——失败的那次尝试确实也消耗了 token，两次都要计入。
  const folder = new MainUsageFolder()
  folder.apply({ type: 'assistant/attempt', data: { turn: 1, step: 1, usage: { inputTokens: 100, outputTokens: 10 } } })
  folder.apply({ type: 'llm/retry-started', data: { turn: 1, step: 1 } })
  folder.apply({ type: 'assistant/message', data: { turn: 1, step: 1, usage: { inputTokens: 200, outputTokens: 20 } } })
  const s = folder.snapshot()
  assert.equal(s.mainBilledInputTokens, 300)
  assert.equal(s.mainOutputTokens, 30)
  assert.equal(s.mainCalls, 2)
})

test('MainUsageFolder 在 assistant/attempt 流到 finish 后让下一 attempt 改为累加', () => {
  // 对齐宿主 tokenUsage v3：attempt 的 stream 已含 finish chunk，替换槽关闭，
  // 同一 (turn, step) 的下一 attempt 必须累加而不是覆盖。
  const folder = new MainUsageFolder()
  const finished = folder.apply({
    type: 'assistant/attempt',
    data: {
      turn: 1,
      step: 1,
      stream: [
        { type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 100, outputTokens: 10 } } },
        { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } },
      ],
    },
  })
  const next = folder.apply({
    type: 'assistant/attempt',
    data: { turn: 1, step: 1, usage: { inputTokens: 200, outputTokens: 20 } },
  })
  assert.equal(finished, true)
  assert.equal(next, true)
  const s = folder.snapshot()
  assert.equal(s.mainCalls, 2)
  assert.equal(s.mainBilledInputTokens, 300)
  assert.equal(s.mainOutputTokens, 30)
})

test('MainUsageFolder 在 assistant/attempt 无 finish chunk 时仍按原替换语义', () => {
  const folder = new MainUsageFolder()
  folder.apply({
    type: 'assistant/attempt',
    data: {
      turn: 1,
      step: 1,
      stream: [
        { type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 100, outputTokens: 10 } } },
        { type: 'chunk', chunk: { type: 'text-delta', text: 'partial' } },
      ],
    },
  })
  folder.apply({
    type: 'assistant/attempt',
    data: { turn: 1, step: 1, usage: { inputTokens: 200, outputTokens: 20 } },
  })
  const s = folder.snapshot()
  assert.equal(s.mainCalls, 1)
  assert.equal(s.mainBilledInputTokens, 200)
  assert.equal(s.mainOutputTokens, 20)
})

test('MainUsageFolder 对相同四桶且带 finish 的重复 attempt 返回 false 但仍清槽', () => {
  // 先让一个未 finish 的 attempt 占据替换槽，再用相同四桶但带 finish 的
  // 重复投递触发 bucketsEqual 早退；此时仍必须清槽，后续同槽 attempt 累加。
  const folder = new MainUsageFolder()
  folder.apply({
    type: 'assistant/attempt',
    data: { turn: 1, step: 1, usage: { inputTokens: 100, outputTokens: 10 } },
  })
  const duplicate = folder.apply({
    type: 'assistant/attempt',
    data: {
      turn: 1,
      step: 1,
      stream: [
        { type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 100, outputTokens: 10 } } },
        { type: 'chunk', chunk: { type: 'finish', reason: { kind: 'stop' } } },
      ],
    },
  })
  assert.equal(duplicate, false)
  assert.equal(folder.last, null)
  const next = folder.apply({
    type: 'assistant/attempt',
    data: { turn: 1, step: 1, usage: { inputTokens: 200, outputTokens: 20 } },
  })
  assert.equal(next, true)
  const s = folder.snapshot()
  assert.equal(s.mainCalls, 2)
  assert.equal(s.mainBilledInputTokens, 300)
  assert.equal(s.mainOutputTokens, 30)
})

test('MainUsageFolder 忽略不相关事件', () => {
  const folder = new MainUsageFolder()
  folder.apply({ type: 'step/end', data: {} })
  folder.apply({ type: 'user/message', data: {} })
  folder.apply({ type: 'assistant/message', data: { usage: { inputTokens: 0, outputTokens: 0 } } })
  assert.equal(folder.snapshot().hasMainUsage, false)
  assert.equal(folder.snapshot().mainCalls, 0)
})

test('mainUsageOfEvent reads the main-model usage off an assistant message', () => {
  const u = mainUsageOfEvent({
    type: 'assistant/message',
    data: { usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 900, cacheWriteTokens: 5 } },
  })
  assert.equal(u.uncachedInputTokens, 100)
  assert.equal(u.outputTokens, 20)
  assert.equal(u.cacheReadTokens, 900)
  assert.equal(u.cacheWriteTokens, 5)
  assert.equal(u.billedInputTokens, 100 + 900 + 5)
  assert.equal(u.totalTokens, 100 + 900 + 5 + 20)
})

test('mainUsageOfEvent also accepts a retried attempt', () => {
  const u = mainUsageOfEvent({
    type: 'assistant/attempt',
    data: { usage: { inputTokens: 7, outputTokens: 3 } },
  })
  assert.equal(u.uncachedInputTokens, 7)
  assert.equal(u.totalTokens, 10)
})

test('mainUsageOfEvent falls back to the stream usage chunk', () => {
  // assistant/attempt 没有顶层 usage 字段，它只在 stream 里 —— 宿主自己的
  // token-meter 投影也是这么取的。
  const u = mainUsageOfEvent({
    type: 'assistant/attempt',
    data: {
      stream: [
        { type: 'chunk', chunk: { type: 'text-delta', text: 'x' } },
        { type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 12, outputTokens: 4, cacheReadTokens: 6 } } },
      ],
    },
  })
  assert.equal(u.uncachedInputTokens, 12)
  assert.equal(u.outputTokens, 4)
  assert.equal(u.cacheReadTokens, 6)
  assert.equal(u.billedInputTokens, 18)
  assert.equal(u.totalTokens, 22)
})

test('mainUsageOfEvent takes the LAST usage chunk in the stream', () => {
  const u = mainUsageOfEvent({
    type: 'assistant/attempt',
    data: {
      stream: [
        { type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } } },
        { type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 20, outputTokens: 5 } } },
      ],
    },
  })
  assert.equal(u.uncachedInputTokens, 20)
  assert.equal(u.outputTokens, 5)
})

test('mainUsageOfEvent prefers the top-level usage over the stream copy', () => {
  // 顶层与 stream 同时存在时只取一份，不能重复计。
  const u = mainUsageOfEvent({
    type: 'assistant/message',
    data: {
      usage: { inputTokens: 30, outputTokens: 6 },
      stream: [{ type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 30, outputTokens: 6 } } }],
    },
  })
  assert.equal(u.uncachedInputTokens, 30)
  assert.equal(u.totalTokens, 36)
})

test('mainUsageOfEvent ignores events that carry no main-model usage', () => {
  assert.equal(mainUsageOfEvent({ type: 'step/end', data: {} }), undefined)
  assert.equal(mainUsageOfEvent({ type: 'user/message', data: {} }), undefined)
  assert.equal(mainUsageOfEvent({ type: 'assistant/message', data: {} }), undefined)
  assert.equal(mainUsageOfEvent({ type: 'assistant/message' }), undefined)
  assert.equal(mainUsageOfEvent(undefined), undefined)
  assert.equal(mainUsageOfEvent(null), undefined)
})

test('mainUsageOfEvent ignores a zero-usage event', () => {
  assert.equal(mainUsageOfEvent({
    type: 'assistant/message',
    data: { usage: { inputTokens: 0, outputTokens: 0 } },
  }), undefined)
})

test('mainUsageOfEvent clamps negative and non-finite values', () => {
  const u = mainUsageOfEvent({
    type: 'assistant/message',
    data: { usage: { inputTokens: -5, outputTokens: Number.NaN, cacheReadTokens: 10 } },
  })
  assert.equal(u.uncachedInputTokens, 0)
  assert.equal(u.outputTokens, 0)
  assert.equal(u.cacheReadTokens, 10)
})

test('normalizeMainUsage sums the disjoint buckets into a billed input total', () => {
  const u = normalizeMainUsage({
    uncachedInputTokens: 100,
    outputTokens: 20,
    cacheReadTokens: 900,
    cacheWriteTokens: 5,
  })
  assert.equal(u.billedInputTokens, 100 + 900 + 5)
  assert.equal(u.totalTokens, 100 + 900 + 5 + 20)
})

test('normalizeMainUsage treats missing buckets as zero and rejects non-objects', () => {
  const u = normalizeMainUsage({ outputTokens: 7 })
  assert.equal(u.uncachedInputTokens, 0)
  assert.equal(u.outputTokens, 7)
  assert.equal(u.billedInputTokens, 0)
  assert.equal(u.totalTokens, 7)
  assert.equal(normalizeMainUsage(undefined), undefined)
  assert.equal(normalizeMainUsage(null), undefined)
  assert.equal(normalizeMainUsage('nope'), undefined)
})

test('normalizeMainUsage returns undefined when every bucket is zero', () => {
  // 0 与「没数据」是两回事：空投影不该被当成一次零消耗的调用。
  assert.equal(normalizeMainUsage({}), undefined)
  assert.equal(normalizeMainUsage({ uncachedInputTokens: 0, outputTokens: 0 }), undefined)
})

test('readMainUsage prefers getProjections (DSH 0.3) over deprecated snapshot', () => {
  const calls = []
  const projections = {
    getProjections(session, keys) {
      calls.push({ method: 'getProjections', self: this, session, keys })
      return { values: { tokenUsage: { uncachedInputTokens: 5, outputTokens: 2, cacheReadTokens: 1, cacheWriteTokens: 0 } } }
    },
    snapshot() {
      calls.push({ method: 'snapshot' })
      throw new Error('deprecated snapshot should not be called when getProjections exists')
    },
  }
  const ctx = { get: (key) => (key === 'sessionProjections' ? projections : undefined) }
  const session = { id: 's1' }
  const u = readMainUsage(ctx, session)
  assert.equal(u.uncachedInputTokens, 5)
  assert.equal(u.outputTokens, 2)
  assert.equal(u.cacheReadTokens, 1)
  assert.equal(u.totalTokens, 8)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, 'getProjections')
  assert.equal(calls[0].self, projections)
  assert.deepEqual(calls[0].keys, ['tokenUsage'])
})

test('readMainUsage falls back to snapshot on older hosts without getProjections', () => {
  const ctx = {
    get: (key) => (key === 'sessionProjections'
      ? { snapshot: () => ({ values: { tokenUsage: { uncachedInputTokens: 5, outputTokens: 2, cacheReadTokens: 1, cacheWriteTokens: 0 } } }) }
      : undefined),
  }
  const u = readMainUsage(ctx, { id: 's1' })
  assert.equal(u.uncachedInputTokens, 5)
  assert.equal(u.outputTokens, 2)
  assert.equal(u.cacheReadTokens, 1)
  assert.equal(u.totalTokens, 8)
})

test('readMainUsage yields undefined when the host has no projection', () => {
  assert.equal(readMainUsage({}, { id: 's1' }), undefined)
  assert.equal(readMainUsage({ get: () => undefined }, { id: 's1' }), undefined)
  assert.equal(readMainUsage({ get: () => ({}) }, { id: 's1' }), undefined)
  assert.equal(readMainUsage({}, undefined), undefined)
})

test('readMainUsage survives a throwing projection', () => {
  const ctx1 = { get: () => ({ getProjections: () => { throw new Error('boom') } }) }
  assert.equal(readMainUsage(ctx1, { id: 's1' }), undefined)
  const ctx2 = { get: () => ({ snapshot: () => { throw new Error('boom') } }) }
  assert.equal(readMainUsage(ctx2, { id: 's1' }), undefined)
})

test('estimateCredits multiplies billed input and output by the multiplier', () => {
  const u = normalizeMainUsage({ uncachedInputTokens: 100, outputTokens: 50, cacheReadTokens: 200, cacheWriteTokens: 0 })
  // (100 + 200 + 0) + 50 = 350 tokens -> x0.11 = 38.5
  assert.equal(estimateCredits(u, 0.11), 38.5)
  assert.equal(estimateCredits(u, 0), 0)
})

test('estimateCredits refuses to guess a price', () => {
  const u = normalizeMainUsage({ uncachedInputTokens: 100 })
  assert.equal(estimateCredits(u, undefined), undefined)
  assert.equal(estimateCredits(u, Number.NaN), undefined)
  assert.equal(estimateCredits(u, -1), undefined)
  assert.equal(estimateCredits(undefined, 0.11), undefined)
})
