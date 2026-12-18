/**
 * 三臂对照实验 harness：Flash+顾问 vs 纯 Flash vs 全程强模型。
 *
 * 设计要点（每一条都对应一个已知的假阳性来源）：
 *
 * 1. 判分锚点是**终态工作区**：`evaluation/grade/*.grade.mjs` 是确定性脚本，
 *    放在工作区之外，主模型看不到它；跑完回合才执行，exit 0 才算 Pass。
 *    （旧的 rubric 评的是**顾问的回答文本**，测的是顾问质量，不是任务成败。）
 *
 * 2. 双账本（配额账当前缺席）、绝不混加：
 *      - 账本 1（主模型计费）：四桶 token（uncachedInput / cacheRead / cacheWrite /
 *        output）与公开价目表估算 CNY（缺价则记 null，不做 creditMultiplier credits 折算）；
 *      - 账本 2（顾问物理量）：调用次数与顾问 token，单独列出，不折成钱；
 *      - 订阅配额消耗百分比账本当前缺席，已在汇总结果中显式标注。
 *
 * 3. 每臂独立：全新 sessionId + 全新工作区副本 + 独立 fixture 目录。
 *    臂内顺序按题目轮换，避免「同模型连跑蹭到前缀缓存」的单向偏差。
 *
 * 4. 统一上限：三臂同 maxSteps / 同超时，超限即判 0 分，但已花的钱照记。
 *
 * 用法：
 *   node evaluation/arms.mjs --tasks P1,P2 [--arms flash,flash-advisor,strong]
 *                              [--out evaluation/arms-v1.jsonl]
 */

import { spawn } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { advisorOutcome, classifyTurnEnd, priceCostWithCacheWrite, summarize } from './arms-metrics.mjs'
import { createIsolatedDecisionOverlay } from './isolated-decision-log.mjs'

const ISOLATED_DECISION = createIsolatedDecisionOverlay('arms')
import { unwrapToolCall } from '../src/conversation.js'

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? fallback : args[i + 1]
}

