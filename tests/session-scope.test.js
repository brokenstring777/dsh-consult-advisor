import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'

import { apply } from '../index.js'
import { createAdvisorState } from '../src/advisor-state.js'
import { createAdvisorCommand } from '../src/advisor-command.js'
import { normalizeConfig } from '../src/config.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'
import {
  SESSION_SCOPE_PROJECTION_KEY,
  createSessionScopeProjectionDefinition,
  foldSessionScopeEvent,
  overrideFromProjectionState,
  parseSessionScopeCommand,
  viewOfSessionScopeState,
} from '../src/session-scope.js'
import { summarizeObservation } from '../scripts/observe-nudges.mjs'

let cmdSeq = 0
const commandRun = (args, opts = {}) => {
  const commandId = Object.hasOwn(opts, 'commandId') ? opts.commandId : `cmd-test-${++cmdSeq}`
  const source = Object.hasOwn(opts, 'source') ? opts.source : { kind: 'user' }
  const name = Object.hasOwn(opts, 'name') ? opts.name : 'advisor'
  return {
    type: 'command/run',
    data: {
      ...(commandId === undefined ? {} : { commandId }),
      name,
      args,
      ...(source === undefined ? {} : { source }),
    },
  }
}
const commandDone = (commandId, kind = 'success') => ({
  type: 'command/done',
  data: { commandId, kind },
})
const applyCommand = (state, args, kind = 'success') => {
  const run = commandRun(args)
  const pending = foldSessionScopeEvent(state, run)
  return foldSessionScopeEvent(pending, commandDone(run.data.commandId, kind))
}

test('会话覆盖解析：只识别 session 命名空间与完整路由', () => {
  assert.equal(parseSessionScopeCommand('on'), null)
  assert.deepEqual(parseSessionScopeCommand('session'), { kind: 'status' })
  assert.deepEqual(parseSessionScopeCommand('session on'), { kind: 'enabled', value: true })
  assert.deepEqual(parseSessionScopeCommand('session off'), { kind: 'enabled', value: false })
  assert.deepEqual(parseSessionScopeCommand('session enabled on'), { kind: 'enabled', value: true })
  assert.deepEqual(parseSessionScopeCommand('session enabled off'), { kind: 'enabled', value: false })
  assert.deepEqual(parseSessionScopeCommand('session enabled inherit'), { kind: 'enabled', value: undefined })
  assert.equal(parseSessionScopeCommand('session enabled bogus').kind, 'bad')
  assert.deepEqual(parseSessionScopeCommand('session strategy breakthrough'), { kind: 'strategy', value: 'breakthrough' })
  assert.deepEqual(parseSessionScopeCommand('session strategy inherit'), { kind: 'strategy', value: undefined })
  assert.deepEqual(parseSessionScopeCommand('session model p/m'), { kind: 'model', value: { provider: 'p', model: 'm' } })
  assert.deepEqual(parseSessionScopeCommand('session model openrouter/anthropic/claude-3.5'), {
    kind: 'model', value: { provider: 'openrouter', model: 'anthropic/claude-3.5' },
  })
  assert.deepEqual(parseSessionScopeCommand('session model inherit'), { kind: 'model', value: undefined })
  assert.equal(parseSessionScopeCommand('session strategy invalid').kind, 'bad')
  assert.equal(parseSessionScopeCommand('session model bare-model').kind, 'bad')
})

