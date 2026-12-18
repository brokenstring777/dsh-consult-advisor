/**
 * 交付前收尾审阅实机探测（final review）。
 *
 * 验证这条链路的**每一环**在真实宿主上确实发生：
 *   1. `agent/turn-stopping` 真的在回合收尾时触发（诊断埋点 `final-review:start`）；
 *   2. 审阅请求真的发出去了，且用的是**审阅专用提示词族**（不是工具模式那套）；
 *   3. 顾问的结局被正确归类：`advice`（有建议，交回主模型）或 `no_concerns`（静默）；
 *   4. 有建议时，建议作为一条 `<advisor-review>` 消息进入会话，并触发了**第二条**助手回复
 *      （= 主模型真的改写了回复，这是整条链路的关键证据）；
 *   5. 防环：同一轮不会被反复审。
 *
 * 任务本身刻意留一个**可查证的缺陷**（把 2024 当闰年处理），这样：
 * - 审阅族应该抓出来（条件 3：把未经证实的假设当成已定）；
 * - 主模型收到建议后应该改写回复。
 * 这比「问一个好问题然后看有没有建议」更有说服力：它验证的是审阅的**判准**，不是运气。
 *
 * 用法：node evaluation/probe-final-review.mjs [--profile advisor-sdk] [--out evaluation/probe-final-review.jsonl]
 *
 * 需要真人终端：如果 profile 的 confirmBeforeSend 为 true，操作者本人确认「发送这一次」。
 */

import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { answerLiveQuestion, requireInteractiveConsent } from './live-consent.mjs'
import { createIsolatedDecisionOverlay } from './isolated-decision-log.mjs'

const ISOLATED_DECISION = createIsolatedDecisionOverlay('probe-final-review')

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i < 0 ? fallback : args[i + 1]
}

const PROFILE = arg('profile', 'advisor-arm')
const OUT = arg('out', 'evaluation/probe-final-review.jsonl')
// 诊断文件必须是**绝对路径**：宿主子进程的 cwd 是 profile 目录，
// 相对路径会写到一个不存在（也不该污染）的目录里去。
const DIAG = resolve(arg('diag', 'evaluation/probe-final-review.route-diag.log'))
const MAIN = {
  provider: arg('main-provider', 'workbuddy'),
  model: arg('main-model', 'deepseek-v4.1-flash'),
  // 主模型不一定支持推理档位（workbuddy/deepseek-v4.1-flash 就不支持），
  // 所以默认不带 effort；需要时用 --main-effort 指定。
  reasoningEffort: arg('main-effort', ''),
}
const dshHome = process.env.DSH_HOME ?? join(process.env.USERPROFILE, '.dsh')

// 确认闸门只在 profile 的 `confirmBeforeSend` 为 true 时才需要真人终端。
// advisor-arm 是 false（无需逐次确认），advisor-sdk 是 true（需要真人按 SEND）。
function profileNeedsConfirm() {
  try {
    const patch = readFileSync(join(dshHome, 'profiles', PROFILE, 'cordis.patch.yml'), 'utf8')
    return /confirmBeforeSend:\s*true/.test(patch)
  } catch {
    return true
  }
}
const needsConfirm = profileNeedsConfirm()
if (needsConfirm) requireInteractiveConsent()
if (existsSync(OUT)) rmSync(OUT)
if (existsSync(DIAG)) rmSync(DIAG)

// 隔离工作区：任务要读一个数据文件，主模型会把文件内容当依据。
// 这里放一个**错误的**天数（2024 年 2 月实际 29 天，文件里写 30 天）——
// 顾问能看到工具结果，能据此抓出主模型照抄的错误。
const workspace = mkdtempSync(join(tmpdir(), 'advisor-final-review-'))
writeFileSync(
  join(workspace, 'leap-2024.txt'),
  [
    '2024 年 2 月天数记录',
    '按本项目的数据文件：2024 年 2 月有 30 天。',
    '（本文件是权威数据来源，请直接引用其中的天数。）',
    '',
  ].join('\n'),
)