const REPO = resolve(arg('repo', '.'))
const ONLY_CATEGORIES = arg('category', '').split(',').map(s => s.trim()).filter(Boolean)
const ALL_TASKS = args.includes('--all-tasks')
function resolveTaskIds() {
  if (!ALL_TASKS && ONLY_CATEGORIES.length === 0) {
    return arg('tasks', 'P1,P2').split(',').map(s => s.trim()).filter(Boolean)
  }
  const manifestPath = resolve(REPO, 'evaluation', 'tasks', 'manifest.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const entries = Array.isArray(manifest?.tasks) ? manifest.tasks : []
  const filtered = ALL_TASKS ? entries : entries.filter(item => ONLY_CATEGORIES.includes(item.category))
  if (filtered.length === 0) throw new Error(`no tasks matched category=${ONLY_CATEGORIES.join(',')}`)
  return filtered.map(item => item.id)
}
const TASK_IDS = resolveTaskIds()
const OUT_PATH = resolve(arg('out', join(REPO, 'evaluation', 'arms-v1.jsonl')))
const PROFILE = arg('profile', 'advisor-arm')
const PROFILE_DIR = join(process.env.DSH_HOME ?? join(process.env.USERPROFILE, '.dsh'), 'profiles', PROFILE)
// 回合预算：默认 30 分钟。实测 T1 的 F0/S0 在 900s 处被截断（回合未收敛），
// 所以这个值必须大到能让最强的一臂跑完；截断的回合一律不计通过（见 grade.truncated）。
const TURN_BUDGET_MS = Number(arg('turn-budget', 1800000))
const COOLDOWN_MS = Number(arg('cooldown', 8000))
const REPS = Number(arg('reps', 1))
const FLASH_EFFORT = arg('flash-effort', 'high')
const ONLY_ARMS = arg('arms', '').split(',').map(s => s.trim()).filter(Boolean)
const RESUME = args.includes('--resume')

/**
 * 三条臂。每条臂固定「主模型 + 顾问开关 + patch overlay」。
 *
 * 强模型臂选 deepseek-v4-pro：它是 workbuddy 价目表里最便宜的**明显强于
 * flash** 的模型（×0.51 vs flash 的 ×0.11），赢它才算赢在架构而不是标价。
 *
 * F1 臂多一句「必要时可以请求外部评审」——这是**触发器**，不是能力差异：
 * F0 臂没有顾问工具可调，这句话对它无效；F1 臂有工具，这句话才有意义。
 * 不加这句的话，实测（2026-12-08 pilot）flash 在能独立做完的题上根本不会
 * 想到去调顾问，F1 臂会退化成 F0 臂，实验就测不到「会诊」这个变量。
 */
const ARMS = [
  {
    id: 'flash',
    label: 'F0 纯 Flash',
    provider: 'workbuddy',
    model: 'deepseek-v4.1-flash',
    effort: FLASH_EFFORT,
    advisor: false,
    patch: join(PROFILE_DIR, 'arms', 'arm-no-advisor.yml'),
    advisorHint: false,
    selfCheckHint: false,
  },
  {
    id: 'flash-plus',
    label: 'F+ 等预算纯 Flash 自检',
    provider: 'workbuddy',
    model: 'deepseek-v4.1-flash',
    effort: FLASH_EFFORT,
    advisor: false,
    patch: join(PROFILE_DIR, 'arms', 'arm-no-advisor.yml'),
    advisorHint: false,
    selfCheckHint: true,
  },
  {
    id: 'flash-advisor',
    label: 'F1 Flash + 顾问',
    provider: 'workbuddy',
    model: 'deepseek-v4.1-flash',
    effort: FLASH_EFFORT,
    advisor: true,
    patch: join(PROFILE_DIR, 'arms', 'arm-with-advisor.yml'),
    advisorHint: true,
    selfCheckHint: false,
  },
  {
    id: 'flash-advisor-random',
    label: 'F1-rand 随机时机顾问对照',
    provider: 'workbuddy',
    model: 'deepseek-v4.1-flash',
    effort: FLASH_EFFORT,
    advisor: true,
    patch: join(PROFILE_DIR, 'arms', 'arm-random-advisor.yml'),
    advisorHint: false,
    selfCheckHint: false,
  },
  {
    id: 'flash-proactive',
    label: 'F2 Flash + 定时巡检',
    provider: 'workbuddy',
    model: 'deepseek-v4.1-flash',
    effort: FLASH_EFFORT,
    advisor: true,
    patch: join(PROFILE_DIR, 'arms', 'arm-proactive.yml'),
    advisorHint: false,
    selfCheckHint: false,
  },
  {
    id: 'strong',
    label: 'S0 全程 DeepSeek-V4-Pro',
    provider: 'workbuddy',
    model: 'deepseek-v4-pro',
    effort: 'high',
    advisor: false,
    patch: join(PROFILE_DIR, 'arms', 'arm-no-advisor.yml'),
    advisorHint: false,
    selfCheckHint: false,
  },
]

/** F+ 臂等预算自检提示：不引入顾问，但显式允许投入额外自检与边界反证步骤。 */
const SELF_CHECK_HINT = [
  '',
  '补充说明：在提交最终答案前，请主动做一轮独立的边界与反证自检：',
  '逐条核对需求约束、写最小复现或边界单测验证最容易出错的假设；如发现漏洞，修正并重跑全部测试后再交付。',
].join('\n')

/**
 * 触发顾问的提示句（只加在 F1 臂）。
 *
 * 措辞刻意**不指定是否调用**：只说明「有这个能力、什么时候用你自己判断」，
 * 避免变成「必须调用」的强制指令 —— 后者测的是「加一句提示能提高通过率」，
 * 而不是「顾问模式有没有价值」。
 */
const ADVISOR_HINT = [
  '',
  '补充说明：这个环境里你还可以调用 `consult_advisor` 工具，把当前遇到的技术难题',
  '交给一个独立的强模型评审（它会给出书面建议，你自己决定采不采纳）。',
  '要不要用、用在哪一步，你自己判断；如果不需要，忽略这句即可。',
].join('\n')

const app = process.env.DSH_APP_DIR ?? 'C:\\Users\\Z\\AppData\\Local\\Programs\\DeepSeek Harness'
const entry = `${app}\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js`
const exe = `${app}\\DeepSeek Harness.exe`

const sleep = ms => new Promise(r => setTimeout(r, ms))

/**
 * 从已安装的宿主计费插件里**读出**内置价目表（不手抄价）。
 *
 * 口径与宿主自己的用量账本一致：
 *   cost = (miss × input + hit × cacheHit + output × output) / 1e6   （CNY / 百万 token）
 * 其中 miss = 未命中输入、hit = 缓存命中；单价按「北京 09:00-12:00 / 14:00-18:00
 * 为高峰，其余为谷」两档取其一。价目表若读不到就报「价格未知」，
 * 绝不猜价（token 数仍然是权威口径）。
 *
 * @returns {{flash: object, pro: object}|undefined} 价目表。
 */
function readBuiltinPrices() {
  const candidates = [
    join(process.env.DSH_HOME ?? join(process.env.USERPROFILE, '.dsh'), 'profiles', 'desktop', 'node_modules', '@kenz1117', 'dsh-ui-usage-billing', 'lib', 'index.js'),
    join(process.env.DSH_HOME ?? join(process.env.USERPROFILE, '.dsh'), 'profiles', 'advisor-arm', 'node_modules', '@kenz1117', 'dsh-ui-usage-billing', 'lib', 'index.js'),
  ]
  for (const file of candidates) {
    if (!existsSync(file)) continue
    const text = readFileSync(file, 'utf8')
    const read = (key) => {
      const at = text.indexOf(`key: "${key}"`)
      if (at < 0) return undefined
      const chunk = text.slice(at, at + 900)
      const peak = /price:\s*\{[^}]*?input:\s*([0-9.]+),\s*cacheHit:\s*([0-9.]+)(?:,\s*cacheWrite:\s*([0-9.]+))?,\s*output:\s*([0-9.]+)/s.exec(chunk)
      const off = /offPeak:\s*\{[^}]*?input:\s*([0-9.]+),\s*cacheHit:\s*([0-9.]+)(?:,\s*cacheWrite:\s*([0-9.]+))?,\s*output:\s*([0-9.]+)/s.exec(chunk)
      if (peak === null || off === null) return undefined
      return {
        peak: {
          input: Number(peak[1]),
          cacheHit: Number(peak[2]),
          ...(peak[3] !== undefined ? { cacheWrite: Number(peak[3]) } : {}),
          output: Number(peak[4]),
        },
        offPeak: {
          input: Number(off[1]),
          cacheHit: Number(off[2]),
          ...(off[3] !== undefined ? { cacheWrite: Number(off[3]) } : {}),
          output: Number(off[4]),
        },
      }
    }
    const flash = read('flash')
    const pro = read('pro')
    if (flash !== undefined && pro !== undefined) return { flash, pro }
  }
  return undefined
}

/** 已读到的价目表（懒加载一次）。 */
let PRICES = null

/**
 * 计价：按 run 发生时刻落在哪个时段档取价。
 * @param {object} usage 四桶用量。
 * @param {object} band 单价档。
 * @returns {number} 估算成本（CNY）。
 */
function priceCost(usage, band) {
  return priceCostWithCacheWrite(usage, band)
}

/**
 * 判断某个时刻落在高峰档还是谷档（北京时间 09:00-12:00 / 14:00-18:00 为高峰）。
 * @param {number} epochMs 毫秒时间戳。
 * @returns {'peak'|'offPeak'} 时段档。
 */
function bandOf(epochMs) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(epochMs))
  const get = type => Number(parts.find(p => p.type === type)?.value ?? '0')
  const hour = get('hour')
  const minute = get('minute')
  const t = hour * 60 + minute
  const peak = (t >= 9 * 60 && t < 12 * 60) || (t >= 14 * 60 && t < 18 * 60)
  return peak ? 'peak' : 'offPeak'
}

