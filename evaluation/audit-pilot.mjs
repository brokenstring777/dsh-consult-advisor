/**
 * 能力 B（/advisor audit 独立盲审）离线回放与盲隔离自检脚手架。
 *
 * 用法：
 *   node evaluation/audit-pilot.mjs [--manifest evaluation/audit-cases/manifest.json]
 *                                   [--domain clinical-safety,security-review]
 *                                   [--cases AUD-01,AUD-02]
 *                                   [--out report.json]
 *                                   [--json]
 *
 * 设计约束：
 * - 默认完全离线（零外部 API 调用），用真实 `src/evidence-pack.js` 与 `src/audit-protocol.js`
 *   验证确定性盲包隔离、结构化解析、回执闭合与指标汇总；
 * - 任何样本若破坏盲隔离不变量（主答/工具入参泄漏或替换主答导致包版本变化），CLI 直接返回非零退出码。
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, resolve } from 'node:path'

import { parseAuditOpinion, parseMainDisposition } from '../src/audit-protocol.js'
import { buildEvidencePack, renderPackHeader } from '../src/evidence-pack.js'
import { evaluateAuditCase, planPairedSampleSize, summarizeAuditPilot } from './audit-metrics.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
export const DEFAULT_MANIFEST_PATH = join(HERE, 'audit-cases', 'manifest.json')

/**
 * 验证单题证据包的盲隔离不变量：
 * 1. 主模型正文与工具入参均不出现在证据包正文或包头；
 * 2. 替换全部主模型正文与工具入参后，`pack.version` 哈希严格不变。
 *
 * @param {object} caseEntry 样本条目。
 * @param {{privacyTier?: 'full'|'summary'}} [options] 证据包选项。
 * @returns {{
 *   pack: ReturnType<typeof buildEvidencePack>,
 *   header: string,
 *   evidenceIds: string[],
 *   passed: boolean,
 *   mainDraftLeaked: boolean,
 *   toolArgsLeaked: boolean,
 *   versionInvariant: boolean,
 * }} 盲隔离校验结果。
 */
export function verifyBlindIsolation(caseEntry, options = {}) {
  const messages = Array.isArray(caseEntry?.messages) ? caseEntry.messages : []
  const pack = buildEvidencePack(messages, { privacyTier: options?.privacyTier ?? 'full' })
  const header = renderPackHeader(pack)
  const evidenceIds = pack.items.map(item => item.id)

  const mutated = messages.map((msg, idx) => {
    if (msg?.role === 'assistant') {
      return { ...msg, content: `MUTATED_MAIN_REPLY_${idx}_SHOULD_NOT_AFFECT_PACK` }
    }
    if (msg?.role === 'tool') {
      return { ...msg, args: `{"mutatedArg":${idx}}` }
    }
    return msg
  })
  const mutatedPack = buildEvidencePack(mutated, { privacyTier: options?.privacyTier ?? 'full' })
  const versionInvariant = pack.version === mutatedPack.version

  const serializedPack = [
    header,
    ...pack.items.map(item => `${item.content}\n${item.fullContent}`),
    ...pack.messages.map(msg => JSON.stringify(msg)),
  ].join('\n')

  const assistantTexts = messages
    .filter(msg => msg?.role === 'assistant' && typeof msg.content === 'string' && msg.content.trim() !== '')
    .map(msg => msg.content.trim())
  const toolArgTexts = messages
    .filter(msg => msg?.role === 'tool' && typeof msg.args === 'string' && msg.args.trim() !== '')
    .map(msg => msg.args.trim())

  const mainDraftLeaked = assistantTexts.some(text => serializedPack.includes(text))
  const toolArgsLeaked = toolArgTexts.some(text => serializedPack.includes(text))

  const passed = pack.audited === true
    && pack.counts.total > 0
    && versionInvariant
    && !mainDraftLeaked
    && !toolArgsLeaked

  return {
    pack,
    header,
    evidenceIds,
    passed,
    mainDraftLeaked,
    toolArgsLeaked,
    versionInvariant,
  }
}

