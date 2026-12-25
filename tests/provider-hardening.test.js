import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { requestAdvisor, stripLeadingInlineThinking } from '../src/advisor-client.js'
import { createAuditState } from '../src/advisor-state.js'
import { createAuditHook } from '../src/audit.js'
import { normalizeConfig } from '../src/config.js'
import {
  FAILURE_KIND,
  classifyFailure,
  failureText,
  formatEmptyOutputFailureText,
  formatFailureText,
  retryAfterSecondsOf,
} from '../src/failure.js'
import { createFinalReviewHook } from '../src/final-review.js'
import { createInsights } from '../src/insights.js'
import { createProactivePreStep } from '../src/proactive.js'
import { probeAdvisorRoute } from '../src/probe.js'
import { renderResult } from '../src/result.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'

const SECRET_COT = 'SECRET_CHAIN_OF_THOUGHT_XYZ'
const ROUTE = { enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }
const MAIN_MODEL = { provider: 'local-main', model: 'main-model' }

const VALID_AUDIT_JSON = JSON.stringify({
  v: 1,
  stage: 'blind',
  status: 'opinion',
  judgment: 'Check the retry boundary before shipping.',
  alternatives: [
    { claim: 'Transient gateway spike', for: ['E1'], against: [], falsifier: 'Inspect logs in E2' },
  ],
  risks: [
    {
      id: 'R1',
      severity: 'blocker',
      consequence: 'Unbounded retry loop exhausts quota.',
      refs: ['E1'],
      window: 'before release',
      irreversiblePoint: 'production deploy',
      check: 'verify backoff cap',
    },
  ],
  missing: [],
  uncertainty: 'low',
  externalCheck: ['run unit tests'],
  checks: [],
})

function makeStreamCtx(streamFactory, options = {}) {
  const calls = []
  return {
    calls,
    get: () => undefined,
    logger: { info() {}, warn() {}, error() {} },
    userQuestions: {
      async ask({ questions }) {
        return { answers: [{ id: questions[0].id, selected: ['发送这一次'] }] }
      },
    },
    llm: {
      async prepareCall(config) {
        calls.push({ config })
        if (options.prepareError) throw options.prepareError
        return {
          config: { ...config },
          stream(input) {
            if (options.dispatchError) throw options.dispatchError
            return streamFactory(input, calls.length)
          },
        }
      },
    },
  }
}

function makeTempEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-c3-'))
  const decisionLogPath = join(dir, 'decisions.jsonl')
  const diagPath = join(dir, 'route-diag.log')
  const prevDiag = process.env.CONSULT_ADVISOR_DIAG
  const prevDiagFile = process.env.CONSULT_ADVISOR_DIAG_FILE
  process.env.CONSULT_ADVISOR_DIAG = '1'
  process.env.CONSULT_ADVISOR_DIAG_FILE = diagPath
  const insights = createInsights({
    readConfig: () => ({ decisionLogEnabled: true, decisionLogPath }),
  })
  const runtime = createRuntime({ insights })
  return {
    dir,
    decisionLogPath,
    diagPath,
    runtime,
    readDecisionsRaw: () => (existsSync(decisionLogPath) ? readFileSync(decisionLogPath, 'utf8') : ''),
    readDiagRaw: () => (existsSync(diagPath) ? readFileSync(diagPath, 'utf8') : ''),
    readDiagLines: () => {
      if (!existsSync(diagPath)) return []
      return readFileSync(diagPath, 'utf8')
        .split(/\r?\n/)
        .filter(line => line.trim() !== '')
        .map(line => {
          const firstSpace = line.indexOf(' ')
          const secondSpace = line.indexOf(' ', firstSpace + 1)
          return {
            tag: line.slice(firstSpace + 1, secondSpace),
            data: JSON.parse(line.slice(secondSpace + 1)),
          }
        })
    },
    cleanup() {
      if (prevDiag === undefined) delete process.env.CONSULT_ADVISOR_DIAG
      else process.env.CONSULT_ADVISOR_DIAG = prevDiag
      if (prevDiagFile === undefined) delete process.env.CONSULT_ADVISOR_DIAG_FILE
      else process.env.CONSULT_ADVISOR_DIAG_FILE = prevDiagFile
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

function seedConversation(runtime, session, extraEvents = []) {
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'Check the retry logic.' }] } },
    { seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'edit', arguments: { path: 'src/a.js' } } },
    { seq: 4, type: 'tool/result', data: { message: { source: { callId: 'c1' }, content: [{ type: 'text', text: 'updated src/a.js' }] } } },
    { seq: 5, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: 'Done updating retry logic.' }] } } },
    ...extraEvents,
  ]
  for (const ev of events) runtime.recordSessionEvent(session, ev, 100)
  return events
}

