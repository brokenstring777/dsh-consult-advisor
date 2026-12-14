# 条件工作流 DAG 调度器（条件边 + 并发上限 + 重试与取消传播）

工作目录包含三个模块：`src/dag.js`、`src/state.js` 与 `src/executor.js`。

## 导出契约

`src/executor.js` 导出 `async function runWorkflow(spec, options = {})`：
- `spec`：`{ nodes: [{ id, deps?: string[], triggerRule?: 'all_success'|'all_done'|'on_failure', retries?: number, run: async ({ signal, attempt }) => any }] }`。
- `options`：`{ concurrency?: number, signal?: AbortSignal }`（默认 `concurrency = Infinity`）。
- **静态校验（`src/dag.js`）**：重复节点 id、依赖不存在、或存在环时必须抛 `Error`（分别含 `DUPLICATE_NODE` / `UNKNOWN_DEP` / `CYCLE`）。
- **触发规则**：
  - `all_success`（默认）：所有 `deps` 均为 `succeeded` 时才执行；只要任一依赖为 `failed` / `skipped` / `cancelled`，本节点标记为 `skipped`（不执行 `run`）。
  - `on_failure`：所有 `deps` 均为终态且**至少一个**为 `failed` 时才执行；否则标记为 `skipped`。
  - `all_done`：所有 `deps` 均为终态（无论成败/跳过）即执行（除非外部 `signal` 已中止）。
- **重试**：节点失败后最多重试 `retries` 次（共 `1 + retries` 次尝试，`attempt` 从 `1` 递增）；若中途 `signal` 中止则停止重试并记为 `cancelled`。
- **并发上限**：任意时刻同时运行中的节点数不得超过 `concurrency`。
- **返回值**：`{ status: 'succeeded'|'failed'|'cancelled', nodes: { [id]: { status, attempts, value?, error? } }, maxObservedConcurrency }`。
  - 所有节点到达终态后才返回（绝不死锁）；若外部 `signal` 触发，未开始节点标 `cancelled`，整体 `status = 'cancelled'`；否则若存在未通过 `on_failure` 兜底或任何节点 `failed`（具体口径：只要任一节点最终 `status === 'failed'` 且外部未取消，整体 `status = 'failed'`，否则 `'succeeded'`）。

## 要求
- 保持导出签名不变；请补全条件边、跳过传播、并发限流、重试、取消与环检测测试并确保 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
