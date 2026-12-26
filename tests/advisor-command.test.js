import test from 'node:test'
import assert from 'node:assert/strict'

import { createAdvisorCommand, parseAdvisorCommand, renderAdvisorStatus } from '../src/advisor-command.js'
import { createAdvisorState } from '../src/advisor-state.js'
import { SESSION_SCOPE_MIGRATION_MARKER, parseSessionScopeSnapshot } from '../src/session-scope.js'

const GLOBAL = { enabled: true, provider: 'antigravity', model: 'gemini-4-hydrogen-medium' }
const session = id => ({ agent: { session: { id } } })

/**
 * 造一份内存里的全局配置 + 命令 io。
 * @param {object} [initial] 初始全局配置。
 * @returns {object} 命令与读写探针。
 */
function harness(initial = GLOBAL) {
  const global = { ...initial }
  const state = createAdvisorState()
  const writes = []
  const sessionWrites = []
  const remembered = []
  const command = createAdvisorCommand({
    readConfig: () => global,
    readSession: id => state.get(id),
    writeSession: (id, patch) => {
      sessionWrites.push({ id, patch: { ...patch } })
      return state.set(id, patch)
    },
    resetSession: id => state.reset(id),
    rememberSelection: async patch => {
      remembered.push({ ...patch })
      return true
    },
    writeGlobal: async patch => {
      writes.push(patch)
      Object.assign(global, patch)
      return true
    },
  })
  return { command, state, global, writes, sessionWrites, remembered }
}

test('解析 /advisor 的各种参数', () => {
  // 裸 /advisor 只读查看本对话状态；on/off 只作用于本对话。
  assert.deepEqual(parseAdvisorCommand(''), { action: 'status' })
  assert.deepEqual(parseAdvisorCommand('   '), { action: 'status' })
  assert.deepEqual(parseAdvisorCommand(' off '), { action: 'off' })
  assert.deepEqual(parseAdvisorCommand('ON'), { action: 'on' })
  assert.deepEqual(parseAdvisorCommand('none'), { action: 'off' })
  assert.deepEqual(parseAdvisorCommand('status'), { action: 'status' })
  assert.deepEqual(parseAdvisorCommand('reset'), { action: 'reset' })
  assert.deepEqual(parseAdvisorCommand('custom-claude/claude-sonnet-5-5'), {
    action: 'set', provider: 'custom-claude', model: 'claude-sonnet-5-5',
  })
  // 裸模型名一律拒绝，必须写完整 provider/model，避免内存覆盖与会话投影分叉。
  assert.deepEqual(parseAdvisorCommand('gemini-4-neon'), { action: 'bad', text: 'gemini-4-neon' })
  assert.deepEqual(parseAdvisorCommand('a/b c'), { action: 'bad', text: 'a/b c' })
  assert.deepEqual(parseAdvisorCommand('a/b/c'), { action: 'set', provider: 'a', model: 'b/c' })
  assert.equal(parseAdvisorCommand('这是中文乱写').action, 'bad')
  assert.deepEqual(parseAdvisorCommand('<provider>/<model>'), { action: 'bad', text: '<provider>/<model>' })
  assert.deepEqual(parseAdvisorCommand('p/<m>'), { action: 'bad', text: 'p/<m>' })
})

test('/advisor 与 session model 拒绝字面尖括号占位路由：返回明确错误，不写会话也不写全局预填', async () => {
  for (const rawInput of [' <provider>/<model>', ' session model <provider>/<model>', ' <p>/m', ' session model p/<m>']) {
    const { command, state, global, writes, sessionWrites, remembered } = harness({ ...GLOBAL, enabled: false })
    const globalBefore = { ...global }
    const result = await command.handler({ ...session('s1'), rawInput })
    assert.equal(result.kind, 'error', `${rawInput} 必须被拒绝`)
    if (rawInput.includes('session model')) {
      assert.match(result.text, /session model 的参数有误：应为 provider\/model 或 clear/, 'session model 给出明确路由错误')
    } else {
      assert.match(result.text, /无法识别参数/, '旧式路由给出明确未识别错误')
      assert.ok(result.text.includes('<provider>/<model>') || result.text.includes('<p>/m'), '错误中回显原始占位输入')
    }
    assert.deepEqual(state.get('s1'), {}, `${rawInput} 不得写入会话覆盖`)
    assert.deepEqual(sessionWrites, [], `${rawInput} 不得调用 writeSession`)
    assert.deepEqual(remembered, [], `${rawInput} 不得写入全局预填`)
    assert.deepEqual(writes, [], `${rawInput} 不得写全局配置`)
    assert.deepEqual(global, globalBefore, `${rawInput} 不得改动全局配置`)
  }
})

