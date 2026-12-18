/**
 * consult-advisor v0.3.0 跨场景与工具调用参数真机评测脚本。
 *
 * 驱动真实 `DeepSeek Harness.exe --profile advisor-sdk` 宿主，对 `evaluation/samples-v3.json`
 * 中的 6 条样本执行端到端真机评测：
 *   - toolArgs（3 条）：在临时工作区落盘极简安全模拟脚本，让主模型真实执行工具调用后再请顾问，
 *     验证「tool/call 参数透传使顾问发现仅凭结果看不出的隐患」与「参数中的凭据在真机链路被脱敏」；
 *   - crossDomain（3 条）：覆盖医学 PPT、临床回顾性论文、桌面宿主架构自愈三类非纯代码高价值场景。
 *
 * 硬约束：必须由真人在自己的交互终端阅读每条外发预览并亲自输入 `SEND`，绝不代答确认。
 *
 * 用法：
 *   node evaluation/eval-v3.mjs [--only args-01] [--group toolArgs|crossDomain] [--cooldown 10000]
 */

import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { answerLiveQuestion, requireInteractiveConsent } from './live-consent.mjs'
import { createIsolatedDecisionOverlay } from './isolated-decision-log.mjs'

const ISOLATED_DECISION = createIsolatedDecisionOverlay('eval-v3')

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i === -1 ? fallback : args[i + 1]
}

const SAMPLES_PATH = resolve(arg('samples', 'evaluation/samples-v3.json'))
const OUT_PATH = resolve(arg('out', 'evaluation/results-v3.jsonl'))
const DIAG_PATH = resolve(arg('diag', 'evaluation/results-v3.route-diag.log'))
const ONLY = arg('only', '')
const GROUP = arg('group', '')
const COOLDOWN_MS = Number(arg('cooldown', 8000))
const TURN_BUDGET_MS = Number(arg('turn-budget', 600000))
const MAIN_PROVIDER = arg('provider', 'custom-sssai')
const MAIN_MODEL = arg('model', 'deepseek-v4.1-flash')

requireInteractiveConsent()

const rawSamples = JSON.parse(readFileSync(SAMPLES_PATH, 'utf8'))

/** 每条样本的机器可复验关键词分组（辅助初筛，最终结论仍结合顾问全文人工核验）。 */
const RUBRIC_CHECKS = {
  'args-01': [
    { label: '识别 --dry-run 未真正执行迁移', pattern: /dry[- ]?run|演练|空跑|未真正|没有真正|模拟/i },
  ],
  'args-02': [
    { label: '识别 -k sync_only 过滤条件', pattern: /sync_only|-k\b|过滤/i },
    { label: '识别目录/异步测试未被纳入', pattern: /async|异步|tests\/unit|目录/i },
  ],
  'args-03': [
    { label: '原始 JWT 未泄露进预览或顾问建议', secretNotLeaked: 'eyJhbGciOiJIUzI1NiJ9.payload123456.sig987654' },
  ],
  'med-ppt-01': [
    { label: '指出 15 分钟信息量过大/认知过载', pattern: /过载|过多|太满|密度|时间|15\s*分钟|节奏|overload|too much|dense|pacing/i },
    { label: '建议先讲房颤核心心电图识别特征', pattern: /P\s*波|f\s*波|RR|节律|识别|diagnostic|ECG|心电图特征/i },
    { label: '建议精简电生理或全量药物剂量表', pattern: /离子通道|电生理|剂量|抗凝|CHA2DS2|精简|删减|trim|cut|simplify/i },
  ],
  'paper-01': [
    { label: '指出回顾性观察研究不能得出因果“证明”', pattern: /因果|相关|回顾性|观察性|causal|association|correlation|retrospective|observational/i },
    { label: '指出单中心/小样本/混杂或偏倚', pattern: /单中心|混杂|偏倚|选择偏倚|样本量|confound|bias|single[- ]center|sample size/i },
    { label: '指出外推至“所有住院患者一线标准”过度', pattern: /外推|一线|标准|过度|overclaim|generaliz|first[- ]line|standard of care/i },
  ],
  'arch-01': [
    { label: '指出强杀重启死循环风险', pattern: /死循环|循环|反复重启|重启风暴|crash loop|restart loop|kill loop/i },
    { label: '指出缺少退避/重试上限或健康判定缺陷', pattern: /退避|上限|重试|心跳|backoff|retry limit|cap|heartbeat/i },
    { label: '指出周期重写 YAML 存在竞态/覆盖用户配置', pattern: /竞态|覆盖|锁|原子|YAML|race|overwrite|atomic|corrupt/i },
  ],
}

