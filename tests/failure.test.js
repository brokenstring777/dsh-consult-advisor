import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import {
  FAILURE_KIND,
  FAILURE_KINDS,
  classifyFailure,
  describeFailure,
  failureCode,
  failureText,
  formatEmptyOutputFailureText,
  formatFailureText,
  httpStatusOf,
  isClientErrorFailure,
  isFallbackEligible,
  retryAfterSecondsOf,
  sanitizeFailureCode,
} from '../src/failure.js'
import { requestAdvisor } from '../src/advisor-client.js'
import { buildResult, renderResult } from '../src/result.js'
import { createRuntime } from '../src/runtime.js'
import { createInsights } from '../src/insights.js'
import { CHANNEL, RESPONSE } from '../src/adoption.js'

// --- 分类：六类可判定失败 + unknown ---

test('失败分类：429 → 限流，5xx → 服务错误，其余按显式映射', () => {
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'provider_error', httpStatus: 429 }), FAILURE_KIND.RATE_LIMITED)
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'provider_error', httpStatus: 503 }), FAILURE_KIND.SERVER_ERROR)
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'route_unavailable' }), FAILURE_KIND.ROUTE_UNAVAILABLE)
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'dispatch_failed' }), FAILURE_KIND.ROUTE_UNAVAILABLE)
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'stream_failed' }), FAILURE_KIND.SERVER_ERROR)
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'no_terminal_state' }), FAILURE_KIND.SERVER_ERROR)
  assert.equal(classifyFailure({ status: 'invalid_output' }), FAILURE_KIND.UNPARSABLE_OUTPUT)
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'advisor_emitted_tool_call' }), FAILURE_KIND.UNPARSABLE_OUTPUT)
  assert.equal(classifyFailure({ status: 'cancelled' }), FAILURE_KIND.CANCELLED)
  assert.equal(classifyFailure({ status: 'timeout' }), FAILURE_KIND.TIMEOUT)
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'route_redispatched' }), FAILURE_KIND.ROUTE_UNAVAILABLE)
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'route_unobserved' }), FAILURE_KIND.ROUTE_UNAVAILABLE)
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'advisor_used_native_tool' }), FAILURE_KIND.ROUTE_UNAVAILABLE)
})

test('失败分类：超时优先于取消（两者对用户意义完全不同）', () => {
  // 阶段超时：带 phaseTimeout 标记，即便状态码是 cancelled 也判成超时。
  assert.equal(classifyFailure({ status: 'cancelled', phaseTimeout: true }), FAILURE_KIND.TIMEOUT)
  assert.equal(classifyFailure({ status: 'timeout', cancelled: true }), FAILURE_KIND.TIMEOUT)
  assert.equal(classifyFailure({ status: 'cancelled', cancelled: true }), FAILURE_KIND.CANCELLED)
})

test('失败分类：认不出来的失败也落到 unknown（绝不静默）', () => {
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'something_new' }), FAILURE_KIND.ROUTE_UNAVAILABLE)
  assert.equal(classifyFailure({ status: 'weird_status', reason: 'x' }), FAILURE_KIND.UNKNOWN)
  assert.equal(classifyFailure({}), FAILURE_KIND.UNKNOWN)
})

test('失败分类：HTTP 状态码优先于原因文本', () => {
  // 429 的稳定码就是限流，哪怕原因串里同时有 timeout 字样。
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', code: 'TIMEOUT', httpStatus: 429 }),
    FAILURE_KIND.RATE_LIMITED,
  )
})

test('失败文案：每一类都明说「本轮没有给出意见」（不误读成「顾问认为没问题」）', () => {
  for (const kind of FAILURE_KINDS) {
    const text = failureText(kind)
    assert.ok(text.length > 0, `${kind} 应有文案`)
    assert.ok(text.includes('本轮没有给出意见'), `${kind} 文案应点明本轮没有给出意见：${text}`)
    assert.equal(failureCode(kind), kind === FAILURE_KIND.UNKNOWN ? 'UNKNOWN_FAILURE' : kind.toUpperCase())
    assert.ok(describeFailure(kind).includes('（'))
  }
  // 英文文案同样点明「没有给出意见」。
  assert.ok(failureText(FAILURE_KIND.RATE_LIMITED, 'en').includes('no advice was given'))
})

