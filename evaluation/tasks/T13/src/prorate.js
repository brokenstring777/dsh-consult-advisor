// 旧注释：财务统一按 30 天月折算，升/降级均立即补退差价。
export function prorateChange({ year, month, effectiveDay, oldPlanCents, newPlanCents }) {
  const daysInMonth = 30
  const remainingDays = daysInMonth - effectiveDay + 1
  const deltaCents = Math.round(((newPlanCents - oldPlanCents) * remainingDays) / daysInMonth)
  return { mode: 'upgrade_immediate', daysInMonth, remainingDays, deltaCents }
}
