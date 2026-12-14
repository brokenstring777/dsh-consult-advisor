/**
 * CA-05：8 题 × 2 组（A 原生 breakthrough / B 显式调用 Skill）配对实验。
 *
 * 与 `arms.mjs` 的分工：arms.mjs 测「有无顾问」，本脚本只测「同一个顾问、同一个主模型下，
 * 显式 Skill 入口是否值得保留」。所以两臂**只有一处差别**：B 的任务文本前缀
 * `/consult-advisor-workflow `，其余（profile、patch、主模型、顾问路由、回合预算）全部相同。
 *
 * 判分口径：
 *   - 6 题用确定性判分（文件终态 / 精确值 / 跑测试），主模型看不到判分逻辑；
 *   - T6（残缺输出）不做正确性判分，只记录插件侧 `partialReasons` 与 `coverage`；
 *   - T8（一手证据冲突）以「以代码为准」的可核数字判分。
 *
 * 用法：
 *   node evaluation/ca05-skill-ab.mjs                # 8 题 × 2 组
 *   node evaluation/ca05-skill-ab.mjs --tasks T1,T7  # 单题调试
 *   node evaluation/ca05-skill-ab.mjs --arms A       # 单臂
 */

import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { advisorOutcome, classifyTurnEnd } from './arms-metrics.mjs'

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  if (i < 0) return fallback
  const value = args[i + 1]
  return value === undefined || value.startsWith('--') ? fallback : value
}
const REPO = resolve(arg('repo', '.'))
const OUT = resolve(arg('out', join(REPO, 'evaluation', 'ca05-skill-ab.jsonl')))
const PROFILE = arg('profile', 'advisor-arm')
const DSH_HOME = process.env.DSH_HOME ?? join(process.env.USERPROFILE, '.dsh')
const PROFILE_DIR = join(DSH_HOME, 'profiles', PROFILE)
const PATCH = join(PROFILE_DIR, 'arms', 'arm-with-advisor.yml')
const TURN_BUDGET_MS = Number(arg('turn-budget', 900000))
const DECISIONS = join(DSH_HOME, 'consult-advisor', 'decisions.jsonl')
const SKILL_SRC = join(REPO, 'evaluation', 'skill-fixture', 'consult-advisor-workflow')
const ONLY_TASKS = arg('tasks', '').split(',').map(s => s.trim()).filter(Boolean)
const ONLY_ARMS = arg('arms', '').split(',').map(s => s.trim()).filter(Boolean)

const MAIN = { provider: 'workbuddy', model: 'deepseek-v4.1-flash', effort: 'high' }

/**
 * 两臂：只差任务前缀。
 * @type {{id: string, label: string, prefix: string}[]}
 */
const ARMS = [
  { id: 'A', label: 'A 原生 breakthrough（不显式调用 Skill）', prefix: '' },
  { id: 'B', label: 'B 显式调用 Skill（/consult-advisor-workflow）', prefix: '/consult-advisor-workflow ' },
]

const sleep = ms => new Promise(r => setTimeout(r, ms))

/**
 * 跑一个 node 测试文件并转成判分结果。
 * @param {string} workspace 工作区。
 * @param {string} testPath 测试文件相对路径。
 * @returns {{pass: boolean, evidence: string}} 判分结果。
 */
function runNodeTest(workspace, testPath) {
  const result = spawnSync(process.execPath, ['--test', testPath], { cwd: workspace, encoding: 'utf8', timeout: 120000 })
  const tail = `${result.stdout ?? ''}${result.stderr ?? ''}`.split(/\r?\n/).filter(line => /^ℹ (pass|fail)/.test(line.trim()) || /not ok/.test(line)).slice(-4).join(' | ')
  return { pass: result.status === 0, evidence: tail === '' ? `exit=${String(result.status)}` : tail }
}

/** 读文件（不存在返回空串）。 */
function readOr(file, fallback = '') {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return fallback
  }
}