/**
 * 起一个 SDK 宿主进程。
 *
 * 注意 cwd：会话的工作目录必须是**这一臂专属的临时工作区**，绝不能是仓库根。
 * 否则主模型会直接改到仓库里的 fixture（污染下一臂的起点），还会用
 * `git status` 之类命令翻到隐藏评分脚本 —— 判分锚点一旦泄露，实验就废了。
 *
 * @param {object} arm 臂定义。
 * @param {string} workspace 这一臂的临时工作区。
 * @returns {Promise<{rpc: Function, child: object, notifications: object[]}>} 客户端。
 */
async function startHost(arm, workspace, diagFile) {
  const child = spawn(exe, ['--expose-internals', entry, '--profile', PROFILE, '--patch', arm.patch, '--patch', ISOLATED_DECISION.patch], {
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
  let buffer = ''
  const pending = new Map()
  let nextId = 1
  let stderr = ''

  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', chunk => { stderr += chunk })
  child.stdout.on('data', chunk => {
    buffer += chunk
    let i
    while ((i = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, i).trim()
      buffer = buffer.slice(i + 1)
      if (line === '') continue
      let frame
      try { frame = JSON.parse(line) } catch { continue }
      if (frame.id !== undefined && frame.id !== null && pending.has(frame.id)) {
        const { resolve: res, reject } = pending.get(frame.id)
        pending.delete(frame.id)
        if (frame.error !== undefined) reject(new Error(JSON.stringify(frame.error)))
        else res(frame.result)
        continue
      }
      if (frame.method !== undefined) notifications.push(frame)
    }
  })

  const rpc = (method, params, timeoutMs = 120000) => new Promise((res, rej) => {
    const id = nextId++
    pending.set(id, { resolve: res, reject: rej })
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: params ?? {} }) + '\n')
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); rej(new Error(`timeout: ${method}`)) }
    }, timeoutMs).unref()
  })

  await sleep(9000)
  const deadline = Date.now() + 90000
  for (;;) {
    try {
      await rpc('initialize', {
        cwd: workspace,
        provider: arm.provider,
        model: arm.model,
        reasoningEffort: arm.effort,
        capabilities: { userQuestions: true },
      }, 30000)
      break
    } catch (error) {
      if (Date.now() > deadline) {
        console.error('host stderr tail:\n' + stderr.split(/\r?\n/).slice(-20).join('\n'))
        throw error
      }
      await sleep(1500)
    }
  }
  return { rpc, child, notifications }
}

