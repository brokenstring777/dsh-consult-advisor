/**
 * 多信号「卡住」判定器（纯函数 + 轻量按会话状态机）。
 *
 * 解决单一 `consecutiveFailures` 漏报「工具都成功但方向错了」的问题：
 *   1. `consecutive_errors`: 连续工具报错（兼容既有信号）
 *   2. `tool_calls`: 本轮 / 自上次咨询以来工具调用数超阈值
 *   3. `file_churn`: 同一文件反复读写/修改
 *   4. `stagnation`: 长时间（且多步）未收敛，或连续多步无实质改动/验证通过
 *   5. `test_failures`: 自测 / 验证命令反复失败（含 pwsh 非零退出码与失败输出）
 *
 * 简单任务（低工具数、无反复踩坑、快速收敛）全部信号保持静默，零打扰、不额外注提示词。
 * 为避免 `runtimeContext.project` 每步重复注入相同提醒，触发状态按信号签名锁存；
 * 调用 `consult_advisor`、新人工消息或新一轮开始时清零重计。
 */

import { createHash } from 'node:crypto'
import { unwrapToolCall } from './conversation.js'
import { classifyToolCall } from './delivery.js'

const FILE_READ_TOOLS = new Set(['read', 'read_file', 'read_image'])
const FILE_WRITE_TOOLS = new Set(['write', 'edit', 'write_file', 'edit_file', 'apply_patch'])
const COMMAND_TOOLS = new Set(['pwsh', 'bash', 'ops_bash', 'shell', 'terminal', 'run_command'])

const SEARCH_OR_READONLY_CMD_RE = /^\s*(?:rg|grep|select-string|findstr|get-childitem|gci|ls|dir|cat|type|get-content|gc|head|tail|pwd|test-path|which|where(?:\.exe)?|git\s+(?:status|diff|log|show|branch))\b/i
const VERIFICATION_CMD_RE = /\b(?:node\s+--test|npm\s+(?:test|run\s+(?:test|check|lint|build|verify))|pnpm\s+(?:test|run\s+(?:test|check|lint|build|verify))|yarn\s+(?:test|check|lint|build|verify)|pytest|py(?:thon3?)?(?:\s+-\d+(?:\.\d+)?)?\s+-m\s+(?:pytest|unittest)|vitest|jest|mocha|ava|tap|cargo\s+(?:test|check)|go\s+test|tsc\b|eslint\b|ruff\b|mypy\b|flake8\b)\b/i
const SCRIPT_EXEC_CMD_RE = /(?:^|[;&|]\s*)(?:node|python|python3|deno|bun)\s+(?!-v\b|--version\b)/i
const EXIT_FAILURE_RE = /\[exit code:\s*[1-9]\d*\]|\[timed out after \d+ms\]/i
// 只认**正**失败数：`0 failed` / `# fail 0` 是通过，不是失败（B7）。
const TEST_FAIL_OUTPUT_RE = /^\s*(?:not ok \d+|FAIL\b|AssertionError\b|SyntaxError:|TypeError:|ReferenceError:|#\s*fail\s+[1-9]\d*)|\b[1-9]\d*\s+failed\b/im

/**
 * 明确终态里的失败数（`12 passed, 0 failed` / `# fail 0` / `3 failing`）。
 *
 * 终态里写了失败数就是权威结论：**失败数为 0 就是通过**，哪怕正文里还有
 * 「FAIL」「not ok」字样（可能是被跳过的用例名或历史输出）。
 * @param {string} text 工具输出文本。
 * @returns {number|undefined} 失败数；没有明确终态时返回 undefined。
 */
export function explicitFailureCount(text) {
  if (typeof text !== 'string' || text === '') return undefined
  let worst
  const take = raw => {
    const count = Number(raw)
    if (!Number.isFinite(count) || count < 0) return
    if (worst === undefined || count > worst) worst = count
  }
  for (const match of text.matchAll(/\b(\d+)\s+(?:failed|failing)\b/gi)) take(match[1])
  for (const match of text.matchAll(/^\s*[#ℹ]\s*fail\s+(\d+)\s*$/gim)) take(match[1])
  return worst
}

/**
 * 验证器键：同一条命令算同一个验证器。
 *
 * 成功只清**这个验证器**的失败集合；别的验证器 / 别的脚本留下的失败不能被
 * 一次不相干的通过抹掉（B7）。
 * @param {unknown} command 命令正文。
 * @returns {string} 验证器键。
 */
function verifierKeyOf(command) {
  const text = typeof command === 'string' ? command.replace(/\s+/g, ' ').trim().toLowerCase() : ''
  return text === '' ? 'verification:unknown' : `verification:${text}`
}

const SAFE_DIR_SWITCH_RE = /^(?:cd(?:\s+\/d)?|pushd|set-location)\s+(?:"[^"\r\n`$]+"|'[^'\r\n]+'|[^\s"'&|;`$]+)$/i
const ENV_ASSIGNMENT_RE = /^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"\r\n`$]*"|'[^'\r\n]*'|[^\s"'&|;`$]*)\s+)+/

/**
 * 影子评分和采纳追踪只认实际执行的验证器；查询命令、通用脚本与可能掩盖退出码的复合命令不作证。
 * 允许安全前缀：`cd <dir> && <verifier>`（仅单段切目录，禁止验证器后再拼命令）、
 * 前置环境变量赋值（`NODE_ENV=test ...` / `cross-env ...`）及常见执行器包装（`npx` / `pnpm exec`）。
 */
export function isShadowVerifier(command) {
  if (typeof command !== 'string') return false
  if (/[;|`\r\n]|\$\(/.test(command)) return false
  let target = command.trim()
  if (target === '') return false
  if (target.includes('&&')) {
    const parts = target.split('&&')
    if (parts.length !== 2) return false
    if (!SAFE_DIR_SWITCH_RE.test(parts[0].trim())) return false
    target = parts[1].trim()
  }
  if (target.includes('&')) return false
  target = target.replace(/^cross-env\s+/i, '')
  target = target.replace(ENV_ASSIGNMENT_RE, '')
  const invocation = target.replace(/^(?:npx|pnpm exec|npm exec\s+--|uv run|poetry run)\s+/i, '')
  return invocation.search(VERIFICATION_CMD_RE) === 0
}

