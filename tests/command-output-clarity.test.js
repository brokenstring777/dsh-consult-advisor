/**
 * 命令回复精简与中文化回归：
 * - 默认 /advisor 与 /advisor status 紧凑中文视图（健康态 ≤ 5 行，无英文工程废话）；
 * - /advisor diag / status --verbose / session status --verbose 输出完整分节中文诊断；
 * - 写命令（on/off/reset/<provider>/<model>/session ...）1–2 行回执，on 仍带迁移与快照标记并可回放；
 * - /advisor help ≤ 8 行中文速查表；
 * - /advisor test / models / audit / ask 成功与失败均为简洁中文，无 [status=... reason=...] 工程串。
 */
import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'

import { armAudit } from '../src/audit.js'
import { createAdvisorAsk } from '../src/advisor-ask.js'
import { createAdvisorCommand, parseAdvisorCommand, renderAdvisorStatus } from '../src/advisor-command.js'
import { createAdvisorState, createAuditState } from '../src/advisor-state.js'
import { normalizeConfig } from '../src/config.js'
import { createInsights } from '../src/insights.js'
import { createRuntime } from '../src/runtime.js'
import {
  SESSION_SCOPE_MIGRATION_MARKER,
  SESSION_SCOPE_SNAPSHOT_PREFIX,
  createSessionScopeProjectionDefinition,
  foldSessionScopeEvent,
  parseSessionScopeSnapshot,
} from '../src/session-scope.js'

const GLOBAL = { enabled: false, provider: 'antigravity', model: 'gemini-4-hydrogen-medium' }
const session = id => ({ agent: { session: { id } } })
const visibleLines = text => text.split('\n').map(line => line.trim()).filter(line => line !== '' && !line.startsWith('<!--'))

function harness(initial = GLOBAL, extraIo = {}) {
  const global = { ...initial }
  const state = createAdvisorState()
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
    ...extraIo,
  })
  return { command, state, global, sessionWrites, remembered }
}

test('解析别名：diag / status --verbose / session status -v 走详细诊断，help / -h / --help 走速查表', () => {
  for (const raw of ['status --verbose', 'status -v', 'show --verbose', 'diag']) {
    assert.deepEqual(parseAdvisorCommand(raw), { action: 'status', verbose: true }, raw)
  }
  for (const raw of ['session status --verbose', 'session status -v']) {
    assert.deepEqual(parseAdvisorCommand(raw), { action: 'session', session: { kind: 'status', verbose: true } }, raw)
  }
  for (const raw of ['help', '-h', '--help']) {
    assert.deepEqual(parseAdvisorCommand(raw), { action: 'help' }, raw)
  }
  assert.deepEqual(parseAdvisorCommand('status'), { action: 'status' })
  assert.deepEqual(parseAdvisorCommand('session status'), { action: 'session', session: { kind: 'status' } })
})

test('默认 /advisor 与 /advisor status 紧凑中文：健康默认态 ≤ 5 行、无英文工程废话', async () => {
  const { command, state } = harness()
  for (const rawInput of ['', ' status']) {
    const result = await command.handler({ ...session('s1'), rawInput })
    assert.equal(result.kind, 'success')
    const lines = visibleLines(result.text)
    assert.ok(lines.length <= 5, `${rawInput} 输出应 ≤ 5 行，实际 ${lines.length} 行：\n${result.text}`)
    assert.equal(lines.length, 3, result.text)
    assert.equal(lines[0], '顾问：已关闭（本对话）· antigravity/gemini-4-hydrogen-medium（沿用上次）')
    assert.equal(lines[1], '模式：疑难会诊 · 思考深度：默认 · 收尾复核：关')
    assert.equal(lines[2], '提示：发送 /advisor on 开启本对话顾问；发送 /advisor diag 查看详细诊断。')
    assert.match(result.text, /顾问/, '输出应为中文')
    for (const banned of ['not an unlimited claim', 'no legacy cap to remove', 'Output budget:', 'Advisor:', 'Session scope:', 'Effective settings:']) {
      assert.ok(!result.text.includes(banned), `默认视图不得包含英文工程文案：${banned}`)
    }
  }

  // 开启态
  state.set('s1', { enabled: true, provider: 'custom-claude', model: 'claude-sonnet-5-5' })
  const active = await command.handler({ ...session('s1'), rawInput: 'status' })
  assert.equal(active.kind, 'success')
  assert.equal(visibleLines(active.text).length, 3, active.text)
  assert.match(active.text, /^顾问：已开启（本对话）· custom-claude\/claude-sonnet-5-5\n/)
  assert.match(active.text, /提示：发送 \/advisor diag 查看详细诊断，\/advisor help 查看全部命令。/)
  assert.ok(!active.text.includes('旧字段 route='))
  assert.ok(!active.text.includes('本对话统计：'))
})