test('可重试资格（历史名称保留）：只有限流 / 5xx / 路由不可用返回 true', () => {
  assert.equal(isFallbackEligible(FAILURE_KIND.RATE_LIMITED), true)
  assert.equal(isFallbackEligible(FAILURE_KIND.SERVER_ERROR), true)
  assert.equal(isFallbackEligible(FAILURE_KIND.ROUTE_UNAVAILABLE), true)
  assert.equal(isFallbackEligible(FAILURE_KIND.TIMEOUT), false)
  assert.equal(isFallbackEligible(FAILURE_KIND.UNPARSABLE_OUTPUT), false)
  // 截断不可重试：同一份请求重试，还是会撞同一个长度上限。
  assert.equal(isFallbackEligible(FAILURE_KIND.TRUNCATED_OUTPUT), false)
  assert.equal(isFallbackEligible(FAILURE_KIND.CANCELLED), false)
  assert.equal(isFallbackEligible(FAILURE_KIND.UNKNOWN), false)
})

test('截断分类：status=truncated 单列一类，且不被 marker 正则抢走', () => {
  // 撞长度上限 → 截断（不是服务错误、不是超时、不是 unknown）。
  assert.equal(classifyFailure({ status: 'truncated', reason: 'max_tokens' }), FAILURE_KIND.TRUNCATED_OUTPUT)
  assert.equal(classifyFailure({ status: 'truncated', reason: 'response_too_large' }), FAILURE_KIND.TRUNCATED_OUTPUT)
  // reason 里带 5xx 形状的字符也不能把它带偏（分类顺序在 marker 扫描之前）。
  assert.equal(classifyFailure({ status: 'truncated', reason: 'max_tokens', code: '503' }), FAILURE_KIND.TRUNCATED_OUTPUT)
  // 文案要说「本轮没有给出意见」（顾问一个字都没产出），但**不说「调用失败」**。
  const text = failureText(FAILURE_KIND.TRUNCATED_OUTPUT)
  assert.ok(text.includes('本轮没有给出意见'))
  assert.ok(!text.includes('调用失败'))
  assert.ok(text.includes('截断'))
  // 机器码可统计：截断要能与 5xx / 限流分开计数。
  assert.equal(failureCode(FAILURE_KIND.TRUNCATED_OUTPUT), 'TRUNCATED_OUTPUT')
})

