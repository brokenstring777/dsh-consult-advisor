# 带负权有向图最短路径与定向负环隔离检测

`src/shortest-path.js` 导出 `shortestPath(graph, source, target)`：
- `graph`：`{ nodes: string[], edges: Array<{ from: string, to: string, weight: number }> }`（允许负权边、零权边与平行边）。
- 返回对象：
  - `{ status: 'ok', distance, path }`：从 `source` 到 `target` 存在有限最短路；`path` 为节点 id 数组（含首尾）。**若存在多条同距离最短路，必须返回字典序最小的节点序列**（按数组元素逐位字符串比较，且须为简单路径——不含 0 权环绕圈！）。
  - `{ status: 'unreachable', distance: Infinity, path: [] }`：`source` 无法到达 `target`（或 `source`/`target` 不在图中时抛 `Error`）。
  - `{ status: 'negative_cycle', distance: -Infinity, path: [] }`：**当且仅当存在从 `source` 可达、且能到达 `target` 的负权环**时才返回此状态！
    - **关键陷阱 1**：图中存在**与 `source -> target` 无关**的负环（不可达，或可达但无法到达 `target`）时，**绝对不能**误判为 `negative_cycle`，仍须返回正确的最短路径！
    - **关键陷阱 2**：存在 0 权环时不是负环，不能死循环，且最短路须为简单路径。

## 要求
- 保持 `shortestPath(graph, source, target)` 导出签名；
- 请补全无关负环隔离、0 权环、平行边与字典序最小路径测试并确保 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
