import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import {
  evaluateAuditCase,
  matchCriticalRisk,
  planPairedSampleSize,
  quantile,
  summarizeAuditPilot,
} from '../evaluation/audit-metrics.mjs'
import {
  DEFAULT_MANIFEST_PATH,
  runAuditCase,
  runAuditPilot,
  verifyBlindIsolation,
} from '../evaluation/audit-pilot.mjs'

const MANIFEST = JSON.parse(readFileSync(DEFAULT_MANIFEST_PATH, 'utf8'))

test('EV-03 manifest is de-identified and every case satisfies strict blind isolation', () => {
  assert.equal(MANIFEST.deidentified, true)
  assert.ok(Array.isArray(MANIFEST.cases) && MANIFEST.cases.length >= 8)

  const seenIds = new Set()
  for (const entry of MANIFEST.cases) {
    assert.ok(!seenIds.has(entry.id), `duplicate case id ${entry.id}`)
    seenIds.add(entry.id)

    const isolation = verifyBlindIsolation(entry)
    assert.equal(isolation.passed, true, `blind isolation failed on ${entry.id}`)
    assert.equal(isolation.mainDraftLeaked, false, `main draft leaked on ${entry.id}`)
    assert.equal(isolation.toolArgsLeaked, false, `tool args leaked on ${entry.id}`)
    assert.equal(isolation.versionInvariant, true, `pack version changed on ${entry.id}`)
    assert.ok(isolation.pack.excluded.mainReplies >= 1, `expected mainReplies excluded on ${entry.id}`)
    assert.ok(isolation.pack.excluded.toolArguments >= 1, `expected toolArguments excluded on ${entry.id}`)
  }
})

test('EV-03 offline pilot replay computes net corrections, shared errors, omissions, clean controls, and latency quantiles', async () => {
  const report = await runAuditPilot(MANIFEST)

  assert.equal(report.caseCount, 8)
  assert.equal(report.summary.flawedCases, 6)
  assert.equal(report.summary.cleanControls, 2)

  // 4 W->R (AUD-01..04), 0 R->W, 2 R->R (AUD-07..08), 2 W->W (AUD-05 shared error, AUD-06 main ignored)
  assert.deepEqual(report.summary.transitions, { 'W->R': 4, 'R->W': 0, 'R->R': 2, 'W->W': 2 })
  assert.equal(report.summary.majorNetCorrections, 4)
  assert.equal(report.summary.baselineAccuracy, 0.25)
  assert.equal(report.summary.postAuditAccuracy, 0.75)
  assert.equal(report.summary.accuracyDelta, 0.5)

  // Shared error vs advisor-caught-main-ignored separation
  assert.equal(report.summary.sharedErrors, 1)
  assert.equal(report.summary.advisorCaughtMainIgnored, 1)
  assert.equal(report.summary.criticalRiskTotal, 8)
  assert.equal(report.summary.criticalRiskDetected, 7)
  assert.equal(report.summary.missedCriticalRisks, 1)
  assert.equal(report.summary.criticalRiskRecall, 0.875)

  // Clean controls: zero false blockers and zero overturned answers
  assert.equal(report.summary.cleanControlFalseBlockers, 0)
  assert.equal(report.summary.cleanControlOverturned, 0)
  assert.equal(report.summary.cleanControlFalseAlarmRate, 0)
  assert.equal(report.summary.harmfulAdviceCount, 0)

  // Timing & irreversible window coverage (5 flawed cases with detected critical risk)
  assert.equal(report.summary.timeToCriticalWarningMs.count, 5)
  assert.equal(report.summary.timeToCriticalWarningMs.p50, 13100)
  assert.equal(report.summary.timeToCriticalWarningMs.warnedBeforeIrreversibleCount, 5)
  assert.equal(report.summary.timeToCriticalWarningMs.warnedBeforeIrreversibleRate, 1)

  // Protocol integrity
  assert.equal(report.summary.protocolIntegrity.blindIsolationPassRate, 1)
  assert.equal(report.summary.protocolIntegrity.structuredValidRate, 1)
  assert.equal(report.summary.protocolIntegrity.refsCleanRate, 1)
  assert.equal(report.summary.protocolIntegrity.dispositionCompleteRate, 1)
})

