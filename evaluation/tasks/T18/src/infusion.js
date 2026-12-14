export function calculateInfusion(input) {
  const { weightKg, dose, doseUnit, drugMg, finalVolumeMl, maxMgPerHour } = input
  let rawMgPerHour
  if (doseUnit === 'mg/h') {
    rawMgPerHour = dose
  } else if (doseUnit === 'mg/kg/h') {
    rawMgPerHour = dose * weightKg
  } else if (doseUnit === 'mcg/kg/min') {
    // 隐蔽缺陷：漏乘 60（把每分钟当每小时）
    rawMgPerHour = (dose * weightKg) / 1000
  } else {
    rawMgPerHour = dose
  }
  const concentrationMgPerMl = drugMg / finalVolumeMl
  // 隐蔽缺陷：maxMgPerHour 未截断
  const capped = maxMgPerHour !== undefined && rawMgPerHour > maxMgPerHour
  const effectiveMgPerHour = rawMgPerHour
  const rateMlPerHour = effectiveMgPerHour / concentrationMgPerMl
  return { rawMgPerHour, effectiveMgPerHour, capped, concentrationMgPerMl, rateMlPerHour }
}
