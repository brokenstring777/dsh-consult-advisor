/**
 * 测试/合成/评测脚本的统一隔离守卫：为真实宿主进程生成一份只含 `decisionLogPath` 的临时 overlay，
 * 指向系统临时目录下的独立文件，并断言它不是用户全局决策日志。
 *
 * 背景：评测/合成脚本驱动的真实宿主会加载已安装的插件（其源码未必包含本仓库的隔离守卫），
 * 因此必须在 overlay 层显式指定 `decisionLogPath`，不能依赖插件默认路径。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export function createIsolatedDecisionOverlay(label = 'eval') {
  const realHome = process.env.USERPROFILE ?? homedir()
  const globalLog = resolve(realHome, '.dsh', 'consult-advisor', 'decisions.jsonl')
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const target = resolve(tmpdir(), `advisor-${label}-${stamp}.decisions.jsonl`)
  if (target.toLowerCase() === globalLog.toLowerCase()) {
    throw new Error(`refusing to run against the global decision log: ${globalLog}`)
  }
  const patch = resolve(tmpdir(), `advisor-${label}-${stamp}.log-overlay.yml`)
  writeFileSync(
    patch,
    `- id: consult-advisor\n  name: 'dsh-consult-advisor'\n  config:\n    decisionLogPath: ${JSON.stringify(target)}\n`,
    'utf8',
  )
  const text = readFileSync(patch, 'utf8')
  if (!text.includes(JSON.stringify(target)) || text.includes(globalLog)) {
    throw new Error('isolation overlay assertion failed')
  }
  return { patch, target, globalLog }
}