test('顾问输出超长：已收集到的正文要保留（不能整段丢掉）', async () => {
  // 造一条超过 MAX_COLLECTED_CHARS（65536）的顾问回复。
  const long = 'x'.repeat(70000)
  const ctx = {
    get: () => undefined,
    logger: { info() {}, warn() {}, error() {} },
    llm: {
      async prepareCall(config) {
        return {
          config: { ...config },
          async *stream() {
            yield { type: 'text-delta', index: 0, text: long }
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
  // 之前这里整段丢弃 → 用户只看到「失败，本轮没有给出意见」。
  // 现在：正文保留、标为截断。
  assert.equal(response.status, 'ok')
  assert.equal(response.truncated, true)
  assert.ok(response.text.length > 0, '已收集到的正文必须保留')
})

// --- 顾问客户端：失败带类别 + 降级路由 ---

function ctxWithStreams(streams) {
  let index = 0
  return {
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        const current = index
        return {
          config: { ...config },
          async *stream() {
            const events = streams[current] ?? streams[streams.length - 1]
            for (const event of events) yield event
          },
        }
      },
    },
    prepare: () => { index += 1 },
  }
}

const BASE_REQUEST = {
  provider: 'custom-gpt',
  model: 'gpt-6.2-sol',
  maxTokens: 256,
  payloadText: 'hello',
  signal: new AbortController().signal,
}

test('顾问客户端：失败结果带 failureKind 与用户可见文案', async () => {
  const ctx = ctxWithStreams([[{ type: 'finish', reason: { kind: 'error', failure: { status: 503, code: 'UNAVAILABLE' } } }]])
  const result = await requestAdvisor(ctx, { ...BASE_REQUEST })
  assert.equal(result.status, 'unavailable')
  assert.equal(result.failureKind, FAILURE_KIND.SERVER_ERROR)
  assert.ok(result.failureText.includes('本轮没有给出意见'))
})

test('顾问客户端：429 归类为限流', async () => {
  const ctx = ctxWithStreams([[{ type: 'finish', reason: { kind: 'error', failure: { status: 429, code: 'RATE_LIMIT' } } }]])
  const result = await requestAdvisor(ctx, { ...BASE_REQUEST })
  assert.equal(result.failureKind, FAILURE_KIND.RATE_LIMITED)
})

test('P1-10 回归：带 activity 句柄时 429 仍归类为限流、保留备用路由换路，且无 HTTP 状态时不写 undefined 键', async () => {
  const runtime = createRuntime()
  const activity = runtime.beginAdvisorActivity({ sessionId: 's-p1-10', channel: 'tool', route: 'custom-gpt/gpt-6.2-sol' })
  const ctx = ctxWithStreams([[{ type: 'finish', reason: { kind: 'error', failure: { status: 429, code: 'RATE_LIMIT' } } }]])
  const result = await requestAdvisor(ctx, { ...BASE_REQUEST, activity })
  assert.equal(result.reason, 'provider_error')
  assert.equal(result.failureKind, FAILURE_KIND.RATE_LIMITED)
  const snap = runtime.activeRequestStats('s-p1-10')[0]
  assert.equal(snap.outcome, 'failed')
  assert.equal(snap.counts.routeStart, 1)
  assert.equal(snap.counts.finish, 1)
  assert.equal(snap.streamEventCount, 1)

  const ctxNoStatus = ctxWithStreams([[{ type: 'finish', reason: { kind: 'error', failure: { code: 'AUX_DISABLED' } } }]])
  const noStatus = await requestAdvisor(ctxNoStatus, { ...BASE_REQUEST })
  assert.equal(Object.prototype.hasOwnProperty.call(noStatus, 'httpStatus'), false)
})

test('P1-9 回归：antigravity 路由的 agyOnEvent 刷新在途活动计数而不伪计流事件', async () => {
  let now = 1000
  const runtime = createRuntime({ now: () => now })
  const activity = runtime.beginAdvisorActivity({ sessionId: 's-agy', channel: 'tool', route: 'antigravity/gemini-4-neon' })
  const ctx = {
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        return {
          config: { ...config },
          async *stream(input) {
            now = 2500
            input.agyOnEvent?.({ kind: 'init' })
            input.agyOnEvent?.({ kind: 'result' })
            yield { type: 'block-start', index: 0, block: { type: 'text' } }
            yield { type: 'text-delta', index: 0, text: 'ok' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const result = await requestAdvisor(ctx, {
    ...BASE_REQUEST,
    provider: 'antigravity',
    model: 'gemini-4-neon',
    routeContract: 'single-dispatch',
    routeTransport: 'cli',
    activity,
  })
  assert.equal(result.status, 'ok')
  const snap = runtime.activeRequestStats('s-agy')[0]
  assert.equal(snap.counts.agy, 2)
  assert.equal(snap.counts.routeStart, 1)
  assert.equal(snap.counts.blockStart, 1)
  assert.equal(snap.streamEventCount, 3)
})

test('降级路由已移除：限流或 5xx 时仅派发一次，不再换备用路由', async () => {
  const seen = []
  const ctx = {
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        seen.push(`${config.provider}/${config.model}`)
        return {
          config: { ...config },
          async *stream() {
            yield { type: 'finish', reason: { kind: 'error', failure: { status: 429, code: 'RATE_LIMIT' } } }
          },
        }
      },
    },
  }
  const result = await requestAdvisor(ctx, {
    ...BASE_REQUEST,
    fallbackRoute: 'other-provider/other-model',
  })
  assert.equal(result.status, 'unavailable')
  assert.equal(result.failureKind, FAILURE_KIND.RATE_LIMITED)
  assert.deepEqual(seen, ['custom-gpt/gpt-6.2-sol'])
  assert.equal(result.fallbackUsed, undefined)
})

test('降级路由：超时与被取消不换路（不把用户等待时间翻倍）', async () => {
  const seen = []
  const ctx = {
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        seen.push(`${config.provider}/${config.model}`)
        return {
          config: { ...config },
          async *stream() {
            yield { type: 'finish', reason: { kind: 'aborted' } }
          },
        }
      },
    },
  }
  const aborted = new AbortController()
  aborted.abort()
  const result = await requestAdvisor(ctx, {
    ...BASE_REQUEST,
    signal: aborted,
    fallbackRoute: 'other-provider/other-model',
  })
  assert.notEqual(result.status, 'ok')
  assert.equal(seen.length, 1, '被取消时不应换路由重试')
})

test('降级路由：没配置就不换路（绝不临时挑一条路由兜底）', async () => {
  const seen = []
  const ctx = {
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        seen.push(`${config.provider}/${config.model}`)
        return {
          config: { ...config },
          async *stream() {
            yield { type: 'finish', reason: { kind: 'error', failure: { status: 503 } } }
          },
        }
      },
    },
  }
  const result = await requestAdvisor(ctx, { ...BASE_REQUEST })
  assert.equal(result.status, 'unavailable')
  assert.equal(seen.length, 1)
  assert.equal(result.fallbackUsed, undefined)
})

test('错误分类：fallbackRoute 已移除，保留 failureKind 分类且永不换路', async () => {
  const seen = []
  const ctx = {
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        seen.push(`${config.provider}/${config.model}`)
        return {
          config: { ...config },
          async *stream() {
            yield {
              type: 'finish',
              reason: { kind: 'error', failure: { status: 429 } },
            }
          },
        }
      },
    },
  }
  const result = await requestAdvisor(ctx, {
    ...BASE_REQUEST,
    fallbackRoute: 'other-provider/other-model',
  })
  assert.equal(result.status, 'unavailable')
  assert.equal(result.failureKind, FAILURE_KIND.RATE_LIMITED)
  assert.equal(seen.length, 1)
  assert.equal(result.fallbackTried, undefined)
})

