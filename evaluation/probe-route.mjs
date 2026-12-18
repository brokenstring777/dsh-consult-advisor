/**
 * 单条路由探测：跑一个样本臂，报告顾问状态、延迟与是否出现重复派发迹象。
 * 用法：node evaluation/probe-route.mjs --id plan-01 --out evaluation/probe.jsonl
 * 需要真人终端（确认包逐次显示）。
 */
import { spawn } from 'node:child_process'
import { readFileSync, appendFileSync, existsSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { answerLiveQuestion, requireInteractiveConsent } from './live-consent.mjs'
import { createIsolatedDecisionOverlay } from './isolated-decision-log.mjs'

const ISOLATED_DECISION = createIsolatedDecisionOverlay('probe-route')

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i < 0 ? fallback : args[i + 1]
}

const SAMPLE_ID = arg('id', 'plan-01')
const OUT = arg('out', 'evaluation/probe.jsonl')
const samples = JSON.parse(readFileSync('evaluation/samples.json', 'utf8'))
const sample = [...samples.complex, ...samples.simple].find(s => s.id === SAMPLE_ID)
if (sample === undefined) throw new Error(`sample not found: ${SAMPLE_ID}`)
requireInteractiveConsent()
if (existsSync(OUT)) rmSync(OUT)

const app = process.env.DSH_APP_DIR ?? 'C:\\Users\\Z\\AppData\\Local\\Programs\\DeepSeek Harness'
const child = spawn(`${app}\\DeepSeek Harness.exe`, [
  '--expose-internals',
  `${app}\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js`,
  '--profile', 'advisor-sdk',
  '--patch', ISOLATED_DECISION.patch,
], {
  cwd: process.env.USERPROFILE + '/.dsh/profiles/advisor-sdk',
  stdio: ['pipe', 'pipe', 'pipe'],
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    DSH_PERMISSION_MODE: 'danger-full-access',
    CONSULT_ADVISOR_DIAG: '1',
    CONSULT_ADVISOR_DIAG_FILE: 'C:/Users/Z/Documents/dsh顾问/consult-advisor/evaluation/probe.route-diag.log',
  },
})

const frames = []
let buffer = ''
const pending = new Map()
let answerCount = 0
const hostErrors = []

const send = (obj) => { try { child.stdin.write(JSON.stringify(obj) + '\n') } catch { /* gone */ } }
const ask = (method, params, timeoutMs = 30000) => new Promise((resolve, reject) => {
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
  if (/JsonSchemaError|unsupported JSON schema/.test(text)) hostErrors.push(text.trim())
})

await new Promise(r => setTimeout(r, 9000))
await ask('initialize', {
  cwd: process.cwd(), provider: 'custom-sssai', model: 'deepseek-v4.1-flash',
  reasoningEffort: 'medium', capabilities: { userQuestions: true },
})

const sessionId = `probe-${sample.id}-${randomUUID().slice(0, 8)}`
const prompt = `【请顾问】${sample.task}\n\n只回答复核意见，不要读写文件、不要运行命令、不要查看工作区。`
const startedAt = Date.now()
await ask('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text: prompt }] })

let ended = false
const deadline = Date.now() + 300000
while (Date.now() < deadline) {
  await new Promise(r => setTimeout(r, 250))
  ended = frames.some(f => f.method === 'session.event' && f.params?.sessionId === sessionId
    && f.params?.event?.type === 'turn/end')
  if (ended) break
}
await new Promise(r => setTimeout(r, 2000))

let advisorCalls = 0
let advisorResults = 0
let result = null
const callIds = new Set()
const llmRetries = []
for (const f of frames) {
  if (f.method !== 'session.event' || f.params?.sessionId !== sessionId) continue
  const e = f.params.event
  if (e?.type === 'tool/call' && e.data?.name === 'consult_advisor') { advisorCalls += 1; callIds.add(e.data.callId) }
  if (e?.type === 'llm/retry' || e?.type === 'llm/retry-started') llmRetries.push(e.type)
  if (e?.type === 'tool/result' && callIds.has(e.data?.message?.source?.callId)) {
    advisorResults += 1
    const text = (e.data?.message?.content ?? []).map(b => b.text ?? '').join('')
    try { result = JSON.parse(text) } catch { /* not ours */ }
  }
}
const record = {
  id: sample.id,
  sessionId,
  hostSchemaErrors: hostErrors,
  advisorCalls,
  advisorResults,
  llmRetries,
  answers: answerCount,
  durationMs: Date.now() - startedAt,
  turnEnded: ended,
  advisor: result,
}
appendFileSync(OUT, JSON.stringify(record) + '\n')
console.log(JSON.stringify(record, null, 2))
try { send({ jsonrpc: '2.0', method: 'shutdown' }) } catch { /* gone */ }
child.kill()
process.exit(0)
