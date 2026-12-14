import { compareSemver, satisfies } from './semver.js'

export function selectMaxSatisfying(versions, range) {
  const matched = versions.filter(v => satisfies(v, range)).sort(compareSemver)
  return matched.length ? matched[matched.length - 1] : null
}