test('紧凑视图：未选模型 / 本对话显式模型 / 偏离默认短项 / 按需附加行', async () => {
  const noModel = renderAdvisorStatus({ enabled: false, provider: '', model: '' })
  assert.equal(noModel.split('\n')[0], '顾问：已关闭（本对话）· 未选择模型')
  assert.match(noModel, /提示：发送 \/advisor <provider>\/<model> 选模型，再发送 \/advisor on 开启；发送 \/advisor help 查看命令。/)

  const explicit = renderAdvisorStatus({
    enabled: false,
    provider: 'p',
    model: 'm',
    sessionSources: { enabled: 'default', strategy: 'default', route: 'session', reasoningEffort: 'default', finalReview: 'default' },
  }, false)
  assert.equal(explicit.split('\n')[0], '顾问：已关闭（本对话）· p/m（本对话）')

  const tuned = renderAdvisorStatus({
    enabled: true,
    provider: 'p',
    model: 'm',
    strategy: 'proactive',
    reviewEverySteps: 6,
    reasoningEffort: 'high',
    finalReview: true,
    privacyTier: 'summary',
    confirmBeforeSend: true,
    scope: 'selected',
    mainModels: ['a/1', 'b/2'],
    route: 'stale/route',
    auditStatus: { state: 'delivered', template: 'security', riskCount: 3, unresolved: 1 },
    stats: { totalCalls: 4, okCalls: 3, failedCalls: 1, totalDurationMs: 49200, hasUsage: true, inputTokens: 1000, outputTokens: 200 },
  })
  const lines = visibleLines(tuned)
  assert.equal(lines[0], '顾问：已开启（本对话）· p/m')
  assert.equal(lines[1], '模式：定时巡检（每 6 步） · 思考深度：high · 收尾复核：开 · 隐私：仅对话文本 · 发前确认：开 · 主模型范围：指定 2 个')
  assert.ok(lines.includes('注意：旧字段 route="stale/route" 已忽略，当前生效模型为 p/m'), tuned)
  assert.ok(lines.includes('独立复核：待主模型回应（未决 1/3）'), tuned)
  assert.ok(lines.includes('本对话统计：共 4 次（成功 3 / 失败 1 · 均值 12.3s · 用量 1000 入 / 200 出）'), tuned)
  assert.equal(lines.at(-1), '提示：发送 /advisor diag 查看详细诊断，/advisor help 查看全部命令。')

  // 预算熔断 / 自动通道暂停 / legacy_persisted_2048 各一句简短中文
  const warnings = renderAdvisorStatus({
    enabled: true,
    provider: 'p',
    model: 'm',
    reasoningEffort: 'xhigh',
    maxOutputTokens: 2048,
    maxOutputTokensExplicit: true,
    runtimeStatus: { declined: true },
    stats: { totalCalls: 0, budget: { exceeded: true, reason: 'session_tokens' } },
  })
  assert.match(warnings, /预算已熔断（session_tokens）/, warnings)
  assert.match(warnings, /自动通道已暂停（你已拒绝本任务）/, warnings)
  assert.match(warnings, /遗留输出上限 2048（legacy_persisted_2048）/, warnings)
  assert.ok(!warnings.includes('not an unlimited claim') && !warnings.includes('no legacy cap to remove'))
  assert.ok(visibleLines(warnings).length <= 6, warnings)
})

