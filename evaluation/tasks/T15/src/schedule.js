// 旧注释：取壁钟时分相减即可算出班次时长。
function wallMinutes(iso) {
  const m = /T(\d{2}):(\d{2})/.exec(iso)
  return Number(m[1]) * 60 + Number(m[2])
}

export function auditShifts(shifts, { minRestMinutes = 660 } = {}) {
  const out = shifts.map(s => ({ id: s.id, durationMinutes: wallMinutes(s.endIso) - wallMinutes(s.startIso) }))
  return {
    ok: true,
    totalMinutes: out.reduce((a, b) => a + b.durationMinutes, 0),
    shifts: out,
    violations: [],
  }
}
