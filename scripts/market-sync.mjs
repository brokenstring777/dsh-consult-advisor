#!/usr/bin/env node
/**
 * 插件多市场同步（CI 与本地共用）。
 *
 * 发版后做三件事：
 *   1. 等 npm 上出现 package.json 的 version（registry 传播有 1–2 分钟延迟）；
 *   2. 重建并校验 market/index.json，让 source 从 git 切到 npm；
 *   3. 线上核验 Pages 索引是否已指向新版本（--no-remote-verify 可跳过）；
 *   4. 输出各社区市场的提交/核验材料（dshopen、dshmarketplace、awesome）。
 *
 * 用法：
 *   node scripts/market-sync.mjs                    # 完整同步，材料打到 stdout
 *   node scripts/market-sync.mjs --out FILE.md      # 材料写入文件
 *   node scripts/market-sync.mjs --check-only       # 只核验，不改索引
 *   node scripts/market-sync.mjs --no-wait          # 不等 npm 传播，只查一次
 *   node scripts/market-sync.mjs --no-remote-verify # 不核验 Pages 线上索引
 *   node scripts/market-sync.mjs --require-remote   # 线上核验失败时以非零码退出（CI 用）
 *
 * 环境变量：NPM_REGISTRY（默认 https://registry.npmjs.org）、
 *          MARKET_INDEX_URL（默认本项目 GitHub Pages 索引地址）。
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))

const REGISTRY = process.env.NPM_REGISTRY || 'https://registry.npmjs.org'
const REPO = 'raj601822-debug/dsh-consult-advisor'
const DEFAULT_INDEX_URL = 'https://raj601822-debug.github.io/dsh-consult-advisor/index.json'
const INDEX_URL = process.env.MARKET_INDEX_URL || DEFAULT_INDEX_URL

const args = process.argv.slice(2)
const checkOnly = args.includes('--check-only')
const noWait = args.includes('--no-wait')
const noRemoteVerify = args.includes('--no-remote-verify')
const requireRemote = args.includes('--require-remote')
const skipGitHeadCheck = args.includes('--skip-git-head-check')
const outAt = args.indexOf('--out')
const outFile = outAt >= 0 ? resolve(ROOT, args[outAt + 1]) : null

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

/**
 * 校验 npm packument 是否已真实发布目标版本，防止两类假绿：
 *   1. 目标版本在 npm 上根本不存在；
 *   2. 同号假绿：忘记 bump 版本号时，npm 上已存在的同名版本实际对应更早的 gitHead。
 * @param {object} body npm packument JSON。
 * @param {string} expectedVersion 目标版本号（package.json.version）。
 * @param {{localGitHead?: string}} [options] 可选本地 git HEAD 哈希。
 * @returns {{ok: boolean, reason?: string, publishedAt?: string, latest?: string, remoteGitHead?: string}}
 */
export function verifyNpmPublishedVersion(body, expectedVersion, options = {}) {
  const versionEntry = body?.versions?.[expectedVersion]
  const publishedAt = body?.time?.[expectedVersion]
  if (!versionEntry || typeof publishedAt !== 'string') {
    return { ok: false, reason: `version ${expectedVersion} absent on npm` }
  }
  const remoteGitHead = typeof versionEntry.gitHead === 'string' ? versionEntry.gitHead.trim() : ''
  const localGitHead = typeof options?.localGitHead === 'string' ? options.localGitHead.trim() : ''
  if (localGitHead !== '' && remoteGitHead !== '' && remoteGitHead !== localGitHead) {
    return {
      ok: false,
      reason: `same-version gitHead mismatch (npm=${remoteGitHead.slice(0, 7)}, local=${localGitHead.slice(0, 7)}) — bump package.json version before releasing`,
      remoteGitHead,
    }
  }
  return {
    ok: true,
    publishedAt,
    latest: body?.['dist-tags']?.latest,
    ...(remoteGitHead === '' ? {} : { remoteGitHead }),
  }
}

