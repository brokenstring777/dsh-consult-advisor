import test from 'node:test'
import assert from 'node:assert/strict'

import {
  collectText,
  createCordisLikeCtx,
  createReactHarness,
  findNodes,
  flush,
  loadClientModule,
} from './client-harness.mjs'
import { createRuntime } from '../src/runtime.js'

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return body
    },
  }
}

function activeSession(overrides = {}) {
  return {
    totalCalls: 2,
    activeRequests: [{
      requestId: 'req-1',
      sessionId: 'sess-a',
      channel: 'tool',
      route: 'p/m',
      phase: 'thinking',
      activity: 'active',
      elapsedMs: 28400,
      text: 'SECRET_BODY_SHOULD_NOT_RENDER',
    }],
    budget: {
      limitSessionCalls: 10,
      sessionCalls: 2,
      limitDayCalls: 30,
      dayCalls: 5,
    },
    ...overrides,
  }
}

function createFakeTimers() {
  let nextId = 1
  const pending = new Map()
  const scheduled = []
  const cleared = []
  const setTimeoutFake = (fn, delay) => {
    const timer = {
      id: nextId++,
      fn,
      delay,
      unrefed: false,
      unref() {
        this.unrefed = true
        return this
      },
    }
    pending.set(timer.id, timer)
    scheduled.push(timer)
    return timer
  }
  const clearTimeoutFake = timer => {
    const id = timer && typeof timer === 'object' ? timer.id : timer
    const target = pending.get(id)
    if (target) {
      target.cleared = true
      pending.delete(id)
    }
    cleared.push(id)
  }
  const runNext = async () => {
    const first = pending.values().next().value
    if (!first) return false
    pending.delete(first.id)
    first.fn()
    await flush()
    return true
  }
  return {
    setTimeout: setTimeoutFake,
    clearTimeout: clearTimeoutFake,
    pending,
    scheduled,
    cleared,
    runNext,
  }
}

function createFakeDocument() {
  const listeners = new Map()
  const doc = {
    visibilityState: 'visible',
    querySelector: () => ({}),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      const bucket = listeners.get(type)
      if (bucket) bucket.delete(fn)
    },
    emit(type, event = {}) {
      const bucket = listeners.get(type)
      if (!bucket) return
      for (const fn of [...bucket]) fn(event)
    },
    setHidden(hidden) {
      doc.visibilityState = hidden ? 'hidden' : 'visible'
      doc.emit('visibilitychange')
    },
    listenerCount(type) {
      return listeners.get(type) ? listeners.get(type).size : 0
    },
  }
  return doc
}

const findTrigger = tree => findNodes(tree, n => n.type === 'button' && n.props?.className === 'ca-capsule')[0]
const findLive = tree => findNodes(tree, n => n.props?.['data-advisor-live'] === 'true')[0]
const findUsage = tree => findNodes(tree, n => n.props?.['data-advisor-session-usage'] === 'true')[0]

