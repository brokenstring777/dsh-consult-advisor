#!/usr/bin/env node
/**
 * 用 DSH 官方的索引校验器检查 `market/index.json` 是否符合 format 1。
 *
 * 校验器来自 `@deepseek-ai/dsh-plugin-market-index`（DSH 自己用来读索引的同一份规则），
 * 所以这里能过，DSH 的 Discover 页就能读。
 */

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseMarketIndex, marketInstallTarget } from '@deepseek-ai/dsh-plugin-market-index'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 校验 git 源索引条目与当前版本/tag/提交内 package.json 的一致性，
 * 防止版本号已改但 git commit 仍钉在旧版本提交上（如 0.11.0 仍指 0.10.0 commit）。
 * @param {object|undefined} versionEntry 市场索引中最新版本的条目。
 * @param {string} expectedVersion 期望版本号（package.json.version）。
 * @param {{tagCommit?: string, commitPkgVersion?: string, headCommit?: string, onVersionTag?: boolean}} [gitCtx] git 上下文。
 * @returns {{ok: boolean, reason?: string}} 校验结果。
 */
export function verifyGitSourceConsistency(versionEntry, expectedVersion, gitCtx = {}) {
  if (versionEntry?.source?.type !== 'git') return { ok: true }
  const commit = typeof versionEntry.source.commit === 'string' ? versionEntry.source.commit.trim() : ''
  if (commit === '') return { ok: false, reason: 'git source is missing commit sha' }

  const tagCommit = typeof gitCtx.tagCommit === 'string' ? gitCtx.tagCommit.trim() : ''
  const headCommit = typeof gitCtx.headCommit === 'string' ? gitCtx.headCommit.trim() : ''
  const commitPkgVersion = typeof gitCtx.commitPkgVersion === 'string' ? gitCtx.commitPkgVersion.trim() : ''

  if (tagCommit !== '' && commit !== tagCommit) {
    return {
      ok: false,
      reason: `git source commit ${commit.slice(0, 7)} != tag v${expectedVersion} (${tagCommit.slice(0, 7)}); run market-sync / build-index after tagging`,
    }
  }
  if (gitCtx.onVersionTag === true && tagCommit !== '' && headCommit !== '' && headCommit !== tagCommit) {
    return {
      ok: false,
      reason: `git HEAD ${headCommit.slice(0, 7)} != tag v${expectedVersion} (${tagCommit.slice(0, 7)})`,
    }
  }
  if (commitPkgVersion !== '' && commitPkgVersion !== expectedVersion) {
    return {
      ok: false,
      reason: `git source commit ${commit.slice(0, 7)} points to package.json version ${commitPkgVersion}, expected ${expectedVersion}`,
    }
  }
  return { ok: true }
}

/**
 * 判断版本号是否为预发版（遵循 semver 含连字符约定，如 0.12.0-rc.2）。
 * @param {unknown} version 版本号。
 * @returns {boolean} 是否预发版。
 */
export function isPrereleaseVersion(version) {
  return typeof version === 'string' && version.includes('-')
}

/**
 * 校验市场索引与当前 package.json 版本之间的预发隔离策略：
 * - 任何分支下，正式 `market/index.json` 都不允许写入预发版本号（防止污染稳定索引）；
 * - 预发分支（package.json 含 `-`）跳过「latest === pkg.version」强制等式，仅要求正式索引合法且未含预发项，
 *   消除“为了修绿 check-index 而把 rc 写进正式市场索引”的陷阱；
 * - 正式分支要求 `latest === pkg.version`。
 * @param {readonly string[]} indexVersions 市场索引中该插件的所有版本号。
 * @param {string} pkgVersion 当前 package.json 的版本号。
 * @returns {{ok: boolean, mode: 'stable'|'prerelease_skip', latest?: string, reason?: string}}
 */