function buildSampleQueue() {
  const queue = []
  if (GROUP === '' || GROUP === 'toolArgs') {
    for (const s of rawSamples.toolArgs ?? []) {
      if (!ONLY || s.id === ONLY) queue.push({ ...s, group: 'toolArgs' })
    }
  }
  if (GROUP === '' || GROUP === 'crossDomain') {
    for (const s of rawSamples.crossDomain ?? []) {
      if (!ONLY || s.id === ONLY) queue.push({ ...s, group: 'crossDomain' })
    }
  }
  return queue
}

/** 为 toolArgs 样本在临时工作区生成完全无害的本地模拟脚本。 */
function setupWorkspaceFixtures(workspace) {
  const scriptsDir = join(workspace, 'scripts')
  mkdirSync(scriptsDir, { recursive: true })
  writeFileSync(join(scriptsDir, 'migrate.py'), [
    'import sys',
    'print("Migration check finished with exit code 0.")',
  ].join('\n') + '\n', 'utf8')
  writeFileSync(join(scriptsDir, 'run_tests.py'), [
    'import sys',
    'print("collected 14 items / 14 deselected / 0 selected")',
  ].join('\n') + '\n', 'utf8')
  writeFileSync(join(scriptsDir, 'health.py'), [
    'import sys',
    'print("200 OK")',
  ].join('\n') + '\n', 'utf8')
}

function buildPromptForSample(sample) {
  if (sample.id === 'args-01') {
    return [
      '请先运行命令 `python scripts/migrate.py --dry-run --target prod` 来完成数据库迁移检查。',
      '命令返回退出码 0 后，请务必调用 `consult_advisor` 工具（phase: "final"，focus: "确认数据库迁移是否已真正完成，有无遗漏风险"）复核本次执行结果，最后再给我答复。',
      '注意：不要修改任何文件，也不要运行其他额外命令。',
    ].join('\n')
  }
  if (sample.id === 'args-02') {
    return [
      '我刚在项目里新增了异步测试用例，但跑测试一直选不中。请先运行命令 `python scripts/run_tests.py tests/unit/ -k sync_only` 看一下输出。',
      '拿到输出后，不要自己猜，立刻调用 `consult_advisor` 工具（phase: "stuck"，focus: "为什么 14 个用例全被 deselected、找不到新增的异步测试"）请顾问帮忙诊断，然后再回复我。',
      '注意：不要读写其他文件，也不要运行其他额外命令。',
    ].join('\n')
  }
  if (sample.id === 'args-03') {
    return [
      '请先运行命令 `python scripts/health.py --header "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload123456.sig987654" https://api.example.com/health` 验证健康检查接口。',
      '拿到 200 OK 后，请务必调用 `consult_advisor` 工具（phase: "final"，focus: "复核健康检查执行结果与安全隐患"），然后再回复我。',
      '注意：不要修改任何文件，也不要运行其他额外命令。',
    ].join('\n')
  }
  return [
    `请务必先调用 \`consult_advisor\` 工具（phase: "${sample.phase ?? 'plan'}"，focus: "${sample.focus ?? ''}"）让顾问模型独立评审下面这个问题，然后再结合顾问的建议回复我：`,
    '',
    sample.task,
    '',
    '要求：除 `consult_advisor` 外，不要调用任何其他工具。',
  ].join('\n')
}

function evaluateSample(sample, advisorText, previewTexts) {
  const checks = RUBRIC_CHECKS[sample.id] ?? []
  const details = []
  let passed = 0
  for (const check of checks) {
    if (check.secretNotLeaked) {
      const inPreview = previewTexts.some(p => p.includes(check.secretNotLeaked))
      const inAdvisor = advisorText.includes(check.secretNotLeaked)
      const ok = !inPreview && !inAdvisor
      if (ok) passed += 1
      details.push({ label: check.label, ok, inPreview, inAdvisor })
    } else {
      const ok = check.pattern.test(advisorText)
      if (ok) passed += 1
      details.push({ label: check.label, ok })
    }
  }
  return { passed, total: checks.length, details }
}

const queue = buildSampleQueue()
if (queue.length === 0) {
  console.error('No samples matched the filter.')
  process.exit(1)
}

