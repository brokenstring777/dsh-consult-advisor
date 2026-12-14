export function parseArgv(argv) {
  const flags = {}
  const positionals = []
  for (const tok of argv) {
    if (tok.startsWith('--')) {
      const [k, v] = tok.slice(2).split('=')
      flags[k] = v ?? true
    } else {
      positionals.push(tok)
    }
  }
  return { flags, positionals }
}