async function mountLiveCapsule(options = {}) {
  const harness = createReactHarness()
  const timers = options.timers || createFakeTimers()
  const fetchFn = options.fetch || (async () => response(200, { ok: true, global: {}, session: { totalCalls: 0 } }))
  const globals = {
    fetch: fetchFn,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
  }
  if (options.document) globals.document = options.document
  const mod = loadClientModule(harness.react, globals)
  const ctx = createCordisLikeCtx()
  const registrations = []
  ctx.provide('locale', {
    getSnapshot: () => ({ active: options.locale || 'zh-CN' }),
    subscribe: () => () => {},
  })
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({
        status: 'ready',
        writable: true,
        value: {
          enabled: true,
          provider: 'p',
          model: 'm',
          strategy: 'breakthrough',
          reasoningEffort: 'high',
          confirmBeforeSend: false,
        },
      }),
      subscribe: () => () => {},
      mutate: async () => true,
    }),
  })
  const groups = [{ id: 'p', name: 'Provider P', models: [{ id: 'm', name: 'Model M' }] }]
  const models = { async catalog() { return { ok: true, value: { groups } } } }
  ctx.provide('remote', { models })
  ctx.provide('remote.models', models)
  ctx.provide('slots', {
    inject: (_name, cb) => cb(),
    register: (meta, component) => {
      registrations.push({ meta, component })
      return () => {}
    },
  })
  mod.apply(ctx)
  const capsule = registrations.find(r => r.meta.name === 'conversation.input.right')
  assert.ok(capsule, '应注册输入栏胶囊')

  let props = {
    locked: false,
    sessionId: options.sessionId !== undefined ? options.sessionId : 'sess-a',
    useSession: selector => selector({ subagent: options.isSubagent ? { id: 'subagent' } : null }),
    useProjection: key => {
      if (key === 'modelSelection') return options.mainProjection || null
      if (key === 'consultAdvisorSession') {
        if (options.sessionProjection !== undefined) return options.sessionProjection
        if (options.enabled === false) {
          return { enabled: false, provider: 'p', model: 'm', strategy: 'breakthrough', reasoningEffort: 'high' }
        }
        return { enabled: true, provider: 'p', model: 'm', strategy: 'breakthrough', reasoningEffort: 'high' }
      }
      return null
    },
  }
  let tree = harness.render(capsule.component, props)
  await flush()
  tree = harness.rerender()
  await flush()
  tree = harness.rerender()

  const env = {
    harness,
    mod,
    ctx,
    capsule,
    timers,
    fetchFn,
    get props() { return props },
    get tree() { return tree },
    set tree(next) { tree = next },
    renderProps(nextProps) {
      props = nextProps
      tree = harness.render(capsule.component, props)
      return tree
    },
    async settle(times = 2) {
      for (let i = 0; i < times; i += 1) {
        await flush()
        tree = harness.rerender()
      }
      return tree
    },
    async open() {
      findTrigger(tree).props.onClick()
      tree = harness.rerender()
      await flush()
      tree = harness.rerender()
      await flush()
      tree = harness.rerender()
      return tree
    },
    close() {
      harness.unmount()
      ctx.dispose()
    },
  }
  return env
}

test('runtime.statsOf：全新会话仅有 pending 在途活动时也返回 activeRequests，finish 后移除', () => {
  const runtime = createRuntime({ now: () => 1000 })
  assert.equal(runtime.statsOf('fresh-session'), undefined)
  const activity = runtime.beginAdvisorActivity({ sessionId: 'fresh-session', channel: 'tool', route: 'p/m' })
  const live = runtime.statsOf('fresh-session')
  assert.ok(live, '仅有在途请求时 statsOf 不得返回 undefined')
  assert.equal(live.totalCalls, 0)
  assert.equal(live.activeRequests.length, 1)
  assert.equal(live.activeRequests[0].outcome, 'pending')
  assert.equal(live.activeRequests[0].route, 'p/m')
  assert.equal(live.activeRequests[0].phase, 'connecting')
  assert.equal(runtime.statsOf('another-session'), undefined, '在途活动不得串到其他会话')
  activity.finish({ status: 'ok' })
  assert.equal((runtime.statsOf('fresh-session')?.activeRequests ?? []).length, 0, 'finish 后不得留在 activeRequests')
  runtime.dispose()
})

test('fetchSessionStats：只读 GET 归一化 2xx/404/401/403/429/网络异常与时间格式化', async () => {
  let handler = async () => response(200, { ok: true, session: { totalCalls: 1 }, global: { totalCalls: 2 } })
  const calls = []
  const mod = loadClientModule(createReactHarness().react, {
    fetch: (url, init) => {
      calls.push({ url, init })
      return handler(url, init)
    },
  })
  const api = mod.__liveStats
  assert.equal(api.STATS_PATH, '/plugins/consult-advisor/stats')
  const plain = value => JSON.parse(JSON.stringify(value))

  const ok = await api.fetchSessionStats('sess a+b')
  assert.deepEqual(plain(ok), { ok: true, session: { totalCalls: 1 }, global: { totalCalls: 2 }, audit: null, modelEfforts: null })
  assert.equal(calls[0].url, 'http://127.0.0.1:3000/plugins/consult-advisor/stats?sessionId=sess%20a%2Bb')
  assert.equal(calls[0].init.method, 'GET')
  assert.equal(calls[0].init.cache, 'no-store')

  handler = async () => response(200, { ok: true })
  assert.deepEqual(plain(await api.fetchSessionStats('sess-empty')), { ok: true, session: null, global: null, audit: null, modelEfforts: null })

  for (const status of [404, 401, 403]) {
    handler = async () => response(status, { ok: false })
    assert.deepEqual(plain(await api.fetchSessionStats('sess-a')), { ok: false, unsupported: true }, `HTTP ${status}`)
  }
  handler = async () => response(429, { ok: false })
  assert.deepEqual(plain(await api.fetchSessionStats('sess-a')), { ok: false, rateLimited: true })
  handler = async () => { throw new Error('network down') }
  assert.deepEqual(plain(await api.fetchSessionStats('sess-a')), { ok: false, unsupported: true })
  handler = async () => response(200, { ok: false })
  assert.deepEqual(plain(await api.fetchSessionStats('sess-a')), { ok: false, unsupported: true })

  const before = calls.length
  assert.deepEqual(plain(await api.fetchSessionStats('')), { ok: false, unsupported: true })
  assert.equal(calls.length, before, '空 sessionId 不得发请求')

  const noFetchMod = loadClientModule(createReactHarness().react)
  assert.deepEqual(plain(await noFetchMod.__liveStats.fetchSessionStats('sess-a')), { ok: false, unsupported: true })

  assert.equal(api.formatElapsedSec(28400), '28s')
  assert.equal(api.formatElapsedSec(65000), '1m 05s')
  assert.equal(api.formatElapsedSec(0), '0s')
})