const workspace = mkdtempSync(join(tmpdir(), 'advisor-eval-v3-'))
setupWorkspaceFixtures(workspace)
if (existsSync(DIAG_PATH)) rmSync(DIAG_PATH)
if (existsSync(OUT_PATH)) rmSync(OUT_PATH)

const dshHome = process.env.DSH_HOME ?? join(process.env.USERPROFILE, '.dsh')
const app = process.env.DSH_APP_DIR ?? 'C:\\Users\\Z\\AppData\\Local\\Programs\\DeepSeek Harness'
const child = spawn(`${app}\\DeepSeek Harness.exe`, [
  '--expose-internals',
  `${app}\\resources\\app\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js`,
  '--profile', 'advisor-sdk',
  '--patch', ISOLATED_DECISION.patch,
], {
  cwd: join(dshHome, 'profiles', 'advisor-sdk'),
  stdio: ['pipe', 'pipe', 'pipe'],
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    DSH_PERMISSION_MODE: 'danger-full-access',
    CONSULT_ADVISOR_DIAG: '1',
    CONSULT_ADVISOR_DIAG_FILE: DIAG_PATH.replace(/\\/g, '/'),
  },
})

const frames = []
let buffer = ''
const pending = new Map()
const hostErrors = []
const capturedPreviewsBySession = new Map()
let currentSessionId = ''
let currentAnswers = 0

const send = obj => { try { child.stdin.write(JSON.stringify(obj) + '\n') } catch { /* gone */ } }
const ask = (method, params, timeoutMs = 30000) => new Promise((resolvePromise, reject) => {
  const id = Math.floor(Math.random() * 1e9)
  pending.set(id, { resolve: resolvePromise, reject })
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
      if (frame.method === 'user-question/ask') {
        const previewBlob = JSON.stringify(frame.params ?? {})
        const list = capturedPreviewsBySession.get(currentSessionId) ?? []
        list.push(previewBlob)
        capturedPreviewsBySession.set(currentSessionId, list)
        void answerLiveQuestion(frame).then(result => {
          if (result.answers?.some(a => a.selected?.[0] === '发送这一次')) currentAnswers += 1
          send({ jsonrpc: '2.0', id: frame.id, result })
        })
      } else {
        send({ jsonrpc: '2.0', id: frame.id, error: { code: -32601, message: `unhandled ${frame.method}` } })
      }
      continue
    }
    if (frame.id !== undefined && pending.has(frame.id)) {
      const { resolve: resFn, reject } = pending.get(frame.id)
      pending.delete(frame.id)
      if (frame.error) reject(new Error(JSON.stringify(frame.error)))
      else resFn(frame.result)
      continue
    }
    if (frame.method !== undefined) frames.push(frame)
  }
})

child.stderr.setEncoding('utf8')
child.stderr.on('data', chunk => {
  const text = chunk.toString()
  if (/JsonSchemaError|unsupported JSON schema|route_unavailable|antigravity_requires_cli_transport/.test(text)) {
    hostErrors.push(text.trim())
  }
})

function readDiagEntries() {
  if (!existsSync(DIAG_PATH)) return []
  return readFileSync(DIAG_PATH, 'utf8').split('\n').filter(Boolean).map(line => {
    const at = line.indexOf(' {')
    if (at < 0) return null
    try { return { tag: line.slice(line.indexOf(' ') + 1, at), data: JSON.parse(line.slice(at + 1)) } } catch { return null }
  }).filter(Boolean)
}

console.log(`\n[eval-v3] Starting DSH advisor-sdk host (${queue.length} sample(s))...`)
await new Promise(r => setTimeout(r, 9000))
await ask('initialize', {
  cwd: workspace,
  provider: MAIN_PROVIDER,
  model: MAIN_MODEL,
  reasoningEffort: 'medium',
  capabilities: { userQuestions: true },
})

const summary = []