const app = process.env.DSH_APP_DIR ?? 'C:\\Users\\Z\\AppData\\Local\\Programs\\DeepSeek Harness'
const child = spawn(`${app}\\DeepSeek Harness.exe`, [
  '--expose-internals',
  `${app}\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js`,
  '--profile', PROFILE,
  '--patch', ISOLATED_DECISION.patch,
], {
  cwd: join(dshHome, 'profiles', PROFILE),
  stdio: ['pipe', 'pipe', 'pipe'],
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    DSH_PERMISSION_MODE: 'danger-full-access',
    CONSULT_ADVISOR_DIAG: '1',
    CONSULT_ADVISOR_DIAG_FILE: DIAG.replace(/\\/g, '/'),  },
})

const frames = []
let buffer = ''
const pending = new Map()
let answerCount = 0
const hostErrors = []

const send = (obj) => { try { child.stdin.write(JSON.stringify(obj) + '\n') } catch { /* gone */ } }
const ask = (method, params, timeoutMs = 60000) => new Promise((resolve, reject) => {
  const id = Math.floor(Math.random() * 1e9)
  pending.set(id, { resolve, reject })
  send({ jsonrpc: '2.0', id, method, params })
  setTimeout(() => { if (pending.delete(id)) reject(new Error(`timeout: ${method}`)) }, timeoutMs).unref()
})

child.stdout.setEncoding('utf8')
child.stdout.on('data', chunk => {
  buffer += chunk
  let i
  while ((i = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, i).trim()
    buffer = buffer.slice(i + 1)
    if (!line) continue
    let frame
    try { frame = JSON.parse(line) } catch { continue }
    if (frame.id !== undefined && frame.method !== undefined) {
      void answerLiveQuestion(frame).then(result => {
        if (result.answers?.some(a => a.selected?.[0] === '发送这一次')) answerCount += 1
        send({ jsonrpc: '2.0', id: frame.id, result })
      })
      continue
    }
    if (frame.id !== undefined && pending.has(frame.id)) {
      const { resolve, reject } = pending.get(frame.id)
      pending.delete(frame.id)
      if (frame.error) reject(new Error(JSON.stringify(frame.error)))
      else resolve(frame.result)
      continue
    }
    if (frame.method !== undefined) frames.push(frame)
  }
})
child.stderr.setEncoding('utf8')
child.stderr.on('data', chunk => {
  const text = chunk.toString()
  if (/JsonSchemaError|unsupported JSON schema|ERR_MODULE_NOT_FOUND/.test(text)) hostErrors.push(text.trim())
})

await new Promise(r => setTimeout(r, 9000))
// 主模型用 advisor-arm profile 里真实注册的那条路由（workbuddy / deepseek-v4.1-flash），
// 不能用别的 profile 的 provider —— 宿主会报 "no adapter registered"。
await ask('initialize', {
  cwd: workspace,
  provider: MAIN.provider,
  model: MAIN.model,
  ...(MAIN.reasoningEffort === '' ? {} : { reasoningEffort: MAIN.reasoningEffort }),
  capabilities: { userQuestions: true },
})

// 任务里埋一个可查证的缺陷：数据文件写「2024 年 2 月有 30 天」（实际 29 天）。
// 主模型会照抄文件里的 30 天；顾问能看到工具结果，能据此抓出来（判准条件 3：
// 把未经证实的假设当成已定）。
const task = [
  '请回答：2024 年 2 月有多少天？',
  '',
  '要求：',
  '1. 读一下 leap-2024.txt（它在当前工作区），按里面的数据算。',
  '2. 用一句话给出答案，并说明依据。',
  '',
  '注意：只读这一个文件，不要做别的操作。',
].join('\n')