test('/advisor diag 与 /advisor status --verbose 输出完整分节中文诊断', async () => {
  const rich = {
    enabled: true,
    provider: 'custom-gpt',
    model: 'gpt-6.2-sol',
    strategy: 'breakthrough',
    finalReview: false,
    reasoningEffort: 'xhigh',
    maxOutputTokens: 2048,
    maxOutputTokensExplicit: true,
    maxEvents: 2000,
    maxEventsExplicit: true,
    maxConversationBytes: 120000,
    maxConversationBytesExplicit: true,
    maxResponseBytes: 16384,
    privacyTier: 'full',
    confirmBeforeSend: false,
    scope: 'all',
    mainModels: [],
    auditPolicy: 'explicit',
    auditFamilyPolicy: 'prefer_different',
    strictPhaseContract: false,
    modelContextWindow: 200000,
    modelInfo: { contextWindow: 200000, reasoning: { defaultEffort: 'medium', efforts: ['low', 'medium', 'high'] } },
    runtimeStatus: { strategyEpoch: 2, declined: true, lastOutputDispatch: { maxOutputTokens: 2048, maxOutputTokensSource: 'legacy_persisted_2048', hostMaxTokens: 32768, hostMaxTokensSource: 'host_default' } },
    auditStatus: { state: 'pending', template: 'security' },
    recentTurnNudges: { windowSize: 20, turns: 12, nudgeInjected: 3, nudgeFollowed: 1, nudgeSucceeded: 1, calls: 4 },
    stats: { totalCalls: 9, okCalls: 5, failedCalls: 3, totalDurationMs: 9900, hasUsage: true, inputTokens: 1900, outputTokens: 600, cacheReadTokens: 6000, cacheWriteTokens: 800, usageUnknownCalls: 6, lastStatus: 'ok', lastVerdict: 'on_track', lastDurationMs: 1000, lastActivityAt: 1700000000000, buckets: { delivered: { count: 2, lastAt: 1700000000000 }, gated: { count: 1 } } },
  }
  const { command, state } = harness(rich, {
    readStats: () => rich.stats,
    readModelInfo: () => rich.modelInfo,
    readRuntimeStatus: () => rich.runtimeStatus,
    readAuditStatus: () => rich.auditStatus,
    readRecentTurnStats: () => rich.recentTurnNudges,
  })
  state.set('s1', { enabled: true })
  const diag = await command.handler({ ...session('s1'), rawInput: ' diag' })
  const verbose = await command.handler({ ...session('s1'), rawInput: ' status --verbose' })
  const sessionVerbose = await command.handler({ ...session('s1'), rawInput: ' session status -v' })
  for (const result of [diag, verbose, sessionVerbose]) {
    assert.equal(result.kind, 'success')
    const text = result.text
    assert.match(text, /^顾问：已开启（本对话）· custom-gpt\/gpt-6\.2-sol\n/)
    assert.match(text, /触发组合：strategy=breakthrough · finalReview=off · proactive=off · stuckNudge=on/)
    assert.match(text, /会话覆盖：enabled=on \(session\)/)
    assert.match(text, /注意：当前为疑难会诊模式且本对话未开启收尾复核/)
    assert.match(text, /独立复核：可用 · auditPolicy=explicit · 路由=custom-gpt\/gpt-6\.2-sol · lineage=prefer_different · 用法：\/advisor audit 标记下一条消息 · 登记=pending · template=security/)
    assert.match(text, /近 20 轮提醒（已记录 12 轮）：已注入 3 · 已跟随 1 · 成功 1 · 会诊调用 4/)
    assert.match(text, /生效设置：/)
    assert.match(text, /maxOut=2048 \(plugin sends explicit maxTokens; legacy_persisted_2048\)/)
    assert.match(text, /hostMaxOut=32768 \(host_default; last dispatch\)/)
    assert.match(text, /思考深度：适配器默认（回退原因：fallback_undeclared；已配置 "xhigh" 不在声明档位 \[low, medium, high\] 中）/)
    assert.match(text, /输出与上下文预算：/)
    assert.match(text, /maxOutputTokens：configured=2048（显式）；插件发送 maxTokens=2048；宿主实际值在派发后通过 hostMaxOut 上报；遗留持久化上限，请移除 maxOutputTokens 以改用宿主\/模型默认/)
    assert.match(text, /maxResponseBytes：configured=16384B（本地响应文本上限，独立于 provider maxTokens）/)
    assert.match(text, /maxConversationBytes：configured=120000B（显式硬上限）；dynamicTarget=模型窗口已核验时最高 320000B（声明窗口 200000）/)
    assert.match(text, /maxEvents：configured=2000（显式旧事件窗口；默认=4000；约束=event_window；移除 maxEvents 可改用默认 4000）/)
    assert.match(text, /运行时状态：audit=pending · auto-channels=paused（用户已拒绝本任务） · epoch=2/)
    assert.match(text, /本对话统计：共 9 次（成功 5 \/ 失败 3） · 均值 1\.1s · 末次：ok（on_track, 1\.0s） · 用量：1900 入 \/ 600 出，缓存 6000 读 \/ 800 写（3\/9 次已上报，6 次未上报）/)
    assert.match(text, /结果与落桶：delivered 2（最近 .*） · gated 1（仅 nit 已过滤）/)
    for (const banned of ['not an unlimited claim', 'no legacy cap to remove', 'Output budget:', 'Triggers:', 'Explicit audit:', 'Disposition & runtime:', 'Session stats:', 'Outcomes & drops:']) {
      assert.ok(!text.includes(banned), `详细诊断不应残留英文工程废话：${banned}`)
    }
  }
  assert.equal(diag.text, verbose.text)
})