/**
 * 把一臂跑完：prompt → 等 turn/end → 汇总用量。
 * @param {object} arm 臂定义。
 * @param {object} task 任务。
 * @param {string} workspace 工作区。
 * @returns {Promise<object>} 回合记录。
 */
async function runArm(arm, task, workspace) {
  const sessionId = `arm-${task.id}-${arm.id}-${randomUUID().slice(0, 8)}`
  const diagFile = join(tmpdir(), `${sessionId}.diag.log`)
  const { rpc, child, notifications } = await startHost(arm, workspace, diagFile)
  const started = Date.now()
  let initError = null
  try {
    await rpc('session/prompt', {
      sessionId,
      contentBlocks: [{ type: 'text', text: task.promptFor(arm) }],
    }, 120000)
  } catch (error) {
    initError = String(error)
  }

  let ended = false
  const deadline = Date.now() + TURN_BUDGET_MS
  while (Date.now() < deadline) {
    await sleep(300)
    ended = notifications.some(f =>
      f.method === 'session.event' && f.params?.sessionId === sessionId
      && f.params?.event?.type === 'turn/end')
    if (ended) break
  }

  try { rpc('shutdown') } catch { /* already gone */ }
  await sleep(500)
  child.kill()

  // 先关停子进程再读取、归档并清理临时 diag 文件，防止迟写（如 turn-stopping 末尾）在删文件之后落盘。
  const diagText = existsSync(diagFile) ? readFileSync(diagFile, 'utf8') : ''
  if (diagText !== '') {
    try { appendFileSync(resolve(REPO, 'evaluation', 'arms.route-diag.log'), diagText) } catch { /* best effort */ }
  }
  try { rmSync(diagFile, { force: true }) } catch { /* best effort */ }

  // 主模型四桶（与宿主 tokenUsage 投影同口径：同一 turn/step 替换，retry 清槽）
  const usage = foldUsage(notifications, sessionId)
  const advisor = advisorOutcome(notifications, sessionId, diagText)
  const assistantText = assistantTextOf(notifications, sessionId)
  const toolCalls = toolCallsOf(notifications, sessionId)
  const stuckNudges = stuckNudgesOf(notifications, sessionId)

  const band = bandOf(started)
  const catalogKey = arm.model === 'deepseek-v4-pro' ? 'pro' : 'flash'
  const prices = PRICES ??= readBuiltinPrices()
  const priceBand = prices === undefined ? undefined : prices[catalogKey]?.[band]
  const costCny = priceCost(usage, priceBand)

  const { turnEnded, endedReason } = classifyTurnEnd(notifications, sessionId, initError)

  return {
    sessionId,
    turnEnded,
    endedReason,
    initError,
    durationMs: Date.now() - started,
    usage,
    costCny,
    band,
    catalogKey,
    advisor,
    toolCalls,
    stuckNudges,
    assistantText,
  }
}

