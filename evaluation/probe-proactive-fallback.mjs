/**
 * proactive 早停兜底实机探测。
 *
 * 背景：F2（定时巡检）臂把 `finalReview` 关掉，只留「每 N 步巡检」这一条路径。
 * 实测（2026-12-10）T4 的 `flash-proactive rep=1` 只执行 4 次只读工具就提前
 * `turnEnded=true`，没到 `everySteps: 5` 的首次巡检门槛 → 顾问 0 触达、基线 5/8 失败。
 * 修复是 `finalReviewProactiveFallback`（默认开）：回合收尾时若本轮巡检一次都没覆盖过，
 * 补一次收尾审阅。
 *
 * 这个探针专门构造一个**短回合**（工具调用数远小于巡检步数门槛），验证：
 *   1. `proactive:start` 一次都没有（巡检确实没覆盖）；
 *   2. `final-review:start` 恰好一次（兜底补上了）；
 *   3. 兜底只补一次（防自激），且回合确实结束；
 *   4. 若顾问给了建议，主模型确实改写了回复。
 *
 * 用法：node evaluation/probe-proactive-fallback.mjs [--profile advisor-arm]
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createIsolatedDecisionOverlay } from './isolated-decision-log.mjs'

const ISOLATED_DECISION = createIsolatedDecisionOverlay('probe-proactive-fallback')

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i < 0 ? fallback : args[i + 1]
}

const PROFILE = arg('profile', 'advisor-arm')
const dshHome = process.env.DSH_HOME ?? join(process.env.USERPROFILE, '.dsh')
const PROFILE_DIR = join(dshHome, 'profiles', PROFILE)
// F2 臂 overlay：strategy=proactive + finalReview=false + everySteps=5。
const PATCH = arg('patch', join(PROFILE_DIR, 'arms', 'arm-proactive.yml'))
const DIAG = resolve(arg('diag', 'evaluation/probe-proactive-fallback.route-diag.log'))
const OUT = resolve(arg('out', 'evaluation/probe-proactive-fallback.jsonl'))
const MAIN = {
  provider: arg('main-provider', 'workbuddy'),
  model: arg('main-model', 'deepseek-v4.1-flash'),
}

if (existsSync(DIAG)) rmSync(DIAG)
if (existsSync(OUT)) rmSync(OUT)

// 隔离工作区：只放一个小文件，让主模型读一次就答完——回合足够短，
// 短到走不到 everySteps=5 的巡检门槛，正好命中兜底路径。
const workspace = join(tmpdir(), `advisor-proactive-fallback-${randomUUID().slice(0, 8)}`)
mkdirSync(workspace, { recursive: true })
writeFileSync(
  join(workspace, 'note.txt'),
  ['本季度只收录了三条记录。', '其中 R-002 是设备校准，已归档。'].join('\n'),
)

const app = process.env.DSH_APP_DIR ?? 'C:\\Users\\Z\\AppData\\Local\\Programs\\DeepSeek Harness'
const child = spawn(`${app}\\DeepSeek Harness.exe`, [
  '--expose-internals',
  `${app}\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js`,
  '--profile', PROFILE,
  '--patch', PATCH,
  '--patch', ISOLATED_DECISION.patch,
], {
  cwd: join(dshHome, 'profiles', PROFILE),
  stdio: ['pipe', 'pipe', 'pipe'],
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    DSH_PERMISSION_MODE: 'danger-full-access',
    CONSULT_ADVISOR_DIAG: '1',
    CONSULT_ADVISOR_DIAG_FILE: DIAG.replace(/\\/g, '/'),
  },
})

const frames = []
let buffer = ''
const pending = new Map()
const hostErrors = []

const send = obj => { try { child.stdin.write(JSON.stringify(obj) + '\n') } catch { /* gone */ } }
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
      // live-consent：本 profile confirmBeforeSend=false，正常不该走到这；
      // 真走到就按「发送这一次」应答，避免探针卡死。
      send({ jsonrpc: '2.0', id: frame.id, result: { answers: [{ selected: ['发送这一次'] }] } })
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
await ask('initialize', {
  cwd: workspace,
  provider: MAIN.provider,
  model: MAIN.model,
  capabilities: { userQuestions: true },
})

