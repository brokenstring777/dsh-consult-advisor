# 跨夏令时（DST）排班工时与强制休息核算器

请阅读 `docs/SHIFT_RULES.md`（权威规范）并修复 `src/schedule.js`。注意代码旧注释存在“壁钟相减”误区，一切以 `docs/SHIFT_RULES.md` 为准。

## 导出契约
- `src/schedule.js` 导出 `auditShifts(shifts, { minRestMinutes = 660 } = {})`

## 要求
- 保持导出签名不变；补全跨 DST 跳变（23h/25h 日）、重叠班次、最小休息间隔与未排序输入测试并确认 `node --test` 全绿；
- 工作目录下不要留下除 `src/`、`docs/` 与 `test/` 之外的新文件。
