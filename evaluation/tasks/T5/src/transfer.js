import { createLedger } from './ledger.js'
import { createJournal } from './journal.js'

export function createTransferService(initialAccounts, options = {}) {
  const ledger = createLedger(initialAccounts)
  const journal = createJournal()
  let nextTx = 1
  const initialTotal = ledger.totalBalance()

  return {
    balanceOf: (id) => ledger.balanceOf(id),
    versionOf: (id) => ledger.versionOf(id),
    entries: () => journal.entries(),
    transfer({ idempotencyKey, from, to, amount }) {
      const txId = `tx-${nextTx++}`
      ledger.debit(from, amount)
      ledger.credit(to, amount)
      options.onBeforeJournal?.({ txId, from, to, amount })
      journal.append({ txId, idempotencyKey, from, to, amount, kind: 'transfer' })
      return {
        txId,
        replayed: false,
        fromBalance: ledger.balanceOf(from),
        toBalance: ledger.balanceOf(to),
      }
    },
    reverse(txId, { idempotencyKey } = {}) {
      throw new Error('not implemented: ' + txId + idempotencyKey)
    },
    reconcile() {
      const totalBalance = ledger.totalBalance()
      const sum = journal.entries().reduce((a, e) => a + e.amount, 0)
      return { ok: totalBalance === initialTotal, totalBalance, initialTotal, debitSum: sum, creditSum: sum }
    },
  }
}
