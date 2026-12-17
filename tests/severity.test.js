/**
 * 严重度门限（竞品清单 #9）的离线验证。
 *
 * 这里锁住三件事：
 * 1. **只有 blocker / concern 触发打回**，低严重度 findings 静默丢弃；
 * 2. **降级方向是保守的**：顾问没按格式输出（老模型 / 截断 / 畸形）时整段打回，
 *    不因为解析失败而静默（静默是上游机制，不是插件替顾问做的判断）；
 * 3. **日志只落元数据**：严重度计数与固定枚举进盘，正文一个字都不进。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createDecisionLog, normalizeSeverityMeta } from '../src/decision-log.js'
import { createFinalReviewHook } from '../src/final-review.js'
import { createInsights } from '../src/insights.js'
import { buildAdvisorPolicy, REVIEW_SEVERITY_INSTRUCTION } from '../src/policy.js'
import {
  assessReview,
  gateReviewFindings,
  parseReviewFindings,
  parseReviewOutcome,
  SEVERITY_GATE_TIERS,
  SEVERITY_TIERS,
} from '../src/review.js'
import { createRuntime } from '../src/runtime.js'
import { SEVERITY_CORPUS } from './fixtures/severity-corpus.mjs'

const REPORT_SCRIPT = fileURLToPath(new URL('../scripts/report.mjs', import.meta.url))

/**
 * 造一个假的宿主 ctx：顾问请求走 llm.prepareCall/stream。
 * @param {string} reply 顾问回复正文。
 * @returns {object} 假 ctx。
 */
function makeCtx(reply) {
  const calls = []
  const ctx = {
    calls,
    get: () => undefined,
    llm: {
      async prepareCall(config) {
        calls.push({ config })
        return {
          config: {},
          stream(request) {
            calls.push({ request })
            return (async function* () {
              yield { type: 'text-delta', index: 0, text: reply }
              yield { type: 'finish', reason: { kind: 'stop' } }
            })()
          },
        }
      },
    },
    logger: { info() {}, warn() {}, error() {} },
  }
  return ctx
}

/**
 * 造一个假的 agent：记录 inject/steer。
 * @param {object} session 会话对象。
 * @returns {object} 假 agent。
 */
function makeAgent(session) {
  const steered = []
  const injected = []
  return {
    steered,
    injected,
    session,
    model: { current: () => ({ provider: 'antigravity', model: 'gemini-4-neon' }) },
    steer(message) { steered.push(message) },
    inject(message) { injected.push(message) },
  }
}

const CONFIG = {
  enabled: true,
  provider: 'custom-gpt',
  model: 'gpt-6.2-sol',
  pilotPreset: '',
  strategy: 'breakthrough',
  finalReview: true,
  finalReviewTimeoutMs: 60000,
  finalReviewMaxPerTurn: 2,
  routeContract: 'allow-unverified',
  routeTransport: '',
  routeSandbox: false,
  reasoningEffort: '',
  maxOutputTokens: 2048,
  maxConversationBytes: 120000,
  reviewProfile: 'general',
  confirmBeforeSend: false,
  requireOwnerSource: true,
  maxConcurrentPerProfile: 2,
  contextMode: 'full',
  contextModeExplicit: false,
  decisionLogEnabled: true,
}

const userMessage = text => ({
  type: 'user/message',
  data: { source: { kind: 'user' }, content: [{ type: 'text', text }] },
})

const toolCall = name => ({ type: 'tool/call', data: { name, callId: `c-${name}` } })

/**
 * 跑一次收尾审阅，返回注入的消息与决策日志记录。
 * @param {string} reply 顾问回复。
 * @returns {Promise<{injected: object[], records: object[], sent: string}>} 结果。
 */