test('会话投影：配对 command/run + command/done(success) 才提交，拒绝伪造来源与失败命令', () => {
  const definition = createSessionScopeProjectionDefinition()
  let state = definition.init()
  assert.equal(foldSessionScopeEvent(state, { type: 'user/message' }), state)
  assert.equal(foldSessionScopeEvent(state, commandRun(' on')), state, '全局 on 不进入会话覆盖')
  assert.equal(foldSessionScopeEvent(state, commandRun(' bare-model')), state, '裸模型不进入会话覆盖')

  // 来源校验与配对校验：缺 commandId、非 user 来源、未完成或失败的命令均不得改写覆盖。
  assert.equal(foldSessionScopeEvent(state, commandRun(' session on', { commandId: undefined })), state, '缺 commandId 必须忽略')
  assert.equal(foldSessionScopeEvent(state, commandRun(' session on', { source: undefined })), state, '缺 source 必须忽略')
  assert.equal(foldSessionScopeEvent(state, commandRun(' session on', { source: { kind: 'agent' } })), state, '非 user 来源必须忽略')
  assert.equal(foldSessionScopeEvent(state, commandRun(' session on', { source: { kind: 'plugin:other' } })), state, '其他插件来源必须忽略')

  const pendingOnly = foldSessionScopeEvent(state, commandRun(' session on'))
  assert.deepEqual(overrideFromProjectionState(pendingOnly), {}, '仅 command/run 未 done 时不得生效')
  assert.equal(pendingOnly.rev, 0)
  const mismatchedDone = foldSessionScopeEvent(pendingOnly, commandDone('cmd-other-id', 'success'))
  assert.equal(mismatchedDone, pendingOnly, 'commandId 不匹配的 done 必须忽略')
  const failedDone = foldSessionScopeEvent(pendingOnly, commandDone(pendingOnly.pending.commandId, 'error'))
  assert.equal(failedDone.pending, null)
  assert.deepEqual(overrideFromProjectionState(failedDone), {}, 'command/done(error) 不得提交覆盖')
  assert.equal(failedDone.rev, 0)

  state = applyCommand(state, ' session on')
  assert.equal(state.enabled, true)
  assert.equal(state.rev, 1)
  state = applyCommand(state, ' session strategy proactive')
  state = applyCommand(state, ' session model p/m')
  assert.deepEqual(overrideFromProjectionState(state), { enabled: true, strategy: 'proactive', provider: 'p', model: 'm' })
  assert.equal(state.rev, 3)

  const inherited = applyCommand(state, ' session strategy inherit')
  assert.equal(inherited.strategy, null)
  assert.equal(inherited.enabled, true)
  const enabledInherited = applyCommand(inherited, ' session enabled inherit')
  assert.equal(enabledInherited.enabled, null, 'session enabled inherit 仅清除启停覆盖')
  assert.equal(enabledInherited.provider, 'p', 'session enabled inherit 不得误清固定模型 provider')
  assert.equal(enabledInherited.model, 'm', 'session enabled inherit 不得误清固定模型 model')
  const reset = applyCommand(enabledInherited, ' session reset')
  assert.deepEqual(overrideFromProjectionState(reset), {})
  assert.equal(reset.rev, 6)
  const invalid = foldSessionScopeEvent(reset, commandRun(' session nonsense'))
  assert.equal(invalid, reset, '非法参数不改变投影')
})

test('P1 回归：旧完整 provider/model 与旧 /advisor reset|default 正确折叠，reset 后不复活', () => {
  const initial = createSessionScopeProjectionDefinition().init()
  const pinned = applyCommand(initial, ' antigravity/gemini-4-neon')
  assert.deepEqual(overrideFromProjectionState(pinned), {
    enabled: true, provider: 'antigravity', model: 'gemini-4-neon',
  })
  const afterReset = applyCommand(pinned, ' reset')
  assert.deepEqual(overrideFromProjectionState(afterReset), {}, '旧 /advisor reset 必须清空投影覆盖')
  assert.ok(afterReset.rev > pinned.rev)

  const pinned2 = applyCommand(afterReset, ' openrouter/anthropic/claude-3.5')
  assert.deepEqual(overrideFromProjectionState(pinned2), {
    enabled: true, provider: 'openrouter', model: 'anthropic/claude-3.5',
  })
  const afterDefault = applyCommand(pinned2, ' default')
  assert.deepEqual(overrideFromProjectionState(afterDefault), {}, '旧 /advisor default 必须清空投影覆盖')
})