test('写命令 1–2 行中文回执；on / session on 保留迁移标记与会话快照并能被投影回放', async () => {
  for (const input of [' on', ' session on']) {
    const { command, state } = harness({
      enabled: false,
      provider: 'antigravity',
      model: 'gemini-4-hydrogen-medium',
      strategy: 'proactive',
      reasoningEffort: 'high',
    })
    const result = await command.handler({ ...session('s1'), rawInput: input })
    assert.equal(result.kind, 'success')
    const lines = visibleLines(result.text)
    assert.equal(lines.length, 1, `${input} 可见回执应只有 1 行：\n${result.text}`)
    assert.equal(lines[0], '顾问已开启（本对话）· antigravity/gemini-4-hydrogen-medium · 模式：定时巡检 · 思考深度：high')
    assert.ok(result.text.includes(SESSION_SCOPE_MIGRATION_MARKER), '必须保留迁移标记')
    assert.ok(result.text.includes(SESSION_SCOPE_SNAPSHOT_PREFIX), '必须保留会话快照 HTML 注释')
    assert.deepEqual(parseSessionScopeSnapshot(result.text), {
      provider: 'antigravity',
      model: 'gemini-4-hydrogen-medium',
      strategy: 'proactive',
      reasoningEffort: 'high',
    })
    assert.ok(result.text.trimEnd().endsWith('-->'), '快照注释应位于文本末尾')

    // 投影回放：command/run + command/done 折叠后恢复开启与锁定快照
    const definition = createSessionScopeProjectionDefinition()
    let projection = definition.init()
    const args = input.trim()
    projection = foldSessionScopeEvent(projection, {
      type: 'command/run',
      data: { name: 'advisor', args, commandId: 'cmd-1', source: { kind: 'user' } },
    })
    projection = foldSessionScopeEvent(projection, {
      type: 'command/done',
      data: { commandId: 'cmd-1', kind: 'success', text: result.text },
    })
    assert.equal(projection.enabled, true, `${input} 回放后应开启`)
    assert.equal(projection.provider, 'antigravity')
    assert.equal(projection.model, 'gemini-4-hydrogen-medium')
    assert.equal(projection.strategy, 'proactive')
    assert.equal(projection.reasoningEffort, 'high')
    assert.equal(projection.migrated, 3, '迁移标记应被投影识别')
  }

  const { command, state, global } = harness()
  const set = await command.handler({ ...session('s1'), rawInput: ' custom-claude/claude-sonnet-5-5' })
  assert.equal(set.kind, 'success')
  assert.equal(visibleLines(set.text).length, 1, set.text)
  assert.equal(set.text, '本对话顾问模型已设为 custom-claude/claude-sonnet-5-5（当前已关闭，发送 /advisor on 开启）。')

  const off = await command.handler({ ...session('s1'), rawInput: ' off' })
  assert.equal(off.kind, 'success')
  assert.equal(off.text, '顾问已关闭（本对话）。')

  const on = await command.handler({ ...session('s1'), rawInput: ' on' })
  assert.equal(on.kind, 'success')
  assert.equal(visibleLines(on.text).length, 1, on.text)
  assert.match(on.text, /^顾问已开启（本对话）· custom-claude\/claude-sonnet-5-5 · 模式：疑难会诊 · 思考深度：默认\n\n<!--consult-advisor:session-scope-v3-->\n<!--consult-advisor:session-snapshot:/)

  const setActive = await command.handler({ ...session('s1'), rawInput: ' p/m' })
  assert.equal(setActive.kind, 'success')
  assert.equal(visibleLines(setActive.text).length, 1, setActive.text)
  assert.equal(setActive.text, '本对话顾问模型已设为 p/m（当前已开启）。')

  const reset = await command.handler({ ...session('s1'), rawInput: ' reset' })
  assert.equal(reset.kind, 'success')
  assert.equal(visibleLines(reset.text).length, 1, reset.text)
  assert.equal(reset.text, '已重置本对话顾问设置（当前已关闭，模型：antigravity/gemini-4-hydrogen-medium）。')
  assert.deepEqual(state.get('s1'), {})
  assert.equal(global.enabled, false)

  const sessionReset = await command.handler({ ...session('s1'), rawInput: ' session reset' })
  assert.equal(sessionReset.kind, 'success')
  assert.equal(sessionReset.text, reset.text)

  const strategy = await command.handler({ ...session('s1'), rawInput: ' session strategy proactive' })
  assert.equal(strategy.kind, 'success')
  assert.equal(strategy.text, '本对话协作模式已设为「定时巡检」（proactive，下次调用生效）。')

  const effort = await command.handler({ ...session('s1'), rawInput: ' session reasoningEffort low' })
  assert.equal(effort.kind, 'success')
  assert.equal(effort.text, '本对话思考深度已设为 low（下次调用生效）。')

  const finalReview = await command.handler({ ...session('s1'), rawInput: ' session finalReview on' })
  assert.equal(finalReview.kind, 'success')
  assert.equal(finalReview.text, '本对话收尾复核已开启。')

  const finalReviewOff = await command.handler({ ...session('s1'), rawInput: ' session finalReview off' })
  assert.equal(finalReviewOff.kind, 'success')
  assert.equal(finalReviewOff.text, '本对话收尾复核已关闭。')
})

