import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from 'semver'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8'))

test('DSH 兼容范围同时接纳 0.3.x 与 0.4.0-rc.1 及之后的 0.4.x', () => {
  const range = pkg.engines.dsh
  for (const version of ['0.3.0-rc.1', '0.3.0-rc.5', '0.4.0-rc.1', '0.4.0']) {
    assert.equal(semver.satisfies(version, range, { includePrerelease: true }), true, `${version} 应满足 engines.dsh=${range}`)
  }
  for (const version of ['0.4.0-alpha.1', '0.5.0-rc.1']) {
    assert.equal(semver.satisfies(version, range, { includePrerelease: true }), false, `${version} 不应满足 engines.dsh=${range}`)
  }
})

test('dsh-tools peer 范围与 engines.dsh 保持同步', () => {
  assert.equal(pkg.peerDependencies['@deepseek-ai/dsh-tools'], pkg.engines.dsh)
  for (const version of ['0.3.0-rc.1', '0.3.0-rc.5', '0.4.0-rc.1', '0.4.0']) {
    assert.equal(semver.satisfies(version, pkg.peerDependencies['@deepseek-ai/dsh-tools'], { includePrerelease: true }), true, `${version} 应满足 dsh-tools peer`)
  }
  for (const version of ['0.4.0-alpha.1', '0.5.0-rc.1']) {
    assert.equal(semver.satisfies(version, pkg.peerDependencies['@deepseek-ai/dsh-tools'], { includePrerelease: true }), false, `${version} 不应满足 dsh-tools peer`)
  }
})