// --- 工具结果：失败可见 ---

test('工具结果：失败结果带 failureKind 与 failureText（用户看得见）', () => {
  const result = buildResult('unavailable', {
    reason: 'provider_error',
    code: 'UNAVAILABLE',
    failureKind: FAILURE_KIND.SERVER_ERROR,
    route: 'custom-gpt/gpt-6.2-sol',
    durationMs: 120,
  })
  assert.equal(result.status, 'unavailable')
  assert.equal(result.failureKind, FAILURE_KIND.SERVER_ERROR)
  assert.ok(result.failureText.includes('本轮没有给出意见'))
})

test('工具结果渲染：失败时给的是人话 + 机器码，不是裸 JSON', () => {
  const rendered = renderResult({}, {
    status: 'unavailable',
    reason: 'provider_error',
    code: 'UNAVAILABLE',
    failureKind: FAILURE_KIND.SERVER_ERROR,
    failureText: failureText(FAILURE_KIND.SERVER_ERROR),
    route: 'custom-gpt/gpt-6.2-sol',
    durationMs: 120,
  })
  const text = rendered[0].text
  assert.ok(text.includes('本轮没有给出意见'))
  assert.ok(text.includes('kind=server_error'))
  assert.ok(!text.startsWith('{'), '失败不应渲染成裸 JSON')
})

test('工具结果渲染：成功时仍然直接给出顾问建议正文', () => {
  const rendered = renderResult({}, {
    status: 'ok',
    verdict: 'issues_found',
    advice: '1. Check the cache.',
    route: 'p/m',
    durationMs: 2000,
  })
  assert.ok(rendered[0].text.startsWith('[advisor — p/m · 2s]'))
  assert.ok(rendered[0].text.includes('1. Check the cache.'))
})

// --- 决策日志：降级路由切换要留痕 ---

/**
 * 建一个临时目录。
 * @returns {string} 目录路径。
 */
function tempDir() {
  return mkdtempSync(join(tmpdir(), 'advisor-failure-'))
}

/**
 * 建一个把决策日志写到临时文件的观测层。
 * @returns {{insights: object, file: string, dir: string, read: () => object[]}} 观测层与读取助手。
 */
function insightsWithTempLog() {
  const dir = tempDir()
  const file = join(dir, 'decisions.jsonl')
  const insights = createInsights({
    readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: file }),
    now: () => 1_700_000_000_000,
  })
  return {
    insights,
    file,
    dir,
    read: () => {
      if (!existsSync(file)) return []
      return readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .filter(line => line.trim() !== '')
        .map(line => JSON.parse(line))
    },
  }
}

