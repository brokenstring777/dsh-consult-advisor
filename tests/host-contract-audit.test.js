/**
 * 底盘防线 2：DSH 0.3.0-rc.5 真实宿主契约回归（第 2 道防线）。
 *
 * 以 rc.5 真实类型形状覆盖 5 处宿主契约错配：
 * 1) buildConversation + image/offload 事件投影、splitBlocks 全量图片下标计数、attachment.originalDimensions 白名单；
 * 2) advisor-client 真实 StreamChunk：block-start 顶层 blockType、IMAGE_OFFLOAD_REQUIRED 去图降级重试；
 * 3) failure.js 真实 LlmFailure：providerRetryAfterMs 与 LLM_FAILURE_CODES 精确大写码映射；
 * 4) 胶囊「临时问一次」真实 InputActions：captureInsertion() + insertText(text, span) / setDraft(text)，禁用 insertQuote。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { buildConversation, sanitizeImageBlock, splitBlocks } from '../src/conversation.js'
import { requestAdvisor } from '../src/advisor-client.js'
import {
  FAILURE_KIND,
  classifyFailure,
  formatFailureText,
  isClientErrorFailure,
  retryAfterSecondsOf,
} from '../src/failure.js'
import {
  collectText,
  createCordisLikeCtx,
  createReactHarness,
  findNodes,
  flush,
  loadClientModule,
} from './client-harness.mjs'

// ---------------------------------------------------------------------------
// 1) buildConversation + image/offload + originalDimensions
// ---------------------------------------------------------------------------

function makeImage(id, extra = {}) {
  return {
    type: 'image',
    mediaType: 'image/png',
    data: `DATA_${id}`,
    attachment: {
      attachmentId: `att-${id}`,
      bytes: 1234,
      mediaType: 'image/png',
      width: 640,
      height: 480,
      originalDimensions: { width: 1280, height: 960 },
      name: `secret-${id}.png`,
      path: `C:/secret/${id}.png`,
      alt: `secret alt ${id}`,
      exif: { camera: 'secret-body' },
      url: `https://secret.example/${id}`,
      caption: 'secret-caption',
    },
    ...extra,
  }
}

const FORBIDDEN_ATTACHMENT_KEYS = ['name', 'path', 'alt', 'exif', 'url', 'caption']

test('buildConversation + image/offload：user/message(10) 与 tool/result(14) 按 seq + imageIndexes 投影卸载图，未卸载图完整保留', () => {
  const events = [
    {
      type: 'user/message',
      seq: 10,
      data: {
        role: 'user',
        source: { kind: 'user' },
        content: [
          { type: 'text', text: '看看这两张图' },
          makeImage('u0', { alt: 'TOP_SECRET_ALT', url: 'https://top-secret.example/u0' }),
          makeImage('u1'),
        ],
      },
    },
    { type: 'tool/call', seq: 12, data: { turn: 1, step: 1, callId: 'call-1', name: 'screenshot', arguments: '{}' } },
    {
      type: 'tool/result',
      seq: 14,
      data: {
        turn: 1,
        step: 1,
        message: {
          role: 'tool',
          source: { kind: 'tool', callId: 'call-1' },
          content: [
            { type: 'text', text: '截图结果' },
            makeImage('t0'),
            makeImage('t1'),
          ],
        },
      },
    },
    // 后续到达的 image/offload（真实宿主形状：data.targets = [{ seq, imageIndexes }]）
    {
      type: 'image/offload',
      seq: 20,
      data: {
        targets: [
          { seq: 10, imageIndexes: [0] },
          { seq: 14, imageIndexes: [1] },
          { seq: 10, imageIndexes: [0] },
        ],
      },
    },
    // 非法/越界 targets 与下标：必须静默忽略不抛错，也不误伤未卸载的 index 1
    {
      type: 'image/offload',
      seq: 21,
      data: {
        targets: [
          { seq: 10, imageIndexes: [99, -1, '1', null, 1.5] },
          { seq: 14, imageIndexes: [0.5, Number.NaN, Number.POSITIVE_INFINITY] },
          null,
          7,
          'bad-target',
        ],
      },
    },
    { type: 'image/offload', seq: 22, data: { targets: [{ seq: '10', imageIndexes: [1] }, { seq: 10, imageIndexes: '0' }, { seq: 14 }] } },
    { type: 'image/offload', seq: 23, data: null },
    { type: 'image/offload', seq: 24, data: { targets: 'not-an-array' } },
    { type: 'image/offload', seq: 25, data: { targets: [{ seq: Number.NaN, imageIndexes: [0] }] } },
  ]

  const conversation = buildConversation(events)
  assert.equal(conversation.messages.length, 2, '非法 offload 事件不得产生多余消息或抛错')

  const user = conversation.messages[0]
  assert.equal(user.role, 'user')
  assert.equal(user.content, '看看这两张图\n[image (offloaded)]\n[image]')
  assert.equal(user.offloadedImages, 1)
  assert.equal(user.images.length, 1, '仅未卸载的 u1 进入 images')
  const u1 = user.images[0]
  assert.equal(u1.attachment.attachmentId, 'att-u1')
  assert.equal(u1.attachment.width, 640)
  assert.equal(u1.attachment.height, 480)
  assert.deepEqual(u1.attachment.originalDimensions, { width: 1280, height: 960 })
  assert.equal(u1.mediaType, 'image/png')
  assert.equal(u1.data, 'DATA_u1')
  for (const key of FORBIDDEN_ATTACHMENT_KEYS) {
    assert.ok(!(key in u1.attachment), `attachment.${key} 必须继续被剥离`)
  }
  assert.ok(!('alt' in u1) && !('url' in u1), '顶层 alt/url 也必须被剥离')

  const tool = conversation.messages[1]
  assert.equal(tool.role, 'tool')
  assert.equal(tool.name, 'screenshot')
  assert.equal(tool.content, '截图结果\n[image]\n[image (offloaded)]')
  assert.equal(tool.offloadedImages, 1)
  assert.equal(tool.images.length, 1, '仅未卸载的 t0 进入 images')
  const t0 = tool.images[0]
  assert.equal(t0.attachment.attachmentId, 'att-t0')
  assert.equal(t0.attachment.width, 640)
  assert.equal(t0.attachment.height, 480)
  assert.deepEqual(t0.attachment.originalDimensions, { width: 1280, height: 960 })
  for (const key of FORBIDDEN_ATTACHMENT_KEYS) {
    assert.ok(!(key in t0.attachment), `tool attachment.${key} 必须继续被剥离`)
  }
})

test('splitBlocks 的 imageIndex 对所有 image 块从 0 递增（含原有 block.offloaded=true）', () => {
  const result = splitBlocks([
    { type: 'text', text: '混合块' },
    { type: 'image', offloaded: true, attachment: { attachmentId: 'pre-offloaded' } },
    makeImage('count0'),
    makeImage('count1'),
  ], new Set([1]))
  assert.equal(result.text, '混合块\n[image (offloaded)]\n[image (offloaded)]\n[image]')
  assert.equal(result.offloadedImages, 2, '原有 offloaded 与事件下标各计 1 张')
  assert.equal(result.images.length, 1)
  assert.equal(result.images[0].attachment.attachmentId, 'att-count1', '事件下标 1 对应第 2 张 image（count0），被卸载；count1 保留')
})

test('sanitizeImageBlock：originalDimensions 仅保留正安全整数 width/height，非法值静默丢弃', () => {
  const base = { type: 'image', data: 'x', attachment: { attachmentId: 'a' } }
  const ok = sanitizeImageBlock({
    ...base,
    attachment: { ...base.attachment, originalDimensions: { width: 3000, height: 2000, exif: 'x' } },
  })
  assert.deepEqual(ok.attachment.originalDimensions, { width: 3000, height: 2000 })

  for (const bad of [
    null,
    '3000x2000',
    [],
    {},
    { width: 0, height: 2000 },
    { width: 3000, height: -1 },
    { width: 3000.5, height: 2000 },
    { width: Number.MAX_SAFE_INTEGER + 1, height: 2000 },
    { width: '3000', height: 2000 },
    { width: 3000 },
  ]) {
    const clean = sanitizeImageBlock({ ...base, attachment: { ...base.attachment, originalDimensions: bad } })
    assert.equal(clean.attachment.originalDimensions, undefined, `非法 originalDimensions 应丢弃：${JSON.stringify(bad)}`)
  }
})

// ---------------------------------------------------------------------------
// 2) advisor-client 真实 StreamChunk
// ---------------------------------------------------------------------------

function makeAdvisorRequest(overrides = {}) {
  return {
    provider: 'p',
    model: 'm',
    maxTokens: 256,
    payloadText: 'hello',
    signal: new AbortController().signal,
    ...overrides,
  }
}

test('advisor-client：block-start 顶层 blockType=reasoning 在流提前中断时保留 reasoningObserved: true', async () => {
  let prepareCalls = 0
  const ctx = {
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        prepareCalls += 1
        return {
          config: { ...config },
          async *stream() {
            yield { type: 'block-start', index: 0, blockType: 'reasoning' }
            throw new Error('upstream transport reset')
          },
        }
      },
    },
  }
  const result = await requestAdvisor(ctx, makeAdvisorRequest())
  assert.equal(prepareCalls, 1)
  assert.equal(result.status, 'unavailable')
  assert.equal(result.reason, 'stream_failed')
  assert.equal(result.reasoningObserved, true)
})

test('advisor-client：block-start 顶层 blockType=tool-call 立即中止上游流并返回 advisor_emitted_tool_call', async () => {
  let nextCalls = 0
  let iteratorClosed = false
  let capturedSignal
  const ctx = {
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        return {
          config: { ...config },
          stream(options) {
            capturedSignal = options.signal
            return {
              [Symbol.asyncIterator]() {
                return {
                  next() {
                    nextCalls += 1
                    if (nextCalls === 1) {
                      return Promise.resolve({ done: false, value: { type: 'block-start', index: 0, blockType: 'tool-call' } })
                    }
                    return Promise.resolve({ done: false, value: { type: 'text-delta', index: 0, text: 'SHOULD_NOT_BE_READ' } })
                  },
                  return() {
                    iteratorClosed = true
                    return Promise.resolve({ done: true, value: undefined })
                  },
                }
              },
            }
          },
        }
      },
    },
  }
  const result = await requestAdvisor(ctx, makeAdvisorRequest())
  assert.equal(nextCalls, 1, '遇到 block-start tool-call 后不得继续拉取下一块')
  assert.equal(iteratorClosed, true, '应立即关闭上游迭代器')
  assert.equal(capturedSignal.aborted, true, '上游 signal 应被中止')
  assert.equal(capturedSignal.reason, 'advisor_emitted_tool_call')
  assert.equal(result.status, 'invalid_output')
  assert.equal(result.reason, 'advisor_emitted_tool_call')
  assert.equal(result.failureKind, FAILURE_KIND.UNPARSABLE_OUTPUT)
})

test('advisor-client：finish.kind=error + failure.code=IMAGE_OFFLOAD_REQUIRED 触发去图纯文本重试一次并成功返回 imagesOmitted', async () => {
  let prepareCalls = 0
  const dispatched = []
  const ctx = {
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        prepareCalls += 1
        const call = prepareCalls
        return {
          config: { ...config },
          async *stream(options) {
            dispatched.push(options.messages)
            if (call === 1) {
              yield {
                type: 'finish',
                reason: {
                  kind: 'error',
                  failure: { code: 'IMAGE_OFFLOAD_REQUIRED', offloadImages: 2, message: 'image budget exceeded' },
                },
              }
              return
            }
            yield { type: 'text-delta', index: 0, text: 'text-only advice' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const images = [
    { type: 'image', mediaType: 'image/png', data: 'AAAA' },
    { type: 'image', mediaType: 'image/png', data: 'BBBB' },
  ]
  const result = await requestAdvisor(ctx, makeAdvisorRequest({ images, payloadText: 'review this' }))
  assert.equal(prepareCalls, 2, '应触发且只触发一次去图降级重试')
  assert.equal(dispatched.length, 2)
  assert.equal(dispatched[0][0].content.length, 3, '首次请求含文本 + 2 张图')
  assert.equal(dispatched[1][0].content.length, 1, '重试请求仅含文本，已剥离全部图片')
  assert.equal(dispatched[1][0].content[0].type, 'text')
  assert.ok(
    dispatched[1][0].content[0].text.includes('2 image(s) from the conversation were omitted'),
    '重试请求应附加去图说明',
  )
  assert.equal(result.status, 'ok')
  assert.equal(result.text, 'text-only advice')
  assert.equal(result.imagesOmitted, true)
})

// ---------------------------------------------------------------------------
// 3) failure.js 真实 LlmFailure 与 LLM_FAILURE_CODES
// ---------------------------------------------------------------------------

test('failure.js 真实 LlmFailure：providerRetryAfterMs(12500ms) 优先并被精确提取为 13 秒', () => {
  const llmFailure = {
    code: 'RATE_LIMIT',
    status: 429,
    providerRetryAfterMs: 12500,
    message: 'rate limit exceeded',
  }
  assert.equal(retryAfterSecondsOf(llmFailure), 13)
  assert.equal(retryAfterSecondsOf({ providerRetryAfterMs: 12500, retryAfterMs: 100 }), 13, 'providerRetryAfterMs 排在旧毫秒字段之前')
  assert.equal(retryAfterSecondsOf({ retryAfterMs: 1200 }), 2, '旧字段行为保持')
  assert.equal(classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: llmFailure }), FAILURE_KIND.RATE_LIMITED)
})

test('failure.js LLM_FAILURE_CODES 精确大写码映射：同时检查 code 与 failure.code', () => {
  const nonClient = new Map([
    ['RATE_LIMIT', FAILURE_KIND.RATE_LIMITED],
    ['QUOTA', FAILURE_KIND.RATE_LIMITED],
    ['ACCOUNT_QUOTA', FAILURE_KIND.RATE_LIMITED],
    ['SERVER', FAILURE_KIND.SERVER_ERROR],
    ['STREAM_CLOSED', FAILURE_KIND.SERVER_ERROR],
    ['TRANSPORT', FAILURE_KIND.SERVER_ERROR],
    ['TIMEOUT', FAILURE_KIND.TIMEOUT],
    ['ABORTED', FAILURE_KIND.CANCELLED],
    ['NO_ADAPTER', FAILURE_KIND.ROUTE_UNAVAILABLE],
    ['UNKNOWN_MODEL', FAILURE_KIND.ROUTE_UNAVAILABLE],
    ['MODEL_UNSUPPORTED', FAILURE_KIND.ROUTE_UNAVAILABLE],
    ['MISSING_CREDENTIAL', FAILURE_KIND.ROUTE_UNAVAILABLE],
    ['INVALID_CONFIG', FAILURE_KIND.ROUTE_UNAVAILABLE],
    ['INVALID_ADAPTER', FAILURE_KIND.ROUTE_UNAVAILABLE],
    ['REGISTRATION_DISPOSED', FAILURE_KIND.ROUTE_UNAVAILABLE],
    ['EMPTY_RESPONSE', FAILURE_KIND.UNPARSABLE_OUTPUT],
    ['INVALID_RESPONSE', FAILURE_KIND.UNPARSABLE_OUTPUT],
    ['MALFORMED_RESPONSE', FAILURE_KIND.UNPARSABLE_OUTPUT],
    ['INVALID_TOOL_ARGUMENTS', FAILURE_KIND.UNPARSABLE_OUTPUT],
  ])
  for (const [code, expectedKind] of nonClient) {
    assert.equal(
      classifyFailure({ status: 'unavailable', reason: 'provider_error', code }),
      expectedKind,
      `code=${code} 应分类为 ${expectedKind}`,
    )
    assert.equal(
      classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { code } }),
      expectedKind,
      `failure.code=${code} 应分类为 ${expectedKind}`,
    )
    assert.equal(isClientErrorFailure({ code }), false, `isClientErrorFailure(code=${code}) 应为 false`)
    assert.equal(isClientErrorFailure({ failure: { code } }), false, `isClientErrorFailure(failure.code=${code}) 应为 false`)
  }

  const clientCodes = [
    'AUTH',
    'ACCOUNT_SIGN_IN_REQUIRED',
    'ACCOUNT_TOKEN_INVALID',
    'INVALID_CREDENTIAL',
    'CONTENT_REFUSED',
    'CONTEXT_WINDOW_EXCEEDED',
    'INVALID_REQUEST',
    'UNSUPPORTED_CONTENT',
    'UNSUPPORTED_OPTION',
    'UNSUPPORTED_REASONING_EFFORT',
  ]
  for (const code of clientCodes) {
    assert.equal(
      classifyFailure({ status: 'unavailable', reason: 'provider_error', code }),
      FAILURE_KIND.UNKNOWN,
      `客户端码 code=${code} 应分类为 unknown`,
    )
    assert.equal(
      classifyFailure({ status: 'unavailable', reason: 'route_unavailable', failure: { code } }),
      FAILURE_KIND.UNKNOWN,
      `客户端码 failure.code=${code} 应分类为 unknown`,
    )
    assert.equal(isClientErrorFailure({ code }), true, `isClientErrorFailure(code=${code}) 应为 true`)
    assert.equal(isClientErrorFailure({ failure: { code } }), true, `isClientErrorFailure(failure.code=${code}) 应为 true`)
  }

  // 归入客户端/请求错误时仍保留 failureCode 短码尾注
  assert.equal(
    formatFailureText(FAILURE_KIND.UNKNOWN, { failureCode: 'CONTEXT_WINDOW_EXCEEDED' }),
    '顾问调用失败，本轮没有给出意见。（code=CONTEXT_WINDOW_EXCEEDED）',
  )

  // 严格全串相等：小写 / 带前后缀不得命中精确大写码表
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'something_new', code: 'auth' }),
    FAILURE_KIND.ROUTE_UNAVAILABLE,
  )
  assert.equal(isClientErrorFailure({ code: 'AUTH_EXTRA' }), false)
})

test('failure.js 既有优先级不被码表破坏：phaseTimeout/status/显式 HTTP 状态码优先于 LLM 码表', () => {
  assert.equal(classifyFailure({ status: 'timeout', code: 'RATE_LIMIT' }), FAILURE_KIND.TIMEOUT)
  assert.equal(classifyFailure({ status: 'cancelled', code: 'RATE_LIMIT' }), FAILURE_KIND.CANCELLED)
  assert.equal(classifyFailure({ status: 'invalid_output', code: 'RATE_LIMIT' }), FAILURE_KIND.UNPARSABLE_OUTPUT)
  assert.equal(classifyFailure({ status: 'truncated', code: 'RATE_LIMIT' }), FAILURE_KIND.TRUNCATED_OUTPUT)
  assert.equal(classifyFailure({ status: 'cancelled', phaseTimeout: true, code: 'ABORTED' }), FAILURE_KIND.TIMEOUT)
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', code: 'SERVER', httpStatus: 429 }),
    FAILURE_KIND.RATE_LIMITED,
  )
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', code: 'RATE_LIMIT', httpStatus: 503 }),
    FAILURE_KIND.SERVER_ERROR,
  )
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', code: 'RATE_LIMIT', httpStatus: 400 }),
    FAILURE_KIND.UNKNOWN,
  )
  assert.equal(
    classifyFailure({ status: 'unavailable', reason: 'provider_error', failure: { code: 'SERVER', status: 429 } }),
    FAILURE_KIND.RATE_LIMITED,
  )
  assert.equal(isClientErrorFailure({ httpStatus: 429, code: 'AUTH' }), false, '429 优先级高于客户端码表')
  assert.equal(isClientErrorFailure({ httpStatus: 400, code: 'RATE_LIMIT' }), true, '显式 4xx 优先')
})

// ---------------------------------------------------------------------------
// 4) 胶囊「临时问一次」真实 InputActions 契约
// ---------------------------------------------------------------------------

function makeResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return body },
  }
}

function makeCapsuleEnv(options = {}) {
  const harness = createReactHarness()
  const calls = { commands: [], stats: [], mutate: [] }
  const settings = {
    auditPolicy: 'explicit',
    provider: 'p',
    model: 'm',
    reasoningEffort: 'high',
    confirmBeforeSend: false,
    ...(options.settings || {}),
  }
  const form = {
    getSnapshot: () => ({ status: 'ready', writable: true, value: { ...settings } }),
    subscribe: () => () => {},
    async mutate(ops) {
      calls.mutate.push(ops)
      return true
    },
  }
  const fetchImpl = async (url) => {
    const href = String(url)
    calls.stats.push({ url: href })
    if (href.includes('/plugins/consult-advisor/stats')) {
      return makeResponse(200, { ok: true, global: null, session: { totalCalls: 0, activeRequests: [] } })
    }
    return makeResponse(404, { ok: false, status: 'no_endpoint' })
  }
  const globals = { fetch: fetchImpl }
  if (options.navigator !== undefined) globals.navigator = options.navigator
  const mod = loadClientModule(harness.react, globals)
  const ctx = createCordisLikeCtx()
  const registrations = []
  ctx.provide('locale', { getSnapshot: () => ({ active: options.locale || 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', { get: () => form })
  const groups = [{ id: 'p', name: 'Provider P', models: [{ id: 'm', name: 'Model M' }] }]
  const modelsNamespace = { async catalog() { return { ok: true, value: { groups } } } }
  const commandsNamespace = {
    async execute(sessionId, line) {
      calls.commands.push({ sessionId, line })
      return { ok: true, value: {} }
    },
  }
  ctx.provide('remote', { models: modelsNamespace, commands: commandsNamespace })
  ctx.provide('remote.models', modelsNamespace)
  ctx.provide('remote.commands', commandsNamespace)
  ctx.provide('slots', {
    inject: (_name, cb) => cb(),
    register: (meta, component) => {
      registrations.push({ meta, component })
      return () => {}
    },
  })
  mod.apply(ctx)
  const capsule = registrations.find(entry => entry.meta.name === 'conversation.input.right')
  assert.ok(capsule, '应注册输入栏胶囊')
  const props = {
    locked: false,
    sessionId: options.sessionId || 'sess-host-contract',
    useSession: selector => selector({ subagent: null }),
    useProjection: key => {
      if (key === 'consultAdvisorSession') return options.sessionProjection !== undefined ? options.sessionProjection : null
      if (key === 'modelSelection') return options.mainProjection || null
      return null
    },
    ...(options.inputActions !== undefined ? { inputActions: options.inputActions } : {}),
  }
  let tree = harness.render(capsule.component, props)
  const settle = async (times = 2) => {
    for (let i = 0; i < times; i += 1) {
      await flush()
      tree = harness.rerender()
    }
    return tree
  }
  const getPop = () => findNodes(
    tree,
    node => node.props?.['data-pane'] !== undefined && node.props?.className?.includes?.('ca-pop'),
  )[0]
  return {
    harness,
    ctx,
    calls,
    get tree() { return tree },
    settle,
    getPop,
    async open() {
      await settle(2)
      const trigger = findNodes(tree, node => node.type === 'button' && node.props?.className === 'ca-capsule')[0]
      assert.ok(trigger, '应渲染胶囊触发器')
      trigger.props.onClick()
      tree = harness.rerender()
      await settle(2)
      const pop = getPop()
      assert.ok(pop, '应打开弹层')
      return pop
    },
    async after(fn) {
      fn()
      tree = harness.rerender()
      return settle(2)
    },
    close() {
      harness.unmount()
      ctx.dispose()
    },
  }
}

const byAction = (root, action) => findNodes(root, node => node.props?.['data-action'] === action)[0]
const ASK_DRAFT = '/advisor ask p/m --effort high '

test('胶囊临时问一次：真实 insertText(text, span) + captureInsertion() 校验 span.draftRev，成功写入且不抛错', async () => {
  const state = { draft: '', draftRev: 4, captured: 0, inserted: [], quoted: 0, submitted: 0, setDraft: 0 }
  const inputActions = {
    captureInsertion() {
      state.captured += 1
      return { draftRev: state.draftRev, start: state.draft.length, end: state.draft.length }
    },
    insertText(text, span) {
      state.inserted.push({ text, span })
      // 真实 DSH insertText 会校验 TokenSpan.draftRev；不匹配返回 false
      if (span === null || typeof span !== 'object' || span.draftRev !== state.draftRev) return false
      state.draft += text
      state.draftRev += 1
      return true
    },
    setDraft(text) {
      state.setDraft += 1
      state.draft = text
      return undefined
    },
    insertQuote() {
      state.quoted += 1
      return true
    },
    submit() {
      state.submitted += 1
      return true
    },
  }
  const env = makeCapsuleEnv({ sessionProjection: null, inputActions })
  try {
    let pop = await env.open()
    await env.after(() => byAction(pop, 'copy-ask-command').props.onClick())
    pop = env.getPop()
    assert.equal(state.captured, 1, '应调用一次 captureInsertion()')
    assert.equal(state.inserted.length, 1, '应调用一次 insertText(text, span)')
    assert.equal(state.inserted[0].text, ASK_DRAFT)
    assert.deepEqual(state.inserted[0].span, { draftRev: 4, start: 0, end: 0 })
    assert.equal(state.draft, ASK_DRAFT, '命令应写入输入框草稿')
    assert.equal(state.draftRev, 5, '成功写入后 draftRev 递增一次')
    assert.equal(state.setDraft, 0, 'insertText 成功时不得再调用 setDraft')
    assert.equal(state.quoted, 0, '严禁调用 insertQuote')
    assert.equal(state.submitted, 0, '绝不自动发送')
    const notice = findNodes(pop, node => node.props?.['data-ask-notice'] === 'true')[0]
    assert.ok(notice, '写入成功应在行内提示')
    assert.ok(collectText(notice).join('').includes('已填入输入框，补充问题后发送'))
    assert.equal(findNodes(pop, node => node.props?.['data-advisor-ask-draft'] !== undefined).length, 0)
  } finally {
    env.close()
  }
})

test('胶囊临时问一次：无 insertText 时用 setDraft(text)（返回 undefined）成功写入', async () => {
  const calls = { setDraft: [], quoted: 0, submitted: 0 }
  const env = makeCapsuleEnv({
    sessionProjection: null,
    navigator: { clipboard: { async writeText() { throw new Error('不应降级到剪贴板') } } },
    inputActions: {
      captureInsertion() { return { draftRev: 1 } },
      setDraft(text) {
        calls.setDraft.push(text)
        // 真实 setDraft 返回 void（undefined）
      },
      insertQuote() {
        calls.quoted += 1
        return true
      },
      submit() {
        calls.submitted += 1
        return true
      },
    },
  })
  try {
    let pop = await env.open()
    await env.after(() => byAction(pop, 'copy-ask-command').props.onClick())
    pop = env.getPop()
    assert.deepEqual(calls.setDraft, [ASK_DRAFT], 'setDraft 无异常即视为写入成功')
    assert.equal(calls.quoted, 0, '严禁调用 insertQuote')
    assert.equal(calls.submitted, 0, '绝不自动发送')
    const notice = findNodes(pop, node => node.props?.['data-ask-notice'] === 'true')[0]
    assert.ok(notice, '返回 undefined 也应以写入成功提示')
    assert.ok(collectText(notice).join('').includes('已填入输入框，补充问题后发送'))
    assert.equal(findNodes(pop, node => node.props?.['data-advisor-ask-draft'] !== undefined).length, 0, '不应降级为只读命令条')
  } finally {
    env.close()
  }
})

test('胶囊临时问一次：仅有 insertQuote 时绝不调用它，降级到剪贴板', async () => {
  const calls = { quoted: 0, copied: [] }
  const env = makeCapsuleEnv({
    sessionProjection: null,
    navigator: { clipboard: { async writeText(text) { calls.copied.push(text); return true } } },
    inputActions: {
      insertQuote() {
        calls.quoted += 1
        return true
      },
    },
  })
  try {
    let pop = await env.open()
    await env.after(() => byAction(pop, 'copy-ask-command').props.onClick())
    pop = env.getPop()
    assert.equal(calls.quoted, 0, '仅有 insertQuote 时严禁调用（否则被包成 Markdown 引用块无法执行）')
    assert.deepEqual(calls.copied, [ASK_DRAFT], '应降级到 navigator.clipboard.writeText(draft)')
    const notice = findNodes(pop, node => node.props?.['data-ask-notice'] === 'true')[0]
    assert.ok(notice)
    assert.ok(collectText(notice).join('').includes('已复制命令，粘贴到输入框补充问题'))
    assert.equal(findNodes(pop, node => node.props?.['data-advisor-ask-draft'] !== undefined).length, 0)
  } finally {
    env.close()
  }
})

test('胶囊临时问一次：仅有 insertQuote 且无剪贴板时降级只读命令条，仍不调用 insertQuote', async () => {
  let quoted = 0
  const env = makeCapsuleEnv({
    sessionProjection: null,
    navigator: null,
    inputActions: {
      insertQuote() {
        quoted += 1
        return true
      },
    },
  })
  try {
    let pop = await env.open()
    await env.after(() => byAction(env.getPop(), 'copy-ask-command').props.onClick())
    pop = env.getPop()
    assert.equal(quoted, 0, '严禁调用 insertQuote')
    const bar = findNodes(pop, node => node.props?.['data-advisor-ask-draft'] === 'true')[0]
    assert.ok(bar, '应展示只读命令条')
    assert.equal(collectText(bar).join(''), ASK_DRAFT)
  } finally {
    env.close()
  }
})