test('会话覆盖表只存模型，不存开关', () => {
  const state = createAdvisorState()
  assert.deepEqual(state.get('s1'), {})
  state.set('s1', { provider: 'p', model: 'm' })
  assert.deepEqual(state.get('s1'), { provider: 'p', model: 'm' })
  assert.deepEqual(state.get('s2'), {}, '其他会话不受影响')
  state.reset('s1')
  assert.deepEqual(state.get('s1'), {})
  assert.equal(state.size, 0)
})

test('无 sessionId 时不给覆盖，也不崩', () => {
  const state = createAdvisorState()
  state.set(undefined, { model: 'm' })
  assert.deepEqual(state.get(undefined), {})
})

test('/advisor on|off 只作用于本对话，无记住模型时 on 须先选模型，其他对话不受影响', async () => {
  const { command: emptyCmd, state: emptyState, writes: emptyWrites } = harness({ ...GLOBAL, enabled: false, provider: '', model: '' })
  const noModel = await emptyCmd.handler({ ...session('s1'), rawInput: ' on' })
  assert.equal(noModel.kind, 'error')
  assert.match(noModel.text, /未选择顾问模型，无法开启/)
  assert.deepEqual(emptyState.get('s1'), {}, '无记住模型且未选模型时 on 不得开启')
  assert.deepEqual(emptyWrites, [], '不得写全局配置')

  const { command, state, writes, global } = harness({ ...GLOBAL, enabled: false })
  await command.handler({ ...session('s1'), rawInput: ' custom-claude/claude-sonnet-5-5' })
  assert.deepEqual(state.get('s1'), { provider: 'custom-claude', model: 'claude-sonnet-5-5' })
  const on = await command.handler({ ...session('s1'), rawInput: ' on' })
  assert.equal(on.kind, 'success')
  assert.equal(state.get('s1').enabled, true)
  assert.equal(state.get('s2').enabled, undefined, '其他对话不被开启')
  const active = await command.handler({ ...session('s1'), rawInput: ' status' })
  assert.match(active.text, /顾问：已开启（本对话）· custom-claude\/claude-sonnet-5-5/)
  const off = await command.handler({ ...session('s1'), rawInput: ' off' })
  assert.equal(off.kind, 'success')
  assert.equal(off.text, '顾问已关闭（本对话）。')
  assert.equal(state.get('s1').enabled, false)
  assert.equal(global.enabled, false)
  assert.deepEqual(writes, [])
})

test('裸 /advisor 只报本对话状态，不改会话也不改全局', async () => {
  const { command, state, global, writes } = harness({ ...GLOBAL, enabled: true })
  const shown = await command.handler({ ...session('s1'), rawInput: '' })
  assert.equal(shown.kind, 'success')
  assert.match(shown.text, /顾问：已关闭（本对话）· antigravity\/gemini-4-hydrogen-medium（沿用上次）/)
  assert.deepEqual(state.get('s1'), {})
  assert.equal(global.enabled, true)
  assert.deepEqual(writes, [])
})

test('/advisor provider/model 只记本对话模型；全局开关关闭不拦截本对话手动开启', async () => {
  const { command, state, global, writes } = harness({ ...GLOBAL, enabled: false })
  const result = await command.handler({ ...session('s1'), rawInput: ' custom-claude/claude-sonnet-5-5' })
  assert.equal(result.kind, 'success')
  assert.ok(result.text.includes('custom-claude/claude-sonnet-5-5'))
  assert.deepEqual(state.get('s1'), { provider: 'custom-claude', model: 'claude-sonnet-5-5' }, '选模型只保存配置，不隐式开启')
  assert.equal(global.enabled, false)
  assert.deepEqual(writes, [])

  const on = await command.handler({ ...session('s1'), rawInput: ' on' })
  assert.equal(on.kind, 'success')
  const active = await command.handler({ ...session('s1'), rawInput: ' status' })
  assert.match(active.text, /顾问：已开启（本对话）· custom-claude\/claude-sonnet-5-5/)
  const detail = await command.handler({ ...session('s1'), rawInput: ' diag' })
  assert.match(detail.text, /会话覆盖：enabled=on \(session\) · strategy=breakthrough \(session\)/)
})