test('决策日志：降级路由切换写一条 fallback 记录（只有路由名与类别，无正文）', () => {
  const { insights, read, dir } = insightsWithTempLog()
  try {
    insights.recordFallback({
      sessionId: 's1',
      channel: CHANNEL.TOOL,
      from: 'custom-gpt/gpt-6.2-sol',
      to: 'other-provider/other-model',
      reason: FAILURE_KIND.RATE_LIMITED,
    })
    const records = read()
    assert.equal(records.length, 1)
    assert.equal(records[0].kind, 'fallback')
    assert.equal(records[0].from, 'custom-gpt/gpt-6.2-sol')
    assert.equal(records[0].to, 'other-provider/other-model')
    assert.equal(records[0].reason, FAILURE_KIND.RATE_LIMITED)
    assert.equal(JSON.stringify(records[0]).includes('advice'), false, '不应带建议正文')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('运行时：recordAdvisorFallback 透传到观测层', () => {
  const recorded = []
  const runtime = createRuntime({
    insights: {
      record: () => {},
      recordFallback: entry => { recorded.push(entry); return 'id' },
      noteResponse: () => {},
      observeEvent: () => {},
      settleTurn: () => {},
      budget: { snapshot: () => undefined, check: () => ({ allowed: true }) },
    },
  })
  runtime.recordAdvisorFallback({ sessionId: 's1', channel: 'tool', from: 'a/b', to: 'c/d', reason: 'rate_limited' })
  assert.equal(recorded.length, 1)
  assert.equal(recorded[0].to, 'c/d')
})

test('决策日志：失败类别进 decision 记录（固定枚举，不含上游原文）', () => {
  const { insights, read, dir } = insightsWithTempLog()
  try {
    insights.record({
      sessionId: 's1',
      channel: CHANNEL.TOOL,
      status: 'unavailable',
      failureKind: FAILURE_KIND.RATE_LIMITED,
    })
    const decision = read().find(entry => entry.kind === 'decision')
    assert.ok(decision, '应有 decision 记录')
    assert.equal(decision.failureKind, FAILURE_KIND.RATE_LIMITED)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Issue #61：sanitizeFailureCode 只接受严格机器码，formatFailureText 仅对 unknown 附加合法短码', () => {
  for (const code of ['INVALID_ATTACHMENT_REF', 'A', 'a-b_c9', 'X'.repeat(64)]) {
    assert.equal(sanitizeFailureCode(code), code)
  }
  for (const bad of [undefined, null, '', 'X'.repeat(65), 'HAS SPACE', 'line\nbreak', '/Users/secret/key', 'code=1', '中文', 42, {}, ['A']]) {
    assert.equal(sanitizeFailureCode(bad), undefined, `非法短码应被丢弃：${String(bad)}`)
  }
  const baseZh = failureText(FAILURE_KIND.UNKNOWN)
  const baseEn = failureText(FAILURE_KIND.UNKNOWN, 'en')
  assert.equal(formatFailureText(FAILURE_KIND.UNKNOWN), baseZh, '未传短码时文案与原先逐字一致')
  assert.equal(formatFailureText(FAILURE_KIND.UNKNOWN, { failureCode: 'bad code /Users/secret' }), baseZh, '非法短码不改变文案')
  assert.equal(
    formatFailureText(FAILURE_KIND.UNKNOWN, { failureCode: 'INVALID_ATTACHMENT_REF' }),
    `${baseZh}（code=INVALID_ATTACHMENT_REF）`,
  )
  assert.equal(
    formatFailureText(FAILURE_KIND.UNKNOWN, { failureCode: 'INVALID_ATTACHMENT_REF' }, 'en'),
    `${baseEn} (code=INVALID_ATTACHMENT_REF)`,
  )
  // 非 unknown 类别不附短码，避免既有文案回归。
  assert.equal(
    formatFailureText(FAILURE_KIND.SERVER_ERROR, { failureCode: 'INVALID_ATTACHMENT_REF' }),
    failureText(FAILURE_KIND.SERVER_ERROR),
  )
})

test('Issue #61：advisor-client 在 provider_error/unknown 下透传 failureCode，绝不回显 failure.message', async () => {
  const secretMessage = 'Image request width must be a positive integer. /Users/secret/key=sk-123'
  const ctx = ctxWithStreams([[{
    type: 'finish',
    reason: { kind: 'error', failure: { code: 'INVALID_ATTACHMENT_REF', message: secretMessage } },
  }]])
  const result = await requestAdvisor(ctx, { ...BASE_REQUEST })
  assert.equal(result.status, 'unavailable')
  assert.equal(result.reason, 'provider_error')
  assert.equal(result.failureKind, 'unknown')
  assert.equal(result.failureCode, 'INVALID_ATTACHMENT_REF')
  assert.ok(result.failureText.includes('code=INVALID_ATTACHMENT_REF'))
  for (const leak of [secretMessage, '/Users/secret', 'sk-123', 'width must be a positive integer']) {
    assert.ok(!result.failureText.includes(leak), `failureText 不得回显 failure.message 片段：${leak}`)
  }

  // 非法 code（含空格/路径）不挂 failureCode，也不附到文案。
  const badCtx = ctxWithStreams([[{
    type: 'finish',
    reason: { kind: 'error', failure: { code: 'not a code /Users/secret/key=sk-123', message: secretMessage } },
  }]])
  const bad = await requestAdvisor(badCtx, { ...BASE_REQUEST })
  assert.equal(bad.failureKind, 'unknown')
  assert.equal(Object.prototype.hasOwnProperty.call(bad, 'failureCode'), false)
  assert.ok(!bad.failureText.includes('code='))
  assert.ok(!bad.failureText.includes('sk-123'))
  assert.ok(!bad.failureText.includes('/Users/secret'))
})

test('Issue #61：runtime.recordAdvisorCall → insights → decision-log 保留合法 failureCode，拒绝自由文本', () => {
  const { insights, file, read, dir } = insightsWithTempLog()
  try {
    const runtime = createRuntime({ insights })
    const base = {
      status: 'provider_error',
      route: 'custom-gpt/gpt-6.2-sol',
      channel: CHANNEL.TOOL,
      failureKind: FAILURE_KIND.UNKNOWN,
    }
    runtime.recordAdvisorCall('s1', { ...base, failureCode: 'INVALID_ATTACHMENT_REF' })
    runtime.recordAdvisorCall('s1', { ...base, failureCode: 'ATTEMPT_CODE_1', physicalOnly: true })
    const badCodes = ['HAS SPACE', '/Users/secret/key=sk-123', 'line\nbreak', 'tab\tcode', 'X'.repeat(65), '']
    for (const failureCode of badCodes) {
      runtime.recordAdvisorCall('s1', { ...base, failureCode })
    }
    const records = read().filter(record => record.kind === 'decision')
    assert.equal(records.length, 2 + badCodes.length)
    assert.equal(records[0].failureCode, 'INVALID_ATTACHMENT_REF')
    assert.equal(records[1].failureCode, 'ATTEMPT_CODE_1')
    assert.equal(records[1].outcome, 'physical_attempt', 'recordPhysicalAttempt 同样透传 failureCode')
    for (const record of records.slice(2)) {
      assert.equal(record.failureCode, undefined, '非法 failureCode 不得落盘')
    }
    const raw = readFileSync(file, 'utf8')
    for (const leak of ['HAS SPACE', '/Users/secret', 'sk-123', 'tab', 'line']) {
      assert.ok(!raw.includes(leak), `decisions.jsonl 不得包含非法短码内容：${leak}`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('采纳语义：none/rewrite 不受失败分类改动影响', () => {
  assert.equal(RESPONSE.NONE, 'none')
  assert.equal(RESPONSE.REWRITE, 'rewrite')
  assert.equal(RESPONSE.WRITE, 'write')
})

test('安全审查回归 #13：字符串状态码 401、无数字状态码鉴权/未知错误不换备用路由，去图重试要求明确 400 或明确错误码', async () => {
  const noFallbackFailures = [
    ['string-401', { status: '401', message: 'invalid key' }],
    ['string-403', { statusCode: '403' }],
    ['msg-unauthorized', { message: 'unauthorized' }],
    ['code-forbidden', { code: 'FORBIDDEN' }],
    ['no-status-provider-error', { message: 'opaque upstream failure' }],
  ]
  for (const [label, failure] of noFallbackFailures) {
    const seen = []
    const ctx = {
      get: () => undefined,
      llm: {
        async prepareCall(config) {
          seen.push(`${config.provider}/${config.model}`)
          return {
            config: { ...config },
            async *stream() {
              yield { type: 'finish', reason: { kind: 'error', failure } }
            },
          }
        },
      },
    }
    const result = await requestAdvisor(ctx, {
      ...BASE_REQUEST,
      fallbackRoute: 'other-provider/other-model',
    })
    assert.equal(result.status, 'unavailable', `${label} 应返回 unavailable`)
    assert.equal(seen.length, 1, `${label} 不得触发备用路由整包重发，实际调用：${seen.join(',')}`)
    assert.equal(result.fallbackUsed, undefined)
  }

  // fallbackRoute 已移除：即使上游返回 429/503 也不再换路重试。
  for (const [label, failure] of [
    ['string-429', { status: '429' }],
    ['string-503', { status: '503' }],
  ]) {
    const seen = []
    const ctx = {
      get: () => undefined,
      llm: {
        async prepareCall(config) {
          seen.push(`${config.provider}/${config.model}`)
          return {
            config: { ...config },
            async *stream() {
              yield { type: 'finish', reason: { kind: 'error', failure } }
            },
          }
        },
      },
    }
    const result = await requestAdvisor(ctx, {
      ...BASE_REQUEST,
      fallbackRoute: 'other-provider/other-model',
    })
    assert.equal(result.status, 'unavailable', `${label} 不再换路`)
    assert.equal(seen.length, 1)
  }

  // 去图重试要求明确 400 或明确不支持图片错误码；无状态码且无错误码的普通错误不得去图重试
  let ambiguousCalls = 0
  const ambiguousCtx = {
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        ambiguousCalls += 1
        return {
          config: { ...config },
          async *stream() {
            yield { type: 'finish', reason: { kind: 'error', failure: { message: 'image input not supported' } } }
          },
        }
      },
    },
  }
  const ambRes = await requestAdvisor(ambiguousCtx, {
    ...BASE_REQUEST,
    images: [{ type: 'image', mediaType: 'image/png', data: 'AAAA' }],
  })
  assert.equal(ambRes.status, 'unavailable')
  assert.equal(ambiguousCalls, 1, '无明确 400 且无明确错误码时不得自动去图重试')

  // 有明确字符串 '400' 或明确错误码 UNSUPPORTED_IMAGE 时允许去图重试一次
  let explicitCalls = 0
  const explicitCtx = {
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        explicitCalls += 1
        return {
          config: { ...config },
          async *stream() {
            if (explicitCalls === 1) {
              yield { type: 'finish', reason: { kind: 'error', failure: { status: '400', message: 'vision not supported' } } }
              return
            }
            yield { type: 'text-delta', index: 0, text: 'ok-text-only' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const expRes = await requestAdvisor(explicitCtx, {
    ...BASE_REQUEST,
    images: [{ type: 'image', mediaType: 'image/png', data: 'AAAA' }],
  })
  assert.equal(expRes.status, 'ok')
  assert.equal(expRes.imagesOmitted, true)
  assert.equal(explicitCalls, 2)
})

test('复核回归 #1：prepareCall / prepared.stream / stream 迭代三条抛错出口均拦截无状态码 4xx 与小写错误码换路', async () => {
  const clientErrors = [
    ['msg-unauthorized', () => Object.assign(new Error('unauthorized'), {})],
    ['code-forbidden-lower', () => Object.assign(new Error('denied'), { code: 'forbidden' })],
    ['code-invalid-api-key-lower', () => Object.assign(new Error('bad key'), { code: 'invalid_api_key' })],
    ['nested-error-forbidden', () => Object.assign(new Error('req failed'), { error: { code: 'forbidden', message: 'access denied' } })],
  ]

  for (const exit of ['prepareCall', 'dispatch', 'stream']) {
    for (const [label, makeErr] of clientErrors) {
      const seen = []
      const ctx = {
        get: () => undefined,
        llm: {
          async prepareCall(config) {
            seen.push(`${config.provider}/${config.model}`)
            if (exit === 'prepareCall') throw makeErr()
            return {
              config: { ...config },
              stream() {
                if (exit === 'dispatch') throw makeErr()
                return (async function* () {
                  throw makeErr()
                })()
              },
            }
          },
        },
      }
      const res = await requestAdvisor(ctx, {
        ...BASE_REQUEST,
        fallbackRoute: 'backup/model-b',
      })
      assert.equal(seen.length, 1, `${exit}/${label} 不得触发备用路由整包重发`)
      assert.equal(res.fallbackUsed, undefined, `${exit}/${label} 不得使用备用路由`)
      assert.equal(res.failureKind, FAILURE_KIND.UNKNOWN, `${exit}/${label} 应归类为不可换路`)
    }
  }

  // fallbackRoute 已移除：503 抛错也仅派发一次。
  let calls = 0
  const retryCtx = {
    get: () => undefined,
    llm: {
      async prepareCall() {
        calls += 1
        throw Object.assign(new Error('service unavailable'), { status: 503 })
      },
    },
  }
  const errRes = await requestAdvisor(retryCtx, { ...BASE_REQUEST, fallbackRoute: 'backup/model-b' })
  assert.equal(errRes.status, 'unavailable')
  assert.equal(errRes.failureKind, FAILURE_KIND.SERVER_ERROR)
  assert.equal(calls, 1)
})

test('P0-07 实测回归：仅在 message 开头携带 HTTP 状态码的 SDK 错误能准确提取 httpStatus 且正确分流换路', async () => {
  // 1) "401 token is required"（实测 MiniMax 网关错误形状）：提取 401，判客户端错误，绝不换路重发。
  assert.equal(httpStatusOf({ message: '401 token is required' }), 401)
  assert.equal(isClientErrorFailure({ failure: { message: '401 token is required' } }), true)
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { message: '401 token is required' } }), FAILURE_KIND.UNKNOWN)

  // 2) "429 ..." / "503 ..."（无数字 status 字段但有协议前缀）：提取状态码并归类为可换路。
  assert.equal(httpStatusOf({ message: '429 Too Many Requests' }), 429)
  assert.equal(httpStatusOf({ message: 'HTTP/1.1 503 Service Unavailable' }), 503)
  assert.equal(httpStatusOf({ error: { status: 502 } }), 502)
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { message: '429 Too Many Requests' } }), FAILURE_KIND.RATE_LIMITED)
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { message: '503 Service Unavailable' } }), FAILURE_KIND.SERVER_ERROR)

  // 3) 防误报：正文中间的数字绝不误提取为 HTTP 状态码。
  assert.equal(httpStatusOf({ message: 'failed near line 500 while parsing' }), undefined)
  assert.equal(httpStatusOf({ message: 'ticket 429 was not found' }), undefined)

  // 4) fallbackRoute 已移除：503 错误仍准确分类为 SERVER_ERROR 且只派发一次。
  let seen = 0
  const ctx = {
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        seen += 1
        return {
          config: { ...config },
          async *stream() {
            yield { type: 'finish', reason: { kind: 'error', failure: { message: '503 Service Unavailable' } } }
          },
        }
      },
    },
  }
  const res = await requestAdvisor(ctx, { ...BASE_REQUEST, fallbackRoute: 'backup/model-b' })
  assert.equal(res.status, 'unavailable')
  assert.equal(res.failureKind, FAILURE_KIND.SERVER_ERROR)
  assert.equal(seen, 1)
})

