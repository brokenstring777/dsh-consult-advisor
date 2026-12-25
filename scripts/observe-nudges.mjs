#!/usr/bin/env node
/**
 * 0.12.1 真实观察期（卡住提醒跟随率）只读统计。
 *
 * 观察起点 T0 = 2026-12-18T02:10:08.134+08:00
 *   = v0.12.1 装进 desktop profile 的时刻：`$DSH_HOME/profiles/desktop/package.json` 与
 *     `pnpm-lock.yaml` 写入时间 02:10:08.107–02:10:08.134，`node_modules/dsh-consult-advisor`
 *     目录创建时间 02:10:08.627（此前 02:02:20 的文件时间是 pnpm 硬链接源内容的时间，不是装入 profile 的时间）。
 *
 * 剔除清单：2026-12-18 00:00–02:xx 合成测试会话（sessionId 前缀 `synth-` / `smoke-` / `ping-`）。
 *   实测：413 个会话、714 条记录（turn 410 / decision 154 / response 150），
 *   时间范围 2026-12-18 00:12:47–01:09:42 (+08:00)，全部早于 T0。
 * 两重过滤：先按 `ts >= T0` 截断，再剔除前缀命中的会话；即使清单内会话出现在 T0 之后也不计入。
 *
 * 预注册判定（观察开始前登记，观察期内不改口径）：
 *   - 独立提醒事件 = 一个回合内首次实际注入的卡住提醒（turn 摘要 `nudgeInjected > 0` 计 1 个）。
 *     同回合内的重提醒不另计事件，避免同一回合重复计权。
 *   - 跟随 = 该回合 `nudgeFollowed > 0`（实注提醒后主模型调用 `consult_advisor`）。
 *     有效性主指标 = 跟随事件数 / 独立提醒事件数；`nudgeSucceeded` 是其中顾问成功返回并解析的条数，另行报告。
 *   - 样本量：至少 30 个独立提醒事件才判定；
 *       前 30 个事件中跟随 ≥ 9（9/30 = 30%）→ 有效；
 *       前 30 个事件中跟随 ≤ 3（3/30 = 10%）→ 无效；
 *       介于两者之间（4–8 / 30）→ 扩样到 60 个事件再报。
 *   - 恢复后重提醒应为 0：由回归测试守卫（tests/nudge-config-debt.test.js：恢复后冷却到期不重发、
 *     follow 后同签名锁死）与合成批次断言保证。turn 级摘要不含签名与恢复信号，本脚本不伪造该指标，
 *     输出 `recoveryReReminders: 'guarded-by-tests-not-derivable-from-turn-summary'`。
 *
 * 用法：
 *   node scripts/observe-nudges.mjs                      # 读默认全局日志
 *   node scripts/observe-nudges.mjs --log <path>          # 读指定日志（只读）
 *   node scripts/observe-nudges.mjs --json out.json       # 额外写 JSON 摘要
 *
 * v2 断点：带 stuckNudgeVersion=stuck-nudge-v2 的回合与 stuck-event 记录不进入本脚本的
 * 旧观察队列，避免旧口径与新机制数据混合统计。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decisionsPath } from '../src/decision-log.js'

/** 观察起点 T0（ms epoch）：v0.12.1 装入 desktop profile 的时刻。 */
export const T0_MS = Date.parse('2026-12-18T02:10:08.134+08:00')
/** T0 的本地时间文本（+08:00）。 */
export const T0_LOCAL = '2026-12-18T02:10:08.134+08:00'
/** 合成/测试会话前缀清单（12-18 00:00–02:xx 合成测试批次）。 */
export const EXCLUDED_SESSION_PREFIXES = Object.freeze(['synth-', 'smoke-', 'ping-'])
/** 预注册门槛。 */
export const PREREGISTERED = Object.freeze({
  minEvents: 30,
  expandTo: 60,
  effectiveMin: 9, // out of first 30
  ineffectiveMax: 3, // out of first 30
  recoveredReReminders: 0,
})

