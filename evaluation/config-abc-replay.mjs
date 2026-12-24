#!/usr/bin/env node
/**
 * CA-03：同一批长会话的配置 A/B/C 离线重放（不调用模型、不花额度、结果可复现）。
 *
 * 为什么要离线重放
 * ----------------
 * A/B/C 的差别是「输入预算怎么算、能装进多少证据」，而这件事在插件里是**纯函数**：
 * 事件有界读取 → 重建对话 → 脱敏 → 证据清单 → 预算计划 → 动态分配 → 覆盖汇总。
 * 真机会诊只能给出一个带模型随机性的样本点，离线重放却能把同一批材料在三种配置下
 * 逐字节对比，先把「谁在丢证据、丢在哪一步」定下来，再用少量真机验证成本与延迟。
 *
 * 三组配置（固定材料、固定模型、固定路由；`maxConversationBytes` 三组一致）
 * ------------------------------------------------------------------------
 *   A（旧显式输出 2048）：`maxOutputTokens=2048` + 旧键 `maxInputTokens=6000` + `maxEvents=2000`
 *   B（去旧约束）：输出预算自动，解除前两项旧显式约束，`maxEvents` 仍是 2000
 *   C（B + 回归默认事件窗口）：同 B，`maxEvents` 回到默认 4000
 *
 * 口径提醒：`maxInputTokens` 已在 0.15.0 PR 3 从 DEFAULTS 移除；A 组仍携带 `maxInputTokens=6000`
 * 只是为了回归「旧配置携带已移除键时静默忽略、不报错且不产生行为」——它不再钳制输出或参与容量计算，
 * 与模型窗口无关；模型窗口由路由/目录声明决定。A/B 的实际差异来自显式 `maxOutputTokens=2048`。
 *
 * 用法：
 *   node evaluation/config-abc-replay.mjs                 # Markdown
 *   node evaluation/config-abc-replay.mjs --json          # JSON（便于二次处理）
 *   node evaluation/config-abc-replay.mjs --out report.md
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { normalizeConfig } from '../src/config.js'
import {
  estimateTokensForBytes,
  resolveEffectiveMaxOutputTokensWithMeta,
  resolveRouteCapacity,
} from '../src/context-budget.js'
import { boundSessionEvents, buildConversation } from '../src/conversation.js'
import { prepareAdvisorOutbound } from '../src/outbound.js'

/** 三组配置：只改这三处差异，其余（策略、隐私档、对话字节上限）全部一致。 */
export const ARMS = Object.freeze({
  A: Object.freeze({
    label: 'A · 旧显式输出 2048（旧键 maxInputTokens=6000 已静默忽略，2000 事件）',
    raw: Object.freeze({ maxOutputTokens: 2048, maxInputTokens: 6000, maxEvents: 2000 }),
  }),
  B: Object.freeze({
    label: 'B · 去旧约束（自动输出/2000）',
    raw: Object.freeze({ maxEvents: 2000 }),
  }),
  C: Object.freeze({
    label: 'C · B + 默认事件窗口（自动输出/4000）',
    raw: Object.freeze({ maxEvents: 4000 }),
  }),
})

/** 三组共用的固定项：对话字节上限显式声明，避免「自适应 320KB」把差异混进来。 */
const SHARED_CONFIG = Object.freeze({
  maxConversationBytes: 120_000,
  contextMode: 'full',
  privacyTier: 'full',
  contextStrategy: 'smart',
  reasoningEffort: '',
})

/**
 * 两个固定模型配置：同一场对照里模型与路由固定，跨场景才换模型。
 * 大窗口模型用来验证「旧约束在大窗口上根本不参与输入预算」；
 * 中等窗口模型用来验证「窗口变小时 6000/2048 是否变成瓶颈」。
 */
export const MODELS = Object.freeze({
  'antigravity/gemini-4-neon': Object.freeze({
    label: '大窗口（104.9 万 token，思考型）',
    modelInfo: Object.freeze({
      contextWindow: 1_048_576,
      maxOutputTokens: 65_536,
      defaultMaxTokens: 8_192,
      reasoning: Object.freeze({ efforts: Object.freeze(['off', 'low', 'medium', 'high']), defaultEffort: 'medium' }),
    }),
  }),
  'provider/medium-32k': Object.freeze({
    label: '中等窗口（3.28 万 token，非思考型）',
    modelInfo: Object.freeze({
      contextWindow: 32_768,
      maxOutputTokens: 8_192,
      defaultMaxTokens: 4_096,
      reasoning: Object.freeze({ efforts: Object.freeze(['off']), defaultEffort: 'off' }),
    }),
  }),
})

/**
 * 确定性伪随机：同一 seed 永远生成同一批材料，重放可复现。
 * @param {number} seed 种子。
 * @returns {() => number} 0–1 随机数。
 */