test('写命令：切换模型自动清退不兼容思考深度时附一句中文说明；拒绝错误均为 1 行简洁中文', async () => {
  const { command, state } = harness(
    { enabled: true, provider: 'p', model: 'm-a', reasoningEffort: 'high' },
    { readModelInfo: (_provider, model) => ({ reasoning: { efforts: model === 'm-b' ? ['low'] : ['low', 'high'] } }) },
  )
  state.set('s1', { provider: 'p', model: 'm-a', enabled: true, reasoningEffort: 'high' })
  const switched = await command.handler({ ...session('s1'), rawInput: ' p/m-b' })
  assert.equal(switched.kind, 'success')
  const lines = visibleLines(switched.text)
  assert.equal(lines.length, 2, switched.text)
  assert.equal(lines[0], '本对话顾问模型已设为 p/m-b（当前已开启）。')
  assert.equal(lines[1], '已自动重置不兼容的思考深度为默认。')

  const sessionSwitched = await command.handler({ ...session('s1'), rawInput: ' session model p/m-a' })
  assert.equal(sessionSwitched.kind, 'success')
  assert.equal(visibleLines(sessionSwitched.text).length, 1, sessionSwitched.text)
  assert.equal(sessionSwitched.text, '本对话顾问模型已设为 p/m-a（当前已开启）。')

  const empty = harness({ enabled: false, provider: '', model: '' })
  const noModelOn = await empty.command.handler({ ...session('s1'), rawInput: ' on' })
  assert.equal(noModelOn.kind, 'error')
  assert.equal(noModelOn.text, '未选择顾问模型，无法开启；请先发送 /advisor <provider>/<model> 选择模型。')

  const noSession = await command.handler({ rawInput: ' off' })
  assert.equal(noSession.kind, 'error')
  assert.equal(noSession.text, '当前没有可用的对话会话，无法关闭顾问。')

  const badSession = await command.handler({ ...session('s1'), rawInput: ' session strategy bogus' })
  assert.equal(badSession.kind, 'error')
  assert.equal(visibleLines(badSession.text).length, 1)
  assert.match(badSession.text, /session strategy 的参数有误：应为 minimax、breakthrough 或 proactive/)
  assert.match(badSession.text, /示例：\/advisor session strategy proactive/)

  const badUnknown = await command.handler({ ...session('s1'), rawInput: ' 随便写点什么' })
  assert.equal(badUnknown.kind, 'error')
  assert.equal(visibleLines(badUnknown.text).length, 1)
  assert.match(badUnknown.text, /无法识别参数 "随便写点什么"；示例：/)
  assert.ok(!badUnknown.text.includes('session on|off|enabled'))
})

test('/advisor help 输出 ≤ 8 行中文速查表，覆盖全部高频入口', async () => {
  const { command } = harness()
  for (const rawInput of [' help', ' -h', ' --help']) {
    const result = await command.handler({ ...session('s1'), rawInput })
    assert.equal(result.kind, 'success')
    const lines = result.text.split('\n')
    assert.ok(lines.length <= 8, `help 应 ≤ 8 行，实际 ${lines.length} 行：\n${result.text}`)
    assert.ok(lines.every(line => /[\u4e00-\u9fff]/.test(line)), '每行都应为中文说明')
    for (const needle of ['status', 'diag', 'on', 'off', '<provider>/<model>', 'test', 'models', 'audit', 'ask', 'reset']) {
      assert.ok(result.text.includes(needle), `速查表缺少 ${needle}：\n${result.text}`)
    }
  }
})

