import './helpers/tmp-home.js'

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  EVIDENCE_REQUEST_HINT,
  MAX_EVIDENCE_FIELD_CHARS,
  MAX_EVIDENCE_REQUESTS,
  parseAdvisorOutput,
  parseEvidenceRequests,
} from '../src/advisor-protocol.js'
import { createAdvisorAsk } from '../src/advisor-ask.js'
import { normalizeConfig } from '../src/config.js'
import { CARD_MAX_BYTES, VIEW_KEY, jsonBytes, toolCard } from '../src/dsh-go/card.js'
import { advisorCardView } from '../src/dsh-go/views.js'
import { createInsights } from '../src/insights.js'
import { buildAdvisorPolicy } from '../src/policy.js'
import { OUTPUT_SCHEMA, buildResult, renderResult } from '../src/result.js'
import { createRuntime } from '../src/runtime.js'
import { createTool as createRealTool } from '../src/tool.js'

function baseEvents() {
  return [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '排查 src/auth.js 的权限校验竞态问题' }], source: { kind: 'user' } } },
    { seq: 3, type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: '我已检查了入口逻辑' }] } } },
    { seq: 4, type: 'tool/call', data: { turn: 1, step: 1, callId: 'c1', name: 'read', arguments: '{"path":"src/auth.js"}' } },
    { seq: 5, type: 'tool/result', data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [{ type: 'text', text: 'export function verifyToken() {}' }] } } },
  ]
}