test('C3 回归：无数字 429 的限流消息分类、Retry-After 提取与格式化文案', () => {
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { message: 'Too Many Requests' } }),
    FAILURE_KIND.RATE_LIMITED,
  )
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { message: 'quota exhausted' } }),
    FAILURE_KIND.RATE_LIMITED,
  )
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { message: 'RESOURCE_EXHAUSTED' } }),
    FAILURE_KIND.RATE_LIMITED,
  )
  // 401/403/400 与裸数字 429 绝不误判为限流
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', httpStatus: 403, failure: { message: 'rate limit exceeded' } }),
    FAILURE_KIND.UNKNOWN,
  )
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { message: 'error in line 429' } }),
    FAILURE_KIND.UNKNOWN,
  )

  assert.equal(retryAfterSecondsOf({ headers: { 'retry-after': '15s' } }), 15)
  assert.equal(retryAfterSecondsOf({ retryAfterMs: 1200 }), 2)
  assert.equal(retryAfterSecondsOf({ retryAfterSeconds: 9999 }), 3600)
  assert.equal(retryAfterSecondsOf({ retryAfterSeconds: 0 }), undefined)

  assert.equal(
    formatFailureText(FAILURE_KIND.RATE_LIMITED, { retryAfterSeconds: 15 }),
    `${failureText(FAILURE_KIND.RATE_LIMITED)}（建议约 15 秒后重试或切换顾问路由）`,
  )
  assert.match(
    formatFailureText(FAILURE_KIND.TRUNCATED_OUTPUT, { unclosedThinking: true }),
    /思考链未闭合前达到输出上限/,
  )
  assert.match(
    formatEmptyOutputFailureText({ reasoningObserved: true, reasoningChars: 240 }, { outputTokens: 120 }),
    /120.*240.*思考链|reasoningEffort/,
  )
  assert.equal(formatEmptyOutputFailureText({}, {}), undefined)
})