function lcg(seed) {
  let state = seed >>> 0
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
}

const LEXICON = [
  'cache invalidation strategy', '指数退避与抖动', '连接池回收', 'schema migration',
  'evidence coverage', '预算裁剪', '并发上限', '重试幂等键', '日志轮转', '跨进程锁',
]

/**
 * 造一段确定性文本。
 * @param {() => number} rnd 随机源。
 * @param {number} chars 目标字符数。
 * @returns {string} 文本。
 */
function text(rnd, chars) {
  const parts = []
  let size = 0
  while (size < chars) {
    const token = LEXICON[Math.floor(rnd() * LEXICON.length)]
    parts.push(token)
    size += token.length + 1
  }
  return parts.join(' ')
}

/**
 * 造一份会话事件流：人工任务 + 助手正文 + 工具调用/结果配对。
 * @param {{seed: number, turns: number, toolResultChars: number, humanChars?: number}} spec 生成参数。
 * @returns {{events: object[], humanMessages: number, toolResults: number}} 事件流与统计。
 */
export function makeSession(spec) {
  const rnd = lcg(spec.seed)
  const events = []
  let seq = 0
  let humanMessages = 0
  let toolResults = 0
  const push = event => {
    seq += 1
    events.push({ ...event, seq })
  }
  for (let turn = 0; turn < spec.turns; turn += 1) {
    const isHuman = turn === 0 || rnd() < 0.18
    if (isHuman) {
      humanMessages += 1
      push({
        type: 'user/message',
        data: { source: { kind: 'user' }, message: { content: [{ type: 'text', text: text(rnd, spec.humanChars ?? 220) }] } },
      })
    } else {
      push({
        type: 'assistant/message',
        data: { message: { content: [{ type: 'text', text: text(rnd, 900) }] } },
      })
    }
    const callId = `c-${turn}`
    push({ type: 'tool/call', data: { callId, name: rnd() < 0.5 ? 'read' : 'pwsh', arguments: { path: `src/mod-${turn}.js`, command: 'npm test' } } })
    toolResults += 1
    push({
      type: 'tool/result',
      data: {
        message: {
          source: { kind: 'tool', callId },
          isError: false,
          content: [{ type: 'text', text: text(rnd, spec.toolResultChars) }],
        },
      },
    })
  }
  return { events, humanMessages, toolResults }
}

/** 五份固定材料：短会话对照 + 两档可装下的长会话 + 两档装不下的超长会话。 */
export const FIXTURES = Object.freeze([
  Object.freeze({ id: 'short-control', label: '短会话对照（24 事件，工具结果 600B）', spec: Object.freeze({ seed: 11, turns: 8, toolResultChars: 600 }) }),
  Object.freeze({ id: 'fit-360', label: '可装下的长会话（360 事件，工具结果 900B）', spec: Object.freeze({ seed: 13, turns: 120, toolResultChars: 900 }) }),
  Object.freeze({ id: 'mid-1200', label: '中等长会话（1200 事件，工具结果 900B）', spec: Object.freeze({ seed: 17, turns: 400, toolResultChars: 900 }) }),
  Object.freeze({ id: 'long-800', label: '长会话（800 事件，工具结果 3KB）', spec: Object.freeze({ seed: 23, turns: 266, toolResultChars: 3000 }) }),
  Object.freeze({ id: 'long-2000', label: '长会话（2000 事件，工具结果 4KB）', spec: Object.freeze({ seed: 37, turns: 666, toolResultChars: 4000 }) }),
  Object.freeze({ id: 'long-4200', label: '超长会话（4200 事件，工具结果 5KB）', spec: Object.freeze({ seed: 53, turns: 1400, toolResultChars: 5000 }) }),
])

/**
 * 在指定配置下重放一份材料，产出可比较的指标。
 * @param {{events: object[]}} fixture 材料。
 * @param {object} arm 分组定义。
 * @param {{modelInfo: object, label: string}} model 模型定义。
 * @returns {object} 指标。
 */