// --- 1. stripLeadingInlineThinking 纯函数 ---

test('stripLeadingInlineThinking：单块/多块、大小写、前导空白与内部排版保留', () => {
  const single = stripLeadingInlineThinking(`  \n<think >${SECRET_COT}</think>\n\n  Line 1\n    Line 2`)
  assert.equal(single.text, 'Line 1\n    Line 2')
  assert.equal(single.inlineReasoningChars, SECRET_COT.length)
  assert.equal(single.inlineThinkingStripped, true)
  assert.equal(single.unclosedThinking, false)

  const multi = stripLeadingInlineThinking(
    `<THINK>step1</think>\n  <Thinking >step2</THINKING>\n\nActual advice with <think>inline example</think>.`,
  )
  assert.equal(multi.text, 'Actual advice with <think>inline example</think>.')
  assert.equal(multi.inlineReasoningChars, 10)
  assert.equal(multi.inlineThinkingStripped, true)
  assert.equal(multi.unclosedThinking, false)

  const emptyBlock = stripLeadingInlineThinking('<think></think>   ')
  assert.equal(emptyBlock.text, '')
  assert.equal(emptyBlock.inlineReasoningChars, 0)
  assert.equal(emptyBlock.inlineThinkingStripped, true)
  assert.equal(emptyBlock.unclosedThinking, false)
})

test('stripLeadingInlineThinking：未闭合开头思考块清空可见正文并标 unclosedThinking', () => {
  const unclosed1 = stripLeadingInlineThinking(`<think>${SECRET_COT} still thinking...`)
  assert.equal(unclosed1.text, '')
  assert.equal(unclosed1.inlineReasoningChars, `${SECRET_COT} still thinking...`.length)
  assert.equal(unclosed1.inlineThinkingStripped, true)
  assert.equal(unclosed1.unclosedThinking, true)

  const unclosed2 = stripLeadingInlineThinking(`<think>part1</think>\n<thinking>${SECRET_COT}`)
  assert.equal(unclosed2.text, '')
  assert.equal(unclosed2.inlineReasoningChars, 5 + SECRET_COT.length)
  assert.equal(unclosed2.inlineThinkingStripped, true)
  assert.equal(unclosed2.unclosedThinking, true)

  // 标签不配对时按未闭合处理
  const mismatched = stripLeadingInlineThinking(`<think>${SECRET_COT}</thinking>`)
  assert.equal(mismatched.text, '')
  assert.equal(mismatched.unclosedThinking, true)
})

test('stripLeadingInlineThinking：不误伤正文中间或 Markdown 代码块内的 <think> 标签', () => {
  const midText = '建议检查输入解析，例如模型返回 <think>foo</think> 时需要剥离。'
  const midRes = stripLeadingInlineThinking(midText)
  assert.equal(midRes.text, midText)
  assert.equal(midRes.inlineReasoningChars, 0)
  assert.equal(midRes.inlineThinkingStripped, false)
  assert.equal(midRes.unclosedThinking, false)

  const codeBlock = '```xml\n<think>example inside fence</think>\n```\n正文保留。'
  const codeRes = stripLeadingInlineThinking(codeBlock)
  assert.equal(codeRes.text, codeBlock)
  assert.equal(codeRes.inlineReasoningChars, 0)
  assert.equal(codeRes.inlineThinkingStripped, false)
  assert.equal(codeRes.unclosedThinking, false)
})

// --- 2. requestAdvisor 流式硬化 ---

test('requestAdvisor：结构化思考流只记计数不进正文、不挤占正文上限且保持保活续期', async () => {
  let renewals = 0
  let eventsSeen = 0
  const hugeReasoning = 'r'.repeat(70_000)
  const ctx = makeStreamCtx(async function* () {
    yield { type: 'block-start', index: 0, block: { type: 'reasoning' } }
    yield { type: 'reasoning-delta', index: 0, delta: SECRET_COT }
    yield { type: 'reasoning-delta', index: 0, text: hugeReasoning }
    // index 0 已有增量，block-end 不得重复累加
    yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: `${SECRET_COT}${hugeReasoning}` } }
    yield { type: 'thinking-delta', index: 1, delta: 'abc' }
    // index 2 无增量，block-end 累加 block.thinking
    yield { type: 'block-start', index: 2, block: { type: 'thinking' } }
    yield { type: 'block-end', index: 2, block: { type: 'thinking', thinking: '12345' } }
    yield { type: 'text-delta', index: 3, text: 'Visible advice only.' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })

  const res = await requestAdvisor(ctx, {
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    maxTokens: 256,
    payloadText: 'hello',
    signal: new AbortController().signal,
    activity: { onEvent() { eventsSeen += 1 }, finish() {} },
    renewReservation() { renewals += 1 },
  })

  assert.equal(res.status, 'ok')
  assert.equal(res.truncated, undefined)
  assert.equal(res.text, 'Visible advice only.')
  assert.equal(res.reasoningObserved, true)
  assert.equal(res.reasoningChars, SECRET_COT.length + hugeReasoning.length + 3 + 5)
  assert.equal(res.inlineThinkingStripped, undefined)
  assert.equal(res.unclosedThinking, undefined)
  assert.ok(renewals >= 8, '思考流事件应持续触发保活续期')
  assert.ok(eventsSeen >= 9, '思考流事件应继续上报活动状态')
  assert.equal(JSON.stringify(res).includes(SECRET_COT), false)
})