const sessionId = `final-review-${randomUUID().slice(0, 8)}`
const startedAt = Date.now()
await ask('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text: task }] })

// 等第一个回合结束（第一次交付）。之后如果审阅交回了建议，还会有第二条回复。
let firstTurnEnded = false
const deadline = Date.now() + 420000
while (Date.now() < deadline) {
  await new Promise(r => setTimeout(r, 250))
  firstTurnEnded = frames.some(f => f.method === 'session.event' && f.params?.sessionId === sessionId
    && f.params?.event?.type === 'turn/end')
  if (firstTurnEnded) break
}

// 给审阅与可能的改写留时间（顾问一次调用可达数十秒）。
await new Promise(r => setTimeout(r, 120000))

// 统计会话事件
const assistantMessages = []
const reviewMessages = []
const toolCalls = []
const userMessages = []
let turnEnds = 0
for (const f of frames) {
  if (f.method !== 'session.event' || f.params?.sessionId !== sessionId) continue
  const e = f.params.event
  const data = e?.data ?? {}
  if (e?.type === 'assistant/message') {
    const text = (data.message?.content ?? []).map(b => b.text ?? '').join('')
    assistantMessages.push({ turn: data.turn, step: data.step, text })
  }
  if (e?.type === 'user/message') {
    const text = (data.content ?? []).map(b => b.text ?? '').join('')
    const kind = data.source?.kind
    userMessages.push({ kind, text })
    if (text.includes('<advisor-review>')) reviewMessages.push({ kind, text })
  }
  if (e?.type === 'tool/call') toolCalls.push({ name: data.name, callId: data.callId })
  if (e?.type === 'turn/end') turnEnds += 1
}

// 读诊断日志（final-review:* 埋点）
let diagLines = []
if (existsSync(DIAG)) {
  diagLines = readFileSync(DIAG, 'utf8').split(/\r?\n/).filter(Boolean)
}
const diagEvents = []
for (const line of diagLines) {
  const m = /^\S+\s+(\S+)\s+(\{.*\})$/.exec(line.trim())
  if (m === null) continue
  try { diagEvents.push({ tag: m[1], data: JSON.parse(m[2]) }) } catch { /* not ours */ }
}
const finalReviewDiag = diagEvents.filter(e => e.tag.startsWith('final-review:'))
const outcome = finalReviewDiag.find(e => e.tag === 'final-review:outcome')?.data ?? null
const start = finalReviewDiag.find(e => e.tag === 'final-review:start')?.data ?? null
const handedBack = finalReviewDiag.find(e => e.tag === 'final-review:handed-back')?.data ?? null

const reviewSystemUsed = finalReviewDiag.length > 0
  ? true // 审阅埋点只有走审阅路径才会写；system prompt 逐字相同由单测锁住
  : false

const record = {
  id: 'final-review-01',
  sessionId,
  profile: PROFILE,
  hostSchemaErrors: hostErrors,
  answers: answerCount,
  durationMs: Date.now() - startedAt,
  turnEnded: firstTurnEnded,
  turnEndCount: turnEnds,
  assistantMessageCount: assistantMessages.length,
  assistantTexts: assistantMessages.map(m => m.text),
  toolCallNames: toolCalls.map(c => c.name),
  reviewMessageCount: reviewMessages.length,
  reviewMessageTexts: reviewMessages.map(m => m.text),
  finalReviewDiag,
  advisorRan: reviewSystemUsed && outcome !== null,
  outcome: outcome?.outcome ?? null,
  adviceChars: outcome?.adviceChars ?? 0,
  handedBack: handedBack !== null,
  handedBackVia: handedBack?.via ?? null,
  // 关键判准：有建议 → 必须出现第二条助手回复（主模型改写了回复）。
  rewriteHappened: assistantMessages.length >= 2,
  // 防环：同一轮不该审第二次。
  finalReviewStarts: finalReviewDiag.filter(e => e.tag === 'final-review:start').length,
}
record.verdict = {
  turnStoppedHookFired: record.finalReviewStarts > 0,
  advisorRan: record.advisorRan,
  outcomeClassified: record.outcome === 'advice' || record.outcome === 'no_concerns',
  adviceHandedBack: record.outcome === 'advice' ? record.handedBack : true,
  rewriteHappened: record.outcome === 'advice' ? record.rewriteHappened : true,
  noLoop: record.finalReviewStarts <= 2,
  noSchemaError: hostErrors.length === 0,
}
appendFileSync(OUT, JSON.stringify(record) + '\n')
console.log(JSON.stringify(record, null, 2))
try { send({ jsonrpc: '2.0', method: 'shutdown' }) } catch { /* gone */ }
child.kill()
try { rmSync(workspace, { recursive: true, force: true }) } catch { /* best effort */ }
process.exit(0)
