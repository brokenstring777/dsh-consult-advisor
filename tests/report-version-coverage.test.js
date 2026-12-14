/**
 * 报告的数据归属与覆盖分列（CA-02）。
 *
 * 两件事必须成立：
 *   1. 每条决策记录带写入方的插件版本；旧记录（无该字段）归 `unknown`，
 *      绝不并进当前版本——否则跨版本对照从一开始就是错的。
 *   2. 覆盖/截断/宿主修剪各自分列，必要证据缺失率只用「分母已知且大于零、
 *      计数齐全」的样本做分母；空通道是零样本而不是零故障率。
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createDecisionLog, sanitizeLogEntry } from '../src/decision-log.js'
import { PLUGIN_VERSION_RE, pluginVersion } from '../src/plugin-version.js'
import { renderMarkdown, summarize } from '../scripts/report.mjs'

const tempDir = () => mkdtempSync(join(tmpdir(), 'advisor-report-ca02-'))

/** 造一条最小 decision 记录（默认带版本，便于按版本归组）。 */
function decision(overrides = {}) {
  return { kind: 'decision', id: overrides.id ?? 'd-1', channel: 'tool', status: 'ok', outcome: 'advice', ...overrides }
}

test('插件版本：取自本包 package.json 且形状合法', () => {
  const version = pluginVersion()
  assert.match(version, PLUGIN_VERSION_RE)
  assert.notEqual(version, 'unknown')
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(version, pkg.version, '版本必须与发行包一致，不能写死常量')
})