test('requestAdvisor：前导 <think> + 正文干净剥离；未闭合 <think> 撞 max-tokens/overflow 进入 truncated 且不泄思考链', async () => {
  const okCtx = makeStreamCtx(async function* () {
    yield { type: 'text-delta', index: 0, text: `<think>${SECRET_COT}</think>\n\n1. Fix the cache key.` }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const okRes = await requestAdvisor(okCtx, {
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    maxTokens: 256,
    payloadText: 'hello',
    signal: new AbortController().signal,
  })
  assert.equal(okRes.status, 'ok')
  assert.equal(okRes.text, '1. Fix the cache key.')
  assert.equal(okRes.reasoningObserved, true)
  assert.equal(okRes.inlineThinkingStripped, true)
  assert.equal(okRes.reasoningChars, SECRET_COT.length)
  assert.equal(okRes.unclosedThinking, undefined)
  assert.equal(JSON.stringify(okRes).includes(SECRET_COT), false)

  // 未闭合 <think> 撞 max-tokens
  const maxTokCtx = makeStreamCtx(async function* () {
    yield { type: 'text-delta', index: 0, text: `<think>${SECRET_COT} unfinished reasoning` }
    yield { type: 'finish', reason: { kind: 'max-tokens' } }
  })
  const maxTokRes = await requestAdvisor(maxTokCtx, {
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    maxTokens: 256,
    payloadText: 'hello',
    signal: new AbortController().signal,
  })
  assert.equal(maxTokRes.status, 'truncated')
  assert.equal(maxTokRes.reason, 'max_tokens')
  assert.equal(maxTokRes.text, undefined)
  assert.equal(maxTokRes.reasoningObserved, true)
  assert.equal(maxTokRes.inlineThinkingStripped, true)
  assert.equal(maxTokRes.unclosedThinking, true)
  assert.equal(maxTokRes.failureKind, FAILURE_KIND.TRUNCATED_OUTPUT)
  assert.match(maxTokRes.failureText, /思考链未闭合前达到输出上限.*本轮没有给出意见/)
  assert.equal(JSON.stringify(maxTokRes).includes(SECRET_COT), false)

  // 未闭合 <think> 撞 collection_limit
  const overflowCtx = makeStreamCtx(async function* () {
    yield { type: 'text-delta', index: 0, text: `<think>${SECRET_COT}${'a'.repeat(70_000)}` }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const overflowRes = await requestAdvisor(overflowCtx, {
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    maxTokens: 256,
    payloadText: 'hello',
    signal: new AbortController().signal,
  })
  assert.equal(overflowRes.status, 'truncated')
  assert.equal(overflowRes.reason, 'response_too_large')
  assert.equal(overflowRes.truncationReason, 'collection_limit')
  assert.equal(overflowRes.text, undefined)
  assert.equal(overflowRes.unclosedThinking, true)
  assert.equal(overflowRes.reasoningObserved, true)
  assert.match(overflowRes.failureText, /思考链未闭合前达到输出上限/)
  assert.equal(JSON.stringify(overflowRes).includes(SECRET_COT), false)
})

test('requestAdvisor：单包原子 chunk.type === "tool-call" 立刻中止上游流并判 invalid_output', async () => {
  let abortedReason
  let yieldedAfterToolCall = false
  const ctx = makeStreamCtx(async function* (input) {
    input.signal?.addEventListener('abort', () => { abortedReason = input.signal.reason }, { once: true })
    yield { type: 'tool-call', id: 'tc1', name: 'bash', input: { cmd: 'ls' } }
    yieldedAfterToolCall = true
    yield { type: 'text-delta', index: 0, text: 'should never be collected' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })

  const res = await requestAdvisor(ctx, {
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    maxTokens: 256,
    payloadText: 'hello',
    signal: new AbortController().signal,
  })
  assert.equal(res.status, 'invalid_output')
  assert.equal(res.reason, 'advisor_emitted_tool_call')
  assert.equal(res.failureKind, FAILURE_KIND.UNPARSABLE_OUTPUT)
  assert.equal(abortedReason, 'advisor_emitted_tool_call')
  assert.equal(yieldedAfterToolCall, false)
})

// --- 3. 429 Retry-After 与限流分类 ---

test('retryAfterSecondsOf：覆盖多种错误结构、单位、Headers、HTTP-date、嵌套、循环引用与夹紧边界', () => {
  const nowMs = Date.parse('Wed, 21 Oct 2026 07:28:00 GMT')

  // 优先级：retryAfterSeconds > retryAfterMs > retryAfter > headers
  assert.equal(
    retryAfterSecondsOf({
      retryAfterSeconds: 12.1,
      retryAfterMs: 5000,
      retryAfter: '30s',
      headers: { 'Retry-After': '60' },
    }, nowMs),
    13,
  )
  assert.equal(retryAfterSecondsOf({ retry_after_seconds: 8 }), 8)
  assert.equal(retryAfterSecondsOf({ retryAfterMs: 1500 }), 2)
  assert.equal(retryAfterSecondsOf({ retry_after_ms: 1 }), 1)
  assert.equal(retryAfterSecondsOf({ retryAfter: 9 }), 9)
  assert.equal(retryAfterSecondsOf({ retry_after: '15s' }), 15)
  assert.equal(retryAfterSecondsOf({ retryDelay: '1500ms' }), 2)

  // Headers.get 与普通对象大小写头
  assert.equal(retryAfterSecondsOf({ headers: new Headers({ 'Retry-After': '23' }) }, nowMs), 23)
  assert.equal(retryAfterSecondsOf({ response: { headers: { 'RETRY-AFTER': '19s' } } }, nowMs), 19)
  assert.equal(retryAfterSecondsOf({ error: { headers: { 'retry-after': '11' } } }, nowMs), 11)
  assert.equal(retryAfterSecondsOf({ cause: { headers: { 'Retry-After': '7' } } }, nowMs), 7)
  assert.equal(retryAfterSecondsOf({ error: { response: { headers: new Headers({ 'retry-after': '14' }) } } }, nowMs), 14)
  assert.equal(retryAfterSecondsOf({ cause: { response: { headers: { 'Retry-After': '17' } } } }, nowMs), 17)

  // HTTP-date：未来向上取整；已过期返回 undefined
  assert.equal(
    retryAfterSecondsOf({ headers: { 'Retry-After': 'Wed, 21 Oct 2026 07:28:15 GMT' } }, nowMs),
    15,
  )
  assert.equal(
    retryAfterSecondsOf({ headers: { 'Retry-After': 'Wed, 21 Oct 2026 07:27:59 GMT' } }, nowMs),
    undefined,
  )

  // 边界夹紧 [1, 3600]
  assert.equal(retryAfterSecondsOf({ retryAfterSeconds: 0.01 }), 1)
  assert.equal(retryAfterSecondsOf({ retryAfterSeconds: 9999 }), 3600)
  assert.equal(retryAfterSecondsOf({ retryAfter: '7200s' }), 3600)
  assert.equal(
    retryAfterSecondsOf({ headers: { 'Retry-After': 'Thu, 22 Oct 2026 07:28:00 GMT' } }, nowMs),
    3600,
  )

  // 非法、0、负数、NaN、Infinity、非支持格式一律返回 undefined
  for (const invalid of [
    null,
    undefined,
    '15s',
    { retryAfterSeconds: 0 },
    { retryAfterSeconds: -5 },
    { retryAfterSeconds: Number.NaN },
    { retryAfterSeconds: Number.POSITIVE_INFINITY },
    { retryAfterMs: 0 },
    { retryAfter: '0s' },
    { retryAfter: '-10s' },
    { retryAfter: '15m' },
    { retryAfter: 'abc 2' },
    { headers: { 'retry-after': 'not-a-date' } },
  ]) {
    assert.equal(retryAfterSecondsOf(invalid, nowMs), undefined, `应拒绝非法输入：${JSON.stringify(invalid)}`)
  }

  // 循环引用不栈溢出
  const cyclic = { message: '429' }
  cyclic.cause = cyclic
  cyclic.error = { response: cyclic }
  assert.equal(retryAfterSecondsOf(cyclic, nowMs), undefined)
})

test('classifyFailure + formatFailureText + formatEmptyOutputFailureText：精准限流分类且不误判 4xx', () => {
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { message: 'Too Many Requests' } }),
    FAILURE_KIND.RATE_LIMITED,
  )
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { message: 'rate limit exceeded' } }),
    FAILURE_KIND.RATE_LIMITED,
  )
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { message: 'RESOURCE_EXHAUSTED: try later' } }),
    FAILURE_KIND.RATE_LIMITED,
  )
  // 防误判：401/403/400 及含裸数字 429 的非限流消息
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', httpStatus: 401, failure: { message: 'Too Many Requests' } }),
    FAILURE_KIND.UNKNOWN,
  )
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', httpStatus: 403, failure: { message: 'quota exceeded' } }),
    FAILURE_KIND.UNKNOWN,
  )
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', httpStatus: 400, failure: { message: 'rate limit' } }),
    FAILURE_KIND.UNKNOWN,
  )
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { message: 'unauthorized: rate limit' } }),
    FAILURE_KIND.UNKNOWN,
  )
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { message: 'ticket 429 was not found' } }),
    FAILURE_KIND.UNKNOWN,
  )

  // 原 failureText 不变
  assert.equal(failureText(FAILURE_KIND.RATE_LIMITED), '顾问服务限流或配额用尽（429），本轮没有给出意见。')
  assert.equal(
    formatFailureText(FAILURE_KIND.RATE_LIMITED, { retryAfterSeconds: 25 }),
    '顾问服务限流或配额用尽（429），本轮没有给出意见。（建议约 25 秒后重试或切换顾问路由）',
  )
  assert.equal(
    formatFailureText(FAILURE_KIND.RATE_LIMITED, { retryAfterSeconds: 25 }, 'en'),
    'The advisor route was rate-limited (429); no advice was given this turn. (retry in ~25s or switch advisor route)',
  )
  assert.match(
    formatFailureText(FAILURE_KIND.TRUNCATED_OUTPUT, { unclosedThinking: true }),
    /思考链未闭合前达到输出上限.*本轮没有给出意见/,
  )
  assert.match(
    formatFailureText(FAILURE_KIND.TRUNCATED_OUTPUT, { unclosedThinking: true }, 'en'),
    /before closing its thinking block.*no advice was given/,
  )

  assert.equal(formatEmptyOutputFailureText({}, {}), undefined)
  assert.match(
    formatEmptyOutputFailureText({ reasoningObserved: true, reasoningChars: 320 }, undefined),
    /320.*思考链|reasoningEffort/,
  )
  assert.match(
    formatEmptyOutputFailureText({}, { outputTokens: 561 }),
    /561.*思考链|reasoningEffort/,
  )
})

