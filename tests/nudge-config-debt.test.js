import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntime } from '../src/runtime.js'
import { createInsights } from '../src/insights.js'
import { renderAdvisorStatus } from '../src/advisor-command.js'
import { mainModelSection, stuckNudge } from '../src/policy.js'
import { prepareAdvisorOutbound } from '../src/outbound.js'
import { pluginVersion } from '../src/plugin-version.js'
import { collectText, createCordisLikeCtx, createReactHarness, findNodes, flush, loadClientModule } from './client-harness.mjs'
import {
  SYNTHETIC_API_KEY_LABEL_SAMPLE,
  SYNTHETIC_UNCLOSED_XML_VARIANT,
} from './fixtures/synthetic-secrets.mjs'

function start(rt, session, turn) {
  rt.recordSessionEvent(session, { type: 'turn/start', data: { turn } }, 100)
}

test('触发修复：提醒文案恢复直接行动指引，且同签名未响应时冷却 4 步后允许再次提醒', () => {
  const failure = stuckNudge({ reasons: [{ kind: 'consecutive_errors', count: 3 }] })
  assert.match(failure, /Repeating the same failing action is unlikely to resolve this/)
  assert.match(failure, /strongly recommend calling `consult_advisor` now/)
  assert.match(failure, /non-binding/)
  assert.match(mainModelSection('breakthrough'), /treat it as a direct cue/)

  const rt = createRuntime()
  const session = { id: 'repeat-cooldown' }
  const candidate = Object.freeze({ reasons: [{ kind: 'consecutive_errors', count: 2 }] })
  start(rt, session, 1)
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), true)
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), false, '同一步重复渲染不得重复计数')
  const step = () => rt.recordSessionEvent(session, { type: 'step/end', data: {} }, 100)
  for (let i = 0; i < 3; i += 1) {
    step()
    assert.equal(rt.noteStuckNudgeInjected(session, candidate), false, `冷却第 ${i + 1} 步仍应静默`)
  }
  step()
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), true, '4 步仍未响应应重发提醒')
  assert.equal(rt.consumeStuckNudgeFollow(session), true)
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), false, '已跟随后的同签名不得再次提醒')
  assert.equal(rt.sessionStatusOf('repeat-cooldown').nudgeInjected, 2)
})

test('提醒上限：同签名最多 2 次（首次+一次重提醒），第 3 次即使冷却到期也不再发', () => {
  const rt = createRuntime()
  const session = { id: 'cap-same-signature' }
  const candidate = Object.freeze({ reasons: [{ kind: 'consecutive_errors', count: 2 }] })
  start(rt, session, 1)
  const step = () => rt.recordSessionEvent(session, { type: 'step/end', data: {} }, 100)
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), true)
  for (let i = 0; i < 4; i += 1) step()
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), true, '4 步冷却后允许唯一一次重提醒')
  for (let i = 0; i < 4; i += 1) step()
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), false, '同签名最多 2 次，不因再次冷却到期而重发')
  for (let i = 0; i < 8; i += 1) step()
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), false)
  assert.equal(rt.sessionStatusOf('cap-same-signature').nudgeInjected, 2)
})

test('提醒上限：单回合所有签名合计最多 3 次，签名变化/切回不能绕过', () => {
  const rt = createRuntime()
  const session = { id: 'cap-turn-total' }
  const a = Object.freeze({ reasons: [{ kind: 'consecutive_errors', count: 2 }] })
  const b = Object.freeze({ reasons: [{ kind: 'test_failures', count: 2 }] })
  const c = Object.freeze({ reasons: [{ kind: 'consecutive_errors', count: 4 }, { kind: 'test_failures', count: 2 }] })
  start(rt, session, 1)
  const step = () => rt.recordSessionEvent(session, { type: 'step/end', data: {} }, 100)
  assert.equal(rt.noteStuckNudgeInjected(session, a), true)
  assert.equal(rt.noteStuckNudgeInjected(session, b), true, '不同签名可各计一次')
  for (let i = 0; i < 4; i += 1) step()
  assert.equal(rt.noteStuckNudgeInjected(session, a), true, '切回 A 且满足 A 的 4 步冷却，允许 A 的第 2 次')
  assert.equal(rt.noteStuckNudgeInjected(session, c), false, '单回合合计已达 3 次，任意新签名必须拒绝')
  for (let i = 0; i < 8; i += 1) step()
  assert.equal(rt.noteStuckNudgeInjected(session, b), false, 'B 即使冷却到期也受总上限 3 次约束')
  assert.equal(rt.sessionStatusOf('cap-turn-total').nudgeInjected, 3)
  start(rt, session, 2)
  assert.equal(rt.noteStuckNudgeInjected(session, a), true, '新回合重置单回合预算')
})

