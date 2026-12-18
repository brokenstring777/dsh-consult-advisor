/**
 * O5 守卫：宿主 peerDependencies 契约、去重依赖声明与发布包产物防膨胀检查。
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function listJsFiles(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) out.push(...listJsFiles(full))
    else if (name.endsWith('.js') || name.endsWith('.mjs')) out.push(full)
  }
  return out
}

function packageNameOf(specifier) {
  if (specifier.startsWith('node:') || specifier.startsWith('.') || specifier.startsWith('/')) return null
  if (specifier.startsWith('@')) {
    const parts = specifier.split('/')
    return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier
  }
  return specifier.split('/')[0]
}

function collectRuntimeImports(filePaths) {
  const specs = new Map()
  const staticImportRe = /(?:^|\n)\s*(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g
  const dynamicImportRe = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const file of filePaths) {
    const raw = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\n)\s*\/\/.*$/gm, '$1')
    for (const re of [staticImportRe, dynamicImportRe]) {
      re.lastIndex = 0
      let match
      while ((match = re.exec(raw)) !== null) {
        const pkg = packageNameOf(match[1])
        if (!pkg) continue
        if (!specs.has(pkg)) specs.set(pkg, new Set())
        specs.get(pkg).add(file.slice(ROOT.length + 1).replace(/\\/g, '/'))
      }
    }
  }
  return specs
}

test('O5 守卫：运行时导入的外部/宿主包均在 peerDependencies 或 dependencies 声明，且无重复声明', () => {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))
  const lock = JSON.parse(readFileSync(resolve(ROOT, 'package-lock.json'), 'utf8'))
  const deps = pkg.dependencies ?? {}
  const peers = pkg.peerDependencies ?? {}

  // 1. 不允许 dependencies 与 peerDependencies 重复声明同名包（如 @deepseek-ai/schemastery）
  const duplicates = Object.keys(deps).filter(name => Object.hasOwn(peers, name))
  assert.deepEqual(duplicates, [], `dependencies 与 peerDependencies 不得重复声明: ${duplicates.join(', ')}`)
  assert.equal(Object.hasOwn(deps, '@deepseek-ai/schemastery'), false, '@deepseek-ai/schemastery 仅应保留在 peerDependencies')
  assert.ok(typeof peers['@deepseek-ai/schemastery'] === 'string' && peers['@deepseek-ai/schemastery'].length > 0)

  // 2. 扫描 index.js / client.js / src/**/*.js 全部运行时静态与动态导入
  const runtimeFiles = [
    resolve(ROOT, 'index.js'),
    resolve(ROOT, 'client.js'),
    ...listJsFiles(resolve(ROOT, 'src')),
  ]
  const imported = collectRuntimeImports(runtimeFiles)
  const declared = new Set([...Object.keys(deps), ...Object.keys(peers)])
  const undeclared = [...imported.entries()]
    .filter(([name]) => !declared.has(name))
    .map(([name, files]) => `${name} (${[...files].join(', ')})`)
  assert.deepEqual(undeclared, [], `发现未声明的运行时外部依赖: ${undeclared.join('; ')}`)

  // 3. 宿主前端注入包不得误写进 dependencies
  const injected = Array.isArray(pkg.dsh?.client?.inject) ? pkg.dsh.client.inject : []
  const leakedInjects = injected.filter(name => Object.hasOwn(deps, name))
  assert.deepEqual(leakedInjects, [], `dsh.client.inject 宿主包不得写入 dependencies: ${leakedInjects.join(', ')}`)

  // 4. package-lock.json 根条目与 package.json 保持一致（确保 npm ci --ignore-scripts 稳定）
  const rootLock = lock.packages?.[''] ?? {}
  assert.deepEqual(rootLock.dependencies ?? {}, deps)
  assert.deepEqual(rootLock.peerDependencies ?? {}, peers)
})

test('O5 守卫：package.json files 清单不含构建源与内部文档脚本，且覆盖全部运行入口', () => {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))
  const files = Array.isArray(pkg.files) ? pkg.files : []

  for (const forbidden of ['client-src', 'docs', 'scripts', 'tests', 'evaluation', 'audit']) {
    assert.equal(files.includes(forbidden), false, `发布包 files 不应包含冗余目录: ${forbidden}`)
  }
  for (const required of ['index.js', 'client.js', 'src', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'README.md', 'LICENSE']) {
    assert.equal(files.includes(required), true, `发布包 files 缺少必需条目: ${required}`)
  }
})
