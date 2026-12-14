# 可恢复分片上传与清单校验状态机

工作目录包含三个模块：`src/session.js`、`src/chunks.js` 与 `src/finalize.js`。

## 导出契约

`src/session.js` 导出 `createUploadStore({ now = () => Date.now(), ttlMs = 60_000 } = {})`：

- `init({ uploadId, totalSize, totalChunks, expectedSha256 })`：创建上传会话（`totalSize >= 0`、`totalChunks >= 1`、`expectedSha256` 为 64 位小写 hex；重复 `uploadId` 抛错）。
- `putChunk(uploadId, { index, data })`：
  - `data` 为 `Buffer` 或 `Uint8Array`；`index` 为 `[0, totalChunks)` 整数；会话必须存在且处于 `open` 状态（未过期、未 finalize）。
  - **乱序与幂等**：支持任意顺序上传分片；同一 `index` 重复上传**字节完全相同**的数据时幂等成功（返回 `{ index, duplicate: true, receivedChunks }`）；若同 `index` 字节不同，抛 `Error`（`CHUNK_CONFLICT`）且不覆盖旧分片。
  - 每次合法 `putChunk` 刷新该会话的活跃租约时间（`lastActiveAt = now()`）。
- `sweep()`：清理已超过 `ttlMs` 未活跃（`now() - lastActiveAt > ttlMs`）且尚未 finalize 的过期会话，返回被清理的 `uploadId` 数组；**不得误删活跃会话或已 finalize 的会话**。
- `finalize(uploadId)`：
  - 校验全部 `0..totalChunks-1` 分片齐全、拼接后总字节数 === `totalSize`、且完整字节流 SHA-256 === `expectedSha256`（不符须抛 `Error`，分别含 `MISSING_CHUNKS` / `SIZE_MISMATCH` / `CHECKSUM_MISMATCH`）；
  - 校验成功后锁定状态为 `completed`，再次 `finalize` 幂等返回同一结果 `{ uploadId, size, sha256, data }`，之后 `putChunk` 抛 `Error`（`ALREADY_COMPLETED`）。

## 要求
- 保持导出签名不变；`test/basic.test.mjs` 只覆盖顺序上传；请补全乱序、重复幂等、冲突拒绝、租约续期与清理、缺失/尺寸/校验和不匹配测试并确保 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