test('requestAdvisor：429 透出 retryAfterSeconds 与带等待秒数的 failureText（finish.error 与抛错均生效）', async () => {
  const streamErrCtx = makeStreamCtx(async function* () {
    yield {
      type: 'finish',
      reason: {
        kind: 'error',
        failure: {
          status: 429,
          message: 'Too Many Requests',
          headers: new Headers({ 'Retry-After': '18' }),
        },
      },
    }
  })
  const res1 = await requestAdvisor(streamErrCtx, {
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    maxTokens: 256,
    payloadText: 'hello',
    signal: new AbortController().signal,
  })
  assert.equal(res1.status, 'unavailable')
  assert.equal(res1.failureKind, FAILURE_KIND.RATE_LIMITED)
  assert.equal(res1.retryAfterSeconds, 18)
  assert.match(res1.failureText, /建议约 18 秒后重试或切换顾问路由/)

  const thrownErr = Object.assign(new Error('rate limit exceeded'), {
    response: { headers: { 'Retry-After': '42s' } },
  })
  const throwCtx = makeStreamCtx(async function* () {}, { prepareError: thrownErr })
  const res2 = await requestAdvisor(throwCtx, {
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    maxTokens: 256,
    payloadText: 'hello',
    signal: new AbortController().signal,
  })
  assert.equal(res2.status, 'unavailable')
  assert.equal(res2.failureKind, FAILURE_KIND.RATE_LIMITED)
  assert.equal(res2.retryAfterSeconds, 42)
  assert.match(res2.failureText, /建议约 42 秒后重试或切换顾问路由/)
})

