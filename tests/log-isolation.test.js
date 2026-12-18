/**
 * 回归防线：**离线单测不许写生产日志**。
 *
 * 背景
 * ----
 * 决策日志默认写在 `$DSH_HOME/consult-advisor/decisions.jsonl`，而 `$DSH_HOME`
 * 默认是 `~/.dsh`——与用户的真实日志是同一个文件。曾经发生过一次真实污染：
 * `tests/upgrade.test.js` 调 `apply()` 之后，测试记录（`sessionId: 's-pro'`）
 * 落进了生产日志。后果不只是日志脏了：
 *
 *   - 「每日顾问调用上限」正是从这份日志按本地自然日统计的，
 *     测试记录会占掉用户当天的额度，用户刚设上限就被莫名拦下。
 *
 * 所以这里断言两件事：
 *   1. 会触发 `apply()` 的测试文件**都**先导入了临时 HOME 助手；
 *   2. 真实日志的默认路径落在 `$DSH_HOME` 下，改了 `$DSH_HOME` 就跟着改。
 */

import './helpers/tmp-home.js'

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { createDecisionLog, decisionsPath } from '../src/decision-log.js'

/** 会调用插件 `apply()` 的测试文件（它们必须隔离 HOME）。 */
const APPLYING_TEST_FILES = [
  'upgrade.test.js',
  'plugin.test.js',
  'tool-visibility.test.js',
  'dsh03-events-and-prompt.test.js',
  'dsh-go.test.js',
  'stuck-detector.test.js',
]

test('默认日志路径落在 $DSH_HOME 下（改 HOME 就改路径）', () => {
  const path = decisionsPath()
  const home = process.env.DSH_HOME
  assert.ok(home !== undefined && home !== '', 'DSH_HOME 必须被设置')
  assert.ok(path.startsWith(home), `日志路径应落在 DSH_HOME 下：${path}`)
  assert.ok(path.endsWith(join('consult-advisor', 'decisions.jsonl')))
})

test('调用 apply() 的测试文件都导入了临时 HOME 助手', () => {
  for (const file of APPLYING_TEST_FILES) {
    const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')
    assert.ok(
      source.includes("import './helpers/tmp-home.js'"),
      `${file} 必须导入临时 HOME 助手，否则它会写真实日志`,
    )
    // 助手必须排在任何会加载插件入口的语句之前。
    // 静态 import 与动态 import('../index.js') 都要覆盖到。
    const homeIndex = source.indexOf("import './helpers/tmp-home.js'")
    const staticIndex = source.indexOf("from '../index.js'")
    const dynamicIndex = source.indexOf("import('../index.js')")
    const earliest = Math.min(
      staticIndex < 0 ? Number.MAX_SAFE_INTEGER : staticIndex,
      dynamicIndex < 0 ? Number.MAX_SAFE_INTEGER : dynamicIndex,
    )
    assert.ok(homeIndex < earliest, `${file}: 临时 HOME 助手必须先于插件入口被加载`)
  }
})

test('本测试文件自身不写生产日志', () => {
  // 断言路径不指向用户真实 HOME 即说明隔离成立。
  assert.ok(!decisionsPath().startsWith(join(process.env.USERPROFILE ?? '', '.dsh')))
})

test('隔离守卫：测试进程中 enabled 写入器指向真实全局日志时直接抛错（fail-closed）', () => {
  const realHome = process.env.USERPROFILE ?? homedir()
  const realDshHome = join(realHome, '.dsh')
  const realLog = join(realDshHome, 'consult-advisor', 'decisions.jsonl')
  const prevHome = process.env.DSH_HOME
  const prevReal = process.env.DSH_ADVISOR_REAL_HOME
  try {
    process.env.DSH_HOME = realDshHome
    delete process.env.DSH_ADVISOR_REAL_HOME
    assert.throws(() => createDecisionLog({ enabled: true }), /isolation guard/)
    assert.throws(() => createDecisionLog({ enabled: true, path: realLog }), /isolation guard/)
    assert.doesNotThrow(() => createDecisionLog({ enabled: false }))
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    if (prevReal === undefined) delete process.env.DSH_ADVISOR_REAL_HOME
    else process.env.DSH_ADVISOR_REAL_HOME = prevReal
  }
})