export function replay(fixture, arm, model) {
  const { config } = normalizeConfig({ ...SHARED_CONFIG, ...arm.raw })
  const routeCapacity = resolveRouteCapacity({ modelInfo: model.modelInfo, config })
  const outputBudget = resolveEffectiveMaxOutputTokensWithMeta({
    config,
    routeCapacity,
    reasoningEffort: config.reasoningEffort,
    channel: 'tool',
  })
  const bounded = boundSessionEvents(fixture.events, config.maxEvents)
  const conversation = buildConversation(bounded.events)
  const outbound = prepareAdvisorOutbound(conversation.messages, {
    channel: 'tool',
    contextMode: config.contextMode,
    contextStrategy: config.contextStrategy,
    contextStrategyExplicit: config.contextStrategyExplicit,
    modelContextWindow: config.modelContextWindow,
    routeCapacity,
    reviewProfile: config.reviewProfile,
    secretPolicy: config.secretPolicy,
    redactBeforeSend: config.redactBeforeSend,
    maxConversationBytes: config.maxConversationBytes,
    maxConversationBytesExplicit: true,
    maxOutputTokens: outputBudget.maxTokens,
    phase: 'solve',
    advisorMode: 'solve',
    privacyTier: config.privacyTier,
    outboundImagesEnabled: config.outboundImagesEnabled,
    maxOutboundImages: config.maxOutboundImages,
    maxOutboundImageBytes: config.maxOutboundImageBytes,
    sourceMeta: {
      overflow: bounded.overflow === true,
      droppedEvents: bounded.droppedEvents ?? 0,
      droppedHumanMessages: bounded.droppedHumanMessages ?? 0,
      missingCallBackfills: bounded.missingCallBackfills ?? 0,
    },
  })
  const coverage = outbound.coverage ?? {}
  const truncation = outbound.inputTruncation ?? {}
  const payloadBytes = typeof outbound.payloadText === 'string' ? Buffer.byteLength(outbound.payloadText, 'utf8') : 0
  const requiredIncomplete = Array.isArray(outbound.allocation?.requiredIncompleteRefs)
    ? outbound.allocation.requiredIncompleteRefs.length
    : 0
  return {
    blocked: outbound.blocked === true,
    insufficientCapacity: outbound.insufficientCapacity === true,
    maxOutputTokens: outputBudget.maxTokens,
    maxOutputTokensSource: outputBudget.source,
    dynamicCandidate: outputBudget.dynamicCandidate,
    clampedBy: outputBudget.clampedBy,
    legacyMigrationHint: outputBudget.legacyMigrationHint,
    eventsIn: fixture.events.length,
    eventsKept: bounded.events.length,
    sourceOverflow: bounded.overflow === true,
    droppedEvents: bounded.droppedEvents ?? 0,
    droppedHumanMessages: bounded.droppedHumanMessages ?? 0,
    messages: conversation.messages.length,
    conversationBytes: conversation.messages.reduce((sum, m) => sum + Buffer.byteLength(String(m.content ?? ''), 'utf8')
      + Buffer.byteLength(typeof m.args === 'string' ? m.args : '', 'utf8'), 0),
    windowTokens: outbound.budgetPlan?.windowTokens ?? 0,
    windowSource: outbound.budgetPlan?.windowSource ?? 'unknown',
    estimatedWindow: outbound.budgetPlan?.estimated === true,
    fixedTokens: outbound.budgetPlan?.fixedTokens ?? 0,
    availableEvidenceTokens: outbound.budgetPlan?.availableEvidenceTokens ?? 0,
    tokenDerivedBytes: outbound.budgetPlan?.tokenDerivedBytes ?? 0,
    effectiveConversationBytes: outbound.budgetPlan?.effectiveConversationBytes ?? 0,
    bottleneck: outbound.budgetPlan?.bottleneck ?? 'none',
    coverageStatus: coverage.status ?? 'none',
    requiredTotal: coverage.requiredTotal ?? 0,
    requiredCovered: coverage.requiredCovered ?? 0,
    gaps: Array.isArray(coverage.gaps) ? coverage.gaps : [],
    omitBackground: coverage.omittedBackground ?? 0,
    clipBackground: coverage.clippedBackground ?? 0,
    truncationCauses: Array.isArray(truncation.causes) ? truncation.causes : [],
    omittedMessages: truncation.omittedMessages ?? 0,
    requiredIncomplete,
    clippedMessages: outbound.clippedMessages ?? 0,
    compactedBudgetMessages: outbound.compactedMessages ?? 0,
    contentClippedMessages: truncation.contentClippedMessages ?? 0,
    argsClippedMessages: truncation.argsClippedMessages ?? 0,
    compactedMessages: truncation.compactedMessages ?? 0,
    transcriptBytesBefore: truncation.transcriptBytesBefore ?? 0,
    transcriptBytesAfter: truncation.transcriptBytesAfter ?? 0,
    needsChunking: outbound.needsChunking === true,
    payloadBytes,
    estimatedInputTokens: estimateTokensForBytes(payloadBytes),
  }
}

/** 收集全部单元格。 */
function run() {
  const rows = []
  for (const [route, model] of Object.entries(MODELS)) {
    for (const fixture of FIXTURES) {
      const session = makeSession(fixture.spec)
      for (const [armId, arm] of Object.entries(ARMS)) {
        rows.push({
          route,
          modelLabel: model.label,
          fixtureId: fixture.id,
          fixtureLabel: fixture.label,
          arm: armId,
          armLabel: arm.label,
          ...replay(session, arm, model),
        })
      }
    }
  }
  return rows
}