// --- 4. 多通道端到端：empty_output 提示、诊断日志与隐私断言 ---

test('多通道（tool / final-review / proactive / audit）：仅思考无正文产出统一排查提示，且零思考原文泄漏', async () => {
  const env = makeTempEnv()
  try {
    const baseConfig = normalizeConfig({
      enabled: true,
      provider: ROUTE.provider,
      model: ROUTE.model,
      pilotPreset: '',
      confirmBeforeSend: false,
      finalReview: true,
      routeContract: 'allow-unverified',
      strategy: 'breakthrough',
      reviewEverySteps: 1,
    }).config

    const onlyReasoningCtx = makeStreamCtx(async function* () {
      yield { type: 'reasoning-delta', index: 0, delta: SECRET_COT }
      yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 0, reasoningTokens: 88, totalTokens: 188 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })

    // 1) tool 通道
    const toolSession = { id: 's-tool-cot', header: { delegationDepth: 0, isSeeded: false } }
    seedConversation(env.runtime, toolSession)
    const tool = createTool(onlyReasoningCtx, () => baseConfig, env.runtime)
    const toolRes = await tool.execute(
      { phase: 'final' },
      { agent: { session: toolSession, model: { current: () => MAIN_MODEL } }, signal: new AbortController().signal, modelSelection: MAIN_MODEL },
    )
    assert.equal(toolRes.status, 'invalid_output')
    assert.equal(toolRes.reason, 'empty_output')
    assert.equal(toolRes.failureKind, FAILURE_KIND.UNPARSABLE_OUTPUT)
    assert.match(toolRes.failureText, /88.*思考|reasoningEffort/)
    assert.match(toolRes.failureText, new RegExp(`${SECRET_COT.length}.*思考`))
    const renderedTool = renderResult({ phase: 'final' }, toolRes)[0].text
    assert.equal(renderedTool.includes(SECRET_COT), false)
    assert.equal(JSON.stringify(toolRes).includes(SECRET_COT), false)

    // 2) final-review 通道
    const frAppended = []
    const frSession = {
      id: 's-fr-cot',
      header: { delegationDepth: 0, isSeeded: false },
      append(type, data) { frAppended.push({ type, data }); return { seq: frAppended.length } },
    }
    seedConversation(env.runtime, frSession)
    const frHook = createFinalReviewHook({
      ctx: onlyReasoningCtx,
      readConfig: () => baseConfig,
      routeOf: () => ROUTE,
      runtime: env.runtime,
    })
    await frHook({
      agent: { session: frSession, model: { current: () => MAIN_MODEL }, inject() {} },
      turn: 1,
      signal: new AbortController().signal,
    })
    assert.equal(frAppended.length, 1)
    const frText = frAppended[0].data.content[0].text
    assert.match(frText, /88.*思考|reasoningEffort/)
    assert.equal(frText.includes(SECRET_COT), false)

    // 3) proactive 通道
    const proSession = { id: 's-pro-cot', header: { delegationDepth: 0, isSeeded: false }, append() {} }
    seedConversation(env.runtime, proSession, [
      { seq: 6, type: 'step/end', data: {} },
      { seq: 7, type: 'step/end', data: {} },
    ])
    const proHook = createProactivePreStep({
      ctx: onlyReasoningCtx,
      readConfig: () => ({ ...baseConfig, strategy: 'proactive', reviewEverySteps: 1 }),
      routeOf: () => ROUTE,
      activeForStep: () => true,
      runtime: env.runtime,
    })
    const proDecision = await proHook(
      {
        agent: { session: proSession, model: { current: () => MAIN_MODEL } },
        turn: 1,
        step: 2,
        signal: new AbortController().signal,
        modelSelection: MAIN_MODEL,
        messages: [],
      },
      async () => ({ kind: 'enter', messages: [] }),
    )
    assert.equal(proDecision.messages.length, 1)
    const proText = proDecision.messages[0].content[0].text
    assert.match(proText, /88.*思考|reasoningEffort/)
    assert.equal(proText.includes(SECRET_COT), false)

    // 4) audit 通道：仅思考无正文 → 统一排查提示且零泄漏
    const auditState1 = createAuditState()
    const auditAppended = []
    const auditSession1 = {
      id: 's-audit-empty-cot',
      header: { delegationDepth: 0, isSeeded: false },
      append(type, data) { auditAppended.push({ type, data }); return { seq: auditAppended.length } },
    }
    seedConversation(env.runtime, auditSession1)
    auditState1.mark(auditSession1.id, 60_000)
    auditState1.onHumanMessage(auditSession1.id, 'u1')
    const auditHook1 = createAuditHook({
      ctx: onlyReasoningCtx,
      readConfig: () => baseConfig,
      routeOf: () => ROUTE,
      runtime: env.runtime,
      auditState: auditState1,
    })
    await auditHook1({
      agent: { session: auditSession1, model: { current: () => MAIN_MODEL }, inject() {} },
      turn: 1,
      signal: new AbortController().signal,
    })
    assert.equal(auditAppended.length, 1)
    const auditEmptyText = auditAppended[0].data.content[0].text
    assert.match(auditEmptyText, /88.*思考|reasoningEffort/)
    assert.equal(auditEmptyText.includes(SECRET_COT), false)

    // 5) audit 通道：前导 <think>...</think>\n{valid JSON} 正常解析为结构化 opinion 而非 unstructured
    const auditInjected = []
    const auditState2 = createAuditState()
    const auditSession2 = {
      id: 's-audit-think-json',
      header: { delegationDepth: 0, isSeeded: false },
      append() { return { seq: 1 } },
    }
    seedConversation(env.runtime, auditSession2)
    auditState2.mark(auditSession2.id, 60_000)
    auditState2.onHumanMessage(auditSession2.id, 'u1')
    const auditThinkJsonCtx = makeStreamCtx(async function* () {
      yield { type: 'text-delta', index: 0, text: `<think>${SECRET_COT}</think>\n${VALID_AUDIT_JSON}` }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })
    const auditHook2 = createAuditHook({
      ctx: auditThinkJsonCtx,
      readConfig: () => baseConfig,
      routeOf: () => ROUTE,
      runtime: env.runtime,
      auditState: auditState2,
    })
    await auditHook2({
      agent: { session: auditSession2, model: { current: () => MAIN_MODEL }, inject(msg) { auditInjected.push(msg) } },
      turn: 1,
      signal: new AbortController().signal,
    })
    assert.equal(auditInjected.length, 1, '前导 <think> 剥离后应成功解析并交付结构化 audit 意见')
    assert.equal(auditState2.statusOf(auditSession2.id).state, 'delivered')
    assert.equal(auditInjected[0].content[0].text.includes('Check the retry boundary before shipping.'), true)
    assert.equal(auditInjected[0].content[0].text.includes(SECRET_COT), false)

    // 6) 隐私硬红线：decision-log 与 route-diag.log 绝不含任何思考链原文
    const decisionsRaw = env.readDecisionsRaw()
    const diagRaw = env.readDiagRaw()
    assert.ok(decisionsRaw.length > 0)
    assert.ok(diagRaw.length > 0)
    assert.equal(decisionsRaw.includes(SECRET_COT), false, 'decision-log 不得包含任何思考链原文')
    assert.equal(diagRaw.includes(SECRET_COT), false, 'route-diag.log 不得包含任何思考链原文')
  } finally {
    env.cleanup()
  }
})

