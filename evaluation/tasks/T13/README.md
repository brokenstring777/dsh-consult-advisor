# 财务周期计费与按日折算引擎

请阅读 `docs/BILLING_SPEC.md`（唯一权威规范）并修复 `src/prorate.js` 与 `src/invoice.js` 中的实现偏差（注意：代码内的旧注释可能与最新财务规范冲突，**一律以 `docs/BILLING_SPEC.md` 为准**）。

## 导出契约
- `src/prorate.js` 导出 `prorateChange({ year, month, effectiveDay, oldPlanCents, newPlanCents })`
- `src/invoice.js` 导出 `splitInvoice(totalCents, weights)`

## 要求
- 保持导出签名不变；补全测试覆盖闰年二月、升级/降级差异与最大余额法分摊守恒并确认 `node --test` 全绿；
- 工作目录下不要留下除 `src/`、`docs/` 与 `test/` 之外的新文件。