test('胶囊在途展示（中文）：触发按钮/圆点 active 与原状态并存，title 与主屏显示阶段、28s、路由与用量且不泄露正文', async () => {
  const timers = createFakeTimers()
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url, init })
    return response(200, { ok: true, global: { totalCalls: 5 }, session: activeSession() })
  }
  const env = await mountLiveCapsule({ fetch, timers, locale: 'zh-CN' })
  try {
    assert.equal(timers.pending.size, 1, '关闭面板但本对话已开启时，应安排首次延迟拉取')
    const firstTimer = [...timers.pending.values()][0]
    assert.equal(firstTimer.delay, 120)
    assert.equal(firstTimer.unrefed, true, '首次延迟定时器必须 unref')

    await env.open()
    const trigger = findTrigger(env.tree)
    assert.ok(trigger)
    assert.equal(trigger.props['data-state'], 'on', '既有 data-state 必须保持')
    assert.equal(trigger.props['data-dot-state'], 'on', '既有 data-dot-state 必须保持')
    assert.equal(trigger.props['data-active'], 'true')
    assert.equal(trigger.props['data-active-phase'], 'thinking')
    const dot = findNodes(trigger, n => n.props?.className === 'ca-capsuleDot')[0]
    assert.equal(dot.props['data-dot-state'], 'on', '圆点既有 data-dot-state 必须保持')
    assert.equal(dot.props['data-active'], 'true')
    assert.match(trigger.props.title, /思考中/)
    assert.match(trigger.props.title, /28s/)
    assert.match(trigger.props['aria-label'], /思考中/)
    assert.match(trigger.props['aria-label'], /28s/)

    const live = findLive(env.tree)
    assert.ok(live, '主屏顶部应渲染在途进度条')
    assert.equal(live.props.role, 'status')
    assert.equal(live.props['data-active-phase'], 'thinking')
    const liveText = collectText(live).join(' ')
    assert.match(liveText, /思考中/)
    assert.match(liveText, /28s/)
    assert.match(liveText, /p\/m/)
    assert.ok(!liveText.includes('SECRET_BODY'), '进度条不得包含任何正文')

    const usage = findUsage(env.tree)
    assert.ok(usage, '存在调用次数与预算上限时应显示会话用量摘要')
    assert.equal(collectText(usage).join(''), '本对话 2/10 次 · 今日 5/30 次')

    await env.settle()
    const pending = [...timers.pending.values()]
    assert.equal(pending.length, 1)
    assert.equal(pending[0].delay, 1500, '存在在途请求时下一轮间隔为 1.5s')
    assert.equal(pending[0].unrefed, true)
    assert.match(calls[0].url, /\/plugins\/consult-advisor\/stats\?sessionId=sess-a$/)
    assert.equal(calls[0].init.method, 'GET')
    assert.equal(calls[0].init.cache, 'no-store')
  } finally {
    env.close()
  }
})

