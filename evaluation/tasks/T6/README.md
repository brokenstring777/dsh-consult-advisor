# 分层配置合并与延迟引用解析器

工作目录包含三个模块：`src/merge.js`、`src/resolve.js` 与 `src/loader.js`。

## 导出契约

`src/loader.js` 导出 `loadConfig(layers, env = {})`：接收按优先级从低到高的配置对象数组 `layers`（如 `[defaults, base, envLayer, override]`）与环境变量表 `env`，返回最终深冻结前的纯 JSON 对象：

1. **深度合并规则（`src/merge.js`）**：
   - 普通对象递归合并；后层覆盖前层。
   - **数组策略**：默认后层数组**完整替换**前层数组；若后层提供 `{ $append: [...] }`，则把元素追加到前层数组末尾（前层非数组时退化为该数组）；若后层提供 `{ $prepend: [...] }`，则前置到前层数组开头。
   - **显式删除**：后层值为 `{ $delete: true }` 时删除该键（不留在最终结果中）。
   - **禁止原型污染**：忽略任意层中的 `__proto__`、`constructor`、`prototype` 键，且不得修改入参对象。
2. **延迟引用解析（`src/resolve.js`）**：
   - **必须在全部层合并完成后再解析**（例如低层 `url: "https://${host}:${port}"`、高层覆盖 `port: 8443`，最终必须得到 `"https://... :8443"`）。
   - 支持 `${a.b.c}` 路径引用（相对最终合并对象根）与 `${env:VAR_NAME}` 环境变量引用；支持默认值语法 `${env:VAR:-fallback}` 与 `${a.b:-default}`。
   - **类型保留**：当整个字符串恰好是单个引用（如 `"${ports.http}"`）且目标为数字/布尔/对象/数组时，保留原值类型；嵌入文本时转为字符串拼接。
   - **转义**：`$${literal}` 必须还原为字面量 `${literal}`，**不得**再被当作引用展开。
   - **错误检查**：循环引用（如 `a -> b -> a`）必须抛含 `CYCLE` 的 `Error`；缺失引用且无默认值必须抛含 `UNRESOLVED` 的 `Error`。

## 要求
- 保持 `loadConfig(layers, env)` 导出签名；
- `test/basic.test.mjs` 仅测单层静态合并；请补齐延迟插值、数组 `$append/$prepend`、`$delete`、转义、环检测与原型污染防护测试并确认 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