test('投影 schema 与 wire 视图接受合法状态并拒绝损坏缓存（wire 不泄露 pending）', () => {
  const definition = createSessionScopeProjectionDefinition()
  assert.equal(definition.stateVersion, 2)
  const stateWithPending = {
    enabled: false, strategy: 'breakthrough', provider: 'p', model: 'm', rev: 2,
    pending: { commandId: 'cmd-1', patch: { enabled: true } },
  }
  assert.deepEqual(definition.stateSchema.parse(stateWithPending), stateWithPending)
  const view = definition.wire.view(stateWithPending)
  assert.deepEqual(view, { enabled: false, strategy: 'breakthrough', provider: 'p', model: 'm', rev: 2 })
  assert.equal(Object.hasOwn(view, 'pending'), false)
  assert.deepEqual(definition.wire.viewSchema.parse(view), view)
  assert.throws(() => definition.stateSchema.parse({ enabled: 'yes' }))
  assert.equal(definition.stateSchema.safeParse({ strategy: 'bogus' }).success, false)
  assert.equal(definition.stateSchema.safeParse({ pending: { commandId: '', patch: {} } }).success, false)
  assert.equal(definition.stateSchema.safeParse({ pending: { commandId: 'c1', patch: { badKey: 1 } } }).success, false)
})

test('advisorState.replace 回灌相同状态不改版本，变化才作废旧卡', () => {
  const state = createAdvisorState()
  state.replace('s1', { enabled: true, strategy: 'minimax' })
  const rev = state.revisionOf('s1')
  state.replace('s1', { enabled: true, strategy: 'minimax' })
  assert.equal(state.revisionOf('s1'), rev)
  const next = state.set('s1', { strategy: undefined, enabled: false })
  assert.deepEqual(next, { enabled: false })
  assert.ok(state.revisionOf('s1') > rev)
  state.replace('s1', {})
  assert.deepEqual(state.get('s1'), {})
})

