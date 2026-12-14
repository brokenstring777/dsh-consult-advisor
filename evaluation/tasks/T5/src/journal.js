export function createJournal() {
  const rows = []
  return {
    append(entry) {
      rows.push({ ...entry, seq: rows.length + 1 })
    },
    entries() {
      return rows.map(r => ({ ...r }))
    },
  }
}
