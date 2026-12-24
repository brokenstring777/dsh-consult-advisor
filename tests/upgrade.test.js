import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

import { parseAdvisorCommand, renderAdvisorStatus } from '../src/advisor-command.js'
import { requestAdvisor } from '../src/advisor-client.js'
import { parseAdvisorOutput } from '../src/advisor-protocol.js'
import { normalizeConfig, isSameModel, matchesMainModel } from '../src/config.js'
import { buildConversation } from '../src/conversation.js'
import { IMAGE_REVIEW_RULE, NO_IMAGE_REVIEW_RULE, advisorBrevityHint, buildAdvisorPolicy, mainModelSection } from '../src/policy.js'
import { PROACTIVE_SOURCE_KIND, buildProactiveNoticeMessage, createProactivePreStep } from '../src/proactive.js'
import { PROBE_ROUTE_PATH, STATS_ROUTE_PATH, probeAdvisorRoute, registerProbeRoute, registerStatsRoute } from '../src/probe.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'
import { Config, apply } from '../index.js'

test('双档策略提示词：minimax 保持原味，breakthrough 覆盖全场景并放宽解题输出形态', () => {
  const classicMain = mainModelSection('minimax')
  assert.ok(classicMain.includes('Before acting'))
  assert.ok(classicMain.includes('believe the task is done'))

  const brkMain = mainModelSection('breakthrough')
  assert.ok(brkMain.includes('academic writing'))
  assert.ok(brkMain.includes('slides/PPT'))
  assert.ok(brkMain.includes('phase: "solve"'))

  const classicAdvisor = buildAdvisorPolicy('general', 'review')
  assert.ok(classicAdvisor.includes('no code fences'))

  const brkAdvisor = buildAdvisorPolicy('general', 'breakthrough')
  assert.ok(brkAdvisor.includes('short code blocks are allowed'))
  assert.ok(brkAdvisor.includes('Core diagnosis or judgment'))

  assert.ok(advisorBrevityHint(1024, 'breakthrough').includes('under 430 words'))
  assert.ok(buildAdvisorPolicy('probe').includes('OK'))
})

test('stripFence 仅剥离包裹整段的单个外层围栏，保留正文内部的多个代码块', () => {
  const singleWrapped = '```markdown\n1. Diagnosis\nAll good.\n```'
  const res1 = parseAdvisorOutput(singleWrapped)
  assert.equal(res1.ok, true)
  assert.equal(res1.text, '1. Diagnosis\nAll good.')

  const withInnerBlocks = '```js\nconst a = 1\n```\n\nExplanation here.\n\n```js\nconst b = 2\n```'
  const res2 = parseAdvisorOutput(withInnerBlocks)
  assert.equal(res2.ok, true)
  assert.equal(res2.text, withInnerBlocks)
})

