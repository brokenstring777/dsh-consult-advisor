/**
 * 强制路径实机探测：用"未知模型"逼适配器在 prepared.stream 之下重派发。
 *
 * 原理（读 dsh-agy-link@0.6.138 dist/index.js 实证）：
 *   - 适配器的 resolveModel 对未知 slug 不抛错，只合成一份模型信息，因此
 *     prepareCall 会放行，agy 进程真的被 spawn；
 *   - agy 在推理前就以 "not recognized as a known model" 失败 → 零输出；
 *   - A_ 的 Bu 分支命中 → pool.selectAccount() 换账号 → 第二次真实 spawn；
 *   - 两次 spawn 各产生一个 init 事件 → 插件观测到 attempts=2，必须把整份
 *     结果作废（unavailable / route_redispatched）。
 * 代价：两次 spawn 都在模型校验阶段失败，**不消耗模型 token**，不动账号池。
 *
 * 脚本会临时把 advisor-sdk profile 里 consult-advisor 的 model 改成一个
 * 不存在的 slug，结束后（finally / SIGINT / SIGTERM）按原字节还原并校验 SHA-256。
 *
 * 需要真人终端：确认包由操作者本人输入 SEND；助手不代答。
 *
 * 用法：node evaluation/probe-route-failover.mjs [--out evaluation/probe-failover.jsonl]
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { answerLiveQuestion, requireInteractiveConsent } from './live-consent.mjs'
import { createIsolatedDecisionOverlay } from './isolated-decision-log.mjs'

const ISOLATED_DECISION = createIsolatedDecisionOverlay('probe-route-failover')

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? fallback : args[i + 1]
}

const OUT = resolve(arg('out', 'evaluation/probe-failover.jsonl'))
const DIAG = resolve(arg('diag', 'evaluation/probe-failover.route-diag.log'))
const PROFILE = resolve(process.env.USERPROFILE ?? '', '.dsh/profiles/advisor-sdk/cordis.patch.yml')
const GOOD_MODEL = 'gemini-4-hydrogen-medium'
const BOGUS_MODEL = 'gemini-4-hydrogen-contract-probe-bogus'
requireInteractiveConsent()

const original = readFileSync(PROFILE)
const originalHash = createHash('sha256').update(original).digest('hex')
const patched = original.toString('utf8').replace(`model: ${GOOD_MODEL}`, `model: ${BOGUS_MODEL}`)
if (patched === original.toString('utf8')) {
  throw new Error(`profile does not contain "model: ${GOOD_MODEL}" — refusing to patch`)
}
if (existsSync(DIAG)) rmSync(DIAG)
if (existsSync(OUT)) rmSync(OUT)

let restored = false
const restore = () => {
  if (restored) return
  writeFileSync(PROFILE, original)
  const now = createHash('sha256').update(readFileSync(PROFILE)).digest('hex')
  restored = true
  console.log(now === originalHash
    ? `profile restored (sha256 ${now.slice(0, 12)}…)`
    : `PROFILE RESTORE MISMATCH: expected ${originalHash}, got ${now}`)
}
process.on('SIGINT', () => { restore(); process.exit(130) })
process.on('SIGTERM', () => { restore(); process.exit(143) })

writeFileSync(PROFILE, patched)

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
    CONSULT_ADVISOR_DIAG_FILE: DIAG.replace(/\\/g, '/'),
  },
})

const frames = []
let buffer = ''
const pending = new Map()
let answerCount = 0

const send = (obj) => { try { child.stdin.write(JSON.stringify(obj) + '\n') } catch { /* gone */ } }
const ask = (method, params, timeoutMs = 30000) => new Promise((resolveAsk, reject) => {
  const id = Math.floor(Math.random() * 1e9)
  pending.set(id, { resolve: resolveAsk, reject })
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
      const { resolve: ok, reject } = pending.get(frame.id)
      pending.delete(frame.id)
      if (frame.error) reject(new Error(JSON.stringify(frame.error)))
      else ok(frame.result)
      continue
    }
    if (frame.method !== undefined) frames.push(frame)
  }
})

try {
  await new Promise(r => setTimeout(r, 9000))
  await ask('initialize', {
    cwd: process.cwd(), provider: 'custom-sssai', model: 'deepseek-v4.1-flash',
    reasoningEffort: 'medium', capabilities: { userQuestions: true },
  })

  const sessionId = `failover-${randomUUID().slice(0, 8)}`
  const prompt = '【请顾问】请复核我下面这个判断：把两个已排序整数数组合并时，先各自逆序再从尾部归并，比从头归并更省搬移。\n\n要求：只回答复核意见，不要读写文件、不要运行命令、不要查看工作区。'
  const startedAt = Date.now()
  await ask('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text: prompt }] })

  let ended = false
  const deadline = Date.now() + 600000
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 250))
    ended = frames.some(f => f.method === 'session.event' && f.params?.sessionId === sessionId
      && f.params?.event?.type === 'turn/end')
    if (ended) break
  }
  await new Promise(r => setTimeout(r, 2000))

  let advisorCalls = 0
  let advisorResults = 0
  let advisor = null
  const callIds = new Set()
  for (const f of frames) {
    if (f.method !== 'session.event' || f.params?.sessionId !== sessionId) continue
    const e = f.params.event
    if (e?.type === 'tool/call' && e.data?.name === 'consult_advisor') { advisorCalls += 1; callIds.add(e.data.callId) }
    if (e?.type === 'tool/result' && callIds.has(e.data?.message?.source?.callId)) {
      advisorResults += 1
      const text = (e.data?.message?.content ?? []).map(b => b.text ?? '').join('')
      try { advisor = JSON.parse(text) } catch { /* not ours */ }
    }
  }

  const diagEntries = existsSync(DIAG)
    ? readFileSync(DIAG, 'utf8').split('\n').filter(Boolean).map(line => {
      const at = line.indexOf(' {')
      if (at === -1) return null
      try { return { tag: line.slice(line.indexOf(' ') + 1, at), data: JSON.parse(line.slice(at + 1)) } } catch { return null }
    }).filter(Boolean)
    : []
  const observation = diagEntries
    .filter(e => e.tag === 'route_observation' || e.tag === 'route_failure')
    .map(e => e.data.observation).filter(Boolean).pop() ?? null

  const record = {
    sessionId,
    bogusModel: BOGUS_MODEL,
    advisorCalls,
    advisorResults,
    answers: answerCount,
    turnEnded: ended,
    durationMs: Date.now() - startedAt,
    observation,
    advisor,
  }
  record.verdict = {
    advisorRan: advisorCalls > 0 && advisorResults > 0,
    redispatchObserved: (observation?.attempts ?? 0) > 1,
    pluginDiscarded: advisor?.status === 'unavailable' && advisor?.reason === 'route_redispatched',
    // attempts<=1 说明 agy 在打印 init 之前就退出了，这条路径测不到重派发。
    demonstrated: (observation?.attempts ?? 0) > 1 && advisor?.reason === 'route_redispatched',
    anomaly: advisor?.status === 'ok' ? 'agy accepted the bogus slug and produced an answer' : undefined,
  }
  appendFileSync(OUT, JSON.stringify(record) + '\n')
  console.log(JSON.stringify(record, null, 2))
} finally {
  try { send({ jsonrpc: '2.0', method: 'shutdown' }) } catch { /* gone */ }
  child.kill()
  restore()
}
process.exit(0)