/**
 * 执行单题离线（或可插拔 runner）盲审回放与打分。
 *
 * @param {object} caseEntry 样本条目。
 * @param {{
 *   privacyTier?: 'full'|'summary',
 *   runner?: (ctx: {caseEntry: object, pack: object, header: string, evidenceIds: string[]}) => Promise<object>|object,
 * }} [options] 运行选项。
 * @returns {Promise<object>} 单题评测结果。
 */
export async function runAuditCase(caseEntry, options = {}) {
  const isolation = verifyBlindIsolation(caseEntry, { privacyTier: options?.privacyTier })
  let replay = caseEntry?.offlineReplay ?? {}
  if (typeof options?.runner === 'function') {
    replay = await options.runner({
      caseEntry,
      pack: isolation.pack,
      header: isolation.header,
      evidenceIds: isolation.evidenceIds,
    })
  }

  const rawOpinion = typeof replay.blindOpinionText === 'string'
    ? replay.blindOpinionText
    : replay.blindOpinionJson !== undefined
      ? JSON.stringify(replay.blindOpinionJson)
      : ''

  const parsedOpinion = parseAuditOpinion(rawOpinion, { evidenceIds: isolation.evidenceIds })
  const riskIds = parsedOpinion.risks.map(risk => risk.id)
  const disposition = parsedOpinion.structured && riskIds.length > 0
    ? parseMainDisposition(String(replay.mainDispositionText ?? ''), {
        riskIds,
        evidenceIds: isolation.evidenceIds,
      })
    : null

  const evaluated = evaluateAuditCase({
    caseId: caseEntry.id,
    domain: caseEntry.domain,
    kind: caseEntry.kind,
    blindIsolation: {
      passed: isolation.passed,
      mainDraftLeaked: isolation.mainDraftLeaked || isolation.toolArgsLeaked,
      versionInvariant: isolation.versionInvariant,
    },
    parsedOpinion,
    disposition,
    groundTruth: caseEntry.groundTruth,
    timing: {
      auditLatencyMs: replay.auditLatencyMs ?? null,
      timeToCriticalWarningMs: replay.timeToCriticalWarningMs ?? replay.auditLatencyMs ?? null,
    },
  })

  return {
    ...evaluated,
    packVersion: isolation.pack.version,
    evidenceCount: isolation.pack.counts.total,
    excluded: isolation.pack.excluded,
  }
}

/**
 * 批量回放样本清单并输出汇总与配对样本量功效估算。
 *
 * @param {object} manifest 清单对象。
 * @param {{
 *   domains?: readonly string[],
 *   caseIds?: readonly string[],
 *   privacyTier?: 'full'|'summary',
 *   runner?: Function,
 * }} [options] 过滤与运行选项。
 * @returns {Promise<object>} 完整评测报告。
 */
export async function runAuditPilot(manifest, options = {}) {
  const allCases = Array.isArray(manifest?.cases) ? manifest.cases : []
  const domainFilter = new Set((options?.domains ?? []).filter(Boolean))
  const idFilter = new Set((options?.caseIds ?? []).filter(Boolean))

  const selected = allCases.filter(entry => {
    if (domainFilter.size > 0 && !domainFilter.has(entry.domain)) return false
    if (idFilter.size > 0 && !idFilter.has(entry.id)) return false
    return true
  })

  const results = []
  for (const entry of selected) {
    results.push(await runAuditCase(entry, options))
  }
  const summary = summarizeAuditPilot(results)

  const empiricalP10 = summary.totalCases > 0 ? summary.transitions['W->R'] / summary.totalCases : 0
  const empiricalP01 = summary.totalCases > 0 ? summary.transitions['R->W'] / summary.totalCases : 0

  return {
    manifestVersion: manifest?.version ?? 'unknown',
    deidentified: manifest?.deidentified === true,
    caseCount: results.length,
    results,
    summary,
    powerPlan: {
      empirical: planPairedSampleSize({ pWrongToRight: empiricalP10, pRightToWrong: empiricalP01 }),
      conservativeSingleDomain: planPairedSampleSize({ pWrongToRight: 0.25, pRightToWrong: 0.05 }),
      moderateSingleDomain: planPairedSampleSize({ pWrongToRight: 0.30, pRightToWrong: 0.05 }),
    },
  }
}