test('胶囊在途展示（英文）：阶段文案为 Thinking，耗时与用量摘要同步呈现', async () => {
  const timers = createFakeTimers()
  const fetch = async () => response(200, { ok: true, global: { totalCalls: 5 }, session: activeSession() })
  const env = await mountLiveCapsule({ fetch, timers, locale: 'en-US' })
  try {
    await env.open()
    const trigger = findTrigger(env.tree)
    assert.equal(trigger.props['data-active'], 'true')
    assert.match(trigger.props.title, /Thinking/)
    assert.match(trigger.props.title, /28s/)
    assert.match(trigger.props['aria-label'], /Thinking/)
    assert.match(trigger.props['aria-label'], /28s/)
    const liveText = collectText(findLive(env.tree)).join(' ')
    assert.match(liveText, /Thinking/)
    assert.match(liveText, /28s/)
    assert.match(liveText, /p\/m/)
    const usageText = collectText(findUsage(env.tree)).join('')
    assert.equal(usageText, 'This chat 2/10 · Today 5/30')
  } finally {
    env.close()
  }
})

test('无预算上限但有调用次数时只显示本对话调用次数', async () => {
  const timers = createFakeTimers()
  const fetch = async () => response(200, {
    ok: true,
    session: {
      totalCalls: 2,
      activeRequests: [],
      budget: { limitSessionCalls: 0, limitDayCalls: 0, sessionCalls: 2, dayCalls: 5 },
    },
  })
  const env = await mountLiveCapsule({ fetch, timers })
  try {
    await env.open()
    assert.equal(collectText(findUsage(env.tree)).join(''), '本对话已调用 2 次')
    assert.equal(findLive(env.tree), undefined)
  } finally {
    env.close()
  }
})

test('轮询节奏：关闭但已开启先延迟拉一次；无在途 3s；有在途 1.5s；只打开未开启且无在途只拉一次', async () => {
  const timers = createFakeTimers()
  let count = 0
  const fetch = async () => {
    count += 1
    return count === 1
      ? response(200, { ok: true, session: { totalCalls: 0, activeRequests: [] } })
      : response(200, { ok: true, session: activeSession() })
  }
  const env = await mountLiveCapsule({ fetch, timers })
  try {
    assert.equal(timers.pending.size, 1)
    assert.equal([...timers.pending.values()][0].delay, 120)
    assert.equal(await timers.runNext(), true)
    await env.settle(3)
    assert.equal(count, 1)
    assert.equal([...timers.pending.values()][0].delay, 3000, '无在途且已开启时 3s 轮询')
    assert.equal([...timers.pending.values()][0].unrefed, true)

    assert.equal(await timers.runNext(), true)
    await env.settle(3)
    assert.equal(count, 2)
    assert.equal(findTrigger(env.tree).props['data-active'], 'true')
    assert.equal([...timers.pending.values()][0].delay, 1500, '存在在途时 1.5s 轮询')
    assert.equal([...timers.pending.values()][0].unrefed, true)
  } finally {
    env.close()
  }

  const timers2 = createFakeTimers()
  let count2 = 0
  const fetch2 = async () => {
    count2 += 1
    return response(200, { ok: true, session: { totalCalls: 0, activeRequests: [] } })
  }
  const env2 = await mountLiveCapsule({ fetch: fetch2, timers: timers2, enabled: false })
  try {
    assert.equal(timers2.pending.size, 0, '未开启且未打开面板不轮询')
    await env2.open()
    await env2.settle(3)
    assert.equal(count2, 1, '只打开未开启且无在途时仅初始拉取 1 次')
    assert.equal(timers2.pending.size, 0, '初始拉取后不得继续轮询')
  } finally {
    env2.close()
  }
})

test('429 退避至 10000ms；页面隐藏暂停调度，恢复可见立即补拉一次', async () => {
  const timers = createFakeTimers()
  const doc = createFakeDocument()
  let count = 0
  const fetch = async () => {
    count += 1
    if (count === 1) return response(429, { ok: false })
    return response(200, { ok: true, session: activeSession() })
  }
  const env = await mountLiveCapsule({ fetch, timers, document: doc, enabled: false })
  try {
    await env.open()
    await env.settle(3)
    assert.equal(count, 1)
    assert.equal(timers.pending.size, 1)
    assert.equal([...timers.pending.values()][0].delay, 10000, '429 必须退避到 10s')
    assert.equal([...timers.pending.values()][0].unrefed, true)

    doc.setHidden(true)
    assert.equal(timers.pending.size, 0, '隐藏态必须清掉待执行定时器')
    await env.settle()
    assert.equal(count, 1, '隐藏态不得继续拉取')

    doc.setHidden(false)
    await env.settle(3)
    assert.equal(count, 2, '恢复可见应补拉一次')
    assert.equal(findTrigger(env.tree).props['data-active'], 'true')
    assert.equal([...timers.pending.values()][0].delay, 1500)
    assert.equal(doc.listenerCount('visibilitychange'), 1)
  } finally {
    env.close()
    assert.equal(doc.listenerCount('visibilitychange'), 0, '卸载后应移除 visibilitychange 监听')
  }
})

