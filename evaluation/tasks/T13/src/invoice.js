// 旧注释：每项独立四舍五入即可。
export function splitInvoice(totalCents, weights) {
  const sum = weights.reduce((a, b) => a + b, 0)
  return weights.map(w => Math.round((totalCents * w) / sum))
}
