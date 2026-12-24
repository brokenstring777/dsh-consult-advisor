import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeConfig } from '../src/config.js'
import { createRuntime } from '../src/runtime.js'
import { createTool as createRealTool } from '../src/tool.js'

const createTool = (ctx, config, runtime) => createRealTool(ctx, config, runtime, () => ({ events: sessionEvents() }))

const CONFIG = normalizeConfig({
  enabled: true,
  pilotPreset: 'pilot',
  provider: 'llm-deepseek',
  model: 'deepseek-v4',
  // 新装默认 confirmBeforeSend=false（静默外发）；本文件专测取消/确认阶段，显式开启确认。
  confirmBeforeSend: true,
  confirmationTimeoutMs: 500,
  requestTimeoutMs: 5000,
}).config

const AGENT = {
  session: { id: 'session-1', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } },
}

const GOOD_OUTPUT = JSON.stringify({
  verdict: 'issues_found',
  findings: [{ severity: 'high', evidenceIds: ['U1'], issue: 'x', check: 'y' }],
})

function sessionEvents() {
  return [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    {
      seq: 2,
      type: 'user/message',
      data: { role: 'user', content: [{ type: 'text', text: '【请顾问】复核' }], source: { kind: 'user' } },
    },
    {
      seq: 3,
      type: 'assistant/message',
      data: {
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: '先分组再合并' }],
          source: { kind: 'model', provider: 'p', model: 'm' },
        },
      },
    },
    { seq: 4, type: 'tool/call', data: { turn: 1, step: 1, callId: 'call-1', name: 'consult_advisor', arguments: '{}' } },
  ]
}

/**
 * 构造一个可控的假宿主。
 * @param {{answer?: string[], streamDelayMs?: number, ignoreAbort?: boolean}} options 行为开关。
 * @returns {{ctx: object, calls: object}} 假宿主与调用计数。
 */
function makeCtx({ answer = ['发送这一次'], streamDelayMs = 0, ignoreAbort = false } = {}) {
  const calls = { asked: 0, streamed: 0, aborted: 0 }
  const ctx = {
    calls,
    get: () => undefined,
    userQuestions: {
      async ask(request) {
        calls.asked += 1
        if (answer === 'never') {
          // 一直等到信号被取消。
          return new Promise((_resolve, reject) => {
            request.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          })
        }
        return { answers: [{ id: 'consult-advisor-send', selected: answer }] }
      },
    },
    llm: {
      async prepareCall(config) {
        return {
          config: { ...config },
          async *stream(options) {
            calls.streamed += 1
            if (streamDelayMs > 0) {
              await new Promise(resolve => setTimeout(resolve, streamDelayMs))
            }
            if (options.signal?.aborted === true && ignoreAbort === false) {
              calls.aborted += 1
              yield { type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'aborted' } } }
              return
            }
            if (options.signal?.aborted === true) {
              // 适配器无视取消信号，仍然正常结束：插件必须自己丢弃这个晚到结果。
              calls.aborted += 1
            }
            yield { type: 'text-delta', index: 0, text: GOOD_OUTPUT }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  return { ctx, calls }
}

function exec(extra = {}) {
  return {
    agent: AGENT,
    callId: 'call-1',
    signal: new AbortController().signal,
    parent: undefined,
    ...extra,
  }
}

test('确认阶段：新人工输入到来，旧咨询中止且零请求发出', async () => {
  const { ctx, calls } = makeCtx({ answer: 'never' })
  const runtime = createRuntime()
  const tool = createTool(ctx, CONFIG, runtime)
  const promise = tool.execute({ phase: 'final' }, exec())
  await new Promise(resolve => setTimeout(resolve, 20))
  // 模拟宿主投递一条新的人工输入。
  runtime.cancelAgent(AGENT)
  const result = await promise
  assert.equal(result.status, 'cancelled')
  assert.equal(result.reason, 'cancelled')
  assert.equal(calls.streamed, 0)
})

test('确认阶段：等太久没答复，报超时而不是取消', async () => {
  const { ctx, calls } = makeCtx({ answer: 'never' })
  const runtime = createRuntime()
  const tool = createTool(ctx, CONFIG, runtime)
  const result = await tool.execute({ phase: 'final' }, exec())
  assert.equal(result.status, 'timeout')
  assert.equal(result.reason, 'confirmation_timeout')
  assert.equal(calls.streamed, 0)
})

test('流中：新人工输入到来，咨询被中止', async () => {
  const { ctx, calls } = makeCtx({ streamDelayMs: 60 })
  const runtime = createRuntime()
  const tool = createTool(ctx, CONFIG, runtime)
  const promise = tool.execute({ phase: 'final' }, exec())
  await new Promise(resolve => setTimeout(resolve, 30))
  runtime.cancelAgent(AGENT)
  const result = await promise
  assert.equal(result.status, 'cancelled')
  assert.equal(calls.aborted, 1)
})

test('流中：适配器无视取消信号时，晚到结果被丢弃', async () => {
  const { ctx, calls } = makeCtx({ streamDelayMs: 60, ignoreAbort: true })
  const runtime = createRuntime()
  const tool = createTool(ctx, CONFIG, runtime)
  const promise = tool.execute({ phase: 'final' }, exec())
  await new Promise(resolve => setTimeout(resolve, 30))
  runtime.cancelAgent(AGENT)
  const result = await promise
  assert.equal(result.status, 'cancelled')
  assert.equal(result.reason, 'superseded_while_streaming')
  // 顾问确实产出了内容，但插件没有把它回灌给主模型。
  assert.equal(calls.streamed, 1)
})

test('停止（宿主取消）时返回 cancelled 而不是结果', async () => {
  const { ctx } = makeCtx({ streamDelayMs: 60 })
  const runtime = createRuntime()
  const tool = createTool(ctx, CONFIG, runtime)
  const controller = new AbortController()
  const promise = tool.execute({ phase: 'final' }, exec({ signal: controller.signal }))
  await new Promise(resolve => setTimeout(resolve, 30))
  controller.abort(new Error('user stopped'))
  const result = await promise
  assert.equal(result.status, 'cancelled')
})

test('中止后并发占用被释放，同会话可以再来一次', async () => {
  const { ctx } = makeCtx({ streamDelayMs: 60 })
  const runtime = createRuntime()
  const tool = createTool(ctx, CONFIG, runtime)
  const promise = tool.execute({ phase: 'final' }, exec())
  await new Promise(resolve => setTimeout(resolve, 30))
  runtime.cancelAgent(AGENT)
  await promise
  assert.equal(runtime.inFlight, 0)
  assert.equal(runtime.promptedTurns.size, 1)
  assert.equal(runtime.requestedTurns.size, 1)
})

test('插件卸载会中止在途咨询', async () => {
  const { ctx } = makeCtx({ streamDelayMs: 200 })
  const runtime = createRuntime()
  const tool = createTool(ctx, CONFIG, runtime)
  const promise = tool.execute({ phase: 'final' }, exec())
  await new Promise(resolve => setTimeout(resolve, 30))
  runtime.dispose()
  const result = await promise
  assert.equal(result.status, 'cancelled')
  assert.equal(runtime.inFlight, 0)
})
