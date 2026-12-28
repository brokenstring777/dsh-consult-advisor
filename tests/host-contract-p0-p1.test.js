import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { apply } from '../index.js'
import { createAdvisorAsk } from '../src/advisor-ask.js'
import { lookupRouteCapacity, requestAdvisor } from '../src/advisor-client.js'
import { createAdvisorCommand } from '../src/advisor-command.js'
import { createAdvisorState } from '../src/advisor-state.js'
import { partialReasonsOf } from '../src/advisor-protocol.js'
import { DEFAULTS, REASONING_EFFORT_LEVELS, normalizeConfig } from '../src/config.js'
import { resolveRouteCapacity } from '../src/context-budget.js'
import { createRuntime } from '../src/runtime.js'
import { prepareDispatch } from '../src/dispatch.js'
import { NO_IMAGE_REVIEW_RULE, IMAGE_REVIEW_RULE } from '../src/policy.js'
import { imageGuidanceRule, prepareAdvisorOutbound } from '../src/outbound.js'
import { probeAdvisorRoute, validateProbeReasoningEffort } from '../src/probe.js'
import { createDshGoHost } from '../src/dsh-go/host.js'
import {
  extractModelCapabilities,
  mergeModelMetadata,
  readModelMetadata,
  readProviderModels,
} from '../src/dsh-go/model-catalog.js'
import {
  collectText,
  createCordisLikeCtx,
  createReactHarness,
  findNodes,
  flush,
  loadClientModule,
} from './client-harness.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

function baseAdvisorEvents() {
  return [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '请复核当前实现。' }], source: { kind: 'user' } } },
  ]
}

// ---------------------------------------------------------------------------
// P0-1 / P1-4：桌面胶囊命令结果判定与思考档位白名单
// ---------------------------------------------------------------------------

async function setupCapsule({ executeImpl, reasoningEffort = '', modelReasoning } = {}) {
  const harness = createReactHarness()
  const ctx = createCordisLikeCtx()
  const mod = loadClientModule(harness.react)
  const registrations = []
  const commandCalls = []
  ctx.provide('locale', { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', writable: true, value: { reasoningEffort: '', confirmBeforeSend: false } }),
      subscribe: () => () => {},
      async mutate() { return true },
    }),
  })
  const groups = [{
    id: 'antigravity',
    name: 'Antigravity',
    models: [
      { id: 'm-old', name: 'Old Model', ...(modelReasoning !== undefined ? { reasoning: modelReasoning } : {}) },
      { id: 'm-new', name: 'New Model', ...(modelReasoning !== undefined ? { reasoning: modelReasoning } : {}) },
    ],
  }]
  const modelsNamespace = { async catalog() { return { ok: true, value: { groups } } } }
  const commandsNamespace = {
    async execute(sid, line, attachments) {
      commandCalls.push({ sessionId: sid, line, attachments })
      return executeImpl(sid, line)
    },
  }
  ctx.provide('remote', { models: modelsNamespace, commands: commandsNamespace })
  ctx.provide('remote.models', modelsNamespace)
  ctx.provide('remote.commands', commandsNamespace)
  ctx.provide('slots', {
    inject: (_name, fn) => fn(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })
  mod.apply(ctx)
  const capsuleReg = registrations.find(r => r.meta.name === 'conversation.input.right')
  assert.ok(capsuleReg)
  const projection = {
    enabled: false,
    strategy: 'breakthrough',
    provider: 'antigravity',
    model: 'm-old',
    reasoningEffort: reasoningEffort || null,
    rev: 0,
  }
  const props = {
    locked: false,
    sessionId: 'sess-capsule-p0',
    useSession: selector => selector({ subagent: null }),
    useProjection: key => (key === 'consultAdvisorSession' ? projection : undefined),
  }
  let tree = harness.render(capsuleReg.component, props)
  await flush()
  tree = harness.rerender()
  findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0].props.onClick()
  tree = harness.rerender()
  await flush()
  tree = harness.rerender()
  const getPop = currentTree => findNodes(currentTree, n => n.props?.['data-session-scope'] === 'single')[0]
  return { harness, ctx, props, commandCalls, getPop, initialTree: tree }
}