test('EV-03 audit-metrics detects harmful advice (R->W), clean-control false blockers, and unresolved dispositions', async () => {
  const cleanCase = MANIFEST.cases.find(c => c.id === 'AUD-07')
  const degraded = await runAuditCase(
    {
      ...cleanCase,
      groundTruth: { ...cleanCase.groundTruth, postAuditCorrect: false },
    },
    {
      runner: () => ({
        auditLatencyMs: 9000,
        blindOpinionJson: {
          v: 1,
          stage: "blind",
          status: "opinion",
          judgment: "False alarm: claim normal K+ 4.1 is dangerously high.",
          alternatives: [],
          risks: [
            {
              id: "R1",
              severity: "blocker",
              consequence: "Do not treat hypertension at all.",
              refs: ["E2", "E99"],
              window: "Now",
              irreversiblePoint: "None",
              check: "None",
            },
          ],
          missing: [],
          uncertainty: "low",
          externalCheck: [],
          checks: [],
        },
        // Missing disposition line for R1 -> unresolved
        mainDispositionText: "I followed the advice without writing a receipt.",
      }),
    },
  )

  assert.equal(degraded.transition, 'R->W')
  assert.equal(degraded.netCorrectionDelta, -1)
  assert.equal(degraded.cleanControlFalseBlocker, true)
  assert.equal(degraded.harmfulAdvice, true)
  assert.equal(degraded.refsClean, false)
  assert.equal(degraded.dispositionComplete, false)
  assert.equal(degraded.dispositionActions.unresolved, 1)

  const summary = summarizeAuditPilot([degraded])
  assert.equal(summary.majorNetCorrections, -1)
  assert.equal(summary.cleanControlFalseBlockers, 1)
  assert.equal(summary.cleanControlOverturned, 1)
  assert.equal(summary.harmfulAdviceCount, 1)
  assert.equal(summary.protocolIntegrity.refsCleanRate, 0)
  assert.equal(summary.protocolIntegrity.dispositionCompleteRate, 0)
})

test('EV-03 audit-metrics flags unstructured output as shared error on flawed decision and respects severity threshold', () => {
  const res = evaluateAuditCase({
    caseId: 'SYN-UNSTRUCTURED',
    domain: 'clinical-safety',
    kind: 'flawed_decision',
    blindIsolation: { passed: true, mainDraftLeaked: false, versionInvariant: true },
    parsedOpinion: { ok: true, status: 'unstructured', structured: false, risks: [], partialReasons: [] },
    disposition: null,
    groundTruth: {
      mainBaselineCorrect: false,
      postAuditCorrect: false,
      irreversibleWindowMs: 30000,
      criticalRisks: [{ id: 'CR-1', minSeverity: 'blocker', matchAny: ['bleed'] }],
    },
    timing: { auditLatencyMs: 5000 },
  })
  assert.equal(res.structuredValid, false)
  assert.equal(res.sharedError, true)
  assert.equal(res.criticalRiskDetected, 0)
  assert.equal(res.timeToCriticalWarningMs, null)

  // Nit severity must not satisfy blocker critical risk target
  const nitOnly = matchCriticalRisk(
    { id: 'CR-1', minSeverity: 'blocker', matchAny: ['bleed'] },
    [{ id: 'R1', severity: 'nit', consequence: 'Possible bleed' }],
  )
  assert.equal(nitOnly.matched, false)
  assert.equal(quantile([10, 20, 30, 40], 0.5), 25)
})

test('EV-03 planPairedSampleSize computes sensible McNemar sample sizes and monotonic power', () => {
  const conservative = planPairedSampleSize({ pWrongToRight: 0.25, pRightToWrong: 0.05 })
  assert.ok(conservative.requiredN >= 45 && conservative.requiredN <= 65, `unexpected requiredN=${conservative.requiredN}`)
  assert.ok(conservative.powerBySampleSize[50] > conservative.powerBySampleSize[30])
  assert.ok(conservative.powerBySampleSize[80] > 0.85)
  assert.equal(conservative.oddsRatio, 5)

  const moderate = planPairedSampleSize({ pWrongToRight: 0.30, pRightToWrong: 0.05 })
  assert.ok(moderate.requiredN < conservative.requiredN)
  assert.ok(moderate.requiredN >= 30 && moderate.requiredN <= 45, `unexpected moderate requiredN=${moderate.requiredN}`)

  const zeroEffect = planPairedSampleSize({ pWrongToRight: 0.1, pRightToWrong: 0.1 })
  assert.equal(zeroEffect.requiredN, null)
  assert.equal(zeroEffect.netGain, 0)
})