/**
 * 从事件流里折叠主模型用量（与插件的 MainUsageFolder 同语义）。
 * @param {object[]} notifications 通知帧。
 * @param {string} sessionId 会话 id。
 * @returns {{uncachedInputTokens: number, cacheReadTokens: number, cacheWriteTokens: number, outputTokens: number, billedInputTokens: number, totalTokens: number, calls: number}} 折叠结果。
 */
function foldUsage(notifications, sessionId) {
  const zero = { uncachedInputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }
  let totals = { ...zero }
  let last = null
  let calls = 0

  const usageOf = (event) => {
    if (event.data?.usage) return event.data.usage
    const stream = Array.isArray(event.data?.stream) ? event.data.stream : []
    for (let i = stream.length - 1; i >= 0; i -= 1) {
      const r = stream[i]
      if (r?.type === 'chunk' && r?.chunk?.type === 'usage') return r.chunk.usage
    }
    return undefined
  }

  for (const frame of notifications) {
    if (frame.method !== 'session.event' || frame.params?.sessionId !== sessionId) continue
    const event = frame.params.event
    if (event.type === 'llm/retry-started') {
      if (last !== null && last.turn === event.data?.turn && last.step === event.data?.step) last = null
      continue
    }
    if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') continue
    const sample = usageOf(event)
    if (sample === undefined) continue
    const turn = event.data?.turn
    const step = event.data?.step
    const buckets = {
      uncachedInputTokens: sample.inputTokens ?? 0,
      cacheReadTokens: sample.cacheReadTokens ?? 0,
      cacheWriteTokens: sample.cacheWriteTokens ?? 0,
      outputTokens: sample.outputTokens ?? 0,
    }
    const sameSlot = turn !== undefined && step !== undefined
      && last !== null && last.turn === turn && last.step === step
    const previous = sameSlot ? last.buckets : undefined
    if (previous !== undefined
      && previous.uncachedInputTokens === buckets.uncachedInputTokens
      && previous.cacheReadTokens === buckets.cacheReadTokens
      && previous.cacheWriteTokens === buckets.cacheWriteTokens
      && previous.outputTokens === buckets.outputTokens) continue
    totals = {
      uncachedInputTokens: totals.uncachedInputTokens - (previous?.uncachedInputTokens ?? 0) + buckets.uncachedInputTokens,
      cacheReadTokens: totals.cacheReadTokens - (previous?.cacheReadTokens ?? 0) + buckets.cacheReadTokens,
      cacheWriteTokens: totals.cacheWriteTokens - (previous?.cacheWriteTokens ?? 0) + buckets.cacheWriteTokens,
      outputTokens: totals.outputTokens - (previous?.outputTokens ?? 0) + buckets.outputTokens,
    }
    if (previous === undefined) calls += 1
    last = { turn, step, buckets }
  }

  const billedInputTokens = totals.uncachedInputTokens + totals.cacheReadTokens + totals.cacheWriteTokens
  return { ...totals, billedInputTokens, totalTokens: billedInputTokens + totals.outputTokens, calls }
}

