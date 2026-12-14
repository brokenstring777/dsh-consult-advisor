import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { isPrereleaseVersion, verifyMarketVersionIsolation } from '../scripts/check-index.mjs'

test('预发版本识别与市场索引隔离：预发分支保持稳定索引通过，含预发项一律拒绝', () => {
  assert.equal(isPrereleaseVersion('0.12.0-rc.2'), true)
  assert.equal(isPrereleaseVersion('0.11.2'), false)

  // 预发分支上既有稳定索引保持干净 → 放行，不再诱导把 rc 写进正式索引
  const rcClean = verifyMarketVersionIsolation(['0.11.1'], '0.12.0-rc.2')
  assert.equal(rcClean.ok, true)
  assert.equal(rcClean.mode, 'prerelease_skip')
  assert.equal(rcClean.latest, '0.11.1')

  // 任何分支只要 market/index.json 被写入预发版本 → 坚决拦截
  const rcPolluted = verifyMarketVersionIsolation(['0.12.0-rc.2'], '0.12.0-rc.2')
  assert.equal(rcPolluted.ok, false)
  assert.match(rcPolluted.reason ?? '', /prerelease/i)

  const stablePolluted = verifyMarketVersionIsolation(['0.11.1', '0.12.0-rc.2'], '0.11.1')
  assert.equal(stablePolluted.ok, false)

  // 正式分支保持严格一致检查
  assert.equal(verifyMarketVersionIsolation(['0.11.1'], '0.11.1').ok, true)
  assert.equal(verifyMarketVersionIsolation(['0.11.0'], '0.11.1').ok, false)
})

test('发布与 Pages 工作流具备预发隔离、串行并发、release 依赖 publish 与分支守卫', () => {
  const publishYml = readFileSync(new URL('../.github/workflows/publish.yml', import.meta.url), 'utf8')
  assert.match(publishYml, /^concurrency:/m, 'publish.yml 必须声明 concurrency 防并发竞速')
  assert.match(publishYml, /--tag "\$DIST_TAG"/, 'publish.yml 必须显式传 npm dist-tag')
  assert.match(publishYml, /dist_tag="next"/, '预发版本必须路由到 next')
  assert.match(publishYml, /needs:\s*\[pack,\s*secrets,\s*dependencies,\s*publish\]/, 'release 作业必须依赖 publish 成功')
  assert.match(publishYml, /prerelease:\s*\$\{\{\s*needs\.pack\.outputs\.prerelease == 'true'\s*\}\}/)
  assert.match(publishYml, /refs\/heads\/main/, '手动正式发布必须限制在 refs/heads/main')

  const pagesYml = readFileSync(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8')
  assert.match(pagesYml, /refs\/heads\/main/, 'Pages 部署必须限制在 refs/heads/main')
  assert.match(pagesYml, /prerelease/, 'Pages 部署必须拦截预发版本')

  const buildIndex = readFileSync(new URL('../scripts/build-index.mjs', import.meta.url), 'utf8')
  assert.match(buildIndex, /--allow-prerelease/, 'build-index.mjs 默认必须拒绝预发版本覆写正式索引')
})