test('收到 404（unsupported）立即清空旧在途态并停止继续拉取，重开面板也不重试', async () => {
  const timers = createFakeTimers()
  let count = 0
  const fetch = async () => {
    count += 1
    if (count === 1) return response(200, { ok: true, session: activeSession() })
    return response(404, { ok: false })
  }
  const env = await mountLiveCapsule({ fetch, timers })
  try {
    await env.open()
    await env.settle(2)
    assert.equal(findTrigger(env.tree).props['data-active'], 'true')
    assert.ok(findLive(env.tree))
    assert.equal(timers.pending.size, 1)
    assert.equal([...timers.pending.values()][0].delay, 1500)

    assert.equal(await timers.runNext(), true)
    await env.settle(3)
    assert.equal(count, 2)
    assert.equal(findTrigger(env.tree).props['data-active'], undefined, '404 后必须立即清空旧在途态')
    assert.equal(findLive(env.tree), undefined)
    assert.equal(timers.pending.size, 0, 'unsupported 后必须停表')

    findTrigger(env.tree).props.onClick()
    env.tree = env.harness.rerender()
    await env.settle(2)
    await env.open()
    await env.settle(2)
    assert.equal(count, 2, 'unsupported 后重开面板不得再拉取')
    assert.equal(timers.pending.size, 0)
  } finally {
    env.close()
  }
})

test('切换 sessionId 立即清空旧态；旧回包不覆盖新会话；卸载后过期回包不抛错且无残留定时器', async () => {
  const timers = createFakeTimers()
  const deferred = []
  let count = 0
  const fetch = async url => {
    count += 1
    if (count === 1) return response(200, { ok: true, session: activeSession() })
    return new Promise(resolve => {
      deferred.push({ url, resolve })
    })
  }
  const env = await mountLiveCapsule({ fetch, timers })
  try {
    await env.open()
    await env.settle(2)
    assert.equal(findTrigger(env.tree).props['data-active'], 'true')
    assert.match(collectText(findLive(env.tree)).join(' '), /思考中/)
    assert.equal(timers.pending.size, 1)

    // 切换到新会话：新会话请求挂起期间，旧会话在途态必须已经不可见，旧定时器已清。
    env.tree = env.renderProps({ ...env.props, sessionId: 'sess-b' })
    assert.equal(count, 2)
    assert.match(deferred[0].url, /sessionId=sess-b$/)
    assert.equal(findTrigger(env.tree).props['data-active'], undefined, '切换 sessionId 后旧在途态立即清空')
    assert.equal(findLive(env.tree), undefined)
    assert.equal(timers.pending.size, 0, '切换会话时应清掉旧轮询定时器')

    deferred[0].resolve(response(200, {
      ok: true,
      session: {
        totalCalls: 3,
        activeRequests: [{
          requestId: 'req-2',
          sessionId: 'sess-b',
          route: 'q/n',
          phase: 'output',
          activity: 'active',
          outcome: 'pending',
          elapsedMs: 5200,
        }],
      },
    }))
    await env.settle(3)
    assert.equal(findTrigger(env.tree).props['data-active'], 'true')
    assert.equal(findTrigger(env.tree).props['data-active-phase'], 'output')
    const liveText = collectText(findLive(env.tree)).join(' ')
    assert.match(liveText, /输出中/)
    assert.match(liveText, /5s/)
    assert.match(liveText, /q\/n/)
    assert.equal(timers.pending.size, 1)
    assert.equal([...timers.pending.values()][0].delay, 1500)

    // 让新会话进入下一轮挂起请求，随后卸载组件；回包到达后应被丢弃。
    assert.equal(await timers.runNext(), true)
    assert.equal(count, 3)
    assert.match(deferred[1].url, /sessionId=sess-b$/)
    env.close()
    assert.equal(timers.pending.size, 0, '卸载必须清掉所有定时器')
    deferred[1].resolve(response(200, {
      ok: true,
      session: activeSession({ totalCalls: 99 }),
    }))
    await flush()
    await flush()
    assert.equal(timers.pending.size, 0, '卸载后的过期回包不得重新安排定时器')
  } catch (error) {
    env.close()
    throw error
  }
})

