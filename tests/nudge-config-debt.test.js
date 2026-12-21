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

test('L0 文案与阶梯：4/8 步升级，重复求值幂等，L2 后不再提醒', () => {
  const failure = stuckNudge({ reasons: [{ kind: 'consecutive_errors', count: 3 }] })
  assert.match(failure, /The last 3 tool calls failed in a row\./)
  assert.match(failure, /I recommend calling `consult_advisor` now/)
  assert.match(failure, /This reminder does not call the tool; the next step is yours\./)
  assert.doesNotMatch(failure, /\bmust\b|\brequired\b/i)
  assert.match(mainModelSection('breakthrough'), /treat it as a direct cue/)

  const rt = createRuntime()
  const session = { id: 'ladder-cooldown' }
  const candidate = Object.freeze({ reasons: [{ kind: 'consecutive_errors', count: 2 }] })
  start(rt, session, 1)
  const step = () => rt.recordSessionEvent(session, { type: 'step/end', data: {} }, 100)
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), true)
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), false, '同一事件同一级只实注一次')
  for (let i = 0; i < 4; i += 1) step()
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), true, 'L0 后 4 步升级 L1')
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), false, 'L1 同一步重复求值不得重注')
  for (let i = 0; i < 4; i += 1) step()
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), true, 'L0 后累计 8 步升级 L2')
  for (let i = 0; i < 8; i += 1) step()
  assert.equal(rt.noteStuckNudgeInjected(session, candidate), false, 'L2 后本事件不再提醒')
  assert.equal(rt.sessionStatusOf('ladder-cooldown').nudgeInjected, 3)
})

test('回合上限：同一回合所有事件合计最多 3 条，新回合再重置', () => {
  const rt = createRuntime()
  const session = { id: 'cap-turn-total' }
  start(rt, session, 1)
  const emit = (type, data) => rt.recordSessionEvent(session, { type, data }, 100)
  const call = (i, isError = true) => emit('tool/call', { turn: 1, step: i, callId: `c${i}`, name: 'read', arguments: JSON.stringify({ file_path: `f${i}.js` }) })
  const result = (i, isError = true) => emit('tool/result', {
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
    if (!stuck) return false
    return rt.noteStuckNudgeInjected(session, stuck) === true && stuckNudge(stuck) !== ''
  }
  for (let episode = 0; episode < 4; episode += 1) {
    const base = episode * 3
    call(base + 1); result(base + 1, true)
    call(base + 2); result(base + 2, true)
    if (episode < 3) assert.equal(maybeInject(), true, `第 ${episode + 1} 个事件首次实注`)
    else assert.equal(maybeInject(), false, '回合预算耗尽后新事件不实注')
    call(base + 3); result(base + 3, false)
    rt.stuckStateOf(session)
  }
  assert.equal(rt.sessionStatusOf('cap-turn-total').nudgeInjected, 3)
  start(rt, session, 2)
  call(100); result(100, true)
  call(101); result(101, true)
  assert.equal(maybeInject(), true, '新回合重置单回合预算')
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