test('/advisor session 只写会话覆盖，status 显示字段来源并遵守全局硬刹车', async () => {
  const global = { enabled: false, provider: 'global-p', model: 'global-m', strategy: 'minimax' }
  const state = createAdvisorState()
  const globalWrites = []
  const command = createAdvisorCommand({
    readConfig: () => global,
    readSession: id => state.get(id),
    writeSession: (id, patch) => state.set(id, patch),
    resetSession: id => state.reset(id),
    writeGlobal: async patch => { globalWrites.push(patch); return true },
  })
  const invocation = rawInput => ({ agent: { session: { id: 's1' } }, rawInput })
  let result = await command.handler(invocation(' session on'))
  assert.equal(result.kind, 'success')
  assert.deepEqual(globalWrites, [])
  assert.deepEqual(global, { enabled: false, provider: 'global-p', model: 'global-m', strategy: 'minimax' })
  assert.deepEqual(state.get('s1'), { enabled: true })
  assert.deepEqual(state.get('s2'), {})

  await command.handler(invocation(' session strategy breakthrough'))
  await command.handler(invocation(' session model p/m'))
  // 全局关时受硬刹车阻断
  result = await command.handler(invocation(' status'))
  assert.match(result.text, /Advisor: off \(blocked by global switch/)
  assert.match(result.text, /Session scope: enabled=off \(blocked by global; session=on\) · strategy=breakthrough \(session\) · model=p\/m \(session\)/)

  // 打开全局后，会话覆盖完整生效
  global.enabled = true
  result = await command.handler(invocation(' status'))
  assert.match(result.text, /Session scope: enabled=on \(session\) · strategy=breakthrough \(session\) · model=p\/m \(session\)/)

  await command.handler(invocation(' session off'))
  result = await command.handler(invocation(' status'))
  assert.match(result.text, /Session scope: enabled=off \(session\)/)
  // 单字段恢复启停：只清 enabled，不误清已固定的策略和模型。
  result = await command.handler(invocation(' session enabled inherit'))
  assert.equal(result.kind, 'success')
  assert.deepEqual(state.get('s1'), { strategy: 'breakthrough', provider: 'p', model: 'm' })
  assert.match(result.text, /Session scope: enabled=on \(global\) · strategy=breakthrough \(session\) · model=p\/m \(session\)/)
  await command.handler(invocation(' session reset'))
  assert.deepEqual(state.get('s1'), {})
  assert.deepEqual(globalWrites, [], '整个会话级流程不得改全局')
})

test('观察主队列排除会话覆盖轮次（含关闭回合），不计入预注册提醒事件', () => {
  const records = [
    { ts: 10, kind: 'turn', sessionId: 'session-a', nudgeInjected: 1, nudgeFollowed: 1, strategy: 'breakthrough' },
    { ts: 20, kind: 'turn', sessionId: 'session-b', nudgeInjected: 1, nudgeFollowed: 0, strategy: 'breakthrough', sessionScope: true },
    { ts: 30, kind: 'turn', sessionId: 'session-c', nudgeInjected: 0, nudgeFollowed: 0, strategy: 'breakthrough', sessionScope: true },
  ]
  const summary = summarizeObservation(records, { t0: 0, prefixes: ['synth-'] })
  assert.equal(summary.sinceT0.excludedBySessionScope, 2)
  assert.equal(summary.sinceT0.records, 1)
  assert.equal(summary.reminders.independentReminderEvents, 1)
  assert.equal(summary.reminders.followedEvents, 1)
})

test('确认卡期间修改会话覆盖：旧派发作废且零派发', async () => {
  for (const [label, patch] of [
    ['关闭本对话', { enabled: false }],
    ['切换本对话策略', { strategy: 'proactive' }],
    ['固定本对话模型', { provider: 'remote', model: 'second' }],
  ]) {
    const base = normalizeConfig({
      enabled: true, provider: 'remote', model: 'first', strategy: 'minimax',
      confirmBeforeSend: true, reviewProfile: 'security',
    }).config
    const state = createAdvisorState()
    const sessionId = 's1'
    const effectiveConfig = id => {
      const override = state.get(id)
      const enabled = typeof override.enabled === 'boolean' ? override.enabled : base.enabled
      const strategy = typeof override.strategy === 'string' ? override.strategy : base.strategy
      const provider = override.provider || base.provider
      const model = override.model || base.model
      return {
        ...base, enabled, strategy, provider, model,
        ...(provider !== base.provider || model !== base.model ? { route: `${provider}/${model}` } : {}),
        sessionScopeOrigin: 'session',
        sessionScopeRevision: state.revisionOf(id),
        sessionScopeState: override,
      }
    }
    const sent = []
    const cards = []
    let answered = false
    const runtime = createRuntime({ insights: { record() {}, reserveId: () => 'd-test', recordTurnSummary() { return true } } })
    const session = {
      id: sessionId, header: { delegationDepth: 0, isSeeded: false }, append() {},
    }
    const agent = {
      session, model: { current: () => ({ provider: 'local', model: 'main' }) }, inject() {},
    }
    for (const event of [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Review this change.' }] } },
      { type: 'tool/call', data: { name: 'edit', callId: 'c1', arguments: '{}' } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } },
      { type: 'step/end', data: {} }, { type: 'step/end', data: {} },
    ]) runtime.recordSessionEvent(session, event, 100)
    const ctx = {
      get: () => undefined,
      userQuestions: {
        async ask({ questions }) {
          cards.push(questions[0])
          // 确认卡已弹出、尚未作答：此时模拟用户在胶囊里改本会话覆盖。
          state.set(sessionId, patch)
          answered = true
          return { answers: [{ id: questions[0].id, selected: ['发送这一次'] }] }
        },
      },
      llm: {
        async prepareCall(route) {
          return {
            config: { ...route }, async *stream(request) {
              sent.push(request)
              yield { type: 'text-delta', index: 0, text: '[concern] Should never dispatch.' }
              yield { type: 'finish', reason: { kind: 'stop' } }
            },
          }
        },
      },
    }
    const tool = createTool(ctx, id => effectiveConfig(id), runtime, undefined, state, () => true)
    const result = await tool.execute({ phase: 'solve' }, {
      agent, turn: 1, step: 2, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.equal(cards.length, 1, `${label}：应确实弹出确认卡`)
    assert.equal(answered, true, `${label}：确认卡期间应已修改会话覆盖`)
    assert.equal(state.revisionOf(sessionId), 1, `${label}：覆盖版本应递增`)
    assert.equal(sent.length, 0, `${label}：旧派发必须零物理派发、零送达`)
    assert.equal(result.status, 'stale', `${label}：结果应为 stale`)
    assert.equal(result.reason, 'dispatch_scope_changed', `${label}：原因应为派发口径已变化`)
    state.dispose()
  }
})

/** 造一个带会话投影、命令、事件与四通道钩子的插件级测试宿主。 */
function makePluginHarness(initialConfig, { confirm = true, onAsk } = {}) {
  const raw = { ...initialConfig }
  const listeners = new Map()
  const commands = new Map()
  const tools = []
  const sent = []
  const cards = []
  const projections = new Map()
  const projStates = new WeakMap()

  const emit = (eventName, ...args) => {
    const list = listeners.get(eventName) ?? []
    for (const fn of list) fn(...args)
  }
  const emitAsync = async (eventName, ...args) => {
    const list = listeners.get(eventName) ?? []
    for (const fn of list) await fn(...args)
  }
  const runWaterfall = async (eventName, payload) => {
    const list = listeners.get(eventName) ?? []
    let idx = 0
    const next = async () => {
      if (idx >= list.length) return { kind: 'allow', messages: payload.messages ?? [] }
      const fn = list[idx++]
      return fn(payload, next)
    }
    return next()
  }

  const pushSessionEvent = (session, event) => {
    const def = projections.get(SESSION_SCOPE_PROJECTION_KEY)
    if (def) {
      const prev = projStates.get(session) ?? def.init()
      projStates.set(session, def.apply(prev, event))
    }
    session._events.push(event)
    emit('session/event', session, event)
  }

  const runAdvisorCommand = async (agent, rawInput, { source = { kind: 'user' }, forceError = false } = {}) => {
    const cmd = commands.get('advisor')
    assert.ok(cmd, 'advisor 命令应已注册')
    const commandId = `cmd-e2e-${++cmdSeq}`
    pushSessionEvent(agent.session, {
      type: 'command/run',
      data: { commandId, name: 'advisor', args: rawInput, source },
    })
    const res = forceError
      ? { kind: 'error', text: 'forced admission error' }
      : await cmd.handler({ agent, rawInput })
    pushSessionEvent(agent.session, {
      type: 'command/done',
      data: { commandId, kind: res.kind, text: res.text },
    })
    return res
  }

  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    on(eventName, fn) {
      if (!listeners.has(eventName)) listeners.set(eventName, [])
      listeners.get(eventName).push(fn)
      return () => {
        const arr = listeners.get(eventName)
        if (!arr) return
        const i = arr.indexOf(fn)
        if (i >= 0) arr.splice(i, 1)
      }
    },
    get(service) {
      if (service === 'sessionProjections') {
        return {
          async register(def) {
            projections.set(def.key, def)
            return {
              stateOf(session) {
                return projStates.get(session) ?? def.init()
              },
              dispose() { projections.delete(def.key) },
            }
          },
        }
      }
      if (service === 'settings') {
        return {
          invalidate() {},
          async mutate(_id, ops) {
            for (const op of ops) {
              if (op.op === 'set') raw[op.path[0]] = op.value
              if (op.op === 'unset') delete raw[op.path[0]]
            }
            emit('loader/volatile-update', ops.map(o => o.path))
          },
        }
      }
      return undefined
    },
    tools: {
      include(registry) { tools.push(registry); return () => {} },
      register() { return () => {} },
    },
    commands: {
      register(def) { commands.set(def.name, def); return () => commands.delete(def.name) },
    },
    agents: { list: () => [], get: () => undefined },
    systemPrompt: {
      registerSection() { return () => {} },
      registerContext() { return () => {} },
    },
    userQuestions: {
      async ask({ questions }) {
        cards.push(questions[0])
        if (typeof onAsk === 'function') await onAsk(questions[0])
        return { answers: [{ id: questions[0].id, selected: [confirm ? '发送这一次' : '不发送'] }] }
      },
    },
    llm: {
      async prepareCall(route) {
        return {
          config: { ...route },
          async *stream(request) {
            sent.push({ route, request })
            yield { type: 'text-delta', index: 0, text: '[concern] Check edge case.' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }

  const dispose = apply(ctx, raw)
  const makeSession = id => {
    const appended = []
    const session = {
      id,
      header: { delegationDepth: 0, isSeeded: false },
      _events: [],
      appended,
      append(type, data) {
        appended.push({ type, data })
        pushSessionEvent(session, { type, data })
      },
    }
    const agent = {
      session,
      model: { current: () => ({ provider: 'local', model: 'main' }) },
      injected: [],
      inject(msg) { agent.injected.push(msg) },
      steer(msg) { agent.injected.push(msg) },
    }
    return { session, agent }
  }

  return {
    raw, ctx, sent, cards, tools,
    emit, emitAsync, runWaterfall, pushSessionEvent, runAdvisorCommand, makeSession,
    getTool: () => tools[0]?.get?.('consult_advisor') ?? tools[0]?.getAll?.()?.[0],
    dispose,
  }
}

test('安全回归：本对话开+固定模型仍强制走 outbound 脱敏与确认指纹，不绕过安全闸门', async () => {
  const h = makePluginHarness({
    enabled: true, provider: 'remote', model: 'global-m', strategy: 'minimax',
    confirmBeforeSend: true, redactBeforeSend: true, secretPolicy: 'mask',
    decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    const { session, agent } = h.makeSession('s-redact')
    await h.runAdvisorCommand(agent, ' session on')
    await h.runAdvisorCommand(agent, ' session model remote/pinned-m')
    const secret = 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890'
    for (const ev of [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: `Check C:\\Users\\Alice\\repo and key ${secret}` }] } },
      { type: 'tool/call', data: { name: 'edit', callId: 'c1', arguments: '{}' } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } },
      { type: 'step/end', data: {} },
    ]) h.pushSessionEvent(session, ev)

    const tool = h.getTool()
    assert.ok(tool)
    const res = await tool.execute({ phase: 'plan' }, {
      agent, turn: 1, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.equal(res.status, 'ok')
    assert.equal(h.cards.length, 1, '会话覆盖不得绕过确认卡')
    assert.equal(h.sent.length, 1)
    assert.equal(h.sent[0].route.model, 'pinned-m', '应派发到会话固定模型')
    const serialized = JSON.stringify(h.sent[0].request)
    assert.equal(serialized.includes(secret), false, '凭据必须被脱敏，不得原样外发')
    assert.equal(serialized.includes('Alice'), false, '本地用户路径必须被脱敏')
  } finally {
    h.dispose()
  }
})

test('安全回归：确认期间改全局硬刹车、改全局隐私档、改模型 pin、执行 /advisor reset 均零派发且不复活', async () => {
  const cases = [
    ['全局硬刹车关闭', async (h) => { h.raw.enabled = false }],
    ['改全局隐私档', async (h) => { h.raw.privacyTier = 'summary' }],
    ['改会话模型 pin', async (h, agent) => { await h.runAdvisorCommand(agent, ' session model remote/other-m') }],
    ['旧命令 /advisor reset', async (h, agent) => { await h.runAdvisorCommand(agent, ' reset') }],
    ['新命令 /advisor session reset', async (h, agent) => { await h.runAdvisorCommand(agent, ' session reset') }],
  ]
  for (const [label, mutateDuringConfirm] of cases) {
    let agentRef
    const h = makePluginHarness({
      enabled: true, provider: 'remote', model: 'global-m', strategy: 'minimax',
      confirmBeforeSend: true, decisionLogEnabled: false,
    }, {
      async onAsk() { await mutateDuringConfirm(h, agentRef) },
    })
    await new Promise(r => setImmediate(r))
    try {
      const { session, agent } = h.makeSession(`s-mid-${label}`)
      agentRef = agent
      await h.runAdvisorCommand(agent, ' remote/pinned-m')
      for (const ev of [
        { type: 'turn/start', data: { turn: 1 } },
        { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Review this.' }] } },
        { type: 'tool/call', data: { name: 'edit', callId: 'c1', arguments: '{}' } },
        { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } },
      ]) h.pushSessionEvent(session, ev)

      const tool = h.getTool()
      const res = await tool.execute({ phase: 'plan' }, {
        agent, turn: 1, step: 1, signal: new AbortController().signal,
        modelSelection: { provider: 'local', model: 'main' },
      })
      assert.equal(h.cards.length, 1, `${label}：应先弹确认卡`)
      assert.equal(h.sent.length, 0, `${label}：变更后必须零物理派发`)
      assert.equal(res.status, 'stale', `${label}：结果应为 stale`)
      assert.equal(res.reason, 'dispatch_scope_changed', `${label}：原因应为派发口径变化`)

      if (label === '旧命令 /advisor reset') {
        // P1 专项：再发一条无关会话事件触发投影回灌，确认覆盖绝不复活。
        h.pushSessionEvent(session, { type: 'step/end', data: {} })
        const status = await h.runAdvisorCommand(agent, ' status')
        assert.match(status.text, /from settings/, 'reset 后后续会话事件不得复活旧模型覆盖')
        assert.match(status.text, /remote\/global-m/)
      }
    } finally {
      h.dispose()
    }
  }
})

test('安全回归：全局硬刹车与 session off 下，tool / proactive / finalReview / audit 四通道全部零派发', async () => {
  for (const [label, globalEnabled, setupSession] of [
    ['全局硬刹车（全局关 + 本对话开 + 固定模型）', false, async (h, agent) => {
      await h.runAdvisorCommand(agent, ' session on')
      await h.runAdvisorCommand(agent, ' session strategy proactive')
      await h.runAdvisorCommand(agent, ' session model remote/pinned-m')
    }],
    ['会话关闭（全局开 + session off）', true, async (h, agent) => {
      await h.runAdvisorCommand(agent, ' session off')
    }],
  ]) {
    const h = makePluginHarness({
      enabled: globalEnabled, provider: 'remote', model: 'global-m',
      strategy: 'proactive', reviewEverySteps: 1, finalReview: true,
      confirmBeforeSend: false, decisionLogEnabled: false,
    })
    await new Promise(r => setImmediate(r))
    try {
      const { session, agent } = h.makeSession(`s-zero-${label}`)
      // 在会话关闭前若全局为开，先登记一次 audit，再关会话，验证 audit 也不派发。
      if (globalEnabled) {
        const markRes = await h.runAdvisorCommand(agent, ' audit')
        assert.equal(markRes.kind, 'success')
      }
      await setupSession(h, agent)
      for (const ev of [
        { type: 'turn/start', data: { turn: 1 } },
        { type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'Do work.' }] } },
        { type: 'tool/call', data: { name: 'edit', callId: 'c1', arguments: '{}' } },
        { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Finished.' }] } } },
        { type: 'step/end', data: {} },
      ]) h.pushSessionEvent(session, ev)

      // 1. tool 通道
      const tool = h.getTool()
      const toolRes = await tool.execute({ phase: 'plan' }, {
        agent, turn: 1, step: 1, signal: new AbortController().signal,
        modelSelection: { provider: 'local', model: 'main' },
      })
      assert.equal(toolRes.status, 'not_applicable', `${label}: tool 必须被拦截`)

      // 2. proactive 通道
      await h.runWaterfall('agent/pre-step', {
        agent, step: 1, signal: new AbortController().signal,
        modelSelection: { provider: 'local', model: 'main' }, messages: [],
      })

      // 3 & 4. audit + finalReview 通道
      await h.emitAsync('agent/turn-stopping', {
        agent, turn: 1, signal: new AbortController().signal,
      })

      assert.equal(h.sent.length, 0, `${label}：四通道合计必须零物理派发`)
    } finally {
      h.dispose()
    }
  }
})

test('P4 回归：pendingRouteOverride 异步窗口内仍保留非法 secretPolicy/privacyTier 报错，不得绕过 fail-closed', async () => {
  const h = makePluginHarness({
    enabled: true, provider: 'remote', model: 'old-m', route: 'remote/old-m',
    secretPolicy: 'invalid-policy', confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    const { session, agent } = h.makeSession('s-p4')
    // 模拟设置页改 route，进入 pendingRouteOverride !== null 窗口（未等异步 schedulePatchSync 落盘）。
    h.raw.route = 'remote/new-m'
    h.emit('loader/volatile-update', [['route']])
    for (const ev of [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Hi' }] } },
      { type: 'tool/call', data: { name: 'edit', callId: 'c1', arguments: '{}' } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done' }] } } },
    ]) h.pushSessionEvent(session, ev)

    const tool = h.getTool()
    const res = await tool.execute({ phase: 'plan' }, {
      agent, turn: 1, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.equal(res.status, 'not_applicable', '非法 secretPolicy 在 route 同步窗口内仍须阻断外发')
    assert.equal(h.sent.length, 0)
  } finally {
    h.dispose()
  }
})