test('决策日志：写入侧自动补插件版本，显式合法值优先，非法值被白名单挡掉', () => {
  const dir = tempDir()
  try {
    const log = createDecisionLog({ path: join(dir, 'decisions.jsonl'), now: () => 1_700_000_000_000 })
    log.append(decision({ id: 'auto' }))
    log.append(decision({ id: 'explicit', pluginVersion: '0.12.0-rc.5' }))
    log.append(decision({ id: 'illegal', pluginVersion: 'not a version | free text' }))
    const [auto, explicit, illegal] = log.readAll()
    assert.equal(auto.pluginVersion, pluginVersion())
    assert.equal(explicit.pluginVersion, '0.12.0-rc.5')
    // 非法值不落盘：写入方自己的版本仍然是真的，不能写成 unknown 冒充「归属不明」。
    assert.equal(illegal.pluginVersion, pluginVersion())
    assert.doesNotMatch(readFileSync(join(dir, 'decisions.jsonl'), 'utf8'), /free text/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('报告：旧记录没有版本字段时归 unknown，不与当前版本混算', () => {
  const data = summarize([
    decision({ id: 'old-1', pluginVersion: undefined, tokens: 100, durationMs: 1000 }),
    decision({ id: 'new-1', pluginVersion: '0.11.4', tokens: 300, durationMs: 3000 }),
    decision({ id: 'new-2', pluginVersion: '0.11.4', tokens: 500, durationMs: 5000 }),
  ])
  assert.deepEqual(Object.keys(data.versions), ['0.11.4', 'unknown'])
  assert.equal(data.versions['0.11.4'].decisions, 2)
  assert.equal(data.versions['0.11.4'].tokens, 800)
  assert.equal(data.versions['0.11.4'].latencySamples, 2)
  assert.equal(data.versions.unknown.decisions, 1)
  assert.equal(data.versions.unknown.tokens, 100)
})

test('报告：版本×通道矩阵列出空通道为零样本、比率为 null，派发数不含未派发早退', () => {
  const data = summarize([
    decision({ id: 'a', pluginVersion: '0.11.4', channel: 'tool', tokens: 10, durationMs: 100 }),
    decision({ id: 'b', pluginVersion: '0.11.4', channel: 'tool', status: 'blocked_content', dispatched: false, outcome: 'blocked' }),
    decision({ id: 'c', pluginVersion: '0.11.4', channel: 'audit', outcome: 'audit', tokens: 20, durationMs: 200 }),
  ])
  const bucket = data.versions['0.11.4']
  assert.equal(bucket.channels.tool.decisions, 2)
  assert.equal(bucket.channels.tool.dispatched, 1, '未派发早退不计入实际派发')
  assert.equal(bucket.channels.tool.latencySamples, 1)
  // 空通道：零样本 + null，不是 0%。
  assert.equal(bucket.channels.proactive.decisions, 0)
  assert.equal(bucket.channels.proactive.latencySamples, 0)
  assert.equal(bucket.channels.proactive.p50Ms, null)
  assert.equal(bucket.channels.proactive.p90Ms, null)
  assert.equal(bucket.channels.proactive.p99Ms, null)
  const md = renderMarkdown(data, 'fixture.jsonl')
  assert.match(md, /\| 0\.11\.4 \| proactive \| 0 \| 0 \| 0 \| 0 \| — \| — \| — \|/)
  assert.match(md, /P99 仅供参考/)
})

test('报告：必要证据缺失率只吃分母已知、大于零且计数齐全的样本', () => {
  const data = summarize([
    // 有效：全到
    decision({ id: 'p1', coverage: { status: 'complete', requiredTotal: 4, requiredCovered: 4 } }),
    // 有效：缺 2 条
    decision({ id: 'p2', coverage: { status: 'partial', requiredTotal: 4, requiredCovered: 2 } }),
    // 分母未知
    decision({ id: 'p3', coverage: { status: 'complete', unknownDenominator: true } }),
    // 计数缺字段
    decision({ id: 'p4', coverage: { status: 'complete' } }),
    // 分母为零（空清单）
    decision({ id: 'p5', coverage: { status: 'complete', requiredTotal: 0, requiredCovered: 0 } }),
    // 完全没有覆盖元数据
    decision({ id: 'p6' }),
  ])
  assert.equal(data.coverage.denominator.eligible, 2)
  assert.equal(data.coverage.denominator.unknownDenominator, 1)
  assert.equal(data.coverage.denominator.countsIncomplete, 1)
  assert.equal(data.coverage.denominator.emptyDenominator, 1)
  assert.equal(data.coverage.denominator.noCoverage, 1)
  assert.equal(data.coverage.necessary.complete, 1)
  assert.equal(data.coverage.necessary.missing, 1)
  assert.equal(data.coverage.necessary.missingRate, 0.5)
  const md = renderMarkdown(data, 'fixture.jsonl')
  assert.match(md, /有效样本 \*\*2\*\* 条/)
  assert.match(md, /分母未知 1 条，覆盖计数缺字段 1 条，分母为零（空清单） 1 条，无覆盖元数据 1 条/)
})

test('报告：无有效样本时缺失率为 —，并显式写明「无样本」而不是零缺失', () => {
  const data = summarize([decision({ id: 'x', coverage: { status: 'complete', unknownDenominator: true } })])
  assert.equal(data.coverage.denominator.eligible, 0)
  assert.equal(data.coverage.necessary.missingRate, null)
  const md = renderMarkdown(data, 'fixture.jsonl')
  assert.match(md, /必要证据缺失率 \*\*—\*\*/)
  assert.match(md, /有效样本为 0：缺失率显示 `—`。这是\*\*无样本\*\*，不是零缺失/)
})

test('报告：能区分「必要证据全到但输出耗尽」与「仅背景被压缩」', () => {
  const data = summarize([
    // 必要证据全到，输出 max_tokens 耗尽
    decision({
      id: 'exhausted',
      coverage: { status: 'complete', requiredTotal: 3, requiredCovered: 3 },
      partialReasons: ['max_tokens'],
      outputTruncation: { causes: ['max_tokens'] },
    }),
    // 必要证据全到，只有背景被省略/压缩
    decision({
      id: 'background',
      coverage: { status: 'compacted', requiredTotal: 3, requiredCovered: 3, omittedBackground: 5, compactedOptional: 2 },
    }),
    // 必要证据全到且无任何裁剪
    decision({ id: 'clean', coverage: { status: 'complete', requiredTotal: 3, requiredCovered: 3 } }),
    // 必要证据缺失，且原因是输出耗尽（无法判定证据本身）
    decision({
      id: 'missing-exhausted',
      coverage: { status: 'partial', requiredTotal: 3, requiredCovered: 1 },
      outputTruncation: { causes: ['collection_limit'] },
    }),
    // 必要证据缺失，非输出原因
    decision({ id: 'missing-other', coverage: { status: 'partial', requiredTotal: 3, requiredCovered: 2, gaps: ['source_overflow'] } }),
  ])
  assert.deepEqual(data.coverage.classification, {
    necessaryCompleteOutputExhausted: 1,
    necessaryCompleteBackgroundOnly: 1,
    necessaryCompleteClean: 1,
    necessaryMissingOutputExhausted: 1,
    necessaryMissingOther: 1,
  })
  assert.equal(data.coverage.necessary.missingRate, 2 / 5)
  const md = renderMarkdown(data, 'fixture.jsonl')
  assert.match(md, /必要证据全到\*\*但输出耗尽\*\* 1 条/)
  assert.match(md, /必要证据全到、\*\*仅背景被压缩\*\* 1 条/)
})

test('报告：输入/输出/partial 原因与宿主修剪各自分列计数', () => {
  const data = summarize([
    decision({
      id: 'both',
      inputTruncation: { causes: ['budget_trim', 'message_clip'] },
      outputTruncation: { causes: ['local_clip'] },
      partialReasons: ['input_truncated', 'local_clip'],
      outputDiagnostics: { hostVisibility: 'compacted', generationIntegrity: 'truncated' },
      coverage: { status: 'partial', requiredTotal: 2, requiredCovered: 2 },
    }),
    { kind: 'host-visibility', id: 'h1', callId: 'c1', channel: 'tool', hostVisibility: 'compacted', fullChars: 10_000, visibleChars: 7_500 },
    { kind: 'host-visibility', id: 'h2', callId: 'c2', channel: 'tool', hostVisibility: 'full' },
  ])
  assert.equal(data.truncation.input.samples, 1)
  assert.equal(data.truncation.input.causes.budget_trim, 1)
  assert.equal(data.truncation.input.causes.message_clip, 1)
  assert.equal(data.truncation.output.causes.local_clip, 1)
  assert.equal(data.truncation.partialReasons.reasons.input_truncated, 1)
  assert.equal(data.hostVisibility.records, 2)
  assert.equal(data.hostVisibility.states.compacted, 1)
  assert.equal(data.hostVisibility.states.full, 1)
  assert.equal(data.hostVisibility.chars.full, 10_000)
  assert.equal(data.hostVisibility.chars.visible, 7_500)
  assert.equal(data.hostVisibility.diagnostics.compacted, 1)
  const md = renderMarkdown(data, 'fixture.jsonl')
  assert.match(md, /输入裁剪（`inputTruncation`）：1 条样本 → message_clip=1, budget_trim=1/)
  assert.match(md, /主模型实际可见 75\.0%/)
})

test('报告：分版本表格对版本号做 Markdown 转义，不注入表格结构', () => {
  const data = summarize([decision({ id: 'evil', pluginVersion: '0.11.4', channel: 'tool' })])
  const md = renderMarkdown(data, 'fixture.jsonl')
  assert.match(md, /\| 0\.11\.4 \| tool \| 1 \|/)
  const weird = renderMarkdown(summarize([decision({ id: 'weird', pluginVersion: undefined })]), 'a|b\nc.jsonl')
  assert.doesNotMatch(weird, /a\|b/)
})

test('决策日志：超长 semver 版本号被 64 字符上限拦截，不落盘', () => {
  const overlong = `1.0.0-${'a'.repeat(80)}`
  const sanitized = sanitizeLogEntry(decision({ id: 'long-ver', pluginVersion: overlong }), 1_700_000_000_000)
  assert.equal(sanitized.pluginVersion, undefined)
})

test('报告：支持按版本过滤与分版本覆盖/截断对照，避免历史 unknown 淹没新版', () => {
  const records = [
    decision({
      id: 'old-1',
      pluginVersion: undefined,
      coverage: { status: 'partial', requiredTotal: 4, requiredCovered: 1 },
      partialReasons: ['input_truncated', 'max_tokens'],
      inputTruncation: { causes: ['budget_trim'] },
      outputTruncation: { causes: ['max_tokens'] },
    }),
    decision({
      id: 'new-1',
      pluginVersion: '0.11.5',
      coverage: { status: 'compacted', requiredTotal: 3, requiredCovered: 3, omittedBackground: 2 },
    }),
    { kind: 'host-visibility', id: 'old-1', callId: 'c-old', channel: 'tool', hostVisibility: 'compacted', fullChars: 9000, visibleChars: 5000 },
    { kind: 'host-visibility', id: 'new-1', callId: 'c-new', channel: 'tool', hostVisibility: 'full', fullChars: 1200, visibleChars: 1200 },
    { kind: 'turn', sessionId: 's-1', turn: 1, humanGeneration: 1, calls: 1 },
  ]
  const all = summarize(records)
  assert.equal(all.versions['0.11.5'].diagnostics.eligibleCoverage, 1)
  assert.equal(all.versions['0.11.5'].diagnostics.necessaryMissingRate, 0)
  assert.equal(all.versions['0.11.5'].diagnostics.necessaryCompleteBackgroundOnly, 1)
  assert.equal(all.versions.unknown.diagnostics.necessaryMissingRate, 1)
  assert.equal(all.versions.unknown.diagnostics.maxTokens, 1)
  assert.equal(all.versions.unknown.diagnostics.hostCompacted, 1)
  const allMd = renderMarkdown(all, 'fixture.jsonl')
  assert.match(allMd, /### 分版本：覆盖、缺失与截断对照/)
  assert.match(allMd, /\| 0\.11\.5 \| 1 \| 1 \| 0\.0% \| 0 \| 1 \| 0 \| 0 \| 0 \|/)

  const onlyNew = summarize(records, { version: '0.11.5' })
  assert.equal(onlyNew.versionFilter, '0.11.5')
  assert.equal(onlyNew.decisions, 1)
  assert.equal(onlyNew.coverage.necessary.missingRate, 0)
  assert.equal(onlyNew.truncation.partialReasons.samples, 0)
  assert.equal(onlyNew.hostVisibility.records, 1)
  assert.equal(onlyNew.hostVisibility.states.full, 1)
  assert.equal(onlyNew.turns.total, 0)
  const newMd = renderMarkdown(onlyNew, 'fixture.jsonl')
  assert.match(newMd, /版本过滤：`0\.11\.5`/)
})