async function runFinalReview(reply) {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-severity-'))
  const file = join(dir, 'decisions.jsonl')
  try {
    const ctx = makeCtx(reply)
    const insights = createInsights({
      readConfig: () => ({ ...CONFIG, decisionLogPath: file }),
      now: () => 1_700_000_000_000,
      sessionUsage: () => ({ totalCalls: 0, totalTokens: 0 }),
    })
    const runtime = createRuntime({ insights })
    const session = { id: 's-severity', header: { delegationDepth: 0, isSeeded: false } }
    const agent = makeAgent(session)
    runtime.recordSessionEvent(session, userMessage('Fix the parser'), 100)
    runtime.recordSessionEvent(session, toolCall('write'), 100)
    runtime.recordSessionEvent(session, {
      type: 'assistant/message',
      data: { message: { content: [{ type: 'text', text: 'Done.' }] } },
    }, 100)

    const hook = createFinalReviewHook({
      ctx,
      readConfig: () => ({ ...CONFIG, decisionLogPath: file }),
      routeOf: () => ({ enabled: true, provider: 'custom-gpt', model: 'gpt-6.2-sol' }),
      runtime,
    })
    await hook({ agent, turn: 1, signal: new AbortController().signal })
    const records = createDecisionLog({ path: file }).readAll()
    const sent = ctx.calls.length >= 2 ? ctx.calls[1].request.messages[0].content[0].text : ''
    return { injected: agent.injected, steered: agent.steered, records, sent }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// --- 解析与门限 -----------------------------------------------------------

test('严重度分档：三档 + 默认档，门限只含 blocker / concern', () => {
  assert.deepEqual([...SEVERITY_TIERS], ['blocker', 'concern', 'nit'])
  assert.deepEqual([...SEVERITY_GATE_TIERS], ['blocker', 'concern'])
})

test('语料：只有 blocker / concern 触发打回，低严重度静默丢弃', () => {
  for (const fixture of SEVERITY_CORPUS) {
    const parsed = parseReviewFindings(fixture.text)
    if (fixture.expect === 'invalid') {
      assert.equal(parsed.ok, false, fixture.id)
      assert.equal(gateReviewFindings(parsed).inject, false, fixture.id)
      continue
    }
    const gate = gateReviewFindings(parsed)
    const expected = fixture.expect === 'silent' || fixture.expect === 'drop' ? false : true
    assert.equal(gate.inject, expected, `${fixture.id}：${fixture.label}`)
    if (fixture.expect === 'drop') {
      assert.equal(gate.advice, '', `${fixture.id}：低严重度不应留下任何注入文本`)
      assert.equal(gate.gate, 'severity')
      assert.ok(gate.dropped > 0, `${fixture.id}：应记下被丢弃的条数`)
    }
    if (fixture.expect === 'silent') {
      assert.equal(gate.gate, 'silent')
      assert.equal(gate.dropped, 0)
    }
    if (fixture.expect === 'fallback') {
      assert.equal(gate.gate, 'fallback', `${fixture.id}：未按格式输出应保守回落`)
      assert.equal(gate.inject, true, `${fixture.id}：降级时仍要打回（保守）`)
    }
  }
})

test('门限：blocker + nit 时只注入 blocker 的原文，nit 整段消失', () => {
  const parsed = parseReviewFindings(
    '[blocker] The reply says the test passed, but no test output is visible.\n[nit] The section title could be shorter.',
  )
  const gate = gateReviewFindings(parsed)
  assert.equal(gate.inject, true)
  assert.equal(gate.gate, 'severity')
  assert.ok(gate.advice.includes('no test output is visible'))
  assert.ok(!gate.advice.includes('section title'), '低严重度段落不得出现在注入文本里')
  assert.equal(gate.counts.blocker, 1)
  assert.equal(gate.counts.nit, 1)
  assert.equal(gate.dropped, 1)
})

test('门限：nit-only 的 findings 完全不打扰主模型（连「已省略 N 条」都不附）', () => {
  const parsed = parseReviewFindings('[nit] Consider renaming `trim` to `clip`.')
  const gate = gateReviewFindings(parsed)
  assert.equal(gate.inject, false)
  assert.equal(gate.advice, '')
  assert.equal(gate.dropped, 1)
  assert.ok(!gate.advice.includes('nit'), '不得把低严重度内容附在注入文本里')
})

test('采纳：阻断项优先，同级原序，完全重复的行只交付一次；输出中断保留原文', () => {
  const a = '[concern] Check whether approval is required.'
  const b = '[critical] The log says pending, not completed. Correct the status.'
  const c = '[blocker] The requested record is missing. Supply it.'
  const d = '[major] Check whether approval is recorded.'
  const parsed = parseReviewFindings([a, b, d, b, c, '[nit] Shorten title.'].join('\n'))
  const { gate } = assessReview({}, {}, parsed)
  assert.deepEqual(gate.advice.split('\n'), [b, c, a, d])
  assert.deepEqual(gate.counts, { blocker: 3, concern: 2, nit: 1, unknown: 0 })
  assert.equal(gate.dropped, 1, '严重度过滤计数不含合并的重复行')
  const partial = assessReview({}, { incompleteOutput: true, outputIncompleteReason: 'no_terminal_state' }, parsed)
  assert.ok(partial.gate.advice.endsWith(parsed.text))
})

test('采纳：输入残缺仍过滤轻微建议，保留可核实的交付和事实纠错', () => {
  const format = '[blocker] The requested case-manager progress note is missing; the draft only gives a vaccination table.'
  const source = '[concern] Check the tablet order #W1603792 (760 Elm Avenue) before asking for an address.'
  const nit = '[minor] Rename the heading.'
  const parsed = parseReviewFindings([format, nit, source].join('\n'))
  const { gate, outcome, verdict } = assessReview({ payloadTruncated: true }, {}, parsed)
  assert.equal(outcome, 'partial')
  assert.equal(verdict, 'partial')
  assert.equal(gate.gate, 'partial')
  assert.equal(gate.inject, true)
  assert.match(gate.advice, /^\[Partial review: input_truncated\. No clearance/)
  assert.deepEqual(gate.advice.split('\n').slice(1), [format, source])
  assert.equal(gate.counts.nit, 1)
  assert.equal(gate.dropped, 1)
})

test('采纳：只有确认输出中断才保留可能未写完的轻微建议', () => {
  const parsed = parseReviewFindings('[nit] Rename the heading.')
  for (const [response, interrupted] of [
    [{ synthesisInputCondensed: true }, false],
    [{ batchIncompleteReasons: ['input_truncated'] }, false],
    [{ batchIncompleteReasons: ['stream_failed'] }, true],
    [{ incompleteOutput: true, outputIncompleteReason: 'no_terminal_state' }, true],
    [{ truncated: true, truncationReason: 'collection_limit' }, true],
  ]) {
    const { gate } = assessReview({ payloadTruncated: true }, response, parsed)
    assert.equal(gate.noticeOnly, !interrupted, JSON.stringify(response))
    assert.equal(gate.advice.includes(parsed.text), interrupted)
    assert.equal(gate.dropped, interrupted ? 0 : 1)
  }
})

test('降级：没按格式输出 → 整段按今天的口径打回（不静默）', () => {
  const prose = 'The sign handling in src/a.js is wrong: it negates twice.'
  const gate = gateReviewFindings(parseReviewFindings(prose))
  assert.equal(gate.gate, 'fallback')
  assert.equal(gate.inject, true)
  assert.equal(gate.advice, prose)
  assert.equal(gate.counts.unknown, 1)
  assert.equal(gate.dropped, 0)
})

test('降级：被截断的输出按未结构化处理（截断可能切掉后面的 blocker）', () => {
  const gate = gateReviewFindings(parseReviewFindings(`[blocker] ${'x'.repeat(20000)}`))
  assert.equal(gate.gate, 'fallback')
  assert.equal(gate.inject, true)
})

test('解析：标记大小写、编号、列表符号、加粗、别名都能识别', () => {
  const cases = [
    ['[BLOCKER] a', 'blocker'],
    ['1. [blocker] a', 'blocker'],
    ['- [concern] a', 'concern'],
    ['**[concern]** a', 'concern'],
    ['[major] a', 'concern'],
    ['[minor] a', 'nit'],
  ]
  for (const [text, severity] of cases) {
    const parsed = parseReviewFindings(text)
    assert.equal(parsed.structured, true, text)
    assert.equal(parsed.findings[0].severity, severity, text)
  }
})

test('解析：任何一行不是标记行 → 整段判未结构化（不做部分解析）', () => {
  const parsed = parseReviewFindings('[concern] first line\nsecond line without a marker')
  assert.equal(parsed.structured, false)
  assert.equal(parsed.findings.length, 1)
  assert.equal(parsed.findings[0].severity, 'unknown')
})

test('向后兼容：parseReviewOutcome 的返回结构与旧版逐字一致', () => {
  assert.deepEqual(parseReviewOutcome('NO_CONCERNS'), { ok: true, outcome: 'no_concerns', text: '', truncated: false })
  const advice = parseReviewOutcome('Check the sign handling in src/a.js')
  assert.equal(advice.ok, true)
  assert.equal(advice.outcome, 'advice')
  assert.equal(advice.text, 'Check the sign handling in src/a.js')
  assert.equal(parseReviewOutcome('').ok, false)
  assert.deepEqual(Object.keys(parseReviewOutcome('NO_CONCERNS')).sort(), ['ok', 'outcome', 'text', 'truncated'])
})

test('提示词：格式段不进 system prompt，system prompt 与阶段说明逐字不变', () => {
  const policy = buildAdvisorPolicy('general', 'silent-review')
  assert.ok(!policy.includes('[blocker]'), 'system prompt 里不得出现格式要求（会击穿前缀缓存）')
  assert.ok(!policy.includes(REVIEW_SEVERITY_INSTRUCTION))
  assert.ok(policy.includes('Reply with exactly NO_CONCERNS and nothing else'), '静默机制仍是上游那套')
})

// --- 收尾审阅集成 ----------------------------------------------------------

test('收尾审阅：nit-only 的 findings 不打扰主模型，并记为 gated', async () => {
  const { injected, records } = await runFinalReview('[nit] Consider renaming `trim` to `clip`.')
  assert.equal(injected.length, 0, '低严重度不应触发打回')
  assert.equal(records.length, 1)
  assert.equal(records[0].outcome, 'gated')
  assert.equal(records[0].verdict, 'advice', '顾问自己的结局仍是 advice（门限不美化它）')
  assert.equal(records[0].severity.nit, 1)
  assert.equal(records[0].severity.dropped, 1)
  assert.equal(records[0].severity.injected, false)
  assert.equal(records[0].adviceHash, '', '没交付就没有建议哈希')
})

test('收尾审阅：blocker + nit 时只把 blocker 交回主模型', async () => {
  const { injected, records } = await runFinalReview(
    '[blocker] The reply says the migration ran, but no migration tool call is visible.\n[nit] The title could be shorter.',
  )
  assert.equal(injected.length, 1)
  const text = injected[0].content[0].text
  assert.ok(text.includes('no migration tool call is visible'))
  assert.ok(!text.includes('title could be shorter'), '低严重度段落不得进入注入文本')
  assert.equal(records[0].outcome, 'advice')
  assert.equal(records[0].severity.blocker, 1)
  assert.equal(records[0].severity.nit, 1)
  assert.equal(records[0].severity.dropped, 1)
  assert.equal(records[0].severity.injected, true)
})

test('收尾审阅：未按格式输出时保守整段打回（行为与改造前一致）', async () => {
  const prose = 'The sign handling in src/a.js is wrong: it negates twice.'
  const { injected, records } = await runFinalReview(prose)
  assert.equal(injected.length, 1)
  assert.ok(injected[0].content[0].text.includes('negates twice'))
  assert.equal(records[0].outcome, 'advice')
  assert.equal(records[0].severity.gate, 'fallback')
  assert.equal(records[0].severity.unknown, 1)
})

test('收尾审阅：NO_CONCERNS 仍然静默（门限不替代上游机制）', async () => {
  const { injected, records } = await runFinalReview('NO_CONCERNS')
  assert.equal(injected.length, 0)
  assert.equal(records[0].outcome, 'no_concerns')
  assert.equal(records[0].severity.gate, 'silent')
})

test('收尾审阅：格式段只出现在 user 消息末尾，system prompt 不变', async () => {
  const { sent } = await runFinalReview('NO_CONCERNS')
  assert.ok(sent.includes(REVIEW_SEVERITY_INSTRUCTION))
  assert.ok(sent.indexOf(REVIEW_SEVERITY_INSTRUCTION) > sent.indexOf('### User'), '格式段必须在转录之后')
})

// --- 日志与报告 ------------------------------------------------------------

test('决策日志：严重度元数据走白名单，正文一个字都不进盘', () => {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-severity-log-'))
  try {
    const file = join(dir, 'decisions.jsonl')
    const log = createDecisionLog({ path: file, now: () => 1 })
    log.append({
      kind: 'decision',
      id: 'd-1',
      status: 'ok',
      outcome: 'gated',
      severity: {
        blocker: 0,
        concern: 0,
        nit: 2,
        unknown: 0,
        dropped: 2,
        gate: 'severity',
        injected: false,
        // 故意塞进来的正文与野字段：必须被白名单挡掉。
        body: '用户路径是 C:\\Users\\Alice\\secret',
        text: 'secret text',
      },
    })
    const raw = readFileSync(file, 'utf8')
    assert.ok(!raw.includes('secret'), '正文绝不落盘')
    assert.ok(!raw.includes('body'))
    assert.ok(!raw.includes('text'))
    const record = log.readAll()[0]
    assert.equal(record.severity.nit, 2)
    assert.equal(record.severity.dropped, 2)
    assert.equal(record.severity.gate, 'severity')
    assert.equal(record.severity.injected, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('决策日志：严重度元数据规整只认计数与固定枚举', () => {
  const meta = normalizeSeverityMeta({ blocker: 1.7, concern: -3, nit: 'x', dropped: 2.9, gate: 'evil', injected: 'yes', extra: 'drop me' })
  assert.equal(meta.blocker, 1)
  assert.equal(meta.concern, 0)
  assert.equal(meta.nit, 0)
  assert.equal(meta.dropped, 2)
  assert.equal(meta.gate, 'none')
  assert.equal(meta.injected, false)
  assert.ok(!('extra' in meta))
})

test('报告：输出严重度分布、gate 路径分布与「因低严重度被丢弃的条数」', () => {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-severity-report-'))
  try {
    const file = join(dir, 'decisions.jsonl')
    const log = createDecisionLog({ path: file, now: () => 1 })
    log.append({
      kind: 'decision', id: 'd-1', channel: 'finalReview', status: 'ok', outcome: 'advice',
      severity: { blocker: 1, concern: 0, nit: 1, unknown: 0, dropped: 1, gate: 'severity', injected: true },
    })
    log.append({
      kind: 'decision', id: 'd-2', channel: 'finalReview', status: 'ok', outcome: 'gated',
      severity: { blocker: 0, concern: 0, nit: 2, unknown: 0, dropped: 2, gate: 'severity', injected: false },
    })
    log.append({
      kind: 'decision', id: 'd-3', channel: 'finalReview', status: 'ok', outcome: 'no_concerns',
      severity: { blocker: 0, concern: 0, nit: 0, unknown: 0, dropped: 0, gate: 'silent', injected: false },
    })
    log.append({
      kind: 'decision', id: 'd-4', channel: 'finalReview', status: 'ok', outcome: 'advice',
      severity: { blocker: 0, concern: 0, nit: 0, unknown: 1, dropped: 0, gate: 'fallback', injected: true },
    })
    const stdout = execFileSync(process.execPath, [REPORT_SCRIPT, '--log', file, '--json'], { encoding: 'utf8' })
    const data = JSON.parse(stdout)
    assert.equal(data.succeeded, 4)
    assert.equal(data.noConcerns, 1)
    assert.equal(data.gated, 1)
    assert.equal(data.delivered, 2, '只有真正交回主模型的两次算送达')
    assert.equal(data.severity.blocker, 1)
    assert.equal(data.severity.nit, 3)
    assert.equal(data.severity.unknown, 1)
    assert.equal(data.severity.droppedLow, 3, '因低严重度被丢弃的条数')
    assert.equal(data.severity.findings, 5)
    assert.deepEqual(data.severity.gates, { severity: 2, fallback: 1, silent: 1, invalid: 0, partial: 0, none: 0 })
    assert.equal(data.severity.fallbackRate, 0.25)
    assert.ok(data.rawAdviceRate >= 0 && data.rawAdviceRate <= 1)
    assert.ok(data.deliveryRate <= data.rawAdviceRate, '有效打回率不得高于原始 advice 率')
    const markdown = execFileSync(process.execPath, [REPORT_SCRIPT, '--log', file], { encoding: 'utf8' })
    assert.ok(markdown.includes('severity=2, fallback=1, silent=1, invalid=0'))
    assert.ok(markdown.includes('fallback 占比 25.0%'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('报告：日志带 strategy 字段时按模式聚合输出 strategies 与分模式表格', () => {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-strategy-report-'))
  try {
    const file = join(dir, 'decisions.jsonl')
    const log = createDecisionLog({ path: file, now: () => 1 })
    log.append({ kind: 'decision', id: 'd-1', channel: 'tool', strategy: 'breakthrough', status: 'ok', outcome: 'advice', tokens: 1200, durationMs: 3000 })
    log.append({ kind: 'decision', id: 'd-2', channel: 'proactive', strategy: 'proactive', status: 'ok', outcome: 'gated', tokens: 800, durationMs: 2000 })
    log.append({ kind: 'decision', id: 'd-3', channel: 'finalReview', strategy: 'minimax', status: 'ok', outcome: 'no_concerns', tokens: 600, durationMs: 1500 })
    const stdout = execFileSync(process.execPath, [REPORT_SCRIPT, '--log', file, '--json'], { encoding: 'utf8' })
    const data = JSON.parse(stdout)
    assert.equal(data.strategies.breakthrough.advice, 1)
    assert.equal(data.strategies.proactive.gated, 1)
    assert.equal(data.strategies.minimax.noConcerns, 1)
    const markdown = execFileSync(process.execPath, [REPORT_SCRIPT, '--log', file], { encoding: 'utf8' })
    assert.ok(markdown.includes('## 分模式'))
    assert.ok(markdown.includes('| breakthrough |'))
    assert.ok(markdown.includes('| proactive |'))
    assert.ok(markdown.includes('| minimax |'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('报告：用户显式忽略算作未采纳，冲突条数单独统计（推断结论不丢）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-report-ignore-'))
  try {
    const file = join(dir, 'decisions.jsonl')
    const log = createDecisionLog({ path: file, now: () => 1 })
    // d-1：用户点了忽略（用户明说没采纳），但推断也说主模型写了东西 → 矛盾。
    log.append({ kind: 'decision', id: 'd-1', channel: 'finalReview', status: 'ok', outcome: 'advice' })
    log.append({ kind: 'response', id: 'd-1', response: 'write' })
    log.append({ kind: 'ignore', id: 'i-1', decisionId: 'd-1', sessionId: 's1', response: 'none' })
    // d-2：用户点了忽略，但推断也说主模型改写了回复（矛盾）。
    log.append({ kind: 'decision', id: 'd-2', channel: 'finalReview', status: 'ok', outcome: 'advice' })
    log.append({ kind: 'response', id: 'd-2', response: 'rewrite' })
    log.append({ kind: 'ignore', id: 'i-2', decisionId: 'd-2', sessionId: 's1', response: 'none' })
    // d-3：正常采纳（不受影响）。
    log.append({ kind: 'decision', id: 'd-3', channel: 'finalReview', status: 'ok', outcome: 'advice' })
    log.append({ kind: 'response', id: 'd-3', response: 'rewrite' })

    const stdout = execFileSync(process.execPath, [REPORT_SCRIPT, '--log', file, '--json'], { encoding: 'utf8' })
    const data = JSON.parse(stdout)
    assert.equal(data.adoption.total, 3)
    assert.equal(data.adoption.userIgnored, 2, '两条被用户显式忽略')
    assert.equal(data.adoption.adopted, 0, '旧写入和后续回复均不算明确采纳')
    assert.equal(data.adoption.ignoredButInferredAdopted, 2, '保留旧口径冲突的对照数')
    assert.equal(data.adoption.breakdown.ignored, 2)
    assert.equal(data.adoption.breakdown.reply_only, 1)
    assert.equal(data.adoption.rate, 0)
    const markdown = execFileSync(process.execPath, [REPORT_SCRIPT, '--log', file], { encoding: 'utf8' })
    assert.ok(markdown.includes('用户显式忽略 | 2'))
    assert.ok(markdown.includes('忽略与推断冲突 | 2'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('报告：未传 --log 时默认读取 DSH_HOME 下的 decisions.jsonl', () => {  const dir = mkdtempSync(join(tmpdir(), 'advisor-report-default-home-'))
  try {
    const file = join(dir, 'consult-advisor', 'decisions.jsonl')
    const log = createDecisionLog({ path: file, now: () => 1 })
    log.append({
      kind: 'decision', id: 'd-default', channel: 'finalReview', status: 'ok', outcome: 'no_concerns',
      severity: { blocker: 0, concern: 0, nit: 0, unknown: 0, dropped: 0, gate: 'silent', injected: false },
    })
    const stdout = execFileSync(process.execPath, [REPORT_SCRIPT, '--json'], {
      encoding: 'utf8',
      env: { ...process.env, DSH_HOME: dir },
    })
    const data = JSON.parse(stdout)
    assert.equal(data.succeeded, 1)
    assert.equal(data.noConcerns, 1)
    assert.equal(data.severity.gates.silent, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('打回率前后对比：门限只减少低严重度带来的打扰，其余口径不变', () => {
  const valid = SEVERITY_CORPUS.filter(fixture => fixture.expect !== 'invalid')
  const before = valid.filter(fixture => parseReviewOutcome(fixture.text).outcome === 'advice')
  const after = valid.filter(fixture => gateReviewFindings(parseReviewFindings(fixture.text)).inject)
  const dropped = valid.filter(fixture => fixture.expect === 'drop')
  assert.equal(before.length - after.length, dropped.length, '减少的打回次数应恰好等于被丢弃的低严重度条数')
  // 降级档（未按格式输出）在前后口径下都必须打回。
  for (const fixture of valid.filter(f => f.expect === 'fallback')) {
    assert.equal(parseReviewOutcome(fixture.text).outcome, 'advice')
    assert.equal(gateReviewFindings(parseReviewFindings(fixture.text)).inject, true)
  }
  console.log(
    `[severity-gate] 语料 ${valid.length} 条：打回率 before ${before.length}/${valid.length}`
    + ` → after ${after.length}/${valid.length}（少 ${dropped.length} 次打扰）`,
  )
})

test('报告：audit 审阅行上的用户显式忽略单列于 audit.ignored，不污染 advice 采纳对象（JSON 与 Markdown 同口径）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'advisor-report-audit-ignore-'))
  try {
    const file = join(dir, 'decisions.jsonl')
    const log = createDecisionLog({ path: file, now: () => 1 })
    log.append({
      kind: 'decision', id: 'd-aud-1', channel: 'audit', status: 'ok', outcome: 'audit', tokens: 1200, durationMs: 5000,
    })
    log.append({ kind: 'ignore', id: 'i-aud-1', decisionId: 'd-aud-1', sessionId: 's1', response: 'none' })
    const stdout = execFileSync(process.execPath, [REPORT_SCRIPT, '--log', file, '--json'], { encoding: 'utf8' })
    const data = JSON.parse(stdout)
    assert.equal(data.adoption.total, 0, 'audit 决策不进入 advice 采纳分母')
    assert.equal(data.adoption.userIgnored, 0, 'adoption.userIgnored 与采纳分母同口径，不混入 audit 忽略')
    assert.equal(data.audit.ignored, 1, 'audit 汇总必须单列用户显式忽略数')
    assert.equal(data.userIgnoredTotal, 1, '全通道总忽略数单独统计')
    assert.equal(data.adoption.breakdown.ignored, 0, '忽略明细不含 audit 行，JSON 与 Markdown 完全一致')
    const markdown = execFileSync(process.execPath, [REPORT_SCRIPT, '--log', file], { encoding: 'utf8' })
    assert.ok(markdown.includes('用户显式忽略 | 0'))
    assert.ok(markdown.includes('用户显式忽略 1'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