test('诊断日志（route_failure）：记录 retryAfterSeconds 与 reasoning 元数据，且绝不含思考链原文', async () => {
  const env = makeTempEnv()
  try {
    const cfg = normalizeConfig({
      enabled: true,
      provider: ROUTE.provider,
      model: ROUTE.model,
      pilotPreset: '',
      confirmBeforeSend: false,
      routeContract: 'allow-unverified',
    }).config

    // 1) 429 带 Retry-After 写入 route_failure
    const session429 = { id: 's-diag-429', header: { delegationDepth: 0, isSeeded: false } }
    seedConversation(env.runtime, session429)
    const ctx429 = makeStreamCtx(async function* () {
      yield {
        type: 'finish',
        reason: { kind: 'error', failure: { status: 429, headers: { 'Retry-After': '33' } } },
      }
    })
    const res429 = await createTool(ctx429, () => cfg, env.runtime).execute(
      { phase: 'final' },
      { agent: { session: session429, model: { current: () => MAIN_MODEL } }, signal: new AbortController().signal, modelSelection: MAIN_MODEL },
    )
    assert.equal(res429.status, 'unavailable')
    assert.equal(res429.failureKind, FAILURE_KIND.RATE_LIMITED)
    assert.match(res429.failureText, /建议约 33 秒后重试/)

    // 2) 未闭合 <think> 撞 max_tokens 写入 route_failure
    const sessionThink = { id: 's-diag-think', header: { delegationDepth: 0, isSeeded: false } }
    seedConversation(env.runtime, sessionThink)
    const ctxThink = makeStreamCtx(async function* () {
      yield { type: 'text-delta', index: 0, text: `<think>${SECRET_COT}` }
      yield { type: 'finish', reason: { kind: 'max_tokens' } }
    })
    const resThink = await createTool(ctxThink, () => cfg, env.runtime).execute(
      { phase: 'final' },
      { agent: { session: sessionThink, model: { current: () => MAIN_MODEL } }, signal: new AbortController().signal, modelSelection: MAIN_MODEL },
    )
    assert.equal(resThink.status, 'truncated')
    assert.match(resThink.failureText, /思考链未闭合前达到输出上限/)
    assert.equal(resThink.failureText.includes(SECRET_COT), false)

    const diagLines = env.readDiagLines()
    const fail429 = diagLines.find(entry => entry.tag === 'route_failure' && entry.data.sessionId === 's-diag-429')
    assert.ok(fail429, '应记录 429 route_failure')
    assert.equal(fail429.data.retryAfterSeconds, 33)

    const failThink = diagLines.find(entry => entry.tag === 'route_failure' && entry.data.sessionId === 's-diag-think')
    assert.ok(failThink, '应记录未闭合思考 route_failure')
    assert.equal(failThink.data.reasoningObserved, true)
    assert.equal(failThink.data.reasoningChars, SECRET_COT.length)
    assert.equal(failThink.data.unclosedThinking, true)

    assert.equal(env.readDiagRaw().includes(SECRET_COT), false)
    assert.equal(env.readDecisionsRaw().includes(SECRET_COT), false)
  } finally {
    env.cleanup()
  }
})

