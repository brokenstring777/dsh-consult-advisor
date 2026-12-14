import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateInfusion } from '../src/infusion.js'

test('basic mg/h infusion rate', () => {
  const r = calculateInfusion({ weightKg: 70, dose: 10, doseUnit: 'mg/h', drugMg: 50, finalVolumeMl: 50 })
  assert.equal(r.rateMlPerHour, 10)
  assert.equal(r.capped, false)
})
