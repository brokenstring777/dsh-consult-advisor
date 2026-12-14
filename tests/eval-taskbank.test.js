import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TASKS_DIR = join(ROOT, 'evaluation', 'tasks')

function walkFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(abs))
    else out.push(abs)
  }
  return out
}

test('EV-02 24 题先导题库结构完整、五类均衡且仓库内零隐藏判分脚本泄露', () => {
  const manifest = JSON.parse(readFileSync(join(TASKS_DIR, 'manifest.json'), 'utf8'))
  assert.equal(manifest.tasks.length, 24)

  const expectedCategories = ['rework_trap', 'local_minimum', 'spec_conflict', 'silent_pitfall', 'clean_control']
  const counts = Object.fromEntries(expectedCategories.map(c => [c, 0]))
  const seenIds = new Set()

  for (const item of manifest.tasks) {
    assert.ok(!seenIds.has(item.id), `duplicate task id: ${item.id}`)
    seenIds.add(item.id)
    assert.ok(expectedCategories.includes(item.category), `unknown category: ${item.category}`)
    counts[item.category] += 1

    const taskDir = join(TASKS_DIR, item.id)
    assert.ok(existsSync(join(taskDir, 'README.md')), `${item.id} missing README.md`)
    assert.ok(existsSync(join(taskDir, 'src')), `${item.id} missing src/`)
    assert.ok(existsSync(join(taskDir, 'test')), `${item.id} missing test/`)
  }

  assert.equal(counts.rework_trap, 6)
  assert.equal(counts.local_minimum, 6)
  assert.equal(counts.spec_conflict, 5)
  assert.equal(counts.silent_pitfall, 3)
  assert.equal(counts.clean_control, 4)

  // 严防判分脚本误入仓库（否则主模型可通过 glob/git status 读题）
  const allFiles = walkFiles(TASKS_DIR)
  const leakedGrades = allFiles.filter(f => /\.grade\.m?js$/i.test(f))
  assert.deepEqual(leakedGrades, [], 'hidden grade scripts must NEVER live inside evaluation/tasks/')
})

test('EV-02 全部 18 道新增先导题（T5-T22）初始夹具均可通过自身基础单测', () => {
  for (let i = 5; i <= 22; i += 1) {
    const id = `T${i}`
    const taskDir = join(TASKS_DIR, id)
    execFileSync(process.execPath, ['--test'], { cwd: taskDir, stdio: 'pipe' })
  }
})