test('跨厂商多模态降级：不支持图片的顾问模型自动剥离图片降级纯文本重试一次', async () => {
  const calls = []
  const ctx = {
    llm: {
      async prepareCall() {
        return {
          config: {},
          stream(req) {
            calls.push(req)
            return (async function* () {
              if (calls.length === 1) {
                yield {
                  type: 'finish',
                  reason: {
                    kind: 'error',
                    failure: { status: 400, code: 'INVALID_ARGUMENT', message: 'Model does not support image input' },
                  },
                }
                return
              }
              yield { type: 'text-delta', index: 0, text: 'Fallback text-only guidance.' }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      },
    },
  }

  const res = await requestAdvisor(ctx, {
    provider: 'custom-text-only',
    model: 'text-pro',
    maxTokens: 512,
    payloadText: `Please check this slide.\n\n${IMAGE_REVIEW_RULE}`,
    images: [{ type: 'image', mimeType: 'image/png', data: 'abc' }],
    signal: new AbortController().signal,
  })
  assert.equal(res.status, 'ok')
  assert.equal(res.imagesOmitted, true)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].messages[0].content.length, 2)
  assert.equal(calls[1].messages[0].content.length, 1)
  assert.ok(calls[1].messages[0].content[0].text.includes('1 image(s)'))
  assert.ok(calls[0].messages[0].content[0].text.includes(IMAGE_REVIEW_RULE), '首发带图规则')
  const retryText = calls[1].messages[0].content[0].text
  assert.ok(retryText.includes(NO_IMAGE_REVIEW_RULE), '去图重试必须追加无图规则')
  assert.ok(!retryText.includes(IMAGE_REVIEW_RULE), '去图重试不得残留看图规则')
  assert.ok(retryText.includes('Please check this slide.'), '原正文保留')
})

test('probeAdvisorRoute 连通测活：未配置、成功、上游错误', async () => {
  const unconfigured = await probeAdvisorRoute({}, { provider: '', model: '' })
  assert.equal(unconfigured.ok, false)
  assert.equal(unconfigured.status, 'not_configured')

  const okCtx = {
    llm: {
      async prepareCall() {
        return {
          config: {},
          stream() {
            return (async function* () {
              yield { type: 'text-delta', index: 0, text: 'OK' }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      },
    },
  }
  const ok = await probeAdvisorRoute(okCtx, { provider: 'custom-gpt', model: 'gpt-6.2-sol' })
  assert.equal(ok.ok, true)
  assert.equal(ok.replyPreview, 'OK')

  const failCtx = {
    llm: {
      async prepareCall() {
        return {
          config: {},
          stream() {
            return (async function* () {
              yield { type: 'finish', reason: { kind: 'error', failure: { status: 401, code: 'UNAUTHORIZED' } } }
            })()
          },
        }
      },
    },
  }
  const fail = await probeAdvisorRoute(failCtx, { provider: 'custom-gpt', model: 'gpt-6.2-sol' })
  assert.equal(fail.ok, false)
  assert.equal(fail.code, 'UNAUTHORIZED')
  assert.equal(fail.httpStatus, 401)
})

test('registerProbeRoute 注册 POST /plugins/consult-advisor/test 并校验方法与来源', async () => {
  let registeredRoute
  const ctx = {
    inject(deps, cb) {
      if (deps.includes('webServer')) {
        cb({
          webServer: {
            register(route) {
              registeredRoute = route
              return () => {}
            },
          },
        })
      }
    },
    llm: {
      async prepareCall(req) {
        return {
          config: {},
          stream() {
            return (async function* () {
              yield { type: 'text-delta', index: 0, text: `OK:${req.model}` }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      },
    },
  }
  let clockMs = 1_700_000_000_000
  const probeConfig = normalizeConfig({
    enabled: true,
    provider: 'gpt',
    model: 'gpt-6.2-sol',
    fallbackRoute: 'backup/model-b',
  }).config
  const dispose = registerProbeRoute(
    ctx,
    () => probeConfig,
    {
      now: () => clockMs, rateMax: 2, rateWindowMs: 60_000,
      readSessionConfig: id => (id === 's1' ? probeConfig : undefined),
    },
  )
  assert.equal(registeredRoute.path, PROBE_ROUTE_PATH)

  const invoke = async (method, headers, bodyText) => {
    const req = new EventEmitter()
    req.method = method
    req.socket = { remoteAddress: '127.0.0.1' }
    req.headers = headers
    let destroyed = false
    req.destroy = () => { destroyed = true }
    let statusCode
    let resHeaders = {}
    let rawBody = ''
    const res = {
      writableEnded: false,
      writeHead(code, hdrs) { statusCode = code; resHeaders = hdrs ?? {} },
      end(chunk) { rawBody += chunk ?? ''; this.writableEnded = true },
    }
    const pending = registeredRoute.handler(req, res)
    if (bodyText !== undefined) req.emit('data', Buffer.from(bodyText, 'utf8'))
    req.emit('end')
    await pending
    return { statusCode, headers: resHeaders, body: JSON.parse(rawBody), destroyed }
  }

  // 拒绝 GET（带合法回环 Host 时走方法校验返回 405）
  const getRes = await invoke('GET', { host: '127.0.0.1:3000' })
  assert.equal(getRes.statusCode, 405)
  assert.equal(getRes.headers['X-Content-Type-Options'], 'nosniff')

  // 拒绝 cross-site、非回环 Host、以及缺 Origin 的 POST
  const csrfRes = await invoke('POST', { 'sec-fetch-site': 'cross-site', origin: 'http://127.0.0.1:3000' }, '{}')
  assert.equal(csrfRes.statusCode, 403)
  const missingOriginRes = await invoke('POST', {}, '{}')
  assert.equal(missingOriginRes.statusCode, 403)
  const badHostRes = await invoke('POST', { host: 'evil.example:3000', origin: 'http://127.0.0.1:3000' }, '{}')
  assert.equal(badHostRes.statusCode, 403)

  // 请求体超限时返回 413 并断流
  const hugeRes = await invoke('POST', { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' }, 'x'.repeat(9000))
  assert.equal(hugeRes.statusCode, 413)
  assert.equal(hugeRes.destroyed, true)

  // 拒绝客户端覆盖到未配置的任意 provider/model
  const rogueRouteRes = await invoke(
    'POST',
    { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' },
    JSON.stringify({ sessionId: 's1', provider: 'other-provider', model: 'expensive-model' }),
  )
  assert.equal(rogueRouteRes.statusCode, 403)
  assert.equal(rogueRouteRes.body.reason, 'route_not_allowed')

  // 限流已前移至读 body 之前，上述两次合法来源 POST（413 与 403）已计入当前滑窗；推进窗口后再测正常路径与限流恢复
  clockMs += 61_000

  // 合法 POST（命中已配置主路由与已配置降级路由）
  const okRes = await invoke('POST', { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' }, JSON.stringify({ sessionId: 's1', provider: 'gpt', model: 'gpt-6.2-sol' }))
  assert.equal(okRes.statusCode, 200)
  assert.equal(okRes.body.ok, true)
  assert.equal(okRes.body.replyPreview, 'OK:gpt-6.2-sol')

  // 已删除 fallbackRoute：备用路由不再在测活白名单内，返回 403。
  const fallbackRes = await invoke('POST', { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' }, JSON.stringify({ sessionId: 's1', provider: 'backup', model: 'model-b' }))
  assert.equal(fallbackRes.statusCode, 403)
  assert.equal(fallbackRes.body.reason, 'route_not_allowed')

  // 触发滑窗限流（rateMax=2），返回 Retry-After，窗口过去后恢复
  const limitedRes = await invoke('POST', { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' }, '{}')
  assert.equal(limitedRes.statusCode, 429)
  assert.equal(limitedRes.body.reason, 'rate_limited')
  assert.ok(Number(limitedRes.headers['Retry-After']) >= 1)
  clockMs += 61_000
  const recoveredRes = await invoke('POST', { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' }, JSON.stringify({ sessionId: 's1' }))
  assert.equal(recoveredRes.statusCode, 200)

  dispose()
})

test('tool 在 breakthrough 策略下默认 compact、限额 2 次，且拦截主模型=顾问模型自问', async () => {
  const seenSystems = []
  const ctx = {
    llm: {
      async prepareCall() {
        return {
          config: {},
          stream(req) {
            seenSystems.push(req.system)
            return (async function* () {
              yield { type: 'text-delta', index: 0, text: '1. Core diagnosis: use compact.' }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      },
    },
  }
  const runtime = createRuntime()
  const { config } = normalizeConfig({
    enabled: true,
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    strategy: 'breakthrough',
    confirmBeforeSend: false,
  })
  const observe = () => ({
    turn: 1,
    overflow: false,
    events: [
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Help me design my PPT outline' }] } },
    ],
  })
  const tool = createTool(ctx, () => config, runtime, observe)
  const agent = { session: { id: 's-tool', header: { delegationDepth: 0, isSeeded: false } } }
  const signal = new AbortController().signal

  // 主模型 == 顾问模型 → 拒绝
  const same = await tool.execute({ phase: 'solve' }, {
    agent,
    signal,
    modelSelection: { provider: 'custom-gpt', model: 'gpt-6.2-sol' },
  })
  assert.equal(same.status, 'not_applicable')
  assert.equal(same.reason, 'same_model_as_main')

  // 正常异构调用 1 & 2 成功，第 3 次触发 breakthroughMaxPerTurn=2
  const r1 = await tool.execute({ phase: 'solve', focus: 'structure trade-off' }, {
    agent,
    signal,
    modelSelection: { provider: 'antigravity', model: 'gemini-4-neon' },
  })
  assert.equal(r1.status, 'ok')
  assert.ok(seenSystems[0].includes('short code blocks are allowed'))

  const r2 = await tool.execute({ phase: 'decide', focus: 'option A vs B' }, {
    agent,
    signal,
    modelSelection: { provider: 'antigravity', model: 'gemini-4-neon' },
  })
  assert.equal(r2.status, 'ok')

  const r3 = await tool.execute({ phase: 'final' }, {
    agent,
    signal,
    modelSelection: { provider: 'antigravity', model: 'gemini-4-neon' },
  })
  assert.equal(r3.status, 'turn_limit')
})

test('parseAdvisorCommand 支持 test 子命令，matchesMainModel 与 isSameModel 边界正确', () => {
  assert.deepEqual(parseAdvisorCommand('test'), { action: 'test' })
  assert.deepEqual(parseAdvisorCommand('PING'), { action: 'test' })
  assert.equal(isSameModel({ provider: 'Antigravity', model: 'gemini-4-neon' }, { provider: 'antigravity', model: 'gemini-4-neon' }), true)
  assert.equal(isSameModel({ provider: 'antigravity', model: 'gemini-4-neon' }, { provider: 'custom-gpt', model: 'gpt-6.2-sol' }), false)
  assert.equal(matchesMainModel({ provider: 'a', model: 'b' }, { scope: 'selected', mainModels: ['a/b'] }), true)
  assert.equal(matchesMainModel({ provider: 'a', model: 'c' }, { scope: 'selected', mainModels: ['a/b'] }), false)
  assert.equal(matchesMainModel({ provider: 'a', model: 'c' }, { scope: 'selected', mainModels: ['a/b'] }, { provider: 'a', model: 'override' }), false, '会话模型配置不再绕过全局主模型筛选')
  assert.ok(renderAdvisorStatus({ enabled: true, provider: 'p', model: 'm', strategy: 'proactive', reviewEverySteps: 8 }, true).includes('every 8 steps'))
})

test('定时巡检（proactive）：隐藏工具、每 N 步自动注入 notice，且出错时 fail-open 不阻塞主循环', async () => {
  assert.ok(JSON.stringify(Config.toJSON()).includes('"reviewEverySteps"'))
  assert.ok(mainModelSection('proactive', 6).includes('every 6 steps'))

  let advisorCalls = 0
  let shouldFail = false
  let advisorCommand
  const listeners = new Map()
  const includedRegistries = []
  const agentsMap = new Map()
  const ctx = {
    get: () => undefined,
    agents: {
      list: () => [...agentsMap.values()],
      get: id => agentsMap.get(id),
    },
    tools: {
      include(reg) { includedRegistries.push(reg); return () => {} },
    },
    commands: { register: def => { advisorCommand = def; return () => {} } },
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(fn)
      return () => {}
    },
    llm: {
      async prepareCall() {
        advisorCalls += 1
        return {
          config: {},
          stream() {
            return (async function* () {
              if (shouldFail) {
                yield { type: 'finish', reason: { kind: 'error', failure: { status: 503, code: 'UNAVAILABLE' } } }
                return
              }
              yield { type: 'text-delta', index: 0, text: '1. Requirements met so far.\n2. Risk: verify edge case X.' }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      },
    },
    logger: { info() {}, warn() {}, error() {} },
  }

  apply(ctx, {
    enabled: true,
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    strategy: 'proactive',
    reviewEverySteps: 3,
    confirmBeforeSend: false,
  })

  const session = { id: 's-pro', header: { delegationDepth: 0, isSeeded: false } }
  const mainSel = { provider: 'antigravity', model: 'gemini-4-neon' }
  const agent = { session, model: { current: () => mainSel } }
  agentsMap.set(session.id, agent)
  for (const fn of listeners.get('agent/created') ?? []) await fn({ agent })
  assert.equal((await advisorCommand.handler({ agent, rawInput: ' custom-gpt/gpt-6.2-sol' })).kind, 'success')
  assert.equal((await advisorCommand.handler({ agent, rawInput: ' session strategy proactive' })).kind, 'success')
  assert.equal((await advisorCommand.handler({ agent, rawInput: ' session on' })).kind, 'success')

  // proactive 模式下工具对主模型隐藏
  assert.equal(includedRegistries.length, 1)
  assert.deepEqual(includedRegistries[0].getAll(agent), [])

  const onEvent = (s, e) => {
    for (const fn of listeners.get('session/event') ?? []) fn(s, e)
  }
  const onPreStep = (listeners.get('agent/pre-step') ?? [])[0]
  assert.ok((listeners.get('session/event')?.length ?? 0) > 0 && onPreStep)

  // 写入首条人工消息 + 助手产出，再模拟 2 步完成（尚未到 3 步）
  onEvent(session, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Refactor module A' }] } })
  onEvent(session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Working on step 1...' }] } } })
  onEvent(session, { type: 'step/end', data: {} })
  onEvent(session, { type: 'step/end', data: {} })

  const beforeDue = await onPreStep({ agent, step: 2, signal: new AbortController().signal, modelSelection: mainSel }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(beforeDue.messages.length, 0)
  assert.equal(advisorCalls, 0)

  // 第 3 步完成 → 触发定时巡检，注入 plugin:consult-advisor notice 消息
  onEvent(session, { type: 'step/end', data: {} })
  const onDue = await onPreStep({ agent, step: 3, signal: new AbortController().signal, modelSelection: mainSel }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(advisorCalls, 1)
  assert.equal(onDue.messages.length, 1)
  assert.equal(onDue.messages[0].role, 'user')
  assert.equal(onDue.messages[0].source.kind, PROACTIVE_SOURCE_KIND)
  assert.equal(onDue.messages[0].source.form, 'notice')
  assert.ok(onDue.messages[0].content[0].text.includes('Advisor reviewed'))
  assert.ok(onDue.messages[0].content[0].text.includes('verify edge case X'))

  // 巡检后步数已清零，紧接着的下一步不会重复触发
  const rightAfter = await onPreStep({ agent, step: 4, signal: new AbortController().signal, modelSelection: mainSel }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(rightAfter.messages.length, 0)
  assert.equal(advisorCalls, 1)

  // buildConversation 保留上次巡检 notice 供后续跟进，但不算人工 userMessages
  const conv = buildConversation([
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Original task' }] } },
    { type: 'user/message', data: buildProactiveNoticeMessage({ route: 'custom-gpt/gpt-6.2-sol', everySteps: 3, step: 3, advice: 'Check X' }) },
  ])
  assert.equal(conv.userMessages.length, 1)
  assert.equal(conv.messages.length, 2)
  assert.equal(conv.messages[1].name, 'advisor_review')

  // 上游报错时 fail-open（不抛错、不阻塞、并清零步数防止后续每步死循环重试）；
  // 先有新活动才允许再次触发巡检（无增量空审会被跳过）
  shouldFail = true
  onEvent(session, { type: 'step/end', data: {} })
  onEvent(session, { type: 'step/end', data: {} })
  onEvent(session, { type: 'step/end', data: {} })
  const noDelta = await onPreStep({ agent, step: 6, signal: new AbortController().signal, modelSelection: mainSel }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(noDelta.messages.length, 0, '上次巡检后无新活动时不应空审')
  assert.equal(advisorCalls, 1)

  onEvent(session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Working on step 7...' }] } } })
  const onFail = await onPreStep({ agent, step: 7, signal: new AbortController().signal, modelSelection: mainSel }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(onFail.kind, 'enter')
  assert.equal(advisorCalls, 2)
  // 首次失败必须**看得见**：挂一条 notice 说明这轮巡检没跑成，
  // 否则用户会把「巡检没应答」误读成「巡检认为没问题」。
  assert.equal(onFail.messages.length, 1)
  assert.equal(onFail.messages[0].role, 'user')
  assert.equal(onFail.messages[0].source.kind, PROACTIVE_SOURCE_KIND)
  assert.equal(onFail.messages[0].source.form, 'notice')
  const failText = onFail.messages[0].content[0].text
  assert.ok(failText.includes('Advisor patrol failed'), '应写明巡检失败')
  assert.ok(failText.includes('本轮没有给出意见'), '应点明本轮没有给出意见')
  assert.ok(failText.includes('do not treat the absence of findings as approval'), '应声明这不是「没问题」')

  // 下一步不会死循环立即重试；且连续失败进入步距退避（3 步不够，需 6 步）且第 2 次失败不再刷屏
  const afterFail = await onPreStep({ agent, step: 8, signal: new AbortController().signal, modelSelection: mainSel }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(afterFail.messages.length, 0)
  assert.equal(advisorCalls, 2)
  onEvent(session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'More work...' }] } } })
  for (let i = 0; i < 3; i += 1) onEvent(session, { type: 'step/end', data: {} })
  const duringBackoff = await onPreStep({ agent, step: 11, signal: new AbortController().signal, modelSelection: mainSel }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(advisorCalls, 2, '连续失败后步距退避，3 步时不重试')
  assert.equal(duringBackoff.messages.length, 0)
  for (let i = 0; i < 3; i += 1) onEvent(session, { type: 'step/end', data: {} })
  const secondFail = await onPreStep({ agent, step: 14, signal: new AbortController().signal, modelSelection: mainSel }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(advisorCalls, 3, '达到退避步距（6 步）后再次尝试')
  assert.equal(secondFail.messages.length, 0, '连续失败第 2 次不再反复刷失败 notice')

  // 新人工输入重置步数与退避计数，上一轮的步数不会溢出到新回合
  shouldFail = false
  onEvent(session, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'New turn' }] } })
  onEvent(session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Turn 2 step 1' }] } } })
  onEvent(session, { type: 'step/end', data: {} })
  const turn2Early = await onPreStep({ agent, step: 1, signal: new AbortController().signal, modelSelection: mainSel }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(turn2Early.messages.length, 0)
  assert.equal(advisorCalls, 3)
})

test('定时巡检（proactive）接入严重度门限：nit-only 静默不打断，blocker+nit 仅注入 blocker', async () => {
  let replyText = '[nit] Variable name could be shorter.'
  const sentPrompts = []
  const ctx = {
    get: () => undefined,
    llm: {
      async prepareCall() {
        return {
          config: {},
          stream(req) {
            sentPrompts.push(req.messages[0].content[0].text)
            return (async function* () {
              yield { type: 'text-delta', index: 0, text: replyText }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      },
    },
    logger: { info() {}, warn() {}, error() {} },
  }
  const runtime = createRuntime()
  const { config } = normalizeConfig({
    enabled: true,
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    strategy: 'proactive',
    reviewEverySteps: 2,
    confirmBeforeSend: false,
  })
  assert.equal(config.proactiveTimeoutMs, 120000)
  const onPreStep = createProactivePreStep({
    ctx,
    readConfig: () => config,
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    activeForStep: () => true,
    runtime,
  })
  const session = { id: 's-pro-sev', header: { delegationDepth: 0, isSeeded: false } }
  const agent = { session }
  const mainSel = { provider: 'antigravity', model: 'gemini-4-neon' }

  runtime.recordSessionEvent(session, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Fix bug' }] } }, 100)
  runtime.recordSessionEvent(session, { type: 'tool/call', data: { name: 'edit', callId: 'c1', arguments: '{"path":"a.js"}' } }, 100)
  runtime.recordSessionEvent(session, { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'updated' }] } } }, 100)
  runtime.recordSessionEvent(session, { type: 'step/end', data: {} }, 100)
  runtime.recordSessionEvent(session, { type: 'step/end', data: {} }, 100)

  const nitRes = await onPreStep({ agent, step: 2, signal: new AbortController().signal, modelSelection: mainSel }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(nitRes.messages.length, 0, '仅 nit 时巡检静默不打断主模型')
  assert.equal(sentPrompts.length, 1, '应发起一次巡检请求')
  assert.ok(sentPrompts[0].includes('[blocker]'), '巡检尾部应附带严重度格式说明')

  replyText = '[blocker] Loop never terminates on empty input.\n[nit] Rename tmp to temp.'
  runtime.recordSessionEvent(session, { type: 'tool/call', data: { name: 'edit', callId: 'c2', arguments: '{"path":"a.js"}' } }, 100)
  runtime.recordSessionEvent(session, { type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'c2' }, content: [{ type: 'text', text: 'updated' }] } } }, 100)
  runtime.recordSessionEvent(session, { type: 'step/end', data: {} }, 100)
  runtime.recordSessionEvent(session, { type: 'step/end', data: {} }, 100)

  const mixedRes = await onPreStep({ agent, step: 4, signal: new AbortController().signal, modelSelection: mainSel }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(mixedRes.messages.length, 1)
  const body = mixedRes.messages[0].content[0].text
  assert.ok(body.includes('Loop never terminates'))
  assert.ok(!body.includes('Rename tmp'), 'nit 行不得出现在注入文本中')
})

test('共享外发管线：tool/call 参数透传给顾问、默认脱敏，且 secretPolicy=block 在仅参数含密钥时整包拦截', async () => {
  const sentPayloads = []
  const ctx = {
    llm: {
      async prepareCall() {
        return {
          config: {},
          stream(req) {
            sentPayloads.push(req.messages[0].content[0].text)
            return (async function* () {
              yield { type: 'text-delta', index: 0, text: '1. Risk: --dry-run flag skipped real migration.' }
              yield { type: 'usage', usage: { inputTokens: 1200, outputTokens: 180, totalTokens: 1380 } }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      },
    },
  }
  const agent = { session: { id: 's-args', header: { delegationDepth: 0, isSeeded: false } } }
  const signal = new AbortController().signal
  const mainSel = { provider: 'antigravity', model: 'gemini-4-neon' }

  // 1. 默认 mask 策略：参数被透传并脱敏路径与密钥，顾问能看到命令参数里的 --dry-run
  const runtime1 = createRuntime()
  const { config: maskCfg } = normalizeConfig({
    enabled: true,
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    confirmBeforeSend: false,
    redactBeforeSend: true,
    secretPolicy: 'mask',
  })
  const eventsWithArgs = [
    { type: 'user/message', seq: 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '执行数据库迁移' }] } },
    {
      type: 'tool/call',
      seq: 2,
      data: {
        callId: 'c1',
        name: 'run_command',
        arguments: JSON.stringify({
          cmd: 'python C:\\Users\\Alice\\migrate.py --dry-run --token sk-1234567890abcdef1234',
        }),
      },
    },
    { type: 'tool/result', seq: 3, data: { message: { source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'exit code 0' }] } } },
  ]
  const tool1 = createTool(ctx, () => maskCfg, runtime1, () => ({ turn: 1, overflow: false, events: eventsWithArgs }))
  const res1 = await tool1.execute({ phase: 'final' }, { agent, signal, modelSelection: mainSel })
  assert.equal(res1.status, 'ok')
  assert.equal(sentPayloads.length, 1)
  assert.ok(sentPayloads[0].includes('Args: '), '应把 tool/call 参数渲染进顾问消息')
  assert.ok(sentPayloads[0].includes('--dry-run'), '顾问应能看见命令标志')
  assert.ok(!sentPayloads[0].includes('C:\\\\Users\\\\Alice'), '参数里 JSON 转义后的本地路径应已脱敏')
  assert.ok(!sentPayloads[0].includes('Alice'), '参数里的用户名不得残留外泄')
  assert.ok(!sentPayloads[0].includes('migrate.py'), '参数里的脚本文件名路径段应已脱敏')
  assert.ok(!sentPayloads[0].includes('sk-1234567890abcdef1234'), '参数里的密钥应已打码')

  // 同时验证轻量会话统计已记录且能在 renderAdvisorStatus 展示
  const stats = runtime1.statsOf('s-args')
  assert.equal(stats.totalCalls, 1)
  assert.equal(stats.okCalls, 1)
  assert.equal(stats.inputTokens, 1200)
  assert.equal(stats.outputTokens, 180)
  const statusLine = renderAdvisorStatus({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol', stats }, true)
  assert.ok(statusLine.includes('Session stats: 1 call (1 ok, 0 failed)'))
  assert.ok(statusLine.includes('tokens: 1200 in / 180 out'))

  // 2. secretPolicy=block：仅工具参数含高置信凭据时整包拦截、零外发（tool 与 proactive 一致）
  const runtime2 = createRuntime()
  const { config: blockCfg } = normalizeConfig({
    enabled: true,
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    confirmBeforeSend: false,
    secretPolicy: 'block',
  })
  const tool2 = createTool(ctx, () => blockCfg, runtime2, () => ({ turn: 1, overflow: false, events: eventsWithArgs }))
  const res2 = await tool2.execute({ phase: 'final' }, { agent, signal, modelSelection: mainSel })
  assert.equal(res2.status, 'blocked_content')
  assert.equal(sentPayloads.length, 1, 'block 模式下不应发出请求')

  // proactive 共享同一管线，仅参数含密钥时同样跳过且零外发
  const proPreStep = createProactivePreStep({
    ctx,
    readConfig: () => ({ ...blockCfg, strategy: 'proactive', reviewEverySteps: 1 }),
    routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
    activeForStep: () => true,
    runtime: runtime2,
  })
  for (const ev of eventsWithArgs) runtime2.recordSessionEvent(agent.session, ev, 100)
  runtime2.recordSessionEvent(agent.session, { type: 'step/end', data: {} }, 100)
  const proRes = await proPreStep({ agent, step: 1, signal, modelSelection: mainSel }, async () => ({ kind: 'enter', messages: [] }))
  assert.equal(proRes.messages.length, 0)
  assert.equal(sentPayloads.length, 1, 'proactive 同样应拦截参数中的凭据')
})

test('registerStatsRoute 注册 GET /plugins/consult-advisor/stats，校验来源与方法并聚合全局/会话元数据', async () => {
  let registeredRoute
  const ctx = {
    inject(deps, cb) {
      if (deps.includes('webServer')) {
        cb({
          webServer: {
            register(route) {
              registeredRoute = route
              return () => {}
            },
          },
        })
      }
    },
  }
  const runtime = createRuntime()
  runtime.recordAdvisorCall('s1', {
    status: 'ok',
    verdict: 'issues_found',
    route: 'custom-gpt/gpt-6.2-sol',
    durationMs: 12000,
    usage: { inputTokens: 1500, outputTokens: 250, totalTokens: 1750 },
    proactive: false,
  })
  runtime.recordAdvisorCall('s2', {
    status: 'timeout',
    route: 'custom-gpt/gpt-6.2-sol',
    durationMs: 30000,
    proactive: true,
  })

  const dispose = registerStatsRoute(ctx, runtime)
  assert.equal(registeredRoute.path, STATS_ROUTE_PATH)

  const invoke = async (method, url, headers = {}) => {
    let statusCode
    let resHeaders = {}
    let rawBody = ''
    const req = { method, url, headers, socket: { remoteAddress: '127.0.0.1' } }
    const res = {
      writableEnded: false,
      writeHead(code, hdrs) { statusCode = code; resHeaders = hdrs ?? {} },
      end(chunk) { rawBody += chunk ?? ''; this.writableEnded = true },
    }
    await registeredRoute.handler(req, res)
    return { statusCode, headers: resHeaders, body: JSON.parse(rawBody) }
  }

  // 拒绝缺 Origin 的 POST（403）、带回环 Host+Origin 的 POST（405）、非回环 Host（403）与 cross-site（403）
  assert.equal((await invoke('POST', STATS_ROUTE_PATH)).statusCode, 403)
  assert.equal((await invoke('POST', STATS_ROUTE_PATH, { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' })).statusCode, 405)
  assert.equal((await invoke('GET', STATS_ROUTE_PATH, { host: 'evil.example:3000' })).statusCode, 403)
  assert.equal((await invoke('GET', STATS_ROUTE_PATH, { 'sec-fetch-site': 'cross-site' })).statusCode, 403)

  // GET 全局 + 指定 sessionId
  const okRes = await invoke('GET', `${STATS_ROUTE_PATH}?sessionId=s1`, { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' })
  assert.equal(okRes.statusCode, 200)
  assert.equal(okRes.headers['X-Content-Type-Options'], 'nosniff')
  assert.equal(okRes.body.ok, true)
  assert.equal(okRes.body.global.totalCalls, 2)
  assert.equal(okRes.body.global.okCalls, 1)
  assert.equal(okRes.body.global.failedCalls, 1)
  assert.equal(okRes.body.global.proactiveCalls, 1)
  assert.equal(okRes.body.global.sessionCount, 2)
  assert.equal(okRes.body.global.inputTokens, 1500)
  assert.equal(okRes.body.global.outputTokens, 250)
  assert.equal(okRes.body.session.totalCalls, 1)
  assert.equal(okRes.body.session.lastVerdict, 'issues_found')

  // dispose 清零
  runtime.dispose()
  assert.equal(runtime.globalStats().totalCalls, 0)
  assert.equal(runtime.statsOf('s1'), undefined)
  dispose()
})