function readLocalGitHead() {
  if (skipGitHeadCheck) return ''
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

function run(scriptArgs) {
  return execFileSync(process.execPath, scriptArgs, { cwd: ROOT, encoding: 'utf8' })
}

async function packument() {
  const response = await fetch(`${REGISTRY}/${encodeURIComponent(pkg.name)}`, {
    headers: { accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`npm packument returned HTTP ${response.status}`)
  return response.json()
}

async function waitForNpm(localGitHead) {
  const deadline = Date.now() + (noWait ? 0 : 5 * 60_000)
  let lastIssue = ''
  while (true) {
    const body = await packument()
    const check = verifyNpmPublishedVersion(body, pkg.version, { localGitHead })
    if (check.ok) {
      return { publishedAt: check.publishedAt, latest: check.latest }
    }
    lastIssue = check.reason ?? `version ${pkg.version} absent`
    // 同号但 gitHead 不匹配不会靠等待自动修复，直接报错退出防止假绿。
    if (lastIssue.includes('gitHead mismatch') || Date.now() >= deadline || noWait) {
      throw new Error(
        `${pkg.name}@${pkg.version} failed npm verification on ${REGISTRY} (${lastIssue}); ` +
          'wait for npm propagation or run this after bumping version and publishing',
      )
    }
    process.stdout.write(`consult-advisor: waiting for npm ${pkg.version} ...\n`)
    await sleep(10_000)
  }
}

async function main() {
  const localGitHead = readLocalGitHead()
  const npm = await waitForNpm(localGitHead)
  if (npm.latest !== pkg.version) {
    process.stderr.write(
      `consult-advisor: warning: npm dist-tags.latest=${npm.latest ?? '(none)'} but package.json=${pkg.version}\n`,
    )
  }

  if (!checkOnly) process.stdout.write(run(['scripts/build-index.mjs']))
  process.stdout.write(run(['scripts/check-index.mjs', INDEX_URL]))

  /**
   * 线上核验：Pages 索引是否已经指向本次版本。Pages 部署有延迟，重试几次。
   * @returns {Promise<{ok: boolean, detail: string, skipped?: boolean}>}
   */
  async function verifyRemoteIndex() {
    if (noRemoteVerify) return { ok: false, detail: '已用 --no-remote-verify 跳过', skipped: true }
    const attempts = 6
    for (let i = 1; i <= attempts; i++) {
      try {
        const response = await fetch(INDEX_URL, { headers: { accept: 'application/json', 'cache-control': 'no-cache' } })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const index = await response.json()
        const plugin = index?.plugins?.find((p) => p.name === pkg.name)
        const versions = (plugin?.versions ?? []).map((v) => v.version)
        const latest = versions.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)
        const source = (plugin?.versions ?? []).find((v) => v.version === latest)?.source?.type
        // git source 与 npm source 都是合法可安装的安装目标；核验只要求线上指向本次版本。
        if (latest === pkg.version) {
          return { ok: true, detail: `${latest} (source=${source ?? '(none)'})` }
        }
        process.stdout.write(
          `consult-advisor: remote index still at ${latest ?? '(none)'} source=${source ?? '(none)'} (attempt ${i}/${attempts})\n`,
        )
      } catch (error) {
        process.stdout.write(`consult-advisor: remote index fetch failed: ${error?.message ?? error} (attempt ${i}/${attempts})\n`)
      }
      if (i < attempts) await sleep(10_000)
    }
    return { ok: false, detail: 'Pages 索引未在新版本发布后指向本次版本（检查 pages.yml 是否已随 main 提交部署）' }
  }

  const remote = await verifyRemoteIndex()
  if (!remote.ok && !remote.skipped) {
    const message = `consult-advisor: 线上索引核验未通过：${remote.detail}`
    if (requireRemote) throw new Error(message)
    process.stderr.write(`${message}（仅警告；加 --require-remote 可让 CI 失败）\n`)
  }
  const remoteLine = remote.skipped
    ? `- [ ] GitHub Pages 线上索引核验：${remote.detail}`
    : `- [${remote.ok ? 'x' : ' '}] GitHub Pages 线上索引核验：${remote.detail}`

  const tag = `v${pkg.version}`
  const npmPage = `https://www.npmjs.com/package/${pkg.name}/v/${pkg.version}`
  const tarball = `${REGISTRY.replace(/\/$/, '')}/${pkg.name}/-/${pkg.name}-${pkg.version}.tgz`
  const releaseUrl = `https://github.com/${REPO}/releases/tag/${tag}`
  const compareUrl = `https://github.com/${REPO}/releases`
  const generatedAt = new Date().toISOString()

  const issueBody = [
    `插件名：\`${pkg.name}\` / \`${tag}\``,
    `npm：${npmPage}`,
    `自有市场索引：${INDEX_URL}`,
    `仓库：https://github.com/${REPO}`,
    `兼容范围：\`engines.dsh = ${pkg.engines.dsh}\``,
    '',
    '简介：主力模型 + 独立顾问模型，顾问只读对话上下文并给出书面建议，主模型核验后交付。',
    '',
    '仓库已声明 `dsh.bundle`，索引符合 DSH plugin market format 1，已通过 `scripts/check-index.mjs` 校验。',
  ].join('\n')

  const checklist = `# ${pkg.name}@${pkg.version} 市场同步材料

生成时间：${generatedAt}

## 事实源
- npm 包：${npmPage}
- tarball：${tarball}
- GitHub Release：${releaseUrl}
- 全部 Release：${compareUrl}
- 自有索引：${INDEX_URL}

## 自动链路状态
- [x] npm 发布（已确认 \`${pkg.version}\` 可见于 registry；Publish workflow，OIDC/provenance）
- [x] 本地 \`market/index.json\` 重建并通过 DSH 官方校验器
${remoteLine}
- [ ] 社区市场收录（见下）

> 说明：自有 Pages 索引由 pages.yml 在 main push 时发布（那一刻 npm 可能还没该版本，
> 会写成 git source，同样可安装）。要让索引显示 npm source，把本地重建后的
> \`market/index.json\` 提交到 main，pages.yml 会重新部署。

## 开放插件市场 dshopen.org
仓库：https://github.com/polang233/dsh-plugin-index
建议标题：\`收录申请：${pkg.name}@${pkg.version}\`
建议正文：

\`\`\`markdown
${issueBody}
\`\`\`

## DSH Marketplace（dshmarketplace.dev）
自动收录条件：仓库公开、npm 包存在、topic 含 \`dsh-plugin\`、提交数 ≥ 10。
核验：搜索 \`${pkg.name}\`；24 小时内未出现再检查 topic 与 npm 包可见性。

## awesome-dsh-plugin
仓库：https://github.com/awesome-dsh-plugin/awesome-dsh-plugin
PR 标题：\`Add ${pkg.name} ${tag}\`
正文沿用上面的收录信息。仓库已满 1 天，CI 会自动重跑硬性检查，无需重提 PR。

## 验收命令
\`\`\`bash
npm view ${pkg.name} --registry=https://registry.npmjs.org/
curl -fsSL ${INDEX_URL}
dsh plugin --profile scratch-verify add ${pkg.name}@${pkg.version}
\`\`\`
`

  if (outFile) {
    mkdirSync(dirname(outFile), { recursive: true })
    writeFileSync(outFile, checklist, 'utf8')
    process.stdout.write(`consult-advisor: wrote ${outFile}\n`)
  } else {
    process.stdout.write(checklist)
  }
}

const isMain = typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  await main()
}