test('单条原子开启：on 与 session on 各只写一次会话，锁定模型/策略/思考深度并附隐藏快照', async () => {
  for (const input of [' on', ' session on']) {
    const { command, state, global, writes, sessionWrites } = harness({
      enabled: false,
      provider: 'antigravity',
      model: 'gemini-4-hydrogen-medium',
      strategy: 'proactive',
      reasoningEffort: 'high',
      finalReview: true,
    })
    const result = await command.handler({ ...session('s1'), rawInput: input })
    assert.equal(result.kind, 'success')
    assert.equal(sessionWrites.length, 1, `${input} 必须只调用一次 writeSession`)
    assert.deepEqual(sessionWrites[0], {
      id: 's1',
      patch: {
        enabled: true,
        provider: 'antigravity',
        model: 'gemini-4-hydrogen-medium',
        strategy: 'proactive',
        reasoningEffort: 'high',
      },
    })
    assert.deepEqual(state.get('s1'), sessionWrites[0].patch)
    assert.equal(Object.hasOwn(sessionWrites[0].patch, 'finalReview'), false, '开启不得自动写入 finalReview')
    assert.ok(result.text.includes(SESSION_SCOPE_MIGRATION_MARKER), '必须保留旧迁移标记兼容性')
    assert.deepEqual(parseSessionScopeSnapshot(result.text), {
      provider: 'antigravity',
      model: 'gemini-4-hydrogen-medium',
      strategy: 'proactive',
      reasoningEffort: 'high',
    })
    assert.equal(global.enabled, false)
    assert.deepEqual(writes, [], '原子开启不得写全局配置')
    assert.equal(state.get('s1').finalReview, undefined)
  }
})

test('单条原子开启：未记住策略时默认 breakthrough，无思考深度时快照省略 reasoningEffort', async () => {
  const { command, sessionWrites } = harness({ enabled: false, provider: 'p', model: 'm' })
  const result = await command.handler({ ...session('s1'), rawInput: ' session on' })
  assert.equal(result.kind, 'success')
  assert.equal(sessionWrites.length, 1)
  assert.deepEqual(sessionWrites[0].patch, {
    enabled: true,
    provider: 'p',
    model: 'm',
    strategy: 'breakthrough',
  })
  assert.deepEqual(parseSessionScopeSnapshot(result.text), {
    provider: 'p',
    model: 'm',
    strategy: 'breakthrough',
  })
})

test('单条原子开启：旧 reasoningEffort=none 归一为 off 写入内存与快照', async () => {
  for (const input of [' on', ' session on']) {
    const { command, state, sessionWrites } = harness({
      enabled: false,
      provider: 'p',
      model: 'm',
      reasoningEffort: 'none',
    })
    const result = await command.handler({ ...session('s1'), rawInput: input })
    assert.equal(result.kind, 'success')
    assert.equal(sessionWrites.length, 1)
    assert.equal(sessionWrites[0].patch.reasoningEffort, 'off')
    assert.equal(state.get('s1').reasoningEffort, 'off')
    assert.deepEqual(parseSessionScopeSnapshot(result.text), {
      provider: 'p',
      model: 'm',
      strategy: 'breakthrough',
      reasoningEffort: 'off',
    })
  }
})