/**
 * 判断会话是否命中剔除清单前缀。
 * @param {unknown} sessionId 会话 id。
 * @returns {string} 命中的前缀；未命中返回空串。
 */
export function excludedPrefixOf(sessionId) {
  if (typeof sessionId !== 'string') return ''
  for (const prefix of EXCLUDED_SESSION_PREFIXES) {
    if (sessionId.startsWith(prefix)) return prefix
  }
  return ''
}

/**
 * 独立汇总 stuck-nudge-v2 的 stuck-event 观察记录（纯数字/固定键，无正文）。
 * 与冻结的旧 T0 观察队列完全隔离：不按 T0 截断，只看 mechanismVersion === 'stuck-nudge-v2'，
 * 并剔除 sessionId 命中合成会话前缀的记录（v2 日志通常只带 sessionHash）。
 * @param {object[]} records 决策日志记录。
 * @param {{prefixes?: readonly string[]}} [options]
 * @returns {object} v2 汇总。
 */
export function summarizeStuckNudgeV2(records, options = {}) {
  const prefixes = Array.isArray(options.prefixes) ? options.prefixes : EXCLUDED_SESSION_PREFIXES
  const list = Array.isArray(records) ? records : []
  const out = {
    events: 0,
    independentSamples: 0,
    sessions: 0,
    byType: { A: 0, B: 0, AB: 0, other: 0 },
    bySignalKind: {},
    ladder: { L0: 0, L1: 0, L2: 0 },
    dispatched: 0,
    followRate: null,
    independentDispatched: 0,
    independentFollowRate: null,
    f3: 0,
    e8: 0,
    lateFollow: 0,
    usableAdvice: 0,
    byCensorReason: {},
  }
  const sessionHashes = new Set()
  for (const r of list) {
    if (r?.kind !== 'stuck-event' || r?.mechanismVersion !== 'stuck-nudge-v2') continue
    if (typeof r?.sessionId === 'string' && prefixes.some(p => r.sessionId.startsWith(p))) continue
    out.events += 1
    if (r.independentSample === true) out.independentSamples += 1
    if (typeof r.sessionHash === 'string' && r.sessionHash !== '') sessionHashes.add(r.sessionHash)
    const typeKey = r.type === 'A' || r.type === 'B' || r.type === 'AB' ? r.type : 'other'
    out.byType[typeKey] += 1
    if (Array.isArray(r.signalKinds)) {
      for (const kind of r.signalKinds) {
        if (typeof kind === 'string' && kind !== '') {
          out.bySignalKind[kind] = (out.bySignalKind[kind] ?? 0) + 1
        }
      }
    }
    for (const level of ['L0', 'L1', 'L2']) {
      if (Number.isSafeInteger(r.reminderSteps?.[level])) out.ladder[level] += 1
    }
    if (r.advisorDispatched === true) out.dispatched += 1
    if (r.independentSample === true && r.advisorDispatched === true) out.independentDispatched += 1
    if (r.f3 === true) out.f3 += 1
    if (r.e8 === true) out.e8 += 1
    if (r.lateFollow === true) out.lateFollow += 1
    if (r.usableAdvice === true) out.usableAdvice += 1
    if (typeof r.censorReason === 'string' && r.censorReason !== '') {
      out.byCensorReason[r.censorReason] = (out.byCensorReason[r.censorReason] ?? 0) + 1
    }
  }
  out.sessions = sessionHashes.size
  out.followRate = out.events > 0 ? out.dispatched / out.events : null
  out.independentFollowRate = out.independentSamples > 0 ? out.independentDispatched / out.independentSamples : null
  return out
}

function emptyKindCounts() {
  return { decision: 0, response: 0, delivery: 0, turn: 0, other: 0 }
}

function countKind(target, kind) {
  const key = ['decision', 'response', 'delivery', 'turn'].includes(kind) ? kind : 'other'
  target[key] += 1
}

