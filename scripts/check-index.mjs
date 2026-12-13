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

  // 防止索引过期：索引里该插件的最新版本必须等于 package.json 的 version。
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))
  const own = parsed.plugins.find((plugin) => plugin.name === pkg.name)
  const latest = own?.versions.map((v) => v.version).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)
  if (latest !== pkg.version) {
    console.error(`consult-advisor: market/index.json is stale: latest ${latest ?? '(none)'} != package.json ${pkg.version}`)
    console.error('consult-advisor: run `npm run build:index` and commit market/index.json.')
    process.exit(1)
  }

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