/** 提醒和影子评分共用终态：报错/非零退出优先，其次看明确计数，未知不算通过。 */
export function verificationOutcome(text, isError = false) {
  if (isError) return 'failed'
  if (typeof text !== 'string') return 'unknown'
  if (EXIT_FAILURE_RE.test(text)) return 'failed'
  const explicit = explicitFailureCount(text)
  if (explicit !== undefined) return explicit > 0 ? 'failed' : 'passed'
  if (TEST_FAIL_OUTPUT_RE.test(text) || /^(?:✖|FAILED\b)/im.test(text)) return 'failed'
  if (/\b[1-9]\d* passed\b|^\s*(?:\[exit code: 0\]|# pass [1-9]\d*|0 problems|all tests passed)\s*$/im.test(text)) return 'passed'
  return 'unknown'
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

// 试点初值（内部常量，不新增配置项）：B 类只接纯写入 churn 与同一非只读调用的稳定重复。
export const STUCK_B_FILE_WRITE_COUNT = 3
export const STUCK_B_FILE_WRITE_STEPS = 3
export const STUCK_B_REPEAT_CALL_COUNT = 3
const MAX_REPEAT_FINGERPRINTS = 256
const QUERY_LIKE_TOOL_RE = /(?:^|_)(?:get|list|read|search|query|find|view|status|inspect|show|fetch|lookup|resolve|check|stat|count|describe|explain|capabilities|help|snapshot|info)(?:_|$)/i

// 只把稳定参数序列化后送去哈希；原文不进入比较表或落盘事件。
function stableJson(value, depth = 0) {
  if (depth > 20) return '"[depth]"'
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(item => stableJson(item, depth + 1)).join(',')}]`
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableJson(value[key], depth + 1)}`).join(',')}}`
}

function isNonReadOnlyRepeatCandidate(toolName, args) {
  if (toolName === 'consult_advisor') return false
  // 普通读取和 list/get/status/search 这类天然可重复查询不进入 B 类。
  if (QUERY_LIKE_TOOL_RE.test(toolName)) return false
  return classifyToolCall(toolName, args) !== 'readonly'
}

// 同数量也可能换了失败用例；以排序后的用例/错误标记为准，不把耗时和用例序号当变化。
function failureSummary(text) {
  const count = explicitFailureCount(text)
  const markers = text.match(/^[ \t]*(?:not ok\b|FAIL(?:ED)?\b|✖|AssertionError\b|\w+Error:).*$/gim) ?? []
  const names = markers.map(line => line.trim().replace(/^not ok \d+ - /i, '').replace(/\s*\([\d.]+m?s\)$/, '')).sort()
  const fingerprint = digest(`${count}:${names.length ? names.join('\n') : count ?? text.trim()}`)
  return { fingerprint, count }
}

// 影子窗口独立于 evaluate 的候选与锁存。只在 step/end 结算，按完成步而非宿主步号冷却。
function createShadowScorer() {
  const stats = { score: 0, peak: 0, weak: 0, strong: 0, steps: 0 }
  const history = []
  const reminded = new Set()
  let lastReminder = -Infinity
  const newStep = () => ({ outcomes: new Map(), sources: new Set(), writes: new Set(), fresh: false })
  let pending = newStep()

  function observeResult(meta, text, isError) {
    for (const op of meta.fileOps) {
      if (op.kind !== 'write') continue
      const target = digest(op.signature)
      if (isError) {
        if (text.trim()) pending.outcomes.set(target, { fingerprint: digest(text.trim()) })
      } else {
        pending.writes.add(target)
        if (pending.outcomes.has(target) || history.some(step => step.outcomes.get(target))) {
          pending.outcomes.set(target, null)
        }
      }
    }
    if (meta.sourceKey && !isError) {
      pending.sources.add(meta.sourceKey)
      if (!history.some(step => step.sources.has(meta.sourceKey))) pending.fresh = true
    }
    if (!meta.shadowKey) return
    const outcome = verificationOutcome(text, isError)
    if (outcome === 'unknown') return
    pending.outcomes.set(meta.shadowKey, outcome === 'passed' ? null : failureSummary(text))
  }

  function finish(toolCalls, elapsedMs) {
    history.push(pending)
    if (history.length > 8) history.shift()
    pending = newStep()
    stats.steps += 1
    const previous = new Map()
    const signals = new Map()
    let lastError
    let differentErrors = ''
    let progress = false
    let revision = 0
    const writeCounts = new Map()
    for (const step of history) {
      if (step.writes.size) revision += 1
      for (const key of step.writes) writeCounts.set(key, (writeCounts.get(key) ?? 0) + 1)
      progress = step.fresh
      if (step.fresh) {
        previous.clear()
        lastError = null
        differentErrors = ''
      }
      for (const [key, failure] of step.outcomes) {
        const prior = previous.get(key)
        const improved = !failure || (failure.count > 0 && failure.count < prior?.count)
        if (improved) {
          progress = true
          writeCounts.clear()
        }
        const expanded = failure && prior && revision > prior.revision && failure.count > prior.count
        if (expanded || (failure && prior?.fingerprint === failure.fingerprint)) signals.set(key, failure.fingerprint)
        else signals.delete(key)
        const error = failure && `${key}:${failure.fingerprint}`
        differentErrors = !improved && lastError && lastError !== error ? `${lastError}|${error}` : ''
        lastError = error
        previous.set(key, failure && { ...failure, revision })
      }
    }
    const churn = [...writeCounts].find(([, count]) => count >= 3)?.[0]
    const reading = history.filter(step => step.sources.size && !step.outcomes.size && !step.writes.size).length
    const load = toolCalls >= 16 || reading >= 5 || (history.length === 8 && elapsedMs >= 180_000)
    // 反复修改与复验失败可能同源；只取较高者。分别记住每个指纹，避免旧项出窗再提醒。
    const medium = differentErrors || churn
    const points = signals.size ? 4 * signals.size : medium ? 2 : 0
    stats.score = Math.max(0, points + Number(load) - (progress ? 2 : 0))
    stats.peak = Math.max(stats.peak, stats.score)
    if (stats.score < 3 || stats.steps - lastReminder < 5 || stats.weak + stats.strong >= 2) return
    const signatures = signals.size ? [...signals].map(([key, fingerprint]) => `${key}:${fingerprint}`) : [medium]
    if (signatures.every(signature => reminded.has(signature))) return
    for (const signature of signatures) reminded.add(signature)
    lastReminder = stats.steps
    if (stats.score === 3) stats.weak += 1
    else stats.strong += 1
  }

  return {
    observeResult,
    finish,
    snapshot: () => ({ ...stats }),
    startStep() { pending = newStep() },
    resetWindow() {
      history.length = 0
      pending = newStep()
      stats.score = 0
    },
  }
}

/**
 * 解析 `tool/call` 的原始 arguments。
 * @param {unknown} raw 原始参数（字符串或对象）。
 * @returns {Record<string, unknown>} 解析后的对象，失败时返回空对象。
 */
export function parseCallArgs(raw) {
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) return raw
  if (typeof raw !== 'string') return {}
  const trimmed = raw.trim()
  if (trimmed === '') return {}
  try {
    const parsed = JSON.parse(trimmed)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * 归一化文件路径（统一斜杠、去 `./`，保留展示路径）。
 * @param {unknown} value 原始路径。
 * @returns {{key: string, display: string}|undefined} 归一化路径。
 */
export function normalizeFilePath(value) {
  if (typeof value !== 'string') return undefined
  const cleaned = value.trim().replace(/\\/g, '/').replace(/^\.\//, '')
  if (cleaned === '') return undefined
  return { key: cleaned.toLowerCase(), display: cleaned }
}

/**
 * 从工具调用提取读写的文件目标。
 * @param {string} toolName 小写工具名。
 * @param {Record<string, unknown>} args 参数对象。
 * @returns {Array<{key: string, display: string, kind: 'read'|'write', signature: string}>} 文件操作列表。
 */
export function extractFileOps(toolName, args) {
  if (toolName === 'apply_patch') {
    const input = typeof args.input === 'string' ? args.input : ''
    const out = []
    const re = /^\*\*\* (?:Update|Add|Delete|Move to) File:\s*(.+)$/gm
    let match
    while ((match = re.exec(input)) !== null) {
      const norm = normalizeFilePath(match[1])
      if (norm) out.push({ ...norm, kind: 'write', signature: `write:${norm.key}` })
    }
    return out
  }
  if (toolName === 'str_replace_editor') {
    const norm = normalizeFilePath(args.path ?? args.file_path)
    if (!norm) return []
    const kind = args.command === 'view' ? 'read' : 'write'
    const range = Array.isArray(args.view_range) ? args.view_range.join(':') : ''
    return [{ ...norm, kind, signature: `${kind}:${norm.key}:${range}` }]
  }
  if (FILE_READ_TOOLS.has(toolName)) {
    const norm = normalizeFilePath(args.file_path ?? args.path ?? args.Path ?? args.target_file)
    if (!norm) return []
    const offset = typeof args.offset === 'number' ? args.offset : 1
    const limit = typeof args.limit === 'number' ? args.limit : 0
    return [{ ...norm, kind: 'read', signature: `read:${norm.key}:${offset}:${limit}` }]
  }
  if (FILE_WRITE_TOOLS.has(toolName)) {
    const norm = normalizeFilePath(args.file_path ?? args.path ?? args.Path ?? args.target_file)
    if (!norm) return []
    return [{ ...norm, kind: 'write', signature: `write:${norm.key}` }]
  }
  return []
}

/**
 * 判断一条命令是否为自测 / 验证类命令。
 * @param {string} command 命令正文。
 * @returns {boolean} 是否为验证命令。
 */
export function isVerificationCommand(command) {
  if (typeof command !== 'string') return false
  const trimmed = command.trim()
  if (trimmed === '') return false
  // 检索词不是验证命令；若只读查询后另起命令，仍识别实际执行的自测。
  if (SEARCH_OR_READONLY_CMD_RE.test(trimmed)) {
    return trimmed.replace(/"[^"]*"|'[^']*'/g, ' ').split(/&&|[;|\n]/).slice(1).some(isShadowVerifier)
  }
  if (VERIFICATION_CMD_RE.test(trimmed)) return true
  return SCRIPT_EXEC_CMD_RE.test(trimmed)
}

/**
 * 从 `tool/result` 消息里提取纯文本。
 * @param {object|undefined} message ToolResultMessage。
 * @returns {string} 拼接文本。
 */
function resultTextOf(message) {
  const blocks = message?.content
  if (!Array.isArray(blocks)) return ''
  return blocks
    .filter(b => b !== null && typeof b === 'object' && b.type === 'text' && typeof b.text === 'string')
    .map(b => b.text)
    .join('\n')
}

/**
 * 创建单会话的多信号卡住检测器。
 * @param {{now?: () => number}} [options] 选项（测试可注入假时钟）。
 * @returns {object} 检测器实例。
 */
export function createSessionStuckTracker(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const callMeta = new Map()
  const fileStats = new Map()
  const completedSteps = new Set()
  /** 参数哈希 + 结果指纹 → 重复次数；表里只有哈希。 */
  const repeatCounts = new Map()
  let recoveryEpoch = 0

  let currentStep = 0
  let stepsSinceReset = 0
  let stepsSinceProgress = 0
  let hasProgressInStep = false
  let toolCallsSinceReset = 0
  let consecutiveErrors = 0
  let consecutiveTestFailures = 0
  /** 验证器键 → 自它上次通过以来的失败次数（成功只清自己这一份）。 */
  const failedVerifiers = new Map()
  let lastVerificationPassed = false
  let windowStartedAt = now()
  let lastProgressAt = now()
  let lastLatchedSignature = ''
  let lastLatchedResult = null

  let shadow = createShadowScorer()

  function resetWindow(atMs = now()) {
    callMeta.clear()
    fileStats.clear()
    completedSteps.clear()
    repeatCounts.clear()
    stepsSinceReset = 0
    stepsSinceProgress = 0
    hasProgressInStep = false
    toolCallsSinceReset = 0
    consecutiveErrors = 0
    consecutiveTestFailures = 0
    failedVerifiers.clear()
    lastVerificationPassed = false
    windowStartedAt = atMs
    lastProgressAt = atMs
    lastLatchedSignature = ''
    lastLatchedResult = null
    shadow.resetWindow()
  }

  function observeEvent(event) {
    if (!event || typeof event !== 'object') return
    const atMs = typeof event.timestamp === 'number' && Number.isFinite(event.timestamp) ? event.timestamp : now()

    if (event.type === 'turn/start') {
      currentStep = 0
      shadow = createShadowScorer()
      resetWindow(atMs)
      return
    }

    if (event.type === 'user/message' && event.data?.source?.kind === 'user') {
      shadow = createShadowScorer()
      resetWindow(atMs)
      return
    }

    if (event.type === 'step/start') {
      currentStep = typeof event.data?.step === 'number' ? event.data.step : (currentStep + 1)
      hasProgressInStep = false
      shadow.startStep()
      return
    }

    if (event.type === 'step/end') {
      const endedStep = typeof event.data?.step === 'number'
        ? event.data.step
        : (currentStep > 0 ? currentStep : stepsSinceReset + 1)
      if (typeof endedStep === 'number') completedSteps.add(endedStep)
      stepsSinceReset += 1
      if (hasProgressInStep) stepsSinceProgress = 0
      else stepsSinceProgress += 1
      hasProgressInStep = false
      shadow.finish(toolCallsSinceReset, atMs - windowStartedAt)
      return
    }

    if (event.type === 'tool/call') {
      const data = event.data ?? {}
      const effective = unwrapToolCall(data.name, data.arguments ?? data.args ?? data.input)
      const toolName = effective.name.toLowerCase()
      if (toolName === 'consult_advisor') {
        // 仅登记调用元信息，不在此刻清零卡住窗口：调用可能超时、被拒或路由失败，
        // 只有确认拿到成功建议后（tool/result 成功或 runtime.noteConsultCovered）才清零。
        if (typeof data.callId === 'string') {
          callMeta.set(data.callId, {
            name: toolName,
            fileOps: [],
            isCommand: false,
            isVerification: false,
          })
        }
        return
      }
      toolCallsSinceReset += 1
      const step = typeof data.step === 'number' ? data.step : (currentStep > 0 ? currentStep : stepsSinceReset + 1)
      const args = parseCallArgs(effective.args)
      const fileOps = extractFileOps(toolName, args)
      const isCommand = COMMAND_TOOLS.has(toolName)
      const command = isCommand ? String(args.command ?? args.CommandLine ?? args.cmd ?? '') : ''
      const isVerification = isCommand && isVerificationCommand(command)

      for (const op of fileOps) {
        let entry = fileStats.get(op.key)
        if (!entry) {
          entry = {
            display: op.display,
            reads: 0,
            writes: 0,
            total: 0,
            readSignatures: new Set(),
            steps: new Set(),
            bWrites: 0,
            bWriteSteps: new Set(),
          }
          fileStats.set(op.key, entry)
        }
        entry.steps.add(step)
        if (op.kind === 'write') {
          entry.writes += 1
          entry.total += 1
        } else {
          // 分段 offset 读取同一个大文件时，首读计 1 次，后续只有重复读同片段或写后重读才累计为反复读。
          const countRead = entry.readSignatures.size === 0 || entry.readSignatures.has(op.signature) || entry.writes > 0 || entry.readSignatures.size >= 3
          entry.readSignatures.add(op.signature)
          if (countRead) {
            entry.reads += 1
            entry.total += 1
          }
        }
      }

      if (typeof data.callId === 'string') {
        const repeatEligible = isNonReadOnlyRepeatCandidate(toolName, args)
        callMeta.set(data.callId, {
          name: toolName,
          fileOps,
          isCommand,
          isVerification,
          step,
          repeatEligible,
          repeatArgsHash: repeatEligible ? digest(`${toolName}\0${stableJson(args)}`) : '',
          // 命令正文要留着：按验证器区分失败集合时要用（B7）。
          command,
          verifierKey: isVerification ? verifierKeyOf(command) : '',
          sourceKey: fileOps.find(op => op.kind === 'read')?.signature ??
            (['web_fetch', 'read_page'].includes(toolName) && typeof args.url === 'string' ? digest(args.url) : ''),
          shadowKey: isCommand && isShadowVerifier(command)
            ? digest(`${args.workdir ?? args.cwd ?? ''}\0${command.trim()}`) : '',
        })
      }
      return
    }

    if (event.type === 'tool/result') {
      const message = event.data?.message
      const callId = message?.source?.callId
      const meta = typeof callId === 'string' ? callMeta.get(callId) : undefined
      if (meta?.name === 'consult_advisor') {
        const text = resultTextOf(message).trimStart()
        // 只认 renderResult 的建议头；[advisor-status]、元数据或失败都不代表拿到了帮助。
        if (message?.isError !== true && /^\[advisor(?:\]| — )/.test(text)) {
          resetWindow(atMs)
        }
        return
      }

      const isError = message?.isError === true
      if (meta?.repeatEligible) {
        const resultFingerprint = digest(`${isError ? '1' : '0'}\0${resultTextOf(message).trim()}`)
        const repeatKey = digest(`${meta.repeatArgsHash}\0${resultFingerprint}`)
        if (!repeatCounts.has(repeatKey) && repeatCounts.size >= MAX_REPEAT_FINGERPRINTS) {
          const oldest = repeatCounts.keys().next().value
          if (oldest !== undefined) repeatCounts.delete(oldest)
        }
        repeatCounts.set(repeatKey, (repeatCounts.get(repeatKey) ?? 0) + 1)
      }
      if (isError) {
        consecutiveErrors += 1
      } else if (message?.source?.kind === 'tool') {
        consecutiveErrors = 0
      }

      const text = meta?.isVerification || (isError && meta?.fileOps.length) ? resultTextOf(message) : ''
      if (meta) shadow.observeResult(meta, text, isError)
      if (meta?.isVerification) {
        const key = meta.verifierKey !== undefined && meta.verifierKey !== ''
          ? meta.verifierKey
          : verifierKeyOf(meta.command)
        const outcome = verificationOutcome(text, isError)
        if (outcome === 'failed') {
          consecutiveTestFailures += 1
          failedVerifiers.set(key, (failedVerifiers.get(key) ?? 0) + 1)
          lastVerificationPassed = false
        } else if (outcome === 'passed') {
          consecutiveTestFailures = 0
          // 成功只清**这个验证器**的失败集合：别的验证器 / 别的脚本的问题留存。
          failedVerifiers.delete(key)
          lastVerificationPassed = true
          hasProgressInStep = true
          lastProgressAt = atMs
          recoveryEpoch += 1
          // B 类只统计最近一次已识别验证通过之后的写入与重复调用。
          for (const entry of fileStats.values()) {
            entry.bWrites = 0
            entry.bWriteSteps.clear()
          }
          repeatCounts.clear()
        }
      }

      if (!isError && meta && meta.fileOps.some(op => op.kind === 'write')) {
        lastVerificationPassed = false
        for (const op of meta.fileOps) {
          if (op.kind !== 'write') continue
          const entry = fileStats.get(op.key)
          if (!entry) continue
          entry.bWrites += 1
          entry.bWriteSteps.add(meta.step)
        }
        // 首次/第二次写某文件视作推进；同一文件改到 3 次以上视作震荡，不再清零无进展步数。
        const nonChurnWrite = meta.fileOps.some(op => op.kind === 'write' && (fileStats.get(op.key)?.writes ?? 0) <= 2)
        if (nonChurnWrite) {
          hasProgressInStep = true
          lastProgressAt = atMs
        }
      }
    }
  }

  function evaluate(config = {}) {
    const errThresh = config.stuckConsecutiveErrorsThreshold ?? 2
    const toolThresh = config.stuckToolCallsThreshold ?? 16
    const fileOpsThresh = config.stuckFileOpsThreshold ?? 5
    const elapsedThresh = config.stuckElapsedMs ?? 180000
    const minStepsElapsed = config.stuckMinStepsForElapsed ?? 8
    const noProgStepsThresh = config.stuckNoProgressSteps ?? 10
    const testFailThresh = config.stuckTestFailuresThreshold ?? 2

    const reasons = []
    const sigParts = []

    if (consecutiveErrors >= errThresh) {
      const tier = consecutiveErrors >= errThresh * 2 ? 2 : 1
      reasons.push({ kind: 'consecutive_errors', count: consecutiveErrors })
      sigParts.push(`consecutive_errors:${tier}:${consecutiveErrors}`)
    }

    // 若最近一次自测刚通过、没有任何验证器还留着失败，且其后未再修改代码、
    // 也无连续错误，说明正在收尾，不强制打断。
    const settledAfterPass = lastVerificationPassed && consecutiveErrors === 0
      && consecutiveTestFailures === 0 && failedVerifiers.size === 0

    if (!settledAfterPass && toolCallsSinceReset >= toolThresh) {
      const tier = toolCallsSinceReset >= toolThresh * 2 ? 2 : 1
      reasons.push({ kind: 'tool_calls', count: toolCallsSinceReset })
      sigParts.push(`tool_calls:${tier}`)
    }

    let worstFile = null
    let bestWriteFile = null
    for (const entry of fileStats.values()) {
      const stepCount = entry.steps.size
      const writeChurn = entry.writes >= 3 && stepCount >= 3
      const mixedChurn = entry.total >= fileOpsThresh && entry.writes >= 2 && stepCount >= 3
      const readChurn = entry.total >= fileOpsThresh + 1 && stepCount >= 4
      const writeSteps = [...entry.bWriteSteps].filter(step => completedSteps.has(step)).length
      const bEligible = entry.bWrites >= STUCK_B_FILE_WRITE_COUNT && writeSteps >= STUCK_B_FILE_WRITE_STEPS
      if (bEligible && (bestWriteFile === null || entry.bWrites > bestWriteFile.bWrites || (entry.bWrites === bestWriteFile.bWrites && entry.total > bestWriteFile.total))) {
        bestWriteFile = { ...entry, writeSteps, bEligible }
      }
      if (!writeChurn && !mixedChurn && !readChurn) continue
      if (worstFile === null || entry.total > worstFile.total || (entry.total === worstFile.total && entry.writes > worstFile.writes)) {
        worstFile = { ...entry, writeSteps, bEligible }
      }
    }
    const chosenFile = bestWriteFile ?? worstFile
    if (!settledAfterPass && chosenFile !== null) {
      const tier = chosenFile.total >= fileOpsThresh * 2 || chosenFile.writes >= 5 ? 2 : 1
      const fileHash = digest(chosenFile.display.toLowerCase())
      reasons.push({
        kind: 'file_churn',
        file: chosenFile.display,
        hash: fileHash,
        ops: chosenFile.total,
        steps: chosenFile.steps.size,
        writes: chosenFile.bWrites,
        writeSteps: chosenFile.writeSteps,
        pureWrite: chosenFile.bEligible === true,
      })
      sigParts.push(`file_churn:${fileHash}:${tier}:${chosenFile.bWrites}:${chosenFile.writeSteps}`)
    }

    const noProgressMs = Math.max(0, now() - lastProgressAt)
    const timeStagnated = noProgressMs >= elapsedThresh && stepsSinceReset >= minStepsElapsed
    const stepStagnated = stepsSinceProgress >= noProgStepsThresh
    if (!settledAfterPass && (timeStagnated || stepStagnated)) {
      const tier = (noProgressMs >= elapsedThresh * 2 || stepsSinceProgress >= noProgStepsThresh * 2) ? 2 : 1
      reasons.push({
        kind: 'stagnation',
        elapsedSeconds: timeStagnated ? Math.round(noProgressMs / 1000) : 0,
        steps: stepsSinceReset,
        noProgressSteps: stepsSinceProgress,
      })
      sigParts.push(`stagnation:${tier}`)
    }

    if (!settledAfterPass) {
      let bestRepeat = null
      for (const [hash, count] of repeatCounts) {
        if (count < STUCK_B_REPEAT_CALL_COUNT) continue
        if (bestRepeat === null || count > bestRepeat.count) bestRepeat = { hash, count }
      }
      if (bestRepeat !== null) {
        reasons.push({ kind: 'repeat_call', count: bestRepeat.count, hash: bestRepeat.hash })
        sigParts.push(`repeat_call:${bestRepeat.hash}:${bestRepeat.count}`)
      }
    }

    // 触发条件：连续失败，或**同一个验证器**自上次通过以来反复失败。
    // 累计计数换成按验证器的集合：一次通过就清掉自己的旧失败，
    // 不会「通过之后旧失败还在继续触发」（B7）。
    let worstVerifier = 0
    for (const count of failedVerifiers.values()) {
      if (count > worstVerifier) worstVerifier = count
    }
    if (consecutiveTestFailures >= testFailThresh || worstVerifier >= testFailThresh) {
      const count = Math.max(consecutiveTestFailures, worstVerifier)
      const tier = (consecutiveTestFailures >= testFailThresh * 2 || worstVerifier >= testFailThresh * 2) ? 2 : 1
      reasons.push({ kind: 'test_failures', count })
      sigParts.push(`test_failures:${tier}:${count}`)
    }

    if (reasons.length === 0) {
      lastLatchedSignature = ''
      lastLatchedResult = null
      return null
    }

    const signature = sigParts.sort().join('|')
    // 签名未升级时返回锁存快照，避免每步因秒数/次数+1 触发 runtimeContext 重复注入整段 reminder。
    if (signature === lastLatchedSignature && lastLatchedResult !== null) {
      return lastLatchedResult
    }

    const result = {
      consecutiveErrors,
      toolCalls: toolCallsSinceReset,
      steps: stepsSinceReset,
      reasons,
    }
    lastLatchedSignature = signature
    lastLatchedResult = result
    return result
  }

  return {
    observeEvent,
    evaluate,
    shadowSnapshot: () => shadow.snapshot(),
    consecutiveFailures: () => consecutiveErrors,
    recoveryCount: () => recoveryEpoch,
    reset: () => resetWindow(now()),
  }
}