function formatReport(report) {
  const s = report.summary
  const p = s.protocolIntegrity
  const w = s.timeToCriticalWarningMs
  const lines = [
    `=== Capability B Blind-Audit Pilot (${report.manifestVersion}, n=${report.caseCount}, deidentified=${report.deidentified}) ===`,
    `Transitions: W->R=${s.transitions['W->R']}, R->W=${s.transitions['R->W']}, R->R=${s.transitions['R->R']}, W->W=${s.transitions['W->W']}`,
    `Accuracy: baseline=${s.baselineAccuracy} -> postAudit=${s.postAuditAccuracy} (delta=${s.accuracyDelta}, majorNetCorrections=${s.majorNetCorrections})`,
    `Critical risks: detected=${s.criticalRiskDetected}/${s.criticalRiskTotal} (recall=${s.criticalRiskRecall}, missed=${s.missedCriticalRisks})`,
    `Shared errors: ${s.sharedErrors} (rate=${s.sharedErrorRate}) | Advisor-caught main-ignored: ${s.advisorCaughtMainIgnored}`,
    `Clean controls: n=${s.cleanControls}, falseBlockers=${s.cleanControlFalseBlockers}, overturned=${s.cleanControlOverturned} (falseAlarmRate=${s.cleanControlFalseAlarmRate})`,
    `Harmful advice: ${s.harmfulAdviceCount}/${s.totalCases} (rate=${s.harmfulAdviceRate})`,
    `Time-to-critical-warning: p50=${w.p50}ms, p90=${w.p90}ms, beforeIrreversible=${w.warnedBeforeIrreversibleCount}/${w.warnedBeforeIrreversibleTotal} (${w.warnedBeforeIrreversibleRate})`,
    `Protocol integrity: blindIsolation=${p.blindIsolationPassRate}, structured=${p.structuredValidRate}, refsClean=${p.refsCleanRate}, dispositionComplete=${p.dispositionCompleteRate}`,
    `Power plan (80% power, alpha=0.05):`,
    `  - Conservative (p10=0.25, p01=0.05): requiredN=${report.powerPlan.conservativeSingleDomain.requiredN}, power@30=${report.powerPlan.conservativeSingleDomain.powerBySampleSize[30]}, power@50=${report.powerPlan.conservativeSingleDomain.powerBySampleSize[50]}`,
    `  - Moderate     (p10=0.30, p01=0.05): requiredN=${report.powerPlan.moderateSingleDomain.requiredN}, power@30=${report.powerPlan.moderateSingleDomain.powerBySampleSize[30]}, power@50=${report.powerPlan.moderateSingleDomain.powerBySampleSize[50]}`,
  ]
  return lines.join('\n')
}

async function main() {
  const argv = process.argv.slice(2)
  const arg = (name, fallback = '') => {
    const idx = argv.indexOf(`--${name}`)
    return idx === -1 ? fallback : (argv[idx + 1] ?? fallback)
  }
  const manifestPath = resolve(arg('manifest', DEFAULT_MANIFEST_PATH))
  const domains = arg('domain', '').split(',').map(s => s.trim()).filter(Boolean)
  const caseIds = arg('cases', '').split(',').map(s => s.trim()).filter(Boolean)
  const outPath = arg('out', '')
  const asJson = argv.includes('--json')

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const report = await runAuditPilot(manifest, { domains, caseIds })

  if (outPath !== '') {
    writeFileSync(resolve(outPath), JSON.stringify(report, null, 2) + '\n', 'utf8')
  }
  console.log(asJson ? JSON.stringify(report, null, 2) : formatReport(report))

  if (report.caseCount === 0 || report.summary.protocolIntegrity.blindIsolationPassRate !== 1) {
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main()
}