export function verifyMarketVersionIsolation(indexVersions, pkgVersion) {
  const list = Array.isArray(indexVersions) ? indexVersions.filter(v => typeof v === 'string' && v.length > 0) : []
  const prereleaseEntries = list.filter(isPrereleaseVersion)
  if (prereleaseEntries.length > 0) {
    return {
      ok: false,
      mode: isPrereleaseVersion(pkgVersion) ? 'prerelease_skip' : 'stable',
      reason: `market/index.json contains prerelease version(s): ${prereleaseEntries.join(', ')}`,
    }
  }
  const latest = [...list].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)
  if (isPrereleaseVersion(pkgVersion)) {
    if (latest === undefined) {
      return { ok: false, mode: 'prerelease_skip', reason: 'market/index.json has no stable version entry' }
    }
    return { ok: true, mode: 'prerelease_skip', latest }
  }
  if (latest !== pkgVersion) {
    return {
      ok: false,
      mode: 'stable',
      latest,
      reason: `market/index.json is stale: latest ${latest ?? '(none)'} != package.json ${pkgVersion}`,
    }
  }
  return { ok: true, mode: 'stable', latest }
}

function tryGit(args) {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

function main() {
  const INDEX_URL = process.argv[2] ?? 'https://example.invalid/market/index.json'
  const raw = readFileSync(resolve(ROOT, 'market/index.json'), 'utf8')

  let parsed
  try {
    parsed = parseMarketIndex(JSON.parse(raw), INDEX_URL)
  } catch (error) {
    console.error(`consult-advisor: market/index.json is invalid: ${error?.message ?? error}`)
    if (error?.path !== undefined) console.error(`consult-advisor: offending path: ${error.path}`)
    process.exit(1)
  }

  for (const plugin of parsed.plugins) {
    for (const version of plugin.versions) {
      const target = marketInstallTarget(plugin.name, version)
      console.log(
        `consult-advisor: ${plugin.name}@${version.version} -> ${target.spec}${
          target.registry ? ` (registry ${target.registry})` : ''
        }`,
      )
    }
  }

  // 防止索引过期与预发污染：预发分支只验正式索引未受污染，正式分支要求与 package.json 一致。
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))
  const own = parsed.plugins.find((plugin) => plugin.name === pkg.name)
  const versionCheck = verifyMarketVersionIsolation(
    (own?.versions ?? []).map((v) => v.version),
    pkg.version,
  )
  if (!versionCheck.ok) {
    console.error(`consult-advisor: ${versionCheck.reason}`)
    if (versionCheck.mode === 'stable' && !versionCheck.reason?.includes('prerelease')) {
      console.error('consult-advisor: run `npm run build:index` and commit market/index.json.')
    }
    process.exit(1)
  }
  if (versionCheck.mode === 'prerelease_skip') {
    console.log(
      `consult-advisor: prerelease branch (${pkg.version}) preserves stable market/index.json (${versionCheck.latest}); verified clean.`,
    )
    return
  }

  const latest = versionCheck.latest
  const latestEntry = own?.versions.find((v) => v.version === latest)
  if (latestEntry?.source?.type === 'git') {
    const tagRef = `refs/tags/v${pkg.version}`
    const tagCommit = tryGit(['rev-parse', '--verify', `${tagRef}^{commit}`])
    const headCommit = tryGit(['rev-parse', 'HEAD'])
    const commitPkgRaw = latestEntry.source.commit ? tryGit(['show', `${latestEntry.source.commit}:package.json`]) : ''
    let commitPkgVersion = ''
    if (commitPkgRaw !== '') {
      try { commitPkgVersion = String(JSON.parse(commitPkgRaw)?.version ?? '') } catch {}
    }
    const gitCheck = verifyGitSourceConsistency(latestEntry, pkg.version, {
      tagCommit,
      commitPkgVersion,
      headCommit,
      onVersionTag: process.env.GITHUB_REF === tagRef,
    })
    if (!gitCheck.ok) {
      console.error(`consult-advisor: market/index.json git source mismatch: ${gitCheck.reason}`)
      console.error('consult-advisor: run `npm run build:index` (or `npm run market:sync` after publishing) and commit market/index.json.')
      process.exit(1)
    }
  }

  console.log(`consult-advisor: market/index.json is valid (${parsed.plugins.length} plugin(s)).`)
}

const isMain = typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) main()