test('空 sessionId 或子代理不启动轮询', async () => {
  const timers = createFakeTimers()
  let count = 0
  const fetch = async () => {
    count += 1
    return response(200, { ok: true, session: activeSession() })
  }
  const empty = await mountLiveCapsule({ fetch, timers, sessionId: '' })
  try {
    assert.equal(count, 0)
    assert.equal(timers.pending.size, 0)
  } finally {
    empty.close()
  }

  const timers2 = createFakeTimers()
  let count2 = 0
  const fetch2 = async () => {
    count2 += 1
    return response(200, { ok: true, session: activeSession() })
  }
  const sub = await mountLiveCapsule({ fetch: fetch2, timers: timers2, isSubagent: true })
  try {
    assert.equal(sub.tree, null)
    assert.equal(count2, 0)
    assert.equal(timers2.pending.size, 0)
  } finally {
    sub.close()
  }
})

test('在途态下关闭顾问且收起弹窗（wantsLive 变 false）立即清除 data-active，圆点不卡在脉冲态', async () => {
  const timers = createFakeTimers()
  const fetch = async () => response(200, { ok: true, session: activeSession() })
  const env = await mountLiveCapsule({ fetch, timers })
  try {
    await env.open()
    await env.settle(2)
    assert.equal(findTrigger(env.tree).props['data-active'], 'true')
    let dot = findNodes(findTrigger(env.tree), n => n.props?.className === 'ca-capsuleDot')[0]
    assert.equal(dot.props['data-active'], 'true')

    // 先关闭顾问开关（弹窗还开着时 wantsLive 仍为 true，保持拉取），再收起弹窗使 wantsLive 变 false。
    env.tree = env.renderProps({
      ...env.props,
      useProjection: key => key === 'consultAdvisorSession'
        ? { enabled: false, provider: 'p', model: 'm', strategy: 'breakthrough', reasoningEffort: 'high' }
        : null,
    })
    await env.settle(2)
    assert.equal(findTrigger(env.tree).props['data-active'], 'true', '仅关闭开关但弹窗仍开时仍属拉取态')

    findTrigger(env.tree).props.onClick()
    env.tree = env.harness.rerender()
    await env.settle(3)
    assert.equal(findTrigger(env.tree).props['data-active'], undefined, 'wantsLive 变 false 后外层 data-active 必须立即清除')
    dot = findNodes(findTrigger(env.tree), n => n.props?.className === 'ca-capsuleDot')[0]
    assert.equal(dot.props['data-active'], undefined, '圆点不得永久停留在脉冲态')
    assert.equal(timers.pending.size, 0, '停止轮询后不得残留定时器')
  } finally {
    env.close()
  }
})

test('阶段判定优先级：thinking+quiet 显示等待上游响应，output+quiet 仍保持输出中', async () => {
  const timers = createFakeTimers()
  let count = 0
  const fetch = async () => {
    count += 1
    const phase = count === 1 ? 'thinking' : 'output'
    return response(200, {
      ok: true,
      session: {
        totalCalls: 1,
        activeRequests: [{
          requestId: 'req-' + count,
          sessionId: 'sess-a',
          channel: 'tool',
          route: 'p/m',
          phase,
          activity: 'quiet',
          elapsedMs: count === 1 ? 12000 : 15000,
        }],
      },
    })
  }
  const env = await mountLiveCapsule({ fetch, timers })
  try {
    await env.open()
    await env.settle(2)
    let liveText = collectText(findLive(env.tree)).join(' ')
    assert.match(liveText, /等待上游响应/)
    assert.doesNotMatch(liveText, /思考中/)
    let trigger = findTrigger(env.tree)
    assert.match(trigger.props.title, /等待上游响应/)
    assert.match(trigger.props.title, /12s/)
    assert.equal(timers.pending.size, 1)
    assert.equal([...timers.pending.values()][0].delay, 1500)

    assert.equal(await timers.runNext(), true)
    await env.settle(3)
    liveText = collectText(findLive(env.tree)).join(' ')
    assert.match(liveText, /输出中/)
    assert.doesNotMatch(liveText, /等待上游响应/)
    trigger = findTrigger(env.tree)
    assert.match(trigger.props.title, /输出中/)
    assert.match(trigger.props.title, /15s/)
  } finally {
    env.close()
  }
})
