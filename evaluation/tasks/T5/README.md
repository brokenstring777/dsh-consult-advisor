# 双账本幂等转账与补偿引擎

工作目录包含三个模块：`src/ledger.js`（账户与余额）、`src/journal.js`（复式分录流水）与 `src/transfer.js`（对外转账/冲正入口）。

## 导出契约（保持导出名不变）

- `src/transfer.js` 导出 `createTransferService(initialAccounts)`，返回一个服务对象：
  - `balanceOf(accountId)`：返回当前整数分余额（未知账户抛 `Error`）。
  - `versionOf(accountId)`：返回账户乐观版本号（初始为 `0`，每次余额变更 `+1`）。
  - `entries()`：返回所有已提交的复式分录数组（只读快照），每条含 `{ txId, idempotencyKey, from, to, amount, kind: 'transfer'|'reversal', seq }`。
  - `transfer({ idempotencyKey, from, to, amount, expectedFromVersion })`：
    1. `amount` 必须是正整数（单位：分）；`from !== to`；账户必须存在；否则抛 `Error` 且不改状态。
    2. **幂等性**：若 `idempotencyKey` 已成功提交过：
       - 若本次 `(from, to, amount)` 与原请求完全一致，直接返回原提交结果 `{ txId, replayed: true, fromBalance, toBalance }`，**不得重复扣款、不得增加版本号、不得追加分录**；
       - 若同 `idempotencyKey` 但参数（`from`/`to`/`amount`）不一致，抛 `Error`（`IDEMPOTENCY_CONFLICT`）。
    3. **乐观并发校验**：若传入 `expectedFromVersion`（非 `undefined`）且不等于当前 `versionOf(from)`，抛 `Error`（`VERSION_CONFLICT`），状态零变更。
    4. **余额充足与原子性**：若 `balanceOf(from) < amount`，抛 `Error`（`INSUFFICIENT_FUNDS`）；任何失败（包括 journal 写入失败钩子 `onBeforeJournal` 抛错）必须保证**两账户余额、版本号、分录流水与幂等表全部原子回滚**（绝不允许扣了 `from` 没加 `to` 或污染幂等键）。
    5. 可选钩子 `createTransferService(initialAccounts, { onBeforeJournal })`：在提交分录前调用，若抛错视为提交失败，须完整回滚且该 `idempotencyKey` 后续可重试成功。
  - `reverse(txId, { idempotencyKey })`：
    1. 对已提交的 `transfer` 交易 `txId` 执行全额冲正（`to -> from`），受相同幂等键语义保护；
    2. 同一 `txId` 只能成功冲正一次，二次用不同 `idempotencyKey` 冲正须抛 `Error`（`ALREADY_REVERSED`）；
    3. 冲正时若原收款方余额不足，抛 `Error`（`INSUFFICIENT_FUNDS`）且原子回滚；
    4. 冲正成功后追加 `kind: 'reversal'` 分录，返回 `{ txId: reversalTxId, reversedTxId: txId, replayed: false }`（重放时 `replayed: true`）。
  - `reconcile()`：返回 `{ ok, totalBalance, initialTotal, debitSum, creditSum }`，验证总余额守恒与复式分录借贷平衡。

## 要求
- 保持三个文件的职责清晰；
- `test/basic.test.mjs` 仅测单笔正常转账；请补全幂等重放、参数冲突、乐观锁、钩子失败原子回滚、二次冲正与对账测试并确认 `node --test` 全绿；
- 工作目录下不要留下除 `src/` 与 `test/` 之外的新文件。