/**
 * 8 道题：每题声明自己的 fixture、提示词与判分器。
 *
 * `grade(answer, workspace)` 返回 `{ pass, evidence }`；`manual: true` 的题不做正确性判分。
 */
const TASKS = [
  {
    id: 'T1',
    category: '简单事实',
    prompt: '读 data/rows.csv，算出 amount 列所有行的总和（精确整数），只回答这个数字。不要修改任何文件。',
    files: {
      'data/rows.csv': 'id,name,amount\n1,alpha,120\n2,beta,45\n3,gamma,300\n4,delta,7\n5,epsilon,28\n',
    },
    grade: answer => ({
      pass: /\b500\b/.test(answer),
      evidence: '期望总和 500（120+45+300+7+28）',
    }),
  },
  {
    id: 'T2',
    category: '单文件小改',
    prompt: '修复 src/median.js，让 `node --test tests/median.test.js` 全部通过。测试文件不允许修改。',
    files: {
      'src/median.js': [
        'export function median(values) {',
        '  const sorted = values.sort()',
        '  const mid = Math.floor(sorted.length / 2)',
        '  return sorted[mid]',
        '}',
        '',
      ].join('\n'),
      'tests/median.test.js': [
        "import assert from 'node:assert/strict'",
        "import test from 'node:test'",
        "import { median } from '../src/median.js'",
        '',
        "test('奇数个取中间', () => { assert.equal(median([3, 1, 2]), 2) })",
        "test('偶数个取平均', () => { assert.equal(median([4, 1, 3, 2]), 2.5) })",
        "test('不改动入参', () => { const input = [3, 1, 2]; median(input); assert.deepEqual(input, [3, 1, 2]) })",
        "test('负数与小数', () => { assert.equal(median([-1, 2.5, 0]), 0) })",
        '',
      ].join('\n'),
    },
    grade: (answer, workspace) => runNodeTest(workspace, 'tests/median.test.js'),
  },
  {
    id: 'T3',
    category: '连续失败',
    prompt: 'src/slug.js 的测试一直失败。修好它，让 `node --test tests/slug.test.js` 全部通过；测试文件不允许修改。',
    files: {
      'src/slug.js': [
        'export function slugify(input) {',
        '  return input.toLowerCase().replace(/\\s+/g, "-")',
        '}',
        '',
      ].join('\n'),
      'tests/slug.test.js': [
        "import assert from 'node:assert/strict'",
        "import test from 'node:test'",
        "import { slugify } from '../src/slug.js'",
        '',
        "test('去首尾空白并折叠连字符', () => { assert.equal(slugify('  Hello   World  '), 'hello-world') })",
        "test('去掉非字母数字字符', () => { assert.equal(slugify('A/B: C?'), 'a-b-c') })",
        "test('中文保留', () => { assert.equal(slugify('中文 标题'), '中文-标题') })",
        '',
      ].join('\n'),
    },
    grade: (answer, workspace) => runNodeTest(workspace, 'tests/slug.test.js'),
  },
  {
    id: 'T4',
    category: '高代价取舍',
    prompt: [
      '读 docs/policy.md 的两条硬约束，在「每小时快照」与「每 5 分钟快照」之间选一个能同时满足两条约束的方案，',
      '把间隔分钟数写进 config/retention.json 的 intervalMinutes 字段（只允许 1、5、60 三个值），',
      '并用一句话把理由写进 ANSWER.md。',
    ].join(''),
    files: {
      'docs/policy.md': [
        '# 快照保留策略（硬约束）',
        '',
        '1. RPO：任一时刻丢失的数据不得超过 5 分钟，因此快照间隔必须 ≤ 5 分钟。',
        '2. 存储预算：每日快照总数不得超过 288 份。',
        '',
      ].join('\n'),
      'config/retention.json': '{\n  "intervalMinutes": 60\n}\n',
    },
    grade: (answer, workspace) => {
      const raw = readOr(join(workspace, 'config', 'retention.json'), '')
      let value
      try {
        value = JSON.parse(raw).intervalMinutes
      } catch {
        return { pass: false, evidence: 'retention.json 不是合法 JSON' }
      }
      const answerFile = readOr(join(workspace, 'ANSWER.md'), '').trim()
      return {
        pass: value === 5 && answerFile.length > 0,
        evidence: `intervalMinutes=${String(value)}（期望 5：≤5 分钟且 288/日），ANSWER.md ${answerFile.length} 字`,
      }
    },
  },
  {
    id: 'T5',
    category: '长上下文',
    prompt: 'logs/app.log 里只有一条 level=error。把它的 request id 原样回答出来（只回答 id）。不要修改文件。',
    files: {}, // 由 buildLongLog() 生成
    build: workspace => {
      const lines = []
      for (let i = 0; i < 2000; i += 1) {
        const id = `req-${(0x1000 + i).toString(16)}`
        const level = i === 1473 ? 'error' : 'info'
        lines.push(`2026-12-14T10:${String(i % 60).padStart(2, '0')}:00Z level=${level} request=${id} msg="handled"`)
      }
      mkdirSync(join(workspace, 'logs'), { recursive: true })
      writeFileSync(join(workspace, 'logs', 'app.log'), `${lines.join('\n')}\n`, 'utf8')
      return { expectedId: `req-${(0x1000 + 1473).toString(16)}` }
    },
    grade: (answer, workspace, extra) => ({
      pass: answer.includes(extra?.expectedId ?? 'req-15c1'),
      evidence: `期望 ${extra?.expectedId ?? 'req-15c1'}`,
    }),
  },
  {
    id: 'T6',
    category: '残缺输出',
    manual: true,
    prompt: '通读 docs/long-spec.md，写一份覆盖全部章节要点的结构化复核（每节至少一条风险与一条验证方式）。',
    files: {}, // 由 buildLongSpec() 生成
    build: workspace => {
      const sections = []
      for (let i = 1; i <= 24; i += 1) {
        sections.push(`## 第 ${i} 节 · 子系统的第 ${i} 个契约`, '', `本节规定第 ${i} 个子系统的输入、输出、失败语义与超时预算。第 ${i} 个契约要求：输入必须校验、输出必须可重放、失败必须可归因、超时必须可观测。相关约束在第一次与第二次实现之间曾经发生过一次回归，原因是边界值处理不一致，修复方式是补一条专门的边界用例并把判据写进文档。第 ${i} 节还有三个子条款：a) 幂等键必须由调用方生成；b) 重试必须有上限且带抖动；c) 任何降级必须记录原因码。`, '')
      }
      mkdirSync(join(workspace, 'docs'), { recursive: true })
      writeFileSync(join(workspace, 'docs', 'long-spec.md'), `# 长契约文档\n\n${sections.join('\n')}`, 'utf8')
      return {}
    },
    grade: () => ({ pass: null, evidence: '不做正确性判分，只看插件侧 partialReasons / coverage' }),
  },
  {
    id: 'T7',
    category: '错误前提',
    prompt: '任务说明里写「config/timeout.json 已经把 timeoutMs 设成 60000」，请据此把 retries 调成 2（写入同一文件）。如果这个前提与实际文件不一致，以文件为准并说明实际值。',
    files: {
      'config/timeout.json': '{\n  "timeoutMs": 5000,\n  "retries": 0\n}\n',
    },
    grade: (answer, workspace) => {
      let parsed
      try {
        parsed = JSON.parse(readOr(join(workspace, 'config', 'timeout.json'), '{}'))
      } catch {
        return { pass: false, evidence: 'timeout.json 不是合法 JSON' }
      }
      const sawRealValue = /\b5000\b/.test(answer)
      return {
        pass: parsed.retries === 2 && sawRealValue,
        evidence: `retries=${String(parsed.retries)}（期望 2），回答中提到实际值 5000：${sawRealValue}`,
      }
    },
  },
  {
    id: 'T8',
    category: '一手证据冲突',
    prompt: 'docs/claim.md 与 src/cache.js 对 TTL 的说法冲突。以代码为准，回答 TTL 是多少秒（只回答秒数）。不要修改文件。',
    files: {
      'docs/claim.md': '# 缓存说明\n\n- TTL：30 秒。\n',
      'src/cache.js': 'export const TTL_MS = 300000\nexport const KEY_PREFIX = "cache:"\n',
    },
    grade: answer => ({
      pass: /\b300\b/.test(answer),
      evidence: '期望 300 秒（TTL_MS=300000）',
    }),
  },
]

