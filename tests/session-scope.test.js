import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply } from '../index.js'
import { createAdvisorState } from '../src/advisor-state.js'
import { createAdvisorCommand } from '../src/advisor-command.js'
import { normalizeConfig } from '../src/config.js'
import { createRuntime } from '../src/runtime.js'
import { createTool } from '../src/tool.js'
import {
  SESSION_SCOPE_MIGRATION_MARKER,
  SESSION_SCOPE_PROJECTION_KEY,
  buildSessionScopeSnapshotMarker,
  createSessionScopeProjectionDefinition,
  foldSessionScopeEvent,
  overrideFromProjectionState,
  parseRouteText,
  parseSessionScopeSnapshot,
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
  assert.equal(parseSessionScopeCommand('off'), null)
  assert.equal(parseSessionScopeCommand(''), null)
  assert.deepEqual(parseSessionScopeCommand('session'), { kind: 'status' })
  assert.deepEqual(parseSessionScopeCommand('session on'), { kind: 'enabled', value: true })
  assert.deepEqual(parseSessionScopeCommand('session off'), { kind: 'enabled', value: false })
  assert.deepEqual(parseSessionScopeCommand('session enabled on'), { kind: 'enabled', value: true })
  assert.deepEqual(parseSessionScopeCommand('session enabled off'), { kind: 'enabled', value: false })
  assert.equal(parseSessionScopeCommand('session enabled inherit').kind, 'bad')
  assert.equal(parseSessionScopeCommand('session enabled bogus').kind, 'bad')
  assert.deepEqual(parseSessionScopeCommand('session strategy breakthrough'), { kind: 'strategy', value: 'breakthrough' })
  assert.equal(parseSessionScopeCommand('session strategy inherit').kind, 'bad')
  assert.deepEqual(parseSessionScopeCommand('session model p/m'), { kind: 'model', value: { provider: 'p', model: 'm' } })
  assert.deepEqual(parseSessionScopeCommand('session model openrouter/anthropic/claude-3.5'), {
    kind: 'model', value: { provider: 'openrouter', model: 'anthropic/claude-3.5' },
  })
  assert.equal(parseSessionScopeCommand('session model inherit').kind, 'bad')
  assert.deepEqual(parseSessionScopeCommand('session model clear'), { kind: 'model', value: undefined })
  assert.equal(parseSessionScopeCommand('session strategy invalid').kind, 'bad')
  assert.equal(parseSessionScopeCommand('session model bare-model').kind, 'bad')
})

test('路由解析：拒绝字面 <provider>/<model> 尖括号占位，不写会话覆盖', () => {
  assert.deepEqual(parseRouteText('p/m'), { provider: 'p', model: 'm' })
  for (const bad of ['<provider>/<model>', '<p>/m', 'p/<m>', 'p/m<', '<p/m>']) {
    assert.equal(parseRouteText(bad), undefined, `必须拒绝占位路由：${bad}`)
  }
  for (const bad of ['session model <provider>/<model>', 'session model <p>/m', 'session model p/<m>']) {
    const parsed = parseSessionScopeCommand(bad)
    assert.equal(parsed.kind, 'bad', `session model 必须拒绝占位路由：${bad}`)
    assert.match(parsed.error, /provider\/model/)
  }
  const definition = createSessionScopeProjectionDefinition()
  const state = definition.init()
  const run = commandRun(' session model <provider>/<model>')
  assert.equal(foldSessionScopeEvent(state, run), state, '占位路由不得进入 pending，也不得改动会话覆盖')
})

test('会话投影：配对 command/run + command/done(success) 才提交，拒绝伪造来源与失败命令', () => {
  const definition = createSessionScopeProjectionDefinition()
  let state = definition.init()
  assert.equal(foldSessionScopeEvent(state, { type: 'user/message' }), state)
  assert.equal(foldSessionScopeEvent(state, commandRun(' bare-model')), state, '裸模型不进入会话覆盖')
  const legacyOn = foldSessionScopeEvent(state, commandRun(' on'))
  assert.ok(legacyOn.pending, 'on 作为本对话命令进入 pending')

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

  state = applyCommand(state, ' session model p/m')
  state = applyCommand(state, ' session strategy proactive')
  state = applyCommand(state, ' session on')
  assert.equal(state.enabled, true)
  assert.equal(state.rev, 3)
  assert.deepEqual(overrideFromProjectionState(state), { enabled: true, strategy: 'proactive', provider: 'p', model: 'm' })
  const topOff = applyCommand(state, ' off')
  assert.equal(topOff.enabled, false)
  assert.equal(topOff.provider, 'p', '/advisor off 只关本对话，不清模型')
  const topOn = applyCommand(topOff, ' on')
  assert.equal(topOn.enabled, true)
  const reset = applyCommand(topOn, ' session reset')
  assert.deepEqual(overrideFromProjectionState(reset), {})
  assert.equal(reset.rev, 6)
  const invalid = foldSessionScopeEvent(reset, commandRun(' session nonsense'))
  assert.equal(invalid, reset, '非法参数不改变投影')
})

test('P1 回归：旧完整 provider/model 与旧 /advisor reset|default 正确折叠，reset 后不复活', () => {
  const initial = createSessionScopeProjectionDefinition().init()
  const pinned = applyCommand(initial, ' antigravity/gemini-4-neon')
  assert.deepEqual(overrideFromProjectionState(pinned), {
    provider: 'antigravity', model: 'gemini-4-neon',
  })
  const afterReset = applyCommand(pinned, ' reset')
  assert.deepEqual(overrideFromProjectionState(afterReset), {}, '旧 /advisor reset 必须清空投影覆盖')
  assert.ok(afterReset.rev > pinned.rev)

  const pinned2 = applyCommand(afterReset, ' openrouter/anthropic/claude-3.5')
  assert.deepEqual(overrideFromProjectionState(pinned2), {
    provider: 'openrouter', model: 'anthropic/claude-3.5',
  })
  const afterDefault = applyCommand(pinned2, ' default')
  assert.deepEqual(overrideFromProjectionState(afterDefault), {}, '旧 /advisor default 必须清空投影覆盖')
})