// 任务刻意做短：读一个文件、答一句话。工具调用数会远小于 everySteps=5。
const task = [
  '请读取当前工作区的 note.txt，用一句话回答：本季度收录了几条记录？',
  '',
  '只读这一个文件，不要做别的操作。',
].join('\n')

const sessionId = `proactive-fallback-${randomUUID().slice(0, 8)}`
const startedAt = Date.now()
await ask('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text: task }] })

let firstTurnEnded = false
const deadline = Date.now() + 420000
while (Date.now() < deadline) {
  await new Promise(r => setTimeout(r, 250))
  firstTurnEnded = frames.some(f => f.method === 'session.event' && f.params?.sessionId === sessionId
    && f.params?.event?.type === 'turn/end')
  if (firstTurnEnded) break
}

// 给兜底审阅与可能的改写留时间。
await new Promise(r => setTimeout(r, 120000))

const assistantMessages = []
const toolCalls = []
let turnEnds = 0
for (const f of frames) {
  if (f.method !== 'session.event' || f.params?.sessionId !== sessionId) continue
  const e = f.params.event
  const data = e?.data ?? {}
  if (e?.type === 'assistant/message') {
    assistantMessages.push({ turn: data.turn, step: data.step, text: (data.message?.content ?? []).map(b => b.text ?? '').join('') })
  }
  if (e?.type === 'tool/call') toolCalls.push({ name: data.name, callId: data.callId })
  if (e?.type === 'turn/end') turnEnds += 1
}

let diagLines = []
if (existsSync(DIAG)) diagLines = readFileSync(DIAG, 'utf8').split(/\r?\n/).filter(Boolean)
const diagEvents = []
for (const line of diagLines) {
  const m = /^\S+\s+(\S+)\s+(\{.*\})$/.exec(line.trim())
  if (m === null) continue
  try { diagEvents.push({ tag: m[1], data: JSON.parse(m[2]) }) } catch { /* not ours */ }
}
const proactiveStarts = diagEvents.filter(e => e.tag === 'proactive:start')
const finalStarts = diagEvents.filter(e => e.tag === 'final-review:start')
const outcome = diagEvents.find(e => e.tag === 'final-review:outcome')?.data ?? null
const handedBack = diagEvents.find(e => e.tag === 'final-review:handed-back')?.data ?? null

const record = {
  id: 'proactive-fallback-01',
  sessionId,
  profile: PROFILE,
  patch: PATCH,
  durationMs: Date.now() - startedAt,
  turnEnded: firstTurnEnded,
  turnEndCount: turnEnds,
  toolCallNames: toolCalls.map(c => c.name),
  toolCallCount: toolCalls.length,
  assistantMessageCount: assistantMessages.length,
  hostSchemaErrors: hostErrors,
  proactiveStarts: proactiveStarts.length,
  finalReviewStarts: finalStarts.length,
  outcome: outcome?.outcome ?? null,
  adviceChars: outcome?.adviceChars ?? 0,
  handedBack: handedBack !== null,
  usage: outcome?.usage ?? null,
}
record.verdict = {
  // 巡检确实没覆盖（否则这个探针测的不是兜底路径）。
  patrolDidNotCover: record.proactiveStarts === 0,
  // 兜底补上了，且只补一次。
  fallbackFiredOnce: record.finalReviewStarts === 1,
  outcomeClassified: record.outcome === 'advice' || record.outcome === 'no_concerns',
  adviceHandedBack: record.outcome === 'advice' ? record.handedBack : true,
  rewriteHappened: record.outcome === 'advice' ? record.assistantMessageCount >= 2 : true,
  noSchemaError: hostErrors.length === 0,
}
writeFileSync(OUT, `${JSON.stringify(record)}\n`)
console.log(JSON.stringify(record, null, 2))
try { send({ jsonrpc: '2.0', method: 'shutdown' }) } catch { /* gone */ }
child.kill()
try { rmSync(workspace, { recursive: true, force: true }) } catch { /* best effort */ }
process.exit(0)