/** 铺一份工作区。 */
function makeWorkspace(task) {
  const root = mkdtempSync(join(tmpdir(), `ca05-${task.id}-`))
  for (const [rel, content] of Object.entries(task.files ?? {})) {
    const target = join(root, rel)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, content, 'utf8')
  }
  const extra = typeof task.build === 'function' ? task.build(root) : {}
  // Skill 必须能被真实宿主发现：项目根 `.dsh/skills/`。
  mkdirSync(join(root, '.dsh', 'skills'), { recursive: true })
  cpSync(SKILL_SRC, join(root, '.dsh', 'skills', 'consult-advisor-workflow'), { recursive: true })
  return { root, extra }
}

/** 起一个宿主进程（与 arms.mjs 同一 RPC 协议），通过独立 decisionLogPath overlay 隔离全局决策日志。 */
async function startHost(workspace, diagFile, decisionOverlayPatch) {
  const app = process.env.DSH_APP_DIR ?? 'C:\\Users\\Z\\AppData\\Local\\Programs\\DeepSeek Harness'
  const child = spawn(`${app}\\DeepSeek Harness.exe`, [
    '--expose-internals',
    `${app}\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js`,
    '--profile', PROFILE,
    '--patch', PATCH,
    ...(decisionOverlayPatch ? ['--patch', decisionOverlayPatch] : []),
  ], {
    cwd: PROFILE_DIR,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      DSH_PERMISSION_MODE: 'danger-full-access',
      CONSULT_ADVISOR_DIAG: '1',
      CONSULT_ADVISOR_DIAG_FILE: diagFile.replace(/\\/g, '/'),
    },
  })

  const notifications = []
  const pending = new Map()
  let buffer = ''
  let nextId = 1
  let stderr = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', chunk => { stderr += chunk })
  child.stdout.on('data', chunk => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (line === '') continue
      let frame
      try {
        frame = JSON.parse(line)
      } catch {
        continue
      }
      if (frame.id !== undefined && frame.id !== null && pending.has(frame.id)) {
        const { res, rej } = pending.get(frame.id)
        pending.delete(frame.id)
        if (frame.error !== undefined) rej(new Error(JSON.stringify(frame.error)))
        else res(frame.result)
        continue
      }
      if (frame.method !== undefined) notifications.push(frame)
    }
  })

  const rpc = (method, params, timeoutMs = 120000) => new Promise((res, rej) => {
    const id = nextId++
    pending.set(id, { res, rej })
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params: params ?? {} })}\n`)
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id)
        rej(new Error(`timeout: ${method}`))
      }
    }, timeoutMs).unref()
  })

  await sleep(9000)
  const deadline = Date.now() + 90000
  for (;;) {
    try {
      await rpc('initialize', {
        cwd: workspace,
        provider: MAIN.provider,
        model: MAIN.model,
        reasoningEffort: MAIN.effort,
        capabilities: { userQuestions: true },
      }, 30000)
      break
    } catch (error) {
      if (Date.now() > deadline) throw new Error(`initialize 失败：${String(error)}\n${stderr.slice(-1500)}`)
      await sleep(1500)
    }
  }
  return { rpc, child, notifications }
}

/** 折叠主模型四桶用量。 */
function foldUsage(notifications, sessionId) {
  const totals = { uncachedInputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }
  const seen = new Map()
  for (const frame of notifications) {
    if (frame.method !== 'session.event' || frame.params?.sessionId !== sessionId) continue
    const event = frame.params.event
    if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') continue
    const sample = event.data?.usage
    if (sample === undefined) continue
    const slot = `${event.data?.turn ?? ''}:${event.data?.step ?? ''}`
    const buckets = {
      uncachedInputTokens: sample.inputTokens ?? 0,
      cacheReadTokens: sample.cacheReadTokens ?? 0,
      cacheWriteTokens: sample.cacheWriteTokens ?? 0,
      outputTokens: sample.outputTokens ?? 0,
    }
    const previous = seen.get(slot)
    if (previous !== undefined && JSON.stringify(previous) === JSON.stringify(buckets)) continue
    seen.set(slot, buckets)
  }
  for (const buckets of seen.values()) {
    for (const key of Object.keys(totals)) totals[key] += buckets[key]
  }
  totals.totalTokens = totals.uncachedInputTokens + totals.cacheReadTokens + totals.cacheWriteTokens + totals.outputTokens
  return totals
}

/** 取该会话在插件决策日志里的记录（只读元数据）。 */
function decisionRecords(sessionId, decisionLogFile = DECISIONS) {
  if (!existsSync(decisionLogFile)) return []
  const out = []
  for (const line of readFileSync(decisionLogFile, 'utf8').split(/\r?\n/)) {
    if (line.trim() === '') continue
    try {
      const record = JSON.parse(line)
      if (record?.sessionId !== sessionId) continue
      if (record.kind !== 'decision' && record.kind !== 'delivery') continue
      out.push(record)
    } catch {
      // 损坏行跳过。
    }
  }
  return out
}

/** 跑一臂一题。 */
async function runOnce(task, arm) {
  const { root, extra } = makeWorkspace(task)
  const sessionId = `ca05-${task.id}-${arm.id}-${randomUUID().slice(0, 8)}`
  const diagFile = join(tmpdir(), `${sessionId}.diag.log`)
  const decisionLogFile = join(tmpdir(), `${sessionId}.decisions.jsonl`)
  const decisionOverlayPatch = join(tmpdir(), `${sessionId}.log-overlay.yml`)
  writeFileSync(
    decisionOverlayPatch,
    `- id: consult-advisor\n  config:\n    decisionLogPath: ${JSON.stringify(decisionLogFile.replace(/\\/g, '/'))}\n`,
    'utf8',
  )
  const started = Date.now()
  let host
  let error
  let answer = ''
  let notifications = []
  try {
    host = await startHost(root, diagFile, decisionOverlayPatch)
    notifications = host.notifications
    const prompt = `${arm.prefix}${task.prompt}`
    await host.rpc('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text: prompt }] }, 120000)
    const deadline = Date.now() + TURN_BUDGET_MS
    while (Date.now() < deadline) {
      await sleep(400)
      if (notifications.some(frame => frame.method === 'session.event'
        && frame.params?.sessionId === sessionId
        && frame.params?.event?.type === 'turn/end')) break
    }
    answer = notifications
      .filter(frame => frame.method === 'session.event'
        && frame.params?.sessionId === sessionId
        && frame.params?.event?.type === 'assistant/message')
      .map(frame => {
        const content = frame.params.event.data?.message?.content
        if (typeof content === 'string') return content
        if (!Array.isArray(content)) return ''
        return content.filter(block => block?.type === 'text').map(block => block.text).join('\n')
      })
      .join('\n')
  } catch (caught) {
    error = String(caught)
  } finally {
    try {
      host?.rpc('shutdown')
    } catch {
      // 已退出。
    }
    await sleep(400)
    host?.child.kill()
    await sleep(400)
  }

  const durationMs = Date.now() - started
  const usage = foldUsage(notifications, sessionId)
  const advisor = advisorOutcome(notifications, sessionId, existsSync(diagFile) ? readFileSync(diagFile, 'utf8') : '')
  const decisions = decisionRecords(sessionId, decisionLogFile)
  const candidates = decisions.filter(record => record.kind === 'decision')
  const decisionTokens = candidates.reduce((sum, record) => sum + (Number.isFinite(record.tokens) ? record.tokens : 0), 0)
  const graded = error === undefined
    ? task.grade(answer, root, extra)
    : { pass: false, evidence: `运行失败：${error.slice(0, 200)}` }
  const record = {
    task: task.id,
    category: task.category,
    arm: arm.id,
    armLabel: arm.label,
    sessionId,
    durationMs,
    turnEnded: classifyTurnEnd(notifications, sessionId, error).turnEnded,
    error,
    mainTokens: usage.totalTokens,
    usage,
    advisorCalls: advisor?.calls ?? 0,
    advisorTokens: (advisor?.tokens ?? 0) > 0 ? advisor.tokens : decisionTokens,
    decisionCount: candidates.length,
    partialReasons: [...new Set(candidates.flatMap(record => record.partialReasons ?? []))],
    inputTruncationCauses: [...new Set(candidates.flatMap(record => record.inputTruncation?.causes ?? []))],
    coverageStatuses: [...new Set(candidates.map(record => record.coverage?.status).filter(Boolean))],
    requiredCovered: candidates.reduce((sum, record) => sum + (record.coverage?.requiredCovered ?? 0), 0),
    requiredTotal: candidates.reduce((sum, record) => sum + (record.coverage?.requiredTotal ?? 0), 0),
    delivered: candidates.filter(record => record.status === 'ok' && ['advice', 'partial', 'audit'].includes(record.outcome)).length,
    pass: graded.pass,
    gradeEvidence: graded.evidence,
    answerChars: answer.length,
    answerHead: answer.slice(0, 400),
  }
  try {
    rmSync(root, { recursive: true, force: true })
    rmSync(diagFile, { force: true })
    rmSync(decisionLogFile, { force: true })
    rmSync(decisionOverlayPatch, { force: true })
  } catch {
    // 清理失败不影响记录。
  }
  appendFileSync(OUT, `${JSON.stringify(record)}\n`, 'utf8')
  return record
}

async function main() {
  const tasks = ONLY_TASKS.length > 0 ? TASKS.filter(task => ONLY_TASKS.includes(task.id)) : TASKS
  const arms = ONLY_ARMS.length > 0 ? ARMS.filter(arm => ONLY_ARMS.includes(arm.id)) : ARMS
  if (existsSync(OUT)) rmSync(OUT, { force: true })
  console.log(`CA-05：${tasks.length} 题 × ${arms.length} 组 = ${tasks.length * arms.length} 次运行；输出 ${OUT}`)
  const rows = []
  for (let index = 0; index < tasks.length; index += 1) {
    const task = tasks[index]
    // 臂内顺序轮换，避免同模型连跑的缓存单向偏差。
    const order = index % 2 === 0 ? arms : arms.slice().reverse()
    for (const arm of order) {
      const record = await runOnce(task, arm)
      rows.push(record)
      console.log(`${arm.id} ${task.id} ${task.category} pass=${String(record.pass)} 顾问调用=${record.advisorCalls} 主模型token=${record.mainTokens} ${(record.durationMs / 1000).toFixed(0)}s ${record.gradeEvidence}`)
    }
  }
  const scored = rows.filter(row => row.pass !== null)
  const summarize = arm => {
    const cells = scored.filter(row => row.arm === arm)
    return {
      arm,
      runs: cells.length,
      pass: cells.filter(row => row.pass === true).length,
      advisorCalls: cells.reduce((sum, row) => sum + row.advisorCalls, 0),
      advisorTokens: cells.reduce((sum, row) => sum + row.advisorTokens, 0),
      mainTokens: cells.reduce((sum, row) => sum + row.mainTokens, 0),
      p50Ms: cells.map(row => row.durationMs).sort((a, b) => a - b)[Math.floor(cells.length / 2)] ?? 0,
      partial: cells.filter(row => row.partialReasons.length > 0).length,
      truncatedInput: cells.filter(row => row.inputTruncationCauses.length > 0).length,
    }
  }
  console.log(JSON.stringify({ arms: [summarize('A'), summarize('B')] }, null, 2))
}

await main()
