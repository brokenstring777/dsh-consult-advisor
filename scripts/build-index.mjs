#!/usr/bin/env node
/**
 * 生成 DSH 插件市场索引（format 1），输出到 `market/index.json` 与 `market/icons/`。
 *
 * 用法：
 *   node scripts/build-index.mjs              # 生成（默认走 npm source）
 *   node scripts/build-index.mjs --git        # 用 git commit 作为 source（未发 npm 时用）
 *   node scripts/build-index.mjs --out DIR
 *
 * 依赖：只用 Node 内置模块 + fetch。索引文件本身会被 DSH 的 plugin-market 读取，
 * 所以格式必须严格符合 format 1（见 DSH 官方 plugin-market 文档）。
 */

import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))

const args = process.argv.slice(2)
const useGit = args.includes('--git')
const allowPrerelease = args.includes('--allow-prerelease')
const requireRelease = args.includes('--require-release')
const outIndex = args.includes('--out')
  ? resolve(ROOT, args[args.indexOf('--out') + 1])
  : resolve(ROOT, 'market/index.json')
const outDir = dirname(outIndex)

if (typeof pkg.version === 'string' && pkg.version.includes('-') && !allowPrerelease) {
  console.error(`consult-advisor: refusing to build production market/index.json for prerelease version ${pkg.version}.`)
  console.error('consult-advisor: stable market/index.json must stay on a released stable version (pass --allow-prerelease only for isolated sandbox testing).')
  process.exit(1)
}

/** npm registry 的 packument。 */
const REGISTRY = 'https://registry.npmjs.org'

/**
 * 取该版本在 npm 上的发布时间（Unix 秒）。
 * @returns {Promise<number|null>} 未发布时返回 null。
 */
async function npmPublishTime() {
  try {
    const response = await fetch(`${REGISTRY}/${encodeURIComponent(pkg.name)}`, {
      headers: { accept: 'application/json' },
    })
    if (!response.ok) return null
    const body = await response.json()
    const iso = body?.time?.[pkg.version]
    if (typeof iso !== 'string') return null
    return Math.floor(Date.parse(iso) / 1000)
  } catch {
    return null
  }
}

/**
 * 取当前仓库 HEAD 的 commit sha（40 位小写十六进制）。
 * @returns {string} sha。
 */
function headCommit() {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
}

/**
 * 取当前仓库 HEAD 的提交时间（Unix 秒）。
 * @returns {number} 秒。
 */
function headCommitTime() {
  const iso = execFileSync('git', ['show', '-s', '--format=%cI', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
  return Math.floor(Date.parse(iso) / 1000)
}

/**
 * 取指定版本 tag（vX.Y.Z）指向的 commit sha；不存在时返回空串。
 * @param {string} ver 版本号。
 * @returns {string} sha 或空串。
 */
function tagCommitFor(ver) {
  try {
    return execFileSync('git', ['rev-parse', '--verify', `refs/tags/v${ver}^{commit}`], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return ''
  }
}

/**
 * 取指定 git ref 的提交时间（Unix 秒）。
 * @param {string} ref git ref / commit sha。
 * @returns {number} 秒。
 */
function commitTime(ref) {
  const iso = execFileSync('git', ['show', '-s', '--format=%cI', ref], { cwd: ROOT, encoding: 'utf8' }).trim()
  return Math.floor(Date.parse(iso) / 1000)
}

const npmTime = await npmPublishTime()
const useNpm = !useGit && npmTime !== null
const releaseTagCommit = tagCommitFor(pkg.version)

if (!useNpm && requireRelease && releaseTagCommit === '') {
  console.error(`consult-advisor: refusing to build public market/index.json for unreleased version ${pkg.version} (neither published on npm nor tagged v${pkg.version}).`)
  process.exit(1)
}

const gitTargetRef = releaseTagCommit !== '' ? releaseTagCommit : headCommit()

const version = {
  version: pkg.version,
  publishTimestamp: useNpm ? npmTime : commitTime(gitTargetRef),
  source: useNpm
    ? { type: 'npm', registry: `${REGISTRY}/` }
    : { type: 'git', url: pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '.git'), commit: gitTargetRef },
  engines: { dsh: pkg.engines.dsh },
}

const index = {
  format: 1,
  title: { en: 'DSH Consultant Advisor', zh: 'DSH 顾问模式' },
  description: {
    en: 'The dsh-consult-advisor plugin: a read-only second model that reviews conversation context and returns written advice.',
    zh: 'dsh-consult-advisor 插件：只读的第二个模型，复核对话上下文并给出书面建议。',
  },
  metadata: {
    categories: {
      workflow: { title: { en: 'Workflows & agents', zh: '工作流与协作' } },
    },
    labels: {
      'read-only': { title: { en: 'Read-only reviewer', zh: '只读复核' } },
    },
  },
  plugins: [
    {
      name: pkg.name,
      title: { en: 'Consult advisor', zh: '顾问' },
      description: {
        en: 'Pair any two models as a main model plus an independent advisor. The advisor reviews conversation context (bounded by byte budget and compaction) and only returns written advice; the main model still verifies and delivers.',
        zh: '把任意两个模型组成「主力 + 顾问」搭档。顾问只读对话上下文（按字节预算裁剪/压缩）并给出书面建议，主模型自行核验并完成交付。',
      },
      icon: 'icons/consult-advisor.svg',
      author: pkg.author,
      homepage: pkg.homepage,
      repository: { url: pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '') },
      metadata: {
        category: 'workflow',
        keywords: pkg.keywords,
        labels: ['read-only'],
      },
      versions: [version],
    },
  ],
}

mkdirSync(outDir, { recursive: true })
mkdirSync(resolve(outDir, 'icons'), { recursive: true })
writeFileSync(outIndex, `${JSON.stringify(index, null, 2)}\n`, 'utf8')
copyFileSync(resolve(ROOT, 'icon.svg'), resolve(outDir, 'icons/consult-advisor.svg'))

console.log(
  `consult-advisor: wrote ${outIndex} (source=${version.source.type}, version=${version.version})`,
)