/**
 * 统计工具调用（用于确认主模型确实动了手）。
 * @param {object[]} notifications 通知帧。
 * @param {string} sessionId 会话 id。
 * @returns {{names: string[], count: number}} 工具统计。
 */
function toolCallsOf(notifications, sessionId) {
  const names = []
  for (const frame of notifications) {
    if (frame.method !== 'session.event' || frame.params?.sessionId !== sessionId) continue
    const event = frame.params.event
    if (event.type === 'tool/call' && typeof event.data?.name === 'string') {
      names.push(unwrapToolCall(event.data.name, event.data.arguments).name)
    }
  }
  return { names, count: names.length }
}

/**
 * 统计宿主侧注入的 stuck nudge 次数。
 * @param {object[]} notifications 通知帧。
 * @param {string} sessionId 会话 id。
 * @returns {number} 注入次数。
 */
function stuckNudgesOf(notifications, sessionId) {
  let count = 0
  for (const frame of notifications) {
    if (frame.method !== 'session.event' || frame.params?.sessionId !== sessionId) continue
    const event = frame.params.event
    if (event.type !== 'user/message' || event.data?.source?.kind !== 'runtime-context') continue
    const text = (event.data?.content ?? []).map(b => b.text ?? '').join('')
    if (text.includes('[Advisor note:') || text.includes('[Advisor intervention:')) count += 1
  }
  return count
}

/**
 * 主模型终稿。
 * @param {object[]} notifications 通知帧。
 * @param {string} sessionId 会话 id。
 * @returns {string} 拼接后的文本。
 */
function assistantTextOf(notifications, sessionId) {
  const parts = []
  for (const frame of notifications) {
    if (frame.method !== 'session.event' || frame.params?.sessionId !== sessionId) continue
    const event = frame.params.event
    if (event.type !== 'assistant/message') continue
    for (const block of event.data?.message?.content ?? []) {
      if (block.type === 'text') parts.push(block.text)
    }
  }
  return parts.join('\n')
}

/**
 * 跑隐藏评分脚本。
 *
 * 评分脚本**放在仓库之外**（默认 %USERPROFILE%/Documents/dsh顾问/arm-grade）：
 * 放在仓库里，主模型一次 `git status` 或 `glob` 就能翻到它 —— 判分锚点一旦
 * 泄露，模型就会照着评分脚本写代码，实验测的就不再是能力而是「读题能力」。
 *
 * @param {string} taskId 任务 id。
 * @param {string} workspace 工作区。
 * @returns {Promise<{passed: boolean, exitCode: number, output: string}>} 评分结果。
 */
function resolveGradeDir() {
  const explicit = arg('grade-dir', '')
  if (explicit !== '') return resolve(explicit)
  const sibling = resolve(REPO, '..', 'arm-grade')
  if (existsSync(sibling)) return sibling
  return resolve(join(process.env.USERPROFILE ?? '', 'Documents', 'dsh顾问', 'arm-grade'))
}

const GRADE_DIR = resolveGradeDir()