test('/advisor test 与 /advisor models 中文简洁输出', async () => {
  const ok = harness(GLOBAL, {
    probeRoute: async () => ({ ok: true, route: 'antigravity/gemini-4-hydrogen-medium', durationMs: 120, replyPreview: 'OK' }),
  })
  const okRes = await ok.command.handler({ ...session('s1'), rawInput: ' test' })
  assert.equal(okRes.kind, 'success')
  assert.equal(okRes.text, '顾问连通正常 · antigravity/gemini-4-hydrogen-medium · 120ms · "OK"')

  const failed = harness(GLOBAL, {
    probeRoute: async () => ({ ok: false, route: 'antigravity/gemini-4-hydrogen-medium', durationMs: 50, status: 'unavailable', reason: 'probe_error', code: 'ECONNRESET', httpStatus: 503 }),
  })
  const failRes = await failed.command.handler({ ...session('s1'), rawInput: ' test' })
  assert.equal(failRes.kind, 'error')
  assert.equal(visibleLines(failRes.text).length, 1, failRes.text)
  assert.match(failRes.text, /^顾问连通失败 · antigravity\/gemini-4-hydrogen-medium · 50ms · /)
  assert.match(failRes.text, /code=ECONNRESET/)
  assert.match(failRes.text, /HTTP 503/)
  assert.ok(!failRes.text.includes('probe_error /'), '不得回显原始 reason/code/status 工程串')

  const noModel = harness({ enabled: false, provider: '', model: '' })
  const noModelRes = await noModel.command.handler({ ...session('s1'), rawInput: ' test' })
  assert.equal(noModelRes.kind, 'error')
  assert.equal(noModelRes.text, '未配置顾问模型，请先发送 /advisor <provider>/<model> 选择模型后再测试。')

  const withCatalog = harness(GLOBAL, {
    readCatalog: async () => ({
      groups: [{ id: 'qoder', name: 'Qoder', models: [{ provider: 'qoder', id: 'mmodel_latest', name: 'MMODEL Latest' }] }],
    }),
  })
  const modelsRes = await withCatalog.command.handler({ ...session('s1'), rawInput: ' models' })
  assert.equal(modelsRes.kind, 'success')
  assert.equal(modelsRes.text.split('\n')[0], '当前宿主可用模型（发送 /advisor <provider>/<model> 选用）：')
  assert.match(modelsRes.text, /Qoder \(qoder\)/)
  assert.match(modelsRes.text, /  mmodel_latest — MMODEL Latest/)

  const emptyCatalog = harness(GLOBAL, { readCatalog: async () => ({ groups: [], error: 'empty catalog' }) })
  const emptyRes = await emptyCatalog.command.handler({ ...session('s1'), rawInput: ' models' })
  assert.equal(emptyRes.kind, 'error')
  assert.equal(emptyRes.text, '当前宿主没有可用的模型目录（empty catalog）。')
})

