# SemVer 2.0 区间解析与预发版隔离匹配器

请阅读 `docs/SEMVER_RULES.md`（权威规范）并修复 `src/semver.js` 与 `src/resolver.js`。

## 导出契约
- `src/semver.js` 导出 `parseSemver(v)`、`compareSemver(a, b)`、`satisfies(version, range)`
- `src/resolver.js` 导出 `selectMaxSatisfying(versions, range)`

## 要求
- 保持导出签名不变；补全预发版隔离、`^0.x` / `^0.0.x`、`~x.y.z`、`||` 并集与构建元数据忽略测试并确保 `node --test` 全绿；
- 工作目录下不要留下除 `src/`、`docs/` 与 `test/` 之外的新文件。