function makeToolHarness({ configPatch = {}, advisorOutput, events = baseEvents(), insights } = {}) {
  const config = normalizeConfig({
    enabled: true,
    pilotPreset: 'pilot',
    provider: 'llm-deepseek',
    model: 'deepseek-v4',
    confirmBeforeSend: false,
    decisionLogEnabled: false,
    ...configPatch,
  }).config
  const calls = { streamed: 0, inputs: [] }
  const ctx = {
    calls,
    get: () => undefined,
    llm: {
      async prepareCall(cfg) {
        return {
          config: { ...cfg },
          async *stream(input) {
            calls.streamed += 1
            calls.inputs.push(input)
            yield { type: 'text-delta', index: 0, text: advisorOutput }
            yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 40, totalTokens: 140 } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const runtime = createRuntime({ insights })
  const tool = createRealTool(ctx, config, runtime, () => ({ events, overflow: false, turn: 1 }))
  const agent = {
    session: { id: 'sess-c2-tool', header: { agentPreset: 'pilot', delegationDepth: 0, isSeeded: false } },
  }
  const exec = { agent, callId: 'call-c2', signal: new AbortController().signal, parent: undefined }
  return { ctx, config, runtime, tool, exec, calls }
}

function makeAskHarness({ configPatch = {}, advisorOutput, events = baseEvents(), insights } = {}) {
  const config = normalizeConfig({
    enabled: false,
    provider: '',
    model: '',
    confirmBeforeSend: false,
    decisionLogEnabled: false,
    ...configPatch,
  }).config
  const calls = { streamed: 0, inputs: [] }
  const ctx = {
    get: () => undefined,
    llm: {
      async prepareCall(cfg) {
        return {
          config: { ...cfg },
          async *stream(input) {
            calls.streamed += 1
            calls.inputs.push(input)
            yield { type: 'text-delta', index: 0, text: advisorOutput }
            yield { type: 'usage', usage: { inputTokens: 110, outputTokens: 50, totalTokens: 160 } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const runtime = createRuntime({ insights })
  const askOnce = createAdvisorAsk({
    ctx,
    readConfig: () => config,
    runtime,
    observeTurn: () => ({ events, overflow: false, turn: 1 }),
  })
  let injectCalls = 0
  const agent = {
    id: 'sess-c2-ask',
    session: { id: 'sess-c2-ask', header: { delegationDepth: 0, isSeeded: false } },
    model: { current: () => ({ provider: 'local', model: 'main-model' }) },
    inject() {
      injectCalls += 1
      throw new Error('advisor ask must never call agent.inject()')
    },
    get injectCalls() { return injectCalls },
  }
  return { ctx, config, runtime, askOnce, agent, calls }
}

// ── 1. parseEvidenceRequests 解析与边界 ────────────────────────────────────

test('parseEvidenceRequests：支持完整格式、省略字段、列表前缀、大小写、冒号变体与别名', () => {
  const input = [
    '1. Preliminary note: token verification path is unclear.',
    '',
    '- [NEED_EVIDENCE] src/auth.js | why=confirm JWT audience check | check=rg -n "aud" src/auth.js | head -n 5',
    '1. [need_evidence]: target=config/routes.json | reason=check middleware order | cmd=cat config/routes.json',
    '• [Need_Evidence] logs/error.log | command=tail -n 40 logs/error.log',
  ].join('\n')

  const parsed = parseEvidenceRequests(input)
  assert.equal(parsed.overflowCount, 0)
  assert.equal(parsed.bodyWithoutRequests, '1. Preliminary note: token verification path is unclear.')
  assert.deepEqual(parsed.requests, [
    {
      target: 'src/auth.js',
      why: 'confirm JWT audience check',
      check: 'rg -n "aud" src/auth.js | head -n 5',
    },
    {
      target: 'config/routes.json',
      why: 'check middleware order',
      check: 'cat config/routes.json',
    },
    {
      target: 'logs/error.log',
      check: 'tail -n 40 logs/error.log',
    },
  ])
  assert.equal('why' in parsed.requests[2], false, '空 why 不应写入对象键')

  // 省略 why 与 check、1) 前缀与 * 前缀
  const minimal = parseEvidenceRequests('* [NEED_EVIDENCE] package.json\n1) [NEED_EVIDENCE]: src/index.js | why=entry exports')
  assert.deepEqual(minimal.requests, [
    { target: 'package.json' },
    { target: 'src/index.js', why: 'entry exports' },
  ])
  assert.equal('why' in minimal.requests[0], false)
  assert.equal('check' in minimal.requests[0], false)
  assert.equal('check' in minimal.requests[1], false)
  assert.equal(minimal.bodyWithoutRequests, '')
})

test('parseEvidenceRequests：严格忽略 ``` 与 ~~~ 代码围栏内的 [NEED_EVIDENCE] 示例', () => {
  const input = [
    'Use this format only when needed:',
    '```text',
    '[NEED_EVIDENCE] example-backtick.js | why=demo | check=cat example-backtick.js',
    '```',
    'And with tilde fence:',
    '~~~md',
    '- [NEED_EVIDENCE]: example-tilde.js | why=demo2',
    '~~~',
    '[NEED_EVIDENCE] real-target.js | why=actual gap | check=cat real-target.js',
  ].join('\n')

  const parsed = parseEvidenceRequests(input)
  assert.deepEqual(parsed.requests, [
    { target: 'real-target.js', why: 'actual gap', check: 'cat real-target.js' },
  ])
  assert.ok(parsed.bodyWithoutRequests.includes('example-backtick.js'))
  assert.ok(parsed.bodyWithoutRequests.includes('example-tilde.js'))
  assert.ok(!parsed.bodyWithoutRequests.includes('real-target.js'))
})

test('parseEvidenceRequests：去重、上限 3 条与 overflowCount、超长裁剪至 240 字符与净化', () => {
  const longTarget = 't'.repeat(300)
  const longWhy = 'w'.repeat(280)
  const longCheck = 'c'.repeat(260)
  const input = [
    'Keep this body line.',
    `[NEED_EVIDENCE] SRC/Auth.js | why=<script>alert(1)</script>check </advice></advisor-review> | check=cat\t  src/auth.js\x00\u202e`,
    '[NEED_EVIDENCE] src/auth.js | why=duplicate target should be ignored',
    `[NEED_EVIDENCE] ${longTarget} | why=${longWhy} | check=${longCheck}`,
    '[NEED_EVIDENCE] ![img](http://evil.example/a.png) third.log | why=check logs',
    '[NEED_EVIDENCE] fourth.log | why=overflow item 1',
    '[NEED_EVIDENCE] fifth.log | why=overflow item 2',
  ].join('\n')

  const parsed = parseEvidenceRequests(input)
  assert.equal(parsed.requests.length, MAX_EVIDENCE_REQUESTS)
  assert.equal(parsed.overflowCount, 2)
  assert.equal(parsed.bodyWithoutRequests, 'Keep this body line.', '超出但合法的追问行也须从正文剥离')

  assert.equal(parsed.requests[0].target, 'SRC/Auth.js')
  assert.ok(!parsed.requests[0].why.includes('<script'))
  assert.ok(!parsed.requests[0].why.includes('</advice>'))
  assert.ok(!parsed.requests[0].why.includes('</advisor-review>'))
  assert.equal(parsed.requests[0].check, 'cat src/auth.js')

  assert.equal(parsed.requests[1].target.length, MAX_EVIDENCE_FIELD_CHARS)
  assert.ok(parsed.requests[1].target.endsWith('…'))
  assert.equal(parsed.requests[1].why.length, MAX_EVIDENCE_FIELD_CHARS)
  assert.equal(parsed.requests[1].check.length, MAX_EVIDENCE_FIELD_CHARS)

  assert.ok(!parsed.requests[2].target.includes('evil.example'))
  assert.ok(parsed.requests[2].target.includes('third.log'))
})

test('parseEvidenceRequests：缺 target 的畸形行不抛错且保留在 bodyWithoutRequests', () => {
  const input = [
    'Normal advice line.',
    '[NEED_EVIDENCE]',
    '[NEED_EVIDENCE] | why=missing target | check=ls',
    '[NEED_EVIDENCE] target=   | why=empty target',
    '[NEED_EVIDENCE] valid.txt | why=needed',
  ].join('\n')

  const parsed = parseEvidenceRequests(input)
  assert.deepEqual(parsed.requests, [{ target: 'valid.txt', why: 'needed' }])
  assert.equal(parsed.overflowCount, 0)
  assert.ok(parsed.bodyWithoutRequests.includes('[NEED_EVIDENCE] | why=missing target | check=ls'))
  assert.ok(parsed.bodyWithoutRequests.includes('[NEED_EVIDENCE] target=   | why=empty target'))
  assert.ok(!parsed.bodyWithoutRequests.includes('valid.txt'))
})

test('parseAdvisorOutput：兼容无追问旧字段，冒号变体不被引用定义清理吞掉', () => {
  const plain = parseAdvisorOutput('Everything is on track. No issues found.')
  assert.equal(plain.ok, true)
  assert.equal('evidenceRequests' in plain, false)
  assert.equal('bodyWithoutRequests' in plain, false)

  const colonOnly = parseAdvisorOutput('[NEED_EVIDENCE]: src/auth.js | why=verify guard | check=read src/auth.js')
  assert.equal(colonOnly.ok, true)
  assert.equal(colonOnly.verdict, 'insufficient_evidence')
  assert.deepEqual(colonOnly.evidenceRequests, [
    { target: 'src/auth.js', why: 'verify guard', check: 'read src/auth.js' },
  ])
  assert.equal(colonOnly.bodyWithoutRequests, '')
  assert.equal(colonOnly.evidenceRequestsOverflow, 0)
})

// ── 2. tool 通道与 O1 严重度过滤联动 ──────────────────────────────────────

test('tool 通道：full 档在 user 尾部注 EVIDENCE_REQUEST_HINT 且 system prompt 不变；summary 档不注尾注', async () => {
  const full = makeToolHarness({
    configPatch: { strategy: 'breakthrough', privacyTier: 'full' },
    advisorOutput: '[blocker] Race in verifyToken.',
  })
  const fullRes = await full.tool.execute({ phase: 'solve', focus: '检查 auth 竞态' }, full.exec)
  assert.equal(fullRes.status, 'ok')
  assert.equal(full.calls.streamed, 1)
  const fullInput = full.calls.inputs[0]
  assert.equal(fullInput.system, buildAdvisorPolicy('general', 'breakthrough'), 'system prompt 必须逐字不变')
  assert.ok(!fullInput.system.includes('[NEED_EVIDENCE]'), 'system prompt 绝不得含追问提示')
  assert.deepEqual(fullInput.tools, [], '顾问始终零工具')
  const fullPayload = fullInput.messages[0].content[0].text
  assert.ok(fullPayload.includes(EVIDENCE_REQUEST_HINT), 'full 档 user 消息尾部应含 EVIDENCE_REQUEST_HINT')

  const summary = makeToolHarness({
    configPatch: { strategy: 'breakthrough', privacyTier: 'summary' },
    advisorOutput: '[blocker] Race in verifyToken.',
  })
  const summaryRes = await summary.tool.execute({ phase: 'solve', focus: '检查 auth 竞态' }, summary.exec)
  assert.equal(summaryRes.status, 'ok')
  const summaryPayload = summary.calls.inputs[0].messages[0].content[0].text
  assert.ok(!summaryPayload.includes('[NEED_EVIDENCE]'), 'summary 档不得注入只读追问尾注')
  assert.ok(!summaryPayload.includes(EVIDENCE_REQUEST_HINT))
})

test('tool 通道：纯 [NEED_EVIDENCE] 不静默成 NO_CONCERNS，verdict=insufficient_evidence 且物理派发严格为 1', async () => {
  const h = makeToolHarness({
    configPatch: { strategy: 'breakthrough' },
    advisorOutput: '[NEED_EVIDENCE] src/middleware.js | why=need to verify auth order | check=read src/middleware.js',
  })
  const res = await h.tool.execute({ phase: 'solve', focus: '排查权限绕过' }, h.exec)
  assert.equal(h.calls.streamed, 1, '绝不自动续跑或二次派发')
  assert.equal(res.status, 'ok')
  assert.equal(res.verdict, 'insufficient_evidence')
  assert.equal(res.advice, '')
  assert.equal(res.finalOutcome, undefined, '不得静默成 no_concerns')
  assert.deepEqual(res.evidenceRequests, [
    { target: 'src/middleware.js', why: 'need to verify auth order', check: 'read src/middleware.js' },
  ])

  const rendered = renderResult({ phase: 'solve' }, res)[0].text
  assert.ok(rendered.startsWith('[advisor —'), '不应退化为 advisor-status 静默块')
  assert.ok(!rendered.includes('NO_CONCERNS'))
  assert.ok(rendered.includes('[Advisor requested read-only evidence — optional;'))
  assert.ok(rendered.includes('1. src/middleware.js — why: need to verify auth order — check: read src/middleware.js'))
})

test('tool 通道（breakthrough O1）：[blocker] + [nit] + [NEED_EVIDENCE] 仍正常过滤 [nit] 且透出 evidenceRequests', async () => {
  const h = makeToolHarness({
    configPatch: { strategy: 'breakthrough' },
    advisorOutput: [
      '[blocker] verifyToken skips expiration check when clockSkew is omitted.',
      '[nit] Consider renaming helper variable tmp to decoded.',
      '[NEED_EVIDENCE] src/jwt-config.js | why=confirm whether clockSkew has a default | check=read src/jwt-config.js',
    ].join('\n'),
  })
  const res = await h.tool.execute({ phase: 'solve', focus: '确认过期校验逻辑' }, h.exec)
  assert.equal(h.calls.streamed, 1)
  assert.equal(res.status, 'ok')
  assert.equal(res.verdict, 'issues_found')
  assert.equal(res.nitFilteredCount, 1)
  assert.equal(res.advice, '[blocker] verifyToken skips expiration check when clockSkew is omitted.')
  assert.ok(!res.advice.includes('[NEED_EVIDENCE]'), 'advice 不应重复残留原追问行')
  assert.deepEqual(res.evidenceRequests, [
    { target: 'src/jwt-config.js', why: 'confirm whether clockSkew has a default', check: 'read src/jwt-config.js' },
  ])

  const rendered = renderResult({ phase: 'solve' }, res)[0].text
  assert.ok(rendered.includes('[blocker] verifyToken skips expiration check'))
  assert.ok(!rendered.includes('Consider renaming helper variable tmp to decoded'), '被过滤的 [nit] 正文不得回传主模型')
  assert.ok(rendered.includes('[Advisor requested read-only evidence — optional;'))
  assert.ok(rendered.includes('1. src/jwt-config.js — why: confirm whether clockSkew has a default — check: read src/jwt-config.js'))
})

test('tool 通道（breakthrough O1）：仅 [nit] + [NEED_EVIDENCE] 不静默，保留 evidenceRequests 与 nitFilteredCount', async () => {
  const h = makeToolHarness({
    configPatch: { strategy: 'breakthrough' },
    advisorOutput: [
      '[nit] Prefer const over let for local variable.',
      '[NEED_EVIDENCE] tests/auth.test.js | why=check whether expiry edge case is covered | check=rg "expired" tests/auth.test.js',
    ].join('\n'),
  })
  const res = await h.tool.execute({ phase: 'solve', focus: '检查测试覆盖' }, h.exec)
  assert.equal(h.calls.streamed, 1)
  assert.equal(res.status, 'ok')
  assert.equal(res.verdict, 'insufficient_evidence')
  assert.equal(res.advice, '')
  assert.equal(res.finalOutcome, undefined, '不得静默吞掉追问')
  assert.equal(res.nitFilteredCount, 1)
  assert.deepEqual(res.evidenceRequests, [
    { target: 'tests/auth.test.js', why: 'check whether expiry edge case is covered', check: 'rg "expired" tests/auth.test.js' },
  ])
})

test('tool 通道（minimax / final）：[NEED_EVIDENCE] 剥离原行并正确设置 verdict', async () => {
  const pureFinal = makeToolHarness({
    configPatch: { strategy: 'minimax' },
    advisorOutput: '[NEED_EVIDENCE]: src/deploy.yml | why=verify env vars | check=cat src/deploy.yml',
  })
  const resFinal = await pureFinal.tool.execute({ phase: 'final', focus: '交付前检查' }, pureFinal.exec)
  assert.equal(resFinal.status, 'ok')
  assert.equal(resFinal.verdict, 'insufficient_evidence')
  assert.equal(resFinal.advice, '')
  assert.deepEqual(resFinal.evidenceRequests, [
    { target: 'src/deploy.yml', why: 'verify env vars', check: 'cat src/deploy.yml' },
  ])

  const mixedPlan = makeToolHarness({
    configPatch: { strategy: 'minimax' },
    advisorOutput: '1. Requirements — plan looks viable.\n2. Risks — missing migration rollback.\n[NEED_EVIDENCE] migrations/001.sql | why=check down script',
  })
  const resPlan = await mixedPlan.tool.execute({ phase: 'plan', focus: '检查迁移计划' }, mixedPlan.exec)
  assert.equal(resPlan.status, 'ok')
  assert.equal(resPlan.verdict, 'issues_found')
  assert.ok(!resPlan.advice.includes('[NEED_EVIDENCE]'))
  assert.deepEqual(resPlan.evidenceRequests, [
    { target: 'migrations/001.sql', why: 'check down script' },
  ])
})

// ── 3. /advisor ask 联动 ──────────────────────────────────────────────────

test('/advisor ask：含 [NEED_EVIDENCE] 回显结构化列表且不误标 NO_CONCERNS；summary 档不注尾注', async () => {
  const full = makeAskHarness({
    configPatch: { privacyTier: 'full' },
    advisorOutput: [
      'Likely deadlock if lock B is acquired inside callback.',
      '[NEED_EVIDENCE] src/locks.js | why=check lock acquisition order | check=rg -n "acquire" src/locks.js',
    ].join('\n'),
  })
  const res = await full.askOnce({
    agent: full.agent,
    provider: 'openai',
    model: 'o3-pro',
    focus: '核查死锁风险',
  })
  assert.equal(res.kind, 'success')
  assert.equal(full.calls.streamed, 1)
  assert.equal(full.agent.injectCalls, 0)
  const sentInput = full.calls.inputs[0]
  assert.equal(sentInput.system, buildAdvisorPolicy('general', 'breakthrough'))
  assert.ok(sentInput.messages[0].content[0].text.includes(EVIDENCE_REQUEST_HINT))
  assert.ok(res.text.includes('Likely deadlock if lock B is acquired inside callback.'))
  assert.ok(!res.text.includes('[NEED_EVIDENCE]'))
  assert.ok(res.text.includes('Requested read-only evidence (optional):'))
  assert.ok(res.text.includes('1. src/locks.js — why: check lock acquisition order — check: rg -n "acquire" src/locks.js'))
  assert.ok(!res.text.includes('NO_CONCERNS'))

  // 纯追问无正文时同样不误标 NO_CONCERNS
  const pure = makeAskHarness({
    configPatch: { privacyTier: 'full' },
    advisorOutput: '[NEED_EVIDENCE] logs/crash.log | why=need stack trace',
  })
  const pureRes = await pure.askOnce({
    agent: pure.agent,
    provider: 'openai',
    model: 'o3-pro',
    focus: '定位崩溃',
  })
  assert.equal(pureRes.kind, 'success')
  assert.ok(!pureRes.text.includes('NO_CONCERNS'))
  assert.ok(pureRes.text.includes('Requested read-only evidence (optional):'))
  assert.ok(pureRes.text.includes('1. logs/crash.log — why: need stack trace'))

  // summary 档不注入 EVIDENCE_REQUEST_HINT
  const summary = makeAskHarness({
    configPatch: { privacyTier: 'summary' },
    advisorOutput: 'Check lock ordering.',
  })
  const summaryRes = await summary.askOnce({
    agent: summary.agent,
    provider: 'openai',
    model: 'o3-pro',
    focus: '检查锁顺序',
  })
  assert.equal(summaryRes.kind, 'success')
  const summaryPayload = summary.calls.inputs[0].messages[0].content[0].text
  assert.ok(!summaryPayload.includes(EVIDENCE_REQUEST_HINT))
  assert.ok(!summaryPayload.includes('[NEED_EVIDENCE]'))
})

// ── 4. result.js 与 DSH Go advisorCardView ────────────────────────────────

test('result.js：OUTPUT_SCHEMA、buildResult 白名单清洗与 renderResult 逐字兼容', () => {
  assert.ok(Object.hasOwn(OUTPUT_SCHEMA.properties, 'evidenceRequests'))
  assert.equal(OUTPUT_SCHEMA.properties.evidenceRequests.type, 'array')
  assert.deepEqual(OUTPUT_SCHEMA.properties.evidenceRequests.items.required, ['target'])

  const okCleaned = buildResult('ok', {
    verdict: 'issues_found',
    advice: 'Check null path.',
    evidenceRequests: [
      null,
      { target: '   ', why: 'empty target skipped' },
      { target: 123 },
      { target: 'a.js', why: 'why1', check: 999, extraIgnored: 'x' },
      { target: 'A.JS', why: 'dup skipped' },
      { target: 'b'.repeat(300), why: 'w'.repeat(300), check: 'c'.repeat(300) },
      { target: 'c.js' },
      { target: 'd.js' },
    ],
  })
  assert.equal(okCleaned.evidenceRequests.length, 3)
  assert.deepEqual(okCleaned.evidenceRequests[0], { target: 'a.js', why: 'why1' })
  assert.equal(okCleaned.evidenceRequests[1].target.length, MAX_EVIDENCE_FIELD_CHARS)
  assert.equal(okCleaned.evidenceRequests[1].why.length, MAX_EVIDENCE_FIELD_CHARS)
  assert.equal(okCleaned.evidenceRequests[1].check.length, MAX_EVIDENCE_FIELD_CHARS)
  assert.deepEqual(okCleaned.evidenceRequests[2], { target: 'c.js' })
  for (const item of okCleaned.evidenceRequests) {
    for (const key of Object.keys(item)) {
      assert.ok(Object.hasOwn(OUTPUT_SCHEMA.properties.evidenceRequests.items.properties, key))
    }
  }

  // 空数组或非 ok 状态不写 evidenceRequests
  const emptyOk = buildResult('ok', { verdict: 'on_track', advice: 'All good.', evidenceRequests: [] })
  assert.equal('evidenceRequests' in emptyOk, false)
  const nonOk = buildResult('timeout', { evidenceRequests: [{ target: 'a.js' }] })
  assert.equal('evidenceRequests' in nonOk, false)

  // 无 evidenceRequests 时 renderResult 逐字一致
  const baseline = renderResult({ phase: 'plan' }, { status: 'ok', verdict: 'issues_found', advice: 'Check null.', route: 'p/m', durationMs: 2000 })
  const withEmpty = renderResult({ phase: 'plan' }, { status: 'ok', verdict: 'issues_found', advice: 'Check null.', evidenceRequests: [], route: 'p/m', durationMs: 2000 })
  assert.deepEqual(withEmpty, baseline)

  // 有 evidenceRequests 且带截断尾注时，追问区块位于正文后、截断尾注之前
  const withTrunc = renderResult({ phase: 'solve' }, {
    status: 'ok',
    verdict: 'issues_found',
    advice: 'Core finding.',
    evidenceRequests: [
      { target: 'src/a.js', why: 'need callers', check: 'rg a src/' },
      { target: 'src/b.js' },
    ],
    truncated: true,
    outputTruncation: { causes: ['max_tokens'] },
    route: 'p/m',
    durationMs: 1000,
  })[0].text
  const adviceIdx = withTrunc.indexOf('Core finding.')
  const blockIdx = withTrunc.indexOf('[Advisor requested read-only evidence — optional;')
  const truncIdx = withTrunc.indexOf('(advice was cut off at the output limit')
  assert.ok(adviceIdx >= 0 && blockIdx > adviceIdx && truncIdx > blockIdx, '追问区块应位于正文后、截断尾注前')
  assert.ok(withTrunc.includes('1. src/a.js — why: need callers — check: rg a src/'))
  assert.ok(withTrunc.includes('2. src/b.js'))
  assert.ok(!withTrunc.includes('2. src/b.js —'))
})

test('advisorCardView：正文+追问与纯追问无正文均正确展示，单条 <= 120 字符且总字节 <= 8 KiB', () => {
  // 场景 1：正文 + 追问
  const mixedView = advisorCardView({ phase: 'solve' }, {
    status: 'ok',
    verdict: 'issues_found',
    advice: '[blocker] Missing check.',
    evidenceRequests: [
      { target: 'src/auth.js', why: 'confirm guard', check: 'read src/auth.js' },
      { target: 'config.json' },
    ],
    route: 'p/m',
    durationMs: 1500,
  })
  const mixedTexts = mixedView.children.filter(c => c.type === 'text').map(c => c.text)
  assert.ok(mixedTexts.some(t => t.includes('[blocker] Missing check.')))
  const evNode1 = mixedView.children.find(c => c.type === 'text' && c.text.includes('顾问建议补充只读证据（2 项）'))
  assert.ok(evNode1)
  assert.equal(evNode1.tone, 'muted')
  assert.ok(evNode1.text.includes('• src/auth.js（检查：read src/auth.js）'))
  assert.ok(evNode1.text.includes('• config.json'))
  assert.ok(!evNode1.text.includes('• config.json（检查：'))

  // 场景 2：纯追问无正文，不显示「顾问没有留下正文。」或「未提出问题。」或「具体原因未记录」
  const pureView = advisorCardView({ phase: 'solve' }, {
    status: 'ok',
    verdict: 'insufficient_evidence',
    advice: '',
    evidenceRequests: [
      { target: 'logs/app.log', why: 'need trace', check: 'tail -n 30 logs/app.log' },
    ],
    route: 'p/m',
    durationMs: 800,
  })
  const pureFlat = pureView.children.filter(c => c.type === 'text').map(c => c.text).join('\n')
  assert.ok(!pureFlat.includes('顾问没有留下正文'))
  assert.ok(!pureFlat.includes('未提出问题'))
  assert.ok(!pureFlat.includes('具体原因未记录'))
  assert.ok(pureFlat.includes('顾问建议补充只读证据（1 项）：'))
  assert.ok(pureFlat.includes('• logs/app.log（检查：tail -n 30 logs/app.log）'))

  // 场景 3：极端超长中文正文 + 3 条超长中文追问，单条 <= 120 字符且 toolCard 总字节 <= 8 KiB
  const heavyValue = {
    status: 'ok',
    verdict: 'issues_found',
    advice: '重要建议正文'.repeat(400),
    evidenceRequests: [
      { target: '目标文件甲'.repeat(40), why: '原因甲', check: '只读检查命令甲'.repeat(40) },
      { target: '目标文件乙'.repeat(40), why: '原因乙', check: '只读检查命令乙'.repeat(40) },
      { target: '目标文件丙'.repeat(40), why: '原因丙', check: '只读检查命令丙'.repeat(40) },
    ],
    route: 'p/m',
    durationMs: 2500,
    usage: { inputTokens: 1000, outputTokens: 200, totalTokens: 1200 },
  }
  const heavyCard = toolCard(advisorCardView)({ phase: 'solve' }, heavyValue)
  assert.ok(heavyCard[VIEW_KEY], '超长卡片仍须通过 toolCard 8 KiB 预算校验')
  assert.ok(jsonBytes(heavyCard) <= CARD_MAX_BYTES, `卡片字节 ${jsonBytes(heavyCard)} 超过 ${CARD_MAX_BYTES}`)
  const heavyEvNode = heavyCard[VIEW_KEY].children.find(c => c.type === 'text' && c.text.includes('顾问建议补充只读证据（3 项）'))
  assert.ok(heavyEvNode)
  const itemLines = heavyEvNode.text.split('\n').slice(1)
  assert.equal(itemLines.length, 3)
  for (const line of itemLines) {
    assert.ok(line.length <= 120, `单条追问长度 ${line.length} 超过 120 字符: ${line}`)
  }
})

// ── 5. 隐私断言：decisions.jsonl 与 route-diag.log 绝不落追问正文 ───────────

test('隐私断言：decisions.jsonl 与 route-diag.log 绝不出现追问原文，诊断日志仅记录纯整数 evidenceRequestCount', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'consult-advisor-c2-privacy-'))
  const decisionsFile = join(dir, 'decisions.jsonl')
  const diagFile = join(dir, 'route-diag.log')
  const prevDiag = process.env.CONSULT_ADVISOR_DIAG
  const prevDiagFile = process.env.CONSULT_ADVISOR_DIAG_FILE
  process.env.CONSULT_ADVISOR_DIAG = '1'
  process.env.CONSULT_ADVISOR_DIAG_FILE = diagFile

  const SENTINEL_TARGET_1 = 'SECRET_TARGET_FILE_C2_ALPHA.txt'
  const SENTINEL_WHY_1 = 'SECRET_WHY_MARKER_C2_ALPHA'
  const SENTINEL_CHECK_1 = 'SECRET_CHECK_CMD_C2_ALPHA'
  const SENTINEL_TARGET_2 = 'SECRET_TARGET_FILE_C2_BETA.log'
  const SENTINEL_WHY_2 = 'SECRET_WHY_MARKER_C2_BETA'
  const SENTINEL_CHECK_2 = 'SECRET_CHECK_CMD_C2_BETA'

  const advisorOutput = [
    '[blocker] Guard condition is incomplete.',
    `[NEED_EVIDENCE] ${SENTINEL_TARGET_1} | why=${SENTINEL_WHY_1} | check=${SENTINEL_CHECK_1}`,
    `[NEED_EVIDENCE] ${SENTINEL_TARGET_2} | why=${SENTINEL_WHY_2} | check=${SENTINEL_CHECK_2}`,
  ].join('\n')

  try {
    // 1) tool 通道
    const toolCfg = {
      ...normalizeConfig({
        enabled: true,
        pilotPreset: 'pilot',
        provider: 'llm-deepseek',
        model: 'deepseek-v4',
        strategy: 'breakthrough',
        confirmBeforeSend: false,
        decisionLogEnabled: true,
      }).config,
      decisionLogPath: decisionsFile,
    }
    const toolInsights = createInsights({
      readConfig: () => toolCfg,
    })
    const toolHarness = makeToolHarness({
      configPatch: { strategy: 'breakthrough', decisionLogEnabled: true },
      advisorOutput,
      insights: toolInsights,
    })
    const toolRes = await toolHarness.tool.execute({ phase: 'solve', focus: '核对边界条件' }, toolHarness.exec)
    assert.equal(toolRes.status, 'ok')
    assert.equal(toolRes.evidenceRequests?.length, 2)

    // 2) /advisor ask 通道
    const askCfg = {
      ...normalizeConfig({
        enabled: false,
        provider: '',
        model: '',
        confirmBeforeSend: false,
        decisionLogEnabled: true,
      }).config,
      decisionLogPath: decisionsFile,
    }
    const askInsights = createInsights({
      readConfig: () => askCfg,
    })
    const askHarness = makeAskHarness({
      configPatch: { decisionLogEnabled: true },
      advisorOutput,
      insights: askInsights,
    })
    const askRes = await askHarness.askOnce({
      agent: askHarness.agent,
      provider: 'openai',
      model: 'o3-pro',
      focus: '核对边界条件',
    })
    assert.equal(askRes.kind, 'success')

    // 3) 无追问对照：usage 不应附带 evidenceRequestCount
    const plainHarness = makeToolHarness({
      configPatch: { strategy: 'breakthrough', decisionLogEnabled: true },
      advisorOutput: '[blocker] Plain finding without evidence requests.',
      insights: toolInsights,
    })
    const plainRes = await plainHarness.tool.execute({ phase: 'solve', focus: '对照无追问' }, plainHarness.exec)
    assert.equal(plainRes.status, 'ok')
    assert.equal(plainRes.evidenceRequests, undefined)

    const decisionsText = readFileSync(decisionsFile, 'utf8')
    const diagText = readFileSync(diagFile, 'utf8')
    const decisionLines = decisionsText.trim().split('\n').filter(Boolean)
    assert.ok(decisionLines.length >= 3, '应已实际落盘 decision 记录')

    for (const sentinel of [
      SENTINEL_TARGET_1, SENTINEL_WHY_1, SENTINEL_CHECK_1,
      SENTINEL_TARGET_2, SENTINEL_WHY_2, SENTINEL_CHECK_2,
    ]) {
      assert.ok(!decisionsText.includes(sentinel), `decisions.jsonl 不得包含追问原文: ${sentinel}`)
      assert.ok(!diagText.includes(sentinel), `route-diag.log 不得包含追问原文: ${sentinel}`)
    }

    const usageLines = diagText
      .trim()
      .split('\n')
      .filter(line => line.includes(' usage '))
      .map(line => JSON.parse(line.slice(line.indexOf('{'))))
    assert.equal(usageLines.length, 3, '应记录 tool、ask 与无追问对照三条 usage 诊断日志')
    assert.strictEqual(usageLines[0].evidenceRequestCount, 2, 'tool usage 仅记录纯整数 evidenceRequestCount')
    assert.strictEqual(usageLines[1].evidenceRequestCount, 2, 'ask usage 仅记录纯整数 evidenceRequestCount')
    assert.equal('evidenceRequestCount' in usageLines[2], false, '无追问时 usage 不应附带 evidenceRequestCount')
  } finally {
    if (prevDiag === undefined) delete process.env.CONSULT_ADVISOR_DIAG
    else process.env.CONSULT_ADVISOR_DIAG = prevDiag
    if (prevDiagFile === undefined) delete process.env.CONSULT_ADVISOR_DIAG_FILE
    else process.env.CONSULT_ADVISOR_DIAG_FILE = prevDiagFile
    rmSync(dir, { recursive: true, force: true })
  }
})