test('恢复停止：失败信号恢复后冷却到期也不重发；重新出现卡住条件才可再次提醒', () => {
  const rt = createRuntime()
  const session = { id: 'recovery-stop' }
  const emit = (type, data) => rt.recordSessionEvent(session, { type, data }, 100)
  const call = (i, name = 'read') => emit('tool/call', { turn: 1, step: i, callId: `c${i}`, name, arguments: JSON.stringify({ file_path: `f${i}.js` }) })
  const result = (i, isError) => emit('tool/result', {
    turn: 1,
    step: i,
    message: {
      role: 'tool',
      source: { kind: 'tool', callId: `c${i}` },
      content: [{ type: 'text', text: isError ? 'Error: command failed' : 'ok' }],
      isError,
    },
  })
  const maybeInject = () => {
    const stuck = rt.stuckStateOf(session)
    return stuck !== null && stuck !== undefined ? rt.noteStuckNudgeInjected(session, stuck) : false
  }
  start(rt, session, 1)
  for (let i = 1; i <= 2; i += 1) { call(i); result(i, true) }
  assert.ok(rt.stuckStateOf(session), '连续错误应触发卡住候选')
  assert.equal(maybeInject(), true)
  // 先推进 3 步（冷却未到），恢复成功后再走到第 4 步：到期但卡住条件不成立，不得重发
  for (let i = 0; i < 3; i += 1) emit('step/end', { turn: 1, step: i })
  call(3); result(3, false)
  assert.equal(rt.stuckStateOf(session), null, '成功后失败信号恢复')
  emit('step/end', { turn: 1, step: 3 })
  assert.equal(maybeInject(), false, '冷却到期但卡住条件已不成立，不得到期必发')
  // 同回合再次失败（仍在 4 步冷却外）才允许第二次提醒
  for (let i = 4; i <= 5; i += 1) { call(i); result(i, true) }
  assert.equal(maybeInject(), true)
  emit('step/end', { turn: 1, step: 6 })
  call(7); result(7, false)
  assert.equal(maybeInject(), false)
})

test('follow 后锁死：已跟随签名即使恢复后同回合再失败也不重发', () => {
  const rt = createRuntime()
  const session = { id: 'follow-lock' }
  const candidate = Object.freeze({ reasons: [{ kind: 'consecutive_errors', count: 2 }] })
  start(rt, session, 1)
  const step = () => rt.recordSessionEvent(session, { type: 'step/end', data: {} }, 100)
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), true)
  assert.equal(rt.consumeStuckNudgeFollow(session), true)
  for (let i = 0; i < 8; i += 1) step()
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), false, 'follow 后同签名锁死')
  assert.equal(rt.sessionStatusOf('follow-lock').nudgeInjected, 1)
})

test('触发可见性与配置冲突：status 显示生效组合、无兜底警告、实际路由与冲突警告、近 N 回合计数', () => {
  const text = renderAdvisorStatus({
    enabled: true,
    route: 'minimaxcode/DeepSeek-Flash',
    provider: 'antigravity',
    model: 'claude-opus-5-5',
    strategy: 'breakthrough',
    finalReview: false,
    finalReviewProactiveFallback: false,
    reasoningEffort: 'high',
    maxOutputTokens: 2048,
    maxOutputTokensExplicit: true,
    maxInputTokens: 6000,
    maxInputTokensExplicit: true,
    maxEvents: 2000,
    maxEventsExplicit: true,
    maxConversationBytes: 120000,
    maxConversationBytesExplicit: true,
    recentTurnNudges: { windowSize: 20, turns: 20, nudgeInjected: 35, nudgeFollowed: 0, nudgeSucceeded: 0, calls: 0 },
    runtimeStatus: { lastOutputDispatch: { maxOutputTokens: 2048, maxOutputTokensSource: 'legacy_persisted_2048', channel: 'tool' } },
  })
  assert.match(text, /Triggers: strategy=breakthrough · finalReview=off · proactive=off · stuckNudge=on/)
  assert.match(text, /Warning: breakthrough \+ finalReview=off has NO automatic fallback/)
  assert.match(text, /Recent 20 turns \(20 recorded\): reminders injected 35 · followed 0 · succeeded 0 · consult calls 0/)
  assert.match(text, /Warning: route conflict — route="minimaxcode\/DeepSeek-Flash" is ignored/)
  assert.match(text, /effective route is antigravity\/claude-opus-5-5/)
  assert.match(text, /Legacy caps & dynamic targets:/)
  for (const cap of ['maxOutputTokens:', 'maxInputTokens:', 'maxConversationBytes:', 'maxEvents:']) {
    assert.ok(text.includes(`- ${cap}`), `status 必须一次列全四项旧上限，缺少 ${cap}\n${text}`)
  }
  assert.match(text, /maxOutputTokens: configured=2048 \(explicit\), effective=2048, dynamicTarget=6000 \(unclamped 16384, clamped by max_input_tokens\), binding=explicit maxOutputTokens=2048/)
  assert.match(text, /currently binds output at 6000/)
  assert.match(text, /unconstrained dynamic target is 16384/)
  assert.match(text, /do not raise above the model hard cap/)
  assert.match(text, /remove maxInputTokens from config to drop this cap/)
  assert.match(text, /maxConversationBytes: configured=120000B \(explicit hard cap\); dynamicTarget=up to 320000B/)
  assert.match(text, /remove maxConversationBytes to enable adaptive up to 320KB/)
  assert.match(text, /maxEvents: configured=2000 \(explicit legacy window; default=4000; binding=event_window; remove maxEvents to use the default 4000\)/)
})

