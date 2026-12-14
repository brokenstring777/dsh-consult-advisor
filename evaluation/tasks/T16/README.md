# RBAC + ABAC 策略评估引擎

请阅读 `docs/POLICY_SPEC.md`（权威规范）并修复 `src/match.js` 与 `src/eval.js`。

## 导出契约
- `src/eval.js` 导出 `evaluateAccess(policies, request)`

## 要求
- 保持导出签名不变；补全显式拒绝优先、路径前缀边界、严格类型与缺失属性三值逻辑测试并确保 `node --test` 全绿；
- 工作目录下不要留下除 `src/`、`docs/` 与 `test/` 之外的新文件。