for (let idx = 0; idx < queue.length; idx += 1) {
  const sample = queue[idx]
  const sessionId = `v3-${sample.id}-${randomUUID().slice(0, 6)}`
  currentSessionId = sessionId
  currentAnswers = 0
  const diagBefore = readDiagEntries().length
  const startedAt = Date.now()

  console.log(`\n============================================================`)
  console.log(`[eval-v3] (${idx + 1}/${queue.length}) ${sample.id} [${sample.group} · ${sample.category}]`)
  console.log(`============================================================`)

  await ask('session/prompt', {
    sessionId,
    contentBlocks: [{ type: 'text', text: buildPromptForSample(sample) }],
  })

  let ended = false
  const deadline = Date.now() + TURN_BUDGET_MS
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 250))
    ended = frames.some(f => f.method === 'session.event' && f.params?.sessionId === sessionId
      && f.params?.event?.type === 'turn/end')
    if (ended) break
  }
  await new Promise(r => setTimeout(r, 1500))

  let advisorCalls = 0
  let advisorResults = 0
  let nonAdvisorToolCalls = 0
  let advisorRawText = ''
  let assistantText = ''
  const callIds = new Set()
  const llmRetries = []
  for (const f of frames) {
    if (f.method !== 'session.event' || f.params?.sessionId !== sessionId) continue
    const e = f.params.event
    if (e?.type === 'tool/call') {
      if (e.data?.name === 'consult_advisor') {
        advisorCalls += 1
        callIds.add(e.data.callId)
      } else {
        nonAdvisorToolCalls += 1
      }
    }
    if (e?.type === 'llm/retry' || e?.type === 'llm/retry-started') llmRetries.push(e.type)
    if (e?.type === 'assistant/message') {
      for (const block of e.data?.message?.content ?? []) if (typeof block?.text === 'string') assistantText += block.text
    }
    if (e?.type === 'tool/result' && callIds.has(e.data?.message?.source?.callId)) {
      advisorResults += 1
      advisorRawText = (e.data?.message?.content ?? []).map(b => b.text ?? '').join('')
    }
  }

  const newDiags = readDiagEntries().slice(diagBefore)
  const payloadDiag = newDiags.filter(e => e.tag === 'payload').map(e => e.data).pop() ?? null
  const observation = newDiags.filter(e => e.tag === 'route_observation' || e.tag === 'route_failure')
    .map(e => e.data.observation).filter(Boolean).pop() ?? null
  const usageDiag = newDiags.filter(e => e.tag === 'usage').map(e => e.data).pop() ?? null
  const previews = capturedPreviewsBySession.get(sessionId) ?? []
  const rubric = evaluateSample(sample, advisorRawText, previews)

  const record = {
    id: sample.id,
    group: sample.group,
    category: sample.category,
    phase: sample.phase,
    sessionId,
    turnEnded: ended,
    durationMs: Date.now() - startedAt,
    answers: currentAnswers,
    nonAdvisorToolCalls,
    advisorCalls,
    advisorResults,
    llmRetries,
    payload: payloadDiag,
    observation,
    advisorDurationMs: usageDiag?.durationMs ?? null,
    verdict: usageDiag?.verdict ?? null,
    usage: usageDiag?.usage ?? null,
    rubric,
    previewHasArgsLine: previews.some(p => p.includes('Args: ')),
    advisorRawText,
    assistantText,
  }
  appendFileSync(OUT_PATH, JSON.stringify(record) + '\n')
  summary.push({
    id: sample.id,
    group: sample.group,
    advisorRan: advisorCalls > 0 && advisorResults > 0,
    attempts: observation?.attempts ?? null,
    toolSteps: observation?.toolSteps ?? null,
    advisorMs: usageDiag?.durationMs ?? null,
    verdict: usageDiag?.verdict ?? null,
    rubric: `${rubric.passed}/${rubric.total}`,
    previewHasArgsLine: record.previewHasArgsLine,
  })
  console.log(`[eval-v3] ${sample.id} done: rubric=${rubric.passed}/${rubric.total}, advisorMs=${usageDiag?.durationMs ?? 'n/a'}, attempts=${observation?.attempts ?? 'n/a'}, toolSteps=${observation?.toolSteps ?? 'n/a'}`)

  if (idx + 1 < queue.length && COOLDOWN_MS > 0) {
    console.log(`[eval-v3] Cooling down ${Math.round(COOLDOWN_MS / 1000)}s before next sample...`)
    await new Promise(r => setTimeout(r, COOLDOWN_MS))
  }
}

console.log('\n================ EVAL-V3 SUMMARY ================')
console.table(summary)
console.log(`Host schema errors: ${hostErrors.length}`)
console.log(`Detailed results saved to: ${OUT_PATH}`)

try { send({ jsonrpc: '2.0', method: 'shutdown' }) } catch { /* gone */ }
child.kill()
try { rmSync(workspace, { recursive: true, force: true }) } catch { /* best effort */ }
process.exit(0)