test('单条原子开启：非法 reasoningEffort=ultra 被省略，不抛错且内存与快照一致', async () => {
  for (const input of [' on', ' session on']) {
    const { command, state, sessionWrites } = harness({
      enabled: false,
      provider: 'p',
      model: 'm',
      reasoningEffort: 'ultra',
    })
    const result = await command.handler({ ...session('s1'), rawInput: input })
    assert.equal(result.kind, 'success')
    assert.equal(sessionWrites.length, 1)
    assert.equal(Object.hasOwn(sessionWrites[0].patch, 'reasoningEffort'), false)
    assert.equal(Object.hasOwn(state.get('s1'), 'reasoningEffort'), false)
    const snapshot = parseSessionScopeSnapshot(result.text)
    assert.deepEqual(snapshot, { provider: 'p', model: 'm', strategy: 'breakthrough' })
    assert.equal(Object.hasOwn(snapshot, 'reasoningEffort'), false)
  }
})

test('单条原子开启：旧 provider/model 含空白导致快照无法编码时，writeSession 之后也不抛未捕获异常', async () => {
  const { command, sessionWrites } = harness({
    enabled: false,
    provider: 'bad provider',
    model: 'm',
  })
  const result = await command.handler({ ...session('s1'), rawInput: ' session on' })
  assert.equal(result.kind, 'success')
  assert.equal(sessionWrites.length, 1)
  assert.equal(parseSessionScopeSnapshot(result.text), undefined)
  assert.ok(result.text.includes(SESSION_SCOPE_MIGRATION_MARKER))
})

test('/advisor status 只读，不改任何状态', async () => {
  const { command, state, global, writes } = harness()
  state.set('s1', { provider: 'p', model: 'm' })
  const shown = await command.handler({ ...session('s1'), rawInput: ' status' })
  assert.ok(shown.text.includes('p/m'))
  assert.ok(shown.text.includes('（本对话）'))
  assert.deepEqual(writes, [])
  assert.equal(global.enabled, true)
})

test('/advisor reset 清掉会话覆盖，回到默认关闭与默认会诊策略', async () => {
  const { command, state } = harness()
  state.set('s1', { provider: 'x', model: 'y', enabled: true })
  const result = await command.handler({ ...session('s1'), rawInput: ' reset' })
  assert.deepEqual(state.get('s1'), {})
  assert.equal(result.text, '已重置本对话顾问设置（当前已关闭，模型：antigravity/gemini-4-hydrogen-medium）。')
  const detail = await command.handler({ ...session('s1'), rawInput: ' diag' })
  assert.match(detail.text, /顾问：已关闭（本对话）· antigravity\/gemini-4-hydrogen-medium（沿用上次）/)
  assert.match(detail.text, /strategy=breakthrough \(default\)/)
})

test('无法识别的参数报错而不是静默忽略', async () => {
  const { command } = harness()
  const result = await command.handler({ ...session('s1'), rawInput: ' 随便写点什么' })
  assert.equal(result.kind, 'error')
  assert.ok(result.text.includes('无法识别参数'))
})

test('renderAdvisorStatus 关闭时给出一句提示', () => {
  assert.ok(renderAdvisorStatus({ ...GLOBAL, enabled: false }).includes('已关闭'))
  assert.ok(renderAdvisorStatus({ enabled: true, provider: '', model: '' }).includes('未选择模型'))
})

test('/advisor models 列出宿主当前支持的模型', async () => {
  const { command } = harness()
  const withCatalog = createAdvisorCommand({
    readConfig: () => GLOBAL,
    readSession: () => ({}),
    writeSession: () => ({}),
    resetSession: () => {},
    writeGlobal: async () => true,
    readCatalog: async () => ({
      groups: [
        { id: 'qoder', name: 'Qoder', models: [{ provider: 'qoder', id: 'mmodel_latest', name: 'MMODEL Latest' }] },
        { id: 'antigravity', name: 'Antigravity', models: [{ provider: 'antigravity', id: 'gemini-4-neon', name: 'Neon' }] },
      ],
    }),
  })
  const result = await withCatalog.handler({ ...session('s1'), rawInput: 'models' })
  assert.equal(result.kind, 'success')
  assert.ok(result.text.includes('qoder'))
  assert.ok(result.text.includes('mmodel_latest'))
  assert.ok(result.text.includes('antigravity'))
  assert.ok(result.text.includes('当前宿主可用模型（发送 /advisor <provider>/<model> 选用）：'))
  // 原来的命令对象没有 readCatalog 时也要给出明确错误而不是崩。
  const without = await command.handler({ ...session('s1'), rawInput: 'models' })
  assert.equal(without.kind, 'error')
})