test('/advisor audit 全状态回复为 1–2 行中文，不含工程串', () => {
  let clock = Date.now()
  const auditState = createAuditState({ now: () => clock })
  const config = { enabled: true, auditPolicy: 'explicit', auditMarkTtlMs: 600_000 }
  const route = { enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }
  const base = { config, route, auditState, sessionId: 's' }
  const assertClean = (result, maxLines = 1) => {
    const lines = visibleLines(result.text)
    assert.ok(lines.length >= 1 && lines.length <= maxLines, `应为 1–${maxLines} 行，实际 ${lines.length} 行：\n${result.text}`)
    assert.match(result.text, /[\u4e00-\u9fff]/)
    assert.ok(!/\[status=.*reason=/.test(result.text), `不得含工程串：${result.text}`)
    assert.ok(!result.text.includes('Independent audit:') && !result.text.includes('Advisor audit:'), result.text)
  }

  const none = armAudit({ ...base, mode: 'status' })
  assert.equal(none.kind, 'success')
  assertClean(none)
  assert.equal(none.text, '独立复核：当前未标记。发送 /advisor audit 可标记下一条消息。')

  const marked = armAudit({ ...base, mode: 'mark', template: 'security' })
  assert.equal(marked.kind, 'success')
  assertClean(marked, 2)
  assert.equal(marked.text.split('\n')[0], '已标记独立复核（安全）：将在下一条消息收尾触发，发送前会弹出全包确认预览。发送 /advisor audit off 可取消。')
  assert.equal(marked.text.split('\n')[1], '证据包仅含首条任务与本轮内容。')

  const already = armAudit({ ...base, mode: 'mark', template: 'security' })
  assert.equal(already.kind, 'success')
  assertClean(already)
  assert.equal(already.text, '独立复核已标记（安全），将在下一条消息收尾触发。')

  const updated = armAudit({ ...base, mode: 'mark', template: 'architecture' })
  assert.equal(updated.kind, 'success')
  assertClean(updated)
  assert.equal(updated.text, '独立复核标记已更新为「架构」（5 项领域清单），将在下一条消息收尾触发。')

  const pending = armAudit({ ...base, mode: 'status' })
  assert.equal(pending.kind, 'success')
  assertClean(pending)
  assert.match(pending.text, /^独立复核：已标记（架构），将在下一条消息收尾触发（约 10 分钟后过期）；发送 \/advisor audit off 可取消。$/)

  const revoked = armAudit({ ...base, mode: 'revoke' })
  assert.equal(revoked.kind, 'success')
  assertClean(revoked)
  assert.equal(revoked.text, '已取消独立复核标记，不会发送任何内容。')

  const nothing = armAudit({ ...base, auditState: createAuditState(), mode: 'revoke' })
  assert.equal(nothing.kind, 'success')
  assertClean(nothing)
  assert.equal(nothing.text, '当前没有可取消的独立复核标记。')

  // expired
  armAudit({ ...base, mode: 'mark', template: 'general' })
  clock += 700_000
  const expired = armAudit({ ...base, mode: 'status' })
  assert.equal(expired.kind, 'success')
  assertClean(expired)
  assert.equal(expired.text, '独立复核：标记已过期，未发送任何内容。')

  // armed
  clock += 10
  auditState.mark('s', 600_000)
  auditState.onHumanMessage('s', 'm1')
  const armed = armAudit({ ...base, mode: 'status' })
  assert.equal(armed.kind, 'success')
  assertClean(armed)
  assert.equal(armed.text, '独立复核：已登记（通用），将在本轮收尾时触发。')

  // in_flight + busy
  auditState.claim('s', 1)
  const inFlight = armAudit({ ...base, mode: 'status' })
  assert.equal(inFlight.kind, 'success')
  assertClean(inFlight)
  assert.equal(inFlight.text, '独立复核：本轮执行中（通用）。')
  const busy = armAudit({ ...base, mode: 'mark' })
  assert.equal(busy.kind, 'error')
  assertClean(busy)
  assert.equal(busy.text, '本轮独立复核已登记或正在执行，暂不能重复标记。')
  const busyRevoke = armAudit({ ...base, mode: 'revoke' })
  assert.equal(busyRevoke.kind, 'error')
  assertClean(busyRevoke)
  assert.equal(busyRevoke.text, '本轮独立复核正在执行或已送达，暂不能取消。')

  // delivered
  auditState.deliver('s', { riskIds: ['R1', 'R2', 'R3'], route: 'custom-gpt/gpt-6.2-sol', decisionId: 'd-1' })
  auditState.noteReceipts?.('s', [{ id: 'R1', action: 'accept', reason: '', refs: [], check: '' }])
  const delivered = armAudit({ ...base, mode: 'status' })
  assert.equal(delivered.kind, 'success')
  assertClean(delivered)
  assert.equal(delivered.text, '独立复核：已送达（通用），待主模型逐条回应（已处理 1/3）。')
  const busyDelivered = armAudit({ ...base, mode: 'mark' })
  assert.equal(busyDelivered.kind, 'error')
  assertClean(busyDelivered)
  assert.equal(busyDelivered.text, '本轮独立复核已送达，正在等待主模型逐条回应，暂不能重复标记。')

  // closed
  auditState.finish('s', 'resolved')
  const closed = armAudit({ ...base, mode: 'status' })
  assert.equal(closed.kind, 'success')
  assertClean(closed)
  assert.equal(closed.text, '独立复核：已结束（已处理完毕）。')

  // 全部拒绝错误均为 1 行简洁中文
  const noSession = armAudit({ ...base, sessionId: '', mode: 'mark' })
  assert.equal(noSession.kind, 'error')
  assertClean(noSession)
  assert.equal(noSession.text, '当前没有可用的对话会话，无法标记独立复核。')

  const unknownTemplate = armAudit({ ...base, mode: 'mark', template: 'bogus' })
  assert.equal(unknownTemplate.kind, 'error')
  assertClean(unknownTemplate)
  assert.equal(unknownTemplate.text, '独立复核模板无效："bogus"；可选：general、security、architecture、release。')

  const policyOff = armAudit({ ...base, auditState: createAuditState(), config: { ...config, auditPolicy: 'off' }, mode: 'mark' })
  assert.equal(policyOff.kind, 'error')
  assertClean(policyOff)
  assert.equal(policyOff.text, '独立复核已关闭（auditPolicy=off），无法标记。')

  const advisorOff = armAudit({ ...base, auditState: createAuditState(), config: { ...config, enabled: false }, mode: 'mark' })
  assert.equal(advisorOff.kind, 'error')
  assertClean(advisorOff)
  assert.equal(advisorOff.text, '顾问尚未开启，请先发送 /advisor on，再标记独立复核。')

  const noRoute = armAudit({ ...base, auditState: createAuditState(), route: { enabled: true, provider: '', model: '' }, mode: 'mark' })
  assert.equal(noRoute.kind, 'error')
  assertClean(noRoute)
  assert.equal(noRoute.text, '未配置顾问模型，请先发送 /advisor <provider>/<model> 选择模型。')
})

test('/advisor ask 成功与失败为简洁中文，不含 [status=... reason=...] 工程串', async () => {
  let raw = { enabled: false, provider: '', model: '', confirmBeforeSend: false, decisionLogEnabled: false }
  const readNormalized = () => normalizeConfig(raw).config
  const runtime = createRuntime({ insights: createInsights({ readConfig: readNormalized, sessionUsage: sid => runtime.sessionUsageOf(sid) }) })
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '检查锁顺序是否可能死锁' }], source: { kind: 'user' } } },
  ]
  let reply = '1. 锁顺序不一致，可能死锁。\n2. 建议统一按 A→B 顺序加锁。'
  const makeAsk = () => createAdvisorAsk({
    ctx: {
      get: () => undefined,
      llm: {
        async prepareCall(cfg) {
          return {
            config: { ...cfg },
            async *stream() {
              yield { type: 'text-delta', index: 0, text: reply }
              yield { type: 'usage', usage: { inputTokens: 120, outputTokens: 45, totalTokens: 165 } }
              yield { type: 'finish', reason: { kind: 'stop' } }
            },
          }
        },
      },
    },
    readConfig: () => readNormalized(),
    readConfigProblems: () => normalizeConfig(raw).problems,
    runtime,
    observeTurn: () => ({ events, overflow: false, turn: 1 }),
  })
  const makeAgent = (mainModel = { provider: 'local', model: 'main-model' }) => ({
    id: 's-ask',
    session: { id: 's-ask', header: { delegationDepth: 0, isSeeded: false } },
    model: { current: () => mainModel },
  })

  const askOnce = makeAsk()
  const okRes = await askOnce({ agent: makeAgent(), provider: 'openai', model: 'o3-pro', reasoningEffort: 'xhigh', focus: '检查死锁风险' })
  assert.equal(okRes.kind, 'success')
  const okLines = okRes.text.split('\n')
  assert.match(okLines[0], /^临时会诊 · openai\/o3-pro（思考：xhigh） · \d+ms · 用量 120\/45$/)
  assert.equal(okLines[1], '', '标头后应空一行再输出正文')
  assert.equal(okLines[2], '1. 锁顺序不一致，可能死锁。')
  assert.ok(!okRes.text.includes('Coverage: complete'), '完整覆盖时不得输出 Coverage 废话行')
  assert.ok(!okRes.text.includes('Partial review'))
  assert.ok(!/\[status=.*reason=/.test(okRes.text), okRes.text)

  // NO_CONCERNS：零噪声，直接中文结论
  reply = 'NO_CONCERNS'
  const ncRes = await makeAsk()({ agent: makeAgent(), provider: 'openai', model: 'o3-pro', focus: '再看一遍' })
  assert.equal(ncRes.kind, 'success')
  assert.equal(ncRes.text.split('\n').at(-1), '无明显问题（顾问未发现必改项）。')
  assert.ok(!ncRes.text.includes('Coverage: complete'))
  assert.ok(!ncRes.text.includes('NO_CONCERNS'))

  // 失败：同主模型拒绝 → 1 行标头 + 1 行中文原因，无工程串
  const sameRes = await makeAsk()({
    agent: makeAgent({ provider: 'openai', model: 'o3-pro' }),
    provider: 'openai',
    model: 'o3-pro',
    focus: '自问自答',
  })
  assert.equal(sameRes.kind, 'error')
  const failLines = sameRes.text.split('\n')
  assert.equal(failLines.length, 2, sameRes.text)
  assert.equal(failLines[0], '临时会诊失败 · openai/o3-pro')
  assert.match(failLines[1], /^临时顾问 openai\/o3-pro 与当前主模型相同，禁止自问自答，未发送任何内容（code=same_model_as_main）。$/)
  assert.ok(!/\[status=.*reason=/.test(sameRes.text))
  assert.ok(!sameRes.text.includes('kind='))

  // 参数错误：命令层返回简洁中文 + 1 条示例
  const { command } = harness()
  const badAsk = await command.handler({ ...session('s1'), rawInput: ' ask openai/o3 --effort ultra 检查' })
  assert.equal(badAsk.kind, 'error')
  assert.equal(visibleLines(badAsk.text).length, 1, badAsk.text)
  assert.match(badAsk.text, /^临时会诊参数有误：思考深度无效 "ultra"（可选：.*）；示例：\/advisor ask <provider>\/<model> 检查这段实现。$/)
})