test('status 数字与实际派发对齐，且不建议把显式上限调到硬顶之上', () => {
  const aligned = renderAdvisorStatus({
    enabled: true,
    provider: 'p',
    model: 'm',
    strategy: 'minimax',
    reasoningEffort: 'high',
    maxOutputTokens: 16384,
    maxOutputTokensExplicit: true,
    runtimeStatus: { lastOutputDispatch: { maxOutputTokens: 8192, maxOutputTokensSource: 'explicit_config' } },
  })
  assert.match(aligned, /maxOut=8192 \(actual dispatch explicit_config; config baseline 16384, explicit_config/)
  assert.doesNotMatch(aligned, /Warning: breakthrough/)
  const capped = renderAdvisorStatus({
    enabled: true,
    provider: 'p',
    model: 'm',
    strategy: 'minimax',
    reasoningEffort: 'high',
    maxOutputTokens: 8192,
    maxOutputTokensExplicit: true,
  })
  assert.match(capped, /never set above the model hard cap/)
})

test('日志字段：失败终态 coverage null+原因、截断明细、pluginVersion 与无截断显式 null', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ca-log-fields-'))
  try {
    const file = join(dir, 'decisions.jsonl')
    const insights = createInsights({
      readConfig: () => ({ decisionLogEnabled: true, decisionLogPath: file }),
      now: () => 1_700_000_000_000,
    })
    const rt = createRuntime({ insights })
    rt.recordAdvisorCall('s-fail', {
      status: 'failed',
      route: 'p/m',
      channel: 'tool',
      dispatched: true,
      failureKind: 'http',
    })
    rt.recordAdvisorCall('s-pre', {
      status: 'blocked_content',
      route: 'p/m',
      channel: 'tool',
      dispatched: false,
    })
    rt.recordAdvisorCall('s-trunc', {
      status: 'truncated',
      route: 'p/m',
      channel: 'tool',
      dispatched: true,
      coverage: { status: 'partial', requiredTotal: 10, requiredCovered: 6, gaps: ['budget_trim'], unknownDenominator: false },
      inputTruncation: { causes: ['budget_trim'], omittedMessages: 2, maxConversationBytes: 4000 },
      outputTruncation: { causes: ['max_tokens'], maxOutputTokens: 2048, collectedChars: 128 },
    })
    const records = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    assert.equal(records.length, 3)
    for (const rec of records) assert.equal(rec.pluginVersion, pluginVersion(), '所有终态都必须写 pluginVersion')
    assert.equal(records[0].coverage, null)
    assert.equal(records[0].coverageMissingReason, 'not_captured')
    assert.equal(records[0].inputTruncation, null)
    assert.equal(records[0].outputTruncation, null)
    assert.equal(records[1].coverage, null)
    assert.equal(records[1].coverageMissingReason, 'pre_dispatch')
    assert.equal(records[2].coverage.status, 'partial')
    assert.deepEqual(records[2].inputTruncation.causes, ['budget_trim'])
    assert.equal(records[2].inputTruncation.maxConversationBytes, 4000)
    assert.deepEqual(records[2].outputTruncation.causes, ['max_tokens'])
    assert.equal(records[2].outputTruncation.maxOutputTokens, 2048)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('脱敏两档：YAML/XML/JSON/K8s/headers 容器形态与中文/英文自然语言标签在 mask 与 block 都覆盖', () => {
  const samples = [
    'db:\n  password: |\n    SyntheticBlockSecret99',
    'password: &dbpass "SyntheticAnchorSecret123"',
    'api_key: !!str SyntheticTagSecret456',
    '<sec:password>SyntheticXmlNsSecret99</sec:password>',
    SYNTHETIC_UNCLOSED_XML_VARIANT,
    '{"name":"API_KEY","value":"SyntheticJsonPairSecret12"}',
    'env:\n  - name: DB_PASSWORD\n    value: SyntheticK8sEnvSecret9988',
    'headers:\n  - key: x-api-key\n    value: "SyntheticHeaderSecret1122"',
    '我的密码是 SyntheticCnPass12345',
    '管理員密碼：SyntheticTradPass99',
    '密 码: SyntheticSpacedPass99',
    'my password is SyntheticEnglishSecret99',
    SYNTHETIC_API_KEY_LABEL_SAMPLE,
    'signingKey=SyntheticSigningSecret99',
  ]
  for (const sample of samples) {
    const messages = [{ role: 'user', human: true, content: sample }]
    const masked = prepareAdvisorOutbound(messages, { secretPolicy: 'mask', phase: 'final', advisorMode: 'review' })
    assert.equal(masked.blocked, false, `mask 不应拦截：${sample}`)
    assert.ok(masked.payloadText.includes('[凭据已脱敏]'), `mask 应打码：${sample}`)
    assert.doesNotMatch(masked.payloadText, /Synthetic|synthetic_live/, `mask 后不得残留合成密钥：${sample}`)
    const blocked = prepareAdvisorOutbound(messages, { secretPolicy: 'block', phase: 'final', advisorMode: 'review' })
    assert.equal(blocked.blocked, true, `block 应拦截：${sample}`)
    assert.equal(blocked.payloadText, undefined)
  }
})

test('设置页可见性：显示生效触发组合、无兜底警告、路由冲突与近 N 回合提醒计数', async () => {
  const harness = createReactHarness()
  const mod = loadClientModule(harness.react, {
    fetch: async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          ok: true,
          global: {
            totalCalls: 0, okCalls: 0, failedCalls: 0, proactiveCalls: 0, totalDurationMs: 0,
            inputTokens: 0, outputTokens: 0, totalTokens: 0, hasUsage: false, lastRoute: '', lastStatus: '', sessionCount: 0,
            recentTurns: { windowSize: 20, turns: 20, nudgeInjected: 7, nudgeFollowed: 2, nudgeSucceeded: 1, calls: 3 },
          },
        }
      },
    }),
  })
  const ctx = createCordisLikeCtx()
  const registrations = []
  const formState = {
    enabled: true,
    provider: 'antigravity',
    model: 'claude-opus-5-5',
    route: 'minimaxcode/DeepSeek-Flash',
    strategy: 'breakthrough',
    finalReview: false,
    finalReviewProactiveFallback: false,
    reasoningEffort: 'high',
    maxOutputTokens: 2048,
    maxInputTokens: 6000,
    maxEvents: 2000,
  }
  ctx.provide('locale', { getSnapshot: () => ({ active: 'zh-CN' }), subscribe: () => () => {} })
  ctx.provide('configForms', {
    get: () => ({
      getSnapshot: () => ({ status: 'ready', writable: true, value: { ...formState } }),
      subscribe: () => () => {},
      mutate: async () => true,
    }),
  })
  const modelsNamespace = { catalog: async () => ({ ok: true, value: { groups: [] } }) }
  ctx.provide('remote', { models: modelsNamespace })
  ctx.provide('remote.models', modelsNamespace)
  ctx.provide('slots', {
    inject: (_name, cb) => cb(),
    register: (meta, component) => { registrations.push({ meta, component }); return () => {} },
  })
  mod.apply(ctx)
  const section = registrations.find(r => r.meta.name === 'settings.section')
  let tree = harness.render(section.component, {})
  await flush()
  tree = harness.rerender()
  const trigger = findNodes(tree, n => n.props?.['data-section'] === 'triggers')[0]
  assert.ok(trigger, '设置页应显示生效触发组合区域')
  const text = collectText(trigger).join(' ')
  assert.match(text, /疑难会诊/)
  assert.match(text, /收尾复核：已关闭/)
  assert.match(text, /没有任何自动兜底/)
  assert.match(text, /配置冲突/)
  assert.match(text, /实际生效路由为 antigravity\/claude-opus-5-5/)
  assert.match(text, /最近 20 个回合的卡住提醒/)
  assert.match(text, /提醒注入 7 次 · 提醒后调用顾问 2 次 · 成功取得建议 1 次 · 顾问调用共 3 次/)
  assert.match(text, /卡住提醒：疑难会诊时，连续工具失败或自测失败达到阈值后给主模型的提示/)
  assert.match(text, /误报：提醒其实没有必要，需人工判断；现有日志不自动统计误报/)
})