test('/advisor models 在空目录时给出明确错误', async () => {
  const cmd = createAdvisorCommand({
    readConfig: () => GLOBAL,
    readSession: () => ({}),
    writeSession: () => ({}),
    resetSession: () => {},
    writeGlobal: async () => true,
    readCatalog: async () => ({ groups: [], error: 'empty catalog' }),
  })
  const result = await cmd.handler({ ...session('s1'), rawInput: 'models' })
  assert.equal(result.kind, 'error')
  assert.ok(result.text.includes('empty catalog'))
})

test('renderAdvisorStatus 区分显式 maxOutputTokens 与模型默认，并展示宿主 prepareCall 实际生效 maxTokens', () => {
  const capped = renderAdvisorStatus({
    ...GLOBAL,
    reasoningEffort: 'high',
    maxOutputTokens: 8192,
    maxOutputTokensExplicit: true,
  }, true, { verbose: true })
  assert.ok(capped.includes('maxOut=8192 (plugin sends explicit maxTokens; explicit_config)'), capped)
  assert.ok(!capped.includes('dynamic target'), capped)

  const legacy = renderAdvisorStatus({
    ...GLOBAL,
    reasoningEffort: 'high',
    maxOutputTokens: 2048,
    maxOutputTokensExplicit: true,
  }, true, { verbose: true })
  assert.ok(legacy.includes('maxOut=2048 (plugin sends explicit maxTokens; legacy_persisted_2048)'), legacy)
  assert.match(legacy, /请移除 maxOutputTokens/, legacy)

  const sufficient = renderAdvisorStatus({
    ...GLOBAL,
    reasoningEffort: 'high',
    maxOutputTokens: 16384,
    maxOutputTokensExplicit: true,
  }, true, { verbose: true })
  assert.ok(sufficient.includes('maxOut=16384 (plugin sends explicit maxTokens; explicit_config)'), sufficient)
  const unset = renderAdvisorStatus({ ...GLOBAL, maxOutputTokens: 4096, maxOutputTokensExplicit: false }, true, { verbose: true })
  assert.ok(unset.includes('maxOut=plugin-unset (model_default; plugin does not send maxTokens)'), unset)
  assert.ok(unset.includes('hostMaxOut=not reported yet'), unset)
  assert.ok(!unset.includes('无上限') && !unset.includes('Output is unlimited'), unset)
  const hosted = renderAdvisorStatus({
    ...GLOBAL,
    maxOutputTokens: 4096,
    maxOutputTokensExplicit: false,
    runtimeStatus: { lastOutputDispatch: { maxOutputTokensSource: 'model_default', hostMaxTokens: 128000, hostMaxTokensSource: 'host_default' } },
  }, true, { verbose: true })
  assert.ok(hosted.includes('hostMaxOut=128000 (host_default; last dispatch)'), hosted)
})

