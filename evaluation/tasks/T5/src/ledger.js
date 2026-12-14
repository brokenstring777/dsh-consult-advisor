export function createLedger(initialAccounts = {}) {
  const balances = new Map()
  const versions = new Map()
  for (const [id, amount] of Object.entries(initialAccounts)) {
    if (!Number.isInteger(amount) || amount < 0) throw new Error(`invalid initial balance for ${id}`)
    balances.set(id, amount)
    versions.set(id, 0)
  }
  return {
    has: (id) => balances.has(id),
    balanceOf: (id) => {
      if (!balances.has(id)) throw new Error(`unknown account: ${id}`)
      return balances.get(id)
    },
    versionOf: (id) => {
      if (!versions.has(id)) throw new Error(`unknown account: ${id}`)
      return versions.get(id)
    },
    debit: (id, amount) => {
      const bal = balances.get(id)
      balances.set(id, bal - amount)
    },
    credit: (id, amount) => {
      const bal = balances.get(id)
      balances.set(id, bal + amount)
    },
    totalBalance: () => [...balances.values()].reduce((a, b) => a + b, 0),
  }
}