const pct = (num, den) => (den > 0 ? `${((num / den) * 100).toFixed(1)}%` : '—')

/**
 * 渲染 Markdown 报告。
 * @param {object[]} rows 全部单元格。
 * @returns {string} Markdown。
 */
export function renderReport(rows) {
  const lines = [
    '# CA-03 · 同一批长会话的配置 A/B/C 离线重放',
    '',
    '三组配置固定材料、模型、路由与 `maxConversationBytes=120000`，只改旧约束与事件窗口：',
    '',
    '| 组 | maxOutputTokens | 旧键 maxInputTokens（已移除，静默忽略） | maxEvents |',
    '|---|---|---|---|',
    '| A（旧显式输出 2048） | 2048（显式） | 携带 6000（静默忽略、不产生行为） | 2000 |',
    '| B | 自动（按模型/思考自动预留） | 未携带 | 2000 |',
    '| C | 同 B | 解除 | 4000（默认） |',
    '',
    '> 口径：`maxInputTokens` 已从 DEFAULTS 移除，旧配置携带时静默忽略、不报错不产生行为；A/B 差异只来自显式 `maxOutputTokens=2048` 与自动输出预留；',
    '> 离线重放不调用模型，因此「延迟」一栏为空，成本只按外发字节折算估算输入 token。',
    '',
  ]
  for (const route of Object.keys(MODELS)) {
    lines.push(`## 模型：\`${route}\`（${MODELS[route].label}）`, '')
    lines.push('| 材料 | 组 | 生效 maxOut（来源） | 事件 保留/输入 | 覆盖 | 必要证据覆盖 | 未完整/未保留 | 裁剪原因 | 外发字节 | 估算输入 token |')
    lines.push('|---|---|---|---|---|---|---|---|---|---|')
    for (const row of rows.filter(item => item.route === route)) {
      const budget = `${row.maxOutputTokens}（${row.maxOutputTokensSource}${row.clampedBy === 'none' ? '' : `, ${row.clampedBy}`}）`
      const events = `${row.eventsKept}/${row.eventsIn}${row.sourceOverflow ? ' ⚠overflow' : ''}`
      const coverage = `${row.coverageStatus}${row.insufficientCapacity ? ' ⚠insufficient' : ''}`
      const evidence = row.coverageStatus === 'none'
        ? '—'
        : `${row.requiredCovered}/${row.requiredTotal}（${pct(row.requiredCovered, row.requiredTotal)}）`
      const lost = row.coverageStatus === 'none' ? '—' : `${row.requiredIncomplete} / ${row.omittedMessages}`
      const causes = row.truncationCauses.length > 0 ? row.truncationCauses.join('+') : '无'
      lines.push(`| ${row.fixtureId} | ${row.arm} | ${budget} | ${events} | ${coverage} | ${evidence} | ${lost} | ${causes} | ${row.payloadBytes} | ${row.estimatedInputTokens} |`)
    }
    lines.push('')
  }
  lines.push('## 组间差值（同一材料内，相对 A）', '')
  lines.push('| 模型 | 材料 | B−A 字节 / token | B−A 必要证据 | C−B 字节 / token | C−B 必要证据 |')
  lines.push('|---|---|---|---|---|---|')
  for (const route of Object.keys(MODELS)) {
    for (const fixture of FIXTURES) {
      const pick = arm => rows.find(row => row.route === route && row.fixtureId === fixture.id && row.arm === arm)
      const a = pick('A')
      const b = pick('B')
      const c = pick('C')
      if (!a || !b || !c) continue
      const delta = (x, y) => `${y.payloadBytes - x.payloadBytes >= 0 ? '+' : ''}${y.payloadBytes - x.payloadBytes} B / ${y.estimatedInputTokens - x.estimatedInputTokens} tok`
      const evidence = (x, y) => `${x.requiredCovered}→${y.requiredCovered} / ${x.requiredTotal}→${y.requiredTotal}`
      lines.push(`| ${route.split('/').pop()} | ${fixture.id} | ${delta(a, b)} | ${evidence(a, b)} | ${delta(b, c)} | ${evidence(b, c)} |`)
    }
  }
  lines.push('')
  return `${lines.join('\n')}\n`
}

const isMain = typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const args = process.argv.slice(2)
  const asJson = args.includes('--json')
  const outIndex = args.indexOf('--out')
  const outPath = outIndex >= 0 ? args[outIndex + 1] : ''
  const rows = run()
  const markdown = renderReport(rows)
  console.log(asJson ? JSON.stringify(rows, null, 2) : markdown)
  if (outPath !== '') {
    const target = resolve(outPath)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, markdown, 'utf8')
    console.error(`config-abc-replay: wrote ${target}`)
  }
}