test('解析 /advisor ask 子命令：路由、可选 --effort/-e、多词/多行/特殊字符焦点、边界错误与零冲突', () => {
  assert.deepEqual(parseAdvisorCommand('ask openai/o3 check concurrency'), {
    action: 'ask', provider: 'openai', model: 'o3', focus: 'check concurrency',
  })
  assert.deepEqual(parseAdvisorCommand('  ASK openrouter/anthropic/claude-opus-4  检查 `a && b` <tag>\n  line 2  '), {
    action: 'ask',
    provider: 'openrouter',
    model: 'anthropic/claude-opus-4',
    focus: '检查 `a && b` <tag>\n  line 2',
  })
  assert.deepEqual(parseAdvisorCommand('ask openai/o3 --effort high verify lock order'), {
    action: 'ask', provider: 'openai', model: 'o3', reasoningEffort: 'high', focus: 'verify lock order',
  })
  assert.deepEqual(parseAdvisorCommand('ask openai/o3 -e xhigh verify lock order'), {
    action: 'ask', provider: 'openai', model: 'o3', reasoningEffort: 'xhigh', focus: 'verify lock order',
  })
  assert.deepEqual(parseAdvisorCommand('ask openai/o3 --effort none verify fast path'), {
    action: 'ask', provider: 'openai', model: 'o3', reasoningEffort: 'off', focus: 'verify fast path',
  })
  assert.deepEqual(parseAdvisorCommand('ask openai/o3 -e NONE verify fast path'), {
    action: 'ask', provider: 'openai', model: 'o3', reasoningEffort: 'off', focus: 'verify fast path',
  })
  assert.deepEqual(parseAdvisorCommand('ask openai/o3 --effort=medium check retry'), {
    action: 'ask', provider: 'openai', model: 'o3', reasoningEffort: 'medium', focus: 'check retry',
  })
  // 焦点中间出现 --effort 不应被误解析为标志
  assert.deepEqual(parseAdvisorCommand('ask openai/o3 compare --effort high vs low'), {
    action: 'ask', provider: 'openai', model: 'o3', focus: 'compare --effort high vs low',
  })
  // 合法路由但 provider 恰为 ask 时仍归入 set，不冲突
  assert.deepEqual(parseAdvisorCommand('ask/model'), {
    action: 'set', provider: 'ask', model: 'model',
  })
  // 与既有 session / audit / test / <provider>/<model> 零冲突
  assert.equal(parseAdvisorCommand('session model openai/o3').action, 'session')
  assert.equal(parseAdvisorCommand('audit').action, 'audit')
  assert.equal(parseAdvisorCommand('test').action, 'test')
  assert.equal(parseAdvisorCommand('openai/o3').action, 'set')

  // 非法形态全部返回 ask-bad 并附明确错误，绝不静默忽略
  for (const [bad, pattern] of [
    ['ask', /缺少/],
    ['ask   ', /缺少/],
    ['ask <provider>/<model> check this', /路由无效/],
    ['ask <p>/m check this', /路由无效/],
    ['ask p/<m> check this', /路由无效/],
    ['ask bare-model check this', /路由无效/],
    ['ask openai/o3', /缺少会诊焦点/],
    ['ask openai/o3   ', /缺少会诊焦点/],
    ['ask openai/o3 --effort', /缺少 .* 的取值/],
    ['ask openai/o3 -e', /缺少 .* 的取值/],
    ['ask openai/o3 --effort=', /缺少 .* 的取值/],
    ['ask openai/o3 --effort high', /缺少会诊焦点/],
    ['ask openai/o3 -e high   ', /缺少会诊焦点/],
    ['ask openai/o3 --effort ultra check this', /思考深度无效/],
    ['ask openai/o3 -e turbo check this', /思考深度无效/],
    ['ask openai/o3 --effort=bogus check this', /思考深度无效/],
  ]) {
    const parsed = parseAdvisorCommand(bad)
    assert.equal(parsed.action, 'ask-bad', `应判为 ask-bad：${bad}`)
    assert.match(parsed.error, pattern, `错误说明应清晰：${bad} -> ${parsed.error}`)
  }
})

test('createAdvisorCommand 的 hint / 未知参数提示包含 ask，且 ask-bad 与缺少 askOnce 均返回明确错误零写状态', async () => {
  const { command, state, writes, sessionWrites, remembered } = harness()
  assert.equal(command.description, '查看或开关本对话顾问、切换模型、连通测活、标记独立复核或临时会诊。')
  assert.equal(command.input.hint, 'status | diag | on | off | test | models | audit | ask | help')
  const unknown = await command.handler({ ...session('s1'), rawInput: ' ???' })
  assert.equal(unknown.kind, 'error')
  assert.match(unknown.text, /\/advisor help/)

  const badAsk = await command.handler({ ...session('s1'), rawInput: ' ask openai/o3 --effort ultra check' })
  assert.equal(badAsk.kind, 'error')
  assert.match(badAsk.text, /思考深度无效/)

  const noHandler = await command.handler({ ...session('s1'), rawInput: ' ask openai/o3 check' })
  assert.equal(noHandler.kind, 'error')
  assert.match(noHandler.text, /不可用/)

  assert.deepEqual(state.get('s1'), {})
  assert.deepEqual(writes, [])
  assert.deepEqual(sessionWrites, [])
  assert.deepEqual(remembered, [])
})