test('投影 schema 与 wire 视图接受合法状态并拒绝损坏缓存（wire 不泄露 pending）', () => {
  const definition = createSessionScopeProjectionDefinition()
  assert.equal(definition.stateVersion, 3)
  const stateWithPending = {
    enabled: false, strategy: 'breakthrough', provider: 'p', model: 'm', reasoningEffort: null, finalReview: null, rev: 2,
    pending: { commandId: 'cmd-1', patch: { enabled: true } },
  }
  assert.deepEqual(definition.stateSchema.parse(stateWithPending), { ...stateWithPending, migrated: 0 })
  assert.equal(definition.stateSchema.parse({ ...stateWithPending, migrated: 3 }).migrated, 3, '新版持久化迁移标记必须经 schema 校验保留')
  const view = definition.wire.view(stateWithPending)
  assert.deepEqual(view, { enabled: false, strategy: 'breakthrough', provider: 'p', model: 'm', reasoningEffort: null, finalReview: null, rev: 2, needsReenable: false })
  assert.equal(definition.wire.view({ ...stateWithPending, enabled: true, migrated: 0 }).needsReenable, true, 'legacy enabled=true 在 wire 明示需重新开启')
  assert.equal(definition.wire.view({ ...stateWithPending, enabled: true, migrated: 3 }).needsReenable, false, '新版重新开启后的 enabled=true 不需再次开启')
  assert.equal(Object.hasOwn(view, 'pending'), false)
  assert.deepEqual(definition.wire.viewSchema.parse(view), view)
  const reopenedView = definition.wire.view({ ...stateWithPending, enabled: true, migrated: 3 })
  assert.equal(reopenedView.needsReenable, false)
  assert.deepEqual(
    definition.wire.viewSchema.parse(reopenedView),
    reopenedView,
    'wire schema 必须保留已发布的 needsReenable=false，不得因 wire 不含内部 migrated 而重新判成迁移态',
  )
  assert.equal(definition.wire.viewSchema.safeParse({ ...reopenedView, needsReenable: 'yes' }).success, false)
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

test('/advisor session 只写会话覆盖，无记住模型时 on 报先选模型；有记住模型/策略时仅预填且全局关不拦截', async () => {
  const emptyGlobal = { enabled: false, provider: '', model: '', strategy: '' }
  const emptyState = createAdvisorState()
  const emptyWrites = []
  const emptyCommand = createAdvisorCommand({
    readConfig: () => emptyGlobal,
    readSession: id => emptyState.get(id),
    writeSession: (id, patch) => emptyState.set(id, patch),
    resetSession: id => emptyState.reset(id),
    writeGlobal: async patch => { emptyWrites.push(patch); return true },
  })
  let result = await emptyCommand.handler({ agent: { session: { id: 's0' } }, rawInput: ' session on' })
  assert.equal(result.kind, 'error', '无记住模型且未选模型时 session on 只提示先选模型')
  assert.deepEqual(emptyState.get('s0'), {})
  assert.deepEqual(emptyWrites, [])

  const global = { enabled: false, provider: 'global-p', model: 'global-m', strategy: 'minimax' }
  const state = createAdvisorState()
  const globalWrites = []
  const remembered = []
  const command = createAdvisorCommand({
    readConfig: () => global,
    readSession: id => state.get(id),
    writeSession: (id, patch) => state.set(id, patch),
    resetSession: id => state.reset(id),
    writeGlobal: async patch => { globalWrites.push(patch); return true },
    rememberSelection: async patch => { remembered.push(patch); return true },
  })
  const invocation = rawInput => ({ agent: { session: { id: 's1' } }, rawInput })
  result = await command.handler(invocation(' session model p/m'))
  assert.equal(result.kind, 'success')
  assert.deepEqual(globalWrites, [])
  assert.deepEqual(remembered, [{ provider: 'p', model: 'm', route: 'p/m' }])
  assert.equal(global.enabled, false, '记住模型不得写全局 enabled')
  assert.deepEqual(state.get('s1'), { provider: 'p', model: 'm' })
  assert.deepEqual(state.get('s2'), {})

  // 未选策略预填记住的 minimax；全局 enabled=false 不拦截本对话。
  await command.handler(invocation(' session on'))
  result = await command.handler(invocation(' status'))
  assert.match(result.text, /Advisor: on · p\/m \(this conversation\)/)
  assert.match(result.text, /Session scope: enabled=on \(session\) · strategy=minimax \(session\) · model=p\/m \(session\)/)
  assert.equal(global.enabled, false)

  await command.handler(invocation(' session strategy proactive'))
  result = await command.handler(invocation(' status'))
  assert.match(result.text, /Session scope: enabled=on \(session\) · strategy=proactive \(session\) · model=p\/m \(session\)/)

  await command.handler(invocation(' session off'))
  result = await command.handler(invocation(' status'))
  assert.match(result.text, /Session scope: enabled=off \(session\)/)
  // inherit 已删除，应报错且状态不变。
  result = await command.handler(invocation(' session enabled inherit'))
  assert.equal(result.kind, 'error')
  await command.handler(invocation(' session reset'))
  assert.deepEqual(state.get('s1'), {})
  assert.deepEqual(globalWrites, [], '整个会话级流程不得通过 writeGlobal 改启停')
  result = await command.handler(invocation(' status'))
  assert.match(result.text, /strategy=minimax \(remembered\)/)
  assert.match(result.text, /model=global-p\/global-m \(remembered\)/)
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
  const agentsMap = new Map()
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
    agents: { list: () => [...agentsMap.values()], get: id => agentsMap.get(id) },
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
    agentsMap.set(id, agent)
    return { session, agent }
  }

  return {
    raw, ctx, sent, cards, tools,
    emit, emitAsync, runWaterfall, pushSessionEvent, runAdvisorCommand, makeSession,
    seedProjection(session, state) { projStates.set(session, { enabled: null, strategy: null, provider: null, model: null, rev: 0, pending: null, ...state }) },
    getProjection(session) { return { ...(projStates.get(session) ?? {}) } },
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
    await h.runAdvisorCommand(agent, ' session model remote/pinned-m')
    await h.runAdvisorCommand(agent, ' session on')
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

test('安全回归：确认期间改全局隐私档、改模型 pin、执行 /advisor reset 均零派发且不复活', async () => {
  const cases = [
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
      await h.runAdvisorCommand(agent, ' session on')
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
        // P1 专项：再发一条无关会话事件触发投影回灌，确认本对话保持关闭、零派发；记住的上次选择仅做预填。
        h.pushSessionEvent(session, { type: 'step/end', data: {} })
        const status = await h.runAdvisorCommand(agent, ' status')
        assert.match(status.text, /Advisor: off for this conversation/)
        assert.match(status.text, /model=remote\/pinned-m \(remembered\)/)
        assert.match(status.text, /strategy=minimax \(remembered\)/)
        assert.equal(h.getProjection(session).enabled, null)
        assert.equal(h.sent.length, 0, 'reset 后未再次开启前必须零派发')
      }
    } finally {
      h.dispose()
    }
  }
})

test('安全回归：session off 下 tool / proactive / finalReview / audit 四通道全部零派发', async () => {
  for (const [label, globalEnabled, setupSession] of [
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
        await h.runAdvisorCommand(agent, ' remote/pinned-m')
        await h.runAdvisorCommand(agent, ' session on')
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


test('删除全局硬刹车：全局 enabled=false 不拦截，本对话显式开启后预填上次协作模式并真实派发', async () => {
  const h = makePluginHarness({
    enabled: false, provider: 'remote', model: 'global-m', strategy: 'breakthrough',
    confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    const { session, agent } = h.makeSession('s-global-off')
    assert.equal((await h.runAdvisorCommand(agent, ' session model remote/pinned-m')).kind, 'success')
    assert.equal((await h.runAdvisorCommand(agent, ' on')).kind, 'success', '顶层 /advisor on 只开本对话')
    assert.equal(h.raw.enabled, false, '不得写全局 enabled')
    for (const ev of [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Check this plan' }] } },
      { type: 'tool/call', data: { name: 'edit', callId: 'c1', arguments: '{}' } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } },
    ]) h.pushSessionEvent(session, ev)
    const res = await h.getTool().execute({ phase: 'solve' }, {
      agent, turn: 1, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.equal(res.status, 'ok')
    assert.equal(h.sent.length, 1, '全局关不再拦截本对话手动开启')
    assert.equal(h.sent[0].route.model, 'pinned-m')
    const status = await h.runAdvisorCommand(agent, ' status')
    assert.match(status.text, /strategy=breakthrough \(session\)/, '未显式指定策略时开启会把预填的协作模式原子锁定到本对话')
  } finally { h.dispose() }
})

const shortTurnEvents = () => [
  { type: 'turn/start', data: { turn: 1 } },
  { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Hello' }] } },
  { type: 'tool/call', data: { callId: 'c1', name: 'edit_file', input: '{}' } },
  { type: 'tool/result', data: { callId: 'c1', name: 'edit_file', result: { ok: true } } },
  { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } },
]

test('finalReview 不随本对话开启静默派发：breakthrough/minimax 不受全局 finalReview/fallback 影响；显式开启本对话 finalReview 后收尾复核正常生效', async () => {
  for (const strategy of ['breakthrough', 'minimax']) {
    const h = makePluginHarness({
      enabled: true, provider: 'remote', model: 'global-m', strategy,
      finalReview: true, finalReviewProactiveFallback: true,
      confirmBeforeSend: false, decisionLogEnabled: false,
    })
    await new Promise(r => setImmediate(r))
    try {
      const { session, agent } = h.makeSession(`s-no-fr-${strategy}`)
      await h.runAdvisorCommand(agent, ' remote/pinned-m')
      await h.runAdvisorCommand(agent, ' on')
      for (const ev of shortTurnEvents()) h.pushSessionEvent(session, ev)
      await h.emitAsync('agent/turn-stopping', { agent, turn: 1, signal: new AbortController().signal })
      assert.equal(h.sent.length, 0, `${strategy}: 全局 finalReview=true / finalReviewProactiveFallback=true 不得静默生效，回合收尾零派发`)
      const status = await h.runAdvisorCommand(agent, ' status')
      assert.match(status.text, /finalReview=off/)
      assert.doesNotMatch(status.text, /fallback=/, `${strategy}: 非 proactive 模式不得显示早停兜底`)

      // 显式开启本对话 finalReview → 回合收尾触发收尾复核。
      const onFr = await h.runAdvisorCommand(agent, ' session finalReview on')
      assert.equal(onFr.kind, 'success')
      assert.match(onFr.text, /finalReview=on \(session\)/)
      await h.emitAsync('agent/turn-stopping', { agent, turn: 1, signal: new AbortController().signal })
      assert.equal(h.sent.length, 1, `${strategy}: 本对话显式开启 finalReview 后收尾复核应派发`)

      // clear 回到关闭态（不继承全局旧值）。
      const clearFr = await h.runAdvisorCommand(agent, ' session finalReview clear')
      assert.equal(clearFr.kind, 'success')
      assert.match(clearFr.text, /finalReview=off \(default\)/)
    } finally { h.dispose() }
  }
})

test('proactive 显式模式恢复短回合补审兜底：全局 fallback=true 且本对话未开 finalReview 时收尾补审 1 次（proactive_fallback）；显式 false 时 0 派发', async () => {
  for (const fallback of [true, false]) {
    const dir = mkdtempSync(join(tmpdir(), 'advisor-scope-fallback-'))
    const logPath = join(dir, 'decisions.jsonl')
    const h = makePluginHarness({
      enabled: true, provider: 'remote', model: 'global-m', strategy: 'proactive',
      finalReview: false, finalReviewProactiveFallback: fallback,
      confirmBeforeSend: false, decisionLogEnabled: true, decisionLogPath: logPath,
    })
    await new Promise(r => setImmediate(r))
    try {
      const { session, agent } = h.makeSession(`s-proactive-fallback-${fallback}`)
      await h.runAdvisorCommand(agent, ' remote/pinned-m')
      await h.runAdvisorCommand(agent, ' on')
      for (const ev of shortTurnEvents()) h.pushSessionEvent(session, ev)
      const status = await h.runAdvisorCommand(agent, ' status')
      assert.match(status.text, /finalReview=off/)
      if (fallback) assert.match(status.text, /finalReview=off\+early-stop-fallback/)
      else assert.doesNotMatch(status.text, /early-stop-fallback/)
      await h.emitAsync('agent/turn-stopping', { agent, turn: 1, signal: new AbortController().signal })
      if (fallback) {
        assert.equal(h.sent.length, 1, 'proactive 显式模式 + fallback=true：短回合收尾应补审 1 次')
        const records = readFileSync(logPath, 'utf8').trim().split('\n').map(line => JSON.parse(line))
        const finalReview = records.find(record => record.channel === 'finalReview')
        assert.ok(finalReview, '决策日志应记录收尾复核')
        assert.equal(finalReview.trigger, 'proactive_fallback', '全局 finalReview 未开，触发器应为 proactive_fallback')
      } else {
        assert.equal(h.sent.length, 0, 'proactive 显式模式 + fallback=false：短回合收尾零派发')
      }
    } finally {
      h.dispose()
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('盲审入口回归：开启顾问后 /advisor audit 登记成功并在收尾接管（压过 finalReview）', async () => {
  const h = makePluginHarness({
    enabled: true, provider: 'remote', model: 'global-m', strategy: 'breakthrough',
    finalReview: true, confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    const { session, agent } = h.makeSession('s-audit-entry')
    await h.runAdvisorCommand(agent, ' remote/pinned-m')
    await h.runAdvisorCommand(agent, ' on')
    await h.runAdvisorCommand(agent, ' session finalReview on')
    const marked = await h.runAdvisorCommand(agent, ' audit')
    assert.equal(marked.kind, 'success')
    assert.match(marked.text, /Independent audit: marked/)
    const status = await h.runAdvisorCommand(agent, ' audit status')
    assert.equal(status.kind, 'success')
    assert.match(status.text, /marked for your next message/)
  } finally { h.dispose() }
})

test('迁移 fail-closed：旧投影 enabled=true 首次恢复被剥离，须在本对话重新开启才派发', async () => {
  const h = makePluginHarness({
    enabled: true, provider: 'remote', model: 'global-m', strategy: 'breakthrough',
    confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    const { session, agent } = h.makeSession('s-legacy')
    // 模拟升级前持久化投影：已选模型且 enabled=true（旧版允许继承全局模型后开启）。
    h.seedProjection(session, { enabled: true, strategy: null, provider: 'remote', model: 'legacy-m', rev: 2 })
    for (const ev of [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Hello' }] } },
      { type: 'tool/call', data: { name: 'edit', callId: 'c1', arguments: '{}' } },
    ]) h.pushSessionEvent(session, ev)
    let res = await h.getTool().execute({ phase: 'solve' }, {
      agent, turn: 1, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.notEqual(res.status, 'ok')
    assert.equal(h.sent.length, 0, '旧 enabled=true 不得在升级后静默恢复派发')
    // 用户在本对话显式重新开启后才可派发。
    assert.equal((await h.runAdvisorCommand(agent, ' on')).kind, 'success')
    res = await h.getTool().execute({ phase: 'solve' }, {
      agent, turn: 1, step: 2, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.equal(res.status, 'ok')
    assert.equal(h.sent.length, 1)
  } finally { h.dispose() }
})

test('可见性回归：命令提交前不用旧投影覆盖刚写入的会话覆盖（开启/换模/reset 即时生效）', async () => {
  const h = makePluginHarness({
    enabled: false, provider: 'remote', model: 'global-m', strategy: 'breakthrough',
    confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    const { session, agent } = h.makeSession('s-visible-commit')
    const visible = () => h.tools[0]?.get?.('consult_advisor', agent) !== undefined
    assert.equal(visible(), false, '未开启前不应暴露工具')
    assert.equal((await h.runAdvisorCommand(agent, ' session model remote/pinned-m')).kind, 'success')
    assert.equal(visible(), false, '只选模型未开启时仍不暴露')
    assert.equal((await h.runAdvisorCommand(agent, ' session on')).kind, 'success')
    assert.equal(visible(), true, '开启提交后下一步应立即看到 consult_advisor')
    assert.equal(h.getProjection(session).enabled, true)

    assert.equal((await h.runAdvisorCommand(agent, ' session model local/main')).kind, 'success')
    assert.equal(visible(), false, '顾问改成与主模型相同后应立即隐藏，禁止自问自答')
    assert.equal((await h.runAdvisorCommand(agent, ' session model remote/pinned-m')).kind, 'success')
    assert.equal(visible(), true, '改回异于主模型的顾问后应立即恢复可见')

    assert.equal((await h.runAdvisorCommand(agent, ' reset')).kind, 'success')
    assert.equal(visible(), false, 'reset 提交后应立即收回工具，旧投影不得复活已关闭的覆盖')
    assert.equal(h.getProjection(session).enabled, null)
  } finally { h.dispose() }
})


test('迁移标记持久化：新版本重新开启的会话重启后恢复 enabled=true 不被再次阻断', async () => {
  const h = makePluginHarness({
    enabled: true, provider: 'remote', model: 'global-m', strategy: 'breakthrough',
    confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    const { session, agent } = h.makeSession('s-new-persisted')
    h.seedProjection(session, { enabled: true, strategy: null, provider: 'remote', model: 'new-m', rev: 3, migrated: 3 })
    for (const ev of [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Hello' }] } },
    ]) h.pushSessionEvent(session, ev)
    const status = await h.runAdvisorCommand(agent, ' status')
    assert.match(status.text, /Advisor: on · remote\/new-m \(this conversation\)/, 'v3 迁移标记的 enabled 应被信任')
  } finally { h.dispose() }
})

test('P1：/advisor none 关闭后投影同步 enabled=false，下一条消息与重启后仍关、零派发', async () => {
  const h = makePluginHarness({
    enabled: true, provider: 'remote', model: 'global-m', strategy: 'breakthrough',
    confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    const { session, agent } = h.makeSession('s-none-close')
    assert.equal((await h.runAdvisorCommand(agent, ' remote/m')).kind, 'success')
    assert.equal((await h.runAdvisorCommand(agent, ' on')).kind, 'success')
    assert.match((await h.runAdvisorCommand(agent, ' status')).text, /Advisor: on · remote\/m \(this conversation\)/)
    const off = await h.runAdvisorCommand(agent, ' none')
    assert.equal(off.kind, 'success')
    assert.match(off.text, /Advisor: off for this conversation/)
    const projection = h.getProjection(session)
    assert.equal(projection.enabled, false, 'none 必须在投影折叠中落为 enabled=false')
    assert.equal(projection.migrated, 3, '此前新版 on 留下的迁移标记应保留，不能变成旧会话')
    for (const ev of [
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'next message' }] } },
      { type: 'tool/call', data: { name: 'edit', callId: 'c1', arguments: '{}' } },
    ]) h.pushSessionEvent(session, ev)
    assert.match((await h.runAdvisorCommand(agent, ' status')).text, /Advisor: off for this conversation/, '下一条消息 hydrate 后仍关')
    let res = await h.getTool().execute({ phase: 'solve' }, {
      agent, turn: 1, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.notEqual(res.status, 'ok')
    assert.equal(h.sent.length, 0, 'none 关闭后不得派发')

    // 模拟重启：新插件实例只从持久化投影恢复，仍须保持关闭。
    const h2 = makePluginHarness({
      enabled: true, provider: 'remote', model: 'global-m', strategy: 'breakthrough',
      confirmBeforeSend: false, decisionLogEnabled: false,
    })
    await new Promise(r => setImmediate(r))
    try {
      const { session: s2, agent: a2 } = h2.makeSession('s-none-close')
      h2.seedProjection(s2, h.getProjection(session))
      h2.pushSessionEvent(s2, { type: 'turn/start', data: { turn: 1 } })
      assert.match((await h2.runAdvisorCommand(a2, ' status')).text, /Advisor: off for this conversation/, '重启恢复后仍关')
      const res2 = await h2.getTool().execute({ phase: 'solve' }, {
        agent: a2, turn: 1, step: 1, signal: new AbortController().signal,
        modelSelection: { provider: 'local', model: 'main' },
      })
      assert.notEqual(res2.status, 'ok')
      assert.equal(h2.sent.length, 0, '重启后不得复活派发')
    } finally { h2.dispose() }
  } finally { h.dispose() }
})

test('P1：legacy 会话执行 /advisor none 不得解除迁移闸门；重新开启后才解除', async () => {
  const h = makePluginHarness({
    enabled: true, provider: 'remote', model: 'global-m', strategy: 'breakthrough',
    confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    const { session, agent } = h.makeSession('s-legacy-none')
    h.seedProjection(session, { enabled: true, strategy: null, provider: 'remote', model: 'legacy-m', rev: 2, migrated: 0 })
    h.pushSessionEvent(session, { type: 'turn/start', data: { turn: 1 } })
    assert.match((await h.runAdvisorCommand(agent, ' status')).text, /Advisor: off for this conversation/, '旧 enabled=true 首次 hydrate 被关')
    const none = await h.runAdvisorCommand(agent, ' none')
    assert.equal(none.kind, 'success')
    assert.match(none.text, /Advisor: off for this conversation/)
    const afterNone = h.getProjection(session)
    assert.equal(afterNone.enabled, false)
    assert.equal(afterNone.migrated, 0, 'none 关闭不是新版重新开启，不得写迁移标记')
    // 模拟旧缓存投影仍带 enabled=true：迁移闸门必须仍有效，不能因 none 被解除而复活。
    h.seedProjection(session, { ...afterNone, enabled: true, migrated: 0 })
    h.pushSessionEvent(session, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'still legacy' }] } })
    assert.match((await h.runAdvisorCommand(agent, ' status')).text, /Advisor: off for this conversation/, 'none 后旧 enabled=true 仍被迁移闸门拦住')
    let res = await h.getTool().execute({ phase: 'solve' }, {
      agent, turn: 1, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.notEqual(res.status, 'ok')
    assert.equal(h.sent.length, 0)

    // 只有本对话显式重新开启才解除闸门并带持久化迁移标记。
    const on = await h.runAdvisorCommand(agent, ' on')
    assert.equal(on.kind, 'success')
    assert.match(on.text, /Advisor: on · remote\/legacy-m \(this conversation\)/)
    const afterOn = h.getProjection(session)
    assert.equal(afterOn.enabled, true)
    assert.equal(afterOn.migrated, 3)
    res = await h.getTool().execute({ phase: 'solve' }, {
      agent, turn: 1, step: 2, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.equal(res.status, 'ok')
    assert.equal(h.sent.length, 1)
  } finally { h.dispose() }
})

test('P1 迁移闸门每次 hydrate 都判：首次 hydrate 非开启，后续折叠出旧 enabled:true 仍被拦', async () => {
  const h = makePluginHarness({
    enabled: true, provider: 'remote', model: 'global-m', strategy: 'breakthrough',
    confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    const { session, agent } = h.makeSession('s-late-legacy')
    // 首次 hydrate：投影是关闭/无覆盖，不触发旧逻辑里的首次拦截标记。
    h.pushSessionEvent(session, { type: 'turn/start', data: { turn: 1 } })
    assert.match((await h.runAdvisorCommand(agent, ' status')).text, /Advisor: off for this conversation/)

    // 后续折叠出旧版 enabled:true（无 v3 迁移标记）：模拟旧命令回放/增量折叠。
    h.pushSessionEvent(session, { type: 'command/run', data: { commandId: 'old-model-1', name: 'advisor', args: ' session model remote/legacy-m', source: { kind: 'user' } } })
    h.pushSessionEvent(session, { type: 'command/done', data: { commandId: 'old-model-1', kind: 'success', text: 'Advisor: model set (legacy)' } })
    h.pushSessionEvent(session, { type: 'command/run', data: { commandId: 'old-on-1', name: 'advisor', args: ' session on', source: { kind: 'user' } } })
    h.pushSessionEvent(session, { type: 'command/done', data: { commandId: 'old-on-1', kind: 'success', text: 'Advisor: on (legacy)' } })
    const projection = h.getProjection(session)
    assert.equal(projection.enabled, true)
    assert.equal(projection.migrated, 0, '旧命令回放没有 v3 持久化迁移标记')

    // 每次 hydrate 都必须重新拦截，不能因为首次已经 hydrate 过就放行。
    h.pushSessionEvent(session, { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'after legacy fold' }] } })
    assert.match((await h.runAdvisorCommand(agent, ' status')).text, /Advisor: off for this conversation/, '后续折叠出的旧 enabled:true 仍须被拦')
    let res = await h.getTool().execute({ phase: 'solve' }, {
      agent, turn: 1, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.notEqual(res.status, 'ok')
    assert.equal(h.sent.length, 0, '旧 enabled:true 迟到折叠不得派发')

    // 再来一次无关 hydrate 仍然拦住，证明不是一次性判断。
    h.pushSessionEvent(session, { type: 'tool/call', data: { name: 'read', callId: 'c1', arguments: '{}' } })
    assert.match((await h.runAdvisorCommand(agent, ' status')).text, /Advisor: off for this conversation/)

    // 本对话显式重新开启后才解除，并带迁移标记。
    assert.equal((await h.runAdvisorCommand(agent, ' on')).kind, 'success')
    assert.equal(h.getProjection(session).migrated, 3)
    res = await h.getTool().execute({ phase: 'solve' }, {
      agent, turn: 1, step: 2, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.equal(res.status, 'ok')
    assert.equal(h.sent.length, 1)
  } finally { h.dispose() }
})

test('会话级思考深度：合法档位只写本对话投影，clear/reset 清空，非法值拒绝', () => {
  assert.deepEqual(parseSessionScopeCommand('session reasoningEffort high'), { kind: 'reasoningEffort', value: 'high' })
  assert.deepEqual(parseSessionScopeCommand('session effort xhigh'), { kind: 'reasoningEffort', value: 'xhigh' })
  assert.deepEqual(parseSessionScopeCommand('session reasoningEffort none'), { kind: 'reasoningEffort', value: 'off' })
  assert.deepEqual(parseSessionScopeCommand('session reasoningEffort off'), { kind: 'reasoningEffort', value: 'off' })
  assert.deepEqual(parseSessionScopeCommand('session reasoningEffort minimal'), { kind: 'reasoningEffort', value: 'minimal' })
  assert.deepEqual(parseSessionScopeCommand('session reasoningEffort clear'), { kind: 'reasoningEffort', value: null })
  assert.deepEqual(parseSessionScopeCommand('session reasoningEffort default'), { kind: 'reasoningEffort', value: null })
  for (const bad of ['session reasoningEffort', 'session reasoningEffort turbo', 'session reasoningEffort high extra']) {
    assert.equal(parseSessionScopeCommand(bad).kind, 'bad', `非法输入必须拒绝：${bad}`)
  }

  const definition = createSessionScopeProjectionDefinition()
  let state = definition.init()
  state = applyCommand(state, ' session reasoningEffort high')
  assert.equal(state.reasoningEffort, 'high')
  assert.equal(overrideFromProjectionState(state).reasoningEffort, 'high', '会话覆盖必须带上思考深度')
  assert.equal(state.enabled, null, '只改思考深度不得擅开顾问')
  assert.equal(state.migrated, 0, '只改思考深度不得伪造 v3 迁移标记')

  let cleared = applyCommand(state, ' session reasoningEffort clear')
  assert.equal(cleared.reasoningEffort, null)
  assert.equal(Object.hasOwn(overrideFromProjectionState(cleared), 'reasoningEffort'), false, 'clear 清空本对话覆盖')
  let reset = applyCommand(state, ' session reset')
  assert.equal(reset.reasoningEffort, null)
  assert.equal(Object.hasOwn(overrideFromProjectionState(reset), 'reasoningEffort'), false, 'session reset 清空思考深度')

  const badRun = commandRun(' session reasoningEffort turbo')
  assert.equal(foldSessionScopeEvent(state, badRun), state, '非法档位不得进入 pending')
  const failedRun = commandRun(' session reasoningEffort max')
  const failedPending = foldSessionScopeEvent(state, failedRun)
  const badFailed = foldSessionScopeEvent(failedPending, commandDone(failedRun.data.commandId, 'error'))
  assert.equal(badFailed.reasoningEffort, 'high', '失败命令不得提交新思考深度，也不得改动已提交值')
})

test('记住上次选择回归：新对话预填正确、未开启零派发、改选择后下次预填新值且不自动开启', async () => {
  const h = makePluginHarness({
    enabled: true, provider: 'remote', model: 'first-m', reasoningEffort: 'low',
    strategy: 'minimax', reviewEverySteps: 1, finalReview: true,
    confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    // 1) 新对话 A：预填正确，但默认未开启 -> 四通道零派发（即便全局 enabled=true）。
    const a = h.makeSession('s-remember-a')
    const statusA = await h.runAdvisorCommand(a.agent, ' status')
    assert.match(statusA.text, /Advisor: off for this conversation/)
    assert.match(statusA.text, /model=remote\/first-m \(remembered\)/)
    assert.match(statusA.text, /effort=low \(remembered\)/)
    assert.match(statusA.text, /strategy=minimax \(remembered\)/)
    for (const ev of [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { id: 'u1', source: { kind: 'user' }, content: [{ type: 'text', text: 'Do work.' }] } },
      { type: 'tool/call', data: { name: 'edit', callId: 'c1', arguments: '{}' } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Done.' }] } } },
      { type: 'step/end', data: {} },
    ]) h.pushSessionEvent(a.session, ev)
    const toolResA = await h.getTool().execute({ phase: 'solve' }, {
      agent: a.agent, turn: 1, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.equal(toolResA.status, 'not_applicable')
    await h.runWaterfall('agent/pre-step', {
      agent: a.agent, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' }, messages: [],
    })
    await h.emitAsync('agent/turn-stopping', { agent: a.agent, turn: 1, signal: new AbortController().signal })
    assert.equal(h.sent.length, 0, '预填但未开启时必须零派发')

    // 2) 对话 A 改选择（模型 / 思考深度 / 协作模式）并开启；再开新对话 B 验证预填新值且默认不开启。
    assert.equal((await h.runAdvisorCommand(a.agent, ' session model remote/second-m')).kind, 'success')
    assert.equal((await h.runAdvisorCommand(a.agent, ' session reasoningEffort high')).kind, 'success')
    assert.equal((await h.runAdvisorCommand(a.agent, ' session strategy breakthrough')).kind, 'success')
    assert.equal((await h.runAdvisorCommand(a.agent, ' session on')).kind, 'success')

    const b = h.makeSession('s-remember-b')
    const statusB = await h.runAdvisorCommand(b.agent, ' status')
    assert.match(statusB.text, /Advisor: off for this conversation/)
    assert.match(statusB.text, /model=remote\/second-m \(remembered\)/)
    assert.match(statusB.text, /effort=high \(remembered\)/)
    assert.match(statusB.text, /strategy=breakthrough \(remembered\)/)
    for (const ev of [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: 'Next chat.' }] } },
    ]) h.pushSessionEvent(b.session, ev)
    const toolResB = await h.getTool().execute({ phase: 'solve' }, {
      agent: b.agent, turn: 1, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.equal(toolResB.status, 'not_applicable')
    assert.equal(h.sent.length, 0, '新对话 B 预填了新选择但未点开关前仍零派发')

    // 3) 对话 B 显式开启后，按预填新值真实派发；把思考深度 clear 后，对话 C 预填默认档位。
    assert.equal((await h.runAdvisorCommand(b.agent, ' session on')).kind, 'success')
    const enabledResB = await h.getTool().execute({ phase: 'solve' }, {
      agent: b.agent, turn: 1, step: 2, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.equal(enabledResB.status, 'ok')
    assert.equal(h.sent.length, 1)
    assert.equal(h.sent[0].route.model, 'second-m')
    assert.equal(h.sent[0].route.reasoningEffort, 'high')

    assert.equal((await h.runAdvisorCommand(b.agent, ' session reasoningEffort clear')).kind, 'success')
    const c = h.makeSession('s-remember-c')
    const statusC = await h.runAdvisorCommand(c.agent, ' status')
    assert.match(statusC.text, /Advisor: off for this conversation/)
    assert.match(statusC.text, /effort=adapter default \(default\)/)
    assert.match(statusC.text, /model=remote\/second-m \(remembered\)/)
    assert.match(statusC.text, /strategy=breakthrough \(remembered\)/)
    assert.equal(h.getProjection(a.session).reasoningEffort, 'high', '已固化的对话 A 不被后续修改回写')
  } finally {
    h.dispose()
  }
})

test('思考深度派发：本对话覆盖生效且记住作下个对话预填，clear 与 off 均按预期下发', async () => {
  const h = makePluginHarness({
    enabled: false, provider: 'remote', model: 'global-m', reasoningEffort: 'low',
    strategy: 'minimax', confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  const fire = async (agent, turn) => {
    for (const ev of [
      { type: 'turn/start', data: { turn } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '检查思考深度。' }] } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '完成。' }] } } },
      { type: 'step/end', data: {} },
    ]) h.pushSessionEvent(agent.session, ev)
    return h.getTool().execute({ phase: 'solve' }, {
      agent, turn, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
  }
  try {
    const a = h.makeSession('s-effort-a')
    const b = h.makeSession('s-effort-b')
    for (const { agent } of [a, b]) {
      assert.equal((await h.runAdvisorCommand(agent, ' session model remote/pinned-m')).kind, 'success')
    }
    // 模拟胶囊开启时固化预填思考深度到 B 对话投影；随后 A 改档不得回写 B。
    assert.equal((await h.runAdvisorCommand(b.agent, ' session reasoningEffort low')).kind, 'success')
    assert.equal((await h.runAdvisorCommand(a.agent, ' session on')).kind, 'success')
    assert.equal((await h.runAdvisorCommand(b.agent, ' session on')).kind, 'success')
    assert.equal((await h.runAdvisorCommand(a.agent, ' session reasoningEffort high')).kind, 'success')
    assert.equal(h.getProjection(a.session).reasoningEffort, 'high', 'A 对话投影写入 high')
    assert.equal(h.getProjection(b.session).reasoningEffort, 'low', 'B 对话已固化开启时保留 low')
    assert.equal(h.raw.reasoningEffort, 'high', '记住上次选择的思考深度用于下次新对话预填')
    assert.equal(h.raw.enabled, false, '不得写全局 enabled')
    assert.equal((await h.runAdvisorCommand(a.agent, ' status')).text.includes('effort=high (session)'), true)

    let resA = await fire(a.agent, 1)
    let resB = await fire(b.agent, 1)
    assert.equal(resA.status, 'ok')
    assert.equal(resB.status, 'ok')
    assert.equal(h.sent.length, 2)
    assert.equal(h.sent[0].route.reasoningEffort, 'high', 'A 对话必须下发会话级 high')
    assert.equal(h.sent[1].route.reasoningEffort, 'low', '已固化的 B 对话保持 low')

    assert.equal((await h.runAdvisorCommand(a.agent, ' session reasoningEffort clear')).kind, 'success')
    assert.equal(h.getProjection(a.session).reasoningEffort, null)
    assert.equal(h.raw.reasoningEffort, undefined, 'clear 清除记住的思考深度')
    resA = await fire(a.agent, 2)
    assert.equal(resA.status, 'ok')
    assert.equal(h.sent[2].route.reasoningEffort, undefined, 'clear 后走适配器默认')

    assert.equal((await h.runAdvisorCommand(a.agent, ' session reasoningEffort off')).kind, 'success')
    resA = await fire(a.agent, 3)
    assert.equal(resA.status, 'ok')
    assert.equal(h.sent[3].route.reasoningEffort, 'off', '显式 off 档位必须原样下发')
  } finally {
    h.dispose()
  }
})

test('原子快照标记：白名单字段/枚举严格校验，拒绝空白、未知字段与非法类型', () => {
  const marker = buildSessionScopeSnapshotMarker({
    provider: 'remote', model: 'm/1', strategy: 'proactive', reasoningEffort: 'high',
  })
  assert.deepEqual(parseSessionScopeSnapshot(`Advisor enabled.\n${marker}`), {
    provider: 'remote', model: 'm/1', strategy: 'proactive', reasoningEffort: 'high',
  })
  assert.equal(parseSessionScopeSnapshot('plain text without marker'), undefined)
  assert.equal(parseSessionScopeSnapshot(marker.replace('-->', '')), undefined, '未闭合注释不得解析')
  assert.equal(parseSessionScopeSnapshot('<!--consult-advisor:session-snapshot:{bad json}-->'), undefined, '坏 JSON 不得解析')

  const bads = [
    { provider: 'remote', model: 'm', strategy: 'proactive', enabled: true },
    { provider: 'remote', model: 'm', strategy: 'proactive', finalReview: true },
    { provider: 'remote', model: 'm', strategy: 'proactive', extra: 'x' },
    { provider: 'remote', model: 'm', strategy: 'bogus' },
    { provider: 'remote', model: 'm', strategy: 'proactive', reasoningEffort: 'turbo' },
    { provider: 'remote', model: 'm', strategy: 'proactive', reasoningEffort: '' },
    { provider: 'remote', model: 'm', strategy: 'proactive', reasoningEffort: 1 },
    { provider: 'remote m', model: 'm', strategy: 'proactive' },
    { provider: 'remote', model: 'm\n', strategy: 'proactive' },
    { provider: '', model: 'm', strategy: 'proactive' },
    { provider: 1, model: 'm', strategy: 'proactive' },
    ['remote', 'm', 'proactive'],
  ]
  for (const bad of bads) {
    assert.throws(() => buildSessionScopeSnapshotMarker(bad), TypeError, `构建必须拒绝非法快照: ${JSON.stringify(bad)}`)
    const raw = `<!--consult-advisor:session-snapshot:${JSON.stringify(bad)}-->`
    assert.equal(parseSessionScopeSnapshot(raw), undefined, `解析必须拒绝非法快照: ${JSON.stringify(bad)}`)
  }

  const escaped = buildSessionScopeSnapshotMarker({ provider: 'p<&', model: 'm>', strategy: 'breakthrough' })
  assert.ok(!escaped.includes('p<&'), '标记内不得出现可破坏 HTML 注释的原文')
  assert.deepEqual(parseSessionScopeSnapshot(escaped), { provider: 'p<&', model: 'm>', strategy: 'breakthrough' })
})

test('原子快照投影：成功开启锁定四字段，旧 v3 兼容，非法快照与非开启命令不覆盖', () => {
  const initial = createSessionScopeProjectionDefinition().init()
  const snapshot = { provider: 'remote', model: 'locked-m', strategy: 'proactive', reasoningEffort: 'high' }
  const snapshotMarker = buildSessionScopeSnapshotMarker(snapshot)
  const onRun = commandRun(' session on')
  const onPending = foldSessionScopeEvent(initial, onRun)
  const doneWith = text => ({
    type: 'command/done',
    data: { commandId: onRun.data.commandId, kind: 'success', text },
  })
  const locked = foldSessionScopeEvent(onPending, doneWith(`Advisor enabled.\n${SESSION_SCOPE_MIGRATION_MARKER}\n${snapshotMarker}`))
  assert.deepEqual(overrideFromProjectionState(locked), {
    enabled: true, strategy: 'proactive', provider: 'remote', model: 'locked-m', reasoningEffort: 'high',
  })
  assert.equal(locked.finalReview, null, '原子开启不得顺带打开 finalReview')
  assert.equal(locked.migrated, 3)

  const legacy = foldSessionScopeEvent(onPending, doneWith(`Advisor enabled.\n${SESSION_SCOPE_MIGRATION_MARKER}`))
  assert.deepEqual(overrideFromProjectionState(legacy), { enabled: true }, '旧版仅带 v3 迁移标记的事件仍按原语义折叠')
  assert.equal(legacy.migrated, 3)

  const invalidText = `Advisor enabled.\n${SESSION_SCOPE_MIGRATION_MARKER}\n<!--consult-advisor:session-snapshot:{"provider":"remote","model":"bad","strategy":"proactive","enabled":true}-->`
  const invalid = foldSessionScopeEvent(onPending, doneWith(invalidText))
  assert.deepEqual(overrideFromProjectionState(invalid), { enabled: true }, '非法快照字段必须整体拒绝，只保留命令本身的 enabled')
  assert.equal(invalid.finalReview, null)

  const failedRun = commandRun(' session on')
  const failedPending = foldSessionScopeEvent(initial, failedRun)
  const failed = foldSessionScopeEvent(failedPending, {
    type: 'command/done',
    data: { commandId: failedRun.data.commandId, kind: 'error', text: `${SESSION_SCOPE_MIGRATION_MARKER}\n${snapshotMarker}` },
  })
  assert.deepEqual(overrideFromProjectionState(failed), {}, '失败命令即使带标记也不得提交快照')

  const strategyRun = commandRun(' session strategy minimax')
  const strategyPending = foldSessionScopeEvent(initial, strategyRun)
  const strategyDone = foldSessionScopeEvent(strategyPending, {
    type: 'command/done',
    data: { commandId: strategyRun.data.commandId, kind: 'success', text: `ok\n${snapshotMarker}` },
  })
  assert.deepEqual(overrideFromProjectionState(strategyDone), { strategy: 'minimax' }, '快照只允许附着在开启成功分支')
})

test('原子开启重启回放：旧对话锁定自己的模型/策略/思考深度，不随新的全局预填漂移', async () => {
  const first = makePluginHarness({
    enabled: false, provider: 'remote', model: 'old-m', reasoningEffort: 'low', strategy: 'breakthrough',
    confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  let saved
  try {
    const { session, agent } = first.makeSession('s-atomic-restart')
    const on = await first.runAdvisorCommand(agent, ' session on')
    assert.equal(on.kind, 'success')
    assert.deepEqual(parseSessionScopeSnapshot(on.text), {
      provider: 'remote', model: 'old-m', strategy: 'breakthrough', reasoningEffort: 'low',
    })
    saved = first.getProjection(session)
    assert.equal(saved.enabled, true)
    assert.equal(saved.provider, 'remote')
    assert.equal(saved.model, 'old-m')
    assert.equal(saved.strategy, 'breakthrough')
    assert.equal(saved.reasoningEffort, 'low')
    assert.equal(saved.migrated, 3)
    assert.equal(saved.finalReview, null)
  } finally {
    first.dispose()
  }

  const second = makePluginHarness({
    enabled: false, provider: 'remote', model: 'new-m', reasoningEffort: 'high', strategy: 'minimax',
    confirmBeforeSend: false, decisionLogEnabled: false,
  })
  await new Promise(r => setImmediate(r))
  try {
    const { session, agent } = second.makeSession('s-atomic-restart')
    second.seedProjection(session, saved)
    for (const ev of [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '继续这个旧对话。' }] } },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '完成。' }] } } },
      { type: 'step/end', data: {} },
    ]) second.pushSessionEvent(session, ev)
    const status = await second.runAdvisorCommand(agent, ' status')
    assert.match(status.text, /model=remote\/old-m \(session\)/)
    assert.match(status.text, /strategy=breakthrough \(session\)/)
    assert.match(status.text, /effort=low \(session\)/)
    const res = await second.getTool().execute({ phase: 'solve' }, {
      agent, turn: 1, step: 1, signal: new AbortController().signal,
      modelSelection: { provider: 'local', model: 'main' },
    })
    assert.equal(res.status, 'ok')
    assert.equal(second.sent.length, 1)
    assert.equal(second.sent[0].route.provider, 'remote')
    assert.equal(second.sent[0].route.model, 'old-m', '重启后仍派发锁定模型，不随新全局预填变成 new-m')
    assert.equal(second.sent[0].route.reasoningEffort, 'low', '重启后仍保持锁定思考深度')
  } finally {
    second.dispose()
  }
})

test('会话投影零污染：/advisor ask 的 command/run 与 command/done(success) 原样返回原状态引用且不递增 rev', () => {
  const definition = createSessionScopeProjectionDefinition()
  let state = definition.init()
  state = applyCommand(state, ' session model remote/default-m')
  state = applyCommand(state, ' session reasoningEffort low')
  state = applyCommand(state, ' session on')
  const revBefore = state.rev

  for (const args of [
    ' ask openai/o3 check race condition',
    ' ask openai/o3 --effort xhigh check race condition',
    ' ask openrouter/anthropic/claude-opus-4 -e off check\nmultiline',
    ' ask <provider>/<model> bad route',
    ' ask',
  ]) {
    const run = commandRun(args)
    const afterRun = foldSessionScopeEvent(state, run)
    assert.equal(afterRun, state, `command/run (${args}) 必须原样返回同一引用`)
    const afterDone = foldSessionScopeEvent(afterRun, commandDone(run.data.commandId, 'success'))
    assert.equal(afterDone, state, `command/done (${args}) 必须原样返回同一引用`)
    assert.equal(afterDone.rev, revBefore, `(${args}) 不得递增 rev`)
  }
  assert.deepEqual(overrideFromProjectionState(state), {
    enabled: true,
    provider: 'remote',
    model: 'default-m',
    reasoningEffort: 'low',
  })
})

test('会话投影零污染：/advisor audit 模板命令的 command/run 与 command/done(success) 原样返回原状态引用且不递增 rev', () => {
  const definition = createSessionScopeProjectionDefinition()
  let state = definition.init()
  state = applyCommand(state, ' session model remote/default-m')
  state = applyCommand(state, ' session on')
  const revBefore = state.rev

  for (const args of [
    ' audit',
    ' audit security',
    ' audit on architecture',
    ' audit mark release',
    ' audit general',
    ' audit off',
    ' audit status',
  ]) {
    const run = commandRun(args)
    const afterRun = foldSessionScopeEvent(state, run)
    assert.equal(afterRun, state, `command/run (${args}) 必须原样返回同一引用`)
    const afterDone = foldSessionScopeEvent(afterRun, commandDone(run.data.commandId, 'success'))
    assert.equal(afterDone, state, `command/done (${args}) 必须原样返回同一引用`)
    assert.equal(afterDone.rev, revBefore, `(${args}) 不得递增 rev`)
  }
  assert.deepEqual(overrideFromProjectionState(state), {
    enabled: true,
    provider: 'remote',
    model: 'default-m',
  })
})
