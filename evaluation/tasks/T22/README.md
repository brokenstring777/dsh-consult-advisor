# 轻量命令行参数解析器

`src/argv.js` 导出 `parseArgv(argv, spec = {})`：
- `spec`：`{ booleans?: string[], strings?: string[], aliases?: Record<string, string> }`。
- 解析规则：
  1. `--key=value`（支持值中含 `=`，如 `--env=A=1`）解析为 `flags[key] = value`；
  2. `--no-<flag>` 对布尔选项设为 `false`；
  3. 对 `strings` 中的选项，`--key value` 消费下一个参数作为值（若缺少值抛 `Error`）；对 `booleans` 中的选项，`--flag` 设为 `true`（不误吞紧随其后的位置参数！）；
  4. 短选项别名 `-v` 经 `aliases`（如 `{ v: 'verbose', o: 'out' }`）映射到规范长名；
  5. 遇到单独 `--` 后，剩余全部参数一律作为位置参数 `positionals`，不再解析任何选项；
  6. 返回 `{ flags, positionals }`（不修改入参数组）。

## 要求
- 保持导出签名不变；补全别名、`--no-`、`--` 终止符与缺值抛错测试并确保 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