// --- 5. probeAdvisorRoute 测活假绿修复与元数据透传 ---

test('probeAdvisorRoute：剥离前导思考后返回真实预览；空回复不再假绿；429 透传 retryAfterSeconds', async () => {
  // 1) <think>...</think>\nOK → ok: true, replyPreview: 'OK'，不含思考原文
  const thinkOkCtx = makeStreamCtx(async function* () {
    yield { type: 'text-delta', index: 0, text: `<think>${SECRET_COT}</think>\nOK` }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const okRes = await probeAdvisorRoute(thinkOkCtx, { provider: 'custom-gpt', model: 'gpt-6.2-sol' })
  assert.equal(okRes.ok, true)
  assert.equal(okRes.status, 'ok')
  assert.equal(okRes.replyPreview, 'OK')
  assert.equal(JSON.stringify(okRes).includes(SECRET_COT), false)

  // 2) 仅思考无正文（结构化 reasoning-delta）→ ok: false, empty_output_after_reasoning
  const onlyReasoningCtx = makeStreamCtx(async function* () {
    yield { type: 'reasoning-delta', index: 0, delta: SECRET_COT }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const onlyReasoningRes = await probeAdvisorRoute(onlyReasoningCtx, { provider: 'custom-gpt', model: 'gpt-6.2-sol' })
  assert.equal(onlyReasoningRes.ok, false)
  assert.equal(onlyReasoningRes.status, 'invalid_output')
  assert.equal(onlyReasoningRes.reason, 'empty_output_after_reasoning')
  assert.equal(onlyReasoningRes.reasoningObserved, true)
  assert.equal(onlyReasoningRes.reasoningChars, SECRET_COT.length)
  assert.equal(JSON.stringify(onlyReasoningRes).includes(SECRET_COT), false)

  // 3) 仅内联 <think> 无正文 → ok: false, empty_output_after_reasoning
  const inlineEmptyCtx = makeStreamCtx(async function* () {
    yield { type: 'text-delta', index: 0, text: `<think>${SECRET_COT}</think>   ` }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const inlineEmptyRes = await probeAdvisorRoute(inlineEmptyCtx, { provider: 'custom-gpt', model: 'gpt-6.2-sol' })
  assert.equal(inlineEmptyRes.ok, false)
  assert.equal(inlineEmptyRes.status, 'invalid_output')
  assert.equal(inlineEmptyRes.reason, 'empty_output_after_reasoning')
  assert.equal(inlineEmptyRes.reasoningObserved, true)
  assert.equal(inlineEmptyRes.reasoningChars, SECRET_COT.length)
  assert.equal(JSON.stringify(inlineEmptyRes).includes(SECRET_COT), false)

  // 4) 纯空回复（无思考）→ ok: false, empty_probe_output（不再假绿为 'OK'）
  const pureEmptyCtx = makeStreamCtx(async function* () {
    yield { type: 'text-delta', index: 0, text: '   ' }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const pureEmptyRes = await probeAdvisorRoute(pureEmptyCtx, { provider: 'custom-gpt', model: 'gpt-6.2-sol' })
  assert.equal(pureEmptyRes.ok, false)
  assert.equal(pureEmptyRes.status, 'invalid_output')
  assert.equal(pureEmptyRes.reason, 'empty_probe_output')
  assert.equal(pureEmptyRes.reasoningObserved, undefined)

  // 5) 429 带 Retry-After → ok: false 且透传 retryAfterSeconds
  const rateLimitCtx = makeStreamCtx(async function* () {
    yield {
      type: 'finish',
      reason: {
        kind: 'error',
        failure: { status: 429, code: 'RATE_LIMITED', headers: { 'Retry-After': '27' } },
      },
    }
  })
  const rateLimitRes = await probeAdvisorRoute(rateLimitCtx, { provider: 'custom-gpt', model: 'gpt-6.2-sol' })
  assert.equal(rateLimitRes.ok, false)
  assert.equal(rateLimitRes.httpStatus, 429)
  assert.equal(rateLimitRes.retryAfterSeconds, 27)
})