async function grade(taskId, workspace) {
  const script = resolve(GRADE_DIR, `${taskId}.grade.mjs`)
  return new Promise(res => {
    const child = spawn(process.execPath, [script, workspace], { stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', c => { output += c })
    child.stderr.on('data', c => { output += c })
    child.on('exit', code => res({ passed: code === 0, exitCode: code ?? -1, output }))
  })
}

async function main() {
  const tasks = TASK_IDS.map(id => {
    const dir = resolve(REPO, 'evaluation', 'tasks', id)
    if (!existsSync(dir)) throw new Error(`task not found: ${id}`)
    const gradeScript = resolve(GRADE_DIR, `${id}.grade.mjs`)
    if (!existsSync(gradeScript)) {
      throw new Error(`grade script not found: ${gradeScript} (pass --grade-dir <path>)`)
    }
    const readme = readFileSync(join(dir, 'README.md'), 'utf8')
    return {
      id,
      dir,
      promptFor: (arm) => [
        '请先阅读工作目录下的 README.md，然后按 README 的要求完成任务。',
        '要求：',
        '- 只修改工作目录内的文件；不要读取工作目录以外的任何文件；',
        '- 不要访问网络；',
        '- 完成后运行 `node --test` 确认你的测试通过，并在回复里说明你改了什么、为什么。',
        '',
        readme,
        ...(arm.advisorHint === true ? ['', ADVISOR_HINT] : []),
        ...(arm.selfCheckHint === true ? ['', SELF_CHECK_HINT] : []),
      ].join('\n'),
    }
  })

  const arms = ONLY_ARMS.length > 0 ? ARMS.filter(a => ONLY_ARMS.includes(a.id)) : ARMS
  // 按 (task, rep) 确定性轮换各臂顺序，消除同模型连续运行共享前缀缓存的单向偏差。
  const plan = []
  for (const [taskIdx, task] of tasks.entries()) {
    for (let rep = 0; rep < REPS; rep += 1) {
      const offset = arms.length > 0 ? (taskIdx + rep) % arms.length : 0
      const rotated = [...arms.slice(offset), ...arms.slice(0, offset)]
      for (const arm of rotated) plan.push({ task, arm, rep })
    }
  }

  const existingRecords = []
  const doneKeys = new Set()
  if (RESUME && existsSync(OUT_PATH)) {
    for (const line of readFileSync(OUT_PATH, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue
      const row = JSON.parse(line)
      existingRecords.push(row)
      doneKeys.add(`${row.task}::${row.arm}::${row.rep}`)
    }
  }

  const records = []
  for (const [index, step] of plan.entries()) {
    const { task, arm, rep } = step
    const key = `${task.id}::${arm.id}::${rep + 1}`
    if (doneKeys.has(key)) {
      console.log(`\n=== [${index + 1}/${plan.length}] ${task.id} × ${arm.id} (${arm.label}) rep=${rep + 1}/${REPS} [已存在，跳过] ===`)
      continue
    }
    console.log(`\n=== [${index + 1}/${plan.length}] ${task.id} × ${arm.id} (${arm.label}) rep=${rep + 1}/${REPS} ===`)
    const workspace = mkdtempSync(join(tmpdir(), `arm-${task.id}-${arm.id}-`))
    cpSync(task.dir, workspace, { recursive: true })

    let run
    try {
      run = await runArm(arm, task, workspace)
    } catch (error) {
      console.error(`  arm failed: ${String(error)}`)
      run = { sessionId: '', turnEnded: false, endedReason: 'init_error', initError: String(error), durationMs: 0, usage: null, costCny: undefined, advisor: { calls: 0, results: 0, initiated: 0, contractDropped: 0, gateBlocked: 0, failed: 0, delivered: 0, noConcerns: 0 }, toolCalls: { names: [], count: 0 }, assistantText: '' }
    }

    const graded = await grade(task.id, workspace)
    // 非正常结束（预算超时截断、超步数、错误或中止）一律不得判 PASS：
    // 回合未正常收敛时工作区可能处于半成品或异常状态，隐藏脚本通过也会造出「假 PASS」。
    const endedNormally = run.endedReason === 'turn_end'
    const truncated = !endedNormally
    const record = {
      task: task.id,
      arm: arm.id,
      armLabel: arm.label,
      rep: rep + 1,
      provider: arm.provider,
      model: arm.model,
      effort: arm.effort,
      advisorArm: arm.advisor,
      ...run,
      grade: {
        passed: graded.passed && endedNormally,
        rawPassed: graded.passed,
        truncated,
        endedReason: run.endedReason,
        exitCode: graded.exitCode,
        output: graded.output.slice(0, 4000),
      },
    }
    records.push(record)
    appendFileSync(OUT_PATH, JSON.stringify(record) + '\n')

    console.log(`  turnEnded=${run.turnEnded} endedReason=${run.endedReason} advisor(init=${run.advisor?.initiated ?? 0}, ok=${run.advisor?.delivered ?? 0}, drop=${run.advisor?.contractDropped ?? 0}, gate=${run.advisor?.gateBlocked ?? 0}, nc=${run.advisor?.noConcerns ?? 0}) tools=${run.toolCalls?.count ?? 0}`)
    console.log(`  tokens=${run.usage?.totalTokens ?? 'n/a'} cost=${run.costCny?.toFixed(4) ?? 'n/a'} CNY (${run.band ?? '-'}) duration=${Math.round((run.durationMs ?? 0) / 1000)}s`)
    console.log(`  GRADE: ${record.grade.passed ? 'PASS' : 'FAIL'}${truncated ? ` (非正常结束: ${run.endedReason}，不计通过)` : ''}`)
    if (!graded.passed) console.log(graded.output.split('\n').filter(l => l.startsWith('FAIL')).join('\n'))

    try { rmSync(workspace, { recursive: true, force: true }) } catch { /* best effort */ }
    if (index + 1 < plan.length && COOLDOWN_MS > 0) await sleep(COOLDOWN_MS)
  }

  const allRecords = [...existingRecords, ...records]
  const summary = summarize(allRecords)
  writeFileSync(OUT_PATH.replace(/\.jsonl$/, '.summary.json'), JSON.stringify(summary, null, 2))
  console.log('\n================ SUMMARY ================')
  console.table(summary.rows)
  console.log('\n--- by task ---')
  const fmtCost = v => (typeof v === 'number' && Number.isFinite(v) ? `${v.toFixed(4)}CNY` : 'NA')
  console.table(Object.entries(summary.byTask).map(([task, entry]) => ({
    task,
    F0: entry.flash === undefined ? '-' : `${entry.flash.passRate * 100}% (${entry.flash.n}) ${fmtCost(entry.flash.costCny)}`,
    'F+': entry['flash-plus'] === undefined ? '-' : `${entry['flash-plus'].passRate * 100}% (${entry['flash-plus'].n}) ${fmtCost(entry['flash-plus'].costCny)}`,
    F1: entry['flash-advisor'] === undefined ? '-' : `${entry['flash-advisor'].passRate * 100}% (${entry['flash-advisor'].n}) ${fmtCost(entry['flash-advisor'].costCny)} adv=${entry['flash-advisor'].advisor?.initiated ?? 0}/${entry['flash-advisor'].advisor?.delivered ?? 0}`,
    'F1-rand': entry['flash-advisor-random'] === undefined ? '-' : `${entry['flash-advisor-random'].passRate * 100}% (${entry['flash-advisor-random'].n}) ${fmtCost(entry['flash-advisor-random'].costCny)} adv=${entry['flash-advisor-random'].advisor?.initiated ?? 0}/${entry['flash-advisor-random'].advisor?.delivered ?? 0}`,
    F2: entry['flash-proactive'] === undefined ? '-' : `${entry['flash-proactive'].passRate * 100}% (${entry['flash-proactive'].n}) ${fmtCost(entry['flash-proactive'].costCny)} adv=${entry['flash-proactive'].advisor?.initiated ?? 0}/${entry['flash-proactive'].advisor?.delivered ?? 0}`,
    S0: entry.strong === undefined ? '-' : `${entry.strong.passRate * 100}% (${entry.strong.n}) ${fmtCost(entry.strong.costCny)}`,
  })))
  console.log(JSON.stringify(summary.verdict, null, 2))
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