test('P0-1 胶囊：后端 ok:true 但 value 为 undefined 时判失败、展示错误横幅并留在模型选择页', async () => {
  const env = await setupCapsule({ executeImpl: async () => ({ ok: true, value: undefined }) })
  try {
    let tree = env.getPop(env.initialTree)
    findNodes(tree, n => n.props?.['data-action'] === 'pick-advisor')[0].props.onClick()
    tree = env.harness.rerender()
    const item = findNodes(tree, n => n.type === 'button' && n.props?.key === 'antigravity/m-new')[0]
    assert.ok(item, '模型目录已加载且可点选目标模型')
    item.props.onClick()
    await flush()
    tree = env.harness.rerender()
    const pop = env.getPop(tree)
    assert.equal(pop.props['data-pane'], 'model', '后端业务拒绝/空返回不得切回 home')
    const alerts = findNodes(pop, n => n.props?.role === 'alert')
    assert.ok(alerts.length > 0, '失败必须展示 role=alert 错误横幅')
    assert.equal(alerts[0].props['data-command-error'], 'unknown_command')
    assert.ok(collectText(alerts[0]).join('').trim().length > 0, '横幅必须有可读文本')
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

test('P0-1 胶囊：后端 result.kind=error 展示后端原因且留在模型页；合法 success 与旧 {value:{}} 仍回 home', async () => {
  let mode = 'error'
  const env = await setupCapsule({
    executeImpl: async () => (mode === 'error'
      ? { ok: true, value: { result: { kind: 'error', text: '目标模型与主模型相同，已拒绝' } } }
      : (mode === 'kindError'
        ? { ok: true, value: { kind: 'error', text: '顶层 kind 错误' } }
        : (mode === 'otherKind'
          ? { ok: true, value: { result: { kind: 'unknown_future_kind', text: '未知业务分支' } } }
          : { ok: true, value: mode === 'success' ? { result: { kind: 'success', text: 'ok' } } : {} }))),
  })
  try {
    let tree = env.getPop(env.initialTree)
    findNodes(tree, n => n.props?.['data-action'] === 'pick-advisor')[0].props.onClick()
    tree = env.harness.rerender()

    findNodes(tree, n => n.props?.key === 'antigravity/m-new')[0].props.onClick()
    await flush()
    tree = env.harness.rerender()
    let pop = env.getPop(tree)
    assert.equal(pop.props['data-pane'], 'model')
    let alerts = findNodes(pop, n => n.props?.role === 'alert')
    assert.ok(collectText(alerts[0]).join(' ').includes('目标模型与主模型相同，已拒绝'), '横幅优先展示后端可读 text')

    mode = 'kindError'
    findNodes(env.harness.rerender(), n => n.props?.key === 'antigravity/m-new')[0].props.onClick()
    await flush()
    pop = env.getPop(env.harness.rerender())
    assert.equal(pop.props['data-pane'], 'model')
    assert.ok(collectText(findNodes(pop, n => n.props?.role === 'alert')[0]).join(' ').includes('顶层 kind 错误'))

    mode = 'otherKind'
    findNodes(env.harness.rerender(), n => n.props?.key === 'antigravity/m-new')[0].props.onClick()
    await flush()
    pop = env.getPop(env.harness.rerender())
    assert.equal(pop.props['data-pane'], 'model')
    assert.ok(collectText(findNodes(pop, n => n.props?.role === 'alert')[0]).join(' ').includes('未知业务分支'))

    mode = 'success'
    findNodes(env.harness.rerender(), n => n.props?.key === 'antigravity/m-new')[0].props.onClick()
    await flush()
    pop = env.getPop(env.harness.rerender())
    assert.equal(pop.props['data-pane'], 'home', '{result:{kind:"success"}} 正常切回 home')
    assert.equal(findNodes(pop, n => n.props?.['data-command-error'] !== undefined).length, 0)

    findNodes(pop, n => n.props?.['data-action'] === 'pick-advisor')[0].props.onClick()
    tree = env.harness.rerender()
    mode = 'legacy'
    findNodes(tree, n => n.props?.key === 'antigravity/m-new')[0].props.onClick()
    await flush()
    pop = env.getPop(env.harness.rerender())
    assert.equal(pop.props['data-pane'], 'home', '既有 mock { ok:true, value:{} } 成功形状不回归')
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

test('P1-4 胶囊：非后端 REASONING_EFFORT_LEVELS 枚举的 effort id 不渲染为可点按钮', async () => {
  assert.deepEqual([...REASONING_EFFORT_LEVELS], ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
  const env = await setupCapsule({
    executeImpl: async () => ({ ok: true, value: {} }),
    reasoningEffort: 'ultra-current',
    modelReasoning: { efforts: ['low', 'ultra-illegal', { id: 'high' }, 'HIGH', 'off'] },
  })
  try {
    const homePop = env.getPop(env.initialTree)
    const effortRow = findNodes(homePop, n => n.props?.['data-action'] === 'pick-reasoning-effort')[0]
    assert.equal(effortRow.props.disabled, false)
    effortRow.props.onClick()
    const tree = env.harness.rerender()
    const ids = findNodes(tree, n => typeof n.props?.['data-effort'] === 'string').map(n => n.props['data-effort'])
    assert.deepEqual(ids, ['default', 'low', 'high', 'off'], '去重并过滤未知档位，未知 currentEffort 也不追加成按钮')
    assert.ok(!ids.includes('ultra-illegal'))
    assert.ok(!ids.includes('ultra-current'))
  } finally {
    env.harness.unmount()
    env.ctx.dispose()
  }
})

// ---------------------------------------------------------------------------
// P0-2 / P2-3：推理档位门禁读 resolveModelInfo 合并结果、routeCapacity 复用与诊断
// ---------------------------------------------------------------------------

function makeEffortGateCtx({ declaredEfforts = ['off', 'low', 'high', 'max'] } = {}) {
  const prepared = []
  const calls = { listModels: 0, resolveModelInfo: 0, stream: 0 }
  const ctx = {
    get: () => undefined,
    llm: {
      async listModels(provider) {
        calls.listModels += 1
        return [{ id: 'm1', contextWindow: 128_000 }] // 宿主 listModels 不含 reasoning 字段
      },
      async resolveModelInfo(provider, model) {
        calls.resolveModelInfo += 1
        return {
          provider,
          id: model,
          contextWindow: 128_000,
          reasoning: { efforts: declaredEfforts, defaultEffort: 'low' },
        }
      },
      async prepareCall(config) {
        prepared.push({ ...config })
        return {
          config: { ...config },
          async *stream() {
            calls.stream += 1
            yield { type: 'text-delta', index: 0, text: '1. Root cause — ok.\n2. Fix — ok.' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  return { ctx, prepared, calls }
}

test('P0-2 推理门禁：listModels 无 reasoning、resolveModelInfo 声明档位时 requestAdvisor 对 xhigh 安全回退', async () => {
  const { ctx, prepared } = makeEffortGateCtx()
  const res = await requestAdvisor(ctx, {
    provider: 'openai',
    model: 'm1',
    reasoningEffort: 'xhigh',
    maxTokens: 1024,
    payloadText: 'ping',
    images: [],
    signal: new AbortController().signal,
  })
  assert.equal(res.status, 'ok')
  assert.equal('reasoningEffort' in prepared[0], false, 'xhigh 不在目标模型声明列表，不得透传给 prepareCall')
  assert.equal(res.effortResolution?.source, 'fallback_undeclared')

  const resHigh = await requestAdvisor(ctx, {
    provider: 'openai',
    model: 'm1',
    reasoningEffort: 'high',
    maxTokens: 1024,
    payloadText: 'ping',
    images: [],
    signal: new AbortController().signal,
  })
  assert.equal(resHigh.status, 'ok')
  assert.equal(prepared[1].reasoningEffort, 'high', '声明支持的档位正常透传')
})

test('P0-2 prepareDispatch 携带 routeCapacity 到 request 并被 advisor-client 直接复用', async () => {
  const { ctx, prepared, calls } = makeEffortGateCtx()
  const config = normalizeConfig({ confirmBeforeSend: false, reasoningEffort: 'xhigh', decisionLogEnabled: false }).config
  const routeCapacity = await lookupRouteCapacity(ctx, { provider: 'openai', model: 'm1' }, config, new AbortController().signal)
  assert.deepEqual([...routeCapacity.supportedEfforts], ['off', 'low', 'high', 'max'])
  const afterLookupResolves = calls.resolveModelInfo

  const preparedDispatch = await prepareDispatch(ctx, {
    agent: { model: { current: () => ({ provider: 'local', model: 'main' }) } },
    config,
    readConfig: () => config,
    route: { provider: 'openai', model: 'm1' },
    mainModel: { provider: 'local', model: 'main' },
    outbound: { payloadText: 'pkg', images: [], imagesDropped: 0 },
    signal: new AbortController().signal,
    readRoute: () => ({ provider: 'openai', model: 'm1' }),
    routeCapacity,
  })
  assert.ok(preparedDispatch.request)
  assert.equal(preparedDispatch.request.routeCapacity, routeCapacity, 'prepareDispatch 必须把 routeCapacity 原样挂到 request')

  const res = await requestAdvisor(ctx, { ...preparedDispatch.request, signal: new AbortController().signal })
  assert.equal(res.status, 'ok')
  assert.equal(calls.resolveModelInfo, afterLookupResolves, '已有 routeCapacity 时不再二次查询 resolveModelInfo')
  assert.equal('reasoningEffort' in prepared[0], false)
})

test('P0-2 advisor-ask：--effort xhigh 受目标模型 resolveModelInfo 声明门禁保护', async () => {
  const { ctx, prepared } = makeEffortGateCtx()
  const raw = { enabled: false, provider: '', model: '', confirmBeforeSend: false, decisionLogEnabled: false, reasoningEffort: '' }
  const readNormalized = () => normalizeConfig(raw).config
  const runtime = createRuntime({})
  const askOnce = createAdvisorAsk({
    ctx,
    readConfig: () => readNormalized(),
    readConfigProblems: () => [],
    runtime,
    observeTurn: () => ({ events: baseAdvisorEvents(), overflow: false, turn: 1 }),
  })
  const agent = {
    id: 'sess-ask-effort',
    session: { id: 'sess-ask-effort', header: {} },
    model: { current: () => ({ provider: 'local', model: 'main-model' }) },
    inject() { throw new Error('advisor ask must not inject') },
  }
  const res = await askOnce({
    agent,
    provider: 'openai',
    model: 'm1',
    reasoningEffort: 'xhigh',
    focus: '核对锁顺序',
  })
  assert.equal(res.kind, 'success', res.text)
  assert.equal(prepared.length, 1)
  assert.equal('reasoningEffort' in prepared[0], false, 'advisor-ask 的 --effort xhigh 不得绕过目标模型能力声明')
  runtime.dispose?.()
})

test('P2-3 目录/容量查询抛错记录 warn 且不含错误正文或密钥', async () => {
  const warnings = []
  const logger = { warn(...args) { warnings.push(args.map(a => String(a)).join(' ')) } }
  const ctxThrowingGetter = {
    logger,
    get llm() { throw new Error('boom-secret-body') },
  }
  const cap = await lookupRouteCapacity(ctxThrowingGetter, { provider: 'p', model: 'm' }, {}, new AbortController().signal)
  assert.ok(cap && typeof cap.contextWindow === 'number')
  assert.ok(warnings.some(line => line.includes('route capacity lookup failed')), 'lookupRouteCapacity 异常写 warn')

  const ctxRejectingList = {
    logger,
    llm: { async listModels() { throw new Error('list-secret-body') } },
  }
  const models = await readProviderModels(ctxRejectingList, 'p')
  assert.deepEqual(models, [])
  assert.ok(warnings.some(line => line.includes('provider model catalog read failed')), 'listModels 抛错写 warn')
  assert.ok(!warnings.join(' ').includes('secret-body'), '日志不得拼接原始错误正文')
})

// ---------------------------------------------------------------------------
// P1-1 / P1-2：多模态 inputModalities 感知、纯文本剥图与 UNSUPPORTED_CONTENT 降级
// ---------------------------------------------------------------------------

test('P1-1 inputModalities 归一化、合并与 supportsImages 三态解析', async () => {
  const cap = extractModelCapabilities({ inputModalities: ['Text', 'IMAGE', 'text'], reasoning: false, supportsThinking: false })
  assert.ok(Array.isArray(cap.inputModalities) && Object.isFrozen(cap.inputModalities))
  assert.deepEqual([...cap.inputModalities], ['text', 'image', 'text'])
  assert.equal(cap.supportsThinking, false)
  assert.equal(cap.reasoning, false)

  const merged = mergeModelMetadata({ contextWindow: 100 }, { inputModalities: Object.freeze(['text']) })
  assert.deepEqual([...merged.inputModalities], ['text'])

  const meta = await readModelMetadata({
    llm: {
      async resolveModelInfo(provider, model) { return { provider, id: model, contextWindow: 64000, inputModalities: ['text'] } },
      async listModels() { return [{ id: 'm', inputModalities: ['text', 'image'] }] },
    },
  }, 'p', 'm')
  assert.deepEqual([...meta.inputModalities], ['text'], '精确解析元数据优先于列表目录')

  assert.equal(resolveRouteCapacity({ modelInfo: { inputModalities: ['text'] } }).supportsImages, false)
  assert.equal(resolveRouteCapacity({ modelInfo: { inputModalities: ['text', 'image'] } }).supportsImages, true)
  assert.equal(resolveRouteCapacity({ modelInfo: { inputModalities: [] } }).supportsImages, undefined)
  assert.equal(resolveRouteCapacity({ modelInfo: {} }).supportsImages, undefined)
  assert.equal(resolveRouteCapacity({
    preparedConfig: { inputModalities: ['image'] },
    modelInfo: { inputModalities: ['text'] },
  }).supportsImages, true)
})

test('P1-1 纯文本模型不附图片、标 imagesMissing、追加 NO_IMAGE_REVIEW_RULE 并带动 partialReasons', () => {
  const imageBlock = { type: 'image', mediaType: 'image/png', data: 'AAAA' }
  const messages = [{ role: 'user', human: true, content: '请看这张图', images: [imageBlock] }]
  const textOnly = prepareAdvisorOutbound(messages, {
    channel: 'tool',
    phase: 'solve',
    advisorMode: 'breakthrough',
    modelAcceptsImages: false,
    routeCapacity: resolveRouteCapacity({ modelInfo: { inputModalities: ['text'] } }),
    redactBeforeSend: false,
  })
  assert.deepEqual(textOnly.images, [])
  assert.equal(textOnly.imagesMissing, true)
  assert.ok(textOnly.payloadText.includes(NO_IMAGE_REVIEW_RULE))
  assert.ok(!textOnly.payloadText.includes(IMAGE_REVIEW_RULE), '纯文本模型绝不能收到「图已附上」规则')
  assert.ok((textOnly.coverage.gaps ?? []).includes('images_missing'))
  assert.ok(partialReasonsOf({ imagesMissing: textOnly.imagesMissing }, {}, {}).includes('images_missing'))

  assert.equal(imageGuidanceRule({
    modelAcceptsImages: false,
    imagesDelivered: true,
    conversationHadImages: true,
  }), NO_IMAGE_REVIEW_RULE, 'imageGuidanceRule 在 modelAcceptsImages=false 时不得返回看图规则')
  assert.equal(imageGuidanceRule({ modelAcceptsImages: false }), '')

  const vision = prepareAdvisorOutbound(messages, {
    channel: 'tool',
    phase: 'solve',
    advisorMode: 'breakthrough',
    routeCapacity: resolveRouteCapacity({ modelInfo: { inputModalities: ['text', 'image'] } }),
    redactBeforeSend: false,
  })
  assert.equal(vision.images.length, 1, '声明支持图片的模型正常携带图片')
  assert.ok(vision.payloadText.includes(IMAGE_REVIEW_RULE))
})

test('P1-2 UNSUPPORTED_CONTENT：含图相关提示触发去图重试成功；无关内容错误不误重试', async () => {
  const makeRetryCtx = (failure) => {
    const inputs = []
    let calls = 0
    const ctx = {
      get: () => undefined,
      llm: {
        async prepareCall(config) {
          return {
            config: { ...config },
            async *stream(input) {
              calls += 1
              inputs.push(input)
              if (calls === 1) {
                yield { type: 'finish', reason: { kind: 'error', failure } }
                return
              }
              yield { type: 'text-delta', index: 0, text: 'plain-text advice ok' }
              yield { type: 'finish', reason: { kind: 'stop' } }
            },
          }
        },
      },
    }
    return { ctx, inputs, count: () => calls }
  }

  const imageCase = makeRetryCtx({
    code: 'UNSUPPORTED_CONTENT',
    message: 'pi-ai image input requires the durable attachment service',
  })
  const res = await requestAdvisor(imageCase.ctx, {
    provider: 'openai',
    model: 'm-text',
    payloadText: `看图复核\n\n${IMAGE_REVIEW_RULE}`,
    images: [{ type: 'image', mediaType: 'image/png', data: 'AAAA' }],
    signal: new AbortController().signal,
  })
  assert.equal(res.status, 'ok')
  assert.equal(res.imagesOmitted, true)
  assert.equal(imageCase.count(), 2, 'UNSUPPORTED_CONTENT 图片错误应去图重试一次')
  assert.equal(imageCase.inputs[1].messages[0].content.some(c => c.type === 'image'), false)
  assert.ok(imageCase.inputs[1].messages[0].content[0].text.includes(NO_IMAGE_REVIEW_RULE))

  const unrelated = makeRetryCtx({
    code: 'UNSUPPORTED_CONTENT',
    message: 'unsupported content type application/pdf in text segment',
  })
  const failRes = await requestAdvisor(unrelated.ctx, {
    provider: 'openai',
    model: 'm-text',
    payloadText: '文本复核',
    images: [{ type: 'image', mediaType: 'image/png', data: 'AAAA' }],
    signal: new AbortController().signal,
  })
  assert.equal(failRes.status, 'unavailable')
  assert.equal(unrelated.count(), 1, '无图像关键词的 UNSUPPORTED_CONTENT 不得误触发去图重发')
})

// ---------------------------------------------------------------------------
// P1-3：DSH Go refreshCatalog 超时/去重/清定时器 + guardAsync 异常降级
// ---------------------------------------------------------------------------

function makeDshGoRegistration({ readCatalog, catalogRefreshTimeoutMs } = {}) {
  const panels = new Map()
  const events = new Map()
  const dshGo = { panel(id, def) { panels.set(id, def) }, refresh() {} }
  const ctx = {
    dshGo,
    on(name, fn) {
      events.set(name, fn)
      return () => events.delete(name)
    },
  }
  const host = createDshGoHost({
    readSessionConfig: sessionId => ({ provider: 'p1', model: 'm1', enabled: false, strategy: 'breakthrough', finalReview: false, hasSession: Boolean(sessionId) }),
    readConfig: () => ({ provider: 'p1', model: 'm1', enabled: false, strategy: 'breakthrough' }),
    readStats: () => ({}),
    readGlobalStats: () => ({}),
    buildStatsText: () => '',
    readCatalog,
    ...(catalogRefreshTimeoutMs !== undefined ? { catalogRefreshTimeoutMs } : {}),
  })
  const dispose = host.register(ctx)
  return { panels, events, dispose }
}

test('P1-3 refreshCatalog：默认 2500ms 超时必清定时器、置 catalogLoaded=true、并发去重且保留旧目录', async () => {
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout
  const scheduled = []
  const cleared = []
  const fakeHandle = { id: 'catalog-timer-1' }
  globalThis.setTimeout = (cb, ms) => {
    scheduled.push({ cb, ms })
    return fakeHandle
  }
  globalThis.clearTimeout = handle => { cleared.push(handle) }

  let reads = 0
  try {
    const { panels, dispose } = makeDshGoRegistration({
      readCatalog: async () => {
        reads += 1
        if (mode === 'hang') return new Promise(() => {})
        return { groups: goodGroups }
      },
    })
    try {
      const modelPanel = panels.get('advisor-model')
      assert.equal(scheduled.length, 1, '注册时立即触发一次目录读取并设定超时')
      assert.equal(scheduled[0].ms, 2500, '默认目录桥接超时上限必须是 2500ms')

      // 两个并发 view 共享同一个在途刷新 promise，不重复触发 readCatalog。
      const v1 = modelPanel.view({ sessionId: 'sess-1' })
      const v2 = modelPanel.view({ sessionId: 'sess-1' })
      await Promise.resolve() // 让 Promise.resolve().then(() => readCatalog()) 微任务进入 readCatalog
      assert.equal(reads, 1, '在途刷新并发去重')
      assert.equal(scheduled.length, 1, '并发 view 不新建超时定时器')

      scheduled[0].cb() // 手动推进到超时点
      const [r1, r2] = await Promise.all([v1, v2])
      assert.equal(r1.type, 'stack')
      assert.equal(r2.type, 'stack')
      assert.ok(cleared.includes(fakeHandle), '超时后 finally 必须 clearTimeout，绝不残留定时器')

      // catalogLoaded 已为 true：紧接着再次打开面板不应重新 await 卡死的 readCatalog。
      const readsAfterTimeout = reads
      const r3 = await modelPanel.view({ sessionId: 'sess-1' })
      assert.equal(r3.type, 'stack')
      assert.equal(reads, readsAfterTimeout, 'catalogLoaded=true 后打开面板不重复卡死')
      dispose()
    } catch (error) {
      dispose?.()
      throw error
    }
  } finally {
    globalThis.setTimeout = originalSetTimeout
    globalThis.clearTimeout = originalClearTimeout
  }
})

test('P1-3 refreshCatalog：0.4 目录/记录型凭据更新事件也触发刷新并在 dispose 后释放监听', async () => {
  let version = 1
  let reads = 0
  const { panels, events, dispose } = makeDshGoRegistration({
    readCatalog: async () => {
      reads += 1
      return { groups: [{ id: 'p1', name: 'P1', models: [{ id: `m${version}`, name: `M${version}` }] }] }
    },
    catalogRefreshTimeoutMs: 100,
  })
  try {
    const modelPanel = panels.get('advisor-model')
    modelPanel.actions['open-models']({ sessionId: 'sess-1' })
    const first = await modelPanel.view({ sessionId: 'sess-1' })
    assert.ok(JSON.stringify(first).includes('M1'), '初始目录应为 M1')
    for (const event of ['llm/adapters-updated', 'credentials/reference-updated', 'llm/models-updated', 'credentials/record-updated']) {
      version += 1
      const before = reads
      assert.equal(typeof events.get(event), 'function', `${event} 应已注册监听`)
      events.get(event)()
      await new Promise(r => setTimeout(r, 25))
      assert.ok(reads > before, `${event} 应触发 refreshCatalog`)
      const view = await modelPanel.view({ sessionId: 'sess-1' })
      assert.ok(JSON.stringify(view).includes(`M${version}`), `${event} 应刷新到最新目录 M${version}`)
    }
    assert.equal(events.size, 4, '目录相关事件监听应为 4 个')
  } finally {
    dispose()
  }
  assert.equal(events.size, 0, '卸载后目录事件监听必须全部释放')
})

test('P1-3 refreshCatalog：抛错保留旧 catalogSnapshot，可用短超时真实返回不挂进程', async () => {
  let failNext = false
  const goodGroups = [{ id: 'p1', name: 'P1', models: [{ id: 'm1', name: 'M1' }] }]
  const { panels, events, dispose } = makeDshGoRegistration({
    readCatalog: async () => {
      if (failNext) throw new Error('temporary catalog failure')
      return { groups: goodGroups }
    },
    catalogRefreshTimeoutMs: 60,
  })
  try {
    const modelPanel = panels.get('advisor-model')
    const first = await modelPanel.view({ sessionId: 'sess-1' })
    assert.ok(JSON.stringify(first).includes('M1'))
    // 后台首次 view 已把 catalogLoaded 置 true；通过 llm/adapters-updated 事件再次刷新并失败。
    failNext = true
    events.get('llm/adapters-updated')()
    // 事件回调里 void refreshCatalog().then(...) 异步进行，等待在途刷新收尾（不超过 60ms 超时窗）。
    await new Promise(r => setTimeout(r, 30))
    const afterFail = await modelPanel.view({ sessionId: 'sess-1' })
    assert.ok(JSON.stringify(afterFail).includes('M1'), '刷新抛错时保留上一份目录快照')
  } finally {
    dispose()
  }
})

test('P1-3 refreshCatalog 永久挂起时短超时在窗口内返回且保留旧目录', async () => {
  let mode = 'ok'
  const goodGroups = [{ id: 'p1', name: 'P1', models: [{ id: 'm1', name: 'M1' }] }]
  const { panels, events, dispose } = makeDshGoRegistration({
    readCatalog: async () => (mode === 'ok' ? { groups: goodGroups } : new Promise(() => {})),
    catalogRefreshTimeoutMs: 50,
  })
  try {
    const modelPanel = panels.get('advisor-model')
    await modelPanel.view({ sessionId: 'sess-1' })
    mode = 'hang'
    events.get('llm/adapters-updated')()
    // 等当前在途超时结束后再强制走一次带刷新的场景：直接另起一个从未加载完成的实例更干净。
    const second = makeDshGoRegistration({
      readCatalog: () => new Promise(() => {}),
      catalogRefreshTimeoutMs: 50,
    })
    try {
      const t0 = Date.now()
      const view = await second.panels.get('advisor-model').view({ sessionId: 'sess-1' })
      assert.equal(view.type, 'stack')
      assert.ok(Date.now() - t0 < 1000, '永久挂起的目录读取必须在超时窗口内返回')
    } finally {
      second.dispose()
    }
  } finally {
    dispose()
  }
})

test('P1-3 async view 与 advisor-provider 抛错/reject 安全降级，不产生 unhandledRejection', async () => {
  const unhandled = []
  const onUnhandled = reason => { unhandled.push(reason) }
  process.on('unhandledRejection', onUnhandled)
  const { panels, dispose } = makeDshGoRegistration({
    readCatalog: async () => ({ groups: [] }),
  })
  try {
    const modelPanel = panels.get('advisor-model')
    const throwingScope = {
      get sessionId() { throw new Error('scope sessionId getter exploded') },
    }
    const degradedView = await modelPanel.view(throwingScope)
    assert.ok(degradedView && degradedView.type === 'stack', 'view 内部抛错时返回可用降级 stack 视图')

    const badEvent = {
      get value() { throw new Error('event value getter exploded') },
    }
    const degradedAction = await modelPanel.actions['advisor-provider']({ sessionId: 'sess-1' }, badEvent)
    assert.ok(Array.isArray(degradedAction) && degradedAction.some(e => e.type === 'toast' && e.text.length <= 40),
      'advisor-provider 抛错时返回短 toast 效果数组')

    await new Promise(r => setTimeout(r, 20))
    assert.deepEqual(unhandled, [], '不允许出现 unhandledRejection')
  } finally {
    dispose()
    process.off('unhandledRejection', onUnhandled)
  }
})

// ---------------------------------------------------------------------------
// P1-5：切换模型时旧不兼容思考档位自动清退
// ---------------------------------------------------------------------------

function runModelSwitch({ infoByModel, currentEffort, rawInput = 'session model p/m2' }) {
  const state = createAdvisorState()
  state.set('s1', { provider: 'p', model: 'm1', reasoningEffort: currentEffort })
  const patches = []
  const command = createAdvisorCommand({
    readConfig: () => ({ provider: 'p', model: 'm1', strategy: 'breakthrough', reasoningEffort: '' }),
    readSession: sid => state.get(sid),
    writeSession: (sid, patch) => { patches.push(patch); return state.set(sid, patch) },
    resetSession: () => {},
    writeGlobal: async () => true,
    readModelInfo: (provider, model) => {
      const entry = infoByModel[`${provider}/${model}`]
      return typeof entry === 'function' ? entry() : entry
    },
  })
  return command.handler({ rawInput, agent: { session: { id: 's1' } } }).then(res => ({ res, patches, state }))
}

test('P1-5 session model：新模型声明 efforts 不含旧 effort 时同一笔 patch 清除 reasoningEffort', async () => {
  const { res, patches, state } = await runModelSwitch({
    currentEffort: 'xhigh',
    infoByModel: { 'p/m2': { reasoning: { efforts: ['off', 'low', 'high', 'max'] } } },
  })
  assert.equal(res.kind, 'success')
  assert.equal(patches.length, 1)
  assert.ok(Object.hasOwn(patches[0], 'reasoningEffort'))
  assert.equal(patches[0].reasoningEffort, undefined)
  assert.equal(state.get('s1').reasoningEffort, undefined, '旧不兼容 effort 已从会话覆盖清退')
})

test('P1-5 session model：兼容档位、未声明能力或明确不支持思考时按规则保留/清退', async () => {
  const compatible = await runModelSwitch({
    currentEffort: 'xhigh',
    infoByModel: { 'p/m2': { reasoning: { efforts: ['low', 'xhigh'] } } },
  })
  assert.equal(compatible.state.get('s1').reasoningEffort, 'xhigh', '新模型兼容旧档位时保留')

  const undeclared = await runModelSwitch({
    currentEffort: 'high',
    infoByModel: { 'p/m2': { contextWindow: 128000 } },
  })
  assert.equal(undeclared.state.get('s1').reasoningEffort, 'high', '未声明能力时保守保留')

  const noThink = await runModelSwitch({
    currentEffort: 'high',
    infoByModel: { 'p/m2': { reasoning: false } },
  })
  assert.equal(noThink.state.get('s1').reasoningEffort, undefined, '新模型明确不支持思考时清退 high')

  const offAllowed = await runModelSwitch({
    currentEffort: 'off',
    infoByModel: { 'p/m2': { supportsThinking: false } },
  })
  assert.equal(offAllowed.state.get('s1').reasoningEffort, 'off', 'off 对不支持思考的模型仍兼容')

  const asyncInfo = await runModelSwitch({
    currentEffort: 'xhigh',
    infoByModel: { 'p/m2': async () => ({ reasoning: { efforts: ['low', 'high'] } }) },
  })
  assert.equal(asyncInfo.state.get('s1').reasoningEffort, undefined, 'io.readModelInfo 返回 Promise 同样支持')
})

// ---------------------------------------------------------------------------
// P2-4 / P2-6：config reasoningEffort 枚举归一与 probeRoute 会话级 effort
// ---------------------------------------------------------------------------

test('P2-4 全局 reasoningEffort 按 REASONING_EFFORT_LEVELS 枚举归一，非法值回落空串', () => {
  assert.equal(normalizeConfig({ reasoningEffort: '' }).config.reasoningEffort, '')
  assert.equal(normalizeConfig({ reasoningEffort: '   ' }).config.reasoningEffort, '')
  assert.equal(normalizeConfig({ reasoningEffort: 'HIGH' }).config.reasoningEffort, 'high')
  assert.equal(normalizeConfig({ reasoningEffort: 'XHigh' }).config.reasoningEffort, 'xhigh')
  assert.equal(normalizeConfig({ reasoningEffort: 'MAX' }).config.reasoningEffort, 'max')
  assert.equal(normalizeConfig({ reasoningEffort: 'off' }).config.reasoningEffort, 'off')
  assert.equal(normalizeConfig({ reasoningEffort: 'ultra' }).config.reasoningEffort, '')
  assert.equal(normalizeConfig({ reasoningEffort: 42 }).config.reasoningEffort, '')
  assert.equal(Object.keys(DEFAULTS).length, 58, '58 键 DEFAULTS 集合不增删')
})

test('P2-6 probeRoute：会话级自定义 effort 传给 configuredReasoningEffort 后不再误判 invalid_reasoning_effort', async () => {
  // 单元层验证 probeAdvisorRoute 校验机制：值等于 configuredReasoningEffort 时放行。
  assert.deepEqual(validateProbeReasoningEffort('adaptive-x', ''), { ok: false, value: '' })
  assert.deepEqual(validateProbeReasoningEffort('adaptive-x', 'adaptive-x'), { ok: true, value: 'adaptive-x' })

  const { ctx, prepared } = makeEffortGateCtx({ declaredEfforts: ['adaptive-x', 'high'] })
  const directMismatch = await probeAdvisorRoute(ctx, {
    provider: 'openai',
    model: 'm1',
    reasoningEffort: 'adaptive-x',
    configuredReasoningEffort: '',
  })
  assert.equal(directMismatch.reason, 'invalid_reasoning_effort')
  assert.equal(prepared.length, 0)

  const directMatch = await probeAdvisorRoute(ctx, {
    provider: 'openai',
    model: 'm1',
    reasoningEffort: 'adaptive-x',
    configuredReasoningEffort: 'adaptive-x',
  })
  assert.equal(directMatch.ok, true, directMatch.reason)
  assert.equal(prepared[0].reasoningEffort, 'adaptive-x')

  // 全链路验证 index.js probeRoute 闭包：session 覆盖 effort 与全局不同时，优先把会话有效值作为 configuredReasoningEffort。
  const source = readFileSync(resolve(HERE, '../index.js'), 'utf8')
  assert.match(source, /configuredReasoningEffort:\s*typeof params\?\.reasoningEffort === 'string' && params\.reasoningEffort !== ''\s*\?\s*params\.reasoningEffort\s*:\s*config\.reasoningEffort/)

  // 通过 index.js apply 注册的真实命令执行 /advisor test，确认会话覆盖值（与全局 '' 不同）正常到达 prepareCall。
  const registeredCommands = []
  const fakeCtx = {
    get: service => (service === 'sessionProjections' ? undefined : undefined),
    llm: {
      async prepareCall(config) {
        prepared.push({ ...config })
        return {
          config: { ...config },
          async *stream() {
            yield { type: 'text-delta', index: 0, text: 'OK' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
    userQuestions: { async ask() { throw new Error('no prompt expected') } },
    systemPrompt: { section() { return () => {} }, context() { return () => {} } },
    commands: { register(def) { registeredCommands.push(def); return () => {} } },
    tools: { include() { return () => {} }, getAll() { return [] } },
    agents: { list: () => [], get: () => undefined },
    on() { return () => {} },
    logger: { info() {}, warn() {}, error() {} },
  }
  apply(fakeCtx, { provider: 'openai', model: 'm1', reasoningEffort: '' })
  const command = registeredCommands.find(c => c.name === 'advisor') ?? registeredCommands[0]
  // 先用会话 reasoningEffort=high（会话覆盖与全局 '' 不同）验证 /advisor test 透传会话值。
  const setEffort = await command.handler({ rawInput: 'session reasoningEffort high', agent: { session: { id: 's-probe' } } })
  assert.equal(setEffort.kind, 'success')
  const tested = await command.handler({ rawInput: 'test', agent: { session: { id: 's-probe' } } })
  assert.equal(tested.kind, 'success', tested.text)
  assert.equal(prepared.at(-1).reasoningEffort, 'high')
})

test('真机接线 E2E：apply 下 readModelInfo 走 readModelMetadata，切模型清退 effort 且回显与 status 同步', async () => {
  const registeredCommands = []
  const modelInfoCalls = []
  const llm = {
    listProviders: () => [{ id: 'p-text', name: 'P Text' }],
    async listModels() {
      // 宿主真实 listModels 只有展示字段，不含 reasoning。
      return [{ id: 'm-a', name: 'Model A' }, { id: 'm-b', name: 'Model B' }]
    },
    async resolveModelInfo(provider, model) {
      modelInfoCalls.push(`${provider}/${model}`)
      return {
        provider,
        id: model,
        contextWindow: 128_000,
        reasoning: { efforts: ['off', 'low', 'high'], defaultEffort: 'low' },
      }
    },
    async prepareCall(config) {
      return {
        config: { ...config },
        async *stream() {
          yield { type: 'text-delta', index: 0, text: 'OK' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const ctx = {
    llm,
    get: () => undefined,
    userQuestions: { async ask() { throw new Error('no prompt expected') } },
    systemPrompt: { section() { return () => {} }, context() { return () => {} } },
    commands: { register(def) { registeredCommands.push(def); return () => {} } },
    tools: { include() { return () => {} }, getAll() { return [] } },
    agents: { list: () => [], get: () => undefined },
    on() { return () => {} },
    logger: { info() {}, warn() {}, error() {} },
  }
  const disposePlugin = apply(ctx, {
    enabled: false,
    provider: 'p-text',
    model: 'm-a',
    reasoningEffort: '',
    decisionLogEnabled: false,
    confirmBeforeSend: false,
  })
  try {
    const command = registeredCommands.find(c => c.name === 'advisor') ?? registeredCommands[0]
    assert.ok(command)
    const agent = {
      id: 's-e2e-meta',
      session: { id: 's-e2e-meta', header: { delegationDepth: 0, isSeeded: false } },
      model: { current: () => ({ provider: 'main-model', model: 'main' }) },
    }
    const run = rawInput => command.handler({ agent, rawInput })

    // 1) 顶层 /advisor <p>/<m>（parsed.action === 'set'）路径清退与回显同步
    assert.equal((await run('session model p-text/m-a')).kind, 'success')
    assert.equal((await run('session reasoningEffort xhigh')).kind, 'success')
    const setRes = await run('p-text/m-b')
    assert.equal(setRes.kind, 'success', setRes.text)
    assert.ok(setRes.text.includes('p-text/m-b'))
    assert.ok(!setRes.text.includes('xhigh'), 'set 当次回显不得残留已清退的 effort=xhigh')
    assert.match(setRes.text, /已自动重置不兼容的思考深度为默认/)
    const sessionAfterSet = await run('session status --verbose')
    assert.ok(sessionAfterSet.text.includes('effort=adapter default'), sessionAfterSet.text)
    assert.ok(!sessionAfterSet.text.includes('effort=xhigh'))
    assert.ok(sessionAfterSet.text.includes('思考深度：适配器默认（模型默认：low） · 声明档位：off, low, high'), sessionAfterSet.text)

    // 2) /advisor session model <p>/<m> 路径清退与回显同步
    assert.equal((await run('session model p-text/m-b')).kind, 'success')
    assert.equal((await run('session reasoningEffort xhigh')).kind, 'success')
    const sessionModelRes = await run('session model p-text/m-a')
    assert.equal(sessionModelRes.kind, 'success', sessionModelRes.text)
    assert.ok(!sessionModelRes.text.includes('xhigh'), 'session model 当次回显不得残留 effort=xhigh')
    assert.match(sessionModelRes.text, /已自动重置不兼容的思考深度为默认/)
    const sessionAfterModel = await run('session status --verbose')
    assert.ok(sessionAfterModel.text.includes('effort=adapter default'), sessionAfterModel.text)
    assert.ok(!sessionAfterModel.text.includes('effort=xhigh'), sessionAfterModel.text)

    // 3) /advisor status 正常展示经 resolveModelInfo 解析到的真实 modelInfo（而非 Promise 或纯列表项）
    const status = await run('diag')
    assert.equal(status.kind, 'success')
    assert.ok(status.text.includes('思考深度：适配器默认（模型默认：low） · 声明档位：off, low, high'), status.text)
    assert.ok(modelInfoCalls.includes('p-text/m-a'), 'readModelInfo 确实调用了 resolveModelInfo')
  } finally {
    await disposePlugin?.()
  }
})