function formatLocal(ts) {
  if (!Number.isFinite(ts)) return ''
  const d = new Date(ts + 8 * 3600 * 1000)
  const p = n => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} (+08:00)`
}

/**
 * 汇总观察窗口内的提醒事件与预注册判定。纯函数，不读写磁盘。
 * @param {object[]} records 全局决策日志记录（时间顺序）。
 * @param {{t0?: number, prefixes?: readonly string[]}} [options]
 * @returns {object} 观察摘要。
 */
export function summarizeObservation(records, options = {}) {
  const t0 = Number.isFinite(options.t0) ? options.t0 : T0_MS
  const prefixes = Array.isArray(options.prefixes) ? options.prefixes : EXCLUDED_SESSION_PREFIXES
  const list = Array.isArray(records) ? records : []
  const prefixExcluded = r => prefixes.some(p => typeof r?.sessionId === 'string' && r.sessionId.startsWith(p))
  // 会话级覆盖（含关闭回合与开/策略/model pin）不属于冻结的全局观察队列；
  // 主队列宁可少算也不把改变后暴露概率的轮次混进预注册分母。
  const scopeExcluded = r => r?.sessionScope === true
  const versionExcluded = r => r?.stuckNudgeVersion === 'stuck-nudge-v2' || r?.mechanismVersion === 'stuck-nudge-v2'
  const excluded = r => prefixExcluded(r) || scopeExcluded(r) || versionExcluded(r)

  const excludedSessions = new Map() // sessionId -> { records, kinds, firstTs, lastTs, prefix }
  const excludedKinds = emptyKindCounts()
  let excludedRecords = 0
  for (const r of list) {
    if (!prefixExcluded(r)) continue
    excludedRecords += 1
    countKind(excludedKinds, r.kind)
    const sid = String(r.sessionId)
    const prefix = prefixes.find(p => sid.startsWith(p)) ?? ''
    const entry = excludedSessions.get(sid) ?? { sessionId: sid, prefix, records: 0, firstTs: Infinity, lastTs: -Infinity }
    entry.records += 1
    if (Number.isFinite(r.ts)) {
      entry.firstTs = Math.min(entry.firstTs, r.ts)
      entry.lastTs = Math.max(entry.lastTs, r.ts)
    }
    excludedSessions.set(sid, entry)
  }
  const excludedByPrefix = {}
  for (const prefix of prefixes) excludedByPrefix[prefix] = { sessions: 0, records: 0 }
  for (const entry of excludedSessions.values()) {
    excludedByPrefix[entry.prefix].sessions += 1
    excludedByPrefix[entry.prefix].records += entry.records
  }
  const excludedTimes = [...excludedSessions.values()].flatMap(e => [e.firstTs, e.lastTs]).filter(Number.isFinite)

  const sinceT0All = list.filter(r => Number.isFinite(r?.ts) && r.ts >= t0)
  const excludedSinceT0 = sinceT0All.filter(prefixExcluded)
  const scopeExcludedSinceT0 = sinceT0All.filter(scopeExcluded)
  const versionExcludedSinceT0 = sinceT0All.filter(versionExcluded)
  const kept = sinceT0All.filter(r => !excluded(r))
  const keptKinds = emptyKindCounts()
  for (const r of kept) countKind(keptKinds, r.kind)

  // 独立提醒事件：按时间排序后，每个 nudgeInjected > 0 的 turn 记为 1 个事件。
  const turns = kept
    .filter(r => r?.kind === 'turn')
    .slice()
    .sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0))
  const events = turns.filter(t => (Number(t.nudgeInjected) || 0) > 0)
  let injectedTotal = 0
  let followedTotal = 0
  let succeededTotal = 0
  let callsTotal = 0
  for (const t of turns) {
    injectedTotal += Number(t.nudgeInjected) || 0
    followedTotal += Number(t.nudgeFollowed) || 0
    succeededTotal += Number(t.nudgeSucceeded) || 0
    callsTotal += Number(t.calls) || 0
  }
  const followedEvents = events.filter(t => (Number(t.nudgeFollowed) || 0) > 0)
  const succeededEvents = events.filter(t => (Number(t.nudgeSucceeded) || 0) > 0)

  const n = events.length
  const followedCount = followedEvents.length
  let verdict
  let detail
  if (n < PREREGISTERED.minEvents) {
    verdict = 'accruing'
    detail = `independent reminder events ${n}/${PREREGISTERED.minEvents} — not enough to judge yet`
  } else {
    const first30 = events.slice(0, PREREGISTERED.minEvents)
    const f30 = first30.filter(t => (Number(t.nudgeFollowed) || 0) > 0).length
    if (f30 >= PREREGISTERED.effectiveMin) {
      verdict = 'effective'
      detail = `first 30 events: followed ${f30}/30 >= 9/30`
    } else if (f30 <= PREREGISTERED.ineffectiveMax) {
      verdict = 'ineffective'
      detail = `first 30 events: followed ${f30}/30 <= 3/30`
    } else if (n < PREREGISTERED.expandTo) {
      verdict = 'expand_to_60'
      detail = `first 30 events: followed ${f30}/30 is between 3/30 and 9/30 — extend sample to 60 (currently ${n}/60)`
    } else {
      const f60 = events.slice(0, PREREGISTERED.expandTo).filter(t => (Number(t.nudgeFollowed) || 0) > 0).length
      verdict = 'reported_at_60'
      detail = `extended sample reached 60: followed ${f60}/60 (${(f60 / 60 * 100).toFixed(1)}%)`
    }
  }

  return {
    generatedAt: Date.now(),
    t0,
    t0Local: T0_LOCAL,
    logRecordsTotal: list.length,
    exclusion: {
      prefixes: [...prefixes],
      sessions: excludedSessions.size,
      records: excludedRecords,
      kinds: excludedKinds,
      byPrefix: excludedByPrefix,
      sessionScopeRecords: list.filter(scopeExcluded).length,
      firstTs: excludedTimes.length > 0 ? Math.min(...excludedTimes) : null,
      lastTs: excludedTimes.length > 0 ? Math.max(...excludedTimes) : null,
      firstLocal: excludedTimes.length > 0 ? formatLocal(Math.min(...excludedTimes)) : '',
      lastLocal: excludedTimes.length > 0 ? formatLocal(Math.max(...excludedTimes)) : '',
    },
    sinceT0: {
      recordsBeforeExclusion: sinceT0All.length,
      excludedByList: excludedSinceT0.length,
      excludedBySessionScope: scopeExcludedSinceT0.length,
      excludedByVersion: versionExcludedSinceT0.length,
      records: kept.length,
      kinds: keptKinds,
      turns: turns.length,
    },
    reminders: {
      independentReminderEvents: n,
      followedEvents: followedCount,
      succeededEvents: succeededEvents.length,
      followRate: n > 0 ? followedCount / n : null,
      succeededRate: n > 0 ? succeededEvents.length / n : null,
      injectedTotal,
      followedTotal,
      succeededTotal,
      callsTotal,
      reReminderInjectionsInSameTurn: injectedTotal - n,
    },
    preregistered: PREREGISTERED,
    verdict,
    verdictDetail: detail,
    recoveryReReminders: 'guarded-by-tests-not-derivable-from-turn-summary',
    stuckNudgeV2: summarizeStuckNudgeV2(list, { prefixes }),
  }
}

function readRecords(file) {
  if (!existsSync(file)) return []
  const raw = readFileSync(file, 'utf8')
  const out = []
  for (const line of raw.split(/\r?\n/)) {
    if (line.trim() === '') continue
    try {
      out.push(JSON.parse(line))
    } catch {
      // 损坏行跳过：只读统计不应因一行脏数据整体失败。
    }
  }
  return out
}

/** 渲染人读文本摘要。 */
export function renderObservationText(summary, logPath) {
  const e = summary.exclusion
  const s = summary.sinceT0
  const r = summary.reminders
  const lines = [
    `decision log: ${logPath}`,
    `records in file: ${summary.logRecordsTotal}`,
    `T0: ${summary.t0Local} (epoch ${summary.t0})`,
    `excluded sessions: ${e.sessions} sessions / ${e.records} records (${e.firstLocal} -> ${e.lastLocal})`,
    `  by prefix: ${e.prefixes.map(p => `${p}* ${e.byPrefix[p].sessions} sessions/${e.byPrefix[p].records} records`).join(' · ')}`,
    `  kinds: turn=${e.kinds.turn} decision=${e.kinds.decision} response=${e.kinds.response} delivery=${e.kinds.delivery} other=${e.kinds.other}`,
    `since T0: ${s.recordsBeforeExclusion} records raw, ${s.excludedByList} excluded by session list, ${s.excludedBySessionScope} excluded by session scope, ${s.records} kept (turn=${s.kinds.turn} decision=${s.kinds.decision} response=${s.kinds.response})`,
    `turns kept: ${s.turns}`,
    `independent reminder events: ${r.independentReminderEvents}`,
    `followed events: ${r.followedEvents} (follow rate ${r.followRate === null ? 'n/a' : (r.followRate * 100).toFixed(1) + '%'})`,
    `succeeded events (advisor returned advice): ${r.succeededEvents}`,
    `raw totals: injected=${r.injectedTotal} followed=${r.followedTotal} succeeded=${r.succeededTotal} consultCalls=${r.callsTotal} sameTurnReReminders=${r.reReminderInjectionsInSameTurn}`,
    `pre-registered: min ${summary.preregistered.minEvents} events; first 30 followed >=9 effective, <=3 ineffective, else expand to 60; recovered re-reminders must be 0`,
    `verdict: ${summary.verdict} (${summary.verdictDetail})`,
    `recovery re-reminders: ${summary.recoveryReReminders}`,
  ]
  const v2 = summary.stuckNudgeV2 ?? summarizeStuckNudgeV2([])
  lines.push('')
  if (v2.events === 0) {
    lines.push('stuck-nudge-v2: 0 events')
  } else {
    const rateText = rate => (rate === null ? 'n/a' : `${(rate * 100).toFixed(1)}%`)
    const countsText = counts => {
      const parts = Object.entries(counts ?? {}).map(([key, value]) => `${key}=${value}`)
      return parts.length === 0 ? 'none' : parts.join(', ')
    }
    lines.push(
      `stuck-nudge-v2: ${v2.events} events (independent samples=${v2.independentSamples}, sessions=${v2.sessions})`,
      `  types: A=${v2.byType.A} B=${v2.byType.B} AB=${v2.byType.AB} other=${v2.byType.other}`,
      `  ladder reached: L0=${v2.ladder.L0} L1=${v2.ladder.L1} L2=${v2.ladder.L2}`,
      `  signals: ${countsText(v2.bySignalKind)}`,
      `  follow: dispatched=${v2.dispatched}/${v2.events} (${rateText(v2.followRate)}); independent dispatched=${v2.independentDispatched}/${v2.independentSamples} (${rateText(v2.independentFollowRate)})`,
      `  outcomes: f3=${v2.f3} e8=${v2.e8} lateFollow=${v2.lateFollow} usableAdvice=${v2.usableAdvice}`,
      `  censor reasons: ${countsText(v2.byCensorReason)}`,
    )
  }
  return lines.join('\n')
}

const isMain = typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const args = process.argv.slice(2)
  const arg = (name, fallback) => {
    const i = args.indexOf(`--${name}`)
    return i < 0 ? fallback : args[i + 1]
  }
  const rawLog = arg('log', '')
  const logPath = rawLog !== '' ? resolve(rawLog) : decisionsPath()
  const records = readRecords(logPath)
  if (records.length === 0) {
    console.error(`consult-advisor observe: no records read from ${logPath}`)
    process.exit(1)
  }
  const summary = summarizeObservation(records)
  const jsonOut = arg('json', '')
  if (typeof jsonOut === 'string' && jsonOut !== '') {
    writeFileSync(resolve(jsonOut), JSON.stringify(summary, null, 2) + '\n', 'utf8')
  }
  console.log(renderObservationText(summary, logPath))
}
