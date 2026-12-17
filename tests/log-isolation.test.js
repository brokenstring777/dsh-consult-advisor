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
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { decisionsPath } from '../src/decision-log.js'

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