test('隔离守卫：显式临时路径可写，且不触碰全局日志', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ca-iso-'))
  const file = join(dir, 'decisions.jsonl')
  const log = createDecisionLog({ enabled: true, path: file })
  assert.equal(log.append({ kind: 'turn', sessionId: 'iso-test-1', turn: 1, totalSteps: 1 }), true)
  assert.ok(existsSync(file), '临时隔离日志应被写入')
  assert.ok(!resolve(file).toLowerCase().startsWith(resolve(join(homedir(), '.dsh')).toLowerCase() + '\\'))
})

test('所有加载插件入口的测试文件都先导入临时 HOME 助手', () => {
  const dir = fileURLToPath(new URL('.', import.meta.url))
  const offenders = []
  for (const file of readdirSync(dir).filter(name => name.endsWith('.test.js'))) {
    const source = readFileSync(join(dir, file), 'utf8')
    const importsIndex = /from ['"]\.\.\/index\.js['"]/.test(source) || /import\(['"]\.\.\/index\.js['"]\)/.test(source)
    if (!importsIndex) continue
    const homeIndex = source.indexOf("import './helpers/tmp-home.js'")
    const staticIndex = source.indexOf("from '../index.js'")
    const dynamicIndex = source.indexOf("import('../index.js')")
    const earliest = Math.min(
      staticIndex < 0 ? Number.MAX_SAFE_INTEGER : staticIndex,
      dynamicIndex < 0 ? Number.MAX_SAFE_INTEGER : dynamicIndex,
    )
    if (homeIndex < 0 || homeIndex > earliest) offenders.push(file)
  }
  assert.deepEqual(offenders, [], `以下测试文件必须先导入临时 HOME 助手：${offenders.join(', ')}`)
})

test('合成脚本显式隔离 decisionLogPath 且断言不是全局日志', () => {
  const here = fileURLToPath(new URL('.', import.meta.url))
  const dir = resolve(here, '../../audit/synthetic-2026-12-18')
  // The audit directory is a local research workspace, not part of the npm package or CI checkout.
  if (!existsSync(dir)) return
  const globalLog = resolve(homedir(), '.dsh', 'consult-advisor', 'decisions.jsonl').toLowerCase()
  for (const overlay of ['overlay-synth-mock.yml', 'overlay-synth-real.yml', 'overlay-gpt.yml', 'overlay-sdk-gpt.yml']) {
    const text = readFileSync(join(dir, overlay), 'utf8')
    const match = text.match(/^\s*decisionLogPath:\s*['"]?([^'"\r\n]+)['"]?\s*$/m)
    assert.ok(match, `${overlay} 必须设置 decisionLogPath`)
    assert.notEqual(resolve(match[1].trim()).toLowerCase(), globalLog, `${overlay} 的 decisionLogPath 不得是全局日志`)
  }
  for (const script of ['run-synthetic.mjs', 'smoke-tool.mjs', 'ping-sdk.mjs']) {
    const source = readFileSync(join(dir, script), 'utf8')
    assert.match(source, /decisionLogPath/, `${script} 必须校验 decisionLogPath`)
    assert.match(source, /GLOBAL_LOG/, `${script} 必须定义全局日志对照路径`)
    assert.match(source, /refusing to run/, `${script} 必须断言目标不是全局日志`)
  }
})

test('评测宿主脚本统一注入临时 decisionLogPath overlay，断言不是全局日志', () => {
  const here = fileURLToPath(new URL('.', import.meta.url))
  const evalDir = resolve(here, '../evaluation')
  const scripts = [
    'arms.mjs', 'eval-v3.mjs', 'probe-final-review.mjs', 'probe-proactive-fallback.mjs',
    'probe-route-contract.mjs', 'probe-route-failover.mjs', 'probe-route.mjs',
  ]
  for (const script of scripts) {
    const source = readFileSync(join(evalDir, script), 'utf8')
    assert.match(source, /createIsolatedDecisionOverlay\(/, `${script} 必须使用隔离 overlay`)
    assert.match(source, /'--patch',\s*ISOLATED_DECISION\.patch/, `${script} 必须把隔离 overlay 传给宿主`)
  }
  const helper = readFileSync(join(evalDir, 'isolated-decision-log.mjs'), 'utf8')
  assert.match(helper, /refusing to run against the global decision log/)
  assert.match(helper, /decisionLogPath/)
  assert.match(helper, /isolation overlay assertion failed/)
  const ca05 = readFileSync(join(evalDir, 'ca05-skill-ab.mjs'), 'utf8')
  assert.match(ca05, /decisionLogPath/)
  assert.match(ca05, /decisionOverlayPatch/)
})
